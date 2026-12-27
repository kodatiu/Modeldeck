import { useCallback, useRef, useState } from 'react'
import {
  deleteModel,
  fetchModelConfig,
  fetchModelDetail,
  fetchModelUsageStats,
  saveModelModelfile,
} from '../../../api/bridge'
import { useDeckStore } from '../../../store/useDeckStore'
import type { MergedModel, ModelConfigResult, ModelConnectionInfo, ModelDetail, ModelUsageStats } from '../../../types'

/** 只提取对接必需的非敏感字段，杜绝任何密钥进入渲染层 */
function toConnectionInfo(res: ModelConfigResult): ModelConnectionInfo {
  if (!res.ok || !res.config) {
    return {
      ok: false,
      endpoint: null,
      apiType: null,
      requestPath: null,
      timeout: null,
      requiresAuth: false,
      healthCheck: null,
      params: null,
      error: res.error || '读取对接信息失败',
    }
  }
  const cfg = res.config
  // 保险：剥离 URL 中可能出现的 userinfo 与凭据型查询参数
  let endpoint: string | null = cfg.endpoint || null
  if (endpoint) {
    try {
      const u = new URL(endpoint)
      u.username = ''
      u.password = ''
      for (const key of [...u.searchParams.keys()]) {
        if (/key|token|secret|auth|password/i.test(key)) u.searchParams.delete(key)
      }
      endpoint = u.toString().replace(/\/$/, '')
    } catch {
      endpoint = endpoint.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]+@/i, '$1')
    }
  }
  return {
    ok: true,
    endpoint,
    apiType: cfg.apiType,
    requestPath: cfg.requestPath,
    timeout: cfg.timeout,
    requiresAuth: cfg.requiresAuth,
    healthCheck: res.healthCheck ?? null,
    params: {
      contextLength: cfg.params.contextLength,
      temperature: cfg.params.temperature,
      topP: cfg.params.topP,
      maxTokens: cfg.params.maxTokens,
    },
  }
}

export interface ModelLoadState {
  active: boolean
  /** 仅当 /api/pull 等真实流返回下载字节时填写；否则为 null，不生成占位数值 */
  downloadedGB: number | null
  totalGB: number | null
  error: string | null
}

export interface UseModelManagement {
  detailModel: MergedModel | null
  detail: ModelDetail | null
  detailLoading: boolean
  usageStats: ModelUsageStats | null
  connectionInfo: ModelConnectionInfo | null
  capabilitiesByModel: Record<string, string[]>
  editTarget: MergedModel | null
  editText: string
  editSaving: boolean
  deleteTarget: MergedModel | null
  deleteBusy: boolean
  removingModels: string[]
  loadStates: Record<string, ModelLoadState>
  openDetail: (model: MergedModel) => Promise<void>
  closeDetail: () => void
  openEdit: (model: MergedModel) => void
  closeEdit: () => void
  saveEdit: () => Promise<void>
  requestDelete: (model: MergedModel) => void
  closeDelete: () => void
  confirmDelete: () => Promise<void>
  setLoadState: (modelId: string, state: ModelLoadState | null) => void
  loadCapabilities: (names: string[]) => Promise<void>
  setText: (text: string) => void
}

/** 模型详情 / Modelfile 编辑 / 删除 / 加载进度状态的调度层；视图层仅消费结果 */
export function useModelManagement(onChanged: () => void): UseModelManagement {
  const pushToast = useDeckStore((s) => s.pushToast)
  const [detailModel, setDetailModel] = useState<MergedModel | null>(null)
  const [detail, setDetail] = useState<ModelDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [usageStats, setUsageStats] = useState<ModelUsageStats | null>(null)
  const [connectionInfo, setConnectionInfo] = useState<ModelConnectionInfo | null>(null)
  const [capabilitiesByModel, setCapabilitiesByModel] = useState<Record<string, string[]>>({})
  const detailSeq = useRef(0)
  const [editTarget, setEditTarget] = useState<MergedModel | null>(null)
  const [editText, setEditText] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MergedModel | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [removingModels, setRemovingModels] = useState<string[]>([])
  const [loadStates, setLoadStates] = useState<Record<string, ModelLoadState>>({})
  const capsRequested = useRef(new Set<string>())

  /** 会话内按需拉取每个模型的真实能力标签，供卡片展示与「+N」汇总 */
  const loadCapabilities = useCallback(async (names: string[]) => {
    const fresh = [...new Set(names.filter((n) => n && !capsRequested.current.has(n)))]
    if (fresh.length === 0) return
    fresh.forEach((n) => capsRequested.current.add(n))
    const entries = await Promise.all(fresh.map(async (name) => [name, await fetchModelDetail(name)] as const))
    setCapabilitiesByModel((prev) => {
      const next = { ...prev }
      for (const [name, detail] of entries) if (detail.ok) next[name] = detail.capabilities
      return next
    })
  }, [])

  const openDetail = useCallback(async (model: MergedModel) => {
    const seq = ++detailSeq.current
    setDetailModel(model)
    setDetail(null)
    setUsageStats(null)
    setConnectionInfo(null)
    setDetailLoading(true)
    // 对接信息含真实健康检查，单独异步加载，不阻塞 Modelfile 与运行统计呈现
    void fetchModelConfig(model.id)
      .then(toConnectionInfo)
      .then((info) => { if (seq === detailSeq.current) setConnectionInfo(info) })
      .catch((err) => {
        if (seq === detailSeq.current) setConnectionInfo(toConnectionInfo({ ok: false, error: err instanceof Error ? err.message : '读取对接信息失败' }))
      })
    const [d, u] = await Promise.all([
      fetchModelDetail(model.id),
      fetchModelUsageStats(model.id),
    ])
    if (seq !== detailSeq.current) return
    setDetail(d)
    setUsageStats(u.ok ? u : null)
    if (d.ok) {
      setCapabilitiesByModel((prev) => ({ ...prev, [model.id]: d.capabilities }))
    }
    setDetailLoading(false)
  }, [])

  const closeDetail = useCallback(() => {
    detailSeq.current++
    setDetailModel(null)
    setDetail(null)
    setUsageStats(null)
    setConnectionInfo(null)
  }, [])

  const openEdit = useCallback(async (model: MergedModel) => {
    setEditTarget(model)
    const cached = detailModel?.id === model.id ? detail?.modelfile : null
    if (cached) { setEditText(cached); return }
    setEditText('正在读取 Modelfile…')
    const res = await fetchModelDetail(model.id)
    if (res.ok && res.modelfile) {
      setCapabilitiesByModel((prev) => ({ ...prev, [model.id]: res.capabilities }))
      setEditText(res.modelfile)
    } else {
      setEditText('')
      pushToast({ text: res.error || '读取 Modelfile 失败', tone: 'error' })
    }
  }, [detailModel, detail, pushToast])

  const closeEdit = useCallback(() => {
    setEditTarget(null)
    setEditText('')
    setEditSaving(false)
  }, [])

  const saveEdit = useCallback(async () => {
    const target = editTarget
    if (!target || !editText.trim()) return
    setEditSaving(true)
    try {
      const res = await saveModelModelfile(target.id, editText)
      if (!res.ok) {
        pushToast({ text: res.error || '保存 Modelfile 失败', tone: 'error' })
        return
      }
      pushToast({ text: `模型 ${target.id} 的 Modelfile 已保存`, tone: 'success' })
      closeEdit()
      onChanged()
      if (detailModel?.id === target.id) void openDetail(target)
    } finally {
      setEditSaving(false)
    }
  }, [editTarget, editText, pushToast, closeEdit, onChanged, detailModel, openDetail])

  const requestDelete = useCallback((model: MergedModel) => setDeleteTarget(model), [])
  const closeDelete = useCallback(() => setDeleteTarget(null), [])

  const confirmDelete = useCallback(async () => {
    const target = deleteTarget
    if (!target) return
    setDeleteBusy(true)
    const sizeGB = target.spec.sizeGB
    const sizeText = sizeGB === null || sizeGB === undefined || !Number.isFinite(sizeGB) ? '—' : `${sizeGB.toFixed(1)} GB`
    try {
      const res = await deleteModel(target.id)
      if (!res.ok) {
        const error = res.error || '未知错误'
        setDeleteTarget(null)
        pushToast({ text: `删除失败：${error}`, tone: 'delete-error' })
        return
      }
      pushToast({ text: `已删除 ${target.id}，释放 ${sizeText} 磁盘空间`, tone: 'delete-success' })
      setDeleteTarget(null)
      if (detailModel?.id === target.id) closeDetail()
      setRemovingModels((prev) => [...prev, target.id])
      window.setTimeout(() => {
        onChanged()
        setRemovingModels((prev) => prev.filter((n) => n !== target.id))
      }, 220)
    } finally {
      setDeleteBusy(false)
    }
  }, [deleteTarget, pushToast, detailModel, closeDetail, onChanged])

  const setLoadState = useCallback((modelId: string, state: ModelLoadState | null) => {
    setLoadStates((prev) => {
      const next = { ...prev }
      if (state) next[modelId] = state
      else delete next[modelId]
      return next
    })
  }, [])

  const setText = useCallback((text: string) => setEditText(text), [])

  return {
    detailModel, detail, detailLoading, usageStats, connectionInfo, capabilitiesByModel,
    setText,
    editTarget, editText, editSaving,
    deleteTarget, deleteBusy, removingModels, loadStates,
    openDetail, closeDetail, openEdit, closeEdit, saveEdit,
    requestDelete, closeDelete, confirmDelete, setLoadState, loadCapabilities,
  }
}
