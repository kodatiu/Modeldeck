// 运行中模型采集：优先 ollama ps 命令（隐藏窗口、2.5s 超时），失败降级 /api/ps HTTP。
// 仅主进程执行，返回标准化字段，渲染层不接触命令与原始输出。
const { spawn } = require('node:child_process')

const DEFAULT_TIMEOUT_MS = 2500
const OLLAMA_BASE = 'http://127.0.0.1:11434'

function runOllamaPs(exePath, timeoutMs, ioExecutor) {
  if (!exePath) return Promise.reject(new Error('未找到 ollama 可执行文件'))
  const task = () => new Promise((resolve, reject) => {
    const child = spawn(exePath, ['ps'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      try { child.kill('SIGKILL') } catch {}
      reject(new Error('ollama ps 超时'))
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
      else reject(new Error(stderr.trim().slice(-200) || `ollama ps 退出码 ${code}`))
    })
  })
  return ioExecutor ? ioExecutor(task) : task()
}

function parseUntilSeconds(raw) {
  const text = String(raw || '').trim().toLowerCase()
  if (!text || text === 'forever' || text === '-') return null
  const m = text.match(/(\d+)\s*(second|sec|minute|min|hour|hr|day)s?\s*(?:from\s+now|ago)?/i)
  if (!m) return null
  const n = Number(m[1])
  const unit = m[2].toLowerCase()
  const mult = /^s/.test(unit) ? 1 : /^m/.test(unit) ? 60 : /^h/.test(unit) ? 3600 : 86400
  return n * mult
}

function parseProcessorPercent(raw) {
  const m = String(raw || '').match(/(\d+(?:\.\d+)?)\s*%\s*GPU/i)
  if (m) return Math.max(0, Math.min(100, Number(m[1])))
  if (/100\s*%\s*CPU/i.test(String(raw || ''))) return 0
  return null
}

function parsePsTable(stdout) {
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const header = lines[0]
  const cols = ['NAME', 'ID', 'SIZE', 'PROCESSOR', 'CONTEXT', 'RUNNER', 'UNTIL']
  const idx = cols.map((c) => header.toUpperCase().indexOf(c))
  if (idx[0] < 0) return []
  const end = (i) => (i + 1 < idx.length && idx[i + 1] > idx[i] ? idx[i + 1] : header.length)
  const slice = (line, i) => (idx[i] >= 0 ? line.slice(idx[i], end(i)).trim() : '')
  const out = []
  for (const line of lines.slice(1)) {
    const name = slice(line, 0)
    if (!name) continue
    const sizeRaw = slice(line, 2)
    const sizeMatch = sizeRaw.match(/([\d.]+)\s*(GB|MB|B)/i)
    const sizeGB = sizeMatch
      ? Math.round((Number(sizeMatch[1]) * (/gb/i.test(sizeMatch[2]) ? 1 : /mb/i.test(sizeMatch[2]) ? 1 / 1024 : 1 / 1024 ** 3)) * 10) / 10
      : null
    const processorRaw = slice(line, 3)
    out.push({
      name,
      id: slice(line, 1) || null,
      sizeGB,
      processorRaw: processorRaw || null,
      gpuPercent: parseProcessorPercent(processorRaw),
      untilLabel: slice(line, 6) || null,
      untilSeconds: parseUntilSeconds(slice(line, 6)),
    })
  }
  return out
}

async function collectFromHttp() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2000)
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/ps`, { signal: controller.signal })
    if (!res.ok) return []
    const data = await res.json()
    const models = Array.isArray(data?.models) ? data.models : []
    return models.map((m) => {
      const size = Number(m.size)
      const vram = Number(m.size_vram)
      const gpuPercent = Number.isFinite(size) && size > 0 && Number.isFinite(vram)
        ? Math.round((vram / size) * 1000) / 10
        : null
      let untilSeconds = null
      let untilLabel = null
      if (m.expires_at) {
        const diff = Math.floor((Date.parse(m.expires_at) - Date.now()) / 1000)
        if (Number.isFinite(diff)) {
          untilSeconds = Math.max(0, diff)
          untilLabel = untilSeconds > 86400 * 30 ? 'Forever' : `${untilSeconds} seconds from now`
        }
      }
      return {
        name: String(m.name || m.model || '未知模型'),
        id: typeof m.digest === 'string' ? m.digest.slice(0, 12) : null,
        sizeGB: Number.isFinite(size) ? Math.round((size / 1024 ** 3) * 10) / 10 : null,
        processorRaw: gpuPercent === null ? null : `${gpuPercent}% GPU`,
        gpuPercent,
        untilLabel,
        untilSeconds,
      }
    })
  } catch { return [] } finally { clearTimeout(timer) }
}

async function collectRunningModels(options = {}) {
  const exePath = options.ollamaExePath || null
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS
  const ioExecutor = options.ioExecutor || null
  try {
    const stdout = await runOllamaPs(exePath, timeoutMs, ioExecutor)
    const models = parsePsTable(stdout)
    return { ok: true, models, source: 'cli' }
  } catch {
    const models = await collectFromHttp()
    return { ok: true, models, source: models.length > 0 ? 'http' : 'none' }
  }
}

module.exports = { collectRunningModels, parsePsTable, parseProcessorPercent, parseUntilSeconds }
