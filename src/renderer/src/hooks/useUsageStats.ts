import { useCallback, useEffect, useRef, useState } from 'react'
import {
  exportUsageCsv,
  fetchUsageGroupStats,
  fetchUsageRecords,
  fetchUsageStatus,
  fetchUsageSummary,
  openUsageLogDir,
  setUsageLogPath,
} from '../../../api/bridge'
import type {
  UsageActionResult,
  UsageGroupStats,
  ModelPeriodMetrics,
  UsageRange,
  UsageRecordsResult,
  UsageStatus,
  UsageSummary,
  UsageUnit,
} from '../../../types'

const DEFAULT_RANGE: Record<UsageUnit, number> = { hour: 6, day: 7 }
const PAGE_SIZE = 30

export interface UseUsageStatsReturn {
  range: UsageRange
  setUnit: (unit: UsageUnit) => void
  setRangeValue: (value: number) => void
  status: UsageStatus | null
  summary: UsageSummary | null
  groupBy: 'model' | 'caller'
  setGroupBy: (by: 'model' | 'caller') => void
  groupStats: UsageGroupStats | null
  /** 近 7 天按模型聚合（与用量统计栏共用同一次查询结果） */
  modelMetrics: Record<string, ModelPeriodMetrics>
  records: UsageRecordsResult | null
  page: number
  setPage: (page: number) => void
  setDrawerOpen: (open: boolean) => void
  loading: boolean
  recordsLoading: boolean
  error: string | null
  refresh: () => Promise<void>
  loadRecords: (page?: number) => Promise<void>
  setLogPath: (filePath?: string) => Promise<UsageActionResult>
  openLogDir: () => Promise<UsageActionResult>
  exportCsv: () => Promise<UsageActionResult>
}

export function useUsageStats(options?: { visible?: boolean; pollEnabled?: boolean; tick?: number }): UseUsageStatsReturn {
  const visible = options?.visible ?? true
  const pollEnabled = options?.pollEnabled ?? true
  const tick = options?.tick
  const [range, setRange] = useState<UsageRange>({ unit: 'day', value: DEFAULT_RANGE.day })
  const [groupBy, setGroupBy] = useState<'model' | 'caller'>('model')
  const [status, setStatus] = useState<UsageStatus | null>(null)
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [groupStats, setGroupStats] = useState<UsageGroupStats | null>(null)
  const [records, setRecords] = useState<UsageRecordsResult | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [recordsLoading, setRecordsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const drawerOpen = useRef(false)
  const lastTick = useRef<number | undefined>(tick)

  const loadRecords = useCallback(async (targetPage = 1) => {
    const mySeq = ++seq.current
    setRecordsLoading(true)
    try {
      const res = await fetchUsageRecords(range, targetPage, PAGE_SIZE)
      if (mySeq === seq.current) setRecords(res)
    } finally {
      if (mySeq === seq.current) setRecordsLoading(false)
    }
  }, [range])

  const refresh = useCallback(async () => {
    const mySeq = ++seq.current
    setLoading(true)
    try {
      const st = await fetchUsageStatus()
      if (mySeq !== seq.current) return
      if (st.ok && st.status) setStatus(st.status)
      const [sum, grp] = await Promise.all([
        fetchUsageSummary(range),
        fetchUsageGroupStats(range, groupBy),
      ])
      if (mySeq !== seq.current) return
      setSummary(sum.ok ? sum : null)
      setGroupStats(grp.ok ? grp : null)
      setError(st.error || sum.error || grp.error || null)
      if (drawerOpen.current) {
        const rec = await fetchUsageRecords(range, page, PAGE_SIZE)
        if (mySeq === seq.current) setRecords(rec)
      }
    } catch (err) {
      if (mySeq === seq.current) setError(err instanceof Error ? err.message : '读取用量统计失败')
    } finally {
      if (mySeq === seq.current) setLoading(false)
    }
  }, [range, groupBy, page])

  // 切换粒度 / 范围 / 分组立即刷新（响应目标 < 100ms）
  useEffect(() => { setPage(1); void refresh() }, [range.unit, range.value, groupBy])

  // 调度器驱动的 9s 偏移轮询；三栏不可见或窗口最小化时暂停解析
  useEffect(() => {
    if (tick === undefined || !visible || !pollEnabled) return
    if (lastTick.current === tick) return
    lastTick.current = tick
    void refresh()
  }, [tick, visible, pollEnabled, refresh])

  const setUnit = useCallback((unit: UsageUnit) => {
    setRange((prev) => prev.unit === unit ? prev : { unit, value: DEFAULT_RANGE[unit] })
  }, [])
  const setRangeValue = useCallback((value: number) => setRange((prev) => ({ ...prev, value })), [])

  const setLogPath = useCallback(async (filePath?: string) => {
    const res = await setUsageLogPath(filePath)
    if (res.ok) await refresh()
    return res
  }, [refresh])

  const exportCsv = useCallback(async () => {
    const res = await exportUsageCsv(range)
    if (res.ok && res.csv) {
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = res.fileName || 'modeldeck-usage.csv'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    return res
  }, [range])

  return {
    range,
    setUnit,
    setRangeValue,
    status,
    summary,
    groupBy,
    setGroupBy,
    groupStats,
    modelMetrics: groupStats?.modelMetrics7d ?? {},
    records,
    page,
    setPage: (p) => { setPage(p); void loadRecords(p) },
    setDrawerOpen: (open) => {
      drawerOpen.current = open
      if (open) { setPage(1); void loadRecords(1) }
    },
    loading,
    recordsLoading,
    error,
    refresh,
    loadRecords,
    setLogPath,
    openLogDir: () => openUsageLogDir(),
    exportCsv,
  }
}
