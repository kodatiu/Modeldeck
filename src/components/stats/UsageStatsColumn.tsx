import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { BarChart3, Check, ChevronDown } from 'lucide-react'
import type { UsageDeltaMetrics, UsageSummary, UsageUnit } from '../../types'
import type { UseUsageStatsReturn } from '../../renderer/src/hooks/useUsageStats'
import { StatsColumn } from './StatsColumn'
import { fmtTtftSeconds, UsageChart, type UsageMetricView } from './UsageChart'
import { ModelUsageBars } from './ModelUsageBars'
import { DASH, displayUsageModel, PARSE_ERROR_MODEL, UNKNOWN_HISTORY_MODEL, UNKNOWN_HISTORY_NOTE, formatSpeed, formatTokens, formatTime } from './format'

const RANGE_OPTIONS: Record<UsageUnit, { value: number; label: string }[]> = {
  hour: [
    { value: 1, label: '近 1 时' },
    { value: 6, label: '近 6 时' },
    { value: 12, label: '近 12 时' },
    { value: 24, label: '近 24 时' },
  ],
  day: [
    { value: 3, label: '近 3 天' },
    { value: 7, label: '近 7 天' },
    { value: 14, label: '近 14 天' },
    { value: 30, label: '近 30 天' },
  ],
}

const VIEW_OPTIONS: { key: UsageMetricView; label: string }[] = [
  { key: 'usage', label: '用量' },
  { key: 'performance', label: '性能' },
  { key: 'cache', label: '缓存' },
]

type MetricKey = 'requests' | 'tokens' | 'speed' | 'cacheHit' | 'ttft' | 'maxDuration' | 'savedTokens'
const VIEW_METRICS: Record<UsageMetricView, MetricKey[]> = {
  usage: ['requests', 'tokens', 'speed', 'cacheHit'],
  performance: ['speed', 'ttft', 'maxDuration', 'requests'],
  cache: ['cacheHit', 'savedTokens', 'tokens', 'requests'],
}

interface MetricCellSpec {
  label: string
  value: number | null
  unit: string
  format: (v: number) => string
  deltaKey: keyof UsageDeltaMetrics
  deltaScale?: number
  deltaUnit?: string
  upColor: string
  downColor: string
}

function buildMetricSpecs(summary: UsageSummary | null): Record<MetricKey, MetricCellSpec> {
  const intFmt = (v: number) => String(Math.round(v))
  const tokenFmt = (v: number) => Math.round(v).toLocaleString('en-US')
  const secFmt = (v: number) => v.toFixed(2)
  const speedFmt = (v: number) => v.toFixed(1)
  return {
    requests: {
      label: '请求次数', value: summary?.requestCount ?? null, unit: '次', format: intFmt,
      deltaKey: 'requestCount', upColor: '#22C55E', downColor: '#9CA3AF',
    },
    tokens: {
      label: '总 Token', value: summary?.totalTokens ?? null, unit: 'token', format: tokenFmt,
      deltaKey: 'totalTokens', upColor: '#F59E0B', downColor: '#22C55E',
    },
    speed: {
      label: '平均速度', value: summary?.avgSpeed ?? null, unit: 't/s', format: speedFmt,
      deltaKey: 'avgSpeed', upColor: '#22C55E', downColor: '#EF4444',
    },
    cacheHit: {
      label: '缓存命中', value: summary?.cacheHitRate ?? null, unit: '%', format: (v) => String(Math.round(v)),
      deltaKey: 'cacheHitRate', deltaUnit: '%', upColor: '#22C55E', downColor: '#F59E0B',
    },
    ttft: {
      label: '首字延迟', value: summary?.avgTtftMs === null || summary?.avgTtftMs === undefined ? null : summary.avgTtftMs / 1000,
      unit: 's', format: secFmt, deltaKey: 'avgTtftMs', deltaScale: 1 / 1000, deltaUnit: 's',
      upColor: '#EF4444', downColor: '#22C55E',
    },
    maxDuration: {
      label: '最长耗时', value: summary?.maxDurationMs === null || summary?.maxDurationMs === undefined ? null : summary.maxDurationMs / 1000,
      unit: 's', format: secFmt, deltaKey: 'maxDurationMs', deltaScale: 1 / 1000, deltaUnit: 's',
      upColor: '#EF4444', downColor: '#22C55E',
    },
    savedTokens: {
      label: '节省 Token', value: summary?.cachedTokens ?? null, unit: 'token', format: tokenFmt,
      deltaKey: 'cachedTokens', upColor: '#22C55E', downColor: '#F59E0B',
    },
  }
}

/** 200ms 数字滚动过渡；缺失值保持「—」 */
function AnimatedValue({ value, format }: { value: number | null; format: (v: number) => string }) {
  const [display, setDisplay] = useState<number | null>(value)
  const displayRef = useRef<number | null>(value)
  useEffect(() => {
    if (value === null || !Number.isFinite(value)) {
      displayRef.current = null
      setDisplay(null)
      return
    }
    const from = displayRef.current
    if (from === null) {
      displayRef.current = value
      setDisplay(value)
      return
    }
    const start = performance.now()
    let raf = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 200)
      const ease = 1 - Math.pow(1 - t, 3)
      const cur = from + (value - from) * ease
      displayRef.current = cur
      setDisplay(cur)
      if (t < 1) raf = requestAnimationFrame(step)
      else { displayRef.current = value; setDisplay(value) }
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <>{display === null ? DASH : format(display)}</>
}

function MetricCell({
  spec,
  comparison,
  showDelta,
}: {
  spec: MetricCellSpec
  comparison: UsageSummary['comparison']
  showDelta: boolean
}) {
  let deltaNode: ReactNode = null
  if (showDelta && comparison) {
    const cur = comparison.current[spec.deltaKey]
    const prev = comparison.previous[spec.deltaKey]
    const scale = spec.deltaScale ?? 1
    if (cur === null || prev === null) {
      deltaNode = <span className="md-usage-delta" style={{ color: '#9CA3AF' }}>—</span>
    } else {
      const diff = (cur - prev) * scale
      if (Math.abs(diff) < 1e-6) {
        deltaNode = <span className="md-usage-delta" style={{ color: '#9CA3AF' }}>— 与{comparison.label.replace('均值', '')}持平</span>
      } else {
        const up = diff > 0
        const abs = Math.abs(diff)
        const num = Number.isInteger(abs) ? abs.toLocaleString('en-US') : abs.toFixed(2)
        const suffix = spec.deltaUnit ? ` ${spec.deltaUnit}` : ''
        deltaNode = (
          <span className="md-usage-delta" style={{ color: up ? spec.upColor : spec.downColor }}>
            {up ? '↑' : '↓'} 较{comparison.label} {up ? '+' : '-'}{num}{suffix}
          </span>
        )
      }
    }
  }
  return (
    <div className="md-usage-overview-cell">
      <div className="md-usage-overview-label">{spec.label}</div>
      <div
        className="md-usage-overview-value md-mono"
        title={spec.value === null || !Number.isFinite(spec.value) ? DASH : `${spec.format(spec.value)} ${spec.unit}`}
      >
        <AnimatedValue value={spec.value} format={spec.format} />
        <span className="md-usage-overview-unit">{spec.unit}</span>
      </div>
      {deltaNode}
    </div>
  )
}

function MetricSelect({ view, onChange }: { view: UsageMetricView; onChange: (v: UsageMetricView) => void }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const current = VIEW_OPTIONS.find((o) => o.key === view) || VIEW_OPTIONS[0]
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div ref={rootRef} className="md-usage-metric-select">
      <button
        type="button"
        className="md-usage-metric-trigger"
        data-open={open ? 'true' : 'false'}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{current.label}</span>
        <ChevronDown size={12} strokeWidth={2} className="md-usage-metric-arrow" aria-hidden="true" />
      </button>
      {open && (
        <div className="md-usage-metric-menu" role="listbox">
          {VIEW_OPTIONS.map((o) => (
            <button
              key={o.key}
              type="button"
              role="option"
              aria-selected={o.key === view}
              className="md-usage-metric-option"
              data-selected={o.key === view ? 'true' : 'false'}
              onClick={() => { onChange(o.key); setOpen(false) }}
            >
              <span>{o.label}</span>
              {o.key === view && <Check size={12} strokeWidth={2.2} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function UsageStatsColumn({ stats }: { stats: UseUsageStatsReturn }) {
  const [drawer, setDrawer] = useState(false)
  const [pathError, setPathError] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [view, setView] = useState<UsageMetricView>('usage')
  const { range, setUnit, setRangeValue, status, summary, groupStats, records, page, setPage, setDrawerOpen, setLogPath, openLogDir, exportCsv, loading } = stats
  const noSource = status !== null && !status.hasSource
  const hasData = Boolean(summary && summary.requestCount > 0)
  const successCount = summary?.successCount ?? 0
  const truncatedCount = summary?.truncatedCount ?? 0
  const failedCount = summary?.failedCount ?? 0

  const handleSetLogPath = async () => {
    setPathError(null)
    const res = await setLogPath()
    if (!res.ok && res.error !== '已取消选择') setPathError(res.error || '设置日志路径失败')
  }

  const actions = (
    <>
      <MetricSelect view={view} onChange={setView} />
      <div className="md-seg" role="group" aria-label="时间粒度">
        {(['hour', 'day'] as UsageUnit[]).map((u) => (
          <button
            key={u}
            type="button"
            className="md-seg-item"
            data-active={range.unit === u ? 'true' : 'false'}
            onClick={() => setUnit(u)}
          >
            {u === 'hour' ? '时' : '天'}
          </button>
        ))}
      </div>
      <select
        className="md-usage-select md-mono"
        aria-label="统计范围"
        value={range.value}
        onChange={(e) => setRangeValue(Number(e.target.value))}
      >
        {RANGE_OPTIONS[range.unit].map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </>
  )

  const specs = buildMetricSpecs(summary)
  const comparison = summary?.comparison ?? null
  const showDeltas = Boolean(
    comparison && VIEW_METRICS[view].some((key) => {
      const k = specs[key].deltaKey
      return comparison.current[k] !== null && comparison.previous[k] !== null
    }),
  )

  return (
    <StatsColumn
      title="用量统计"
      actions={actions}
      overlay={drawer ? (
        <div className="md-column-drawer md-fade">
          <div className="md-column-drawer-head">
            <button type="button" className="md-text-btn" onClick={() => { setDrawer(false); setDrawerOpen(false) }}>← 返回</button>
            <span className="text-[12px]" style={{ color: 'var(--md-muted)' }}>用量明细</span>
          </div>
          <div className="md-column-drawer-body">
            {!records || records.records.length === 0 ? (
              <div className="md-stats-empty">暂无明细</div>
            ) : (
              <div className="md-usage-detail-table">
                <div className="md-usage-detail-head">
                  <span>时间</span>
                  <span>模型</span>
                  <span className="text-right">输出 Token</span>
                  <span className="text-right">首字延迟</span>
                  <span className="text-right">速度</span>
                </div>
                {records.records.map((r) => {
                  const modelText = displayUsageModel(r.model)
                  const special = r.model === PARSE_ERROR_MODEL || r.model === UNKNOWN_HISTORY_MODEL
                  const note = r.model === PARSE_ERROR_MODEL
                    ? (r.modelNote || '请求体解析失败，无法识别模型，点击查看明细')
                    : r.model === UNKNOWN_HISTORY_MODEL
                      ? (r.modelNote || UNKNOWN_HISTORY_NOTE)
                      : null
                  const snippet = r.model === PARSE_ERROR_MODEL ? (r.rawBodySnippet || null) : null
                  const detailTitle = note ? (snippet ? `${note}\n原始请求体：${snippet}` : note) : modelText
                  return (
                    <div key={r.id} className="md-usage-detail-entry">
                      <div className="md-usage-detail-row">
                        <span className="md-mono truncate" title={formatTime(r.at)}>{formatTime(r.at)}</span>
                        <span
                          className="truncate"
                          data-special={special ? 'true' : 'false'}
                          title={detailTitle}
                          style={snippet ? { color: '#EF4444' } : r.model === UNKNOWN_HISTORY_MODEL ? { color: '#9CA3AF' } : undefined}
                        >
                          {modelText}
                        </span>
                        <span className="md-mono text-right">{formatTokens(r.outputTokens)}</span>
                        <span className="md-mono text-right">{fmtTtftSeconds(r.ttftMs)}</span>
                        <span className="md-mono text-right">{formatSpeed(r.speed)}</span>
                      </div>
                      {note && (
                        <div className="md-usage-detail-note" title={snippet ? `${note}：${snippet}` : note}>
                          {note}{snippet ? ` · 原始请求体：${snippet}` : ''}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
          <div className="md-column-drawer-foot">
            <span className="md-mono text-[11px]" style={{ color: 'var(--md-muted)' }}>共 {records?.total ?? 0} 条</span>
            <div className="flex items-center gap-3">
              <button type="button" className="md-text-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
              <button
                type="button"
                className="md-text-btn"
                disabled={!records || page * 30 >= records.total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          </div>
        </div>
      ) : undefined}
      footer={
        <div className="md-usage-footer-wrap">
          <div className="md-usage-footer">
            <div className="md-usage-result-line md-mono">
              <span>成功 </span>
              <span style={{ color: successCount > 0 ? '#22C55E' : '#9CA3AF' }}>{successCount}</span>
              <span> · 截断 </span>
              <span style={{ color: truncatedCount > 0 ? '#F59E0B' : '#9CA3AF' }}>{truncatedCount}</span>
              <span> · 失败 </span>
              <span style={{ color: failedCount > 0 ? '#EF4444' : '#9CA3AF' }}>{failedCount}</span>
            </div>
            <div className="md-usage-footer-actions">
              <button
                type="button"
                className="md-usage-action-btn"
                disabled={noSource || !hasData}
                onClick={() => { setDrawer(true); setDrawerOpen(true) }}
              >
                查看明细
              </button>
              <button
                type="button"
                className="md-usage-action-btn"
                disabled={noSource || !hasData}
                onClick={() => {
                  setExportError(null)
                  void exportCsv().then((r) => { if (!r.ok) setExportError(r.error || '导出失败') })
                }}
              >
                导出 CSV
              </button>
            </div>
          </div>
        </div>
      }
    >
      {(status?.truncatedLogNotice || status?.largeLogNotice || pathError || exportError) && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px]" style={{ color: '#9CA3AF' }}>
          {status?.truncatedLogNotice && <span>仅统计最近 5MB 日志</span>}
          {status?.largeLogNotice && (
            <>
              <span>日志已达 {status.logSizeMB ?? 200} MB，建议清理</span>
              <button type="button" className="md-text-btn" style={{ fontSize: 11 }} onClick={() => void openLogDir()}>打开目录</button>
            </>
          )}
          {pathError && <span style={{ color: 'var(--md-danger)' }}>{pathError}</span>}
          {exportError && <span style={{ color: 'var(--md-danger)' }}>{exportError}</span>}
        </div>
      )}

      {noSource ? (
        <div className="md-stats-empty md-stats-guide">
          <BarChart3 size={28} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
          <div className="mt-2 text-[12px]" style={{ color: '#6B7280' }}>未找到 Ollama 日志</div>
          <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>请确认 Ollama 已运行，或手动指定日志路径</div>
          <button type="button" className="md-text-btn mt-3" onClick={() => void handleSetLogPath()}>指定路径</button>
        </div>
      ) : !hasData ? (
        <div className="md-stats-empty">
          <BarChart3 size={28} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
          <div className="mt-2 text-[12px]" style={{ color: '#6B7280' }}>暂无用量数据</div>
          <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>发起调用后自动记录</div>
        </div>
      ) : (
        <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 200ms ease-out' }}>
          {stats.error && (
            <div className="mb-2 text-[11px]" style={{ color: 'var(--md-danger)' }}>{stats.error}</div>
          )}
          <div className="md-usage-overview">
            {VIEW_METRICS[view].map((key) => (
              <MetricCell key={key} spec={specs[key]} comparison={comparison} showDelta={showDeltas} />
            ))}
          </div>
          {!showDeltas && <div className="md-usage-delta-alone">暂无对比数据</div>}
          <div className="md-usage-chart-wrap">
            <UsageChart buckets={summary?.buckets || []} unit={range.unit} view={view} />
          </div>
          <ModelUsageBars
            items={groupStats?.items || []}
            totalRequests={groupStats?.totalRequests ?? summary?.requestCount ?? 0}
            deletedModels={groupStats?.deletedModels}
            onOpenDetails={() => { setDrawer(true); setDrawerOpen(true) }}
          />
        </div>
      )}
    </StatsColumn>
  )
}
