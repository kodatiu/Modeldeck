import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Copy, Eye, EyeOff, X } from 'lucide-react'
import { copyApiKey, fetchModelConfig, revealApiKey } from '../api/bridge'
import { DASH, gb } from '../api/format'
import type { HealthCheck, ModelConfig, UnifiedModel } from '../types'

interface ConfigDrawerProps {
  model: UnifiedModel | null
  open: boolean
  onClose: () => void
}

const API_TYPE_LABEL: Record<ModelConfig['apiType'], string> = {
  ollama: 'Ollama 原生',
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic 兼容',
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function formatTime(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function displayPath(p: string | null): string {
  if (!p) return DASH
  return p.replace(/^[A-Za-z]:\\Users\\[^\\]+/i, '~').replace(/^(?:\/Users\/|\/home\/)[^/]+/, '~')
}

function healthText(h: HealthCheck | null | undefined): string {
  if (!h) return DASH
  const state = h.ok ? '探测成功' : `探测失败（${h.detail || `HTTP ${h.status}`}）`
  return `${state} · ${formatTime(h.at)}`
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3
        className="text-[12px] font-medium uppercase"
        style={{ color: 'var(--md-muted)', letterSpacing: '0.5px' }}
      >
        {title}
      </h3>
      <div className="mt-2 flex flex-col gap-2">{children}</div>
    </section>
  )
}

function Row({ label, children, scroll = false }: { label: string; children: ReactNode; scroll?: boolean }) {
  return (
    <div className="flex items-center gap-3" style={{ minHeight: 36 }}>
      <span className="md-kv-label text-[13px]" style={{ color: 'var(--md-muted)' }}>{label}</span>
      <div
        className={scroll ? 'md-scroll-x min-w-0 flex-1 md-mono text-[13px]' : 'min-w-0 flex-1 md-mono text-[13px]'}
        style={{ color: 'var(--md-text)', overflowWrap: scroll ? undefined : 'anywhere' }}
      >
        {children}
      </div>
    </div>
  )
}

function Value({ text }: { text: string | number | null | undefined }) {
  const display = text === null || text === undefined || text === '' ? DASH : String(text)
  return <span style={{ color: display === DASH ? 'var(--md-muted)' : 'var(--md-text)' }}>{display}</span>
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="md-icon-btn shrink-0"
    >
      {children}
    </button>
  )
}

export function ConfigDrawer({ model, open, onClose }: ConfigDrawerProps) {
  const modelId = model?.id ?? ''
  const [revealedKey, setRevealedKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [drawerToast, setDrawerToast] = useState<string | null>(null)
  const [promptExpanded, setPromptExpanded] = useState(false)
  const copyTimer = useRef<number | null>(null)
  const toastTimer = useRef<number | null>(null)

  const query = useQuery({
    queryKey: ['model-config', modelId],
    queryFn: () => fetchModelConfig(modelId),
    enabled: open && Boolean(modelId),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  })

  // 抽屉关闭或切换模型时立即清除明文状态与反馈
  useEffect(() => {
    if (!open) {
      setRevealedKey(null)
      setCopied(false)
      setDrawerToast(null)
      setPromptExpanded(false)
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [open, modelId])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => () => {
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
  }, [])

  const showToast = (text: string) => {
    setDrawerToast(text)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setDrawerToast(null), 1800)
  }

  const handleReveal = async () => {
    if (revealedKey) {
      setRevealedKey(null)
      return
    }
    const res = await revealApiKey(modelId)
    if (res.ok && res.apiKey) setRevealedKey(res.apiKey)
    else showToast(res.error || '无法读取凭证')
  }

  const handleCopy = async () => {
    const res = await copyApiKey(modelId)
    if (!res.ok) {
      showToast(res.error || '复制失败')
      return
    }
    setCopied(true)
    showToast('已复制到剪贴板')
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopied(false), 1200)
  }

  if (!open || !model) return null

  const result = query.data
  const cfg = result?.ok ? result.config : undefined
  const prompt = cfg?.params.systemPrompt ?? null
  const promptLines = prompt ? prompt.split('\n') : []
  const promptCollapsed = promptLines.length > 3 && !promptExpanded

  return (
    <div className="md-drawer-root fixed inset-0 z-50">
      <div className="md-drawer-mask" onClick={onClose} aria-hidden="true" />
      <aside
        className="md-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`配置 · ${model.name}`}
      >
        <header className="flex items-center justify-between gap-4 px-6 py-5" style={{ borderBottom: '1px solid var(--md-border)' }}>
          <h2 className="min-w-0 truncate text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>
            配置 · {model.name}
          </h2>
          <IconButton label="关闭" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </header>

        <div className="md-drawer-body flex flex-col gap-6 px-6 py-6">
          {query.isPending && (
            <div className="md-breathe text-[13px]" style={{ color: 'var(--md-muted)' }} role="status">
              正在读取配置…
            </div>
          )}

          {query.isError && (
            <div role="alert">
              <div className="text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>无法读取配置文件</div>
              <p className="mt-2 text-[13px]" style={{ color: 'var(--md-muted)' }}>
                {query.error instanceof Error ? query.error.message : '读取失败'}
              </p>
              <button
                type="button"
                className="mt-4 border-0 bg-transparent p-0 text-[13px] underline-offset-4 hover:underline"
                style={{ color: 'var(--md-muted)', cursor: 'pointer' }}
                onClick={() => void query.refetch()}
              >
                重试
              </button>
            </div>
          )}

          {result && !result.ok && (
            <div role="alert">
              <div className="text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>无法读取配置文件</div>
              <p className="mt-2 text-[13px]" style={{ color: 'var(--md-muted)' }}>{result.error || '读取失败'}</p>
              <button
                type="button"
                className="mt-4 border-0 bg-transparent p-0 text-[13px] underline-offset-4 hover:underline"
                style={{ color: 'var(--md-muted)', cursor: 'pointer' }}
                onClick={() => void query.refetch()}
              >
                重试
              </button>
            </div>
          )}

          {cfg && (
            <>
              <Group title="连接信息">
                <Row label="接口地址"><Value text={cfg.endpoint} /></Row>
                <Row label="API 类型"><Value text={API_TYPE_LABEL[cfg.apiType]} /></Row>
                <Row label="请求路径"><Value text={cfg.requestPath} /></Row>
                <Row label="超时时间"><Value text={cfg.timeout === null ? null : `${cfg.timeout}s`} /></Row>
                <Row label="健康检查"><Value text={healthText(result?.healthCheck)} /></Row>
              </Group>

              <Group title="认证凭证">
                {!cfg.requiresAuth || cfg.apiKey === null ? (
                  <p className="text-[13px]" style={{ color: 'var(--md-muted)' }}>
                    此模型走本地回环，无需 API Key
                  </p>
                ) : (
                  <div className="flex items-center gap-3" style={{ minHeight: 36 }}>
                    <span className="md-kv-label text-[13px]" style={{ color: 'var(--md-muted)' }}>API Key</span>
                    <span
                      className="min-w-0 flex-1 md-mono text-[13px]"
                      style={{ color: 'var(--md-text)', overflowWrap: 'anywhere' }}
                    >
                      {revealedKey ?? cfg.apiKey}
                    </span>
                    <IconButton label={revealedKey ? '隐藏明文' : '显示明文'} onClick={() => void handleReveal()}>
                      {revealedKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </IconButton>
                    <IconButton label="复制完整值" onClick={() => void handleCopy()}>
                      {copied ? <Check size={16} /> : <Copy size={16} />}
                    </IconButton>
                  </div>
                )}
              </Group>

              <Group title="运行参数">
                <Row label="上下文长度"><Value text={cfg.params.contextLength} /></Row>
                <Row label="温度"><Value text={cfg.params.temperature} /></Row>
                <Row label="Top-P"><Value text={cfg.params.topP} /></Row>
                <Row label="最大输出 Token"><Value text={cfg.params.maxTokens} /></Row>
                <div className="flex items-start gap-3" style={{ minHeight: 36 }}>
                  <span className="md-kv-label text-[13px]" style={{ color: 'var(--md-muted)', lineHeight: '36px' }}>
                    系统提示词
                  </span>
                  <div className="min-w-0 flex-1">
                    {!prompt ? (
                      <div className="md-mono text-[13px] leading-9" style={{ color: 'var(--md-muted)' }}>{DASH}</div>
                    ) : (
                      <>
                        <div
                          className="md-mono text-[13px]"
                          style={{ color: 'var(--md-text)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: '24px' }}
                        >
                          {(promptCollapsed ? promptLines.slice(0, 3).join('\n') : prompt)}
                        </div>
                        {promptLines.length > 3 && (
                          <button
                            type="button"
                            className="mt-1 border-0 bg-transparent p-0 text-[12px] underline-offset-4 hover:underline"
                            style={{ color: 'var(--md-muted)', cursor: 'pointer' }}
                            onClick={() => setPromptExpanded((v) => !v)}
                          >
                            {promptExpanded ? '收起' : '展开'}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-start gap-3" style={{ minHeight: 36 }}>
                  <span className="md-kv-label text-[13px]" style={{ color: 'var(--md-muted)', lineHeight: '36px' }}>
                    环境变量
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    {Object.keys(cfg.envVars).length === 0 ? (
                      <div className="md-mono text-[13px] leading-9" style={{ color: 'var(--md-muted)' }}>{DASH}</div>
                    ) : (
                      Object.entries(cfg.envVars).map(([k, v]) => (
                        <div
                          key={k}
                          className="md-mono text-[13px] leading-9"
                          style={{ color: 'var(--md-text)', overflowWrap: 'anywhere' }}
                        >
                          {k}={v}
                        </div>
                      ))
                    )}
                  </div>
                </div>
                <Row label="启动命令" scroll>
                  <Value text={cfg.launchCommand} />
                </Row>
              </Group>

              <Group title="来源信息">
                <Row label="模型文件路径"><Value text={displayPath(cfg.filePath)} /></Row>
                <Row label="模型体积"><Value text={gb(cfg.fileSize)} /></Row>
                <Row label="修改时间"><Value text={cfg.modifiedAt === null ? null : formatTime(cfg.modifiedAt)} /></Row>
                <Row label="SHA256 前 12 位"><Value text={cfg.checksum} /></Row>
              </Group>
            </>
          )}
        </div>

        {drawerToast && (
          <div
            className="md-popover md-fade pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-2 text-[12px]"
            style={{ color: 'var(--md-text)' }}
            role="status"
          >
            {drawerToast}
          </div>
        )}
      </aside>
    </div>
  )
}
