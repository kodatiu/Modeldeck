export type BackendKind = 'ollama' | 'llamacpp'

export type ModelStatus = 'running' | 'loaded' | 'unloaded' | 'loading' | 'unloading' | 'stop_failed'

export type ConnectionStatus = 'connected' | 'failed' | 'stopped'

export type Theme = 'light' | 'dark' | 'system'

export interface ModelSpec {
  parameterSize: string | null
  quantization: string | null
  contextLength: number | null
  sizeGB: number | null
  architecture: string | null
  memoryGB: number | null
  vramGB: number | null
  cpuPercent: number | null
  gpuPercent: number | null
  loadDurationSec: number | null
}

export interface ModelPerformance {
  generationSpeed: number | null
  ttftMs: number | null
  promptSpeed: number | null
}

export interface UnifiedModel {
  id: string
  name: string
  tags: string[]
  backend: BackendKind
  status: ModelStatus
  spec: ModelSpec
  performance: ModelPerformance
  error?: string
}

/** /api/tags 与 /api/ps 按 name 合并后的模型数据；在 UnifiedModel 之上保留原始合并字段 */
export interface MergedModel extends UnifiedModel {
  digest: string | null
  diskSizeBytes: number | null
  sizeVramBytes: number | null
  expiresAt: number | null
}

export interface SystemSnapshot {
  totalMemGB: number | null
  usedMemGB: number | null
  cpuPercent: number | null
  /** 实时网络吞吐量（字节/秒），缺失为 null */
  netRxBps?: number | null
  netTxBps?: number | null
  /** 连续 3 次采集失败时为 true */
  netFailed?: boolean
  /** 失败时保留的上一次成功采样（字节/秒） */
  netLastRxBps?: number | null
  netLastTxBps?: number | null
}

export interface GpuCard {
  index: number
  name: string | null
  utilization: number | null
  vramUsedGB: number | null
  vramTotalGB: number | null
  vramPeakGB: number | null
  powerW: number | null
  powerLimitW: number | null
  temperatureC: number | null
  /** Apple Silicon 统一内存架构：显存区块标签显示为「统一内存」 */
  unifiedMemory?: boolean
  /** 核显/APU 共享系统内存：显存区块标签显示为「共享内存」，不以 AdapterRAM 冒充显存 */
  integrated?: boolean
  /** macOS powermetrics 需 root 授权，展示授权提示 */
  needsAuth?: boolean
  warning: boolean
}

export interface ModelDetail {
  ok: boolean
  name: string
  modelfile: string | null
  parameters: string | null
  template: string | null
  system: string | null
  modifiedAt: number | null
  digest: string | null
  sizeBytes: number | null
  capabilities: string[]
  family: string | null
  parameterSize: string | null
  quantizationLevel: string | null
  error?: string
}

/** 模型对接信息（仅非敏感字段，API Key 绝不进入渲染层） */
export interface ModelConnectionInfo {
  ok: boolean
  endpoint: string | null
  apiType: 'ollama' | 'openai' | 'anthropic' | null
  requestPath: string | null
  timeout: number | null
  requiresAuth: boolean
  healthCheck: HealthCheck | null
  params: {
    contextLength: number | null
    temperature: number | null
    topP: number | null
    maxTokens: number | null
  } | null
  error?: string
}

export interface ModelActionResult {
  ok: boolean
  error?: string
}

export interface ModelUsageStats {
  ok: boolean
  requests: number
  totalTokens: number | null
  avgSpeed: number | null
  avgTtftMs: number | null
  /** 最近一次请求的模型加载耗时（秒，load_duration / 1e6） */
  lastLoadDurationSec?: number | null
  /** 最近一次请求的上下文已用 Token（prompt_eval_count + eval_count） */
  lastContextUsedTokens?: number | null
  lastAt?: number | null
  error?: string
}

export interface PortOccupancyResult {
  occupied: boolean
  pid: number | null
  processName: string | null
  executablePath: string | null
  error?: string
}

export interface GpuInfoResult {
  ok: boolean
  state: 'ok' | 'no_gpu' | 'failed'
  cards: GpuCard[]
  skipped: boolean
  consecutiveFailures: number
  error: string | null
  refreshedAt: number | null
  /** 主进程按显卡类型给出的推荐采集间隔（AMD/Intel 核显 5s，NVIDIA 3s） */
  pollIntervalMs?: number
}

export interface RunningModel {
  name: string
  id: string | null
  sizeGB: number | null
  processorRaw: string | null
  gpuPercent: number | null
  untilLabel: string | null
  untilSeconds: number | null
}

export interface RunningModelsResult {
  ok: boolean
  models: RunningModel[]
  source: 'cli' | 'http' | 'none'
  /** 主进程首次确认模型进入运行态的时刻（ms），用于卡片运行时长实时累加 */
  loadedAtByModel?: Record<string, number>
  error?: string
}

export interface SpeedSample {
  at: number
  tokensPerSec: number
}

export interface ControlResult {
  ok: boolean
  error?: string
  output?: string
}

/** 配置抽屉统一数据结构；apiKey 为脱敏展示值或 null，明文绝不随该结构下发 */
export interface ModelConfig {
  endpoint: string
  apiType: 'ollama' | 'openai' | 'anthropic'
  requestPath: string
  timeout: number
  apiKey: string | null
  requiresAuth: boolean
  params: {
    contextLength: number | null
    temperature: number | null
    topP: number | null
    maxTokens: number | null
    systemPrompt: string | null
  }
  envVars: Record<string, string>
  launchCommand: string | null
  filePath: string | null
  fileSize: number | null
  modifiedAt: number | null
  checksum: string | null
}

export interface HealthCheck {
  ok: boolean
  status: number
  at: number
  detail: string
}

export interface ModelConfigResult {
  ok: boolean
  config?: ModelConfig
  healthCheck?: HealthCheck | null
  error?: string
}

export interface CallerRecord {
  /** 稳定标识：本机为 pid:N，远端设备为 remote:IP */
  key: string
  pid: number
  processName: string
  executablePath: string | null
  sourceAddress: string
  isLocal: boolean
  status: 'active' | 'idle'
  concurrentConnections: number
  peakConnections: number
  firstSeenAt: number
  lastSeenAt: number
  /** 转为历史（断开）的时间戳，用于计算历史连接总时长 */
  disconnectedAt?: number | null
  /** 僵尸连接：调用方 PID 已退出但 TCP 连接未正常关闭 */
  isZombie?: boolean
  zombieAt?: number | null
  zombieDuration?: number | null
}

export interface HistoryConnectionRecord {
  id: string
  caller: string
  exePath: string
  pid: number
  source: string
  firstSeen: number
  lastSeen: number
  duration: number
  isZombie: boolean
}

export interface ConnectionRetention {
  retentionDays: number
  maxRecords: number
  total: number
  capped: boolean
  lastCleanupAt: number
  loadError?: string | null
}

export interface ConnectionsResult {
  ok: boolean
  records: CallerRecord[]
  history: HistoryConnectionRecord[]
  retention?: ConnectionRetention
  permissionDenied: boolean
  error?: string
}

export type OllamaServiceState = 'running' | 'starting' | 'stopped' | 'starting_failed' | 'unreachable'

export interface AutoStartEntry {
  method: 'registry_hkcu' | 'registry_hklm' | 'startup_folder' | 'windows_service'
  valueName?: string
  command?: string
  targetPath?: string
  requiresAdmin: boolean
}

export interface AutoStartResult {
  enabled: boolean
  entries: AutoStartEntry[]
  canModify: boolean
  blockingReason?: string
  notes?: string[]
}

export interface OllamaServiceStatus {
  state: OllamaServiceState
  pid: number | null
  executablePath: string | null
  startedAt: number | null
  memoryMB: number | null
  listenAddress: string
  version: string | null
  installDir: string | null
  launchMode: 'tray' | 'service' | 'manual' | 'unknown'
  autoStart: AutoStartResult
  envVars: Record<string, string | null>
  modelDir: string | null
  modelDirSizeMB: number | null
  lastError: string | null
  lastCheckedAt: number
}

export interface ServiceActionResult {
  ok: boolean
  status?: OllamaServiceStatus
  error?: string
}

export interface OpenLogResult {
  ok: boolean
  path?: string
  error?: string
}

export interface ServiceLogResult {
  ok: boolean
  path: string | null
  lines: string[]
  truncated: boolean
  size: number
  mtime: number | null
  error?: string
}

export interface AutoStartActionResult {
  success: boolean
  error?: string
  autoStart?: AutoStartResult
}

export interface ModelDirSizeResult {
  ok: boolean
  dir: string | null
  sizeGB: number | null
  partialPermission: boolean
  notFound?: boolean
  timedOut?: boolean
  measuredAt?: number
  error?: string
}

export interface ModelMeasureResult {
  ok: boolean
  performance: ModelPerformance | null
  ttftEstimated: boolean
  measuredAt: number | null
  cached?: boolean
  busy?: boolean
  digest?: string | null
  key?: string
  error?: string
}

export interface MeasureCacheEntry {
  key: string
  performance: ModelPerformance
  ttftEstimated: boolean
  measuredAt: number
  digest: string | null
}

export type UsageUnit = 'hour' | 'day'

export interface UsageRange {
  unit: UsageUnit
  value: number
}

export type UsageResultKind = 'success' | 'truncated' | 'failed'

export interface UsageRecord {
  id: number
  at: number
  /** 实际模型名、__parse_error__ 或 __unknown__ */
  model: string
  caller: string
  endpoint: string
  promptTokens: number
  outputTokens: number
  totalTokens: number
  speed: number | null
  ttftMs: number | null
  cacheHitRate: number | null
  avgInputTokens: number | null
  durationMs: number | null
  loadDurationMs?: number | null
  status: number | null
  doneReason: string | null
  result: UsageResultKind
  source: 'log' | 'observed' | 'both' | 'metrics'
  rawBodySnippet?: string | null
  modelNote?: string | null
}

export interface UsageBucket {
  key: string
  start: number
  requests: number
  tokens: number | null
  promptTokens: number | null
  outputTokens: number | null
  speed: number | null
  ttftMs: number | null
  maxDurationMs: number | null
  cacheHitTokens: number | null
  cacheMissTokens: number | null
  successCount: number
  truncatedCount: number
  failedCount: number
}

export interface UsageDeltaMetrics {
  requestCount: number
  totalTokens: number | null
  avgSpeed: number | null
  avgTtftMs: number | null
  maxDurationMs: number | null
  cacheHitRate: number | null
  cachedTokens: number | null
}

export interface UsageComparison {
  /** 对比周期文案，如「昨日」「上一小时」「前 7 天均值」 */
  label: string
  current: UsageDeltaMetrics
  previous: UsageDeltaMetrics
}

export interface UsageSummary {
  ok: boolean
  range: UsageRange
  requestCount: number
  totalTokens: number | null
  promptTokens: number | null
  outputTokens: number | null
  avgSpeed: number | null
  avgTtftMs: number | null
  avgInputTokens: number | null
  maxDurationMs: number | null
  cacheHitRate: number | null
  cachedTokens: number | null
  cacheMissTokens: number | null
  successCount: number
  truncatedCount: number
  failedCount: number
  comparison: UsageComparison | null
  buckets: UsageBucket[]
  error?: string
}

export interface UsageRecordsResult {
  ok: boolean
  total: number
  records: UsageRecord[]
  error?: string
}

export interface UsageGroupItem {
  name: string
  requests: number
  tokens: number | null
  avgSpeed: number | null
  cacheHitRate: number | null
  cachedTokens: number | null
  maxDurationMs: number | null
}

export interface ModelPeriodMetrics {
  avgSpeed: number | null
  avgTtftMs: number | null
  cacheHitRate: number | null
  requests: number
}

export interface UsageGroupStats {
  ok: boolean
  by: 'model' | 'caller'
  items: UsageGroupItem[]
  totalRequests: number
  totalTokens: number | null
  /** 近 7 天按模型聚合，与用量统计栏共用同一次查询，不重复查库 */
  modelMetrics7d?: Record<string, ModelPeriodMetrics>
  /** 已删除但保留用量历史的模型名，用于消耗分布标注「已删除」 */
  deletedModels?: string[]
  error?: string
}

export interface UsageStatus {
  hasSource: boolean
  source: 'metrics' | 'log' | 'none'
  metricsEnabled: boolean
  logPath: string | null
  logSizeMB: number | null
  recordCount: number
  lastParsedAt: number | null
  truncatedLogNotice: boolean
  largeLogNotice: boolean
  pollIntervalMs: number
  error?: string | null
}

export interface UsageActionResult {
  ok: boolean
  path?: string
  csv?: string
  fileName?: string
  error?: string
}
