import { useCallback, useEffect, useRef, useState } from 'react'
import { Boxes } from 'lucide-react'
import type { ModelLoadState } from '../../renderer/src/hooks/useModelManagement'
import type { MergedModel, ModelPeriodMetrics, ModelUsageStats, RunningModel } from '../../types'
import { DeckModelCard, type DeckModelAction } from '../model/DeckModelCard'
import { WorkspaceShell } from './WorkspaceShell'

export interface ModelsWorkspaceProps {
  models: MergedModel[]
  runningModels: RunningModel[]
  loading: boolean
  error: string | null
  stale: boolean
  serviceRunning: boolean
  capabilitiesByModel: Record<string, string[]>
  loadStates: Record<string, ModelLoadState>
  statsByModel?: Record<string, ModelUsageStats>
  metricsByModel?: Record<string, ModelPeriodMetrics>
  loadedAtByModel?: Record<string, number>
  now?: number
  residentModels?: string[]
  removingModels?: string[]
  onRefresh: () => void
  onAction: (action: DeckModelAction) => void
  onBrowseLibrary: () => void
}

function ModelsEmptyState({ onBrowseLibrary }: { onBrowseLibrary: () => void }) {
  return (
    <div className="md-deck-empty" role="status">
      <Boxes size={32} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
      <div className="mt-3 text-[13px]" style={{ color: '#6B7280' }}>暂无本地模型</div>
      <button type="button" className="md-ws-text-btn mt-2" style={{ fontSize: 12 }} onClick={onBrowseLibrary}>
        前往模型库下载
      </button>
    </div>
  )
}

/** 右工作区（纯受控视图）：标题行固定，单列卡片列表区内部滚动 */
export function ModelsWorkspace({
  models,
  runningModels,
  loading,
  error,
  stale,
  serviceRunning,
  capabilitiesByModel,
  loadStates,
  statsByModel,
  metricsByModel,
  loadedAtByModel,
  now,
  residentModels = [],
  removingModels = [],
  onAction,
  onBrowseLibrary,
}: ModelsWorkspaceProps) {
  const showEmpty = serviceRunning && !loading && !error && models.length === 0
  const runningByName = new Map(runningModels.map((m) => [m.name, m]))
  const gridRef = useRef<HTMLDivElement>(null)
  const [scrollState, setScrollState] = useState({ scrollable: false, atBottom: true })

  const measure = useCallback(() => {
    const el = gridRef.current
    if (!el) { setScrollState({ scrollable: false, atBottom: true }); return }
    const scrollable = el.scrollHeight - el.clientHeight > 1
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
    setScrollState((prev) => (prev.scrollable === scrollable && prev.atBottom === atBottom
      ? prev
      : { scrollable, atBottom }))
  }, [])

  useEffect(() => {
    const el = gridRef.current
    if (!el) return
    let timer: number | null = null
    measure()
    const ro = new ResizeObserver(() => {
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(measure, 100)
    })
    ro.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => {
      if (timer) window.clearTimeout(timer)
      ro.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [measure, models.length, showEmpty, loading, error])

  const countMode = models.length === 1 ? '1' : models.length === 2 ? '2' : 'many'

  return (
    <WorkspaceShell
      title="本地模型"
      bodyClassName="md-workspace-body-fixed"
      action={
        <>
          <button type="button" className="md-ws-text-btn" style={{ fontSize: 12 }} disabled={!serviceRunning} onClick={onBrowseLibrary}>
            浏览模型库
          </button>
          <span className="md-ws-badge" style={{ fontSize: 11, color: '#6B7280' }}>
            {models.length} 个模型{scrollState.scrollable && <span style={{ fontSize: 10, color: '#9CA3AF' }}> · 可滚动</span>}
          </span>
        </>
      }
    >
      {!serviceRunning && (
        <div className="md-ws-warning" role="alert">服务未运行，无法获取模型信息</div>
      )}
      <div
        className="md-ws-body-inner"
        style={{
          opacity: serviceRunning ? 1 : 0.5,
          pointerEvents: serviceRunning ? 'auto' : 'none',
          transition: 'opacity 200ms ease-out',
        }}
      >
        <div className="md-deck-list-wrap">
          {showEmpty ? (
            <ModelsEmptyState onBrowseLibrary={onBrowseLibrary} />
          ) : loading && models.length === 0 ? (
            <div className="md-deck-empty text-[13px]" style={{ color: 'var(--md-muted)' }}>正在读取模型列表…</div>
          ) : error && models.length === 0 ? (
            <div className="md-deck-empty text-[13px]" style={{ color: 'var(--md-danger)' }}>{error}</div>
          ) : (
            <>
              <div
                ref={gridRef}
                className="md-deck-model-grid"
                data-count={countMode}
                style={{ opacity: stale ? 0.85 : 1 }}
              >
                {models.map((model) => (
                  <DeckModelCard
                    key={model.id}
                    model={model}
                    running={runningByName.get(model.id)}
                    capabilities={capabilitiesByModel[model.id]}
                    loadState={loadStates[model.id]}
                    fullRow={models.length === 1}
                    compact={models.length >= 2}
                    many={models.length >= 3}
                    stats={statsByModel?.[model.id] || null}
                    metrics7d={metricsByModel?.[model.id] ?? null}
                    loadedAt={loadedAtByModel?.[model.id] ?? null}
                    now={now}
                    resident={residentModels.includes(model.id)}
                    serviceRunning={serviceRunning}
                    removing={removingModels.includes(model.id)}
                    onAction={onAction}
                  />
                ))}
              </div>
              {scrollState.scrollable && (
                <div className="md-deck-fade" data-visible={!scrollState.atBottom ? 'true' : 'false'} aria-hidden="true" />
              )}
            </>
          )}
        </div>
      </div>
    </WorkspaceShell>
  )
}
