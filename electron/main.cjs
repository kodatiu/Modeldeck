const { app, BrowserWindow, ipcMain, clipboard, shell, Menu, Tray, nativeImage } = require('electron')
const { spawn } = require('node:child_process')
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')

const CONFIG_FILE = path.join(os.homedir(), '.modeldeck', 'config.json')
const DEFAULT_BACKENDS = {
  ollama: 'http://127.0.0.1:11434',
  llamacpp: 'http://127.0.0.1:8080',
}
const healthCache = new Map()
const callerRecords = new Map() // Map<string, CallerRecord>，仅活跃连接（含僵尸待清理），重启即清空
const zombieArchived = new Map() // 已超 30 分钟转历史的僵尸连接 key -> firstSeenAt，避免同连接反复重建
const pidInfoCache = new Map()
const { ConnectionStore } = require('./service/connectionStore.cjs')
const connectionStore = new ConnectionStore()
const MONITOR_PORT = 11434
// 短连接补采：UI 每 5s 轮询，主进程以 600ms 轻量采样，避免 0.3–1s 请求在间隔内被漏采
const CONN_WATCH_MS = 600
const CONN_RESUME_GAP_MS = 3000
const CONN_COMMAND_TIMEOUT_MS = 2000
const CONN_FAIL_LIMIT = 3
const ZOMBIE_AUTO_HISTORY_MS = 30 * 60 * 1000
let connWatchTimer = null
let connWatchEnabled = false
let connSamplingInFlight = false
let connCollectInFlight = false
let connTimeouts = 0
// 自身进程过滤：主进程 PID + 其直接子进程 PID + 可执行路径黑名单
const selfPids = new Set([process.pid])
const APP_INSTALL_DIR = path.resolve(__dirname, '..')
const SELF_EXECUTABLE_PATTERN = 'node_modules\\electron\\dist\\electron.exe'
const SELF_PIDS_REFRESH_MS = 10 * 1000
let selfPidsInitPromise = null
let lastSelfPidsRefreshAt = 0
const { OllamaService, setOllamaCommandQueue } = require('./service/ollamaService.js')
const { UsageService } = require('./service/usageService.js')
const { createModelProbe } = require('./service/modelProbe.cjs')
const { GpuService } = require('./service/gpuService.cjs')
const { collectRunningModels } = require('./service/runningModels.cjs')

// 统一互斥 IO 队列：同一时刻只允许一个系统命令或文件 IO 任务执行，后到任务排队
let ioQueueTail = Promise.resolve()
function enqueueIo(task) {
  const result = ioQueueTail.then(() => task(), () => task())
  ioQueueTail = result.then(() => {}, () => {})
  return result
}
setOllamaCommandQueue(enqueueIo)

const ollamaService = new OllamaService({ port: MONITOR_PORT })
const usageService = new UsageService({
  ioExecutor: enqueueIo,
  configFile: CONFIG_FILE,
  onWriteError: (message) => {
    if (win && !win.isDestroyed()) win.webContents.send('deck:toast', { text: message, tone: 'error' })
  },
})
const gpuService = new GpuService({ ioExecutor: enqueueIo })
const modelProbe = createModelProbe(
  DEFAULT_BACKENDS.ollama,
  (call) => usageService.recordApiCall(call),
  (call) => usageService.recordApiStart(call),
)
let ollamaExePath = null
// Ollama 服务实时 PID：随服务状态模块更新，重启后立即同步，不缓存旧值
let ollamaServicePid = null
function syncOllamaServiceInfo(status) {
  if (!status) return
  if (status.executablePath) ollamaExePath = status.executablePath
  ollamaServicePid = status.state === 'running' && Number.isInteger(status.pid) && status.pid > 0
    ? status.pid
    : null
}

/** 用量统计「调用方归属」：与连接记录同步排除自身/Ollama 服务 PID；仅剩一个活跃调用进程时归属该进程 */
function getActiveCallerAttribution() {
  const eligible = [...callerRecords.values()].filter((r) => {
    if (r.status !== 'active' || r.isZombie || !(r.pid > 0)) return false
    return !isExcludedConnectionPid(r.pid, pidInfoCache.get(r.pid))
  })
  return eligible.length === 1 ? eligible[0].processName : '未知调用方'
}
usageService.setCallerAttribution(getActiveCallerAttribution)

// 可执行文件名 -> 友好显示名；未命中时直接显示原始进程名
const PROCESS_NAME_MAP = {
  'electron.exe': 'Electron',
  'electron': 'Electron',
  'workbuddy.exe': 'WorkBuddy',
  'workbuddy-app.exe': 'WorkBuddy',
  'workbuddy': 'WorkBuddy',
  'zcode.exe': 'ZCode',
  'zcode': 'ZCode',
  'code.exe': 'VS Code',
  'code': 'VS Code',
  'cursor.exe': 'Cursor',
  'cursor helper.exe': 'Cursor',
  'cursor helper': 'Cursor',
  'python.exe': 'Python',
  'pythonw.exe': 'Python',
  'python3': 'Python',
  'python3.10': 'Python',
  'python3.11': 'Python',
  'python3.12': 'Python',
  'python3.13': 'Python',
  'node.exe': 'Node.js',
  'node': 'Node.js',
  'powershell.exe': 'PowerShell',
  'pwsh.exe': 'PowerShell',
  'windows terminal.exe': 'Windows Terminal',
  'wt.exe': 'Windows Terminal',
  'cmd.exe': 'Command Prompt',
  'bash.exe': 'Bash',
  'git-bash.exe': 'Git Bash',
  'curl.exe': 'curl',
  'curl': 'curl',
  'ollama.exe': 'Ollama',
  'llama-server.exe': 'llama-server',
  'chrome.exe': 'Chrome',
  'msedge.exe': 'Edge',
  'firefox.exe': 'Firefox',
  'java.exe': 'Java',
  'go.exe': 'Go',
}

function friendlyProcessName(rawName) {
  const name = String(rawName || '').trim()
  if (!name) return '未知进程'
  return PROCESS_NAME_MAP[name.toLowerCase()] || name
}

function localAddressSet() {
  const set = new Set(['127.0.0.1', '::1', '0.0.0.0', '::'])
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item && item.address) set.add(item.address)
    }
  }
  return set
}

let win = null
let cpuSample = sampleCpu()

function sampleCpu() {
  const cpus = os.cpus()
  const idle = cpus.reduce((sum, c) => sum + c.times.idle, 0)
  const total = cpus.reduce((sum, c) => sum + Object.values(c.times).reduce((a, b) => a + b, 0), 0)
  return { idle, total, at: Date.now() }
}

function getSystemSnapshot() {
  const next = sampleCpu()
  const idleDiff = next.idle - cpuSample.idle
  const totalDiff = next.total - cpuSample.total
  cpuSample = next
  const cpuPercent = totalDiff > 0 ? Math.max(0, Math.min(100, (1 - idleDiff / totalDiff) * 100)) : null
  const totalBytes = os.totalmem()
  const freeBytes = os.freemem()
  return {
    totalMemGB: totalBytes / 1024 ** 3,
    usedMemGB: (totalBytes - freeBytes) / 1024 ** 3,
    cpuPercent,
    sampledAt: next.at,
  }
}

// 网络吞吐采集：3s 缓存 / 3s 超时，连续 3 次失败进入失败态并保留上一次成功值
let lastNetworkSample = { netRxBps: null, netTxBps: null, netFailed: false, netLastRxBps: null, netLastTxBps: null }
let lastNetworkSuccess = { netRxBps: null, netTxBps: null }
let lastNetworkAt = 0
let networkFailCount = 0
const NETWORK_CACHE_MS = 3000
const NETWORK_TIMEOUT_MS = 3000
const NETWORK_FAIL_LIMIT = 3
const VIRTUAL_NIC_KEYWORDS = [
  'isatap', 'loopback', 'teredo', '以太网 3', 'ethernet 3', 'vethernet', 'wi-fi 2',
]

function getConfiguredNetworkInterface() {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
    const v = cfg?.networkInterface || cfg?.networkInterfaceName
    return typeof v === 'string' && v.trim() ? v.trim() : null
  } catch {
    return null
  }
}

function roundKbpsToBps(bytesPerSec) {
  return Math.round((bytesPerSec / 1024) * 10) / 10 * 1024
}

async function sampleNetworkWindows() {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = [
    "$ErrorActionPreference='Stop'",
    "$c = Get-Counter '\\Network Interface(*)\\Bytes Received/sec', '\\Network Interface(*)\\Bytes Sent/sec' -SampleInterval 1 -MaxSamples 1",
    "$rows = foreach ($s in $c.CounterSamples) { [pscustomobject]@{ instance = [string]$s.InstanceName; path = [string]$s.Path; value = [double]$s.CookedValue } }",
    'ConvertTo-Json -InputObject @($rows) -Compress',
  ].join('; ')
  const stdout = await runSystemCommand(ps, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden', '-Command', script,
  ], NETWORK_TIMEOUT_MS)
  const parsed = JSON.parse(stdout.trim() || '[]')
  const samples = Array.isArray(parsed) ? parsed : [parsed]
  const adapters = new Map()
  for (const s of samples) {
    if (!s || typeof s !== 'object') continue
    const instance = String(s.instance || '')
    const lower = instance.toLowerCase()
    if (!lower || VIRTUAL_NIC_KEYWORDS.some((kw) => lower.includes(kw))) continue
    const counterPath = String(s.path || '').toLowerCase()
    const isRx = counterPath.includes('bytes received/sec')
    const isTx = counterPath.includes('bytes sent/sec')
    if (!isRx && !isTx) continue
    const value = Number(s.value)
    if (!Number.isFinite(value) || value < 0) continue
    let item = adapters.get(instance)
    if (!item) { item = { rx: null, tx: null }; adapters.set(instance, item) }
    if (isRx) item.rx = value
    if (isTx) item.tx = value
  }
  if (adapters.size === 0) throw new Error('无可用物理网卡计数器')
  const preferred = getConfiguredNetworkInterface()
  let chosen = null
  if (preferred) {
    const needle = preferred.toLowerCase()
    for (const [name, item] of adapters) {
      if (name.toLowerCase() === needle || name.toLowerCase().includes(needle)) { chosen = item; break }
    }
  }
  if (!chosen) {
    let best = -1
    for (const item of adapters.values()) {
      const total = (item.rx || 0) + (item.tx || 0)
      if (total > best) { best = total; chosen = item }
    }
  }
  return {
    netRxBps: chosen.rx !== null ? roundKbpsToBps(chosen.rx) : 0,
    netTxBps: chosen.tx !== null ? roundKbpsToBps(chosen.tx) : 0,
  }
}

async function sampleNetworkMac() {
  const readBytes = async () => {
    const out = await runSystemCommand('netstat', ['-ib'], NETWORK_TIMEOUT_MS)
    const lines = out.split(/\r?\n/)
    const head = lines.find((l) => /\bIbytes\b/.test(l) && /\bObytes\b/.test(l))
    if (!head) throw new Error('netstat -ib 无 Ibytes/Obytes 列')
    const cols = head.trim().split(/\s+/)
    const iIdx = cols.indexOf('Ibytes')
    const oIdx = cols.indexOf('Obytes')
    let rx = 0
    let tx = 0
    for (const line of lines) {
      const parts = line.trim().split(/\s+/)
      if (parts.length <= Math.max(iIdx, oIdx)) continue
      const name = parts[0].toLowerCase()
      if (name === 'lo0' || VIRTUAL_NIC_KEYWORDS.some((kw) => name.includes(kw))) continue
      rx += Number(parts[iIdx]) || 0
      tx += Number(parts[oIdx]) || 0
    }
    return { rx, tx, at: Date.now() }
  }
  const a = await readBytes()
  await new Promise((r) => setTimeout(r, 1000))
  const b = await readBytes()
  const dt = Math.max(0.2, (b.at - a.at) / 1000)
  return {
    netRxBps: roundKbpsToBps(Math.max(0, (b.rx - a.rx) / dt)),
    netTxBps: roundKbpsToBps(Math.max(0, (b.tx - a.tx) / dt)),
  }
}

async function sampleNetworkLinux() {
  const readTotals = async () => {
    const text = await fs.promises.readFile('/proc/net/dev', 'utf8')
    let rx = 0
    let tx = 0
    for (const line of text.split(/\r?\n/).slice(2)) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 10) continue
      const name = (parts[0].replace(/:$/, '') || '').toLowerCase()
      if (name === 'lo' || VIRTUAL_NIC_KEYWORDS.some((kw) => name.includes(kw))) continue
      rx += Number(parts[1]) || 0
      tx += Number(parts[9]) || 0
    }
    return { rx, tx, at: Date.now() }
  }
  const a = await readTotals()
  await new Promise((r) => setTimeout(r, 1000))
  const b = await readTotals()
  const dt = Math.max(0.2, (b.at - a.at) / 1000)
  return {
    netRxBps: roundKbpsToBps(Math.max(0, (b.rx - a.rx) / dt)),
    netTxBps: roundKbpsToBps(Math.max(0, (b.tx - a.tx) / dt)),
  }
}

async function sampleNetwork() {
  const now = Date.now()
  if (now - lastNetworkAt < NETWORK_CACHE_MS) return lastNetworkSample
  let result = null
  try {
    if (process.platform === 'win32') result = await sampleNetworkWindows()
    else if (process.platform === 'darwin') result = await sampleNetworkMac()
    else if (process.platform === 'linux') result = await sampleNetworkLinux()
    else throw new Error('不支持的平台')
    if (!result || !Number.isFinite(result.netRxBps) || !Number.isFinite(result.netTxBps)) {
      throw new Error('网络计数器返回无效值')
    }
    networkFailCount = 0
    lastNetworkSuccess = result
    lastNetworkSample = { ...result, netFailed: false, netLastRxBps: null, netLastTxBps: null }
  } catch {
    networkFailCount++
    lastNetworkSample = {
      netRxBps: null,
      netTxBps: null,
      netFailed: networkFailCount >= NETWORK_FAIL_LIMIT,
      netLastRxBps: lastNetworkSuccess.netRxBps,
      netLastTxBps: lastNetworkSuccess.netTxBps,
    }
  }
  lastNetworkAt = Date.now()
  return lastNetworkSample
}

// 模型预热：主进程直接请求 Ollama HTTP 接口，不调用外部 .ps1 脚本；
// 服务端明确返回错误时立即失败，避免重复重试反复拉起 llama-server 产生控制台窗口
async function warmupOllamaModel(modelId, timeoutMs = 180000, keepAlive = undefined, recordUsage = true) {
  const url = new URL('/api/generate', DEFAULT_BACKENDS.ollama)
  const body = JSON.stringify({
    model: modelId,
    prompt: 'hi',
    stream: false,
    max_tokens: 1,
    ...(keepAlive === undefined ? {} : { keep_alive: keepAlive }),
  })
  // 请求进入即登记模型名与 token 0，不等待响应完成
  if (recordUsage) {
    try {
      usageService.recordApiStart({ model: modelId, endpoint: '/api/generate', rawBody: body, caller: 'ModelDeck' })
    } catch {}
  }
  const deadline = Date.now() + timeoutMs
  let lastError = '未知错误'
  for (let attempt = 1; attempt <= 3 && Date.now() < deadline; attempt++) {
    const remaining = deadline - Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.min(90000, remaining))
    try {
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      })
      if (res.ok) {
        if (recordUsage) try {
          const payload = await res.json()
          const promptEvalCount = Number(payload && payload.prompt_eval_count)
          const evalCount = Number(payload && payload.eval_count)
          const evalDuration = Number(payload && payload.eval_duration)
          const loadDuration = Number(payload && payload.load_duration)
          const promptEvalDuration = Number(payload && payload.prompt_eval_duration)
          const promptEvalCachedCount = Number(payload && payload.prompt_eval_cached_count)
          const ttftNs = (Number.isFinite(loadDuration) ? Math.max(0, loadDuration) : 0)
            + (Number.isFinite(promptEvalDuration) ? Math.max(0, promptEvalDuration) : 0)
          usageService.recordApiCall({
            at: Date.now(),
            model: modelId,
            endpoint: '/api/generate',
            promptTokens: Number.isFinite(promptEvalCount) ? promptEvalCount : null,
            outputTokens: Number.isFinite(evalCount) ? evalCount : null,
            speed: Number.isFinite(evalCount) && Number.isFinite(evalDuration) && evalDuration > 0
              ? Math.round((evalCount / (evalDuration / 1e9)) * 10) / 10
              : null,
            generationDurationMs: Number.isFinite(evalDuration) && evalDuration > 0 ? evalDuration / 1e6 : null,
            loadDurationMs: Number.isFinite(loadDuration) && loadDuration > 0 ? loadDuration / 1e6 : null,
            ttftMs: ttftNs > 0 ? Math.round((ttftNs / 1e6) * 100) / 100 : null,
            cacheHitRate: Number.isFinite(promptEvalCachedCount) && Number.isFinite(promptEvalCount) && promptEvalCount > 0
              ? Math.round((promptEvalCachedCount / promptEvalCount) * 1000) / 10
              : null,
            avgInputTokens: Number.isFinite(promptEvalCount) ? promptEvalCount : null,
            durationMs: Number.isFinite(Number(payload && payload.total_duration))
              ? Number(payload.total_duration) / 1e6
              : null,
            status: res.status,
            doneReason: typeof payload?.done_reason === 'string' ? payload.done_reason : null,
            caller: 'ModelDeck',
          })
        } catch {}
        else await res.arrayBuffer().catch(() => {})
        return { ok: true }
      }
      let detail = `HTTP ${res.status}`
      try {
        const payload = await res.json()
        if (payload && typeof payload.error === 'string' && payload.error.trim()) {
          detail = payload.error.trim()
        }
      } catch {}
      return { ok: false, error: `模型 ${modelId} 加载失败：${detail}` }
    } catch (err) {
      lastError = err.name === 'AbortError' ? '请求超时' : (err.message || '请求失败')
    } finally {
      clearTimeout(timer)
    }
    if (attempt < 3 && Date.now() + 2000 < deadline) {
      await new Promise((r) => setTimeout(r, 2000))
    }
  }
  return { ok: false, error: `模型 ${modelId} 预热失败（已重试）：${lastError}` }
}

/** 常驻开关关闭 / 删除常驻模型前立即卸载：keep_alive=0 让 Ollama 回收显存 */
async function unloadOllamaModel(modelId, timeoutMs = 10000) {
  const url = new URL('/api/generate', DEFAULT_BACKENDS.ollama)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId, prompt: 'hi', stream: false, max_tokens: 1, keep_alive: 0 }),
      signal: controller.signal,
    })
    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try { const d = await res.json(); if (d && d.error) detail = d.error } catch {}
      return { ok: false, error: `卸载模型 ${modelId} 失败：${detail}` }
    }
    await res.arrayBuffer().catch(() => {})
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? `卸载模型 ${modelId} 超时` : (err.message || `卸载模型 ${modelId} 失败`) }
  } finally {
    clearTimeout(timer)
  }
}

/** 应用重启 / 服务就绪后自动加载 resident = 1 的模型（keep_alive = -1） */
let residentAutoLoaded = false
let residentAutoLoading = false
async function autoLoadResidentModels() {
  if (residentAutoLoaded || residentAutoLoading || !usageService) return
  const names = usageService.getResidentModels()
  if (names.length === 0) { residentAutoLoaded = true; return }
  residentAutoLoading = true
  try {
    for (const name of names) {
      try { await warmupOllamaModel(name, 180000, -1, false) } catch {}
    }
    residentAutoLoaded = true
  } finally {
    residentAutoLoading = false
  }
}

async function backendRequest(kind, reqPath, init = {}) {
  const base = DEFAULT_BACKENDS[kind] || DEFAULT_BACKENDS.ollama
  const url = new URL(reqPath, base)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(url.toString(), {
      method: init.method || 'GET',
      headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
      body: init.body,
      signal: controller.signal,
    })
    const text = await res.text()
    let data
    try { data = JSON.parse(text) } catch { data = text }
    return { ok: res.ok, status: res.status, data }
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err.name === 'AbortError' ? '请求超时' : err.message }
  } finally {
    clearTimeout(timer)
  }
}

// ---- 配置抽屉：仅主进程读取本地配置文件与后端详情 ----

function getKeyMaterial() {
  const keyPath = path.join(app.getPath('userData'), '.mdkey')
  if (!fs.existsSync(keyPath)) {
    fs.mkdirSync(path.dirname(keyPath), { recursive: true })
    fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
  }
  return Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'hex')
}

function decryptApiKey(stored) {
  if (!stored || typeof stored !== 'string') return null
  if (!stored.startsWith('enc:v1:')) return stored
  try {
    const payload = Buffer.from(stored.slice('enc:v1:'.length), 'base64url')
    const iv = payload.subarray(0, 12)
    const tag = payload.subarray(12, 28)
    const cipher = payload.subarray(28)
    const decipher = crypto.createDecipheriv('aes-256-gcm', getKeyMaterial(), iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(cipher), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

function maskApiKey(plain) {
  if (!plain) return null
  const s = String(plain)
  if (s.length <= 8) return '•'.repeat(Math.max(8, s.length))
  return `${s.slice(0, 4)}${'•'.repeat(8)}${s.slice(-4)}`
}

function readConfigFile() {
  const raw = fs.readFileSync(CONFIG_FILE, 'utf8')
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || !parsed.models || typeof parsed.models !== 'object') {
    throw new Error('配置文件缺少 models 字段')
  }
  return parsed
}

function storedApiKeyFor(cfg) {
  if (!cfg || !cfg.requiresAuth) return null
  return cfg.apiKeyEncrypted || cfg.apiKey || null
}

function parseParameters(text) {
  const out = {}
  if (typeof text !== 'string') return out
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^([a-zA-Z0-9_]+)\s+(.+)$/)
    if (m) out[m[1]] = m[2].trim()
  }
  return out
}

function numberOrNull(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

async function probeEndpoint(endpoint, kind) {
  const pathByKind = kind === 'llamacpp' ? '/props' : '/api/tags'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  const at = Date.now()
  try {
    const base = endpoint || DEFAULT_BACKENDS[kind] || DEFAULT_BACKENDS.ollama
    const res = await fetch(new URL(pathByKind, base).toString(), { signal: controller.signal })
    const result = { ok: res.ok, status: res.status, at, detail: res.ok ? '探测成功' : `HTTP ${res.status}` }
    healthCache.set(`${kind}:${base}`, result)
    return result
  } catch (err) {
    const result = {
      ok: false,
      status: 0,
      at,
      detail: err.name === 'AbortError' ? '探测超时' : (err.cause?.code || err.message || '探测失败'),
    }
    healthCache.set(`${kind}:${endpoint || DEFAULT_BACKENDS[kind]}`, result)
    return result
  } finally {
    clearTimeout(timer)
  }
}

async function buildModelConfig(modelId) {
  let cfgFile
  try {
    cfgFile = readConfigFile()
  } catch (err) {
    return { ok: false, error: `读取 ${CONFIG_FILE} 失败：${err.message}` }
  }
  const cfg = cfgFile.models?.[modelId] || cfgFile.defaults
  if (!cfg || typeof cfg !== 'object') {
    return { ok: false, error: `配置文件中未找到模型 ${modelId} 的配置` }
  }

  const apiType = ['ollama', 'openai', 'anthropic'].includes(cfg.apiType) ? cfg.apiType : 'ollama'
  const endpoint = cfg.endpoint || DEFAULT_BACKENDS[apiType === 'llamacpp' ? 'llamacpp' : 'ollama']
  const kind = apiType === 'ollama' ? 'ollama' : 'llamacpp'
  const requestPath = cfg.requestPath || (kind === 'ollama' ? '/api/generate' : '/v1/chat/completions')
  const requiresAuth = Boolean(cfg.requiresAuth)
  const storedKey = storedApiKeyFor(cfg)

  // 后端模型详情（用于补全配置文件未显式给出的运行参数与来源信息）
  let show = null
  let tag = null
  if (kind === 'ollama') {
    const [showRes, tagsRes] = await Promise.all([
      backendRequest('ollama', '/api/show', { method: 'POST', body: JSON.stringify({ model: modelId }) }),
      backendRequest('ollama', '/api/tags'),
    ])
    if (showRes.ok && showRes.data && typeof showRes.data === 'object') show = showRes.data
    if (tagsRes.ok && tagsRes.data?.models) {
      tag = tagsRes.data.models.find((m) => m.name === modelId) || null
    }
  } else {
    const propsRes = await backendRequest('llamacpp', '/props')
    if (propsRes.ok && propsRes.data && typeof propsRes.data === 'object') show = propsRes.data
  }

  const paramsText = parseParameters(show?.parameters)
  const numCtx = numberOrNull(paramsText.num_ctx)
  const fromMatch = typeof show?.modelfile === 'string'
    ? show.modelfile.match(/^FROM\s+(.+)$/m)
    : null
  let filePath = typeof cfg.filePath === 'string' && cfg.filePath ? cfg.filePath : (fromMatch ? fromMatch[1].trim() : null)
  let fileStat = null
  if (filePath && path.isAbsolute(filePath)) {
    try { fileStat = fs.statSync(filePath) } catch { fileStat = null }
  }

  const digest = typeof tag?.digest === 'string' ? tag.digest.replace(/^sha256:/, '').slice(0, 12) : null
  const config = {
    endpoint,
    apiType,
    requestPath,
    timeout: numberOrNull(cfg.timeout) ?? 120,
    apiKey: requiresAuth ? maskApiKey(decryptApiKey(storedKey)) : null,
    requiresAuth,
    params: {
      contextLength: numberOrNull(cfg.params?.contextLength) ?? numberOrNull(show?.serving_context_length) ?? numCtx ?? null,
      temperature: numberOrNull(cfg.params?.temperature) ?? numberOrNull(paramsText.temperature) ?? null,
      topP: numberOrNull(cfg.params?.top_p) ?? numberOrNull(paramsText.top_p) ?? null,
      maxTokens: numberOrNull(cfg.params?.maxTokens) ?? numberOrNull(paramsText.num_predict) ?? null,
      systemPrompt: typeof cfg.params?.systemPrompt === 'string' ? cfg.params.systemPrompt : null,
    },
    envVars: cfg.envVars && typeof cfg.envVars === 'object' ? cfg.envVars : {},
    launchCommand: typeof cfg.launchCommand === 'string' ? cfg.launchCommand : null,
    filePath,
    fileSize: numberOrNull(cfg.fileSize) ?? fileStat?.size ?? null,
    modifiedAt: numberOrNull(cfg.modifiedAt) ?? (fileStat ? fileStat.mtimeMs : null),
    checksum: typeof cfg.checksum === 'string' ? cfg.checksum.slice(0, 12) : digest,
  }

  const healthCheck = await probeEndpoint(endpoint, kind)
  return { ok: true, config, healthCheck }
}

// ---- 活跃连接监控：仅主进程执行系统命令并解析 ----

function runSystemCommand(file, args, timeoutMs = 8000) {
  return enqueueIo(() => new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      try { child.kill('SIGKILL') } catch {}
      reject(new Error('系统命令执行超时'))
    }, timeoutMs)
    child.stdout.on('data', (d) => { stdout += d.toString() })
    child.stderr.on('data', (d) => { stderr += d.toString() })
    child.on('error', (err) => {
      if (done) return
      done = true
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (code === 0) resolve(stdout)
      else reject(new Error(stderr.trim().slice(-300) || `命令退出码 ${code}`))
    })
  }))
}

function normalizeSelfPath(value) {
  return String(value || '').replace(/\//g, '\\').toLowerCase()
}

function isSelfExecutable(executablePath) {
  const target = normalizeSelfPath(executablePath)
  if (!target) return false
  if (target.includes(SELF_EXECUTABLE_PATTERN)) return true
  const installDir = normalizeSelfPath(APP_INSTALL_DIR)
  return target.startsWith(installDir + '\\')
}

/** 排除 ModelDeck 自身与 Ollama 服务进程（含服务监听端口对应的 socket PID） */
function isExcludedConnectionPid(pid, info, serverPids = null) {
  if (!(pid > 0)) return false
  if (selfPids.has(pid)) return true
  if (ollamaServicePid !== null && pid === ollamaServicePid) return true
  if (serverPids && serverPids.has(pid)) return true
  if (isSelfExecutable(info?.path)) return true
  return false
}

async function refreshSelfPids() {
  if (process.platform === 'win32') {
    try {
      const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const script = '$res = Get-CimInstance Win32_Process -Filter "ParentProcessId=' + process.pid + '" | Select-Object -ExpandProperty ProcessId; if ($res) { @($res) -join "," }'
      const stdout = await runSystemCommand(ps, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden', '-Command', script,
      ], 8000)
      for (const token of stdout.trim().split(/[\s,;]+/)) {
        const pid = Number(token)
        if (Number.isInteger(pid) && pid > 0) selfPids.add(pid)
      }
    } catch {
      // 查询失败时保留已知 selfPids，由可执行路径黑名单兜底
    }
  }
  lastSelfPidsRefreshAt = Date.now()
}

function ensureSelfPids() {
  if (!selfPidsInitPromise || Date.now() - lastSelfPidsRefreshAt >= SELF_PIDS_REFRESH_MS) {
    selfPidsInitPromise = refreshSelfPids()
  }
  return selfPidsInitPromise
}

function splitAddress(addr) {
  const s = String(addr || '').trim()
  if (s.startsWith('[')) {
    const end = s.indexOf(']')
    return { ip: s.slice(1, end), port: Number(s.slice(end + 2)) }
  }
  const idx = s.lastIndexOf(':')
  return { ip: s.slice(0, idx), port: Number(s.slice(idx + 1)) }
}

function normalizeLocalIp(ip) {
  if (['127.0.0.1', '::1', '0.0.0.0', '::'].includes(ip)) return '127.0.0.1'
  return ip
}

function parseNetstat(text, localSet = localAddressSet()) {
  const rows = []
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^TCP\s+(\S+)\s+(\S+)\s+([A-Z_]+)\s+(\d+)\s*$/i)
    if (!m) continue
    const [, local, remote, stateRaw, pidRaw] = m
    const state = stateRaw.toUpperCase()
    if (state !== 'ESTABLISHED') continue
    const localAddr = splitAddress(local)
    const remoteAddr = splitAddress(remote)
    let source
    let isClient = false
    let isRemoteClient = false
    if (remoteAddr.port === MONITOR_PORT) {
      source = localAddr
      isClient = true
      // 本机访问自身网卡 IP 时也会出现这一行；仅非本机 IP 视为远端入站客户端
      isRemoteClient = !localSet.has(normalizeLocalIp(localAddr.ip))
    } else if (localAddr.port === MONITOR_PORT) {
      source = remoteAddr
      isRemoteClient = !localSet.has(normalizeLocalIp(remoteAddr.ip))
    } else continue
    // 远端入站连接 netstat 仅能给出服务端 socket 的 PID（ollama.exe），不能当作远端进程 PID
    rows.push({
      pid: isRemoteClient ? 0 : Number(pidRaw),
      sourceAddress: `${normalizeLocalIp(source.ip)}:${source.port}`,
      sourcePort: source.port,
      targetPort: MONITOR_PORT,
      state,
      isClient,
      isRemoteClient,
      isServer: !isClient && localAddr.port === MONITOR_PORT,
    })
  }
  // 回环连接会产生客户端/服务端两行，按四元组去重并优先保留客户端侧行（而非服务端 PID）
  const dedup = new Map()
  for (const r of rows) {
    const key = `${r.sourceAddress}:${r.targetPort}:${r.state}`
    const prev = dedup.get(key)
    const better = !prev
      || (r.isClient && !prev.isClient)
      || (r.isClient === prev.isClient && prev.pid === 0 && r.pid !== 0)
    if (better) dedup.set(key, r)
  }
  return [...dedup.values()]
}

const WINDOWS_SNAPSHOT_CMD = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
const WINDOWS_SNAPSHOT_ARGS = ['/d', '/c', 'netstat -ano -p TCP & echo __MD_CONN_SPLIT__ & tasklist /FO CSV /NH']
const pendingPathPids = new Set()

function parseTasklist(text) {
  const map = new Map()
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.trim().match(/^"([^"]*)","(\d+)"/)
    if (m) map.set(Number(m[2]), m[1])
  }
  return map
}

/** 从同一份 netstat 输出提取监听端口 PID，供排除 Ollama 服务回环自连 */
function parseListeningPids(text, port) {
  const pids = new Set()
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.trim().match(/^TCP\s+(\S+)\s+(\S+)\s+LISTENING\s+(\d+)\s*$/i)
    if (!m) continue
    if (splitAddress(m[1]).port === port || splitAddress(m[2]).port === port) {
      pids.add(Number(m[3]))
    }
  }
  return pids
}

/** 按需解析可执行路径并缓存，不阻塞每轮连接与存活检查 */
function resolveMissingPaths(pids) {
  const batch = [...new Set(pids.filter((p) => p > 0))]
    .filter((p) => !pendingPathPids.has(p) && !pidInfoCache.get(p)?.path && !isExcludedConnectionPid(p))
    .slice(0, 12)
  if (batch.length === 0) return
  batch.forEach((p) => pendingPathPids.add(p))
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = [
    '$ids = @(' + batch.join(',') + ')',
    '$res = foreach ($id in $ids) { try { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction Stop; [pscustomobject]@{ pid=$id; path=[string]$p.ExecutablePath } } catch { [pscustomobject]@{ pid=$id; path="" } } }',
    '$res | ConvertTo-Json -Compress',
  ].join('; ')
  void runSystemCommand(ps, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden', '-Command', script,
  ], CONN_COMMAND_TIMEOUT_MS).then((stdout) => {
    const parsed = JSON.parse(stdout.trim() || '[]')
    for (const item of (Array.isArray(parsed) ? parsed : [parsed])) {
      const pid = Number(item && item.pid)
      const prev = pidInfoCache.get(pid)
      if (Number.isInteger(pid) && pid > 0) {
        pidInfoCache.set(pid, { name: prev?.name || '', path: item.path ? String(item.path) : null })
      }
    }
  }).catch(() => {}).finally(() => {
    batch.forEach((p) => pendingPathPids.delete(p))
  })
}

function parseWindowsSnapshot(stdout) {
  const parts = stdout.split(/__MD_CONN_SPLIT__[ \t]*\r?\n/)
  if (parts.length < 2) throw new Error('连接快照格式无效')
  const [netText, taskText] = parts
  const taskProcs = parseTasklist(taskText)
  const alivePids = new Set(taskProcs.keys())
  for (const [pid, name] of taskProcs) {
    const prev = pidInfoCache.get(pid)
    pidInfoCache.set(pid, { name, path: prev?.path || null })
  }
  const serverPids = parseListeningPids(netText, MONITOR_PORT)
  const rows = parseNetstat(netText)
  resolveMissingPaths(rows.filter((r) => !r.isRemoteClient && r.pid > 0).map((r) => r.pid))
  return {
    rows,
    // tasklist 存活检查与 netstat 查询合并为同一次系统命令调用；无有效输出时视为检查失败，不误标僵尸
    alivePids: alivePids.size > 0 ? alivePids : null,
    serverPids,
  }
}

async function readUnixSnapshot() {
  const text = await runSystemCommand('lsof', ['-nP', `-iTCP:${MONITOR_PORT}`, '-sTCP:ESTABLISHED', '-Fpcn'], CONN_COMMAND_TIMEOUT_MS)
  const localSet = localAddressSet()
  const rows = []
  let current = {}
  for (const line of text.split(/\r?\n/)) {
    if (!line) {
      if (current.p && current.n) {
        const pid = Number(current.p)
        const addr = splitAddress(current.n)
        const ip = normalizeLocalIp(addr.ip)
        if (pid > 0) rows.push({
          pid,
          sourceAddress: `${ip}:${addr.port}`,
          sourcePort: addr.port,
          targetPort: MONITOR_PORT,
          state: 'ESTABLISHED',
          isClient: true,
          isRemoteClient: !localSet.has(ip),
        })
      }
      current = {}
      continue
    }
    const code = line[0]
    if (['p', 'c', 'n'].includes(code)) current[code] = line.slice(1)
  }
  const pids = [...new Set(rows.map((r) => r.pid).filter((p) => p > 0))]
  const alivePids = new Set()
  for (const pid of pids) {
    try {
      process.kill(pid, 0)
      alivePids.add(pid)
    } catch (err) {
      if (err && err.code === 'EPERM') alivePids.add(pid)
    }
  }
  for (const pid of pids) {
    if (pidInfoCache.has(pid)) continue
    let name = ''
    let exePath = null
    if (process.platform === 'linux') {
      try { exePath = await fs.promises.readlink(`/proc/${pid}/exe`) } catch {}
      try { name = (await fs.promises.readFile(`/proc/${pid}/comm`, 'utf8')).trim() } catch {}
    } else {
      try {
        const out = await runSystemCommand('ps', ['-p', String(pid), '-o', 'comm='], CONN_COMMAND_TIMEOUT_MS)
        name = out.trim()
      } catch {}
    }
    pidInfoCache.set(pid, { name, path: exePath })
  }
  return { rows, alivePids }
}

/** 单次系统命令调用完成连接查询、PID 存活检查与进程名/路径解析 */
async function readConnectionSnapshot() {
  if (process.platform === 'win32') {
    const stdout = await runSystemCommand(WINDOWS_SNAPSHOT_CMD, WINDOWS_SNAPSHOT_ARGS, CONN_COMMAND_TIMEOUT_MS)
    return parseWindowsSnapshot(stdout)
  }
  return readUnixSnapshot()
}

/** 短连接补采专用：轻量 netstat-only，不占用 tasklist 存活检查开销，避免阻塞 IO 队列 */
async function readNetstatOnly() {
  const netstat = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'netstat.exe')
  const text = await runSystemCommand(netstat, ['-ano', '-p', 'TCP'], CONN_COMMAND_TIMEOUT_MS)
  const rows = parseNetstat(text)
  resolveMissingPaths(rows.filter((r) => !r.isRemoteClient && r.pid > 0).map((r) => r.pid))
  return { rows, alivePids: null, serverPids: parseListeningPids(text, MONITOR_PORT) }
}

// 同一 PID / 同一远端 IP 的多条 ESTABLISHED 连接聚合到 addresses 数组，禁止因重复而覆盖
function buildConnectionEntries(rows) {
  const localSet = localAddressSet()
  const serverPids = new Set(rows.filter((r) => r.isServer && r.pid > 0).map((r) => r.pid))
  let permissionDenied = false
  const byKey = new Map()
  for (const r of rows) {
    const ip = normalizeLocalIp(r.sourceAddress.split(':').slice(0, -1).join(':'))
    const isLocal = localSet.has(ip)
    let key
    let pid
    let processName
    let executablePath
    if (r.isRemoteClient) {
      key = `remote:${ip}`
      pid = 0
      processName = '远程终端'
      executablePath = null
    } else if (r.pid > 0) {
      const info = pidInfoCache.get(r.pid)
      if (!info?.path) permissionDenied = true
      if (isExcludedConnectionPid(r.pid, info, serverPids)) continue
      key = `pid:${r.pid}`
      pid = r.pid
      processName = friendlyProcessName(info?.name)
      executablePath = info?.path || null
    } else continue
    let entry = byKey.get(key)
    if (!entry) {
      entry = { key, pid, processName, executablePath, sourceAddress: ip, isLocal, addresses: [] }
      byKey.set(key, entry)
    }
    entry.addresses.push({ sourceAddress: r.sourceAddress, isLocal })
  }
  return { entries: [...byKey.values()], permissionDenied }
}

function serverPidsFromRows(rows) {
  return new Set(rows.filter((r) => r.isServer && r.pid > 0).map((r) => r.pid))
}

/** 仅在连接断开时写入一条历史，不在连接存续期间反复写盘 */
function writeConnectionHistory(record, disconnectedAt, isZombie = false) {
  const lastSeen = Math.min(Math.max(0, Number(disconnectedAt) || record.lastSeenAt || Date.now()), Date.now())
  const firstSeen = record.firstSeenAt
  const duration = isZombie && Number.isFinite(record.zombieDuration)
    ? Math.max(0, record.zombieDuration)
    : Math.max(0, lastSeen - firstSeen)
  const host = record.sourceAddress.includes(':')
    ? record.sourceAddress.split(':').slice(0, -1).join(':')
    : record.sourceAddress
  connectionStore.addHistory({
    id: `${record.key}:${firstSeen}`,
    caller: record.processName,
    exePath: record.executablePath || '',
    pid: record.pid,
    source: record.isLocal ? '本机' : host,
    firstSeen,
    lastSeen,
    duration,
    isZombie: Boolean(isZombie),
  }, Date.now())
}

function applyConnectionEntries(entries, now, permissionDenied = false, serverPids = null, alivePids = null) {
  // 已存在于 records 中的自身/Ollama 服务 PID 记录，下次 tick 立即删除（不写入历史）
  for (const [key, record] of [...callerRecords]) {
    const info = record.pid > 0 ? pidInfoCache.get(record.pid) : null
    if ((record.pid > 0 && isExcludedConnectionPid(record.pid, info, serverPids)) || isSelfExecutable(record.executablePath)) {
      callerRecords.delete(key)
      if (record.pid > 0) pidInfoCache.delete(record.pid)
    }
  }
  // 僵尸连接超过 30 分钟自动移入历史组，断开时间取 PID 消失时刻
  for (const [key, record] of [...callerRecords]) {
    if (record.isZombie && record.zombieAt !== null && now - record.zombieAt >= ZOMBIE_AUTO_HISTORY_MS) {
      writeConnectionHistory(record, record.zombieAt, true)
      zombieArchived.set(key, record.firstSeenAt)
      callerRecords.delete(key)
    }
  }
  const activeKeys = new Set()
  for (const entry of entries) {
    const info = entry.pid > 0 ? pidInfoCache.get(entry.pid) : null
    if (isExcludedConnectionPid(entry.pid, info, serverPids) || isSelfExecutable(entry.executablePath)) continue
    // 已归档僵尸：原进程复活视为新会话，否则保持归档态不再重复写入活跃组或历史
    if (zombieArchived.has(entry.key)) {
      if (entry.pid > 0 && alivePids && alivePids.has(entry.pid)) zombieArchived.delete(entry.key)
      else { activeKeys.add(entry.key); continue }
    }
    const concurrentConnections = entry.addresses.length
    const firstAddr = entry.addresses[0]
    activeKeys.add(entry.key)
    const prev = callerRecords.get(entry.key)
    if (prev) {
      // 进程复活则解除僵尸态，重新开始计时
      if (prev.isZombie && entry.pid > 0 && alivePids && alivePids.has(entry.pid)) {
        prev.isZombie = false
        prev.zombieAt = null
        prev.zombieDuration = null
        prev.firstSeenAt = now
      }
      prev.pid = entry.pid
      prev.processName = entry.processName
      prev.executablePath = entry.executablePath
      prev.sourceAddress = firstAddr ? firstAddr.sourceAddress : entry.sourceAddress
      prev.isLocal = firstAddr ? firstAddr.isLocal : entry.isLocal
      prev.status = 'active'
      prev.concurrentConnections = concurrentConnections
      prev.peakConnections = Math.max(prev.peakConnections, concurrentConnections)
      if (!prev.isZombie) prev.lastSeenAt = now
      prev.disconnectedAt = null
    } else {
      callerRecords.set(entry.key, {
        key: entry.key,
        pid: entry.pid,
        processName: entry.processName,
        executablePath: entry.executablePath,
        sourceAddress: firstAddr ? firstAddr.sourceAddress : entry.sourceAddress,
        isLocal: firstAddr ? firstAddr.isLocal : entry.isLocal,
        status: 'active',
        concurrentConnections,
        peakConnections: concurrentConnections,
        firstSeenAt: now,
        lastSeenAt: now,
        disconnectedAt: null,
        isZombie: false,
        zombieAt: null,
        zombieDuration: null,
      })
    }
    // 僵尸检测：PID 已不存在但 TCP 连接仍在；存活检查失败（alivePids 为空）时不标记
    const current = callerRecords.get(entry.key)
    if (current && !current.isZombie && current.pid > 0 && alivePids !== null && !alivePids.has(current.pid)) {
      current.isZombie = true
      current.zombieAt = now
      current.zombieDuration = Math.max(0, now - current.firstSeenAt)
    }
  }
  // 本轮已消失的连接：断开时间取最后确认存活时刻（僵尸取 PID 消失时刻），写入历史并移出活跃组
  for (const [key, record] of [...callerRecords]) {
    if (!activeKeys.has(key)) {
      writeConnectionHistory(
        record,
        record.isZombie && record.zombieAt !== null ? record.zombieAt : record.lastSeenAt,
        Boolean(record.isZombie),
      )
      callerRecords.delete(key)
    }
  }
  for (const key of [...zombieArchived.keys()]) {
    if (!activeKeys.has(key)) zombieArchived.delete(key)
  }
  // 清理已不存在 PID 的进程信息缓存，避免 PID 复用取到旧路径
  const activePids = new Set([...entries.map((e) => e.pid).filter((p) => p > 0), ...(serverPids || [])])
  for (const pid of [...pidInfoCache.keys()]) {
    if (!activePids.has(pid)) pidInfoCache.delete(pid)
  }
  return {
    records: [...callerRecords.values()],
    history: connectionStore.getHistory(),
    retention: connectionStore.getStats(),
    permissionDenied,
  }
}

async function collectConnections() {
  if (connCollectInFlight) {
    return { ok: true, ...connectionSnapshot() }
  }
  connCollectInFlight = true
  try {
    await ensureSelfPids()
    const { rows, alivePids, serverPids: listenPids } = await readConnectionSnapshot()
    connTimeouts = 0
    const serverPids = new Set([...(listenPids || []), ...serverPidsFromRows(rows)])
    const { entries, permissionDenied } = buildConnectionEntries(rows)
    return { ok: true, ...applyConnectionEntries(entries, Date.now(), permissionDenied, serverPids, alivePids) }
  } catch (err) {
    connTimeouts += 1
    if (connTimeouts >= CONN_FAIL_LIMIT) {
      return { ok: false, error: '连接信息获取失败', ...connectionSnapshot() }
    }
    return { ok: true, ...connectionSnapshot() }
  } finally {
    connCollectInFlight = false
  }
}

function connectionSnapshot() {
  return {
    records: [...callerRecords.values()],
    history: connectionStore.getHistory(),
    retention: connectionStore.getStats(),
    permissionDenied: false,
  }
}

/** 主进程高频轻量采样，专用于捕获两次 UI 轮询之间结束的短连接 */
async function sampleConnectionsLight() {
  if (!connWatchEnabled || connSamplingInFlight) return
  connSamplingInFlight = true
  try {
    await ensureSelfPids()
    const { rows, alivePids, serverPids: listenPids } = process.platform === 'win32'
      ? await readNetstatOnly()
      : await readUnixSnapshot()
    const serverPids = new Set([...(listenPids || []), ...serverPidsFromRows(rows)])
    const { entries, permissionDenied } = buildConnectionEntries(rows)
    applyConnectionEntries(entries, Date.now(), permissionDenied, serverPids, alivePids)
  } catch {
    // 单次采样失败不影响下一轮，也不计入失败态
  } finally {
    connSamplingInFlight = false
  }
}

function setConnectionWatch(active) {
  const enable = Boolean(active)
  if (enable === connWatchEnabled) return
  connWatchEnabled = enable
  if (enable) {
    connWatchTimer = setInterval(() => void sampleConnectionsLight(), CONN_WATCH_MS)
    void sampleConnectionsLight()
  } else if (connWatchTimer) {
    clearInterval(connWatchTimer)
    connWatchTimer = null
  }
}

async function detectPortOccupancy() {
  const net = require('node:net')
  let listening = false
  try {
    await new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: MONITOR_PORT })
      sock.setTimeout(800)
      sock.once('connect', () => { sock.destroy(); resolve() })
      sock.once('error', reject)
      sock.once('timeout', () => { sock.destroy(); reject(new Error('timeout')) })
    })
    listening = true
  } catch {
    listening = false
  }
  if (!listening) return { occupied: false, pid: null, processName: null, executablePath: null }
  let pid = null
  let processName = null
  let executablePath = null
  if (process.platform === 'win32') {
    try {
      const text = await runSystemCommand(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'netstat.exe'), ['-ano', '-p', 'TCP'])
      for (const line of text.split(/\r?\n/)) {
        const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i)
        if (m && Number(m[1]) === MONITOR_PORT && Number(m[2]) > 0) { pid = Number(m[2]); break }
      }
      if (pid) {
        const [info] = await resolvePidInfoBatch([pid])
        processName = info?.name ? friendlyProcessName(info.name) : null
        executablePath = info?.path || null
      }
    } catch {}
  }
  return { occupied: true, pid, processName, executablePath }
}

// 系统托盘：点击窗口关闭按钮隐藏到托盘，只有托盘菜单「退出 ModelDeck」才真正退出
// 托盘与窗口图标统一取自应用程序自身（exe 内嵌图标），仅获取失败时回退内嵌 PNG
const TRAY_ICON_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABBElEQVR42mNgQAKcktYOki6L1ivH3nmvmvz6PzUxyEyQ2SA7GLABcbvJ86ltKS4MsmvALMdwBChI6G05DIOjAxQvA+UAkN0MtEhwpCRMhoGyHIaHhgPK5336f+LGLzBNTbVEOwAZ+DW8x6kOJIcMaOKAa49+41QHkqO5A0Bgwe5vGGpAYuiAZg4AgcwpH+HyIDY2QFMHfPz6779D2TswBrHp5oCW5V/gbFBqB2FscjRzAIi/+9xPDN+CxLCppYkDjHPfoAQ7iA0So5sDQDim6wNcDMTGp5YmDoAVPOgFE10dQKnaUQcMHQeMNkho6oABb5QOeLN8wDsmA941GxSd04HsngMA8UUrjdpPuVEAAAAASUVORK5CYII='
let appIcon = null
let tray = null
let isQuitting = false

async function resolveAppIcon() {
  try {
    const icon = await app.getFileIcon(process.execPath, { size: 'normal' })
    if (icon && !icon.isEmpty()) return icon
  } catch {}
  return nativeImage.createFromDataURL(TRAY_ICON_DATA_URL)
}

function showMainWindow() {
  if (!win || win.isDestroyed()) { createWindow(); return }
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.focus()
}

function hideToTray() {
  if (!win || win.isDestroyed()) return
  win.hide()
}

function quitApp() {
  if (isQuitting) return
  isQuitting = true
  app.quit()
}

function createTray() {
  if (tray || !app.isReady()) return
  tray = new Tray(appIcon || nativeImage.createFromDataURL(TRAY_ICON_DATA_URL))
  tray.setToolTip('ModelDeck - 本地模型监控')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示 ModelDeck', click: () => showMainWindow() },
    { type: 'separator' },
    { label: '退出 ModelDeck', click: () => quitApp() },
  ]))
  // 左键单击/双击只把窗口带回前台，隐藏统一由窗口关闭按钮完成，避免双击状态来回切换
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
}

function destroyTray() {
  if (!tray) return
  tray.destroy()
  tray = null
}

function createWindow() {
  const preload = path.join(__dirname, 'preload.cjs')
  win = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 320,
    minHeight: 480,
    show: false,
    icon: appIcon || undefined,
    backgroundColor: '#F5F5F5',
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  const distIndex = path.join(__dirname, '..', 'dist', 'index.html')
  if (fs.existsSync(distIndex)) {
    win.loadFile(distIndex)
  } else {
    win.loadURL('http://127.0.0.1:5173')
  }
  const emitPauseState = () => {
    if (!win || win.isDestroyed()) return
    const paused = win.isMinimized() || !win.isVisible()
    win.webContents.send('deck:pauseState', { paused })
  }
  win.once('ready-to-show', () => { win.show(); emitPauseState() })
  win.on('minimize', emitPauseState)
  win.on('restore', emitPauseState)
  win.on('show', emitPauseState)
  win.on('hide', emitPauseState)
  win.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    hideToTray()
  })
  win.on('closed', () => { win = null })
}

function usageRange(raw) {
  const unit = raw && raw.unit === 'hour' ? 'hour' : 'day'
  const allowed = unit === 'hour' ? [1, 6, 12, 24] : [3, 7, 14, 30]
  const value = allowed.includes(Number(raw?.value)) ? Number(raw.value) : (unit === 'hour' ? 6 : 7)
  return { unit, value }
}

ipcMain.handle('deck:system', async () => ({ ...getSystemSnapshot(), ...(await sampleNetwork()) }))
ipcMain.handle('deck:gpu', async () => gpuService.getInfo(false))
ipcMain.handle('deck:gpuRetry', async () => gpuService.retry())
ipcMain.handle('deck:gpuAuth', async () => gpuService.authorize())
ipcMain.handle('model:detail', async (_e, rawName) => {
  const name = String(rawName || '').trim()
  if (!name) return { ok: false, error: '缺少模型名称' }
  try {
    const res = await backendRequest('ollama', '/api/show', {
      method: 'POST',
      body: JSON.stringify({ name }),
    })
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      return { ok: false, error: (res.data && res.data.error) || `读取模型详情失败（HTTP ${res.status}）` }
    }
    const d = res.data
    const details = d.details || {}
    const caps = Array.isArray(d.capabilities) ? d.capabilities.filter((x) => typeof x === 'string') : []
    const modelfile = typeof d.modelfile === 'string' ? d.modelfile : null
    // 部分旧版 Ollama /api/show 不返回 capabilities，从 Modelfile / 模型名推断能力标签
    if (caps.length === 0 && modelfile) {
      if (/\bvision\b|llava|vl\b/i.test(modelfile)) caps.push('vision')
      if (/tools?\b/i.test(modelfile)) caps.push('tools')
      if (/thinking|think\b/i.test(modelfile)) caps.push('thinking')
    }
    if (caps.length === 0) {
      if (/llava|vl\b|vision/i.test(name)) caps.push('vision')
      if (/qwen3|deepseek-r1|thinking/i.test(name)) caps.push('thinking')
    }
    // 模板含 image_count 表示支持图片输入，补齐 Ollama 旧版未上报的 vision 能力
    if (!caps.includes('vision') && /\bimage_count\b|\bimage_url\b/i.test(`${modelfile || ''} ${d.template || ''}`)) {
      caps.push('vision')
    }
    return {
      ok: true,
      name,
      modelfile,
      parameters: typeof d.parameters === 'string' ? d.parameters : null,
      template: typeof d.template === 'string' ? d.template : null,
      system: typeof d.system === 'string' ? d.system : null,
      modifiedAt: d.modified_at ? Date.parse(d.modified_at) || null : null,
      digest: typeof d.digest === 'string' ? d.digest : null,
      sizeBytes: d.size !== undefined && Number.isFinite(Number(d.size)) ? Number(d.size) : null,
      capabilities: caps,
      family: details.family || null,
      parameterSize: details.parameter_size || null,
      quantizationLevel: details.quantization_level || null,
    }
  } catch (err) {
    return { ok: false, error: err.message || '读取模型详情失败' }
  }
})
ipcMain.handle('model:residentList', () => {
  try { return { ok: true, models: usageService.getResidentModels() } }
  catch (err) { return { ok: false, models: [], error: err.message || '读取常驻模型失败' } }
})
ipcMain.handle('model:setResident', async (_e, rawName, rawResident) => {
  const name = String(rawName || '').trim()
  const resident = Boolean(rawResident)
  if (!name) return { ok: false, error: '缺少模型名称' }
  try {
    if (resident) {
      const serviceRes = await ollamaService.start()
      if (!serviceRes.ok) return { ok: false, error: serviceRes.error || 'Ollama 服务启动失败' }
      const warm = await warmupOllamaModel(name, 180000, -1, false)
      if (!warm.ok) return warm
    } else {
      const unload = await unloadOllamaModel(name)
      if (!unload.ok) return unload
    }
    return await usageService.setModelResident(name, resident)
  } catch (err) {
    return { ok: false, error: err.message || '更新常驻状态失败' }
  }
})
ipcMain.handle('model:delete', async (_e, rawName) => {
  const name = String(rawName || '').trim()
  if (!name) return { ok: false, error: '缺少模型名称' }
  try {
    // 常驻模型先卸载再删除，超时 10s；卸载失败中止删除
    if (usageService.getResidentModels().includes(name)) {
      const unload = await unloadOllamaModel(name, 10000)
      if (!unload.ok) return { ok: false, error: `卸载失败，无法删除：${unload.error || '未知错误'}` }
    }
    const res = await backendRequest('ollama', '/api/delete', {
      method: 'DELETE',
      body: JSON.stringify({ name }),
    })
    if (!res.ok) return { ok: false, error: (res.data && res.data.error) || `删除失败（HTTP ${res.status}）` }
    await usageService.markModelDeleted(name)
    modelProbe.clear(name)
    runningModelLoadedAt.delete(name)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message || '删除模型失败' }
  }
})
ipcMain.handle('model:saveModelfile', async (_e, rawName, rawModelfile) => {
  const name = String(rawName || '').trim()
  const modelfile = String(rawModelfile || '')
  if (!name || !modelfile.trim()) return { ok: false, error: '模型名称与 Modelfile 不能为空' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120000)
  try {
    const res = await fetch(new URL('/api/create', DEFAULT_BACKENDS.ollama).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name, modelfile }),
      signal: controller.signal,
    })
    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try { const d = await res.json(); if (d && d.error) detail = d.error } catch {}
      return { ok: false, error: detail }
    }
    modelProbe.clear(name)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? '保存超时' : (err.message || '保存 Modelfile 失败') }
  } finally {
    clearTimeout(timer)
  }
})
ipcMain.handle('usage:getModelStats', (_e, rawName) => {
  try { return usageService.getModelStats(String(rawName || '')) }
  catch (err) { return { ok: false, error: err.message || '读取模型用量失败' } }
})
ipcMain.handle('deck:portOccupancy', async () => {
  try { return await detectPortOccupancy() }
  catch (err) { return { occupied: false, pid: null, processName: null, executablePath: null, error: err.message || '端口检测失败' } }
})
ipcMain.handle('deck:openModelLibrary', async () => {
  try {
    await shell.openExternal('https://ollama.com/library')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message || '打开模型库失败' }
  }
})
/** 运行中模型的真实观测加载时刻：首次确认进入 /api/ps 时记录，卸载后清除 */
const runningModelLoadedAt = new Map()
ipcMain.handle('deck:runningModels', async () => {
  try {
    const res = await enqueueIo(() => collectRunningModels({ ollamaExePath }))
    const names = new Set((res.models || []).map((m) => m.name))
    for (const key of runningModelLoadedAt.keys()) if (!names.has(key)) runningModelLoadedAt.delete(key)
    const now = Date.now()
    for (const name of names) if (!runningModelLoadedAt.has(name)) runningModelLoadedAt.set(name, now)
    return { ...res, loadedAtByModel: Object.fromEntries(runningModelLoadedAt) }
  } catch (err) {
    return { ok: false, models: [], source: 'none', loadedAtByModel: {}, error: err.message || '读取运行中模型失败' }
  }
})
ipcMain.handle('deck:request', (_e, kind, reqPath, init) => backendRequest(kind, reqPath, init))
ipcMain.handle('deck:config', (_e, modelId) => buildModelConfig(String(modelId || '')))
ipcMain.handle('deck:connections', async () => {
  try {
    return await collectConnections()
  } catch (err) {
    return { ok: false, error: err.message || '连接信息获取失败', ...connectionSnapshot() }
  }
})
ipcMain.handle('deck:reauthorize', () => {
  pidInfoCache.clear()
  return { ok: true }
})
ipcMain.on('deck:connectionMonitor', (_e, active) => setConnectionWatch(active))
ipcMain.handle('deck:revealKey', (_e, modelId) => {
  try {
    const cfg = readConfigFile().models?.[String(modelId || '')]
    if (!cfg || !cfg.requiresAuth) return { ok: false, error: '此模型无需 API Key' }
    const plain = decryptApiKey(storedApiKeyFor(cfg))
    return plain ? { ok: true, apiKey: plain } : { ok: false, error: '未找到可解密的 API Key' }
  } catch (err) {
    return { ok: false, error: `读取配置文件失败：${err.message}` }
  }
})
ipcMain.handle('deck:copyKey', (_e, modelId) => {
  try {
    const cfg = readConfigFile().models?.[String(modelId || '')]
    if (!cfg || !cfg.requiresAuth) return { ok: false, error: '此模型无需 API Key' }
    const plain = decryptApiKey(storedApiKeyFor(cfg))
    if (!plain) return { ok: false, error: '未找到可解密的 API Key' }
    clipboard.writeText(plain)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: `读取配置文件失败：${err.message}` }
  }
})
ipcMain.handle('ollama:getStatus', async () => {
  try {
    const status = await ollamaService.getStatus()
    syncOllamaServiceInfo(status)
    return { ok: true, status }
  } catch (err) {
    return { ok: false, error: err.message || '读取服务状态失败' }
  }
})
ipcMain.handle('ollama:check', async () => {
  try {
    const status = await ollamaService.checkNow()
    syncOllamaServiceInfo(status)
    return { ok: true, status }
  } catch (err) {
    return { ok: false, error: err.message || '服务检测失败' }
  }
})
ipcMain.handle('ollama:start', async () => {
  try {
    return await ollamaService.start()
  } catch (err) {
    return { ok: false, error: err.message || '启动服务失败' }
  }
})
ipcMain.handle('ollama:stop', async () => {
  try {
    return await ollamaService.stop()
  } catch (err) {
    return { ok: false, error: err.message || '停止服务失败' }
  }
})
ipcMain.handle('ollama:restart', async () => {
  try {
    return await ollamaService.restart()
  } catch (err) {
    return { ok: false, error: err.message || '重启服务失败' }
  }
})
ipcMain.handle('ollama:readLog', async () => {
  try {
    return await ollamaService.readLog()
  } catch (err) {
    return { ok: false, path: null, lines: [], truncated: false, size: 0, mtime: null, error: err.message || '读取服务日志失败' }
  }
})
ipcMain.handle('ollama:openLog', async () => ollamaService.openLog())
ipcMain.handle('ollama:getAutoStart', async () => {
  try {
    return { ok: true, autoStart: await ollamaService.getAutoStart() }
  } catch (err) {
    return { ok: false, error: err.message || '读取自启设置失败' }
  }
})
ipcMain.handle('ollama:setAutoStart', async (_e, enable) => {
  try {
    return await ollamaService.setAutoStart(Boolean(enable))
  } catch (err) {
    return { success: false, error: err.message || '修改自启设置失败' }
  }
})
ipcMain.handle('ollama:openServicesMsc', async () => ollamaService.openServicesMsc())
ipcMain.handle('ollama:openInstallDir', async () => ollamaService.openInstallDir())
ipcMain.handle('ollama:modelDirSize', async (_e, force) => {
  try {
    return await enqueueIo(() => ollamaService.calculateModelDirSize(Boolean(force)))
  } catch (err) {
    return { ok: false, dir: null, sizeGB: null, partialPermission: false, error: err.message || '计算目录空间失败' }
  }
})
ipcMain.handle('ollama:measureModel', async (_e, modelId) => {
  try {
    return await modelProbe.measure(modelId)
  } catch (err) {
    return { ok: false, error: err.message || '实测请求失败' }
  }
})
ipcMain.handle('ollama:clearMeasureCache', async (_e, modelId) => modelProbe.clear(modelId))

ipcMain.handle('usage:getStatus', async () => {
  try {
    return { ok: true, status: await usageService.refresh() }
  } catch (err) {
    return { ok: false, error: err.message || '读取用量状态失败' }
  }
})
ipcMain.handle('usage:getSummary', (_e, rawRange) => {
  try { return usageService.getSummary(usageRange(rawRange)) }
  catch (err) { return { ok: false, error: err.message || '读取用量概览失败' } }
})
ipcMain.handle('usage:getRecords', (_e, rawRange, page, pageSize) => {
  try { return usageService.getRecords(usageRange(rawRange), Number(page) || 1, Number(pageSize) || 30) }
  catch (err) { return { ok: false, total: 0, records: [], error: err.message || '读取用量明细失败' } }
})
ipcMain.handle('usage:getGroupStats', (_e, rawRange, by) => {
  try { return usageService.getGroupStats(usageRange(rawRange), by === 'caller' ? 'caller' : 'model') }
  catch (err) { return { ok: false, by: 'model', items: [], totalRequests: 0, totalTokens: null, error: err.message || '读取分组统计失败' } }
})
ipcMain.handle('usage:exportCsv', (_e, rawRange) => {
  try { return usageService.exportCsv(usageRange(rawRange)) }
  catch (err) { return { ok: false, error: err.message || '导出 CSV 失败' } }
})
ipcMain.handle('usage:setLogPath', async (_e, filePath) => {
  try { return await usageService.setLogPath(filePath) }
  catch (err) { return { ok: false, error: err.message || '设置日志路径失败' } }
})
ipcMain.handle('usage:openLogDir', () => usageService.openLogDir())
ipcMain.handle('deck:control', async (_e, action, model) => {
  if (action === 'stop') {
    const res = await ollamaService.stop()
    return { ok: Boolean(res.ok), error: res.ok ? undefined : (res.error || '停止 Ollama 服务失败') }
  }
  if (action === 'start') {
    const modelId = model ? String(model) : ''
    if (!modelId) return { ok: false, error: '缺少模型名称' }
    const serviceRes = await ollamaService.start()
    if (!serviceRes.ok) {
      return { ok: false, error: serviceRes.error || 'Ollama 服务启动失败' }
    }
    return warmupOllamaModel(modelId)
  }
  return { ok: false, error: `未知操作 ${action}` }
})

ollamaService.onStateChange = (status) => {
  syncOllamaServiceInfo(status)
  if (status?.state === 'running' && !residentAutoLoaded) void autoLoadResidentModels()
  if (win && !win.isDestroyed()) win.webContents.send('ollama:stateChanged', status)
}
// 单实例：避免双击快捷方式生成多个托盘图标与重复采集
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => showMainWindow())
  app.on('before-quit', () => {
    isQuitting = true
    destroyTray()
    setConnectionWatch(false)
    connectionStore.dispose()
    ollamaService.dispose()
    void usageService.dispose()
  })
  app.whenReady().then(async () => {
    appIcon = await resolveAppIcon()
    createTray()
    createWindow()
    connectionStore.init()
    void usageService.init()
    void ollamaService.getStatus().then((st) => {
      syncOllamaServiceInfo(st)
      if (st?.executablePath) {
        usageService.setLogPathHint(path.join(path.dirname(st.executablePath), 'logs', 'server.log'))
      }
    }).then((st) => {
      if (st?.state === 'running' && !residentAutoLoaded) void autoLoadResidentModels()
    }).catch(() => {})
    app.on('activate', () => showMainWindow())
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !isQuitting) quitApp() })
}
