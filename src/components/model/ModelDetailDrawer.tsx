import { useEffect, useRef, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { DASH } from '../../api/format'
import type { HealthCheck, MergedModel, ModelConnectionInfo, ModelDetail, ModelUsageStats } from '../../types'

const API_TYPE_LABEL: Record<'ollama' | 'openai' | 'anthropic', string> = {
  ollama: 'Ollama 原生',
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic 兼容',
}

function healthText(h: HealthCheck | null): string {
  if (!h) return DASH
  if (h.ok) return '探测成功'
  return `探测失败${h.detail ? `（${h.detail}）` : `（HTTP ${h.status}）`}`
}

function buildCurlExample(endpoint: string | null, requestPath: string | null, modelName: string): string | null {
  if (!endpoint) return null
  const base = endpoint.replace(/\/+$/, '')
  const path = requestPath || '/api/chat'
  const url = /^https?:\/\//i.test(path) ? path : `${base}/${path.replace(/^\/+/, '')}`
  const isChat = /\/api\/chat\b|chat\/completions|messages/i.test(url)
  const body = JSON.stringify(isChat
    ? { model: modelName, messages: [{ role: 'user', content: '你好' }], stream: false }
    : { model: modelName, prompt: '你好', stream: false })
  return `curl -s "${url}" \\\n  -H "Content-Type: application/json" \\\n  -d '${body}'`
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

function fmtNumber(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? DASH : n.toLocaleString('zh-CN')
}

function fmtSize(bytes: number | null | undefined): string {
  return bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0
    ? DASH
    : `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

function fmtTime(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return DASH
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function Kv({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px]" style={{ color: '#9CA3AF' }}>{label}</div>
      <div className="md-mono mt-[2px] break-all text-[12px]" style={{ color: 'var(--md-text)' }} title={value}>
        {value}
      </div>
    </div>
  )
}

function CopyKv({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string
  value: string
  copied: boolean
  onCopy: () => void
}) {
  return (
    <div className="min-w-0">
      <div className="text-[11px]" style={{ color: '#9CA3AF' }}>{label}</div>
      <div className="mt-[2px] flex items-center gap-1">
        <div className="md-mono min-w-0 flex-1 break-all text-[12px]" style={{ color: 'var(--md-text)' }} title={value}>
          {value}
        </div>
        {value !== DASH && (
          <button
            type="button"
            className="md-deck-icon-btn shrink-0"
            style={{ width: 20, height: 20 }}
            aria-label={`复制${label}`}
            title={copied ? '已复制' : `复制${label}`}
            onClick={onCopy}
          >
            {copied ? <Check size={11} /> : <Copy size={11} />}
          </button>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px]" style={{ color: '#9CA3AF' }}>{label}</div>
      <div className="md-mono mt-[2px] truncate text-[15px] font-semibold" style={{ color: 'var(--md-text)' }} title={value}>
        {value}
      </div>
    </div>
  )
}

export interface ModelDetailDrawerProps {
  model: MergedModel | null
  detail: ModelDetail | null
  usageStats: ModelUsageStats | null
  connectionInfo: ModelConnectionInfo | null
  loading: boolean
  measureActive?: boolean
  measureBusy?: boolean
  measureText?: string | null
  onMeasure?: () => void
  onClose: () => void
  onEdit: (model: MergedModel) => void
  onDelete: (model: MergedModel) => void
}

/** 420px 右侧详情抽屉：基本信息 / Modelfile / 运行统计 / 危险操作区 */
export function ModelDetailDrawer({
  model,
  detail,
  usageStats,
  connectionInfo,
  loading,
  measureActive,
  measureBusy,
  measureText,
  onMeasure,
  onClose,
  onEdit,
  onDelete,
}: ModelDetailDrawerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)
  useEffect(() => () => {
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
  }, [])
  const handleCopy = (key: string, text: string) => {
    void copyPlainText(text).then((ok) => {
      if (!ok) return
      setCopiedKey(key)
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1200)
    })
  }

  if (!model) return null
  const tags = [detail?.parameterSize || model.spec.parameterSize, detail?.quantizationLevel || model.spec.quantization, detail?.family || model.spec.architecture]
    .filter((x): x is string => Boolean(x))
    .join(' · ')
  const size = fmtSize(detail?.sizeBytes ?? model.diskSizeBytes)
  const digest = detail?.digest || model.digest
  const modifiedAt = detail?.modifiedAt ?? null
  const modelfile = detail?.modelfile || null

  return (
    <div className="md-model-drawer-mask" onClick={onClose} role="presentation">
      <aside
        className="md-model-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`${model.name} 详情`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md-model-drawer-head">
          <div className="min-w-0 truncate text-[14px] font-semibold" style={{ color: 'var(--md-text)' }} title={model.name}>
            {model.name}
          </div>
          <button type="button" className="md-deck-icon-btn" aria-label="关闭详情" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="md-model-drawer-body">
          <section>
            <h3 className="md-drawer-section-title">基本信息</h3>
            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
              <Kv label="名称" value={model.name} />
              <Kv label="标签" value={tags || DASH} />
              <Kv label="大小" value={size} />
              <Kv label="摘要" value={digest ? `${digest.slice(0, 19)}…` : DASH} />
              <Kv label="修改时间" value={fmtTime(modifiedAt)} />
              <Kv label="能力" value={detail?.capabilities?.join(', ') || DASH} />
            </div>
          </section>

          <section>
            <h3 className="md-drawer-section-title">对接信息</h3>
            {!connectionInfo ? (
              <div className="mt-3 text-[11px]" style={{ color: '#9CA3AF' }}>正在读取对接信息…</div>
            ) : !connectionInfo.ok ? (
              <div className="mt-3 text-[11px]" style={{ color: '#DC2626' }}>
                {connectionInfo.error || '读取对接信息失败'}
              </div>
            ) : (
              <>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                  <CopyKv
                    label="接口地址"
                    value={connectionInfo.endpoint || DASH}
                    copied={copiedKey === 'endpoint'}
                    onCopy={() => handleCopy('endpoint', connectionInfo.endpoint || '')}
                  />
                  <Kv label="API 类型" value={connectionInfo.apiType ? API_TYPE_LABEL[connectionInfo.apiType] : DASH} />
                  <CopyKv
                    label="请求路径"
                    value={connectionInfo.requestPath || DASH}
                    copied={copiedKey === 'path'}
                    onCopy={() => handleCopy('path', connectionInfo.requestPath || '')}
                  />
                  <CopyKv
                    label="模型标识"
                    value={model.name}
                    copied={copiedKey === 'model'}
                    onCopy={() => handleCopy('model', model.name)}
                  />
                  <Kv label="超时时间" value={connectionInfo.timeout !== null ? `${connectionInfo.timeout} s` : DASH} />
                  <Kv label="健康检查" value={healthText(connectionInfo.healthCheck)} />
                </div>

                <div className="mt-3 grid grid-cols-4 gap-3">
                  <Stat label="上下文长度" value={fmtNumber(connectionInfo.params?.contextLength)} />
                  <Stat label="温度" value={fmtNumber(connectionInfo.params?.temperature)} />
                  <Stat label="Top P" value={fmtNumber(connectionInfo.params?.topP)} />
                  <Stat label="最大生成" value={fmtNumber(connectionInfo.params?.maxTokens)} />
                </div>

                {(() => {
                  const snippet = buildCurlExample(connectionInfo.endpoint, connectionInfo.requestPath, model.name)
                  if (!snippet) return null
                  return (
                    <div className="mt-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px]" style={{ color: '#9CA3AF' }}>
                          {connectionInfo.requiresAuth ? '需认证接口（密钥不在界面明文展示）' : '本地回环，无需 API Key'}
                        </span>
                        <button
                          type="button"
                          className="md-text-btn"
                          style={{ fontSize: 11 }}
                          onClick={() => handleCopy('curl', snippet)}
                        >
                          {copiedKey === 'curl' ? '已复制' : '复制示例'}
                        </button>
                      </div>
                      <pre className="md-model-modelfile">{snippet}</pre>
                    </div>
                  )
                })()}
              </>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="md-drawer-section-title">Modelfile</h3>
              <button type="button" className="md-text-btn" style={{ fontSize: 11 }} onClick={() => onEdit(model)}>
                编辑
              </button>
            </div>
            <pre className="md-model-modelfile">
              {loading ? '正在读取 Modelfile…' : (modelfile || (detail && !detail.ok ? (detail.error || '读取失败') : DASH))}
            </pre>
          </section>

          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="md-drawer-section-title">运行统计</h3>
              {onMeasure && (
                <button type="button" className="md-text-btn" style={{ fontSize: 11 }} disabled={measureBusy} onClick={onMeasure}>
                  {measureActive ? '测试中…' : '实测'}
                </button>
              )}
            </div>
            <div className="mt-3 grid grid-cols-4 gap-3">
              <Stat label="累计请求" value={fmtNumber(usageStats?.requests)} />
              <Stat label="累计 Token" value={fmtNumber(usageStats?.totalTokens)} />
              <Stat label="平均速度" value={usageStats?.avgSpeed === null || usageStats?.avgSpeed === undefined ? DASH : `${usageStats.avgSpeed.toFixed(1)} t/s`} />
              <Stat label="平均首字延迟" value={usageStats?.avgTtftMs === null || usageStats?.avgTtftMs === undefined ? DASH : `${(usageStats.avgTtftMs / 1000).toFixed(2)} s`} />
            </div>
            <div
              className="mt-3 flex items-center justify-between text-[11px]"
              title={usageStats?.lastLoadDurationSec == null ? '本次启动后未执行加载操作，无耗时记录' : '本次会话内真实加载耗时'}
            >
              <span style={{ color: '#9CA3AF' }}>本次会话加载耗时</span>
              <span className="md-mono" style={{ color: 'var(--md-text)' }}>
                {usageStats?.lastLoadDurationSec == null ? DASH : `${usageStats.lastLoadDurationSec.toFixed(2)} s`}
              </span>
            </div>
            {measureText && (
              <div className="mt-2 text-[11px]" style={{ color: 'var(--md-muted)' }}>{measureText}</div>
            )}
          </section>

          <section className="md-drawer-danger">
            <button
              type="button"
              className="md-danger-outline-btn"
              onClick={() => onDelete(model)}
            >
              删除模型
            </button>
          </section>
        </div>
      </aside>
    </div>
  )
}

export function ModelfileEditDialog({
  model,
  value,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  model: MergedModel | null
  value: string
  saving: boolean
  onChange: (text: string) => void
  onCancel: () => void
  onSave: () => void
}) {
  if (!model) return null
  return (
    <div className="md-model-drawer-mask" onClick={onCancel} role="presentation">
      <div className="md-edit-dialog" role="dialog" aria-modal="true" aria-label="编辑 Modelfile" onClick={(e) => e.stopPropagation()}>
        <div className="md-model-drawer-head">
          <div className="truncate text-[14px] font-semibold" style={{ color: 'var(--md-text)' }}>编辑 Modelfile · {model.name}</div>
          <button type="button" className="md-deck-icon-btn" aria-label="关闭" onClick={onCancel}><X size={14} /></button>
        </div>
        <div className="p-4">
          <textarea
            className="md-modelfile-input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
            aria-label="Modelfile 内容"
          />
          <div className="mt-3 flex items-center justify-end gap-2">
            <button type="button" className="md-control" disabled={saving} onClick={onCancel}>取消</button>
            <button type="button" className="md-deck-primary-btn" disabled={saving || !value.trim()} onClick={onSave}>
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function DeleteModelDialog({
  model,
  resident,
  busy,
  onCancel,
  onConfirm,
}: {
  model: MergedModel | null
  resident: boolean
  busy: boolean
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  const [typed, setTyped] = useState('')
  const [phase, setPhase] = useState<'confirm' | 'deleting' | 'done'>('confirm')
  const [progress, setProgress] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const timers = useRef<number[]>([])

  useEffect(() => {
    setTyped('')
    setPhase('confirm')
    setProgress(0)
    if (model) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 30)
      return () => window.clearTimeout(id)
    }
    return undefined
  }, [model])

  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = [] }, [])

  useEffect(() => {
    if (!model || phase === 'deleting') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [model, phase, busy, onCancel])

  if (!model) return null
  const sizeGB = model.spec.sizeGB ?? null
  const sizeText = sizeGB === null || !Number.isFinite(sizeGB) ? '—' : `${sizeGB.toFixed(1)} GB`
  const matched = typed === model.name && typed.length > 0
  const locked = phase !== 'confirm' || busy
  const isDeleting = phase === 'deleting'

  const startDelete = () => {
    if (!matched || locked) return
    setPhase('deleting')
    setProgress(0)
    const started = Date.now()
    let slowTimer: number | null = null
    // 0-80%：1.5s 匀速推进；80-99%：每 500ms +1% 等待实际响应
    const fast = window.setInterval(() => {
      const pct = Math.min(80, ((Date.now() - started) / 1500) * 80)
      setProgress(Math.round(pct))
      if (pct >= 80) {
        window.clearInterval(fast)
        slowTimer = window.setInterval(() => setProgress((p) => Math.min(99, p + 1)), 500)
      }
    }, 30)
    timers.current.push(fast)
    void onConfirm().then(() => {
      window.clearInterval(fast)
      if (slowTimer !== null) window.clearInterval(slowTimer)
      setProgress(100)
      setPhase('done')
      const close = window.setTimeout(() => { setTyped(''); setPhase('confirm'); setProgress(0) }, 200)
      timers.current.push(close)
    }).catch(() => {
      window.clearInterval(fast)
      if (slowTimer !== null) window.clearInterval(slowTimer)
      setPhase('confirm')
      setProgress(0)
    })
  }

  return (
    <div className="md-delete-modal-mask" role="presentation">
      <div className="md-delete-modal" role="dialog" aria-modal="true" aria-label="删除模型" data-busy={locked ? 'true' : 'false'}>
        {isDeleting || phase === 'done' ? (
          <div className="py-6">
            <div className="md-delete-progress">
              <div className="md-delete-progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <div className="mt-2 text-center text-[12px]" style={{ color: 'var(--md-muted)' }}>删除中 {progress}%</div>
          </div>
        ) : (
          <>
            <h3 className="md-delete-title">删除模型</h3>
            {resident && (
              <div className="md-delete-resident-hint">
                该模型当前处于常驻状态，删除前会先将其从显存卸载。
              </div>
            )}
            <p className="md-delete-body">
              将从磁盘永久删除 <span className="md-mono" style={{ color: 'var(--md-text)' }}>{model.name}</span>（{sizeText}）。
            </p>
            <p className="md-delete-body md-delete-body-second">
              删除后该模型将无法调用，需要重新从模型库下载才能使用。此操作不可撤销。
            </p>
            <div className="md-delete-warning">
              如果只是想释放显存占用，请关闭模型卡片右上角的常驻开关，模型文件会保留，下次调用时自动重新加载。
            </div>
            <div className="md-delete-confirm-area">
              <div className="md-delete-confirm-label">请输入模型名 {model.name} 以确认删除</div>
              <div className="md-delete-input-wrap">
                <input
                  ref={inputRef}
                  className="md-delete-input"
                  data-state={matched ? 'match' : typed.length > 0 ? 'mismatch' : 'empty'}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && matched) startDelete() }}
                  spellCheck={false}
                  aria-label={`输入模型名 ${model.name} 以确认删除`}
                />
                {matched && <Check size={14} className="md-delete-input-icon" color="#22C55E" aria-hidden="true" />}
                {!matched && typed.length > 0 && <X size={14} className="md-delete-input-icon" color="#EF4444" aria-hidden="true" />}
              </div>
            </div>
            <div className="md-delete-buttons">
              <button type="button" className="md-control" onClick={onCancel}>取消</button>
              <button type="button" className="md-delete-submit" disabled={!matched} onClick={startDelete}>永久删除</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** 常驻开关关闭确认：确认后立即卸载并释放资源 */
export function ConfirmResidentUnloadDialog({
  model,
  onCancel,
  onConfirm,
}: {
  model: MergedModel | null
  onCancel: () => void
  onConfirm: () => void
}) {
  if (!model) return null
  return (
    <div className="md-model-drawer-mask md-center-mask" onClick={onCancel} role="presentation">
      <div className="md-edit-dialog md-edit-dialog-sm" role="dialog" aria-modal="true" aria-label="确认关闭常驻" onClick={(e) => e.stopPropagation()}>
        <div className="p-5">
          <h3 className="text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>确认关闭常驻</h3>
          <p className="mt-3 text-[13px] leading-relaxed" style={{ color: 'var(--md-muted)' }}>
            关闭 <span className="md-mono" style={{ color: 'var(--md-text)' }}>{model.name}</span> 的常驻开关将立即卸载模型并释放显存/内存，模型文件会保留，下次调用时自动重新加载。
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" className="md-control" onClick={onCancel}>取消</button>
            <button type="button" className="md-danger-outline-btn" onClick={onConfirm}>确认卸载</button>
          </div>
        </div>
      </div>
    </div>
  )
}
