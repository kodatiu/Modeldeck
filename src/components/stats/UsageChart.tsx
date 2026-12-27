import { useEffect, useRef, useState } from 'react'
import type { UsageBucket } from '../../types'
import { DASH } from './format'

interface UsageChartProps {
  buckets: UsageBucket[]
  unit?: 'hour' | 'day'
}

const H = 160
const PAD_T = 8
const PAD_B = 20
const PAD_L = 36
const PAD_R = 36
const PLOT_H = H - PAD_T - PAD_B
const DUAL_MIN_PLOT_W = 200

function niceMax(v: number): number {
  if (v <= 0) return 1
  const exp = Math.pow(10, Math.floor(Math.log10(v)))
  const frac = v / exp
  const step = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10
  return step * exp
}

function fmtAxis(v: number): string {
  return v >= 10 ? String(Math.round(v)) : (Number.isInteger(v) ? String(v) : v.toFixed(1))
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

function formatTipTime(b: UsageBucket, unit?: 'hour' | 'day'): string {
  const d = new Date(b.start)
  const p = (n: number) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  const isHour = unit === 'hour' || (!unit && /:/.test(b.key))
  return isHour ? `${date} ${p(d.getHours())}:00` : date
}

/** 双系列柱状图：速度（#2563EB）+ 首字延迟（#F59E0B），Y 轴纯数值、单位置于图例 */
export function UsageChart({ buckets, unit }: UsageChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(420)
  const [hover, setHover] = useState<number | null>(null)
  const [tipPos, setTipPos] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => setW(Math.max(120, el.clientWidth))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const hasTtft = buckets.some((b) => b.ttftMs !== null)
  const plotW = Math.max(40, w - PAD_L - PAD_R)
  // 左右各预留 36px 后绘制区 < 200px 时降级单 Y 轴，首字延迟仅在 tooltip 中显示
  const dual = hasTtft && plotW >= DUAL_MIN_PLOT_W
  const maxSpeed = niceMax(Math.max(0, ...buckets.map((b) => b.speed || 0)))
  const maxTtft = niceMax(Math.max(0, ...buckets.map((b) => (b.ttftMs || 0) / 1000)))
  const leftLabels = [1, 0.5, 0].map((f) => fmtAxis(maxSpeed * f))
  const rightLabels = [1, 0.5, 0].map((f) => fmtAxis(maxTtft * f))

  const count = Math.max(1, buckets.length)
  const slot = plotW / count
  const pairGap = 2
  const barW = Math.min(12, Math.max(2, (slot * 0.68 - pairGap) / 2))
  const ySpeed = (v: number) => PAD_T + PLOT_H - (v / maxSpeed) * PLOT_H
  const yTtft = (v: number) => PAD_T + PLOT_H - (v / maxTtft) * PLOT_H
  const maxKeyWidth = Math.max(...buckets.map((b) => axisTextWidth(b.key)), 24)
  const fitEvery = Math.max(1, Math.ceil((maxKeyWidth + 8) / slot))
  // 「天」模式 7 天内全部显示不隔位；超过 12 个刻度（天/时）时隔位显示
  const labelEvery = count <= 12 ? fitEvery : Math.max(2, Math.ceil(count / 12), fitEvery)

  const isEmptyBucket = (b: UsageBucket) => b.requests === 0 && b.speed === null && b.ttftMs === null
  const hovered = hover !== null ? buckets[hover] : null
  const tip = hovered && tipPos ? (
    <div
      className="md-chart-tip"
      style={{ left: Math.max(4, Math.min(tipPos.x, w - 165)), top: Math.max(2, tipPos.y - 76) }}
    >
      <div className="md-mono">{formatTipTime(hovered, unit)}</div>
      {isEmptyBucket(hovered) ? (
        <div>无数据</div>
      ) : (
        <>
          <div>速度：{hovered.speed === null ? DASH : `${hovered.speed.toFixed(1)} t/s`}</div>
          <div>首字延迟：{fmtTtftSeconds(hovered.ttftMs)}</div>
        </>
      )}
    </div>
  ) : null

  return (
    <div>
      <div className="md-chart-legend">
        <span className="md-chart-legend-item">
          <i style={{ background: '#2563EB' }} />速度 t/s
        </span>
        <span className="md-chart-legend-item">
          <i style={{ background: '#F59E0B' }} />{dual ? '首字延迟 s' : '首字延迟（悬停查看）'}
        </span>
      </div>
      <div ref={wrapRef} className="relative w-full" style={{ height: H }}>
        {buckets.length === 0 ? (
          <div
            className="flex h-full items-center justify-center"
            style={{ fontSize: 11, color: '#9CA3AF' }}
          >
            暂无数据
          </div>
        ) : (
          <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label="速度与首字延迟趋势">
            {[0, 0.5, 1].map((f, i) => {
              const y = PAD_T + PLOT_H * f
              return (
                <g key={f}>
                  <line x1={PAD_L} y1={y} x2={w - PAD_R + 4} y2={y} stroke="var(--md-workspace-divider)" strokeWidth={1} />
                  <text x={PAD_L - 6} y={y + 3} textAnchor="end" className="md-chart-axis md-mono">
                    {leftLabels[2 - i]}
                  </text>
                  {dual && (
                    <text x={w - PAD_R + 6} y={y + 3} textAnchor="start" className="md-chart-axis md-mono">
                      {rightLabels[2 - i]}
                    </text>
                  )}
                </g>
              )
            })}

            {buckets.map((b, i) => {
              const x0 = PAD_L + slot * i + (slot - barW * 2 - pairGap) / 2
              const hs = b.speed !== null && b.speed > 0 ? Math.max(2, PLOT_H - (ySpeed(b.speed) - PAD_T)) : 0
              const ys = PAD_T + PLOT_H - hs
              const ht = dual && b.ttftMs !== null && b.ttftMs > 0
                ? Math.max(2, PLOT_H - (yTtft((b.ttftMs || 0) / 1000) - PAD_T))
                : 0
              const yt = PAD_T + PLOT_H - ht
              const active = hover === i
              const empty = isEmptyBucket(b)
              return (
                <g key={b.start}>
                  {empty && (
                    <rect
                      x={PAD_L + slot * i + Math.max(0, (slot - 2) / 2)}
                      y={PAD_T + PLOT_H - 4}
                      width={2}
                      height={4}
                      rx={1}
                      fill="var(--md-chart-placeholder)"
                    />
                  )}
                  {hs > 0 && <rect x={x0} y={ys} width={barW} height={hs} rx={Math.min(2, barW / 2)} fill={active ? '#1D4ED8' : '#2563EB'} />}
                  {ht > 0 && <rect x={x0 + barW + pairGap} y={yt} width={barW} height={ht} rx={Math.min(2, barW / 2)} fill={active ? '#D97706' : '#F59E0B'} />}
                  <rect
                    x={PAD_L + slot * i}
                    y={PAD_T}
                    width={slot}
                    height={PLOT_H}
                    fill="transparent"
                    onMouseEnter={(e) => {
                      setHover(i)
                      const rect = e.currentTarget.ownerSVGElement?.getBoundingClientRect()
                      setTipPos({ x: e.clientX - (rect?.left || 0), y: e.clientY - (rect?.top || 0) })
                    }}
                    onMouseLeave={() => { setHover(null); setTipPos(null) }}
                  />
                  {(i % labelEvery === 0) && (
                    <text
                      x={PAD_L + slot * (i + 0.5)}
                      y={H - 6}
                      textAnchor="middle"
                      className="md-chart-axis md-mono"
                    >
                      {b.key}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        )}
        {tip}
      </div>
    </div>
  )
}
