import { useState } from 'react'
import { BarChart3 } from 'lucide-react'
import type { UsageUnit } from '../../types'
import type { UseUsageStatsReturn } from '../../renderer/src/hooks/useUsageStats'
import { StatsColumn } from './StatsColumn'
import { fmtTtftSeconds, UsageChart } from './UsageChart'
import { DASH, formatSpeed, formatTokens, formatTime } from './format'

/** 缓存命中率低于该阈值时以琥珀色提示；无有效样本时为 null 并显示「—」 */
const CACHE_HIT_WARN_THRESHOLD = 20

const RANGE_OPTIONS: Record<UsageUnit, { value: number; label: string }[]> = {
  hour: [
    { value: 1, label: '近 1 时' },
    { value: 6, label: '近 6 时' },
    { value: 12, label: '近 12 时' },
    { value: 24, label: '近 24 时' },
  ],
  day: [
    { value: 3, label: '近 3 天' },
    { value: 7, label: '近 7 天' },
    { value: 14, label: '近 14 天' },
    { value: 30, label: '近 30 天' },
  ],
}

function OverviewCell({ label, value, small = false, color, tip }: { label: string; value: string; small?: boolean; color?: string; tip?: string }) {
  return (
    <div className="min-w-0">
      <div className="md-usage-overview-label">{label}</div>
      <div
        className="md-usage-overview-value md-mono"
        style={{ fontSize: small ? 12 : 15, ...(color ? { color } : {}) }}
        title={tip || value}
      >
        {value}
      </div>
    </div>
  )
}

export function UsageStatsColumn({ stats }: { stats: UseUsageStatsReturn }) {
  const [drawer, setDrawer] = useState(false)
  const [pathError, setPathError] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const { range, setUnit, setRangeValue, status, summary, records, page, setPage, setDrawerOpen, setLogPath, openLogDir, exportCsv, loading } = stats
  const noSource = status !== null && !status.hasSource
  const hasData = Boolean(summary && summary.requestCount > 0)
  const successCount = summary?.successCount ?? 0
  const truncatedCount = summary?.truncatedCount ?? 0
  const failedCount = summary?.failedCount ?? 0
  const cacheHit = summary?.cacheHitRate ?? null

  const handleSetLogPath = async () => {
    setPathError(null)
    const res = await setLogPath()
    if (!res.ok && res.error !== '已取消选择') setPathError(res.error || '设置日志路径失败')
  }

  const actions = (
    <>
      <div className="md-seg" role="group" aria-label="时间粒度">
        {(['hour', 'day'] as UsageUnit[]).map((u) => (
          <button
            key={u}
            type="button"
            className="md-seg-item"
            data-active={range.unit === u ? 'true' : 'false'}
            onClick={() => setUnit(u)}
          >
            {u === 'hour' ? '时' : '天'}
          </button>
        ))}
      </div>
      <select
        className="md-usage-select md-mono"
        aria-label="统计范围"
        value={range.value}
        onChange={(e) => setRangeValue(Number(e.target.value))}
      >
        {RANGE_OPTIONS[range.unit].map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </>
  )

  return (
    <StatsColumn
      title="用量统计"
      actions={actions}
      overlay={drawer ? (
        <div className="md-column-drawer md-fade">
          <div className="md-column-drawer-head">
            <button type="button" className="md-text-btn" onClick={() => { setDrawer(false); setDrawerOpen(false) }}>← 返回</button>
            <span className="text-[12px]" style={{ color: 'var(--md-muted)' }}>用量明细</span>
          </div>
          <div className="md-column-drawer-body">
            {!records || records.records.length === 0 ? (
              <div className="md-stats-empty">暂无明细</div>
            ) : (
              <div className="md-usage-detail-table">
                <div className="md-usage-detail-head">
                  <span>时间</span>
                  <span>模型</span>
                  <span className="text-right">输出 Token</span>
                  <span className="text-right">首字延迟</span>
                  <span className="text-right">速度</span>
                </div>
                {records.records.map((r) => (
                  <div key={r.id} className="md-usage-detail-row">
                    <span className="md-mono truncate" title={formatTime(r.at)}>{formatTime(r.at)}</span>
                    <span className="truncate" title={r.model || '未知模型'}>{r.model || '未知模型'}</span>
                    <span className="md-mono text-right">{r.outputTokens === null ? DASH : r.outputTokens}</span>
                    <span className="md-mono text-right">{fmtTtftSeconds(r.ttftMs)}</span>
                    <span className="md-mono text-right">{formatSpeed(r.speed)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="md-column-drawer-foot">
            <span className="md-mono text-[11px]" style={{ color: 'var(--md-muted)' }}>共 {records?.total ?? 0} 条</span>
            <div className="flex items-center gap-3">
              <button type="button" className="md-text-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
              <button
                type="button"
                className="md-text-btn"
                disabled={!records || page * 30 >= records.total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          </div>
        </div>
      ) : undefined}
      footer={
        <div className="md-usage-footer">
          <div className="md-usage-result-line md-mono">
            <span>成功 {successCount} · </span>
            <span style={{ color: truncatedCount > 0 ? '#F59E0B' : undefined }}>截断 {truncatedCount}</span>
            <span> · </span>
            <span style={{ color: failedCount > 0 ? '#EF4444' : undefined }}>失败 {failedCount}</span>
          </div>
          <div className="flex items-center gap-[10px]">
            <button
              type="button"
              className="md-text-btn"
              disabled={noSource || !hasData}
              onClick={() => { setDrawer(true); setDrawerOpen(true) }}
            >
              查看明细
            </button>
            <button
              type="button"
              className="md-text-btn"
              disabled={noSource || !hasData}
              onClick={() => {
                setExportError(null)
                void exportCsv().then((r) => { if (!r.ok) setExportError(r.error || '导出失败') })
              }}
            >
              导出 CSV
            </button>
          </div>
        </div>
      }
    >
      {(status?.truncatedLogNotice || status?.largeLogNotice || pathError || exportError) && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px]" style={{ color: '#9CA3AF' }}>
          {status?.truncatedLogNotice && <span>仅统计最近 5MB 日志</span>}
          {status?.largeLogNotice && (
            <>
              <span>日志已达 {status.logSizeMB ?? 200} MB，建议清理</span>
              <button type="button" className="md-text-btn" style={{ fontSize: 11 }} onClick={() => void openLogDir()}>打开目录</button>
            </>
          )}
          {pathError && <span style={{ color: 'var(--md-danger)' }}>{pathError}</span>}
          {exportError && <span style={{ color: 'var(--md-danger)' }}>{exportError}</span>}
        </div>
      )}

      {noSource ? (
        <div className="md-stats-empty md-stats-guide">
          <BarChart3 size={28} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
          <div className="mt-2 text-[12px]" style={{ color: '#6B7280' }}>未找到 Ollama 日志</div>
          <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>请确认 Ollama 已运行，或手动指定日志路径</div>
          <button type="button" className="md-text-btn mt-3" onClick={() => void handleSetLogPath()}>指定路径</button>
        </div>
      ) : !hasData ? (
        <div className="md-stats-empty">
          <BarChart3 size={28} strokeWidth={1.5} color="#D1D5DB" aria-hidden="true" />
          <div className="mt-2 text-[12px]" style={{ color: '#6B7280' }}>暂无用量数据</div>
          <div className="mt-1 text-[11px]" style={{ color: '#9CA3AF' }}>发起调用后自动记录</div>
        </div>
      ) : (
        <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 200ms ease-out' }}>
          {stats.error && (
            <div className="mb-2 text-[11px]" style={{ color: 'var(--md-danger)' }}>{stats.error}</div>
          )}
          <div className="md-usage-overview">
            <OverviewCell label="请求次数" value={`${summary?.requestCount ?? 0} 次`} />
            <OverviewCell label="总 Token" value={formatTokens(summary?.totalTokens)} />
            <OverviewCell label="输入 / 输出" value={`${formatTokens(summary?.promptTokens)} / ${formatTokens(summary?.outputTokens)}`} small />
            <OverviewCell label="首字延迟" value={fmtTtftSeconds(summary?.avgTtftMs)} />
            <OverviewCell label="生成速度" value={formatSpeed(summary?.avgSpeed)} />
            <OverviewCell
              label="缓存命中"
              value={cacheHit === null || !Number.isFinite(cacheHit) ? DASH : `${Math.max(0, Math.min(100, cacheHit)).toFixed(0)}%`}
              color={cacheHit !== null && cacheHit < CACHE_HIT_WARN_THRESHOLD ? '#F59E0B' : undefined}
              tip={cacheHit !== null && cacheHit < CACHE_HIT_WARN_THRESHOLD
                ? `缓存命中率低于 ${CACHE_HIT_WARN_THRESHOLD}%，建议复用相同上下文前缀`
                : undefined}
            />
          </div>
          <div className="mt-3">
            <UsageChart buckets={summary?.buckets || []} unit={range.unit} />
          </div>
        </div>
      )}
    </StatsColumn>
  )
}
