import type { ModelStatus } from '../types'

const LABELS: Record<ModelStatus, string> = {
  running: '运行中',
  loaded: '已加载待命',
  unloaded: '未加载',
  loading: '加载中',
  unloading: '卸载中',
  stop_failed: '停止失败',
}

export function StatusBadge({ status }: { status: ModelStatus }) {
  const color = status === 'running'
    ? 'var(--md-accent)'
    : status === 'stop_failed'
      ? 'var(--md-danger)'
      : 'var(--md-neutral)'
  const isLoading = status === 'loading' || status === 'unloading'

  return (
    <span
      className={`md-fade md-small inline-flex items-center gap-1.5 px-2 py-1 text-[12px] font-medium ${isLoading ? 'md-breathe' : ''}`}
      style={{ color, border: `1px solid ${color}40`, background: `${color}0D` }}
    >
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: color }} />
      {LABELS[status]}
    </span>
  )
}
