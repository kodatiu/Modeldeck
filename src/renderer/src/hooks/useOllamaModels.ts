import { useCallback, useEffect, useRef, useState } from 'react'
import { getAdapter } from '../../../api'
import { backendRequest } from '../../../api/bridge'
import { useDeckStore } from '../../../store/useDeckStore'
import type { BackendKind, MergedModel, ModelPerformance, ModelStatus } from '../../../types'

/** 默认模型轮询间隔：5s；服务未运行时暂停 */
export const DEFAULT_MODEL_POLL_MS = 5000

export interface UseOllamaModelsOptions {
  /** 服务是否运行；false 时暂停轮询并保留上次数值 */
  enabled?: boolean
  /** 轮询间隔（ms），默认 5000 */
  intervalMs?: number
  /** 后端类型，默认取全局 store */
  backend?: BackendKind
  /** 统一调度器 tick；提供时由调度器驱动轮询 */
  externalTick?: number
  /** 窗口最小化/隐藏时暂停所有轮询 */
  pollEnabled?: boolean
}

export interface UseOllamaModelsReturn {
  models: MergedModel[]
  loading: boolean
  error: string | null
  lastUpdated: number | null
  refresh: () => Promise<void>
}

interface OllamaTagDetails {
  format?: string
  family?: string
  parameter_size?: string
  quantization_level?: string
  context_length?: number
}

interface OllamaTagEntry {
  name: string
  size: number
  digest?: string
  details?: OllamaTagDetails
}

interface OllamaPsEntry {
  name: string
  size?: number
  size_vram?: number
  context_length?: number
  expires_at?: string
  details?: OllamaTagDetails
}

/** /api/tags 与 /api/ps 按 name 字段合并后的纯数据结构 */
export interface MergedOllamaEntry {
  name: string
  digest: string | null
  parameterSize: string | null
  quantizationLevel: string | null
  format: string | null
  family: string | null
  contextLength: number | null
  size: number | null
  sizeVram: number | null
  expiresAt: number | null
  running: boolean
}

function parseExpiresAt(raw: string | undefined): number | null {
  if (!raw) return null
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? ms : null
}

/** 纯函数：按 name 合并 tags（参数规模/量化/磁盘体积）与 ps（显存/上下文/卸载时间） */
export function mergeOllamaModelData(tags: OllamaTagEntry[], ps: OllamaPsEntry[]): MergedOllamaEntry[] {
  const psMap = new Map(ps.map((m) => [m.name, m]))
  return tags.map((item) => {
    const live = psMap.get(item.name)
    const d = item.details || live?.details
    return {
      name: item.name,
      digest: typeof item.digest === 'string' ? item.digest : null,
      parameterSize: d?.parameter_size || null,
      quantizationLevel: d?.quantization_level || null,
      format: d?.format || null,
      family: d?.family || null,
      contextLength: live?.context_length ?? d?.context_length ?? null,
      size: Number.isFinite(item.size) ? item.size : null,
      sizeVram: live?.size_vram !== undefined && Number.isFinite(live.size_vram) ? live.size_vram : null,
      expiresAt: parseExpiresAt(live?.expires_at),
      running: Boolean(live),
    }
  })
}

function emptyPerformance(): ModelPerformance {
  return { generationSpeed: null, ttftMs: null, promptSpeed: null }
}

function toModelTags(entry: MergedOllamaEntry): string[] {
  const tags: string[] = []
  if (entry.quantizationLevel) tags.push(entry.quantizationLevel)
  if (entry.format) tags.push(entry.format.toUpperCase())
  return tags
}

function applyOverrides(
  entries: MergedOllamaEntry[],
  pending: Record<string, Extract<ModelStatus, 'loading' | 'unloading'>>,
  stopFailed: Record<string, string>,
  perfOverride: Record<string, ModelPerformance>,
): MergedModel[] {
  return entries.map((entry) => {
    const status: ModelStatus = pending[entry.name]
      || (stopFailed[entry.name] ? 'stop_failed' : (entry.running ? 'running' : 'unloaded'))
    return {
      id: entry.name,
      name: entry.name,
      tags: toModelTags(entry),
      backend: 'ollama',
      status,
      error: stopFailed[entry.name],
      spec: {
        parameterSize: entry.parameterSize,
        quantization: entry.quantizationLevel,
        contextLength: entry.contextLength,
        sizeGB: entry.size !== null ? entry.size / 1024 ** 3 : null,
        architecture: entry.family,
        memoryGB: null,
        vramGB: entry.sizeVram !== null ? entry.sizeVram / 1024 ** 3 : null,
        cpuPercent: null,
        gpuPercent: null,
        loadDurationSec: null,
      },
      performance: { ...emptyPerformance(), ...(perfOverride[entry.name] || {}) },
      digest: entry.digest,
      diskSizeBytes: entry.size,
      sizeVramBytes: entry.sizeVram,
      expiresAt: entry.expiresAt,
    }
  })
}

async function fetchMergedModels(
  backend: BackendKind,
  pending: Record<string, Extract<ModelStatus, 'loading' | 'unloading'>>,
  stopFailed: Record<string, string>,
  perfOverride: Record<string, ModelPerformance>,
): Promise<MergedModel[]> {
  if (backend === 'llamacpp') {
    const models = await getAdapter('llamacpp').fetchModels()
    return models.map((m) => ({
      ...m,
      digest: null,
      diskSizeBytes: m.spec.sizeGB !== null ? m.spec.sizeGB * 1024 ** 3 : null,
      sizeVramBytes: m.spec.vramGB !== null ? m.spec.vramGB * 1024 ** 3 : null,
      expiresAt: null,
    }))
  }

  const [tagsRes, psRes] = await Promise.all([
    backendRequest('ollama', '/api/tags'),
    backendRequest('ollama', '/api/ps'),
  ])
  if (!tagsRes.ok) {
    throw new Error(tagsRes.error || `Ollama /api/tags 返回 ${tagsRes.status}`)
  }
  const tags = ((tagsRes.data as { models?: OllamaTagEntry[] })?.models || [])
  const ps = psRes.ok ? ((psRes.data as { models?: OllamaPsEntry[] })?.models || []) : []
  return applyOverrides(mergeOllamaModelData(tags, ps), pending, stopFailed, perfOverride)
}

/**
 * 模型信息逻辑层：IPC 拉取 /api/tags + /api/ps、按 name 合并、管理状态与轮询。
 * 所有业务状态集中在此 Hook，视图层仅消费返回值。
 */
export function useOllamaModels(options: UseOllamaModelsOptions = {}): UseOllamaModelsReturn {
  const externalTick = options.externalTick
  const pollEnabled = options.pollEnabled ?? true
  const lastExternalTick = useRef<number | undefined>(externalTick)
  const storeBackend = useDeckStore((s) => s.backend)
  const modelRefreshTick = useDeckStore((s) => s.modelRefreshTick)
  const backend = options.backend ?? storeBackend
  const enabled = options.enabled ?? true
  const intervalMs = options.intervalMs ?? DEFAULT_MODEL_POLL_MS

  const [models, setModels] = useState<MergedModel[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const hasDataRef = useRef(false)
  const seqRef = useRef(0)

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    try {
      const { pending, stopFailed, perfOverride } = useDeckStore.getState()
      const next = await fetchMergedModels(backend, pending, stopFailed, perfOverride)
      if (seq !== seqRef.current) return
      setModels(next)
      setError(null)
      setLastUpdated(Date.now())
      hasDataRef.current = true
    } catch (err) {
      if (seq !== seqRef.current) return
      setError(err instanceof Error ? err.message : '请求失败')
    } finally {
      if (seq === seqRef.current) setLoading(!hasDataRef.current)
    }
  }, [backend])

  useEffect(() => {
    if (!enabled || !pollEnabled) return
    void load()
    if (externalTick !== undefined) return
    const timer = window.setInterval(() => void load(), Math.max(1000, intervalMs))
    return () => window.clearInterval(timer)
  }, [enabled, pollEnabled, intervalMs, externalTick, load])

  useEffect(() => {
    if (!enabled || !pollEnabled || externalTick === undefined) return
    if (lastExternalTick.current === externalTick) return
    lastExternalTick.current = externalTick
    void load()
  }, [externalTick, enabled, pollEnabled, load])

  useEffect(() => {
    if (!enabled || modelRefreshTick === 0) return
    void load()
  }, [modelRefreshTick, enabled, load])

  return { models, loading, error, lastUpdated, refresh: load }
}
