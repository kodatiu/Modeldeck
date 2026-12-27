import type { ConnectionStatus, ControlResult, ModelPerformance, ModelStatus, UnifiedModel } from '../types'
import { ollamaAdapter } from './ollamaAdapter'
import { llamaCppAdapter } from './llamaCppAdapter'

export interface ModelBackendAdapter {
  kind: 'ollama' | 'llamacpp'
  ping(): Promise<ConnectionStatus>
  fetchModels(
    statusOverride?: Record<string, ModelStatus>,
    perfOverride?: Record<string, ModelPerformance>,
  ): Promise<UnifiedModel[]>
  startModel(modelId?: string): Promise<ControlResult>
  stopModel(modelId?: string): Promise<ControlResult>
  measurePerformance(modelId: string): Promise<ModelPerformance>
}

export function getAdapter(kind: 'ollama' | 'llamacpp'): ModelBackendAdapter {
  return kind === 'llamacpp' ? llamaCppAdapter : ollamaAdapter
}

export { ollamaAdapter, llamaCppAdapter }
