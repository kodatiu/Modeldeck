import type { RunningModel, SystemSnapshot } from '../../types'
import type { UseGpuInfoReturn } from '../../renderer/src/hooks/useGpuInfo'
import type { UseUsageStatsReturn } from '../../renderer/src/hooks/useUsageStats'
import type { UseConnectionRecordsReturn } from '../../renderer/src/hooks/useConnectionRecords'
import { ActiveConnections } from '../ActiveConnections'
import { GpuLoadColumn } from './GpuLoadColumn'
import { GroupStatsColumn } from './GroupStatsColumn'
import { UsageStatsColumn } from './UsageStatsColumn'

export interface StatsGridProps {
  stats: UseUsageStatsReturn
  gpu: UseGpuInfoReturn
  runningModels: RunningModel[]
  system?: SystemSnapshot | null
  pollEnabled: boolean
  visible: boolean
  serviceRunning: boolean
  /** GPU / 连接栏可见性由独立 Observer 跟踪 */
  setGpuElement: (el: HTMLDivElement | null) => void
  setConnectionElement: (el: HTMLDivElement | null) => void
  setGridElement: (el: HTMLDivElement | null) => void
  connection: UseConnectionRecordsReturn
  onGpuAuthorize?: () => void
  disabled?: boolean
  disabledMessage?: string
}

/** 第二段：四栏并列（用量统计 / GPU 负载 / 连接记录 / 消耗分布），等高且容器样式完全一致 */
export function StatsGrid({
  stats,
  gpu,
  runningModels,
  system,
  pollEnabled,
  visible,
  serviceRunning,
  setGpuElement,
  setConnectionElement,
  setGridElement,
  connection,
  onGpuAuthorize,
  disabled = false,
  disabledMessage = '需先安装并启动 Ollama',
}: StatsGridProps) {
  return (
    <div className="md-stats-grid-wrap">
    <div ref={setGridElement} className="md-stats-grid" style={disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined}>
      <UsageStatsColumn stats={stats} />
      <GpuLoadColumn
        info={gpu.info}
        history={gpu.history}
        system={system}
        onRetry={() => void gpu.retry()}
        onAuthorize={onGpuAuthorize}
        contentRef={setGpuElement}
      />
      <ActiveConnections
        visible={visible}
        paused={!pollEnabled}
        serviceRunning={serviceRunning}
        connection={connection}
        contentRef={setConnectionElement}
      />
      <GroupStatsColumn stats={stats} runningModels={runningModels} />
    </div>
    {disabled && (
      <div className="md-stats-disabled-mask" role="status">{disabledMessage}</div>
    )}
    </div>
  )
}
