import { useCallback, useEffect, useRef, useState } from 'react'
import { clearMeasureCache, measureModelPerformance } from '../../../api/bridge'
import { useDeckStore } from '../../../store/useDeckStore'
import type { MeasureCacheEntry, MergedModel } from '../../../types'

export const MEASURE_CACHE_TTL_MS = 5 * 60 * 1000

export interface ModelMeasureView {
  /** 当前模型是否正在实测 */
  active: boolean
  /** 是否有任意模型的实测任务进行中 */
  busy: boolean
  cache: MeasureCacheEntry | null
  expired: boolean
  confirmOpen: boolean
  error: string | null
}

export interface UseModelMeasureReturn {
  now: number
  view: (model: MergedModel) => ModelMeasureView
  request: (model: MergedModel) => void
  confirm: (model: MergedModel) => void
  cancel: () => void
  retry: (model: MergedModel) => void
}

function cacheKey(name: string, digest: string | null): string {
  return `${name}::${digest || ''}`
}

/** 实测指标调度 Hook：单任务互斥、5 分钟缓存、卸载清缓存、错误态与趋势联动 */
export function useModelMeasure(models: MergedModel[]): UseModelMeasureReturn {
  const [activeModelId, setActiveModelId] = useState<string | null>(null)
  const [cache, setCache] = useState<Record<string, MeasureCacheEntry>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [confirmModelId, setConfirmModelId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  // 每 30s 刷新相对时间与过期文案
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = Date.now()
      setNow(t)
      useDeckStore.getState().pruneSpeedSamples()
    }, 30000)
    return () => window.clearInterval(id)
  }, [])

  // 模型从 /api/ps 消失（被卸载）时清除该模型实测缓存与指标覆盖
  const loadedNamesRef = useRef(new Set<string>())
  useEffect(() => {
    const current = new Set(models
      .filter((m) => m.status === 'running' || m.status === 'loaded')
      .map((m) => m.name))
    const unloaded = [...loadedNamesRef.current].filter((n) => !current.has(n))
    loadedNamesRef.current = current
    if (unloaded.length === 0) return
    for (const name of unloaded) {
      void clearMeasureCache(name)
      useDeckStore.getState().clearPerf(name)
    }
    setCache((prev) => {
      const next = { ...prev }
      for (const key of Object.keys(next)) {
        if (unloaded.includes(key.slice(0, key.indexOf('::')))) delete next[key]
      }
      return next
    })
    setErrors((prev) => {
      const next = { ...prev }
      for (const name of unloaded) delete next[name]
      return next
    })
  }, [models])

  const run = useCallback(async (model: MergedModel) => {
    if (activeModelId) return
    setConfirmModelId(null)
    setActiveModelId(model.name)
    setErrors((prev) => {
      const next = { ...prev }
      delete next[model.name]
      return next
    })
    try {
      const res = await measureModelPerformance(model.name)
      if (!res.ok) {
        setErrors((prev) => ({ ...prev, [model.name]: res.error || '实测失败' }))
        return
      }
      if (res.performance) {
        const entry: MeasureCacheEntry = {
          key: res.key || cacheKey(model.name, res.digest ?? model.digest),
          performance: res.performance,
          ttftEstimated: res.ttftEstimated,
          measuredAt: res.measuredAt ?? Date.now(),
          digest: res.digest ?? model.digest,
        }
        setCache((prev) => ({ ...prev, [entry.key]: entry }))
        // 写入指标覆盖与近 5 分钟生成速度序列（store 自动追加并裁剪）
        useDeckStore.getState().setPerf(model.name, res.performance)
      }
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [model.name]: err instanceof Error ? err.message : '实测失败',
      }))
    } finally {
      setActiveModelId(null)
    }
  }, [activeModelId])

  const request = useCallback((model: MergedModel) => {
    if (activeModelId) return
    if (model.status === 'running' || model.status === 'loaded') {
      void run(model)
    } else {
      setConfirmModelId(model.name)
    }
  }, [activeModelId, run])

  const confirm = useCallback((model: MergedModel) => {
    setConfirmModelId(null)
    void run(model)
  }, [run])

  const cancel = useCallback(() => setConfirmModelId(null), [])
  const retry = useCallback((model: MergedModel) => {
    void run(model)
  }, [run])

  const view = useCallback((model: MergedModel): ModelMeasureView => {
    const exact = cache[cacheKey(model.name, model.digest)]
    const cached = exact || Object.values(cache).find((e) => e.key.startsWith(`${model.name}::`)) || null
    return {
      active: activeModelId === model.name,
      busy: activeModelId !== null,
      cache: cached,
      expired: cached ? now - cached.measuredAt > MEASURE_CACHE_TTL_MS : false,
      confirmOpen: confirmModelId === model.name,
      error: errors[model.name] ?? null,
    }
  }, [activeModelId, cache, confirmModelId, errors, now])

  return { now, view, request, confirm, cancel, retry }
}
