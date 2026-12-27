import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchRunningModels } from '../../../api/bridge'
import type { RunningModelsResult } from '../../../types'

const REFRESH_MS = 5000

export interface UseRunningModelsReturn {
  result: RunningModelsResult | null
  refresh: () => Promise<void>
}

/** 通过主进程 ollama ps 命令获取运行中模型，独立 5s 刷新，最小化或不可见时暂停 */
export function useRunningModels(options?: { visible?: boolean; paused?: boolean; tick?: number }): UseRunningModelsReturn {
  const visible = options?.visible ?? true
  const paused = options?.paused ?? false
  const tick = options?.tick
  const active = visible && !paused
  const [result, setResult] = useState<RunningModelsResult | null>(null)
  const inFlight = useRef(false)
  const activeRef = useRef(active)
  activeRef.current = active

  const refresh = useCallback(async () => {
    if (inFlight.current || !activeRef.current) return
    inFlight.current = true
    try {
      const res = await fetchRunningModels()
      if (activeRef.current) setResult(res)
    } finally {
      inFlight.current = false
    }
  }, [])

  useEffect(() => {
    if (!active) return
    void refresh()
    if (tick !== undefined) return
    const id = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => window.clearInterval(id)
  }, [active, refresh, tick])

  const lastTick = useRef(tick)
  useEffect(() => {
    if (tick === undefined || !active || lastTick.current === tick) return
    lastTick.current = tick
    void refresh()
  }, [tick, active, refresh])

  return { result, refresh }
}
