import { useEffect, useState } from 'react'

export type ViewportBp = 'sm' | 'md' | 'lg' | 'xl'

function bpForWidth(width: number): ViewportBp {
  if (width >= 1600) return 'xl' // 四栏
  if (width >= 1280) return 'lg' // 两栏 + 左列 320
  if (width >= 1080) return 'md' // 两栏 + 左列 280
  return 'sm' // 单列堆叠
}

/** ResizeObserver 监听视口宽度，100ms 防抖后再更新布局断点，避免 resize 期间连续重排 */
export function useViewportBp(): { width: number; bp: ViewportBp } {
  const [state, setState] = useState(() => {
    const w = typeof window === 'undefined' ? 1920 : window.innerWidth
    return { width: w, bp: bpForWidth(w) }
  })

  useEffect(() => {
    let timer: number | null = null
    const apply = (width: number) => {
      const bp = bpForWidth(width)
      document.documentElement.dataset.bp = bp
      document.documentElement.style.setProperty('--md-viewport-w', `${width}px`)
      setState((prev) => (prev.width === width && prev.bp === bp ? prev : { width, bp }))
    }
    apply(window.innerWidth)
    const observer = new ResizeObserver(() => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        apply(window.innerWidth)
      }, 100)
    })
    observer.observe(document.documentElement)
    return () => {
      observer.disconnect()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [])

  return state
}
