import { useCallback, useEffect, useRef, useState } from 'react'
import { authorizeGpu, fetchGpuInfo, retryGpuInfo } from '../../../api/bridge'
import type { GpuInfoResult, ModelActionResult } from '../../../types'

const DEFAULT_REFRESH_MS = 3000
const INTEGRATED_REFRESH_MS = 5000
const HISTORY_WINDOW_MS = 10 * 60 * 1000

export interface GpuUtilSample {
  at: number
  utilization: number
}

export interface UseGpuInfoReturn {
  info: GpuInfoResult | null
  loading: boolean
  /** 每张卡的近 10 分钟利用率内存采样，渲染层降采样至 60 点绘制 */
  history: Record<number, GpuUtilSample[]>
  refresh: () => Promise<void>
  retry: () => Promise<void>
  authorize: () => Promise<ModelActionResult>
}

function appendHistory(
  prev: Record<number, GpuUtilSample[]>,
  info: GpuInfoResult | null,
): Record<number, GpuUtilSample[]> {
  if (!info || info.state !== 'ok' || info.cards.length === 0) return prev
  const cutoff = Date.now() - HISTORY_WINDOW_MS
  const at = info.refreshedAt || Date.now()
  const next: Record<number, GpuUtilSample[]> = {}
  for (const card of info.cards) {
    const list = (prev[card.index] || []).filter((s) => s.at >= cutoff)
    if (card.utilization !== null && Number.isFinite(card.utilization)) {
      const util = Math.max(0, Math.min(100, card.utilization))
      if (list.length && Math.abs(list[list.length - 1].at - at) < 1000) list[list.length - 1] = { at, utilization: util }
      else list.push({ at, utilization: util })
    }
    next[card.index] = list
  }
  return next
}

/** 独立 GPU 采集；AMD/Intel 核显 5s、NVIDIA 3s；窗口最小化或本栏不可见时暂停 */
export function useGpuInfo(options?: { visible?: boolean; paused?: boolean }): UseGpuInfoReturn {
  const visible = options?.visible ?? true
  const paused = options?.paused ?? false
  const active = visible && !paused
  const [info, setInfo] = useState<GpuInfoResult | null>(null)
  const [history, setHistory] = useState<Record<number, GpuUtilSample[]>>({})
  const [loading, setLoading] = useState(false)
  const inFlight = useRef(false)
  const activeRef = useRef(active)
  activeRef.current = active

  const refresh = useCallback(async () => {
    if (inFlight.current || !activeRef.current) return
    inFlight.current = true
    setLoading(true)
    try {
      const res = await fetchGpuInfo()
      if (activeRef.current) {
        setInfo(res)
        setHistory((prev) => appendHistory(prev, res))
      }
    } finally {
      inFlight.current = false
      if (activeRef.current) setLoading(false)
    }
  }, [])

  const retry = useCallback(async () => {
    const res = await retryGpuInfo()
    setInfo(res)
    setHistory((prev) => appendHistory(prev, res))
  }, [])

  const integrated = Boolean(info?.cards.some((c) => c.integrated || c.unifiedMemory))
  const intervalMs = info?.pollIntervalMs && info.pollIntervalMs >= 3000
    ? info.pollIntervalMs
    : (integrated ? INTEGRATED_REFRESH_MS : DEFAULT_REFRESH_MS)

  useEffect(() => {
    if (!active) return
    void refresh()
    const id = window.setInterval(() => void refresh(), intervalMs)
    return () => window.clearInterval(id)
  }, [active, refresh, intervalMs])

  const authorize = useCallback(async () => {
    const res = await authorizeGpu()
    void refresh()
    return res
  }, [refresh])

  return { info, loading, history, refresh, retry, authorize }
}
