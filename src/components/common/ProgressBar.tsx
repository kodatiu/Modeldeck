export interface ProgressBarProps {
  /** 0-100 的百分比；null 时显示空轨道 */
  value: number | null
  /** 填充色，遵循设计基线默认唯一强调色 */
  color?: string
  className?: string
  ariaLabel?: string
}

/** 完全受控的进度条基础组件 */
export function ProgressBar({
  value,
  color = 'var(--md-accent)',
  className = '',
  ariaLabel,
}: ProgressBarProps) {
  const pct = value === null || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(100, value))
  return (
    <div
      className={`h-1.5 w-full overflow-hidden rounded-full ${className}`.trim()}
      style={{ background: 'var(--md-bg)' }}
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-full"
        style={{
          width: `${pct}%`,
          background: color,
          transition: 'width 200ms ease-out, background-color 200ms ease-out',
        }}
      />
    </div>
  )
}
