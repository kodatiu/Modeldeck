import { useState } from 'react'
import type { MouseEvent } from 'react'
import type { UsageGroupItem } from '../../types'
import { useDeckStore } from '../../store/useDeckStore'
import {
  DASH, PARSE_ERROR_LABEL, PARSE_ERROR_TIP, UNKNOWN_HISTORY_LABEL, UNKNOWN_HISTORY_NOTE,
  displayUsageModel, formatSpeed, formatTokens,
} from './format'

interface ModelUsageBarsProps {
  items: UsageGroupItem[]
  totalRequests: number
  deletedModels?: string[]
  onOpenDetails?: () => void
}

interface BarRow {
  name: string
  requests: number
  tokens: number | null
  avgSpeed: number | null
  cacheHitRate: number | null
  deleted: boolean
  mergedCount?: number
  color: string
  info?: string
  clickable: boolean
}

const TIP_W = 240
const TIP_H = 124

const BAR_COLORS = [
  'var(--md-model-bar-1)',
  'var(--md-model-bar-2)',
  'var(--md-model-bar-3)',
  'var(--md-model-bar-4)',
  'var(--md-model-bar-5)',
]

/** 按模型用量横向条形分布：降序排列、特殊条目末尾红色/灰色标注、点击定位模型卡片 */
export function ModelUsageBars({ items, totalRequests, deletedModels = [], onOpenDetails }: ModelUsageBarsProps) {
  const [tip, setTip] = useState<{ x: number; y: number; row: BarRow } | null>(null)
  const deletedSet = new Set(deletedModels)
  const valid = items.filter((i) => i.requests > 0)
  const total = totalRequests > 0 ? totalRequests : valid.reduce((s, i) => s + i.requests, 0)

  const normal = valid
    .filter((i) => displayUsageModel(i.name) !== PARSE_ERROR_LABEL && displayUsageModel(i.name) !== UNKNOWN_HISTORY_LABEL)
    .sort((a, b) => b.requests - a.requests || (b.tokens || 0) - (a.tokens || 0))
  const unknown = valid.find((i) => displayUsageModel(i.name) === UNKNOWN_HISTORY_LABEL)
  const parseError = valid.find((i) => displayUsageModel(i.name) === PARSE_ERROR_LABEL)

  const rows: BarRow[] = normal.slice(0, 5).map((item, idx) => ({
    name: displayUsageModel(item.name),
    requests: item.requests,
    tokens: item.tokens,
    avgSpeed: item.avgSpeed,
    cacheHitRate: item.cacheHitRate,
    deleted: deletedSet.has(item.name),
    color: deletedSet.has(item.name) ? 'var(--md-model-bar-deleted)' : BAR_COLORS[idx],
    clickable: true,
  }))
  if (normal.length > 5) {
    const rest = normal.slice(5)
    rows.push({
      name: `其他 ${rest.length} 个模型`,
      requests: rest.reduce((s, i) => s + i.requests, 0),
      tokens: rest.reduce<number | null>((s, i) => (i.tokens === null ? s : (s || 0) + i.tokens), null),
      avgSpeed: null,
      cacheHitRate: null,
      deleted: false,
      mergedCount: rest.length,
      color: 'var(--md-model-bar-other)',
      clickable: false,
    })
  }
  if (unknown) {
    rows.push({
      name: UNKNOWN_HISTORY_LABEL,
      requests: unknown.requests,
      tokens: unknown.tokens,
      avgSpeed: unknown.avgSpeed,
      cacheHitRate: unknown.cacheHitRate,
      deleted: false,
      color: 'var(--md-model-bar-unknown)',
      info: UNKNOWN_HISTORY_NOTE,
      clickable: false,
    })
  }
  if (parseError) {
    rows.push({
      name: PARSE_ERROR_LABEL,
      requests: parseError.requests,
      tokens: parseError.tokens,
      avgSpeed: parseError.avgSpeed,
      cacheHitRate: parseError.cacheHitRate,
      deleted: false,
      color: 'var(--md-model-bar-error)',
      info: PARSE_ERROR_TIP,
      clickable: false,
    })
  }

  const onMove = (e: MouseEvent<HTMLDivElement>, row: BarRow) => {
    const x = e.clientX + 12 + TIP_W > window.innerWidth ? e.clientX - TIP_W - 12 : e.clientX + 12
    const y = e.clientY + 12 + TIP_H > window.innerHeight ? e.clientY - TIP_H - 12 : e.clientY + 12
    setTip({ x: Math.max(4, x), y: Math.max(4, y), row })
  }

  const onClick = (row: BarRow) => {
    if (row.info && onOpenDetails) { onOpenDetails(); return }
    if (row.clickable) useDeckStore.getState().focusModelCard(row.name)
  }

  const pct = (v: number) => total > 0 ? `${Math.round((v / total) * 100)}%` : '0%'

  return (
    <div className="md-model-usage">
      <div className="md-model-usage-title">按模型用量</div>
      {rows.length === 0 ? (
        <div className="md-model-usage-empty">暂无用量数据</div>
      ) : (
        <div className="md-model-usage-list">
          {rows.map((row) => {
            const ratio = total > 0 ? (row.requests / total) * 100 : 0
            return (
              <div
                key={row.name}
                className="md-model-usage-row"
                data-clickable={row.clickable || Boolean(row.info && onOpenDetails) ? 'true' : 'false'}
                data-special={row.info ? 'true' : 'false'}
                title={row.info || row.name}
                onMouseMove={(e) => onMove(e, row)}
                onMouseLeave={() => setTip(null)}
                onClick={() => onClick(row)}
              >
                <div className="md-model-usage-name">
                  <span className="truncate">{row.name}</span>
                  {row.deleted && <span className="md-model-usage-deleted">已删除</span>}
                  {row.name === PARSE_ERROR_LABEL && (
                    <span className="md-model-usage-info" title={row.info}>ⓘ</span>
                  )}
                </div>
                <div className="md-model-usage-track">
                  <div
                    className="md-model-usage-fill"
                    style={{ width: `${ratio}%`, minWidth: row.requests > 0 ? 4 : 0, background: row.color }}
                  />
                </div>
                <div className="md-model-usage-num md-mono">
                  {row.requests} 次 / {formatTokens(row.tokens)} token
                </div>
              </div>
            )
          })}
        </div>
      )}
      {tip && (
        <div className="md-chart-tip md-chart-tip-follow" style={{ left: tip.x, top: tip.y }}>
          <div className="md-chart-tip-title">{tip.row.name}</div>
          {tip.row.info && <div className="md-chart-tip-note">{tip.row.info}</div>}
          <div className="md-chart-tip-line">
            请求次数：{tip.row.requests} 次（{pct(tip.row.requests)}）
          </div>
          <div className="md-chart-tip-line">
            总 Token：{formatTokens(tip.row.tokens)}（{pct(tip.row.tokens || 0)}）
          </div>
          <div className="md-chart-tip-line">平均速度：{formatSpeed(tip.row.avgSpeed)}</div>
          <div className="md-chart-tip-line">
            缓存命中：{tip.row.cacheHitRate === null || !Number.isFinite(tip.row.cacheHitRate)
              ? DASH : `${Math.round(tip.row.cacheHitRate)}%`}
          </div>
        </div>
      )}
    </div>
  )
}
