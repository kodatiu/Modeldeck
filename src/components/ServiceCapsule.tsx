import { useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { Lock } from 'lucide-react'
import {
  checkServiceStatus,
  fetchAutoStart,
  openOllamaLog,
  openServicesMsc,
  restartOllamaService,
  setAutoStart as writeAutoStart,
  startOllamaService,
  stopOllamaService,
} from '../api/bridge'
import { DASH } from '../api/format'
import type { AutoStartResult, OllamaServiceState, OllamaServiceStatus } from '../types'
import { Switch } from './Switch'

interface ServiceCapsuleProps {
  status: OllamaServiceStatus | null
  onStatusChange: (status: OllamaServiceStatus) => void
  onRecovered?: () => void
}

const STATE_META: Record<OllamaServiceState, {
  label: string
  dot: string
  errorBg: boolean
  checked: boolean
  switchDisabled: boolean
}> = {
  running: { label: 'Ollama 运行中', dot: '#2563EB', errorBg: false, checked: true, switchDisabled: false },
  starting: { label: '正在启动…', dot: '#9CA3AF', errorBg: false, checked: false, switchDisabled: true },
  stopped: { label: '服务未启动', dot: '#9CA3AF', errorBg: false, checked: false, switchDisabled: false },
  starting_failed: { label: '启动失败', dot: '#DC2626', errorBg: true, checked: false, switchDisabled: false },
  unreachable: { label: '端口无响应', dot: '#DC2626', errorBg: true, checked: false, switchDisabled: false },
}

const FALLBACK_STATUS: OllamaServiceStatus = {
  state: 'stopped', pid: null, executablePath: null, startedAt: null, memoryMB: null,
  listenAddress: '127.0.0.1:11434', version: null, installDir: null, launchMode: 'unknown',
  autoStart: { enabled: false, entries: [], canModify: true },
  envVars: {}, modelDir: null, modelDirSizeMB: null, lastError: null, lastCheckedAt: 0,
}

function homePath(p: string | null): string {
  if (!p) return DASH
  return p.replace(/^[A-Za-z]:\\Users\\[^\\]+/i, '~').replace(/^(?:\/Users\/|\/home\/)[^/]+/, '~')
}

function formatUptime(startedAt: number | null, now: number): string {
  if (!startedAt) return DASH
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000))
  const hh = String(Math.floor(sec / 3600)).padStart(2, '0')
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0')
  const ss = String(sec % 60).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function formatSize(sizeMB: number | null): string {
  if (sizeMB === null || sizeMB === undefined) return DASH
  if (sizeMB >= 1024) return `${(sizeMB / 1024).toFixed(1)} GB`
  return `${sizeMB} MB`
}

function KvRow({ label, value, mono = true, title }: { label: string; value: string; mono?: boolean; title?: string }) {
  return (
    <div className="md-svc-kv">
      <span className="md-kv-label">{label}</span>
      <span className={`min-w-0 truncate text-[13px] ${mono ? 'md-mono' : ''}`} title={title || value} style={{ color: 'var(--md-text)' }}>
        {value}
      </span>
    </div>
  )
}

function GroupTitle({ children }: { children: string }) {
  return <div className="md-svc-group-title">{children}</div>
}

const LAUNCH_MODE_LABEL: Record<OllamaServiceStatus['launchMode'], string> = {
  tray: '托盘程序',
  service: 'Windows 服务',
  manual: '手动启动',
  unknown: '未知',
}

const METHOD_LABEL: Record<string, string> = {
  registry_hkcu: 'HKCU 启动项',
  registry_hklm: 'HKLM 启动项',
  startup_folder: '启动文件夹',
  windows_service: 'Windows 服务',
}

export function ServiceCapsule({ status: incoming, onStatusChange, onRecovered }: ServiceCapsuleProps) {
  const s = incoming || FALLBACK_STATUS
  const [open, setOpen] = useState(false)
  const [startingLocal, setStartingLocal] = useState(false)
  const [autoStart, setAutoStart] = useState<AutoStartResult | null>(null)
  const [autoStartBusy, setAutoStartBusy] = useState(false)
  const [autoStartError, setAutoStartError] = useState<string | null>(null)
  const [autoStartNotice, setAutoStartNotice] = useState(false)
  const [confirm, setConfirm] = useState<'stop' | 'restart' | 'disable_autostart' | null>(null)
  const [now, setNow] = useState(Date.now())
  const [actionError, setActionError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const prevStateRef = useRef<OllamaServiceState>(s.state)

  useEffect(() => {
    if (prevStateRef.current !== s.state && s.state === 'starting_failed') setOpen(true)
    prevStateRef.current = s.state
  }, [s.state])

  useEffect(() => {
    if (!open) return
    const onDown = (e: globalThis.MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
        setConfirm(null)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        setConfirm(null)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [open])

  const loadAutoStart = async () => {
    setAutoStartBusy(true)
    setAutoStartError(null)
    try {
      const res = await fetchAutoStart()
      if (res.ok && res.autoStart) setAutoStart(res.autoStart)
      else setAutoStartError(res.error || '读取开机自启状态失败')
    } catch {
      setAutoStartError('读取开机自启状态失败')
    } finally {
      setAutoStartBusy(false)
    }
  }

  const handleOpenToggle = () => {
    if (open) {
      setOpen(false)
      setConfirm(null)
      return
    }
    setOpen(true)
    setActionError(null)
    void loadAutoStart()
  }

  const effectiveState: OllamaServiceState = startingLocal ? 'starting' : s.state
  const effectiveMeta = STATE_META[effectiveState]

  const doStart = async () => {
    setStartingLocal(true)
    setActionError(null)
    try {
      const res = await startOllamaService()
      if (res.status) onStatusChange(res.status)
      if (res.ok) onRecovered?.()
      else {
        setActionError(res.error || '启动失败')
        setOpen(true)
      }
    } catch {
      setActionError('启动服务失败')
      setOpen(true)
    } finally {
      setStartingLocal(false)
    }
  }

  const doStop = async () => {
    setConfirm(null)
    setActionError(null)
    try {
      const res = await stopOllamaService()
      if (res.status) onStatusChange(res.status)
      if (!res.ok) setActionError(res.error || '停止服务失败')
    } catch {
      setActionError('停止服务失败')
    }
  }

  const doRestart = async () => {
    setConfirm(null)
    setActionError(null)
    try {
      const res = await restartOllamaService()
      if (res.status) onStatusChange(res.status)
      if (res.ok) onRecovered?.()
      else setActionError(res.error || '重启服务失败')
    } catch {
      setActionError('重启服务失败')
    }
  }

  const handleServiceSwitch = (e: MouseEvent) => {
    e.stopPropagation()
    if (effectiveState === 'starting') return
    if (effectiveState === 'running') {
      setConfirm((prev) => (prev === 'stop' ? null : 'stop'))
      if (!open) setOpen(true)
      return
    }
    void doStart()
  }

  const handleAutoStartToggle = async () => {
    setAutoStartError(null)
    if (!autoStart) return
    if (autoStart.enabled) {
      setConfirm((prev) => (prev === 'disable_autostart' ? null : 'disable_autostart'))
      return
    }
    setAutoStartBusy(true)
    try {
      const res = await writeAutoStart(true)
      if (res.success) {
        if (res.autoStart) setAutoStart(res.autoStart)
        setAutoStartNotice(true)
        window.setTimeout(() => setAutoStartNotice(false), 3500)
      } else {
        setAutoStartError(res.error || '设置开机自启失败')
        await loadAutoStart()
      }
    } catch {
      setAutoStartError('设置开机自启失败')
    } finally {
      setAutoStartBusy(false)
    }
  }

  const handleDisableAutoStart = async () => {
    setConfirm(null)
    setAutoStartBusy(true)
    setAutoStartError(null)
    try {
      const res = await writeAutoStart(false)
      if (res.success) {
        if (res.autoStart) setAutoStart(res.autoStart)
        else await loadAutoStart()
      } else {
        setAutoStartError(res.error || '关闭开机自启失败')
        await loadAutoStart()
      }
    } catch {
      setAutoStartError('关闭开机自启失败')
    } finally {
      setAutoStartBusy(false)
    }
  }

  const handleCheck = async () => {
    setActionError(null)
    try {
      const res = await checkServiceStatus()
      if (res.status) onStatusChange(res.status)
      if (res.status?.state === 'running') onRecovered?.()
    } catch {
      setActionError('重新检测失败')
    }
  }

  const handleOpenLog = async () => {
    const res = await openOllamaLog()
    if (!res.ok) setActionError(res.error || '打开日志失败')
  }

  const autoStartText = !autoStart
    ? '未知'
    : autoStart.enabled ? '已开启' : '已关闭'
  const autoStartBlocked = Boolean(autoStart && !autoStart.canModify && autoStart.enabled)
  const noInstallPath = Boolean(autoStart && !autoStart.canModify && !autoStart.enabled && autoStart.blockingReason === '未找到 Ollama 安装路径')

  return (
    <div className="relative" ref={rootRef}>
      <div
        role="button"
        tabIndex={0}
        aria-label="Ollama 服务控制"
        onClick={handleOpenToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleOpenToggle() } }}
        className="md-svc-capsule inline-flex items-center gap-2 md-svc-transition cursor-pointer"
        style={{
          background: effectiveMeta.errorBg ? '#FEF2F2' : 'var(--md-svc-capsule-bg)',
          color: effectiveMeta.errorBg ? '#DC2626' : effectiveState === 'running' ? '#2563EB' : 'var(--md-text)',
        }}
      >
        <span
          className={`inline-block h-2 w-2 shrink-0 rounded-full ${effectiveState === 'starting' ? 'md-breathe' : ''}`}
          style={{ background: effectiveMeta.dot }}
          aria-hidden="true"
        />
        <span className="text-[12px] font-medium whitespace-nowrap">{effectiveMeta.label}</span>
        <span onClick={handleServiceSwitch} className="inline-flex items-center" role="presentation">
          <Switch
            size="sm"
            checked={effectiveMeta.checked}
            disabled={effectiveMeta.switchDisabled}
            ariaLabel="Ollama 服务开关"
            onChange={() => {}}
          />
        </span>
      </div>

      {open && (
        <div className="md-svc-popover md-popover md-fade absolute left-0 top-[calc(100%+8px)] z-50 p-5">
          {(actionError || (effectiveMeta.errorBg && s.lastError)) && (
            <div className="mb-4 rounded-[6px] border border-[#DC2626]/30 bg-[#FEF2F2] px-3 py-2">
              <div className="text-[12px] leading-[18px]" style={{ color: '#DC2626' }}>
                {actionError || s.lastError}
              </div>
              <button type="button" className="md-text-btn mt-1" onClick={() => void handleOpenLog()}>
                查看日志
              </button>
            </div>
          )}

          <GroupTitle>进程信息</GroupTitle>
          <KvRow label="进程状态" value={s.state === 'running' ? '运行中' : '未运行'} mono={false} />
          <KvRow label="PID" value={s.state === 'running' && s.pid ? String(s.pid) : DASH} />
          <KvRow label="可执行路径" value={homePath(s.executablePath)} title={s.executablePath || undefined} />
          <KvRow label="运行时长" value={s.state === 'running' ? formatUptime(s.startedAt, now) : DASH} />
          <KvRow label="内存占用" value={s.state === 'running' && s.memoryMB !== null ? `${s.memoryMB} MB` : DASH} />

          <div className="md-svc-divider" />
          <GroupTitle>服务配置</GroupTitle>
          <KvRow label="监听地址" value={s.listenAddress || '127.0.0.1:11434'} />
          <KvRow label="版本" value={s.version || DASH} />
          <KvRow label="安装目录" value={homePath(s.installDir)} title={s.installDir || undefined} />
          <KvRow label="启动方式" value={LAUNCH_MODE_LABEL[s.launchMode]} mono={false} />

          <div className="md-svc-kv">
            <span className="md-kv-label">开机自启</span>
            <div className="relative flex min-w-0 items-center gap-2">
              <span
                className="text-[13px]"
                style={{ color: autoStartText === '已开启' ? '#111827' : autoStartText === '已关闭' ? '#6B7280' : '#9CA3AF' }}
              >
                {autoStartBusy ? '设置中…' : autoStartText}
              </span>
              {autoStartBlocked && (
                <span title="该启动项对所有用户生效，需管理员权限修改" className="inline-flex">
                  <Lock size={14} color="#9CA3AF" aria-label="需管理员权限修改" />
                </span>
              )}
              <Switch
                size="sm"
                checked={Boolean(autoStart?.enabled)}
                disabled={autoStartBusy || !autoStart || noInstallPath || autoStartBlocked}
                ariaLabel="Ollama 开机自启开关"
                onChange={() => void handleAutoStartToggle()}
              />
              {confirm === 'disable_autostart' && (
                <div className="md-svc-confirm md-popover absolute right-0 top-[calc(100%+8px)] z-50 p-3">
                  <div className="text-[12px] font-medium" style={{ color: 'var(--md-text)' }}>关闭开机自启</div>
                  <div className="mt-1 text-[12px] leading-[18px]" style={{ color: 'var(--md-muted)' }}>
                    关闭后，每次开机需手动启动 Ollama 才能使用模型。
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <button type="button" className="md-text-btn" onClick={() => void handleDisableAutoStart()}>关闭自启</button>
                    <button type="button" className="md-text-btn md-text-btn-muted" onClick={() => setConfirm(null)}>取消</button>
                  </div>
                </div>
              )}
            </div>
          </div>
          {autoStartNotice && <div className="md-svc-notice">下次开机后生效</div>}
          {autoStartError && (
            <div className="md-svc-error">
              <span>{autoStartError}</span>
              <button type="button" className="md-text-btn ml-2" onClick={() => void loadAutoStart()}>重试</button>
            </div>
          )}
          {autoStart?.entries.map((entry, idx) => (
            <div key={`${entry.method}-${entry.valueName || idx}`} className="md-svc-subline">
              {METHOD_LABEL[entry.method] || entry.method}
              {entry.valueName ? ` · ${entry.valueName}` : ''}
              {autoStart.entries.length > 1 ? ' · 需在对应位置分别关闭' : ''}
            </div>
          ))}
          {autoStart?.notes?.map((note) => (
            <div key={note} className="md-svc-subline">
              <span>{note}</span>
              {note.includes('Windows 服务') && (
                <button type="button" className="md-text-btn ml-2" onClick={() => void openServicesMsc()}>
                  打开服务管理器
                </button>
              )}
            </div>
          ))}

          <div className="md-svc-divider" />
          <GroupTitle>环境信息</GroupTitle>
          {Object.entries(s.envVars).map(([key, value]) => (
            <KvRow
              key={key}
              label={key.replace(/^OLLAMA_/, '')}
              value={value ? value : '未设置（使用默认值）'}
              title={value ? `${key}=${value}` : `${key} 未设置`}
            />
          ))}
          <KvRow label="模型目录" value={homePath(s.modelDir)} title={s.modelDir || undefined} />
          <KvRow label="已用空间" value={formatSize(s.modelDirSizeMB)} mono={false} />

          <div className="md-svc-divider" />
          <GroupTitle>操作区</GroupTitle>
          <div className="relative flex flex-wrap items-center gap-3">
            <button type="button" className="md-text-btn" onClick={() => setConfirm((prev) => (prev === 'restart' ? null : 'restart'))}>
              重启服务
            </button>
            <button type="button" className="md-text-btn" onClick={() => void handleOpenLog()}>
              打开日志
            </button>
            <button type="button" className="md-text-btn" onClick={() => void handleCheck()}>
              重新检测
            </button>
            {confirm === 'restart' && (
              <div className="md-svc-confirm md-popover absolute left-0 top-[calc(100%+8px)] z-50 p-3">
                <div className="text-[12px] font-medium" style={{ color: 'var(--md-text)' }}>确认重启 Ollama 服务？</div>
                <div className="mt-1 text-[12px] leading-[18px]" style={{ color: 'var(--md-muted)' }}>
                  重启期间所有已加载模型将被卸载，正在进行的请求会中断。
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <button type="button" className="md-text-btn" onClick={() => void doRestart()}>确认重启</button>
                  <button type="button" className="md-text-btn md-text-btn-muted" onClick={() => setConfirm(null)}>取消</button>
                </div>
              </div>
            )}
          </div>

        </div>
      )}

      {confirm === 'stop' && (
        <div className="md-svc-confirm md-popover md-fade absolute left-0 top-[calc(100%+8px)] z-[60] w-[280px] max-w-[calc(100vw-24px)] p-3">
          <div className="text-[12px] font-medium" style={{ color: 'var(--md-text)' }}>停止 Ollama 服务</div>
          <div className="mt-1 text-[12px] leading-[18px]" style={{ color: 'var(--md-muted)' }}>
            停止后所有已加载模型将被卸载，正在进行的请求会中断。
          </div>
          <div className="mt-2 flex items-center gap-3">
            <button type="button" className="md-text-btn" onClick={() => void doStop()}>停止服务</button>
            <button type="button" className="md-text-btn md-text-btn-muted" onClick={() => setConfirm(null)}>取消</button>
          </div>
        </div>
      )}
    </div>
  )
}
