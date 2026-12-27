import { useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { AlertTriangle, ChevronDown, PlugZap } from 'lucide-react'
import { useConnectionRecords } from '../renderer/src/hooks/useConnectionRecords'
import type { UseConnectionRecordsReturn } from '../renderer/src/hooks/useConnectionRecords'
import type { CallerRecord, ConnectionRetention, HistoryConnectionRecord } from '../types'
import { StatsColumn } from './stats/StatsColumn'

const HISTORY_PREVIEW = 8
const PAGE_SIZE = 30
const LONG_CONNECTION_MS = 60 * 60 * 1000
const LONG_CONNECTION_TIP = '连接已持续超过 1 小时，若为异常占用可尝试重启调用方'
const ZOMBIE_TIP = '调用方进程已退出，连接未正常关闭，可重启服务清理'

function fullPathOf(r: CallerRecord): string | null {
  if (r.executablePath) return r.executablePath
  if (r.pid > 0) return `PID ${r.pid}`
  return null
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatDisconnectTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  const now = new Date()
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
  return sameDay
    ? `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
    : `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function MiddleEllipsis({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [maxChars, setMaxChars] = useState(30)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setMaxChars(Math.max(6, Math.floor((el.clientWidth - 4) / 6.6)))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const shown = text.length <= maxChars
    ? text
    : `${text.slice(0, Math.ceil((maxChars - 1) / 2))}…${text.slice(-Math.floor((maxChars - 1) / 2))}`

  return <div ref={ref} className="min-w-0 truncate">{shown}</div>
}

function sourceShort(r: CallerRecord): string {
  if (r.isLocal) return '本机'
  const host = r.sourceAddress.startsWith('[')
    ? r.sourceAddress.slice(1, r.sourceAddress.indexOf(']'))
    : r.sourceAddress.split(':')[0]
  const parts = host.split(/[.:]/)
  return parts[parts.length - 1] || '—'
}

function sourceTitle(r: CallerRecord): string {
  if (r.isLocal) return '本机'
  return r.sourceAddress.startsWith('[')
    ? r.sourceAddress.slice(1, r.sourceAddress.indexOf(']'))
    : r.sourceAddress.split(':').slice(0, -1).join(':')
}

function CallerCell({
  record,
  idle,
  showTip,
  hideTip,
}: {
  record: CallerRecord
  idle: boolean
  showTip: (e: MouseEvent<HTMLElement>, text: string) => void
  hideTip: () => void
}) {
  const fullPath = fullPathOf(record)
  const shownPath = record.processName === '未知进程' && record.pid > 0
    ? `PID ${record.pid}`
    : (fullPath || (record.pid === 0 ? `远端设备 ${record.sourceAddress}` : `PID ${record.pid}`))
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 leading-[16px]">
        <span
          className={idle ? 'md-state-ring' : 'md-state-dot'}
          style={idle ? undefined : { background: 'var(--md-accent)' }}
          aria-hidden="true"
        />
        <span
          className="truncate text-[12px] font-medium"
          style={{ color: idle ? 'var(--md-muted)' : 'var(--md-text)' }}
        >
          {record.processName}
        </span>
      </div>
      <div
        className="md-mono text-[10px] leading-[14px]"
        style={{ color: '#9CA3AF' }}
        onMouseEnter={(e) => showTip(e, fullPath || shownPath)}
        onMouseLeave={hideTip}
      >
        <MiddleEllipsis text={shownPath} />
      </div>
    </div>
  )
}

function WarningMark({
  tip,
  label,
  showTip,
  hideTip,
}: {
  tip: string
  label: string
  showTip: (e: MouseEvent<HTMLElement>, text: string) => void
  hideTip: () => void
}) {
  return (
    <span
      className="inline-flex flex-none items-center"
      aria-label={label}
      onMouseEnter={(e) => showTip(e, tip)}
      onMouseLeave={hideTip}
    >
      <AlertTriangle size={10} strokeWidth={2} color="#F59E0B" aria-hidden="true" />
    </span>
  )
}

function ActiveTable({
  rows,
  now,
  showTip,
  hideTip,
}: {
  rows: CallerRecord[]
  now: number
  showTip: (e: MouseEvent<HTMLElement>, text: string) => void
  hideTip: () => void
}) {
  return (
    <div className="md-conn-table">
      <div className="md-conn-head">
        <span>调用方</span>
        <span className="text-right">PID</span>
        <span>来源</span>
        <span className="text-right">时长</span>
      </div>
      <div className="md-conn-body">
        {rows.map((r) => {
          const isZombie = Boolean(r.isZombie)
          const elapsed = isZombie && Number.isFinite(r.zombieDuration)
            ? Number(r.zombieDuration)
            : Math.max(0, now - r.firstSeenAt)
          const isLong = !isZombie && elapsed > LONG_CONNECTION_MS
          const warnTip = isZombie ? ZOMBIE_TIP : isLong ? LONG_CONNECTION_TIP : null
          return (
            <div
              key={`a-${r.key}`}
              className={`md-conn-row md-conn-enter ${isZombie ? 'md-conn-zombie' : ''}`}
            >
              <CallerCell record={r} idle={false} showTip={showTip} hideTip={hideTip} />
              <div className="md-mono text-right text-[11px]" style={{ color: 'var(--md-muted)' }}>
                {r.pid > 0 ? r.pid : '—'}
              </div>
              <div className="md-mono truncate text-[11px]" style={{ color: 'var(--md-text)' }} title={sourceTitle(r)}>
                {sourceShort(r)}
              </div>
              <div className="md-conn-duration md-mono" style={{ color: 'var(--md-text)' }}>
                <span className="truncate">持续 {formatDuration(elapsed)}</span>
                {warnTip && (
                  <WarningMark
                    tip={warnTip}
                    label={isZombie ? '僵尸连接' : '长连接'}
                    showTip={showTip}
                    hideTip={hideTip}
                  />
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function HistoryTable({
  rows,
  showTip,
  hideTip,
}: {
  rows: HistoryConnectionRecord[]
  showTip: (e: MouseEvent<HTMLElement>, text: string) => void
  hideTip: () => void
}) {
  return (
    <div className="md-conn-table md-conn-history-table">
      <div className="md-conn-history-head">
        <span>断开时间</span>
        <span>调用方</span>
        <span className="text-right">PID</span>
        <span className="text-right">时长</span>
      </div>
      <div className="md-conn-body">
        {rows.map((r) => (
          <div key={r.id} className="md-conn-row md-conn-idle md-conn-history-row">
            <div className="md-mono truncate text-[10px]" style={{ color: 'var(--md-muted)' }}>
              {formatDisconnectTime(r.lastSeen)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium" style={{ color: 'var(--md-muted)' }}>
                {r.caller}
              </div>
              <div
                className="md-mono truncate text-[10px]"
                style={{ color: '#9CA3AF' }}
                onMouseEnter={(e) => showTip(e, r.exePath || (r.pid > 0 ? `PID ${r.pid}` : r.source))}
                onMouseLeave={hideTip}
              >
                <MiddleEllipsis text={r.exePath || (r.pid > 0 ? `PID ${r.pid}` : r.source)} />
              </div>
            </div>
            <div className="md-mono text-right text-[11px]" style={{ color: 'var(--md-muted)' }}>
              {r.pid > 0 ? r.pid : '—'}
            </div>
            <div className="md-conn-duration md-mono text-[10px]" style={{ color: 'var(--md-muted)' }}>
              <span className="truncate">{formatDuration(r.duration)}</span>
              {r.isZombie && (
                <WarningMark tip={ZOMBIE_TIP} label="僵尸连接" showTip={showTip} hideTip={hideTip} />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ActiveConnections({
  serviceRunning = true,
  visible = true,
  paused = false,
  connection,
  contentRef,
}: {
  serviceRunning?: boolean
  visible?: boolean
  paused?: boolean
  connection?: UseConnectionRecordsReturn
  contentRef?: (el: HTMLDivElement | null) => void
}) {
  const [historyExpanded, setHistoryExpanded] = useState(false)
  const [historyDrawer, setHistoryDrawer] = useState(false)
  const [rangeDays, setRangeDays] = useState<1 | 3 | 7>(7)
  const [callerFilter, setCallerFilter] = useState('全部')
  const [page, setPage] = useState(1)
  const [now, setNow] = useState(() => Date.now())
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null)
  const tipTimer = useRef<number | null>(null)

  const ownQuery = useConnectionRecords({
    visible: connection ? false : visible,
    paused: connection ? true : paused,
    enabled: !connection,
  })
  const query = connection ?? ownQuery

  const activeRows = query.data?.records ?? []
  const history = query.data?.history ?? []
  const retention: ConnectionRetention | undefined = query.data?.retention
  const retentionDays = retention?.retentionDays ?? 7
  const maxRecords = retention?.maxRecords ?? 500
  const historyTotal = retention?.total ?? history.length
  const capped = Boolean(retention?.capped)
  const activeCount = activeRows.length

  useEffect(() => {
    if (activeCount === 0) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [activeCount])

  useEffect(() => () => {
    if (tipTimer.current) window.clearTimeout(tipTimer.current)
  }, [])

  const showTip = (e: MouseEvent<HTMLElement>, text: string) => {
    if (tipTimer.current) window.clearTimeout(tipTimer.current)
    const rect = e.currentTarget.getBoundingClientRect()
    tipTimer.current = window.setTimeout(() => {
      setTip({ text, x: Math.max(8, Math.min(rect.left, window.innerWidth - 440)), y: rect.bottom + 6 })
    }, 300)
  }
  const hideTip = () => {
    if (tipTimer.current) window.clearTimeout(tipTimer.current)
    setTip(null)
  }

  const callerOptions = [...new Set(history.map((r) => r.caller))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const cutoff = Date.now() - rangeDays * 24 * 60 * 60 * 1000
  const filtered = history.filter((r) => r.lastSeen >= cutoff && (callerFilter === '全部' || r.caller === callerFilter))
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const stale = query.data?.ok === false
  const errorText = query.data?.error || '连接信息获取失败'

  return (
    <StatsColumn
      title="连接记录"
      contentRef={contentRef}
      actions={
        <>
          <span className="md-conn-badge md-mono" title="活跃 / 近 7 天历史连接数">
            {activeCount} 活跃 / {historyTotal} 历史
          </span>
          <button
            type="button"
            className="md-text-btn flex items-center gap-1"
            style={{ color: '#2563EB', fontSize: 11 }}
            onClick={() => setHistoryExpanded((prev) => !prev)}
            aria-expanded={historyExpanded}
          >
            <span>{historyExpanded ? '收起历史' : '展开历史'}</span>
            <ChevronDown size={10} style={{ transform: historyExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 150ms ease-out' }} />
          </button>
        </>
      }
      overlay={historyDrawer ? (
        <div className="md-column-drawer md-fade">
          <div className="md-column-drawer-head">
            <button type="button" className="md-text-btn" onClick={() => setHistoryDrawer(false)}>← 返回</button>
            <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>连接历史</span>
          </div>
          <div className="md-conn-filter-row">
            <select
              className="md-conn-select"
              aria-label="时间范围"
              value={rangeDays}
              onChange={(e) => { setRangeDays(Number(e.target.value) as 1 | 3 | 7); setPage(1) }}
            >
              <option value={1}>近 1 天</option>
              <option value={3}>近 3 天</option>
              <option value={7}>近 7 天</option>
            </select>
            <select
              className="md-conn-select"
              aria-label="调用方筛选"
              value={callerFilter}
              onChange={(e) => { setCallerFilter(e.target.value); setPage(1) }}
            >
              <option value="全部">全部调用方</option>
              {callerOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <div className="md-column-drawer-body">
            {paged.length === 0 ? (
              <div className="md-stats-empty">暂无历史记录</div>
            ) : (
              <HistoryTable rows={paged} showTip={showTip} hideTip={hideTip} />
            )}
          </div>
          <div className="md-column-drawer-foot md-conn-pager">
            <button
              type="button"
              className="md-text-btn"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >上一页</button>
            <span className="md-mono text-[11px]" style={{ color: 'var(--md-muted)' }}>
              共 {filtered.length} 条 · {safePage}/{pageCount}
            </span>
            <button
              type="button"
              className="md-text-btn"
              disabled={safePage >= pageCount}
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
            >下一页</button>
          </div>
        </div>
      ) : undefined}
    >
      {stale && (
        <div className="mb-3 flex items-center gap-1.5 text-[12px]" style={{ color: '#9CA3AF' }}>
          <span>{errorText}</span>
          <button type="button" className="md-text-btn" style={{ color: '#2563EB', fontSize: 11 }} onClick={() => void query.refresh()}>
            重试
          </button>
        </div>
      )}

      {!serviceRunning ? (
        <div className="md-stats-empty">
          <div className="text-[12px]" style={{ color: '#6B7280' }}>服务未运行</div>
          {historyTotal > 0 && (
            <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>
              近 {retentionDays} 天有 {historyTotal} 条历史连接
            </div>
          )}
        </div>
      ) : activeRows.length === 0 && !query.loading ? (
        <div className="md-stats-empty">
          <PlugZap size={28} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
          <div className="mt-2 text-[12px]" style={{ color: '#6B7280' }}>暂无活跃连接</div>
          {historyTotal > 0 && (
            <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>
              近 {retentionDays} 天有 {historyTotal} 条历史连接
            </div>
          )}
        </div>
      ) : (
        <div style={{ opacity: stale ? 0.55 : 1, transition: 'opacity 200ms ease-out' }}>
          {activeRows.length > 0 && (
            <ActiveTable rows={activeRows} now={now} showTip={showTip} hideTip={hideTip} />
          )}
        </div>
      )}

      <div className={`md-history-panel ${historyExpanded ? 'md-open' : ''}`} aria-hidden={!historyExpanded}>
        <div className="md-history-inner">
          <div className="md-conn-history-group">
            <div className="md-history-head">
              <span>历史连接</span>
              <span className="md-conn-history-stat">
                近 {retentionDays} 天 · {historyTotal} 条{capped ? ` · 已保留最近 ${maxRecords} 条` : ''}
              </span>
            </div>
            {history.length === 0 ? (
              <div className="py-3 text-[12px]" style={{ color: 'var(--md-muted)' }}>暂无历史记录</div>
            ) : (
              <>
                <HistoryTable rows={history.slice(0, HISTORY_PREVIEW)} showTip={showTip} hideTip={hideTip} />
                {history.length > HISTORY_PREVIEW && (
                  <button type="button" className="md-text-btn mt-2" style={{ color: '#2563EB', fontSize: 11 }} onClick={() => setHistoryDrawer(true)}>
                    查看更多
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {tip && (
        <div
          className="md-popover md-fade fixed z-[60] max-w-[min(420px,calc(100vw-16px))] px-3 py-2 md-mono text-[12px]"
          style={{ left: tip.x, top: tip.y, color: 'var(--md-text)', overflowWrap: 'anywhere', pointerEvents: 'none' }}
        >
          {tip.text}
        </div>
      )}
    </StatsColumn>
  )
}
