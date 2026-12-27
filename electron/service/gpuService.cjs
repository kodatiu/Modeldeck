// 主进程 GPU 指标采集：
// Windows: nvidia-smi → Win32_VideoController(CIM)
// macOS: system_profiler/ioreg + powermetrics（Apple Silicon 统一内存标签，授权提示）
// Linux: nvidia-smi → rocm-smi → /sys/class/drm gpu_busy_percent
// 单任务互斥、2s 超时 kill 子进程、连续 3 次全部失败进入失败态；渲染层不接触命令。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const DEFAULT_TIMEOUT_MS = 2000
const COUNTER_TIMEOUT_MS = 3000
const FAIL_LIMIT = 3
const CACHE_MS = 900
const VIRTUAL_ADAPTER_RE = /(idd|virtual display|remote display|parsec|microsoft basic display|basic render)/i
const VIRTUAL_ADAPTER_EXACT_RE = /^orayidd/i
// 核显/APU 共享系统内存；AdapterRAM 常为 32 位截断值，不可当作独立显存总量
const INTEGRATED_GPU_RE = /(radeon\s*(?:\(tm\))?\s*(?:graphics|\d{3,4}m\b)|vega\s+\d|intel(?:\(r\))?\s+.*(?:uhd|hd graphics|iris|graphics)|apple\s+m\d|集成)/i
const AUTH_ERROR_RE = /(root|administrator|permission denied|not authorized|sudo|privileg)/i

function numOrNull(value) {
  if (value === null || value === undefined) return null
  const s = String(value).trim().replace(/[%,]/g, '')
  if (!s || /^n\/a$/i.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

function sizeGbOrNull(raw) {
  if (raw === null || raw === undefined) return null
  const m = String(raw).trim().match(/([\d.]+)\s*(GB|MB|GiB|MiB|B)/i)
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n)) return null
  const unit = m[2].toUpperCase()
  if (unit === 'GB' || unit === 'GIB') return Math.round(n * 10) / 10
  if (unit === 'MB' || unit === 'MIB') return Math.round((n / 1024) * 10) / 10
  if (unit === 'B') return Math.round((n / 1024 ** 3) * 100) / 100
  return null
}

function mbToGb(value, digits = 1) {
  const n = numOrNull(value)
  return n === null ? null : Math.round((n / 1024) * 10 ** digits) / 10 ** digits
}

function runCommand(file, args, timeoutMs, ioExecutor) {
  const task = () => new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      try { child.kill('SIGKILL') } catch {}
      const err = new Error('GPU 采集超时')
      err.timedOut = true
      reject(err)
    }, timeoutMs)
    child.stdout.on('data', (d) => { stdout += d.toString('utf8') })
    child.stderr.on('data', (d) => { stderr += d.toString('utf8') })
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
      else {
        const msg = stderr.trim().slice(-240) || `命令退出码 ${code}`
        const err = new Error(msg)
        err.needsAuth = AUTH_ERROR_RE.test(msg)
        reject(err)
      }
    })
  })
  return ioExecutor ? ioExecutor(task) : task()
}

function emptyCard(name = null, extra = {}) {
  return {
    name,
    utilization: null,
    vramUsedGB: null,
    vramTotalGB: null,
    vramPeakGB: null,
    powerW: null,
    powerLimitW: null,
    temperatureC: null,
    unifiedMemory: false,
    integrated: false,
    needsAuth: false,
    ...extra,
  }
}

function parseNvidiaSmi(stdout) {
  const cards = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const cols = trimmed.split(',').map((s) => s.trim())
    if (cols.length < 7) continue
    const [name, util, used, total, power, limit, temp] = cols
    cards.push(emptyCard(name && !/^n\/a$/i.test(name) ? name : null, {
      utilization: numOrNull(util),
      vramUsedGB: mbToGb(used),
      vramTotalGB: mbToGb(total),
      powerW: numOrNull(power),
      powerLimitW: numOrNull(limit),
      temperatureC: numOrNull(temp),
    }))
  }
  return cards
}

async function collectNvidia(timeoutMs, ioExecutor) {
  const args = [
    '--query-gpu=name,utilization.gpu,memory.used,memory.total,power.draw,power.limit,temperature.gpu',
    '--format=csv,noheader,nounits',
  ]
  return parseNvidiaSmi(await runCommand('nvidia-smi', args, timeoutMs, ioExecutor))
}

async function collectWindowsCim(timeoutMs, ioExecutor) {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = '$gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ name = [string]$_.Name; ram = [double]$_.AdapterRAM } }); $mem = [double](Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory; [pscustomobject]@{ gpu = $gpu; totalMemory = $mem } | ConvertTo-Json -Compress -Depth 4'
  const stdout = await runCommand(ps, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden', '-Command', script,
  ], timeoutMs, ioExecutor)
  let parsed
  try { parsed = JSON.parse(stdout.trim() || '{}') } catch { return [] }
  const list = Array.isArray(parsed?.gpu) ? parsed.gpu : (parsed?.gpu ? [parsed.gpu] : [])
  const sysMemBytes = Number(parsed?.totalMemory) || 0
  const sysTotalGB = sysMemBytes > 0 ? Math.round((sysMemBytes / 1024 ** 3) * 10) / 10 : null
  return list
    .filter((item) => item && typeof item.name === 'string' && item.name.trim())
    .filter((item) => !VIRTUAL_ADAPTER_RE.test(item.name) && !VIRTUAL_ADAPTER_EXACT_RE.test(item.name))
    .map((item) => {
      const name = item.name.trim()
      const integrated = INTEGRATED_GPU_RE.test(name)
      if (integrated) {
        // 核显：总量取系统物理内存，已用保持 null（显示「—」），绝不以 AdapterRAM 冒充显存
        return emptyCard(name, { integrated: true, vramTotalGB: sysTotalGB, vramUsedGB: null })
      }
      let bytes = Number(item.ram) || 0
      if (bytes < 0) bytes += 4294967296 // CIM AdapterRAM 为 32 位有符号值
      return emptyCard(name, {
        vramTotalGB: bytes > 0 ? Math.round((bytes / 1024 ** 3) * 10) / 10 : null,
      })
    })
}

/** 解析 Get-Counter '\GPU Engine(*)\Utilization Percentage' 的实例名与数值 */
function parseWindowsGpuCounter(stdout) {
  let parsed
  try { parsed = JSON.parse(stdout.trim() || '[]') } catch { return null }
  const items = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : [])
  const values = []
  for (const item of items) {
    if (!item || typeof item.instance !== 'string') continue
    const val = numOrNull(item.value)
    if (val === null) continue
    values.push({ instance: item.instance, value: val })
  }
  if (values.length === 0) return null
  // 仅接受 3D / Compute 引擎，明确排除 Copy / Video*；无匹配视为采集失败，禁止回退全实例平均值
  const excluded = /_engtype_(copy|videodecode|videoencode|videoprocessing)/i
  const pool = values.filter((v) =>
    /_engtype_3d|_engtype_compute/i.test(v.instance) && !excluded.test(v.instance))
  if (pool.length === 0) return null
  return Math.round(Math.max(...pool.map((v) => v.value)))
}

async function collectWindowsGpuEngine(ioExecutor) {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = "Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval 1 -MaxSamples 1 | ForEach-Object { $_.CounterSamples } | ForEach-Object { [pscustomobject]@{ instance = [string]$_.InstanceName; value = [double]$_.CookedValue } } | ConvertTo-Json -Compress"
  const stdout = await runCommand(ps, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden', '-Command', script,
  ], COUNTER_TIMEOUT_MS, ioExecutor)
  return parseWindowsGpuCounter(stdout)
}

/** Windows 核显链：Get-Counter 利用率 → Win32_VideoController 名称与系统内存总量 */
async function collectWindowsIntegrated(ioExecutor) {
  let utilization = null
  try { utilization = await collectWindowsGpuEngine(ioExecutor) } catch {}
  const cards = await collectWindowsCim(DEFAULT_TIMEOUT_MS, ioExecutor)
  if (utilization !== null) {
    for (const card of cards) {
      if (card.utilization === null) card.utilization = utilization
    }
  }
  return cards
}

function parsePowermetricsGpu(text) {
  // powermetrics 不同版本字段略有差异；未出现的指标保持 null，不生成占位值
  const utilMatch = text.match(/(?:GPU\s+(?:HW\s+active\s+)?utilization|GPU\s+HW\s+active\s+residency)\s*:\s*([\d.]+)\s*%/i)
  const powerMatch = text.match(/GPU\s+Power\s*:\s*([\d.]+)\s*(mW|W)/i)
  const memMatch = text.match(/(?:GPU\s+(?:Memory|VRAM)\s+(?:used|allocated)|GPU\s+memory\s+used)\s*:\s*([\d.]+\s*(?:GB|MB|GiB|MiB))/i)
  return {
    utilization: utilMatch ? numOrNull(utilMatch[1]) : null,
    powerW: powerMatch
      ? Math.round((numOrNull(powerMatch[1]) * (/mw/i.test(powerMatch[2]) ? 0.001 : 1)) * 10) / 10
      : null,
    vramUsedGB: memMatch ? sizeGbOrNull(memMatch[1]) : null,
  }
}

function parseSystemProfilerDisplays(stdout) {
  let parsed
  try { parsed = JSON.parse(stdout) } catch { return [] }
  const items = parsed?.SPDisplaysDataType || []
  const cards = []
  for (const item of items) {
    const spdisplays = item.sppci_models || item.spdisplays_ndrvs || []
    const list = Array.isArray(spdisplays) ? spdisplays : [spdisplays]
    for (const gpu of list) {
      if (!gpu || typeof gpu !== 'object') continue
      const name = gpu._name || item.sppci_model || null
      if (!name) continue
      const vramRaw = gpu.spdisplays_vram || gpu.spdisplays_vram_shared || ''
      cards.push(emptyCard(String(name), {
        vramTotalGB: sizeGbOrNull(vramRaw),
        integrated: INTEGRATED_GPU_RE.test(String(name)) && !/Apple\s+M\d/i.test(String(name)),
      }))
    }
  }
  return cards
}

function parseIoregGpuNames(stdout) {
  const names = []
  const re = /"([^"]*(?:GPU|Display|Graphics|Apple M\d+)[^"]*)"\s*=\s*\{/gi
  let m
  while ((m = re.exec(stdout)) && names.length < 4) {
    const name = m[1].trim()
    if (name && !/^IO|^IOService/i.test(name) && !names.includes(name)) names.push(name)
  }
  return names
}

async function collectMacOS(timeoutMs, ioExecutor, options = {}) {
  let cards = []
  try {
    const out = await runCommand('system_profiler', ['SPDisplaysDataType', '-json'], timeoutMs, ioExecutor)
    cards = parseSystemProfilerDisplays(out)
  } catch {}
  if (cards.length === 0) {
    try {
      const ioregOut = await runCommand('ioreg', ['-r', '-c', 'IOGPU', '-l', '-w0'], timeoutMs, ioExecutor)
      cards = parseIoregGpuNames(ioregOut).map((name) => emptyCard(name))
    } catch { return [] }
  }
  if (cards.length === 0) return []

  // Apple Silicon 统一内存架构检测：显存区块标签改为「统一内存」，显存总量取统一内存容量，
  // 已用值只取 GPU 实际占用（powermetrics），绝不拿系统总内存占用充当 GPU 显存占用。
  let isAppleSilicon = false
  let unifiedTotalGB = null
  try {
    const [armOut, memOut] = await Promise.all([
      runCommand('sysctl', ['-n', 'hw.optional.arm64'], timeoutMs, ioExecutor),
      runCommand('sysctl', ['-n', 'hw.memsize'], timeoutMs, ioExecutor),
    ])
    isAppleSilicon = armOut.trim() === '1' || /Apple\s+M\d/i.test(cards[0].name || '')
    const bytes = Number(memOut.trim())
    if (isAppleSilicon && Number.isFinite(bytes) && bytes > 0) unifiedTotalGB = Math.round((bytes / 1024 ** 3) * 10) / 10
  } catch {}
  if (isAppleSilicon) {
    for (const card of cards) {
      card.unifiedMemory = true
      card.integrated = true
      if (unifiedTotalGB !== null) card.vramTotalGB = unifiedTotalGB
    }
  }

  const needsAuthHint = cards.length > 0 && (cards[0].utilization === null || cards[0].powerW === null)
  const pmArgs = ['--samplers', 'gpu_power', '-n', '1', '-i', '100']
  let pmText = null
  let authFailure = false
  if (options.authorized) {
    try {
      // 用户显式授权后通过系统原生认证对话框调用，不在渲染层暴露命令或凭据
      const script = `do shell script "powermetrics ${pmArgs.join(' ')}" with administrator privileges`
      pmText = await runCommand('osascript', ['-e', script], timeoutMs + 3000, ioExecutor)
    } catch { authFailure = true }
  } else {
    try {
      pmText = await runCommand('powermetrics', pmArgs, timeoutMs, ioExecutor)
    } catch (err) {
      authFailure = Boolean(err && err.needsAuth) || /powermetrics/i.test(String(err && err.message) || '')
    }
  }
  if (pmText) {
    const parsed = parsePowermetricsGpu(pmText)
    if (cards[0].utilization === null) cards[0].utilization = parsed.utilization
    if (cards[0].powerW === null) cards[0].powerW = parsed.powerW
    if (cards[0].vramUsedGB === null) cards[0].vramUsedGB = parsed.vramUsedGB
  }
  if (authFailure && needsAuthHint) {
    cards[0].needsAuth = true
  }
  return cards
}

function parseRocmSmi(stdout) {
  const cards = []
  const lines = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const header = lines.find((l) => /GPU\s*,\s*Card Series|GPU\[\d+\]/i.test(l) && /GPU use|Card Series/i.test(l))
  if (header && header.includes(',')) {
    const cols = header.split(',').map((s) => s.trim())
    const idx = (re) => cols.findIndex((c) => re.test(c))
    const nameIdx = idx(/Card Series|Card Name|Model/i)
    const useIdx = idx(/GPU use/i)
    const memIdx = idx(/VRAM used|Memory used/i)
    const tempIdx = idx(/Temperature/i)
    const powerIdx = idx(/Power \(W\)|Average GPU Power/i)
    for (const line of lines.slice(lines.indexOf(header) + 1)) {
      if (!/^GPU\s*,/i.test(line)) continue
      const vals = line.split(',').map((s) => s.trim())
      cards.push(emptyCard(nameIdx >= 0 ? vals[nameIdx] : null, {
        integrated: nameIdx >= 0 && INTEGRATED_GPU_RE.test(vals[nameIdx]),
        utilization: useIdx >= 0 ? numOrNull(vals[useIdx]) : null,
        vramUsedGB: memIdx >= 0 ? sizeGbOrNull(vals[memIdx]) : null,
        temperatureC: tempIdx >= 0 ? numOrNull(vals[tempIdx]) : null,
        powerW: powerIdx >= 0 ? numOrNull(vals[powerIdx]) : null,
      }))
    }
    if (cards.length) return cards
  }
  for (const line of lines) {
    const m = line.match(/^GPU\[(\d+)\]\s*:\s*(.+)$/)
    if (m) cards.push(emptyCard(m[2].trim()))
  }
  const fill = (re, key, transform = numOrNull) => {
    const m = stdout.match(re)
    if (m && cards.length) cards[0][key] = transform(m[1])
  }
  fill(/GPU use \(%\):\s*([\d.]+)/i, 'utilization')
  fill(/VRAM used(?: \(GB\))?:\s*([\d.]+\s*(?:GB|MB)?)/i, 'vramUsedGB', sizeGbOrNull)
  fill(/GPU memory use \(%\):\s*([\d.]+)/i, 'utilization')
  fill(/Temperature(?:\s*\([^)]*\))?\s*\(C\):\s*([\d.]+)/i, 'temperatureC')
  fill(/(?:Average\s+)?GPU\s+Power\s*\(W\):\s*([\d.]+)/i, 'powerW')
  return cards
}

async function collectRocm(timeoutMs, ioExecutor) {
  const stdout = await runCommand('rocm-smi', [
    '--showproductname', '--showuse', '--showmemuse', '--showtemp', '--showpower', '--csv',
  ], timeoutMs, ioExecutor)
  return parseRocmSmi(stdout)
}

async function collectSysDrm(timeoutMs, ioExecutor) {
  const task = async () => {
    const base = '/sys/class/drm'
    const entries = await fs.promises.readdir(base)
    const cardDirs = entries.filter((name) => /^card\d+$/.test(name)).sort()
    const cards = []
    for (const name of cardDirs.slice(0, 8)) {
      const file = path.join(base, name, 'device', 'gpu_busy_percent')
      try {
        const text = await fs.promises.readFile(file, 'utf8')
        const util = numOrNull(text)
        if (util === null) continue
        cards.push(emptyCard(name, { utilization: util }))
      } catch { continue }
    }
    return cards
  }
  return ioExecutor ? ioExecutor(task) : task()
}

async function collectLinux(timeoutMs, ioExecutor) {
  try {
    const nvidia = await collectNvidia(timeoutMs, ioExecutor)
    if (nvidia.length) return nvidia
  } catch (err) {
    if (err && err.timedOut) throw err
  }
  try {
    const amd = await collectRocm(timeoutMs, ioExecutor)
    if (amd.length) return amd
  } catch (err) {
    if (err && err.timedOut) throw err
  }
  return collectSysDrm(timeoutMs, ioExecutor)
}

function applyPeaksAndWarnings(cards, peakMap) {
  return cards.map((card, index) => {
    const peak = Math.max(peakMap.get(index) || 0, card.vramUsedGB || 0)
    if (peak > 0) peakMap.set(index, peak)
    const utilRatio = card.utilization === null ? 0 : card.utilization / 100
    const vramRatio = card.vramUsedGB !== null && card.vramTotalGB
      ? card.vramUsedGB / card.vramTotalGB
      : 0
    const powerRatio = card.powerW !== null && card.powerLimitW
      ? card.powerW / card.powerLimitW
      : 0
    const warning = utilRatio > 0.85 || vramRatio >= 0.85 || powerRatio > 0.9 || (card.temperatureC !== null && card.temperatureC > 85)
    return { ...card, index, vramPeakGB: peak > 0 ? peak : null, warning }
  })
}

class GpuService {
  constructor(options = {}) {
    this.ioExecutor = options.ioExecutor || null
    this.timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS
    this.peakMap = new Map()
    this.lastCards = []
    this.lastState = 'no_gpu'
    this.lastError = null
    this.consecutiveFailures = 0
    this.lastSuccessAt = 0
    this.inFlight = null
    this.authorized = false
    this.pollIntervalMs = 3000
  }

  async collectRaw() {
    if (process.platform === 'win32') {
      try { return await collectNvidia(this.timeoutMs, this.ioExecutor) } catch (err) {
        if (err && err.timedOut) throw err
      }
      return collectWindowsIntegrated(this.ioExecutor)
    }
    if (process.platform === 'darwin') return collectMacOS(this.timeoutMs, this.ioExecutor, { authorized: this.authorized })
    return collectLinux(this.timeoutMs, this.ioExecutor)
  }

  async getInfo(force = false) {
    const now = Date.now()
    if (!force && this.inFlight) return this.inFlight
    if (!force && this.consecutiveFailures >= FAIL_LIMIT) return this.snapshot(false)
    if (!force && this.lastSuccessAt > 0 && now - this.lastSuccessAt < CACHE_MS) return this.snapshot(false)

    const task = (async () => {
      try {
        const raw = await this.collectRaw()
        this.consecutiveFailures = 0
        this.lastError = null
        this.lastSuccessAt = Date.now()
        this.lastCards = applyPeaksAndWarnings(raw, this.peakMap)
        this.lastState = this.lastCards.length > 0 ? 'ok' : 'no_gpu'
        const integrated = this.lastCards.some((c) => c.integrated || c.unifiedMemory)
        this.pollIntervalMs = integrated ? 5000 : 3000
        return this.snapshot(false)
      } catch (err) {
        this.consecutiveFailures++
        this.lastError = (err && err.message) || 'GPU 采集失败'
        const timedOut = Boolean(err && err.timedOut)
        if (this.consecutiveFailures >= FAIL_LIMIT) {
          this.lastState = 'failed'
          return this.snapshot(false)
        }
        // 超时跳过本次：保留上一轮真实数据并标记 skipped，不生成占位值
        return this.snapshot(timedOut)
      }
    })()
    this.inFlight = task
    try { return await task } finally {
      if (this.inFlight === task) this.inFlight = null
    }
  }

  /** macOS 授权入口：由用户在 GPU 栏点击「授权」触发系统原生认证 */
  async authorize() {
    if (process.platform !== 'darwin') return { ok: false, error: '仅 macOS 需要授权 powermetrics' }
    try {
      const script = 'do shell script "powermetrics --samplers gpu_power -n 1 -i 100" with administrator privileges'
      const out = await runCommand('osascript', ['-e', script], this.timeoutMs + 3000, this.ioExecutor)
      const parsed = parsePowermetricsGpu(out)
      this.authorized = Boolean(parsed.utilization !== null || parsed.powerW !== null || parsed.vramUsedGB !== null)
      if (!this.authorized) return { ok: false, error: '授权成功但未获取到 GPU 指标' }
      this.lastCards = this.lastCards.map((c, i) => i === 0 ? { ...c, needsAuth: false, ...parsed } : c)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err && err.message) || '授权失败' }
    }
  }

  snapshot(skipped = false) {
    return {
      ok: this.lastState !== 'failed',
      state: this.lastState,
      cards: this.lastCards,
      skipped,
      consecutiveFailures: this.consecutiveFailures,
      error: this.lastState === 'failed' ? (this.lastError || 'GPU 信息采集失败') : null,
      refreshedAt: this.lastSuccessAt || null,
      pollIntervalMs: this.pollIntervalMs,
    }
  }

  async retry() {
    this.consecutiveFailures = 0
    this.lastState = this.lastCards.length > 0 ? 'ok' : 'no_gpu'
    this.lastError = null
    return this.getInfo(true)
  }
}

module.exports = { GpuService }
