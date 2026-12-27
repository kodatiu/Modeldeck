import { useEffect, useRef, useState } from 'react'
import { Check, Monitor, Moon, RefreshCw, Sun } from 'lucide-react'
import type { BackendKind, ConnectionStatus, Theme } from '../types'
import { useDeckStore } from '../store/useDeckStore'

interface TopBarProps {
  connection: ConnectionStatus
  stale: boolean
  onRefresh: () => void
}

const CONNECTION_LABEL: Record<ConnectionStatus, string> = {
  connected: '已连接',
  failed: '连接失败',
  stopped: '未启动',
}

const THEME_OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
]

export function TopBar({ connection, stale, onRefresh }: TopBarProps) {
  const backend = useDeckStore((s) => s.backend)
  const interval = useDeckStore((s) => s.refreshInterval)
  const theme = useDeckStore((s) => s.theme)
  const setBackend = useDeckStore((s) => s.setBackend)
  const setInterval = useDeckStore((s) => s.setRefreshInterval)
  const setTheme = useDeckStore((s) => s.setTheme)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onDocClick = (e: globalThis.MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [menuOpen])

  const lampColor = connection === 'connected' && !stale
    ? 'var(--md-accent)'
    : 'var(--md-neutral)'
  const ThemeIcon = THEME_OPTIONS.find((o) => o.value === theme)?.icon || Monitor

  return (
    <header className="flex flex-none flex-wrap items-center justify-between gap-4 px-8 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[18px] font-semibold tracking-tight" style={{ color: 'var(--md-text)' }}>ModelDeck</h1>
        <span
          className="md-small inline-flex items-center gap-2 px-2 py-1 text-[12px] font-medium"
          style={{ color: lampColor, background: 'var(--md-card)', border: '1px solid var(--md-border)' }}
        >
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: lampColor }} />
          {stale && connection === 'connected' ? '数据已置灰' : CONNECTION_LABEL[connection]}
        </span>
        <select
          className="md-control"
          aria-label="后端"
          value={backend}
          onChange={(e) => setBackend(e.target.value as BackendKind)}
        >
          <option value="ollama">Ollama</option>
          <option value="llamacpp">llama.cpp</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="md-control inline-flex items-center gap-1.5" onClick={onRefresh} title="立即刷新">
          <RefreshCw size={13} />
          刷新
        </button>
        <select
          className="md-control"
          aria-label="刷新间隔"
          value={interval}
          onChange={(e) => setInterval(Number(e.target.value))}
        >
          <option value={5000}>5s</option>
          <option value={10000}>10s</option>
          <option value={30000}>30s</option>
          <option value={60000}>60s</option>
        </select>
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            className="md-icon-btn"
            style={{ width: 28, height: 28 }}
            aria-label="切换主题"
            title={`主题：${THEME_OPTIONS.find((o) => o.value === theme)?.label}`}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <ThemeIcon size={14} />
          </button>
          {menuOpen && (
            <div className="md-popover absolute right-0 top-[calc(100%+6px)] z-50 min-w-[116px] p-1">
              {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[12px]"
                  style={{ color: 'var(--md-text)', background: theme === value ? 'var(--md-zebra)' : 'transparent' }}
                  onClick={() => { setTheme(value); setMenuOpen(false) }}
                >
                  <Icon size={13} />
                  <span className="flex-1">{label}</span>
                  {theme === value && <Check size={12} color="var(--md-accent)" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
