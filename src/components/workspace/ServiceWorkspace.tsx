import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ChevronDown, FileText, FolderOpen, Lock, RefreshCw, RotateCw, Server } from 'lucide-react'
import { DASH } from '../../api/format'
import type { AutoStartResult, ModelDirSizeResult, OllamaServiceState, OllamaServiceStatus } from '../../types'
import { Switch } from '../common/Switch'
import { useDeckStore } from '../../store/useDeckStore'
import { WorkspaceShell } from './WorkspaceShell'

export interface ServiceWorkspaceProps {
  status: OllamaServiceStatus | null
  autoStart: AutoStartResult | null
  /** 每秒刷新，仅用于运行时长显示 */
  now: number
  serviceError: string | null
  /** 来自 useOllamaModels 的运行中模型数量，与右工作区共用同一数据源 */
  loadedModelCount: number
  dirSize: ModelDirSizeResult | null
  dirSizeLoading: boolean
  /** 真实日志所在目录（来自主进程日志探测） */
  logDir: string | null
  /** 仅当 Ollama 以 Windows 服务方式运行时，「服务管理器」才有对应条目 */
  showServicesMsc: boolean
  onCalculateModelDirSize: (force?: boolean) => void
  onRecheck: () => void
  onToggleService: () => void
  onSetAutoStart: (enable: boolean) => Promise<{ success: boolean; error?: string }>
  onRestart: () => void
  onOpenLog: () => void
  onOpenServicesMsc: () => void
  onOpenInstallDir: () => void
  onRefreshAutoStart: () => void
  /** 左工作区顶部警告/引导条（如端口占用、未安装引导） */
  topAlert?: ReactNode
}

interface StateMeta {
  label: string
  dot: string
  hollow: boolean
  breathe: boolean
  hint: string
  hintDanger: boolean
}

const STATE_META: Record<OllamaServiceState, StateMeta> = {
  running: { label: '运行中', dot: '#22C55E', hollow: false, breathe: false, hint: '', hintDanger: false },
  starting: { label: '正在启动…', dot: '#9CA3AF', hollow: false, breathe: true, hint: '正在启动服务…', hintDanger: false },
  stopped: { label: '未运行', dot: '#9CA3AF', hollow: true, breathe: false, hint: '点击开关启动服务', hintDanger: false },
  starting_failed: { label: '启动失败', dot: '#DC2626', hollow: false, breathe: false, hint: '启动失败，请查看日志', hintDanger: true },
  unreachable: { label: '服务异常', dot: '#DC2626', hollow: false, breathe: false, hint: '端口有监听但无响应，服务可能异常', hintDanger: true },
}

const LAUNCH_MODE: Record<OllamaServiceStatus['launchMode'], string> = {
  tray: '托盘程序',
  service: 'Windows 服务',
  manual: '手动启动',
  unknown: '未知',
}

const ENV_KEYS = ['OLLAMA_HOST', 'OLLAMA_MODELS', 'OLLAMA_NUM_PARALLEL', 'OLLAMA_KEEP_ALIVE'] as const

function homePath(p: string | null): string {
  if (!p) return DASH
  const normalized = p.replace(/\//g, '\\')
  return normalized.replace(/^([A-Za-z]:\\Users\\[^\\]+)(.*)$/i, '~$2')
}

function middleEllipsis(text: string, max = 30): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  const tail = Math.floor((max - 1) / 2)
  return `${text.slice(0, head)}…${text.slice(-tail)}`
}

function formatUptime(startedAt: number | null, now: number): string {
  if (startedAt === null || !Number.isFinite(startedAt)) return DASH
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000))
  const hh = String(Math.floor(sec / 3600)).padStart(2, '0')
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0')
  const ss = String(sec % 60).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function HoverTip({
  text,
  mono = false,
  children,
}: {
  text: string
  mono?: boolean
  children: (handlers: { onMouseEnter: (e: MouseEvent<HTMLSpanElement>) => void; onMouseLeave: () => void }) => ReactNode
}) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null)
  const timer = useRef<number | null>(null)
  const hide = () => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
    setTip(null)
  }
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])
  const show = (e: MouseEvent<HTMLSpanElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setTip({ x: Math.min(Math.max(8, r.left), window.innerWidth - 540), y: Math.min(r.bottom + 6, window.innerHeight - 60) })
    }, 300)
  }
  return (
    <>
      {children({ onMouseEnter: show, onMouseLeave: hide })}
      {tip && (
        <span
          className={`md-popover md-ws-path-tip ${mono ? 'md-mono' : ''}`}
          style={{ left: tip.x, top: tip.y, color: 'var(--md-text)' }}
        >
          {text}
        </span>
      )}
    </>
  )
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {}
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

function PathValue({ full, display, onCopy }: { full: string; display: string; onCopy: (text: string) => void }) {
  return (
    <HoverTip text={full} mono>
      {(handlers) => (
        <span
          className="md-ws-kv-value"
          title={full}
          role="button"
          tabIndex={0}
          style={{ cursor: 'pointer' }}
          onClick={() => { if (full && full !== DASH) onCopy(full) }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && full && full !== DASH) {
              e.preventDefault()
              onCopy(full)
            }
          }}
          {...handlers}
        >
          {display}
        </span>
      )}
    </HoverTip>
  )
}

interface KvRowProps {
  label: string
  value: string
  muted?: boolean
  faint?: boolean
  tip?: string
  onCopy?: (text: string) => void
}

function KvRow({ label, value, muted = false, faint = false, tip, onCopy }: KvRowProps) {
  const className = 'md-ws-kv-value'
  const attrs = { 'data-muted': muted ? 'true' : 'false', 'data-faint': faint ? 'true' : 'false', title: tip || value }
  const inner = (handlers?: { onMouseEnter: (e: MouseEvent<HTMLSpanElement>) => void; onMouseLeave: () => void }) => (
    <span
      className={className}
      {...attrs}
      {...(handlers || {})}
      role={onCopy && value !== DASH ? 'button' : undefined}
      tabIndex={onCopy && value !== DASH ? 0 : undefined}
      style={onCopy && value !== DASH ? { cursor: 'pointer' } : undefined}
      onClick={onCopy && value !== DASH ? () => onCopy(value) : undefined}
      onKeyDown={onCopy && value !== DASH ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCopy(value) }
      } : undefined}
    >
      {middleEllipsis(value, 34)}
    </span>
  )
  return (
    <div className="md-ws-kv">
      <span className="md-ws-kv-label">{label}</span>
      {tip ? <HoverTip text={tip}>{(handlers) => inner(handlers)}</HoverTip> : inner()}
    </div>
  )
}

function DirSizeValue({
  dirSize,
  loading,
  hideValues,
  onRecalc,
}: {
  dirSize: ModelDirSizeResult | null
  loading: boolean
  hideValues: boolean
  onRecalc: () => void
}) {
  if (hideValues) return <span className="md-ws-kv-value" data-muted="true">{DASH}</span>
  const failed = dirSize && !dirSize.ok ? dirSize : null
  const notFound = Boolean(failed?.notFound)
  const tip = failed?.error && !notFound ? failed.error : undefined
  const text = loading
    ? '计算中…'
    : notFound
      ? '目录不存在'
      : failed
        ? '计算失败'
        : dirSize?.sizeGB !== null && dirSize?.sizeGB !== undefined
          ? `${dirSize.sizeGB.toFixed(1)} GB`
          : DASH
  return (
    <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
      <div className="flex min-w-0 items-center justify-end gap-1">
        <span
          key={dirSize?.measuredAt ?? (loading ? 'loading' : 'idle')}
          className="md-ws-kv-value md-fade"
          style={{ flex: 'none', ...(notFound ? { color: '#DC2626' } : {}) }}
          data-muted={loading || (!failed && dirSize === null) ? 'true' : 'false'}
          title={tip}
        >
          {text}
        </span>
        {!loading && dirSize?.ok && dirSize.partialPermission && (
          <span className="shrink-0 text-[11px]" style={{ color: 'var(--md-neutral)' }}>（部分目录无权限）</span>
        )}
      </div>
      <button
        type="button"
        className="md-ws-text-btn shrink-0"
        style={{ fontSize: 12 }}
        disabled={loading}
        title={tip}
        onClick={onRecalc}
      >
        {failed && !notFound ? '重试' : '重新计算'}
      </button>
    </div>
  )
}

function MetricCell({ label, value }: { label: string; value: string }) {
  const display = middleEllipsis(value, 24)
  return (
    <div className="min-w-0">
      <div className="md-ws-metric-label">{label}</div>
      <HoverTip text={value}>
        {(handlers) => (
          <div className="md-ws-metric-value" data-ellipsis={display !== value ? 'true' : 'false'} title={value} {...handlers}>
            {display}
          </div>
        )}
      </HoverTip>
    </div>
  )
}

/** 左工作区（纯受控视图）：五态服务状态、运行时指标、安装环境与操作 */
export function ServiceWorkspace({
  status,
  autoStart,
  now,
  serviceError,
  loadedModelCount,
  dirSize,
  dirSizeLoading,
  logDir,
  showServicesMsc,
  onCalculateModelDirSize,
  onRecheck,
  onToggleService,
  onSetAutoStart,
  onRestart,
  onOpenLog,
  onOpenServicesMsc,
  onOpenInstallDir,
  onRefreshAutoStart,
  topAlert,
}: ServiceWorkspaceProps) {
  const state: OllamaServiceState = status?.state ?? 'stopped'
  const meta = STATE_META[state]
  const isRunning = state === 'running'
  const isStarting = state === 'starting'
  const isStopped = state === 'stopped'
  const isStartingFailed = state === 'starting_failed'

  const [installOpen, setInstallOpen] = useState(false)
  const [envOpen, setEnvOpen] = useState(false)
  const [confirmStop, setConfirmStop] = useState(false)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [autoStartBusy, setAutoStartBusy] = useState(false)
  const [autoStartError, setAutoStartError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | null>(null)
  const dirSizeRequested = useRef(false)
  const pushToast = useDeckStore((s) => s.pushToast)
  const handleCopyPath = (text: string) => {
    void copyText(text).then((ok) => pushToast({ text: ok ? '已复制' : '复制失败', tone: ok ? 'success' : 'error' }))
  }

  useEffect(() => () => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
  }, [])

  // 触发时机一：「安装与环境」折叠区首次展开时按需统计，不随服务轮询执行
  useEffect(() => {
    if (installOpen && !dirSizeRequested.current) {
      dirSizeRequested.current = true
      onCalculateModelDirSize(false)
    }
  }, [installOpen, onCalculateModelDirSize])

  const showNotice = (text: string) => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    setNotice(text)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 3000)
  }

  const versionText = status?.version ? `v${status.version}` : DASH
  const uptimeText = isRunning ? `已运行 ${formatUptime(status?.startedAt ?? null, now)}` : (isStarting ? '启动中' : '未运行')
  const detailOpacity = isStarting ? 0.5 : 1
  const hideValues = isStopped || !status

  const autoStartBlocked = Boolean(autoStart && !autoStart.canModify)
  const noInstallPath = !status?.executablePath && !status?.installDir
  const autoStartDisabled = !autoStart || autoStartBlocked || noInstallPath || autoStartBusy

  const handleServiceSwitch = () => {
    if (isStarting) return
    if (isRunning) setConfirmStop((v) => !v)
    else onToggleService()
  }

  const handleAutoStart = async (enable: boolean) => {
    setAutoStartBusy(true)
    setAutoStartError(null)
    try {
      await onRefreshAutoStart()
      const res = await onSetAutoStart(enable)
      if (res.success) showNotice('下次开机后生效')
      else setAutoStartError(res.error || '修改开机自启失败')
    } finally {
      setAutoStartBusy(false)
    }
  }

  return (
    <WorkspaceShell
      title="Ollama 服务"
      action={
        <button type="button" className="md-ws-text-btn" onClick={onRecheck} title="重新检测" aria-label="重新检测">
          <span className="md-ws-recheck-text">重新检测</span>
          <RefreshCw size={14} className="md-ws-recheck-icon" aria-hidden="true" />
        </button>
      }
    >
      {topAlert}
      <div className="md-ws-stack" data-expanded={installOpen ? 'true' : 'false'}>
        {/* 区块一：状态概览 */}
        <div>
          <div className="flex items-center gap-2">
            <span
              className={meta.breathe ? 'inline-block h-2 w-2 rounded-full md-breathe' : 'inline-block h-2 w-2 rounded-full'}
              style={{ background: meta.hollow ? 'transparent' : meta.dot, border: meta.hollow ? `1.5px solid ${meta.dot}` : 'none' }}
              aria-hidden="true"
            />
            <span className="text-[14px] font-semibold" style={{ color: meta.hintDanger ? '#DC2626' : 'var(--md-text)' }}>
              {meta.label}
            </span>
          </div>
          <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>
            {versionText} · {uptimeText}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-2 text-[12px]" style={{ color: 'var(--md-text)' }}>
              服务
              <Switch
                size="ws"
                checked={isRunning}
                disabled={isStarting}
                ariaLabel="Ollama 服务开关"
                onChange={handleServiceSwitch}
              />
            </span>
            <span className="inline-flex items-center gap-2 text-[12px]" style={{ color: 'var(--md-text)' }}>
              开机自启
              <Switch
                size="ws"
                checked={Boolean(autoStart?.enabled)}
                disabled={autoStartDisabled}
                ariaLabel="Ollama 开机自启开关"
                onChange={() => void handleAutoStart(!autoStart?.enabled)}
              />
              {autoStartBlocked && (
                <span title="该启动项对所有用户生效，需管理员权限修改" className="inline-flex">
                  <Lock size={14} color="#9CA3AF" aria-label="需管理员权限修改" />
                </span>
              )}
            </span>
          </div>

          <div className="mt-2 text-[12px]" style={{ color: meta.hintDanger ? '#DC2626' : 'var(--md-muted)' }}>
            {meta.hint || serviceError || ''}
          </div>
          {isStartingFailed && (
            <button type="button" className="md-ws-text-btn mt-1" onClick={onOpenLog}>打开日志</button>
          )}
          {notice && <div className="mt-1 text-[12px]" style={{ color: 'var(--md-muted)' }}>{notice}</div>}
          {autoStartError && <div className="mt-1 text-[12px]" style={{ color: '#DC2626' }}>{autoStartError}</div>}

          {confirmStop && isRunning && (
            <div className="md-popover md-fade mt-2 w-[280px] p-3">
              <div className="text-[12px] font-medium" style={{ color: 'var(--md-text)' }}>停止 Ollama 服务</div>
              <div className="mt-1 text-[12px] leading-[18px]" style={{ color: 'var(--md-muted)' }}>
                停止后所有已加载模型将被卸载，正在进行的请求会中断。
              </div>
              <div className="mt-2 flex items-center gap-3">
                <button type="button" className="md-ws-text-btn" onClick={() => {
                  setConfirmStop(false)
                  onToggleService()
                }}>停止服务</button>
                <button type="button" className="md-ws-text-btn" style={{ color: 'var(--md-muted)' }} onClick={() => setConfirmStop(false)}>取消</button>
              </div>
            </div>
          )}
        </div>

        {/* 区块二：运行指标（2×2 纵向紧凑网格） */}
        <div style={{ opacity: detailOpacity, transition: 'opacity 200ms ease-out' }}>
          <h3 className="md-ws-section-title">运行指标</h3>
          <div className="md-ws-metrics-grid">
            <MetricCell label="PID" value={hideValues ? DASH : (status.pid !== null ? String(status.pid) : DASH)} />
            <MetricCell label="内存占用" value={hideValues || status.memoryMB === null ? DASH : `${Math.round(status.memoryMB)} MB`} />
            <MetricCell label="监听地址" value={hideValues ? DASH : (status.listenAddress || DASH)} />
            <MetricCell label="已加载模型" value={hideValues ? DASH : `${loadedModelCount} 个`} />
          </div>
        </div>

        {/* 区块三：安装与环境（默认折叠，展开 200ms 过渡，不持久化） */}
        <div style={{ opacity: detailOpacity, transition: 'opacity 200ms ease-out' }}>
          <button
            type="button"
            className="md-ws-collapse-head"
            onClick={() => setInstallOpen((v) => !v)}
            aria-expanded={installOpen}
            aria-label={installOpen ? '收起安装与环境' : '展开安装与环境'}
          >
            <span className="md-ws-section-title md-ws-collapse-title">安装与环境</span>
            <ChevronDown
              size={14}
              strokeWidth={1.5}
              className="md-ws-collapse-caret"
              data-open={installOpen ? 'true' : 'false'}
              aria-hidden="true"
            />
          </button>
          <div className={`md-env-panel ${installOpen ? 'md-open' : ''}`} aria-hidden={!installOpen}>
            <div className="md-env-inner">
              <div className="md-ws-kv">
                <span className="md-ws-kv-label">可执行路径</span>
                {hideValues ? (
                  <span className="md-ws-kv-value" data-muted="true">{DASH}</span>
                ) : (
                  <PathValue
                    full={status.executablePath || DASH}
                    display={middleEllipsis(homePath(status.executablePath))}
                    onCopy={handleCopyPath}
                  />
                )}
              </div>
              <KvRow label="安装目录" value={hideValues ? DASH : homePath(status.installDir)} muted={hideValues || !status.installDir} onCopy={handleCopyPath} />
              <KvRow
                label="启动方式"
                value={hideValues ? DASH : LAUNCH_MODE[status.launchMode]}
                muted={hideValues}
                faint={!hideValues && status.launchMode === 'unknown'}
                tip={!hideValues && status.launchMode === 'manual'
                  ? '未检测到开机自启配置，服务由用户或脚本手动拉起'
                  : undefined}
              />
              <KvRow label="模型存储目录" value={hideValues ? DASH : homePath(status.modelDir)} muted={hideValues || !status.modelDir} onCopy={handleCopyPath} />
              <KvRow label="日志目录" value={hideValues ? DASH : homePath(logDir)} muted={hideValues || !logDir} onCopy={handleCopyPath} />
              <div className="md-ws-kv">
                <span className="md-ws-kv-label">目录已用空间</span>
                <DirSizeValue
                  dirSize={dirSize}
                  loading={dirSizeLoading}
                  hideValues={hideValues}
                  onRecalc={() => onCalculateModelDirSize(true)}
                />
              </div>

              <div>
                <div className="md-ws-kv">
                  <button
                    type="button"
                    className="md-ws-caret"
                    data-open={envOpen ? 'true' : 'false'}
                    aria-label={envOpen ? '收起环境变量' : '展开环境变量'}
                    onClick={() => setEnvOpen((v) => !v)}
                  >
                    ▶
                  </button>
                  <button type="button" className="text-[13px] border-0 bg-transparent p-0 cursor-pointer" style={{ color: 'var(--md-muted)' }} onClick={() => setEnvOpen((v) => !v)}>
                    环境变量
                  </button>
                </div>
                {envOpen && (
                  <div className="pl-3">
                    {ENV_KEYS.map((key) => (
                      <KvRow
                        key={key}
                        label={key.replace('OLLAMA_', '')}
                        value={hideValues || !status.envVars[key] ? '未设置（默认值）' : String(status.envVars[key])}
                        muted={hideValues || !status.envVars[key]}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 区块四：操作（2×2 等宽网格，图标 12px + 文字 11px，居中不换行） */}
        <div>
          <h3 className="md-ws-section-title">操作</h3>
          <div className="md-ws-actions" data-count={showServicesMsc ? '4' : '3'}>
            <button type="button" className="md-ws-action-btn" onClick={() => setConfirmRestart(true)}>
              <RotateCw size={12} strokeWidth={1.5} aria-hidden="true" />
              <span className="md-ws-action-label">重启</span>
            </button>
            <button type="button" className="md-ws-action-btn" onClick={onOpenLog}>
              <FileText size={12} strokeWidth={1.5} aria-hidden="true" />
              <span className="md-ws-action-label">日志</span>
            </button>
            {showServicesMsc && (
              <button type="button" className="md-ws-action-btn" onClick={onOpenServicesMsc}>
                <Server size={12} strokeWidth={1.5} aria-hidden="true" />
                <span className="md-ws-action-label">服务管理器</span>
              </button>
            )}
            <button type="button" className="md-ws-action-btn" onClick={onOpenInstallDir}>
              <FolderOpen size={12} strokeWidth={1.5} aria-hidden="true" />
              <span className="md-ws-action-label md-ws-action-label-long">安装目录</span>
            </button>
          </div>
          {confirmRestart && (
            <div className="md-popover md-fade mt-2 w-[280px] p-3">
              <div className="text-[12px] font-medium" style={{ color: 'var(--md-text)' }}>重启 Ollama 服务</div>
              <div className="mt-1 text-[12px] leading-[18px]" style={{ color: 'var(--md-muted)' }}>
                重启后所有已加载模型将被卸载，正在进行的请求会中断。
              </div>
              <div className="mt-2 flex items-center gap-3">
                <button type="button" className="md-ws-text-btn" onClick={() => {
                  setConfirmRestart(false)
                  onRestart()
                }}>确认重启</button>
                <button type="button" className="md-ws-text-btn" style={{ color: 'var(--md-muted)' }} onClick={() => setConfirmRestart(false)}>取消</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </WorkspaceShell>
  )
}
