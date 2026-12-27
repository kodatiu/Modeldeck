import { DASH, context, gb, num1, percent } from '../api/format'
import type { ModelSpec } from '../types'

interface Row {
  label: string
  value: string
  mono?: boolean
}

export function SpecGrid({ spec, stale }: { spec: ModelSpec; stale: boolean }) {
  const rows: Row[] = [
    { label: '参数规模', value: spec.parameterSize || DASH, mono: true },
    { label: '量化精度', value: spec.quantization || DASH, mono: true },
    { label: '上下文长度', value: context(spec.contextLength), mono: true },
    { label: '模型体积', value: gb(spec.sizeGB), mono: true },
    { label: '架构', value: spec.architecture || DASH, mono: true },
    { label: '显存 / 内存占用', value: spec.vramGB !== null ? gb(spec.vramGB) : gb(spec.memoryGB), mono: true },
    { label: 'CPU 占用', value: percent(spec.cpuPercent), mono: true },
    { label: 'GPU 占用', value: percent(spec.gpuPercent), mono: true },
    { label: '加载耗时', value: spec.loadDurationSec !== null ? `${num1(spec.loadDurationSec)} s` : DASH, mono: true },
  ]

  return (
    <div
      className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3"
      style={{ opacity: stale ? 0.55 : 1, transition: 'opacity 200ms ease-out' }}
    >
      {rows.map((r) => (
        <div key={r.label} className="min-w-0">
          <div className="text-[13px] font-medium" style={{ color: 'var(--md-muted)' }}>{r.label}</div>
          <div className={`mt-1 truncate text-[13px] font-normal ${r.mono ? 'md-mono' : ''}`} style={{ color: 'var(--md-text)' }}>
            {r.value}
          </div>
        </div>
      ))}
    </div>
  )
}
