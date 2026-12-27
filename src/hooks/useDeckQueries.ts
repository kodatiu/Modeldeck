import { useCallback } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { getAdapter } from '../api'
import { systemSnapshot } from '../api/bridge'
import { useDeckStore } from '../store/useDeckStore'
import type { UnifiedModel } from '../types'

export function useConnectionQuery(enabled = true) {
  const backend = useDeckStore((s) => s.backend)
  const refreshInterval = useDeckStore((s) => s.refreshInterval)
  return useQuery({
    queryKey: ['connection', backend],
    queryFn: () => getAdapter(backend).ping(),
    enabled,
    refetchInterval: enabled ? refreshInterval : false,
    retry: false,
    placeholderData: keepPreviousData,
  })
}

export function useSystemQuery() {
  const refreshInterval = useDeckStore((s) => s.refreshInterval)
  return useQuery({
    queryKey: ['system'],
    queryFn: () => systemSnapshot(),
    refetchInterval: refreshInterval,
    retry: false,
    placeholderData: keepPreviousData,
  })
}

export function useModelActions() {
  const qc = useQueryClient()
  const backend = useDeckStore((s) => s.backend)
  const setPending = useDeckStore((s) => s.setPending)
  const setStopFailed = useDeckStore((s) => s.setStopFailed)
  const setConfirmUnload = useDeckStore((s) => s.setConfirmUnload)
  const pushToast = useDeckStore((s) => s.pushToast)

  const refresh = useCallback(() => {
    useDeckStore.getState().bumpModelRefresh()
    void qc.invalidateQueries({ queryKey: ['connection', backend] })
    void qc.invalidateQueries({ queryKey: ['system'] })
  }, [qc, backend])

  const start = useCallback(async (modelId: string): Promise<{ ok: boolean; error?: string }> => {
    setPending(modelId, 'loading')
    setStopFailed(modelId, null)
    try {
      const res = await getAdapter(backend).startModel(modelId)
      if (!res.ok) throw new Error(res.error || '启动失败')
      pushToast({ text: `模型 ${modelId} 已加载`, tone: 'success' })
      return { ok: true }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '启动失败'
      pushToast({ text: msg, tone: 'error' })
      return { ok: false, error: msg }
    } finally {
      setPending(modelId, null)
      refresh()
    }
  }, [backend, setPending, setStopFailed, pushToast, refresh])

  const requestStop = useCallback((model: UnifiedModel) => {
    setConfirmUnload({ modelId: model.id, memoryGB: model.spec.vramGB ?? model.spec.memoryGB })
  }, [setConfirmUnload])

  const confirmStop = useCallback(async () => {
    const target = useDeckStore.getState().confirmUnload
    if (!target) return
    setConfirmUnload(null)
    setPending(target.modelId, 'unloading')
    setStopFailed(target.modelId, null)
    try {
      const res = await getAdapter(backend).stopModel(target.modelId)
      if (!res.ok) throw new Error(res.error || '停止失败')
      pushToast({ text: `模型 ${target.modelId} 已卸载`, tone: 'success' })
    } catch (err) {
      const msg = err instanceof Error ? err.message : '停止失败'
      setStopFailed(target.modelId, '停止失败')
      pushToast({ text: msg, tone: 'error' })
    } finally {
      setPending(target.modelId, null)
      refresh()
    }
  }, [backend, setConfirmUnload, setPending, setStopFailed, pushToast, refresh])

  return { start, requestStop, confirmStop, refresh }
}
