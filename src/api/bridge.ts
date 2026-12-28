import type {
  AutoStartActionResult,
  AutoStartResult,
  BackendKind,
  ConnectionsResult,
  GpuInfoResult,
  RunningModelsResult,
  ControlResult,
  ModelActionResult,
  ModelConfigResult,
  ModelDetail,
  ModelDirSizeResult,
  ModelUsageStats,
  ModelMeasureResult,
  OpenLogResult,
  OllamaServiceStatus,
  PortOccupancyResult,
  ServiceActionResult,
  ServiceLogResult,
  SystemSnapshot,
  UsageActionResult,
  UsageGroupStats,
  UsageRange,
  UsageRecordsResult,
  UsageStatus,
  UsageSummary,
} from '../types'

export interface BackendResponse {
  ok: boolean
  status: number
  data: unknown
  error?: string
}

interface DeckBridgeApi {
  system: () => Promise<SystemSnapshot>
  request: (kind: BackendKind, reqPath: string, init?: { method?: string; body?: string }) => Promise<BackendResponse>
  control: (action: 'start' | 'stop', model?: string) => Promise<ControlResult>
  config: (modelId: string) => Promise<ModelConfigResult>
  revealKey: (modelId: string) => Promise<{ ok: boolean; apiKey?: string; error?: string }>
  copyKey: (modelId: string) => Promise<{ ok: boolean; error?: string }>
  connections: () => Promise<ConnectionsResult>
  connectionMonitor: (active: boolean) => void
  reauthorize: () => Promise<{ ok: boolean }>
  serviceStatus: () => Promise<ServiceActionResult>
  serviceCheck: () => Promise<ServiceActionResult>
  serviceStart: () => Promise<ServiceActionResult>
  serviceStop: () => Promise<ServiceActionResult>
  serviceRestart: () => Promise<ServiceActionResult>
  serviceReadLog: () => Promise<ServiceLogResult>
  serviceOpenLog: () => Promise<OpenLogResult>
  getAutoStart: () => Promise<{ ok: boolean; autoStart?: AutoStartResult; error?: string }>
  setAutoStart: (enable: boolean) => Promise<AutoStartActionResult>
  openServicesMsc: () => Promise<{ ok: boolean; error?: string }>
  openInstallDir: () => Promise<{ ok: boolean; path?: string; error?: string }>
  modelDirSize: (force?: boolean) => Promise<ModelDirSizeResult>
  measureModel: (modelId: string) => Promise<ModelMeasureResult>
  clearMeasureCache: (modelId: string) => Promise<{ ok: boolean }>
  usageStatus: () => Promise<{ ok: boolean; status?: UsageStatus; error?: string }>
  usageSummary: (range: UsageRange) => Promise<UsageSummary>
  usageRecords: (range: UsageRange, page: number, pageSize: number) => Promise<UsageRecordsResult>
  usageGroupStats: (range: UsageRange, by: 'model' | 'caller') => Promise<UsageGroupStats>
  usageExportCsv: (range: UsageRange) => Promise<UsageActionResult>
  usageSetLogPath: (filePath?: string) => Promise<UsageActionResult>
  usageOpenLogDir: () => Promise<UsageActionResult>
  gpuInfo: () => Promise<GpuInfoResult>
  gpuRetry: () => Promise<GpuInfoResult>
  gpuAuthorize: () => Promise<ModelActionResult>
  runningModels: () => Promise<RunningModelsResult>
  modelDetail: (name: string) => Promise<ModelDetail>
  modelResidentList: () => Promise<{ ok: boolean; models: string[]; error?: string }>
  modelSetResident: (name: string, resident: boolean) => Promise<ModelActionResult>
  modelDelete: (name: string) => Promise<ModelActionResult>
  modelSaveModelfile: (name: string, modelfile: string) => Promise<ModelActionResult>
  usageModelStats: (name: string) => Promise<ModelUsageStats>
  openModelLibrary: () => Promise<ModelActionResult>
  portOccupancy: () => Promise<PortOccupancyResult>
  onServiceState: (cb: (status: OllamaServiceStatus) => void) => () => void
  onPauseState: (cb: (state: { paused: boolean }) => void) => () => void
  onToast: (cb: (toast: { text: string; tone: 'error' }) => void) => () => void
}

declare global {
  interface Window {
    modeldeck?: DeckBridgeApi
  }
}

export const isElectron = () => typeof window !== 'undefined' && Boolean(window.modeldeck)

const FALLBACK_BASE: Record<BackendKind, string> = {
  ollama: 'http://127.0.0.1:11434',
  llamacpp: 'http://127.0.0.1:8080',
}

export async function backendRequest(
  kind: BackendKind,
  reqPath: string,
  init?: { method?: string; body?: string },
): Promise<BackendResponse> {
  if (window.modeldeck) return window.modeldeck.request(kind, reqPath, init)
  try {
    const res = await fetch(new URL(reqPath, FALLBACK_BASE[kind]).toString(), {
      method: init?.method || 'GET',
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
      body: init?.body,
    })
    const text = await res.text()
    let data: unknown
    try { data = JSON.parse(text) } catch { data = text }
    return { ok: res.ok, status: res.status, data }
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function systemSnapshot(): Promise<SystemSnapshot> {
  if (window.modeldeck) return window.modeldeck.system()
  return { totalMemGB: null, usedMemGB: null, cpuPercent: null }
}

export async function deckControl(action: 'start' | 'stop', model?: string): Promise<ControlResult> {
  if (window.modeldeck) return window.modeldeck.control(action, model)
  return { ok: false, error: '浏览器模式不支持启停，请通过桌面程序打开' }
}

export async function fetchModelConfig(modelId: string): Promise<ModelConfigResult> {
  if (window.modeldeck) return window.modeldeck.config(modelId)
  return { ok: false, error: '配置文件仅可由桌面壳主进程读取，请通过桌面程序打开' }
}

export async function revealApiKey(modelId: string): Promise<{ ok: boolean; apiKey?: string; error?: string }> {
  if (window.modeldeck) return window.modeldeck.revealKey(modelId)
  return { ok: false, error: '浏览器模式不支持读取凭证' }
}

export async function copyApiKey(modelId: string): Promise<{ ok: boolean; error?: string }> {
  if (window.modeldeck) return window.modeldeck.copyKey(modelId)
  return { ok: false, error: '浏览器模式不支持读取凭证' }
}

export async function fetchConnections(): Promise<ConnectionsResult> {
  if (window.modeldeck) return window.modeldeck.connections()
  return { ok: false, records: [], history: [], permissionDenied: false, error: '连接记录仅可由桌面壳主进程读取' }
}

/** 开关主进程短连接补采；窗口不可见/暂停/服务停止时关闭 */
export function setConnectionMonitor(active: boolean): void {
  if (window.modeldeck) window.modeldeck.connectionMonitor(active)
}

export async function reauthorizeConnections(): Promise<{ ok: boolean }> {
  if (window.modeldeck) return window.modeldeck.reauthorize()
  return { ok: false }
}

const SERVICE_DESKTOP_ONLY = '服务控制仅可由桌面程序使用'

export async function fetchServiceStatus(): Promise<ServiceActionResult> {
  if (window.modeldeck) return window.modeldeck.serviceStatus()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function checkServiceStatus(): Promise<ServiceActionResult> {
  if (window.modeldeck) return window.modeldeck.serviceCheck()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function startOllamaService(): Promise<ServiceActionResult> {
  if (window.modeldeck) return window.modeldeck.serviceStart()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function stopOllamaService(): Promise<ServiceActionResult> {
  if (window.modeldeck) return window.modeldeck.serviceStop()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function restartOllamaService(): Promise<ServiceActionResult> {
  if (window.modeldeck) return window.modeldeck.serviceRestart()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function readOllamaLog(): Promise<ServiceLogResult> {
  if (window.modeldeck) return window.modeldeck.serviceReadLog()
  return { ok: false, path: null, lines: [], truncated: false, size: 0, mtime: null, error: SERVICE_DESKTOP_ONLY }
}

export async function openOllamaLog(): Promise<OpenLogResult> {
  if (window.modeldeck) return window.modeldeck.serviceOpenLog()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function fetchAutoStart(): Promise<{ ok: boolean; autoStart?: AutoStartResult; error?: string }> {
  if (window.modeldeck) return window.modeldeck.getAutoStart()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function setAutoStart(enable: boolean): Promise<AutoStartActionResult> {
  if (window.modeldeck) return window.modeldeck.setAutoStart(enable)
  return { success: false, error: SERVICE_DESKTOP_ONLY }
}

export async function openServicesMsc(): Promise<{ ok: boolean; error?: string }> {
  if (window.modeldeck) return window.modeldeck.openServicesMsc()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export async function openInstallDir(): Promise<OpenLogResult> {
  if (window.modeldeck) return window.modeldeck.openInstallDir()
  return { ok: false, error: SERVICE_DESKTOP_ONLY }
}

export function subscribeServiceState(cb: (status: OllamaServiceStatus) => void): () => void {
  if (window.modeldeck) return window.modeldeck.onServiceState(cb)
  return () => {}
}

export async function fetchModelDirSize(force = false): Promise<ModelDirSizeResult> {
  if (window.modeldeck) return window.modeldeck.modelDirSize(force)
  return { ok: false, dir: null, sizeGB: null, partialPermission: false, error: SERVICE_DESKTOP_ONLY }
}

export async function measureModelPerformance(modelId: string): Promise<ModelMeasureResult> {
  if (window.modeldeck) return window.modeldeck.measureModel(modelId)
  return { ok: false, performance: null, ttftEstimated: true, measuredAt: null, error: SERVICE_DESKTOP_ONLY }
}

export async function clearMeasureCache(modelId: string): Promise<{ ok: boolean }> {
  if (window.modeldeck) return window.modeldeck.clearMeasureCache(modelId)
  return { ok: false }
}

const USAGE_DESKTOP_ONLY = '用量统计仅可由桌面程序使用'

export async function fetchUsageStatus(): Promise<{ ok: boolean; status?: UsageStatus; error?: string }> {
  if (window.modeldeck) return window.modeldeck.usageStatus()
  return { ok: false, error: USAGE_DESKTOP_ONLY }
}

export async function fetchUsageSummary(range: UsageRange): Promise<UsageSummary> {
  if (window.modeldeck) return window.modeldeck.usageSummary(range)
  return { ok: false, range, requestCount: 0, totalTokens: null, promptTokens: null, outputTokens: null, avgSpeed: null, avgTtftMs: null, avgInputTokens: null, maxDurationMs: null, cacheHitRate: null, cachedTokens: null, cacheMissTokens: null, successCount: 0, truncatedCount: 0, failedCount: 0, comparison: null, buckets: [], error: USAGE_DESKTOP_ONLY }
}

export async function fetchUsageRecords(range: UsageRange, page: number, pageSize: number): Promise<UsageRecordsResult> {
  if (window.modeldeck) return window.modeldeck.usageRecords(range, page, pageSize)
  return { ok: false, total: 0, records: [], error: USAGE_DESKTOP_ONLY }
}

export async function fetchUsageGroupStats(range: UsageRange, by: 'model' | 'caller'): Promise<UsageGroupStats> {
  if (window.modeldeck) return window.modeldeck.usageGroupStats(range, by)
  return { ok: false, by, items: [], totalRequests: 0, totalTokens: null, error: USAGE_DESKTOP_ONLY }
}

export async function exportUsageCsv(range: UsageRange): Promise<UsageActionResult> {
  if (window.modeldeck) return window.modeldeck.usageExportCsv(range)
  return { ok: false, error: USAGE_DESKTOP_ONLY }
}

export async function setUsageLogPath(filePath?: string): Promise<UsageActionResult> {
  if (window.modeldeck) return window.modeldeck.usageSetLogPath(filePath)
  return { ok: false, error: USAGE_DESKTOP_ONLY }
}

export async function openUsageLogDir(): Promise<UsageActionResult> {
  if (window.modeldeck) return window.modeldeck.usageOpenLogDir()
  return { ok: false, error: USAGE_DESKTOP_ONLY }
}

export function subscribePauseState(cb: (state: { paused: boolean }) => void): () => void {
  if (window.modeldeck) return window.modeldeck.onPauseState(cb)
  return () => {}
}

export function subscribeToast(cb: (toast: { text: string; tone: 'error' }) => void): () => void {
  if (window.modeldeck) return window.modeldeck.onToast(cb)
  return () => {}
}

const DESKTOP_ONLY_MONITOR = '硬件监控仅可由桌面程序使用'

export async function fetchGpuInfo(): Promise<GpuInfoResult> {
  if (window.modeldeck) return window.modeldeck.gpuInfo()
  return { ok: false, state: 'no_gpu', cards: [], skipped: false, consecutiveFailures: 0, error: DESKTOP_ONLY_MONITOR, refreshedAt: null }
}

export async function retryGpuInfo(): Promise<GpuInfoResult> {
  if (window.modeldeck) return window.modeldeck.gpuRetry()
  return { ok: false, state: 'no_gpu', cards: [], skipped: false, consecutiveFailures: 0, error: DESKTOP_ONLY_MONITOR, refreshedAt: null }
}

export async function fetchRunningModels(): Promise<RunningModelsResult> {
  if (window.modeldeck) return window.modeldeck.runningModels()
  return { ok: false, models: [], source: 'none', error: DESKTOP_ONLY_MONITOR }
}

export async function authorizeGpu(): Promise<ModelActionResult> {
  if (window.modeldeck) return window.modeldeck.gpuAuthorize()
  return { ok: false, error: DESKTOP_ONLY_MONITOR }
}

export async function fetchModelDetail(name: string): Promise<ModelDetail> {
  if (window.modeldeck) return window.modeldeck.modelDetail(name)
  return { ok: false, name, modelfile: null, parameters: null, template: null, system: null, modifiedAt: null, digest: null, sizeBytes: null, capabilities: [], family: null, parameterSize: null, quantizationLevel: null, error: DESKTOP_ONLY_MONITOR }
}

export async function fetchResidentModels(): Promise<{ ok: boolean; models: string[]; error?: string }> {
  if (window.modeldeck) return window.modeldeck.modelResidentList()
  return { ok: false, models: [], error: DESKTOP_ONLY_MONITOR }
}

export async function setModelResident(name: string, resident: boolean): Promise<ModelActionResult> {
  if (window.modeldeck) return window.modeldeck.modelSetResident(name, resident)
  return { ok: false, error: DESKTOP_ONLY_MONITOR }
}

export async function deleteModel(name: string): Promise<ModelActionResult> {
  if (window.modeldeck) return window.modeldeck.modelDelete(name)
  return { ok: false, error: DESKTOP_ONLY_MONITOR }
}

export async function saveModelModelfile(name: string, modelfile: string): Promise<ModelActionResult> {
  if (window.modeldeck) return window.modeldeck.modelSaveModelfile(name, modelfile)
  return { ok: false, error: DESKTOP_ONLY_MONITOR }
}

export async function fetchModelUsageStats(name: string): Promise<ModelUsageStats> {
  if (window.modeldeck) return window.modeldeck.usageModelStats(name)
  return { ok: false, requests: 0, totalTokens: null, avgSpeed: null, avgTtftMs: null, lastLoadDurationSec: null, lastContextUsedTokens: null, lastAt: null, error: USAGE_DESKTOP_ONLY }
}

export async function openModelLibrary(): Promise<ModelActionResult> {
  if (window.modeldeck) return window.modeldeck.openModelLibrary()
  return { ok: false, error: DESKTOP_ONLY_MONITOR }
}

export async function fetchPortOccupancy(): Promise<PortOccupancyResult> {
  if (window.modeldeck) return window.modeldeck.portOccupancy()
  return { occupied: false, pid: null, processName: null, executablePath: null }
}
