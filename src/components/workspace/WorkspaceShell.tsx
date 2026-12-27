import type { ReactNode } from 'react'

export interface WorkspaceShellProps {
  title: string
  /** 头部右侧专属操作区，禁止出现图标装饰 */
  action?: ReactNode
  /** 内容区附加类；右工作区用固定内容区 + 内部卡片列表滚动 */
  bodyClassName?: string
  children: ReactNode
}

/** 两区共用的工作区容器：56px 固定头部 + 独立滚动内容区 */
export function WorkspaceShell({ title, action, bodyClassName = '', children }: WorkspaceShellProps) {
  return (
    <section className="md-workspace">
      <div className="md-workspace-header">
        <h2 className="md-workspace-title">{title}</h2>
        <div className="md-workspace-head-actions">{action}</div>
      </div>
      <div className={`md-workspace-body ${bodyClassName}`.trim()}>{children}</div>
    </section>
  )
}
