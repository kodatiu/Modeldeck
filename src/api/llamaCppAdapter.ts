import { backendRequest, deckControl } from './bridge'
import type { ModelBackendAdapter } from './index'
import type { ControlResult, ModelPerformance, ModelStatus, UnifiedModel } from '../types'

interface LlamaCppProps {
  model_path?: string
  n_ctx?: number
  total_slots?: number
}

interface MetricsMap {
  [key: string]: number
}

function parseMetrics(text: string): MetricsMap {
  const out: MetricsMap = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const m = trimmed.match(/^([A-Za-z_:][\w:.]*)(?:\{[^}]*\})?\s+([0-9.eE+-]+)$/)
    if (m) {
      const v = Number(m[2])
      if (Number.isFinite(v)) out[m[1]] = v
    }
  }
  return out
}

function metricsPerformance(metrics: MetricsMap): ModelPerformance {
  const gen = metrics['llamacpp:avg_generation_throughput_toks_per_s'] ?? metrics['llamacpp:predicted_tokens_seconds'] ?? null
  const prompt = metrics['llamacpp:avg_prompt_throughput_toks_per_s'] ?? metrics['llamacpp:prompt_tokens_seconds'] ?? null
  const ttft = metrics['llamacpp:time_to_first_token_seconds'] ?? null
  return { generationSpeed: gen, promptSpeed: prompt, ttftMs: ttft !== null ? ttft * 1000 : null }
}

export const llamaCppAdapter: ModelBackendAdapter = {
  kind: 'llamacpp',
  async ping() {
    const res = await backendRequest('llamacpp', '/props')
    return res.ok ? 'connected' : res.status === 0 ? 'stopped' : 'failed'
  },
  async fetchModels(statusOverride: Record<string, ModelStatus> = {}, perfOverride: Record<string, ModelPerformance> = {}): Promise<UnifiedModel[]> {
    const [propsRes, modelsRes, metricsRes] = await Promise.all([
      backendRequest('llamacpp', '/props'),
      backendRequest('llamacpp', '/v1/models'),
      backendRequest('llamacpp', '/metrics'),
    ])
    if (!propsRes.ok && !modelsRes.ok) {
      throw new Error(modelsRes.error || propsRes.error || 'llama-server 未连接')
    }
    const props = (propsRes.ok ? propsRes.data : {}) as LlamaCppProps
    const listed = (modelsRes.ok ? modelsRes.data : null) as { data?: { id: string; owned_by?: string }[] } | null
    const metrics = metricsRes.ok && typeof metricsRes.data === 'string' ? parseMetrics(metricsRes.data) : {}
    const perf = perfOverride['llamacpp'] || metricsPerformance(metrics)
    const id = listed?.data?.[0]?.id
      || (props.model_path ? props.model_path.split(/[\\/]/).pop() : 'llama-server')
      || 'llama-server'
    const status: ModelStatus = statusOverride[id] || (props.model_path ? 'running' : 'unloaded')

    return [{
      id,
      name: id,
      tags: props.n_ctx ? [`CTX ${props.n_ctx}`] : [],
      backend: 'llamacpp',
      status,
      spec: {
        parameterSize: null,
        quantization: null,
        contextLength: props.n_ctx ?? null,
        sizeGB: null,
        architecture: null,
        memoryGB: null,
        vramGB: null,
        cpuPercent: null,
        gpuPercent: null,
        loadDurationSec: null,
      },
      performance: perf,
    }]
  },
  async startModel(): Promise<ControlResult> {
    return deckControl('start')
  },
  async stopModel(): Promise<ControlResult> {
    return deckControl('stop')
  },
  async measurePerformance(): Promise<ModelPerformance> {
    const res = await backendRequest('llamacpp', '/metrics')
    if (!res.ok || typeof res.data !== 'string') throw new Error(res.error || '/metrics 不可用')
    return metricsPerformance(parseMetrics(res.data))
  },
}
