import { create } from 'zustand'
import type { BackendKind, ModelPerformance, ModelStatus, SpeedSample, Theme } from '../types'

export interface UnloadConfirm {
  modelId: string
  memoryGB: number | null
}

export type ToastTone = 'success' | 'warning' | 'error' | 'delete-success' | 'delete-error'

export interface Toast {
  id: number
  text: string
  tone: ToastTone
}

export type ToastInput = { text: string; tone?: ToastTone | 'info' }

interface DeckState {
  backend: BackendKind
  refreshInterval: number
  theme: Theme
  pending: Record<string, Extract<ModelStatus, 'loading' | 'unloading'>>
  stopFailed: Record<string, string>
  perfOverride: Record<string, ModelPerformance>
  speedSamples: SpeedSample[]
  modelRefreshTick: number
  confirmUnload: UnloadConfirm | null
  /** 由用量分布点击触发的模型卡片定位与高亮 */
  focusModel: { name: string; at: number } | null
  focusModelCard: (name: string) => void
  toasts: Toast[]
  pushToast: (input: ToastInput) => void
  dismissToast: (id: number) => void
  setBackend: (backend: BackendKind) => void
  setRefreshInterval: (ms: number) => void
  setTheme: (theme: Theme) => void
  setPending: (id: string, status: DeckState['pending'][string] | null) => void
  setStopFailed: (id: string, message: string | null) => void
  setPerf: (id: string, perf: ModelPerformance) => void
  clearPerf: (id: string) => void
  addSpeedSample: (tokensPerSec: number) => void
  pruneSpeedSamples: () => void
  bumpModelRefresh: () => void
  setConfirmUnload: (value: UnloadConfirm | null) => void
}

const readLocal = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch { return fallback }
}
const writeLocal = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch {}
}

export const useDeckStore = create<DeckState>((set) => ({
  backend: readLocal<BackendKind>('deck:backend', 'ollama'),
  refreshInterval: readLocal<number>('deck:interval', 10000),
  theme: readLocal<Theme>('deck:theme', 'system'),
  pending: {},
  stopFailed: {},
  perfOverride: {},
  speedSamples: [],
  modelRefreshTick: 0,
  confirmUnload: null,
  focusModel: null,
  focusModelCard: (name) => set({ focusModel: { name, at: Date.now() } }),
  toasts: [],
  pushToast: (input) => {
    const tone: ToastTone = input.tone && input.tone !== 'info' ? input.tone : 'success'
    const id = Date.now() + Math.floor(Math.random() * 1000)
    set((s) => ({ toasts: [...s.toasts, { id, text: input.text, tone }].slice(-3) }))
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setBackend: (backend) => { writeLocal('deck:backend', backend); set({ backend, stopFailed: {}, pending: {} }) },
  setRefreshInterval: (refreshInterval) => { writeLocal('deck:interval', refreshInterval); set({ refreshInterval }) },
  setTheme: (theme) => { writeLocal('deck:theme', theme); set({ theme }) },
  setPending: (id, status) => set((s) => {
    const next = { ...s.pending }
    if (status) next[id] = status
    else delete next[id]
    return { pending: next }
  }),
  setStopFailed: (id, message) => set((s) => {
    const next = { ...s.stopFailed }
    if (message) next[id] = message
    else delete next[id]
    return { stopFailed: next }
  }),
  setPerf: (id, perf) => set((s) => {
    const next = { ...s.perfOverride, [id]: perf }
    if (perf.generationSpeed !== null) {
      s.addSpeedSample(perf.generationSpeed)
    }
    return { perfOverride: next }
  }),
  clearPerf: (id) => set((s) => {
    const next = { ...s.perfOverride }
    delete next[id]
    return { perfOverride: next }
  }),
  addSpeedSample: (tokensPerSec) => set((s) => {
    const now = Date.now()
    const samples = [...s.speedSamples, { at: now, tokensPerSec }].filter((x) => now - x.at <= 5 * 60 * 1000)
    return { speedSamples: samples }
  }),
  pruneSpeedSamples: () => set((s) => {
    const now = Date.now()
    const samples = s.speedSamples.filter((x) => now - x.at <= 5 * 60 * 1000)
    return samples.length === s.speedSamples.length ? s : { speedSamples: samples }
  }),
  bumpModelRefresh: () => set((s) => ({ modelRefreshTick: s.modelRefreshTick + 1 })),
  setConfirmUnload: (confirmUnload) => set({ confirmUnload }),
}))
