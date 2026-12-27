import type { ModelMeasureView } from '../../renderer/src/hooks/useModelMeasure'
import type { MergedModel } from '../../types'
import { EmptyState, ErrorState, LoadingState } from '../States'
import { ModelCard, type ModelAction } from './ModelCard'

export interface ModelListProps {
  models: MergedModel[]
  loading: boolean
  error?: string | null
  stale?: boolean
  onRetry?: () => void
  /** 统一动作回调，由调度层透传处理函数 */
  onAction: (action: ModelAction) => void
  measureView?: (model: MergedModel) => ModelMeasureView
  measureNow?: number
  showUsageBar?: boolean
  layout?: 'grid' | 'stack'
  variant?: 'default' | 'plain'
}

/** 完全受控的模型列表：网格/纵向堆叠 + 加载骨架 + 错误/空状态 */
export function ModelList({
  models,
  loading,
  error = null,
  stale = false,
  onRetry,
  onAction,
  measureView,
  measureNow,
  showUsageBar = false,
  layout = 'grid',
  variant = 'default',
}: ModelListProps) {
  const hasData = models.length > 0

  if (loading && !hasData) return <LoadingState />
  if (error && !hasData) {
    return <ErrorState message={error} onRetry={() => onRetry?.()} />
  }
  if (!hasData) return <EmptyState />

  return (
    <div className={layout === 'stack' ? 'md-model-stack' : 'grid grid-cols-1 gap-4 lg:grid-cols-2'}>
      {models.map((model) => (
        <ModelCard
          key={model.id}
          model={model}
          stale={stale}
          onAction={onAction}
          measure={measureView ? measureView(model) : undefined}
          now={measureNow}
          showUsageBar={showUsageBar}
          variant={variant}
        />
      ))}
    </div>
  )
}
