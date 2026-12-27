import { Settings } from 'lucide-react'
import { DASH, latency, speed } from '../../api/format'
import type { MergedModel, ModelPerformance } from '../../types'
import { Card } from '../common/Card'
import { ProgressBar } from '../common/ProgressBar'
import { Switch } from '../common/Switch'
import type { ModelMeasureView } from '../../renderer/src/hooks/useModelMeasure'
import { SpecGrid } from '../SpecGrid'
import { StatusBadge } from '../StatusBadge'
import { formatUnloadCountdown, vramBarColor, vramPercent } from './format'

export type ModelAction =
  | { type: 'toggle'; model: MergedModel }
  | { type: 'measureRequest'; model: MergedModel }
  | { type: 'measureConfirm'; model: MergedModel }
  | { type: 'measureCancel'; modelId: string }
  | { type: 'measureRetry'; model: MergedModel }
  | { type: 'openConfig'; model: MergedModel }

export interface ModelCardProps {
  model: MergedModel
  stale: boolean
  /** 唯一向上通道：所有交互以动作对象抛出，组件内不调用接口、不维护业务 state */
  onAction: (action: ModelAction) => void
  /** 实测状态与缓存（由 useModelMeasure 计算后透传） */
  measure?: ModelMeasureView
  /** 当前时间，用于「X 分钟前实测」相对文案 */
  now?: number
  /** 默认 false 以保持既有视觉零回归；开启后渲染显存进度条与卸载倒计时 */
  showUsageBar?: boolean
  /** default=旧版卡片样式；plain=右工作区单列卡片样式 */
  variant?: 'default' | 'plain'
}

const EMPTY_MEASURE: ModelMeasureView = {
  active: false,
  busy: false,
  cache: null,
  expired: false,
  confirmOpen: false,
  error: null,
}

/** 完全受控的模型业务卡片：组合 Card / Switch / ProgressBar 等基础组件 */
export function ModelCard({
  model,
  stale,
  onAction,
  measure = EMPTY_MEASURE,
  now = Date.now(),
  showUsageBar = false,
  variant = 'default',
}: ModelCardProps) {
  const isLoading = model.status === 'loading' || model.status === 'unloading'
  const isOn = model.status === 'running' || model.status === 'loading'

  const usagePercent = vramPercent(model)
  const usageColor = vramBarColor(usagePercent)
  const unloadText = formatUnloadCountdown(model.expiresAt)

  const perform = measure.cache?.performance || model.performance
  const showDash = Boolean(measure.error)
  const ttftEstimated = Boolean(measure.cache?.ttftEstimated)
  const hint = measure.cache
    ? (measure.expired
      ? '实测数据已过期，点击重新实测'
      : `${Math.max(0, Math.floor((now - measure.cache.measuredAt) / 60000))} 分钟前实测`)
    : null

  return (
    <Card
      variant={variant}
      style={{ opacity: stale ? 0.85 : 1 }}
      dataAttrs={{
        'data-vram-percent': usagePercent === null ? undefined : Math.round(usagePercent),
        'data-vram-color': usageColor,
        'data-unload-countdown': unloadText ?? undefined,
      }}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>{model.name}</h2>
            <StatusBadge status={model.status} />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {model.tags.map((tag) => (
              <span
                key={tag}
                className="md-small md-mono px-2 py-0.5 text-[11px]"
                style={{ color: 'var(--md-muted)', background: 'var(--md-bg)' }}
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="md-icon-btn"
            aria-label={`配置 ${model.name}`}
            title="查看模型配置"
            onClick={() => onAction({ type: 'openConfig', model })}
          >
            <Settings size={16} />
          </button>
          <Switch
            checked={isOn}
            disabled={isLoading}
            ariaLabel={`${isOn ? '卸载' : '加载'} ${model.name}`}
            onChange={() => onAction({ type: 'toggle', model })}
          />
        </div>
      </div>

      <div className="my-4 h-px" style={{ background: 'var(--md-border)' }} />

      <SpecGrid spec={model.spec} stale={stale} />

      <div className="my-6 h-px" style={{ background: 'var(--md-border)' }} />

      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="md-ws-section-title" style={{ margin: 0 }}>实测指标</h3>
          {hint && !measure.active && (
            <span className="text-[12px]" style={{ color: 'var(--md-neutral)' }}>{hint}</span>
          )}
        </div>
        <div className="relative shrink-0">
          <span title={measure.busy && !measure.active ? '已有实测任务进行中' : undefined}>
            <button
              type="button"
              className="md-ws-text-btn"
              style={{ fontSize: 13 }}
              disabled={measure.busy}
              onClick={() => onAction({ type: 'measureRequest', model })}
            >
              {measure.active ? '测试中…' : '实测'}
            </button>
          </span>
          {measure.confirmOpen && (
            <div className="md-popover md-fade absolute right-0 top-[calc(100%+8px)] z-50 w-[300px] max-w-[calc(100vw-24px)] p-3 text-left">
              <div className="text-[13px] font-medium" style={{ color: 'var(--md-text)' }}>触发模型加载</div>
              <div className="mt-1 text-[12px] leading-[18px]" style={{ color: 'var(--md-muted)' }}>
                该模型当前未加载，实测将触发加载，可能耗时较长并占用内存，是否继续？
              </div>
              <div className="mt-2 flex items-center gap-3">
                <button
                  type="button"
                  className="md-ws-text-btn"
                  onClick={() => onAction({ type: 'measureConfirm', model })}
                >
                  开始实测
                </button>
                <button
                  type="button"
                  className="md-ws-text-btn"
                  style={{ color: 'var(--md-muted)' }}
                  onClick={() => onAction({ type: 'measureCancel', modelId: model.id })}
                >
                  取消
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div
        className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3"
        style={{ opacity: stale ? 0.55 : 1, transition: 'opacity 200ms ease-out' }}
      >
        {measure.active ? (
          <>
            <MetricSkeleton />
            <MetricSkeleton />
            <MetricSkeleton />
          </>
        ) : (
          <>
            <Metric label="生成速度" value={showDash ? DASH : speed(perform.generationSpeed)} />
            <Metric
              label="首字延迟 (TTFT)"
              value={showDash ? DASH : ttftText(perform, ttftEstimated)}
              note={!showDash && ttftEstimated && perform.ttftMs !== null ? '估算值' : undefined}
            />
            <Metric label="Prompt 处理速度" value={showDash ? DASH : speed(perform.promptSpeed)} />
          </>
        )}
      </div>

      {measure.error && (
        <div className="mt-2 flex items-center gap-2 text-[12px]" style={{ color: 'var(--md-danger)' }}>
          <span>{measure.error}</span>
          <button
            type="button"
            className="md-ws-text-btn"
            style={{ color: 'var(--md-danger)', fontSize: 12 }}
            onClick={() => onAction({ type: 'measureRetry', model })}
          >
            重试
          </button>
        </div>
      )}

      {showUsageBar && (usagePercent !== null || unloadText !== null) && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {usagePercent !== null && (
            <div className="min-w-[120px] flex-1">
              <ProgressBar value={usagePercent} color={usageColor} ariaLabel="显存占用比例" />
            </div>
          )}
          {unloadText && (
            <span className="text-[12px]" style={{ color: 'var(--md-muted)' }}>{unloadText}</span>
          )}
        </div>
      )}

      {model.error && (
        <p className="mt-3 text-[12px]" style={{ color: 'var(--md-danger)' }}>{model.error}</p>
      )}
    </Card>
  )
}

function ttftText(perf: ModelPerformance, estimated: boolean): string {
  if (perf.ttftMs === null || !Number.isFinite(perf.ttftMs)) return DASH
  return estimated ? `≈ ${Math.round(perf.ttftMs)} ms` : latency(perf.ttftMs)
}

interface MetricProps {
  label: string
  value: string
  note?: string
}

function Metric({ label, value, note }: MetricProps) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] font-medium" style={{ color: 'var(--md-muted)' }}>{label}</div>
      <div className="flex items-center gap-1.5">
        <span
          key={value}
          className="md-mono md-fade truncate text-[13px]"
          style={{ color: value === DASH ? 'var(--md-muted)' : 'var(--md-text)' }}
        >
          {value}
        </span>
        {note && <span className="shrink-0 text-[11px]" style={{ color: 'var(--md-neutral)' }}>{note}</span>}
      </div>
    </div>
  )
}

function MetricSkeleton() {
  return (
    <div className="min-w-0">
      <div className="text-[13px] font-medium" style={{ color: 'var(--md-muted)' }}>&nbsp;</div>
      <div className="md-skeleton" aria-hidden="true" />
    </div>
  )
}
