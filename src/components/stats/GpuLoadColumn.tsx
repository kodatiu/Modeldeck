import { useEffect, useState } from 'react'
import type { MouseEvent } from 'react'
import { Cpu } from 'lucide-react'
import type { GpuCard, GpuInfoResult, SystemSnapshot } from '../../types'
import type { GpuUtilSample } from '../../renderer/src/hooks/useGpuInfo'
import { StatsColumn } from './StatsColumn'
import { DASH } from './format'

const ARC_R = 44
const ARC_LEN = Math.PI * ARC_R
const SPARK_W = 300
const SPARK_H = 60
const SPARK_MAX_POINTS = 60

function thresholdColor(ratio: number | null): string {
  if (ratio === null) return 'var(--md-muted)'
  const pct = ratio * 100
  if (pct < 60) return '#2563EB'
  if (pct <= 85) return '#F59E0B'
  return '#EF4444'
}

function gb(value: number | null | undefined, suffix = ' GB'): string {
  return value === null || value === undefined || !Number.isFinite(value) ? DASH : `${value.toFixed(1)}${suffix}`
}

function numberText(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined || !Number.isFinite(value) ? DASH : value.toFixed(digits)
}

function warningItems(card: GpuCard): number {
  let n = 0
  if (card.utilization !== null && card.utilization >= 85) n++
  if (card.vramUsedGB !== null && card.vramTotalGB && card.vramUsedGB / card.vramTotalGB >= 0.85) n++
  if (card.powerW !== null && card.powerLimitW && card.powerW / card.powerLimitW > 0.9) n++
  if (card.temperatureC !== null && card.temperatureC > 85) n++
  return n
}

function Gauge({ utilization }: { utilization: number | null }) {
  const pct = utilization === null ? null : Math.max(0, Math.min(100, utilization))
  const color = thresholdColor(pct === null ? null : pct / 100)
  const progress = pct === null ? 0 : (pct / 100) * ARC_LEN
  return (
    <div className="md-gpu-gauge">
      <svg width="96" height="56" viewBox="0 0 96 56" role="img" aria-label={`GPU 利用率 ${pct === null ? DASH : `${pct}%`}`}>
        <path d="M 4 48 A 44 44 0 0 1 92 48" fill="none" stroke="var(--md-workspace-divider)" strokeWidth="8" />
        {pct !== null && (
          <path
            d="M 4 48 A 44 44 0 0 1 92 48"
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeDasharray={`${progress} ${ARC_LEN}`}
            className="md-gpu-arc"
          />
        )}
      </svg>
      <div className="md-gpu-gauge-center">
        <div className="md-mono text-[20px] font-semibold leading-[24px]" style={{ color: pct === null ? 'var(--md-muted)' : 'var(--md-text)' }}>
          {pct === null ? DASH : `${Math.round(pct)}%`}
        </div>
        <div className="text-[10px] leading-[14px]" style={{ color: '#9CA3AF' }}>利用率</div>
      </div>
    </div>
  )
}

function downsample(samples: GpuUtilSample[], max = SPARK_MAX_POINTS): GpuUtilSample[] {
  if (samples.length <= max) return samples
  const out: GpuUtilSample[] = []
  for (let i = 0; i < max; i++) {
    out.push(samples[Math.round((i * (samples.length - 1)) / (max - 1))])
  }
  return out
}

function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function UtilSparkline({ samples }: { samples: GpuUtilSample[] }) {
  const [hover, setHover] = useState<{ idx: number; x: number; y: number } | null>(null)
  const points = downsample(samples)
  const xFor = (i: number) => 2 + (i / Math.max(1, points.length - 1)) * (SPARK_W - 4)
  const yFor = (v: number) => SPARK_H - 3 - (Math.max(0, Math.min(100, v)) / 100) * (SPARK_H - 6)
  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.utilization).toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L ${xFor(points.length - 1).toFixed(1)} ${SPARK_H} L ${xFor(0).toFixed(1)} ${SPARK_H} Z`

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const x = ((e.clientX - rect.left) / rect.width) * SPARK_W
    const idx = Math.max(0, Math.min(points.length - 1, Math.round(((x - 2) / (SPARK_W - 4)) * (points.length - 1))))
    setHover({ idx, x: xFor(idx), y: yFor(points[idx].utilization) })
  }

  return (
    <div className="md-gpu-spark-wrap">
      <svg
        width="100%"
        height={SPARK_H}
        viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="近 10 分钟 GPU 利用率趋势"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="md-gpu-spark-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(37,99,235,0.08)" />
            <stop offset="100%" stopColor="rgba(37,99,235,0)" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#md-gpu-spark-grad)" />
        <path d={linePath} fill="none" stroke="#2563EB" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        {hover && (
          <>
            <line x1={hover.x} x2={hover.x} y1="0" y2={SPARK_H} stroke="#2563EB" strokeWidth="0.6" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
            <circle cx={hover.x} cy={hover.y} r="2.5" fill="#2563EB" />
          </>
        )}
      </svg>
      {hover && points[hover.idx] && (
        <div
          className="md-chart-tip"
          style={{ left: `${Math.max(0, Math.min(78, (hover.x / SPARK_W) * 100 - 14))}%`, top: -26 }}
        >
          {timeLabel(points[hover.idx].at)} · {Math.round(points[hover.idx].utilization)}%
        </div>
      )}
      <div className="mt-1 flex items-center justify-between text-[10px]" style={{ color: '#9CA3AF' }}>
        <span>-10min</span>
        <span>现在</span>
      </div>
    </div>
  )
}

function CardDetail({
  card,
  system,
  samples,
}: {
  card: GpuCard
  system?: SystemSnapshot | null
  samples: GpuUtilSample[]
}) {
  const integrated = Boolean(card.integrated || card.unifiedMemory)
  const winIntegrated = Boolean(card.integrated && !card.unifiedMemory)
  // 核显共享系统内存：复用底部资源条的数据源，不重复采集
  const memUsed = winIntegrated ? (system?.usedMemGB ?? card.vramUsedGB) : card.vramUsedGB
  const memTotal = winIntegrated ? (system?.totalMemGB ?? card.vramTotalGB) : card.vramTotalGB
  const vramRatio = memUsed !== null && memTotal
    ? Math.max(0, Math.min(1, memUsed / memTotal))
    : null
  // 核显共享内存进度条固定中性灰，与底部资源条统一内存进度条同色，不受占用率影响
  const vramColor = winIntegrated ? 'var(--md-mem-fill)' : thresholdColor(vramRatio)
  const powerOver = card.powerW !== null && card.powerLimitW && card.powerW / card.powerLimitW > 0.9
  const tempCritical = card.temperatureC !== null && card.temperatureC > 95
  const tempHot = card.temperatureC !== null && card.temperatureC > 85
  const powerText = card.powerW === null
    ? DASH
    : card.powerLimitW !== null
      ? `${Math.round(card.powerW)} / ${Math.round(card.powerLimitW)} W`
      : `${Math.round(card.powerW)} W`
  const tempText = numberText(card.temperatureC, 0) === DASH ? DASH : `${numberText(card.temperatureC, 0)} ℃`
  const memLabel = card.unifiedMemory ? '统一内存' : (card.integrated ? '共享内存' : '显存')
  const memValue = winIntegrated
    ? `${gb(memUsed, '')} / ${gb(memTotal)}`
    : (memUsed === null
      ? (memTotal === null ? DASH : `${DASH} / ${gb(memTotal)}`)
      : (memTotal === null ? gb(memUsed, '') : `${gb(memUsed, '')} / ${gb(memTotal)}`))
  const missingCount = [memValue, powerText, tempText].filter((t) => t === DASH).length
  const showSpark = missingCount >= 2

  return (
    <div className={`md-gpu-detail ${showSpark ? 'md-gpu-detail-with-spark' : ''}`}>
      <div className="md-gpu-block">
        <Gauge utilization={card.utilization} />
        <div className="md-gpu-name" title={card.name || DASH}>
          {card.name || DASH}
        </div>
        {card.utilization === null && integrated && (
          <div className="md-gpu-util-hint">未找到 3D/Compute 引擎实例</div>
        )}
      </div>

      <div className="md-gpu-block">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px]" style={{ color: '#6B7280' }}>{memLabel}</span>
          <span className="md-mono text-[11px]" style={{ color: 'var(--md-text)' }}>{memValue}</span>
        </div>
        <div className="md-gpu-track">
          <div
            className="md-gpu-fill"
            style={{ width: `${(vramRatio || 0) * 100}%`, background: vramColor }}
          />
        </div>
        {winIntegrated ? (
          <>
            <div className="md-gpu-mem-note">核显共享系统内存，无独立显存</div>
            <div
              className="md-gpu-mem-note"
              style={{
                color: system?.totalMemGB !== null && system?.totalMemGB !== undefined
                  && system?.usedMemGB !== null && system?.usedMemGB !== undefined
                  && system.totalMemGB - system.usedMemGB < 2
                  ? '#F59E0B'
                  : undefined,
              }}
            >
              系统内存剩余 {system?.totalMemGB != null && system?.usedMemGB != null
                ? gb(Math.max(0, system.totalMemGB - system.usedMemGB))
                : DASH}
            </div>
          </>
        ) : (
          <div className="md-mono text-[11px]" style={{ color: '#9CA3AF' }}>
            已分配 {gb(card.vramUsedGB)} · 峰值 {gb(card.vramPeakGB)}
          </div>
        )}
        {card.unifiedMemory && card.vramUsedGB === null && (
          <div className="md-gpu-mem-note">实际占用需驱动或授权支持，不以系统内存使用量替代</div>
        )}
      </div>

      <div className="md-gpu-block">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[10px]" style={{ color: '#9CA3AF' }}>功耗</div>
            <div className="md-mono text-[13px] font-semibold" style={{ color: powerOver ? '#F59E0B' : 'var(--md-text)' }}>
              {powerText}
            </div>
          </div>
          <div>
            <div className="text-[10px]" style={{ color: '#9CA3AF' }}>温度</div>
            <div
              className="md-mono text-[13px] font-semibold"
              style={{ color: tempHot ? '#EF4444' : 'var(--md-text)', fontWeight: tempCritical ? 700 : 600 }}
            >
              {tempText}
            </div>
          </div>
        </div>
        {integrated && <div className="md-gpu-mem-note">核显不支持独立功耗/温度采集</div>}
      </div>

      {showSpark && (
        <div className="md-gpu-spark-block">
          <div className="md-gpu-spark-title">近 10 分钟利用率</div>
          {samples.length >= 2 ? (
            <UtilSparkline samples={samples} />
          ) : (
            <div className="md-gpu-spark-empty">暂无利用率数据</div>
          )}
        </div>
      )}
    </div>
  )
}

export interface GpuLoadColumnProps {
  info: GpuInfoResult | null
  history?: Record<number, GpuUtilSample[]>
  system?: SystemSnapshot | null
  onRetry: () => void
  onAuthorize?: () => void
  contentRef?: (el: HTMLDivElement | null) => void
}

export function GpuLoadColumn({ info, history, system, onRetry, onAuthorize, contentRef }: GpuLoadColumnProps) {
  const [activeIndex, setActiveIndex] = useState(0)
  const cards = info?.state === 'ok' ? info.cards : []
  const warningCount = cards.reduce((sum, c) => sum + warningItems(c), 0)

  useEffect(() => {
    if (activeIndex >= cards.length && cards.length > 0) setActiveIndex(0)
  }, [activeIndex, cards.length])

  const subHeader = cards.length >= 2 ? (
    <div className="md-gpu-tabs" role="tablist" aria-label="显卡选择">
      {cards.map((card, i) => (
        <button
          key={card.index}
          type="button"
          role="tab"
          aria-selected={activeIndex === i}
          className="md-gpu-tab"
          data-active={activeIndex === i ? 'true' : 'false'}
          onClick={() => setActiveIndex(i)}
        >
          <span>GPU {i}</span>
          {card.warning && <i className="md-gpu-warn-dot" aria-label="存在告警" />}
        </button>
      ))}
    </div>
  ) : undefined

  const selected = cards[Math.min(activeIndex, cards.length - 1)]

  return (
    <StatsColumn
      title="GPU 负载"
      actions={info && info.state === 'ok' ? (
        <span
          className="text-[11px] md-mono"
          style={{ color: warningCount > 0 ? '#F59E0B' : '#6B7280' }}
        >
          {warningCount > 0 ? `${warningCount} 项告警` : `${cards.length} 卡`}
        </span>
      ) : undefined}
      subHeader={subHeader}
      contentRef={contentRef}
    >
      <div className="md-gpu-fill">
        {!info || info.state === 'failed' ? (
          <div className="md-stats-empty">
            <Cpu size={28} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
            <div className="mt-2 text-[12px]" style={{ color: '#9CA3AF' }}>GPU 信息采集失败</div>
            <button type="button" className="md-text-btn mt-2" onClick={onRetry}>重试</button>
          </div>
        ) : info.state === 'no_gpu' || cards.length === 0 ? (
          <div className="md-stats-empty">
            <Cpu size={28} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
            <div className="mt-2 text-[12px]" style={{ color: '#6B7280' }}>未检测到独立显卡</div>
            <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>模型将以 CPU 模式运行</div>
          </div>
        ) : (
          <>
            <CardDetail card={selected} system={system} samples={history?.[selected.index] || []} />
            {selected?.needsAuth && (
              <div className="md-gpu-auth-hint">
                <span>完整指标需授权运行</span>
                <button type="button" className="md-text-btn" style={{ fontSize: 10 }} onClick={onAuthorize}>授权</button>
              </div>
            )}
          </>
        )}
      </div>
    </StatsColumn>
  )
}
