export const DASH = '—'

/** Token 数值 > 10000 显示 X.X 万，> 1000000 显示 X.XX 百万 */
export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH
  if (n > 1_000_000) return `${(n / 1_000_000).toFixed(2)} 百万`
  if (n > 10_000) return `${(n / 10_000).toFixed(1)} 万`
  return String(Math.round(n))
}

export function formatSpeed(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return DASH
  return `${n.toFixed(1)} t/s`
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
