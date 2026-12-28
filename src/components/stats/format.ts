export const DASH = '—'

export const PARSE_ERROR_MODEL = '__parse_error__'
export const UNKNOWN_HISTORY_MODEL = '__unknown__'
export const PARSE_ERROR_LABEL = '解析失败'
export const UNKNOWN_HISTORY_LABEL = '未知（历史）'
export const PARSE_ERROR_TIP = '请求体解析失败，无法识别模型，点击查看明细'
export const UNKNOWN_HISTORY_NOTE = '历史记录，无法追溯模型名'

export function displayUsageModel(model: string | null | undefined): string {
  if (model === PARSE_ERROR_MODEL) return PARSE_ERROR_LABEL
  if (model === UNKNOWN_HISTORY_MODEL || !model || !model.trim()) return UNKNOWN_HISTORY_LABEL
  return model.trim()
}

/** Token 数值千分位分隔（如 12,480）；缺失返回「—」 */
export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH
  return Math.round(n).toLocaleString('en-US')
}

export function formatSpeed(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH
  return `${n.toFixed(1)} t/s`
}

/** 耗时统一以秒展示，与首字延迟单位一致；缺失返回「—」 */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return DASH
  return `${(ms / 1000).toFixed(1)} s`
}

export function formatTime(at: number): string {
  const d = new Date(at)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function middleEllipsis(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const half = Math.max(2, Math.floor((maxChars - 1) / 2))
  return `${text.slice(0, half)}…${text.slice(-half)}`
}
