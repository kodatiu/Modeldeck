import { useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { RunningModel } from '../../types'
import type { UseUsageStatsReturn } from '../../renderer/src/hooks/useUsageStats'
import { RunningModelsSection } from './RunningModelsSection'
import { StatsColumn } from './StatsColumn'
import { formatTokens, middleEllipsis } from './format'

const MAX_ITEMS = 5

function GroupName({ name, deleted = false }: { name: string; deleted?: boolean }) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null)
  const timer = useRef<number | null>(null)
  const show = (e: MouseEvent<HTMLSpanElement>) => {
    if (timer.current) window.clearTimeout(timer.current)
    const r = e.currentTarget.getBoundingClientRect()
    timer.current = window.setTimeout(() => {
      setTip({ x: Math.min(r.left, window.innerWidth - 420), y: r.bottom + 6 })
    }, 300)
  }
  const hide = () => {
    if (timer.current) window.clearTimeout(timer.current)
    setTip(null)
  }
  return (
    <>
      <span
        className="block truncate text-[11px]"
        style={{ color: 'var(--md-text)' }}
        title={name}
        onMouseEnter={show}
        onMouseLeave={hide}
      >
        {middleEllipsis(name, 12)}
        {deleted && <span style={{ fontSize: 11, color: '#9CA3AF', marginLeft: 4 }}>已删除</span>}
      </span>
      {tip && (
        <span
          className="md-popover md-fade fixed z-[60] max-w-[min(400px,calc(100vw-24px))] px-2 py-1 text-[11px] break-all"
          style={{ left: Math.max(8, tip.x), top: tip.y, color: 'var(--md-text)' }}
        >
          {name}
        </span>
      )}
    </>
  )
}

export interface GroupStatsColumnProps {
  stats: UseUsageStatsReturn
  runningModels: RunningModel[]
}

export function GroupStatsColumn({ stats, runningModels }: GroupStatsColumnProps) {
  const { groupBy, setGroupBy, groupStats, status, loading } = stats
  const noSource = status !== null && !status.hasSource
  const items = groupStats?.items || []
  const deletedModels = groupStats?.deletedModels ?? []
  const shown = items.slice(0, MAX_ITEMS)
  const otherCount = Math.max(0, items.length - MAX_ITEMS)
  const maxTokens = Math.max(1, ...shown.map((i) => i.tokens || 0))

  return (
    <StatsColumn
      title="消耗分布"
      actions={
        <div className="md-seg" role="group" aria-label="分组维度">
          {([['model', '按模型'], ['caller', '按调用方']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className="md-seg-item"
              data-active={groupBy === key ? 'true' : 'false'}
              onClick={() => setGroupBy(key)}
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 200ms ease-out' }}>
        {noSource || items.length === 0 ? (
          <div className="md-group-empty">暂无数据</div>
        ) : (
          <div className="md-group-list">
            {shown.map((item) => (
              <div key={item.name} className="md-group-row">
                <div className="md-group-name"><GroupName name={item.name} deleted={groupBy === 'model' && deletedModels.includes(item.name)} /></div>
                <div className="md-group-track">
                  <div
                    className="md-group-fill"
                    style={{ width: `${Math.max(0, Math.min(100, ((item.tokens || 0) / maxTokens) * 100))}%` }}
                  />
                </div>
                <div className="md-group-value md-mono">
                  {item.requests} 次 · {formatTokens(item.tokens)}
                </div>
              </div>
            ))}
            {otherCount > 0 && (
              <div className="md-group-other">其他 {otherCount} 项</div>
            )}
          </div>
        )}
        <div className="md-group-summary">
          <span>合计</span>
          <span className="md-mono" style={{ fontWeight: 500 }}>
            {groupStats?.totalRequests ?? 0} 次 · {formatTokens(groupStats?.totalTokens)} tokens
          </span>
        </div>
      </div>
      <RunningModelsSection models={runningModels} />
    </StatsColumn>
  )
}
