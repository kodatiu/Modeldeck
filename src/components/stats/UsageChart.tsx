import { useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { UsageBucket } from '../../types'
import { DASH } from './format'

export type UsageMetricView = 'usage' | 'performance' | 'cache'

interface UsageChartProps {
  buckets: UsageBucket[]
  unit?: 'hour' | 'day'
  view: UsageMetricView
}

const PAD_T = 8
const PLOT_H = 180
const PAD_B = 24
const PAD_L = 32
const PAD_R = 32
const H = PAD_T + PLOT_H + PAD_B
const BAR_MAX = 24
const PAIR_GAP = 2
const TIP_W = 190
const TIP_H = 84

interface SeriesSpec {
  label: string
  unit: string
  color: string
  getValue: (b: UsageBucket) => number | null
}

const VIEW_SERIES: Record<UsageMetricView, { left: SeriesSpec; right: SeriesSpec }> = {
  usage: {
    left: { label: '请求次数', unit: '次', color: '#60A5FA', getValue: (b) => b.requests > 0 ? b.requests : 0 },
    right: { label: '总 Token', unit: 'token', color: '#FBBF24', getValue: (b) => b.tokens },
  },
  performance: {
    left: { label: '速度 t/s', unit: 't/s', color: '#60A5FA', getValue: (b) => b.speed },
    right: { label: '延迟 s', unit: 's', color: '#FBBF24', getValue: (b) => b.ttftMs === null ? null : b.ttftMs / 1000 },
  },
  cache: {
    left: { label: '命中 Token', unit: 'token', color: '#34D399', getValue: (b) => b.cacheHitTokens },
    right: { label: '未命中 Token', unit: 'token', color: 'var(--md-chart-cache-miss)', getValue: (b) => b.cacheMissTokens },
  },
}

/** 按需求固定档位向上取整，保证三档刻度等间隔且为友好数 */
export function friendlyMax(v: number): number {
  if (!(v > 0)) return 1
  let step: number
  if (v <= 1) step = 0.25
  else if (v <= 5) step = 1
  else if (v <= 20) step = 5
  else if (v <= 100) step = 10
  else if (v <= 500) step = 50
  else if (v <= 2000) step = 200
  else step = 500
  return Math.ceil(v / step - 1e-9) * step
}

function fmtAxis(v: number, decimals: number): string {
  if (Math.abs(v) < 1e-9) return '0'
  if (Number.isInteger(v)) return String(v)
  return decimals > 0 ? v.toFixed(decimals) : String(Math.round(v))
}

function decimalsOf(v: number): number {
  const s = String(v)
  if (s.includes('e-')) return Math.min(4, Number(s.split('e-')[1]) || 0)
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : Math.min(3, s.length - dot - 1)
}

/** 刻度小数位按 max 量级自适应，并保证 0 / mid / max 三档互不相同 */
export function tickDecimals(max: number): number {
  const base = max < 1 ? 2 : max < 10 ? 1 : 0
  const mid = max / 2
  // 整数上限但中间档为 .5（如 max=15 → 7.5）时保留 1 位小数精确显示
  const needHalf = decimalsOf(max) <= 1 && decimalsOf(mid) === 1 ? 1 : 0
  let dec = Math.max(base, needHalf)
  const distinct = (d: number) => {
    const a = Number(fmtAxis(0, d))
    const b = Number(fmtAxis(mid, d))
    const c = Number(fmtAxis(max, d))
    return a !== b && b !== c && a !== c
  }
  for (let i = 0; i < 3 && !distinct(dec); i++) dec++
  return Math.min(4, dec)
}

function tickLabels(max: number): string[] {
  const dec = tickDecimals(max)
  return [0, 0.5, 1].map((f) => fmtAxis(max * f, dec))
}

function axisTextWidth(text: string): number {
  let px = 0
  for (const ch of text) px += ch.charCodeAt(0) > 127 ? 10 : 6
  return px
}

export function fmtTtftSeconds(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return DASH
  return `${(ms / 1000).toFixed(2)} s`
}

function tipTime(b: UsageBucket, unit?: 'hour' | 'day'): string {
  const d = new Date(b.start)
  const p = (n: number) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  return unit === 'hour' || (!unit && /:/.test(b.key)) ? `${date} ${p(d.getHours())}:00` : date
}

/** 无数据桶显示「无数据」；有数据但值为 0 显示「0 次 / 0 token」，绝不显示「—」 */
function fmtBucketValue(v: number | null, bucket: UsageBucket, unit: string): string {
  if (bucket.requests === 0) return '无数据'
  const n = v === null || !Number.isFinite(v) ? 0 : v
  const num = unit === 'token'
    ? Math.round(n).toLocaleString('en-US')
    : unit === '次' ? String(Math.round(n)) : n.toFixed(unit === 's' ? 2 : 1)
  return `${num} ${unit}`
}

/** 三视角柱状图：双轴等间隔三档刻度 / 缓存单轴堆叠柱、零值细线与三态 tooltip */
export function UsageChart({ buckets, unit, view }: UsageChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(420)
  const [hover, setHover] = useState<number | null>(null)
  const [tip, setTip] = useState<{ x: number; y: number; index: number } | null>(null)
  const [visible, setVisible] = useState({ left: true, right: true })

  useEffect(() => {
    setVisible({ left: true, right: true })
    setHover(null)
    setTip(null)
  }, [view])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => setW(Math.max(120, el.clientWidth))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const series = VIEW_SERIES[view]
  const stacked = view === 'cache'
  const dual = !stacked && visible.left && visible.right
  const leftValues = useMemo(() => buckets.map((b) => series.left.getValue(b) ?? 0), [buckets, series.left])
  const rightValues = useMemo(() => buckets.map((b) => series.right.getValue(b) ?? 0), [buckets, series.right])
  const stackTotals = useMemo(
    () => buckets.map((_, idx) => (visible.left ? (leftValues[idx] || 0) : 0)
      + (visible.right ? (rightValues[idx] || 0) : 0)),
    [buckets, visible.left, visible.right, leftValues, rightValues],
  )
  const leftMax = friendlyMax(Math.max(0, ...leftValues))
  const rightMax = friendlyMax(Math.max(0, ...rightValues))
  // 隐藏任一系列后重新计算唯一可见轴的上限与刻度
  const singleMax = stacked
    ? friendlyMax(Math.max(0, ...stackTotals))
    : friendlyMax(Math.max(0, ...(visible.left ? leftValues : rightValues)))
  const effectiveLeftMax = visible.left ? (dual ? leftMax : singleMax) : (dual ? 0 : singleMax)
  const effectiveRightMax = visible.right ? (dual ? rightMax : singleMax) : (dual ? 0 : singleMax)
  const leftLabels = tickLabels(effectiveLeftMax)
  const rightLabels = tickLabels(effectiveRightMax)

  const count = Math.max(1, buckets.length)
  const plotW = Math.max(40, w - PAD_L - PAD_R)
  const slot = plotW / count
  const barW = stacked ? Math.min(BAR_MAX, Math.max(2, slot * 0.68))
    : Math.min(BAR_MAX, Math.max(2, dual ? (slot * 0.68 - PAIR_GAP) / 2 : slot * 0.68))
  const maxKeyWidth = Math.max(...buckets.map((b) => axisTextWidth(b.key)), 24)
  const fitEvery = Math.max(1, Math.ceil((maxKeyWidth + 8) / slot))
  const labelEvery = count > 15 ? Math.max(2, fitEvery) : fitEvery

  const onMove = (e: MouseEvent<SVGRectElement>, index: number) => {
    setHover(index)
    // 跟随光标 12px；超出视口时自动翻转方向
    const x = e.clientX + 12 + TIP_W > window.innerWidth ? e.clientX - TIP_W - 12 : e.clientX + 12
    const y = e.clientY + 12 + TIP_H > window.innerHeight ? e.clientY - TIP_H - 12 : e.clientY + 12
    setTip({ x: Math.max(4, x), y: Math.max(4, y), index })
  }

  const hovered = tip ? buckets[tip.index] : null
  const tipNode = hovered && tip ? (
    <div
      className="md-chart-tip md-chart-tip-follow"
      style={{ left: tip.x, top: tip.y }}
    >
      <div className="md-chart-tip-title">{tipTime(hovered, unit)}</div>
      <div className="md-chart-tip-line">
        <i style={{ background: series.left.color }} />
        <span>{series.left.label}：{fmtBucketValue(series.left.getValue(hovered), hovered, series.left.unit)}</span>
      </div>
      <div className="md-chart-tip-line">
        <i style={{ background: series.right.color }} />
        <span>{series.right.label}：{fmtBucketValue(series.right.getValue(hovered), hovered, series.right.unit)}</span>
      </div>
    </div>
  ) : null

  const toggleSeries = (side: 'left' | 'right') => {
    setVisible((prev) => {
      const next = { ...prev, [side]: !prev[side] }
      // 至少保留一个系列可见
      if (!next.left && !next.right) return prev
      return next
    })
  }

  return (
    <div className="md-usage-chart" data-view={view}>
      <div className="md-chart-legend">
        {(['left', 'right'] as const).map((side) => {
          const s = series[side]
          const on = visible[side]
          return (
            <button
              key={side}
              type="button"
              className="md-chart-legend-item"
              data-active={on ? 'true' : 'false'}
              aria-pressed={on}
              onClick={() => toggleSeries(side)}
            >
              <i style={{ background: s.color }} />
              <span>{s.label}</span>
            </button>
          )
        })}
      </div>
      <div ref={wrapRef} className="relative w-full" style={{ height: H }}>
        {buckets.length === 0 ? (
          <div className="flex h-full items-center justify-center" style={{ fontSize: 11, color: '#9CA3AF' }}>
            暂无数据
          </div>
        ) : (
          <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label="用量趋势柱状图">
            {[0, 0.5, 1].map((f, i) => {
              const y = PAD_T + PLOT_H * f
              return (
                <g key={f}>
                  <line x1={PAD_L} y1={y} x2={w - PAD_R + 4} y2={y} stroke="var(--md-workspace-divider)" strokeWidth={1} />
                  <text x={PAD_L - 8} y={y + 3} textAnchor="end" className="md-chart-axis md-mono">
                    {leftLabels[2 - i]}
                  </text>
                  {dual && (
                    <text x={w - PAD_R + 8} y={y + 3} textAnchor="start" className="md-chart-axis md-mono">
                      {rightLabels[2 - i]}
                    </text>
                  )}
                </g>
              )
            })}

            {buckets.map((b, i) => {
              const groupX = PAD_L + slot * i
              const totalBarsW = dual ? barW * 2 + PAIR_GAP : barW
              const x0 = groupX + (slot - totalBarsW) / 2
              const hasData = b.requests > 0
              const lv = visible.left ? (series.left.getValue(b) ?? 0) : 0
              const rv = visible.right ? (series.right.getValue(b) ?? 0) : 0
              const lh = lv > 0 ? (lv / effectiveLeftMax) * PLOT_H : 0
              const rh = rv > 0 ? (rv / effectiveRightMax) * PLOT_H : 0
              const baseline = PAD_T + PLOT_H
              const opacity = hover === null ? 1 : (hover === i ? 1 : 0.5)
              const isCurrent = i === buckets.length - 1
              return (
                <g key={b.start} style={{ opacity, transition: 'opacity 150ms ease-out' }}>
                  {!hasData && (
                    <rect
                      className="md-chart-placeholder"
                      x={groupX + Math.max(0, (slot - 4) / 2)}
                      y={baseline - 6}
                      width={4}
                      height={4}
                      rx={2}
                      fill="var(--md-chart-placeholder)"
                    />
                  )}
                  {stacked && hasData && (
                    <g>
                      {lh > 0 && (
                        <rect className="md-chart-bar" x={x0} y={baseline - lh} width={barW} height={lh} rx={2} fill={series.left.color} />
                      )}
                      {rh > 0 && (
                        <rect
                          className="md-chart-bar"
                          x={x0}
                          y={baseline - lh - rh}
                          width={barW}
                          height={rh}
                          rx={lh > 0 ? 0 : 2}
                          fill={series.right.color}
                        />
                      )}
                      {visible.left && lh === 0 && (
                        <rect x={x0} y={baseline - 2} width={barW} height={2} rx={1} fill={series.left.color} opacity={0.3} />
                      )}
                      {visible.right && rh === 0 && (
                        <rect x={x0} y={baseline - lh - 2} width={barW} height={2} rx={1} fill={series.right.color} opacity={0.3} />
                      )}
                      {(() => {
                        const hitRate = (lv + rv) > 0 ? (lv / (lv + rv)) * 100 : 0
                        if (hitRate <= 0) return null
                        return (
                          <text
                            x={x0 + barW / 2}
                            y={baseline - lh - rh - 4}
                            textAnchor="middle"
                            className="md-chart-pct"
                          >
                            {Math.round(hitRate)}%
                          </text>
                        )
                      })()}
                    </g>
                  )}
                  {!stacked && hasData && lh > 0 && (
                    <g>
                      <rect className="md-chart-bar" x={x0} y={baseline - lh} width={barW} height={lh} rx={2} fill={series.left.color} />
                      {lh > 2 && <rect className="md-chart-bar" x={x0} y={baseline - 2} width={barW} height={2} fill={series.left.color} />}
                    </g>
                  )}
                  {!stacked && hasData && visible.left && lh === 0 && (
                    <rect x={x0} y={baseline - 2} width={barW} height={2} rx={1} fill={series.left.color} opacity={0.3} />
                  )}
                  {dual && hasData && rh > 0 && (
                    <g>
                      <rect className="md-chart-bar" x={x0 + barW + PAIR_GAP} y={baseline - rh} width={barW} height={rh} rx={2} fill={series.right.color} />
                      {rh > 2 && <rect className="md-chart-bar" x={x0 + barW + PAIR_GAP} y={baseline - 2} width={barW} height={2} fill={series.right.color} />}
                    </g>
                  )}
                  {dual && hasData && visible.right && rh === 0 && (
                    <rect x={x0 + barW + PAIR_GAP} y={baseline - 2} width={barW} height={2} rx={1} fill={series.right.color} opacity={0.3} />
                  )}
                  <rect
                    x={groupX}
                    y={PAD_T}
                    width={slot}
                    height={PLOT_H}
                    fill="transparent"
                    onMouseEnter={(e) => onMove(e, i)}
                    onMouseMove={(e) => onMove(e, i)}
                    onMouseLeave={() => { setHover(null); setTip(null) }}
                  />
                  {(i % labelEvery === 0 || isCurrent) && (
                    <text
                      x={groupX + slot / 2}
                      y={H - 6}
                      textAnchor="middle"
                      className="md-chart-axis md-mono"
                      data-current={isCurrent ? 'true' : 'false'}
                    >
                      {b.key}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        )}
        {tipNode}
      </div>
    </div>
  )
}
