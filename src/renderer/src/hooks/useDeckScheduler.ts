import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribePauseState } from '../../../api/bridge'

export interface DeckScheduler {
  serviceTick: number
  connectionTick: number
  modelTick: number
  usageTick: number
  paused: boolean
  statsVisible: boolean
  gridVisible: boolean
  gpuVisible: boolean
  setStatsElement: (el: HTMLElement | null) => void
  setGridElement: (el: HTMLElement | null) => void
  setGpuElement: (el: HTMLElement | null) => void
}

/** 统一 12s 错峰调度：服务 0s / 连接 3s / 模型 6s / 用量 9s；最小化与不可见时暂停
 *  另提供四栏与 GPU 栏可见性，供 3s GPU / 5s 运行中模型独立轮询使用 */
export function useDeckScheduler(): DeckScheduler {
  const [mainPaused, setMainPaused] = useState(false)
  const [docHidden, setDocHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState !== 'visible')
  const [statsVisible, setStatsVisible] = useState(true)
  const [gridVisible, setGridVisible] = useState(true)
  const [gpuVisible, setGpuVisible] = useState(true)
  const [ticks, setTicks] = useState({ service: 0, connection: 0, model: 0, usage: 0 })
  const observers = useRef<{ stats: IntersectionObserver | null; grid: IntersectionObserver | null; gpu: IntersectionObserver | null }>({
    stats: null, grid: null, gpu: null,
  })
  const statsVisibleRef = useRef(true)

  useEffect(() => {
    const off = subscribePauseState(({ paused }) => setMainPaused(Boolean(paused)))
    const onVis = () => setDocHidden(document.visibilityState !== 'visible')
    document.addEventListener('visibilitychange', onVis)
    return () => {
      off()
      document.removeEventListener('visibilitychange', onVis)
      for (const key of ['stats', 'grid', 'gpu'] as const) {
        observers.current[key]?.disconnect()
        observers.current[key] = null
      }
    }
  }, [])

  const makeObserver = useCallback((
    key: 'stats' | 'grid' | 'gpu',
    el: HTMLElement | null,
    setter: (v: boolean) => void,
  ) => {
    observers.current[key]?.disconnect()
    observers.current[key] = null
    if (!el) { setter(true); if (key === 'stats') statsVisibleRef.current = true; return }
    const scrollRoot = el.closest('.md-main-scroll') as Element | null
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((e) => e.isIntersecting)
      if (key === 'stats') statsVisibleRef.current = visible
      setter(visible)
    }, { root: scrollRoot || null, threshold: 0.01 })
    observers.current[key] = observer
    observer.observe(el)
  }, [])

  const setStatsElement = useCallback((el: HTMLElement | null) => makeObserver('stats', el, setStatsVisible), [makeObserver])
  const setGridElement = useCallback((el: HTMLElement | null) => makeObserver('grid', el, setGridVisible), [makeObserver])
  const setGpuElement = useCallback((el: HTMLElement | null) => makeObserver('gpu', el, setGpuVisible), [makeObserver])

  const paused = mainPaused || docHidden
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  useEffect(() => {
    if (paused) return
    const fire = (key: 'service' | 'connection' | 'model' | 'usage') => {
      if (pausedRef.current) return
      if (key === 'usage' && !statsVisibleRef.current) return
      setTicks((prev) => ({ ...prev, [key]: prev[key] + 1 }))
    }
    // 恢复显示时各模块立即刷新一次，不累积隐藏期间的待处理任务
    fire('service'); fire('connection'); fire('model'); fire('usage')
    const timeouts: number[] = []
    const cycle = () => {
      if (pausedRef.current) return
      timeouts.push(window.setTimeout(() => fire('service'), 0))
      timeouts.push(window.setTimeout(() => fire('connection'), 3000))
      timeouts.push(window.setTimeout(() => fire('model'), 6000))
      timeouts.push(window.setTimeout(() => fire('usage'), 9000))
    }
    cycle()
    const interval = window.setInterval(cycle, 12000)
    return () => {
      window.clearInterval(interval)
      for (const t of timeouts) window.clearTimeout(t)
    }
  }, [paused])

  return {
    serviceTick: ticks.service,
    connectionTick: ticks.connection,
    modelTick: ticks.model,
    usageTick: ticks.usage,
    paused,
    statsVisible,
    gridVisible,
    gpuVisible,
    setStatsElement,
    setGridElement,
    setGpuElement,
  }
}
