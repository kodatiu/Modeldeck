import type { CSSProperties, ReactNode } from 'react'

export interface CardProps {
  header?: ReactNode
  content?: ReactNode
  footer?: ReactNode
  children?: ReactNode
  className?: string
  style?: CSSProperties
  /** default=12px 圆角+阴影；plain=8px 圆角+边框无阴影（工作区卡片） */
  variant?: 'default' | 'plain'
  /** 仅透传 data-* 属性，不改变 DOM 结构与样式 */
  dataAttrs?: Record<string, string | number | undefined>
}

/** 完全受控的通用卡片组件，统一圆角 / 背景 / 层级规范 */
export function Card({
  header,
  content,
  footer,
  children,
  className,
  style,
  variant = 'default',
  dataAttrs,
}: CardProps) {
  const base = variant === 'plain' ? 'md-model-item md-fade' : 'md-card md-fade p-5'
  return (
    <article className={`${base} ${className ?? ''}`.trim()} style={style} {...dataAttrs}>
      {header}
      {content}
      {footer}
      {children}
    </article>
  )
}
