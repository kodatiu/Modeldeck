export interface SwitchProps {
  checked: boolean
  disabled?: boolean
  ariaLabel: string
  onChange: () => void
  size?: 'sm' | 'md' | 'ws'
}

/** 完全受控的通用开关组件，28×16（sm）与 40×22（md）两档 */
export function Switch({ checked, disabled, ariaLabel, onChange, size = 'md' }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
      className={`md-switch-track md-switch-${size} cursor-pointer border-0 p-0 focus:outline-none`}
      data-on={checked ? 'true' : 'false'}
      style={{ opacity: disabled ? 0.6 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}
    >
      <span className="md-switch-thumb" />
    </button>
  )
}
