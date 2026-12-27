import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchConnections, reauthorizeConnections, setConnectionMonitor } from '../../../api/bridge'
import type { ConnectionsResult } from '../../../types'

const REFRESH_MS = 5000

export interface UseConnectionRecordsReturn {
  data: ConnectionsResult | null
  loading: boolean
  /** 5s 共用定时器节拍，供运行中模型等模块复用，避免重复定时 */
  tick: number
  refresh: () => Promise<void>
  reauthorize: () => Promise<void>
}

/** 独立 5s 连接采集；单任务互斥，最小化/不可见暂停，恢复可见立即刷新并重置计时 */
export function useConnectionRecords(options?: {
  visible?: boolean
  paused?: boolean
  enabled?: boolean
}): UseConnectionRecordsReturn {
  const visible = options?.visible ?? true
  const paused = options?.paused ?? false
  const enabled = (options?.enabled ?? true) && visible && !paused
  const [data, setData] = useState<ConnectionsResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [tick, setTick] = useState(0)
  const inFlight = useRef(false)
  const activeRef = useRef(enabled)
  const lastGoodRef = useRef<ConnectionsResult | null>(null)
  activeRef.current = enabled

  const refresh = useCallback(async () => {
    if (inFlight.current || !activeRef.current) return
    inFlight.current = true
    setLoading(true)
    try {
      const res = await fetchConnections()
      if (!activeRef.current) return
      if (res.ok) lastGoodRef.current = res
      // 失败时保留上一次成功获取的数据，不清空列表
      setData(res.ok ? res : {
        ok: false,
        error: res.error || '连接信息获取失败',
        records: res.records?.length ? res.records : (lastGoodRef.current?.records ?? []),
        history: res.history?.length ? res.history : (lastGoodRef.current?.history ?? []),
        retention: res.retention || lastGoodRef.current?.retention,
        permissionDenied: Boolean(res.permissionDenied),
      })
    } catch {
      if (!activeRef.current) return
      const prev = lastGoodRef.current
      setData({
        ok: false,
        error: '连接信息获取失败',
        records: prev?.records ?? [],
        history: prev?.history ?? [],
        retention: prev?.retention,
        permissionDenied: false,
      })
    } finally {
      inFlight.current = false
      if (activeRef.current) setLoading(false)
    }
  }, [])

  const reauthorize = useCallback(async () => {
    await reauthorizeConnections()
    await refresh()
  }, [refresh])

  useEffect(() => {
    if (!enabled) {
      setConnectionMonitor(false)
      return
    }
    setConnectionMonitor(true)
    setTick((prev) => prev + 1)
    void refresh()
    const id = window.setInterval(() => {
      setTick((prev) => prev + 1)
      void refresh()
    }, REFRESH_MS)
    return () => {
      setConnectionMonitor(false)
      window.clearInterval(id)
    }
  }, [enabled, refresh])

  return { data, loading, tick, refresh, reauthorize }
}
