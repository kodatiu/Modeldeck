import { useCallback, useEffect, useRef, useState } from 'react'
import {
  checkServiceStatus,
  fetchAutoStart,
  fetchModelDirSize,
  fetchServiceStatus,
  openInstallDir as openInstallDirBridge,
  openOllamaLog,
  openServicesMsc as openServicesMscBridge,
  restartOllamaService,
  setAutoStart as writeAutoStart,
  startOllamaService,
  stopOllamaService,
  subscribeServiceState,
} from '../../../api/bridge'
import type { AutoStartResult, ModelDirSizeResult, OllamaServiceStatus, ServiceActionResult } from '../../../types'

export const SERVICE_POLL_MS = 10000
export const SERVICE_STARTING_POLL_MS = 500

export interface UseOllamaServiceReturn {
  status: OllamaServiceStatus | null
  autoStart: AutoStartResult | null
  /** 每秒递增，用于独立于状态轮询的运行时长显示 */
  now: number
  loading: boolean
  error: string | null
  dirSize: ModelDirSizeResult | null
  dirSizeLoading: boolean
  calculateModelDirSize: (force?: boolean) => Promise<ModelDirSizeResult>
  recheck: () => Promise<void>
  toggleService: () => Promise<ServiceActionResult>
  restart: () => Promise<ServiceActionResult>
  refreshAutoStart: () => Promise<void>
  applyAutoStart: (enable: boolean) => Promise<{ success: boolean; error?: string }>
  openLog: () => Promise<{ ok: boolean; error?: string }>
  openServicesMsc: () => Promise<{ ok: boolean; error?: string }>
  openInstallDir: () => Promise<{ ok: boolean; error?: string }>
}

function applyResult(res: ServiceActionResult | null | undefined): OllamaServiceStatus | null {
  return res?.status ?? null
}

/** 左工作区专属 Hook：服务状态 10s 轮询（starting 时 500ms）、运行时长 1s 独立刷新 */
export function useOllamaService(options?: { externalTick?: number; pollEnabled?: boolean }): UseOllamaServiceReturn {
  const externalTick = options?.externalTick
  const pollEnabled = options?.pollEnabled ?? true
  const lastExternalTick = useRef<number | undefined>(externalTick)
  const [status, setStatus] = useState<OllamaServiceStatus | null>(null)
  const [autoStart, setAutoStart] = useState<AutoStartResult | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dirSize, setDirSize] = useState<ModelDirSizeResult | null>(null)
  const [dirSizeLoading, setDirSizeLoading] = useState(false)
  const seqRef = useRef(0)

  const poll = useCallback(async () => {
    const seq = ++seqRef.current
    try {
      const res = await fetchServiceStatus()
      if (seq !== seqRef.current) return
      if (res.error && !res.status) setError(res.error)
      else setError(null)
      const next = applyResult(res)
      if (next) setStatus(next)
    } catch (err) {
      if (seq !== seqRef.current) return
      setError(err instanceof Error ? err.message : '读取服务状态失败')
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [])

  const refreshAutoStart = useCallback(async () => {
    try {
      const res = await fetchAutoStart()
      if (res.ok && res.autoStart) setAutoStart(res.autoStart)
    } catch {}
  }, [])

  useEffect(() => {
    if (!pollEnabled) return
    void poll()
    void refreshAutoStart()
    return () => { seqRef.current++ }
  }, [poll, refreshAutoStart, pollEnabled])

  useEffect(() => subscribeServiceState((next) => {
    setStatus(next)
  }), [])

  // 运行时长每秒刷新，与服务状态轮询完全独立；窗口最小化时暂停
  useEffect(() => {
    if (!pollEnabled) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [pollEnabled])

  useEffect(() => {
    if (externalTick === undefined || !pollEnabled) return
    if (lastExternalTick.current === externalTick) return
    lastExternalTick.current = externalTick
    void poll()
  }, [externalTick, pollEnabled, poll])

  const interval = status?.state === 'starting' ? SERVICE_STARTING_POLL_MS : SERVICE_POLL_MS
  useEffect(() => {
    if (externalTick !== undefined || !pollEnabled) return
    const timer = window.setInterval(() => void poll(), interval)
    return () => window.clearInterval(timer)
  }, [interval, poll, externalTick, pollEnabled])

  const calculateModelDirSize = useCallback(async (force = false) => {
    setDirSizeLoading(true)
    try {
      const res = await fetchModelDirSize(force)
      setDirSize(res)
      return res
    } catch (err) {
      const failed: ModelDirSizeResult = {
        ok: false,
        dir: null,
        sizeGB: null,
        partialPermission: false,
        error: err instanceof Error ? err.message : '计算目录空间失败',
      }
      setDirSize(failed)
      return failed
    } finally {
      setDirSizeLoading(false)
    }
  }, [])

  const recheck = useCallback(async () => {
    try {
      const res = await checkServiceStatus()
      const next = applyResult(res)
      if (next) setStatus(next)
      setError(res.error && !next ? res.error : null)
      await Promise.all([refreshAutoStart(), calculateModelDirSize(false)])
    } catch (err) {
      setError(err instanceof Error ? err.message : '服务检测失败')
    }
  }, [refreshAutoStart, calculateModelDirSize])

  const toggleService = useCallback(async () => {
    const isRunning = status?.state === 'running'
    try {
      const res = isRunning ? await stopOllamaService() : await startOllamaService()
      const next = applyResult(res)
      if (next) setStatus(next)
      setError(res.ok ? null : (res.error || (isRunning ? '停止服务失败' : '启动服务失败')))
      return res
    } catch (err) {
      const message = err instanceof Error ? err.message : '服务操作失败'
      setError(message)
      return { ok: false, error: message }
    }
  }, [status?.state])

  const restart = useCallback(async () => {
    try {
      const res = await restartOllamaService()
      const next = applyResult(res)
      if (next) setStatus(next)
      setError(res.ok ? null : (res.error || '重启服务失败'))
      return res
    } catch (err) {
      const message = err instanceof Error ? err.message : '重启服务失败'
      setError(message)
      return { ok: false, error: message }
    }
  }, [])

  const applyAutoStart = useCallback(async (enable: boolean) => {
    try {
      const res = await writeAutoStart(enable)
      if (res.autoStart) setAutoStart(res.autoStart)
      else await refreshAutoStart()
      return { success: res.success, error: res.error }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : '修改自启设置失败' }
    }
  }, [refreshAutoStart])

  const openLog = useCallback(() => openOllamaLog(), [])
  const openServicesMsc = useCallback(() => openServicesMscBridge(), [])
  const openInstallDir = useCallback(() => openInstallDirBridge(), [])

  return {
    status,
    autoStart,
    now,
    loading,
    error,
    dirSize,
    dirSizeLoading,
    calculateModelDirSize,
    recheck,
    toggleService,
    restart,
    refreshAutoStart,
    applyAutoStart,
    openLog,
    openServicesMsc,
    openInstallDir,
  }
}
