import { useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { RunningModel } from '../../types'
import { DASH, middleEllipsis } from './format'

function SplitTag({ gpuPercent, raw }: { gpuPercent: number | null; raw: string | null }) {
  if (gpuPercent === null) {
    return <span className="md-run-tag" data-tone="gpu" title={raw || undefined}>{DASH}</span>
  }
  const gpu = Math.round(gpuPercent)
  if (gpu >= 100) {
    return <span className="md-run-tag" data-tone="gpu" title={raw || '100% GPU'}>100% GPU</span>
  }
  if (gpu <= 0) {
    return <span className="md-run-tag" data-tone="cpu" title={raw || '100% CPU'}>100% CPU</span>
  }
  return <span className="md-run-tag" data-tone="mixed" title={raw || `${gpu}% GPU`}>{gpu}% CPU/GPU</span>
}

function ModelName({ name }: { name: string }) {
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
      <span className="truncate text-[11px] font-medium" style={{ color: 'var(--md-text)' }} title={name} onMouseEnter={show} onMouseLeave={hide}>
        {middleEllipsis(name, 14)}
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

/** 卸载倒计时：不足 1 小时为「MM:SS」（分钟补零），超过 1 小时为「H:MM:SS」 */
export function formatUnloadCountdown(seconds: number): string {
  const sec = Math.max(0, Math.floor(seconds))
  const pad = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h > 0 ? `剩余 ${h}:${pad(m)}:${pad(s)}` : `剩余 ${pad(m)}:${pad(s)}`
}

function Countdown({ model }: { model: RunningModel }) {
  if (model.untilSeconds === null) {
    return <span className="md-mono text-[11px]" style={{ color: '#9CA3AF' }} title={model.untilLabel || undefined}>常驻</span>
  }
  const sec = Math.max(0, model.untilSeconds)
  return (
    <span
      className="md-mono text-[11px]"
      style={{ color: sec < 60 ? '#F59E0B' : '#6B7280' }}
      title={model.untilLabel || undefined}
    >
      {formatUnloadCountdown(sec)}
    </span>
  )
}

export function RunningModelsSection({ models }: { models: RunningModel[] }) {
  return (
    <div className="md-run-section">
      <div className="md-run-title">运行中模型</div>
      {models.length === 0 ? (
        <div className="md-run-empty">暂无加载中的模型</div>
      ) : (
        <div className="md-run-list">
          {models.map((m) => (
            <div key={`${m.name}-${m.id || ''}`} className="md-run-row">
              <div className="md-run-name">
                {m.gpuPercent !== null && m.gpuPercent < 100 && <i className="md-run-dot" aria-label="存在 CPU 分流" />}
                <ModelName name={m.name} />
              </div>
              <div className="md-run-tag-cell">
                <SplitTag gpuPercent={m.gpuPercent} raw={m.processorRaw} />
              </div>
              <div className="md-run-countdown">
                <Countdown model={m} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
