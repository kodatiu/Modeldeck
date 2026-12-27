import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, RefreshCw, X } from 'lucide-react'
import { openOllamaLog, readOllamaLog } from '../api/bridge'
import type { ServiceLogResult } from '../types'
import { useDeckStore } from '../store/useDeckStore'

function formatTime(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return '—'
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function lineColor(line: string): string | undefined {
  if (/\blevel=ERROR\b|"level":"ERROR"/i.test(line)) return '#F87171'
  if (/\blevel=WARN\b|"level":"WARN"/i.test(line)) return '#F59E0B'
  if (line.startsWith('[GIN]')) return '#9CA3AF'
  return undefined
}

async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {}
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

/** 应用内 Ollama 服务日志抽屉：读取最近写入的真实 server*.log（含轮转文件） */
export function ServiceLogDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [result, setResult] = useState<ServiceLogResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const pushToast = useDeckStore((s) => s.pushToast)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setResult(await readOllamaLog())
    } catch (err: any) {
      setResult({ ok: false, path: null, lines: [], truncated: false, size: 0, mtime: null, error: err?.message || '读取日志失败' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void load()
    else setCopied(false)
  }, [open, load])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const lines = result?.lines ?? []
  const fullText = lines.join('\n')
  const handleCopy = async () => {
    const ok = await copyPlainText(fullText)
    if (ok) {
      setCopied(true)
      pushToast({ text: '已复制日志', tone: 'success' })
      window.setTimeout(() => setCopied(false), 1500)
    } else {
      pushToast({ text: '复制失败', tone: 'error' })
    }
  }
  const handleOpenExternal = async () => {
    const res = await openOllamaLog()
    if (!res.ok) pushToast({ text: res.error || '打开日志文件失败', tone: 'error' })
  }

  return (
    <div className="md-model-drawer-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="md-model-drawer md-service-log-drawer" aria-label="Ollama 服务日志">
        <div className="md-model-drawer-head">
          <div className="min-w-0">
            <h2 className="md-drawer-section-title" style={{ fontSize: 14 }}>Ollama 服务日志</h2>
            <div className="mt-[2px] truncate text-[11px]" style={{ color: '#9CA3AF' }} title={result?.path || ''}>
              {result?.path || '未找到日志文件'}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" className="md-deck-icon-btn" aria-label="刷新日志" title="刷新日志" disabled={loading} onClick={() => void load()}>
              <RefreshCw size={13} className={loading ? 'md-spin' : ''} />
            </button>
            <button type="button" className="md-deck-icon-btn" aria-label="复制日志" title="复制日志" disabled={lines.length === 0} onClick={() => void handleCopy()}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </button>
            <button type="button" className="md-deck-icon-btn" aria-label="用系统程序打开日志文件" title="用系统程序打开" onClick={() => void handleOpenExternal()}>
              <ExternalLink size={13} />
            </button>
            <button type="button" className="md-deck-icon-btn" aria-label="关闭日志" title="关闭" onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="md-service-log-body">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: '#9CA3AF' }}>
            <span>最后写入：{formatTime(result?.mtime ?? null)}</span>
            <span>文件大小：{formatSize(result?.size ?? 0)}</span>
            <span>显示 {lines.length} 行{result?.truncated ? '（仅最近 200 行）' : ''}</span>
          </div>
          {loading && !result && <div className="text-[12px]" style={{ color: '#9CA3AF' }}>读取中…</div>}
          {result && !result.ok && (
            <div className="text-[12px]" style={{ color: '#F87171' }}>{result.error || '读取日志失败'}</div>
          )}
          {result?.ok && lines.length === 0 && (
            <div className="text-[12px]" style={{ color: '#9CA3AF' }}>日志文件当前为空，服务尚未输出日志。</div>
          )}
          {lines.length > 0 && (
            <pre className="md-service-log-content">
              {lines.map((line, i) => (
                <div key={i} className="md-service-log-line" style={{ color: lineColor(line) }}>
                  <span className="md-service-log-no">{i + 1}</span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{line || ' '}</span>
                </div>
              ))}
            </pre>
          )}
        </div>
      </aside>
    </div>
  )
}
