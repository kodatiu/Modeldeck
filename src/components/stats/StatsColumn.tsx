import type { ReactNode } from 'react'

export interface StatsColumnProps {
  title: string
  actions?: ReactNode
  /** 头部下方的附加行（如 GPU 多卡 Tab 栏），下方同样带 1px 分隔线 */
  subHeader?: ReactNode
  children: ReactNode
  footer?: ReactNode
  /** 覆盖内容区的栏内抽屉，不影响头部 */
  overlay?: ReactNode
  className?: string
  contentRef?: (el: HTMLDivElement | null) => void
}

/** 四栏统一容器：36px 头部 / 18px 内边距 / 1px 分隔线 / 14px 内容间距 */
export function StatsColumn({
  title,
  actions,
  subHeader,
  children,
  footer,
  overlay,
  className = '',
  contentRef,
}: StatsColumnProps) {
  return (
    <section className={`md-stats-col ${className}`}>
      <div className="md-stats-col-head">
        <h3 className="md-stats-col-title">{title}</h3>
        {actions && <div className="md-stats-col-actions">{actions}</div>}
      </div>
      {subHeader && <div className="md-stats-col-subhead">{subHeader}</div>}
      <div ref={contentRef} className="md-stats-col-content">
        <div className="md-stats-col-body">
          <div className="md-stats-col-main">{children}</div>
          {footer && <div className="md-stats-col-footer">{footer}</div>}
        </div>
        {overlay}
      </div>
    </section>
  )
}
