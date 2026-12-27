import { DASH } from '../../api/format'
import type { MergedModel } from '../../types'

/** 显存占用百分比 = size_vram / size（磁盘体积），无真实字段时返回 null */
export function vramPercent(model: MergedModel): number | null {
  const vram = model.sizeVramBytes ?? (model.spec.vramGB !== null ? model.spec.vramGB * 1024 ** 3 : null)
  const size = model.diskSizeBytes ?? (model.spec.sizeGB !== null ? model.spec.sizeGB * 1024 ** 3 : null)
  if (vram === null || size === null || !Number.isFinite(vram) || !Number.isFinite(size) || size <= 0) {
    return null
  }
  return Math.max(0, Math.min(100, (vram / size) * 100))
}

/** 进度条颜色：高占用（≥90%）使用危险色，其余使用唯一强调色 */
export function vramBarColor(percent: number | null): string {
  if (percent === null) return 'var(--md-track)'
  return percent >= 90 ? 'var(--md-danger)' : 'var(--md-accent)'
}

/** 将 /api/ps 的 expires_at 格式化为「剩余 X 分钟卸载」 */
export function formatUnloadCountdown(expiresAt: number | null, now = Date.now()): string | null {
  if (expiresAt === null || !Number.isFinite(expiresAt)) return null
  const remainingMs = expiresAt - now
  if (remainingMs <= 0) return '即将卸载'
  return `剩余 ${Math.ceil(remainingMs / 60000)} 分钟卸载`
}

export { DASH }
