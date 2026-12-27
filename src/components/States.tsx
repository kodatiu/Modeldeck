import { useEffect, useState } from 'react'
import { DASH, gb } from '../api/format'
import type { Toast, UnloadConfirm } from '../store/useDeckStore'

export function LoadingState() {
  return (
    <div className="md-card p-5" role="status" aria-live="polite">
      <div className="md-breathe text-[13px]" style={{ color: 'var(--md-muted)' }}>正在读取模型状态…</div>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-10 rounded-md" style={{ background: 'var(--md-bg)' }} />
        ))}
      </div>
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="md-card p-5 md-fade" role="alert">
      <div className="text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>无法读取模型数据</div>
      <p className="mt-2 text-[13px]" style={{ color: 'var(--md-muted)' }}>{message}</p>
      <p className="mt-2 text-[12px]" style={{ color: 'var(--md-muted)' }}>已保留上一次数值，恢复连接后会自动刷新。</p>
      <button type="button" className="md-control mt-4" onClick={onRetry}>重试</button>
    </div>
  )
}

export function EmptyState() {
  return (
    <div className="md-card p-5 md-fade">
      <div className="text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>没有发现本地模型</div>
      <p className="mt-2 text-[13px]" style={{ color: 'var(--md-muted)' }}>
        请确认 Ollama 已启动，并通过 <span className="md-mono">ollama list</span> 导入至少一个模型。
      </p>
    </div>
  )
}

export function ConfirmUnloadDialog({
  target,
  onCancel,
  onConfirm,
}: {
  target: UnloadConfirm
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.28)' }}>
      <div className="md-popover md-fade w-full max-w-[360px] p-5" role="dialog" aria-modal="true">
        <h3 className="text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>确认卸载模型</h3>
        <p className="mt-3 text-[13px] leading-relaxed" style={{ color: 'var(--md-muted)' }}>
          卸载 <span className="md-mono" style={{ color: 'var(--md-text)' }}>{target.modelId}</span> 将释放约{' '}
          <span className="md-mono" style={{ color: 'var(--md-text)' }}>{gb(target.memoryGB)}</span> 内存/显存，并中断正在进行的请求。
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="md-control" onClick={onCancel}>取消</button>
          <button
            type="button"
            className="md-small px-3 py-1.5 text-[12px] font-medium text-white"
            style={{ background: 'var(--md-danger)', border: 'none', cursor: 'pointer' }}
            onClick={onConfirm}
          >
            确认卸载
          </button>
        </div>
      </div>
    </div>
  )
}

/** 右上角 Toast 栈：320px / 三色 / 最多 3 条 / 4s 自动消失 */
export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: Toast[]
  onDismiss: (id: number) => void
}) {
  return (
    <div className="md-toast-stack" role="status" aria-live="polite">
      {toasts.slice(0, 3).map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  )
}

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: Toast
  onDismiss: (id: number) => void
}) {
  const [exiting, setExiting] = useState(false)
  useEffect(() => {
    const ttl = toast.tone === 'delete-success' ? 3000 : toast.tone === 'delete-error' ? 5000 : 4000
    const hide = window.setTimeout(() => setExiting(true), ttl)
    const remove = window.setTimeout(() => onDismiss(toast.id), ttl + 200)
    return () => { window.clearTimeout(hide); window.clearTimeout(remove) }
  }, [toast.id, toast.tone, onDismiss])

  return (
    <div
      className={`md-toast ${exiting ? 'md-toast-exit' : ''}`}
      data-tone={toast.tone}
      style={{ borderLeftColor: TOAST_ACCENT[toast.tone], background: TOAST_BG[toast.tone], color: TOAST_TEXT[toast.tone] }}
    >
      {toast.text}
    </div>
  )
}

const TOAST_BG = { success: '#ECFDF5', warning: '#FFFBEB', error: '#FEF2F2', 'delete-success': '#22C55E', 'delete-error': '#EF4444' }
const TOAST_ACCENT = { success: '#10B981', warning: '#F59E0B', error: '#EF4444', 'delete-success': '#22C55E', 'delete-error': '#EF4444' }
const TOAST_TEXT = { success: '#065F46', warning: '#92400E', error: '#991B1B', 'delete-success': '#FFFFFF', 'delete-error': '#FFFFFF' }

export { DASH }
