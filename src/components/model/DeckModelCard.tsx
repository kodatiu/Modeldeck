import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { Box, Pencil, Trash2 } from 'lucide-react'
import type { MergedModel, ModelPeriodMetrics, ModelUsageStats, RunningModel } from '../../types'
import { DASH } from '../../api/format'
import { type ModelLoadState } from '../../renderer/src/hooks/useModelManagement'
import { useDeckStore } from '../../store/useDeckStore'
import { Switch } from '../common/Switch'

export type DeckModelAction =
  | { type: 'detail'; model: MergedModel }
  | { type: 'toggle'; model: MergedModel }
  | { type: 'resident'; model: MergedModel; resident: boolean }
  | { type: 'edit'; model: MergedModel }
  | { type: 'delete'; model: MergedModel }

export interface DeckModelCardProps {
  model: MergedModel
  running?: RunningModel
  capabilities?: string[]
  loadState?: ModelLoadState
  /** 单模型占满列表区，四列指标垂直居中 */
  fullRow?: boolean
  /** 2 个及以上模型时压缩内部布局与能力标签数量 */
  compact?: boolean
  /** ≥3 个模型：卡片固定 180px，仅显示第一行指标，悬停 tooltip 显示第二行 */
  many?: boolean
  /** 来自用量明细的真实统计（调用次数与上下文已用量） */
  stats?: ModelUsageStats | null
  /** 近 7 天按模型聚合（与用量统计栏共用同一次查询） */
  metrics7d?: ModelPeriodMetrics | null
  /** 主进程首次确认模型进入运行态的时刻（ms） */
  loadedAt?: number | null
  /** 每秒更新，用于运行时长实时累加 */
  now?: number
  /** 常驻开关状态（resident = 1，keep_alive = -1） */
  resident?: boolean
  /** 服务停止时禁用删除图标 */
  serviceRunning?: boolean
  /** 删除成功后 200ms 淡出 + 高度收缩 */
  removing?: boolean
  onAction: (action: DeckModelAction) => void
}

type CapabilityKind = 'vision' | 'tools' | 'thinking' | 'completion'

const CAPABILITY_META: Record<CapabilityKind, { label: string; className: string }> = {
  vision: { label: '视觉输入', className: 'md-cap-vision' },
  tools: { label: '工具调用', className: 'md-cap-tools' },
  thinking: { label: '思考模式', className: 'md-cap-thinking' },
  completion: { label: '文本生成', className: 'md-cap-completion' },
}

function inferCapabilities(model: MergedModel, raw: string[] | undefined): CapabilityKind[] {
  const pool = raw && raw.length > 0
    ? raw.join(' ').toLowerCase()
    : `${model.name} ${model.tags.join(' ')} ${model.spec.architecture || ''}`.toLowerCase()
  const out: CapabilityKind[] = []
  if (/vision|llava|vl\b|image/.test(pool)) out.push('vision')
  if (/tools?\b|function.?call/.test(pool)) out.push('tools')
  if (/thinking|think\b|deepseek-r1/.test(pool)) out.push('thinking')
  if (/completion|text|generate/.test(pool)) out.push('completion')
  // 部分模型仅从模板可判断图片输入能力（如 template 含 image_count）
  if (out.length === 0 && /image_count|vision/.test(model.spec.architecture || '')) out.push('vision')
  return out
}

function sizeText(value: number | null | undefined, digits = 1): string {
  return value === null || value === undefined || !Number.isFinite(value) ? DASH : `${value.toFixed(digits)} GB`
}

function contextText(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return DASH
  if (value >= 1024 * 1024) return `${Math.round(value / (1024 * 1024))}M`
  if (value >= 1024) {
    const k = value / 1024
    return Number.isInteger(k) ? `${k}K` : `${k.toFixed(1)}K`
  }
  return String(value)
}

function compactCount(value: number): string {
  if (value >= 1024 * 1024) return `${Math.round(value / (1024 * 1024))}M`
  if (value >= 1024) {
    const k = value / 1024
    return Number.isInteger(k) ? `${k}K` : `${k.toFixed(1)}K`
  }
  return String(Math.max(0, Math.round(value)))
}

function splitText(gpuPercent: number | null): { text: string; color: string } {
  if (gpuPercent === null) return { text: DASH, color: '#9CA3AF' }
  const gpu = Math.round(gpuPercent)
  if (gpu >= 100) return { text: '100% GPU', color: '#22C55E' }
  if (gpu <= 0) return { text: '100% CPU', color: '#F59E0B' }
  return { text: `${gpu}% CPU/GPU`, color: '#F59E0B' }
}

function formatLoadedDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(sec / 86400)
  const hh = String(Math.floor((sec % 86400) / 3600)).padStart(2, '0')
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0')
  const ss = String(sec % 60).padStart(2, '0')
  return days > 0 ? `${days} 天 ${hh} 小时` : `${hh}:${mm}:${ss}`
}

function stop(e: { stopPropagation: () => void }) {
  e.stopPropagation()
}

/** 300ms 悬停提示，用于能力标签「+N」与 ≥3 模型卡片第二行指标 */
function HoverTip({ text, children }: { text?: string | null; children: (handlers: {
  onMouseEnter: (e: MouseEvent<HTMLElement>) => void
  onMouseLeave: () => void
}) => ReactNode }) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null)
  const timer = useRef<number | null>(null)
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])
  const show = (e: MouseEvent<HTMLElement>) => {
    if (!text) return
    const r = e.currentTarget.getBoundingClientRect()
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setTip({ x: Math.max(8, Math.min(r.left, window.innerWidth - 360)), y: Math.min(r.bottom + 6, window.innerHeight - 60) })
    }, 300)
  }
  const hide = () => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
    setTip(null)
  }
  return (
    <>
      {children({ onMouseEnter: show, onMouseLeave: hide })}
      {tip && (
        <span
          className="md-popover md-fade fixed z-[60] max-w-[340px] px-3 py-2 text-[11px] leading-[16px]"
          style={{ left: tip.x, top: tip.y, color: 'var(--md-text)', pointerEvents: 'none' }}
        >
          {text}
        </span>
      )}
    </>
  )
}

/** 删除图标：300ms 悬停提示（5 条真实磁盘说明）+ 200ms 淡出，视口不足自动下翻 */
function DeleteIconButton({
  sizeGB,
  disabled,
  onClick,
}: {
  sizeGB: number | null
  disabled: boolean
  onClick: () => void
}) {
  const [tip, setTip] = useState<{ x: number; y: number; place: 'top' | 'bottom'; visible: boolean } | null>(null)
  const showTimer = useRef<number | null>(null)
  const hideTimer = useRef<number | null>(null)
  useEffect(() => () => {
    if (showTimer.current) window.clearTimeout(showTimer.current)
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
  }, [])
  const show = (e: MouseEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
    if (showTimer.current) window.clearTimeout(showTimer.current)
    const r = e.currentTarget.getBoundingClientRect()
    showTimer.current = window.setTimeout(() => {
      const place: 'top' | 'bottom' = r.top < 170 ? 'bottom' : 'top'
      const y = place === 'top' ? r.top - 8 : r.bottom + 8
      const x = Math.max(8, Math.min(r.left + r.width / 2 - 120, window.innerWidth - 248))
      setTip({ x, y, place, visible: true })
    }, 300)
  }
  const hide = () => {
    if (showTimer.current) window.clearTimeout(showTimer.current)
    showTimer.current = null
    setTip((prev) => {
      if (!prev) return null
      if (hideTimer.current) window.clearTimeout(hideTimer.current)
      hideTimer.current = window.setTimeout(() => setTip(null), 200)
      return { ...prev, visible: false }
    })
  }
  const sizeTextValue = sizeGB === null || sizeGB === undefined || !Number.isFinite(sizeGB) ? DASH : `${sizeGB.toFixed(1)} GB`
  return (
    <>
      <button
        type="button"
        className="md-deck-delete-btn"
        aria-label="删除模型"
        disabled={disabled}
        onClick={onClick}
        onMouseEnter={show}
        onMouseLeave={hide}
      >
        <Trash2 size={16} strokeWidth={1.7} />
      </button>
      {tip && (
        <span
          className="md-delete-tip"
          data-place={tip.place}
          data-visible={tip.visible ? 'true' : 'false'}
          style={{ left: tip.x, top: tip.y }}
        >
          <span className="md-delete-tip-title">删除模型</span>
          <span className="md-delete-tip-divider" />
          <span>从磁盘永久删除模型文件</span>
          <span>释放 {sizeTextValue} 磁盘空间</span>
          <span>删除后无法调用该模型</span>
          <span>需重新下载才能使用</span>
          <span>此操作不可撤销</span>
        </span>
      )}
    </>
  )
}

/** 右工作区受控模型卡片：四行结构、四列真实指标、能力标签 +N */
export function DeckModelCard({
  model,
  running,
  capabilities,
  loadState,
  fullRow = false,
  compact = false,
  many = false,
  stats,
  metrics7d,
  loadedAt,
  now,
  resident = false,
  serviceRunning = true,
  removing = false,
  onAction,
}: DeckModelCardProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const focusModel = useDeckStore((s) => s.focusModel)
  const [highlight, setHighlight] = useState(false)
  useEffect(() => {
    if (!focusModel || focusModel.name !== model.name) return
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlight(true)
    const timer = window.setTimeout(() => setHighlight(false), 1500)
    return () => window.clearTimeout(timer)
  }, [focusModel, model.name])

  const isOn = model.status === 'running' || model.status === 'loaded' || model.status === 'loading'
  const isLoading = Boolean(loadState?.active) || model.status === 'loading'
  const caps = inferCapabilities(model, capabilities)
  const maxCaps = compact ? 2 : 3
  const shownCaps = caps.slice(0, maxCaps)
  const extraCaps = Math.max(0, caps.length - maxCaps)

  const metaParts = [model.spec.parameterSize, model.spec.quantization, sizeText(model.spec.sizeGB)]
    .filter((x): x is string => Boolean(x && x !== DASH))
  const totalContext = model.spec.contextLength
  const usedContext = isOn && totalContext && totalContext > 0
    ? Math.max(0, stats?.lastContextUsedTokens ?? 0)
    : null
  const contextRatio = usedContext !== null && totalContext ? usedContext / totalContext : null
  const contextWarn = contextRatio !== null && contextRatio > 0.8
  const context = isOn
    ? (totalContext && totalContext > 0 && usedContext !== null
      ? `${compactCount(usedContext)} / ${contextText(totalContext)}`
      : contextText(totalContext))
    : DASH
  const vram = isOn
    ? sizeText(model.spec.vramGB ?? running?.sizeGB ?? null)
    : DASH
  const split = isOn ? splitText(model.spec.gpuPercent ?? running?.gpuPercent ?? null) : { text: DASH, color: '#9CA3AF' }
  const requestCount = stats && typeof stats.requests === 'number' && Number.isFinite(stats.requests)
    ? Math.max(0, Math.round(stats.requests))
    : null
  const avgSpeed = metrics7d?.avgSpeed ?? null
  const avgTtftSec = typeof metrics7d?.avgTtftMs === 'number' && Number.isFinite(metrics7d.avgTtftMs)
    ? metrics7d.avgTtftMs / 1000
    : null
  const cacheHit = metrics7d?.cacheHitRate ?? null
  const runtimeText = isOn && loadedAt && now ? formatLoadedDuration(now - loadedAt) : DASH
  const row2Tip = [
    `生成速度：${avgSpeed === null ? DASH : `${avgSpeed.toFixed(1)} t/s`}`,
    `首字延迟：${avgTtftSec === null ? DASH : `${avgTtftSec.toFixed(2)} s`}`,
    `缓存命中：${cacheHit === null ? DASH : `${Math.round(cacheHit)}%`}`,
    `运行时长：${runtimeText}`,
  ].join(' · ')

  // 按钮「卸载」仅在已加载且非加载中；加载中显示禁用态与旋转图标
  const downloaded = loadState?.downloadedGB ?? null
  const hasDownload = downloaded !== null
  const total = loadState?.totalGB ?? null
  const pct = hasDownload && total
    ? Math.max(0, Math.min(100, (downloaded! / total) * 100))
    : null

  return (
    <HoverTip text={many ? row2Tip : null}>
      {(handlers) => (
        <div
          ref={cardRef}
          data-model-name={model.name}
          className={`md-deck-card ${fullRow ? 'md-deck-card-full' : ''} ${many ? 'md-deck-card-many' : ''} ${removing ? 'md-deck-card-removing' : ''} ${highlight ? 'md-deck-card-focus' : ''}`}
          role="button"
          tabIndex={0}
          aria-label={`查看 ${model.name} 详情`}
          onClick={() => onAction({ type: 'detail', model })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onAction({ type: 'detail', model })
            }
          }}
          {...handlers}
        >
      {/* 第一行：模型标识 */}
      <div className="flex items-start gap-3">
        <div className="md-deck-icon" aria-hidden="true"><Box size={14} strokeWidth={1.7} /></div>
        <div className="min-w-0 flex-1">
          <div className="md-deck-name truncate text-[14px] font-semibold" style={{ color: 'var(--md-text)' }} title={model.name}>
            {model.name}
          </div>
          <div className="mt-1 flex items-center gap-[6px] truncate text-[11px]" style={{ color: '#9CA3AF' }}>
            {metaParts.length > 0 ? metaParts.join(' · ') : DASH}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2" onClick={stop} onKeyDown={stop}>
          <span
            className={`md-deck-status-dot ${isLoading ? 'md-deck-status-loading' : ''}`}
            style={{ background: isLoading ? '#F59E0B' : (model.status === 'running' || model.status === 'loaded' ? '#22C55E' : '#D1D5DB') }}
            title={isLoading ? '加载中' : (isOn ? '已加载' : '未加载')}
            aria-label={isLoading ? '加载中' : (isOn ? '已加载' : '未加载')}
          />
          <span title="常驻开关：开启后加载模型并保持常驻；关闭后立即卸载并释放资源">
            <Switch
              checked={resident || isOn}
              disabled={isLoading || !serviceRunning}
              size="sm"
              ariaLabel={`${resident || isOn ? '关闭常驻' : '开启常驻'} ${model.name}`}
              onChange={() => onAction({ type: 'resident', model, resident: !(resident || isOn) })}
            />
          </span>
        </div>
      </div>

      {/* 第二行：能力标签（无能力时不渲染、不留空白） */}
      {caps.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-[6px]">
          {shownCaps.map((c) => (
            <span key={c} className={`md-deck-cap ${CAPABILITY_META[c].className}`}>
              {CAPABILITY_META[c].label}
            </span>
          ))}
          {extraCaps > 0 && (
            <HoverTip text={`全部能力：${caps.map((c) => CAPABILITY_META[c].label).join('、')}`}>
              {(handlers) => (
                <span className="md-deck-cap md-cap-more" {...handlers}>+{extraCaps}</span>
              )}
            </HoverTip>
          )}
        </div>
      )}

      {/* 第三行：4×2 两行四列真实指标 */}
      <div className="md-deck-metrics">
        <Metric
          label="上下文"
          value={context}
          color={contextWarn ? '#F59E0B' : undefined}
          tip={contextWarn ? '接近上下文上限，多轮对话可能截断历史' : undefined}
        />
        <Metric label="显存" value={vram} />
        <Metric label="分流" value={split.text} color={split.color} />
        <Metric
          label="调用次数"
          value={requestCount === null ? DASH : `${requestCount} 次`}
          tip={requestCount !== null ? `用量统计中该模型累计 ${requestCount} 次真实请求` : undefined}
        />
        <Metric
          row2
          label="生成速度"
          value={avgSpeed === null ? DASH : `${avgSpeed.toFixed(1)} t/s`}
          tip="近 7 天平均生成速度"
        />
        <Metric
          row2
          label="首字延迟"
          value={avgTtftSec === null ? DASH : `${avgTtftSec.toFixed(2)} s`}
          color={avgTtftSec !== null && avgTtftSec > 1 ? '#F59E0B' : undefined}
          tip="近 7 天平均首字延迟"
        />
        <Metric
          row2
          label="缓存命中"
          value={cacheHit === null ? DASH : `${Math.round(cacheHit)}%`}
          color={cacheHit !== null && cacheHit < 20 ? '#F59E0B' : undefined}
          tip="近 7 天缓存命中率"
        />
        <Metric
          row2
          label="运行时长"
          value={runtimeText}
          tip={isOn ? '自首次观测到模型加载完成起实时累加' : '模型未加载'}
        />
      </div>

      {/* 操作区：左侧留空，右侧编辑 + 删除两个图标，等高卡片底部对齐 */}
      <div className="md-deck-actions" onClick={stop} onKeyDown={stop}>
        <span className="md-deck-actions-spacer" aria-hidden="true" />
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="md-deck-icon-btn"
            aria-label={`编辑 ${model.name} 的 Modelfile`}
            title="编辑 Modelfile"
            onClick={() => onAction({ type: 'edit', model })}
          >
            <Pencil size={14} />
          </button>
          <DeleteIconButton
            sizeGB={model.spec.sizeGB ?? null}
            disabled={!serviceRunning}
            onClick={() => onAction({ type: 'delete', model })}
          />
        </div>
      </div>

      {/* 加载进度态：仅展示真实下载进度；无下载字节时用 30% 滑块表示不确定进度 */}
      {(isLoading || loadState?.error) && (
        <div className="mt-2">
          <div className="md-deck-progress" style={{ background: loadState?.error ? '#EF4444' : undefined }}>
            {loadState?.error ? (
              <div className="md-deck-progress-fill" style={{ width: '100%', background: '#EF4444' }} />
            ) : hasDownload && pct !== null ? (
              <div className="md-deck-progress-fill" style={{ width: `${pct}%` }} />
            ) : (
              <div className="md-deck-progress-indeterminate" />
            )}
          </div>
          <div
            className="mt-1 truncate text-[10px]"
            style={{ color: loadState?.error ? '#EF4444' : '#9CA3AF' }}
            title={loadState?.error || undefined}
          >
            {loadState?.error
              ? `加载失败：${loadState.error.slice(0, 60)}`
              : hasDownload
                ? `已下载 ${sizeText(downloaded)} / ${sizeText(loadState?.totalGB)}`
                : '加载中，请稍候'}
          </div>
        </div>
      )}
        </div>
      )}
    </HoverTip>
  )
}

function Metric({ label, value, color, tip, row2 = false }: {
  label: string
  value: string
  color?: string
  tip?: string
  row2?: boolean
}) {
  return (
    <div className={`min-w-0 ${row2 ? 'md-deck-metric-row2' : ''}`}>
      <div className="text-[10px] leading-[14px]" style={{ color: '#9CA3AF' }}>{label}</div>
      <div
        className="md-deck-metric-val md-mono truncate text-[12px] font-semibold leading-[18px]"
        style={{ color: value === DASH ? '#9CA3AF' : (color || 'var(--md-text)') }}
        title={tip || (value === DASH ? undefined : value)}
      >
        {value}
      </div>
    </div>
  )
}
