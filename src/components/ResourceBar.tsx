import { AlertTriangle } from 'lucide-react'
import { DASH, gb, num1, percent } from '../api/format'
import type { SystemSnapshot } from '../types'

interface ResourceBarProps {
  system?: SystemSnapshot
  stale: boolean
}

/** 上下行独立换算：< 1 KB/s 显示 0.0 KB/s，≥ 1024 KB/s 自动转 MB/s，不显示「-」 */
function formatBps(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH
  const kb = Math.max(0, v) / 1024
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB/s`
  return `${kb.toFixed(1)} KB/s`
}

const NET_FAIL_HINT = '网络计数器采集失败，请以管理员身份运行或检查性能计数器'

const NET_REF_BPS = 10 * 1024 * 1024

export function ResourceBar({ system, stale }: ResourceBarProps) {
  const total = system?.totalMemGB ?? null
  const used = system?.usedMemGB ?? null
  const ratio = total && used !== null ? Math.max(0, Math.min(1, used / total)) : 0
  const rx = system?.netRxBps ?? null
  const tx = system?.netTxBps ?? null
  const netFailed = Boolean(system?.netFailed)
  const lastRx = system?.netLastRxBps ?? null
  const lastTx = system?.netLastTxBps ?? null
  const netRatio = !netFailed && rx !== null && tx !== null
    ? Math.max(0, Math.min(1, Math.max(rx, tx) / NET_REF_BPS))
    : 0

  return (
    <section className="w-full" data-net-failed={netFailed ? 'true' : 'false'} style={{ opacity: stale ? 0.6 : 1 }}>
      <div className="grid h-full grid-cols-1 items-center gap-4 md:grid-cols-3 md:gap-6">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium" style={{ color: 'var(--md-muted)', fontSize: 10 }}>CPU 利用率</span>
            <span className="md-mono text-[12px] font-semibold" style={{ color: 'var(--md-text)' }}>{percent(system?.cpuPercent)}</span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-[2px]" style={{ background: 'var(--md-track)' }}>
            <div
              className="h-full rounded-[2px]"
              style={{
                width: `${system?.cpuPercent !== null && system?.cpuPercent !== undefined ? system.cpuPercent : 0}%`,
                background: 'var(--md-neutral)',
                transition: 'width 200ms ease-out',
              }}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium" style={{ color: 'var(--md-muted)', fontSize: 10 }}>统一内存</span>
            <span className="md-mono text-[12px] font-semibold" style={{ color: 'var(--md-text)' }}>
              {used !== null ? `${num1(used)} / ${gb(total)}` : DASH}
            </span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-[2px]" style={{ background: 'var(--md-track)' }}>
            <div
              className="h-full rounded-[2px]"
              style={{ width: `${ratio * 100}%`, background: 'var(--md-mem-fill)', transition: 'width 200ms ease-out' }}
            />
          </div>
          <div className="md-mono text-[10px]" style={{ color: (total !== null && used !== null && total - used < 2) ? '#F59E0B' : 'var(--md-muted)' }}>
            剩余 {used !== null && total !== null ? gb(Math.max(0, total - used)) : DASH}
          </div>
        </div>

        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium" style={{ color: 'var(--md-muted)', fontSize: 10 }}>网络吞吐</span>
            <span className="flex min-w-0 items-center gap-1 md-mono text-[12px] font-semibold" style={{ color: 'var(--md-text)' }}>
              <span className="truncate">{netFailed ? `↓ ${DASH} · ↑ ${DASH}` : `↓ ${formatBps(rx)} · ↑ ${formatBps(tx)}`}</span>
              {netFailed && (
                <span className="md-net-warn" data-tip="数据可能已过期" title="数据可能已过期" aria-label="数据可能已过期">
                  <AlertTriangle size={10} strokeWidth={2} color="#F59E0B" aria-hidden="true" />
                </span>
              )}
            </span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-[2px]" style={{ background: 'var(--md-track)' }}>
            <div
              className="h-full rounded-[2px]"
              style={{ width: `${netRatio * 100}%`, background: 'var(--md-accent)', transition: 'width 200ms ease-out' }}
            />
          </div>
          {netFailed && (
            <>
              {lastRx !== null && lastTx !== null && (
                <div className="md-net-last md-mono" title={`上次成功 ↓ ${formatBps(lastRx)} · ↑ ${formatBps(lastTx)}`}>
                  上次成功 ↓ {formatBps(lastRx)} · ↑ {formatBps(lastTx)}
                </div>
              )}
              <div className="md-net-hint" title={NET_FAIL_HINT}>{NET_FAIL_HINT}</div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
