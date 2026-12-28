// 主进程模型实测探测：固定 prompt、单任务互斥、按「模型名 + digest」缓存 5 分钟。
// 实测过程不写任何日志，避免刷屏。
const CACHE_TTL_MS = 5 * 60 * 1000
const REQUEST_TIMEOUT_MS = 120 * 1000
const PROMPT = 'Say hi'

function cacheKey(name, digest) {
  return `${name}::${digest || ''}`
}

function createModelProbe(baseUrl = 'http://127.0.0.1:11434', onObserved = null, onStart = null) {
  const cache = new Map()
  let inFlight = null

  async function fetchDigest(name) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const res = await fetch(new URL('/api/tags', baseUrl).toString(), { signal: controller.signal })
      if (!res.ok) return null
      const data = await res.json()
      const found = (data && Array.isArray(data.models))
        ? data.models.find((m) => m && m.name === name)
        : null
      return found && typeof found.digest === 'string' ? found.digest : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  async function measure(modelId) {
    const name = String(modelId || '').trim()
    if (!name) return { ok: false, error: '缺少模型名称' }
    if (inFlight) return { ok: false, busy: true, error: '已有实测任务进行中' }

    const task = (async () => {
      const digest = await fetchDigest(name)
      const key = cacheKey(name, digest)
      const hit = cache.get(key)
      if (hit && Date.now() - hit.measuredAt < CACHE_TTL_MS) {
        return {
          ok: true,
          performance: hit.performance,
          ttftEstimated: true,
          measuredAt: hit.measuredAt,
          cached: true,
          digest,
          key,
        }
      }

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
      const body = JSON.stringify({
        model: name,
        prompt: PROMPT,
        stream: false,
        options: { num_predict: 16, temperature: 0 },
      })
      // 请求进入即解析并记录模型名，token 暂记 0
      if (typeof onStart === 'function') {
        try { onStart({ model: name, endpoint: '/api/generate', rawBody: body, caller: 'ModelDeck' }) } catch {}
      }
      try {
        const res = await fetch(new URL('/api/generate', baseUrl).toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: controller.signal,
        })
        if (!res.ok) {
          let detail = `HTTP ${res.status}`
          try {
            const payload = await res.json()
            if (payload && typeof payload.error === 'string' && payload.error.trim()) {
              detail = payload.error.trim()
            }
          } catch {}
          return { ok: false, error: `实测失败：${detail}` }
        }
        const payload = await res.json()
        const evalCount = Number(payload && payload.eval_count)
        const evalDuration = Number(payload && payload.eval_duration)
        const promptEvalCount = Number(payload && payload.prompt_eval_count)
        const promptEvalDuration = Number(payload && payload.prompt_eval_duration)
        const loadDuration = Number(payload && payload.load_duration)
        const promptEvalCachedCount = Number(payload && payload.prompt_eval_cached_count)
        const doneReason = typeof payload?.done_reason === 'string' ? payload.done_reason : null

        const generationSpeed = Number.isFinite(evalCount) && Number.isFinite(evalDuration) && evalDuration > 0
          ? Math.round((evalCount / (evalDuration / 1e9)) * 10) / 10
          : null
        // TTFT(ms) = (load_duration + prompt_eval_duration) / 1e6；stream:false 为推算值并标记 ttftEstimated
        const ttftNs = (Number.isFinite(loadDuration) ? Math.max(0, loadDuration) : 0)
          + (Number.isFinite(promptEvalDuration) ? Math.max(0, promptEvalDuration) : 0)
        const ttftMs = ttftNs > 0 ? Math.round((ttftNs / 1e6) * 100) / 100 : null
        const promptSpeed = Number.isFinite(promptEvalCount) && Number.isFinite(promptEvalDuration) && promptEvalDuration > 0
          ? Math.round((promptEvalCount / (promptEvalDuration / 1e9)) * 10) / 10
          : null
        const cacheHitRate = Number.isFinite(promptEvalCachedCount) && Number.isFinite(promptEvalCount) && promptEvalCount > 0
          ? Math.round((promptEvalCachedCount / promptEvalCount) * 1000) / 10
          : null

        const performance = { generationSpeed, ttftMs, promptSpeed }
        const measuredAt = Date.now()
        if (typeof onObserved === 'function') {
          try {
            onObserved({
              at: Date.now(),
              model: name,
              endpoint: '/api/generate',
              promptTokens: Number.isFinite(promptEvalCount) ? promptEvalCount : null,
              outputTokens: Number.isFinite(evalCount) ? evalCount : null,
              speed: generationSpeed,
              generationDurationMs: Number.isFinite(evalDuration) && evalDuration > 0 ? evalDuration / 1e6 : null,
              loadDurationMs: Number.isFinite(loadDuration) && loadDuration > 0 ? loadDuration / 1e6 : null,
              ttftMs,
              cacheHitRate,
              avgInputTokens: Number.isFinite(promptEvalCount) ? promptEvalCount : null,
              durationMs: Number.isFinite(Number(payload && payload.total_duration))
                ? Number(payload.total_duration) / 1e6
                : null,
              status: res.status,
              doneReason,
              caller: 'ModelDeck',
            })
          } catch {}
        }
        for (const existing of [...cache.keys()]) {
          if (existing.startsWith(`${name}::`)) cache.delete(existing)
        }
        cache.set(key, { performance, measuredAt })
        return { ok: true, performance, ttftEstimated: true, measuredAt, cached: false, digest, key }
      } catch (err) {
        const msg = err && err.name === 'AbortError'
          ? '实测超时（120s）'
          : `实测失败：${(err && err.message) || '请求错误'}`
        return { ok: false, error: msg }
      } finally {
        clearTimeout(timer)
      }
    })()

    inFlight = task
    try {
      return await task
    } finally {
      if (inFlight === task) inFlight = null
    }
  }

  function clear(modelId) {
    const name = String(modelId || '').trim()
    if (!name) {
      cache.clear()
      return { ok: true }
    }
    for (const key of [...cache.keys()]) {
      if (key.slice(0, key.indexOf('::')) === name) cache.delete(key)
    }
    return { ok: true }
  }

  return { measure, clear }
}

module.exports = { createModelProbe }
