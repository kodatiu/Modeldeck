import { backendRequest, deckControl, measureModelPerformance as probeInMain } from './bridge'
import type { ModelBackendAdapter } from './index'
import type { ControlResult, ModelPerformance, ModelStatus, UnifiedModel } from '../types'

interface OllamaDetails {
  format?: string
  family?: string
  families?: string[]
  parameter_size?: string
  quantization_level?: string
  context_length?: number
}

interface OllamaTagModel {
  name: string
  model?: string
  size: number
  details?: OllamaDetails
  modified_at?: string
}

interface OllamaPsModel {
  name: string
  model?: string
  size: number
  size_vram?: number
  context_length?: number
  expires_at?: string
  details?: OllamaDetails
}

function toTags(model: OllamaTagModel): string[] {
  const tags: string[] = []
  if (model.details?.quantization_level) tags.push(model.details.quantization_level)
  if (model.details?.format) tags.push(model.details.format.toUpperCase())
  return tags
}

function emptyPerformance(): ModelPerformance {
  return { generationSpeed: null, ttftMs: null, promptSpeed: null }
}

export async function fetchOllamaModels(
  statusOverride: Record<string, ModelStatus> = {},
  perfOverride: Record<string, ModelPerformance> = {},
): Promise<{ models: UnifiedModel[]; reachable: boolean }> {
  const [tagsRes, psRes] = await Promise.all([
    backendRequest('ollama', '/api/tags'),
    backendRequest('ollama', '/api/ps'),
  ])
  if (!tagsRes.ok) {
    throw new Error(tagsRes.error || `Ollama /api/tags 返回 ${tagsRes.status}`)
  }
  const tags = (tagsRes.data as { models?: OllamaTagModel[] })?.models || []
  const ps = psRes.ok ? ((psRes.data as { models?: OllamaPsModel[] })?.models || []) : []
  const psMap = new Map(ps.map((m) => [m.name, m]))

  const models: UnifiedModel[] = tags.map((item) => {
    const live = psMap.get(item.name)
    const d = item.details || live?.details
    const override = statusOverride[item.name]
    const status: ModelStatus = override || (live ? 'running' : 'unloaded')
    const memoryBytes = live?.size ?? null
    const vramBytes = live?.size_vram ?? null
    return {
      id: item.name,
      name: item.name,
      tags: toTags(item),
      backend: 'ollama',
      status,
      spec: {
        parameterSize: d?.parameter_size || null,
        quantization: d?.quantization_level || null,
        contextLength: live?.context_length ?? d?.context_length ?? null,
        sizeGB: Number.isFinite(item.size) ? item.size / 1024 ** 3 : null,
        architecture: d?.family || null,
        memoryGB: memoryBytes !== null ? memoryBytes / 1024 ** 3 : null,
        vramGB: vramBytes !== null ? vramBytes / 1024 ** 3 : null,
        cpuPercent: null,
        gpuPercent: null,
        loadDurationSec: null,
      },
      performance: perfOverride[item.name] || emptyPerformance(),
    }
  })
  return { models, reachable: tagsRes.ok }
}

/** 实测统一由主进程 IPC 发起，渲染层仅消费结果，绝不生成占位数值 */
export async function measureOllamaPerformance(modelId: string): Promise<ModelPerformance> {
  const res = await probeInMain(modelId)
  if (!res.ok || !res.performance) throw new Error(res.error || '实测失败')
  return res.performance
}

export const ollamaAdapter: ModelBackendAdapter = {
  kind: 'ollama',
  async ping() {
    const res = await backendRequest('ollama', '/api/tags')
    return res.ok ? 'connected' : res.status === 0 ? 'stopped' : 'failed'
  },
  async fetchModels(statusOverride, perfOverride) {
    const { models } = await fetchOllamaModels(statusOverride, perfOverride)
    return models
  },
  async startModel(modelId) {
    const result: ControlResult = await deckControl('start', modelId)
    if (!result.ok) return result
    const models = await this.fetchModels()
    const loaded = models.find((m) => m.id === modelId && m.status === 'running')
    return loaded ? { ok: true } : { ok: false, error: '命令已执行，但模型未进入运行态，请稍后刷新' }
  },
  async stopModel() {
    return deckControl('stop')
  },
  measurePerformance: measureOllamaPerformance,
}
