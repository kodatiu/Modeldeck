import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConnectionStatus, MergedModel, ModelUsageStats, PortOccupancyResult, SystemSnapshot } from '../types'
import { useDeckScheduler } from '../renderer/src/hooks/useDeckScheduler'
import { useViewportBp } from '../hooks/useViewportBp'
import { useModelMeasure, type ModelMeasureView } from '../renderer/src/hooks/useModelMeasure'
import { useOllamaModels } from '../renderer/src/hooks/useOllamaModels'
import { useOllamaService } from '../renderer/src/hooks/useOllamaService'
import { useGpuInfo } from '../renderer/src/hooks/useGpuInfo'
import { useRunningModels } from '../renderer/src/hooks/useRunningModels'
import { useUsageStats } from '../renderer/src/hooks/useUsageStats'
import { useConnectionRecords } from '../renderer/src/hooks/useConnectionRecords'
import { useModelManagement } from '../renderer/src/hooks/useModelManagement'
import { ResourceBar } from './ResourceBar'
import { StatsGrid } from './stats/StatsGrid'
import { TopBar } from './TopBar'
import type { DeckModelAction } from './model/DeckModelCard'
import { ConfirmResidentUnloadDialog, DeleteModelDialog, ModelfileEditDialog, ModelDetailDrawer } from './model/ModelDetailDrawer'
import { ModelsWorkspace } from './workspace/ModelsWorkspace'
import { ServiceWorkspace } from './workspace/ServiceWorkspace'
import { ServiceLogDrawer } from './ServiceLogDrawer'
import { fetchModelUsageStats, fetchPortOccupancy, fetchResidentModels, openModelLibrary, readOllamaLog, setModelResident } from '../api/bridge'
import { useDeckStore } from '../store/useDeckStore'

export interface DashboardProps {
  connection: ConnectionStatus
  connectionStale: boolean
  refreshInterval: number
  system: SystemSnapshot | undefined
  onRefresh: () => void
  onToggleModel: (model: MergedModel) => Promise<{ ok: boolean; error?: string }>
}

/** 三段式调度层：双工作区 / 三栏统计 / 底部资源条；统一错峰轮询与暂停策略 */
export function Dashboard({
  connection,
  connectionStale,
  refreshInterval,
  system,
  onRefresh,
  onToggleModel,
}: DashboardProps) {
  const scheduler = useDeckScheduler()
  const { bp } = useViewportBp()
  const [bpFade, setBpFade] = useState(false)
  const firstBp = useRef(true)
  useEffect(() => {
    if (firstBp.current) { firstBp.current = false; return }
    setBpFade(false)
    const id = window.requestAnimationFrame(() => setBpFade(true))
    return () => window.cancelAnimationFrame(id)
  }, [bp])
  const pollEnabled = !scheduler.paused
  const service = useOllamaService({ externalTick: scheduler.serviceTick, pollEnabled })
  const serviceRunning = service.status?.state === 'running'
  const models = useOllamaModels({
    enabled: serviceRunning,
    intervalMs: refreshInterval,
    externalTick: scheduler.modelTick,
    pollEnabled,
  })
  const usage = useUsageStats({
    visible: scheduler.statsVisible,
    pollEnabled,
    tick: scheduler.usageTick,
  })
  const gpu = useGpuInfo({ visible: scheduler.gpuVisible, paused: scheduler.paused })
  const [connEl, setConnEl] = useState<HTMLDivElement | null>(null)
  const [connVisible, setConnVisible] = useState(true)
  useEffect(() => {
    if (!connEl) return
    const root = connEl.closest('.md-main-scroll') as Element | null
    const observer = new IntersectionObserver(([entry]) => setConnVisible(Boolean(entry?.isIntersecting)), {
      root: root || null,
      threshold: 0.01,
    })
    observer.observe(connEl)
    return () => observer.disconnect()
  }, [connEl])
  const connections = useConnectionRecords({
    visible: scheduler.statsVisible && connVisible,
    paused: scheduler.paused,
  })
  const running = useRunningModels({ visible: scheduler.gridVisible, paused: scheduler.paused, tick: connections.tick })
  const measure = useModelMeasure(models.models)
  const [residentModels, setResidentModels] = useState<string[]>([])
  const [confirmResidentUnload, setConfirmResidentUnload] = useState<MergedModel | null>(null)
  const loadResident = useCallback(async () => {
    const r = await fetchResidentModels()
    if (r.ok) setResidentModels(r.models)
  }, [])
  useEffect(() => { void loadResident() }, [loadResident])
  const management = useModelManagement(() => { handleRefresh(); void usage.refresh(); void loadResident() })
  const pushToast = useDeckStore((s) => s.pushToast)
  const prevRunning = useRef(serviceRunning)
  const stale = Boolean(models.error) || connectionStale
  const [portInfo, setPortInfo] = useState<PortOccupancyResult | null>(null)
  const [showPortDetail, setShowPortDetail] = useState(false)
  const [showServiceLog, setShowServiceLog] = useState(false)
  const [serviceLogDir, setServiceLogDir] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void readOllamaLog().then((r) => {
      if (!alive || !r.path) return
      const m = r.path.match(/^(.*)[\\/][^\\/]+$/)
      setServiceLogDir(m ? m[1] : null)
    }).catch(() => {})
    return () => { alive = false }
  }, [])
  const [statsByModel, setStatsByModel] = useState<Record<string, ModelUsageStats>>({})
  const modelNamesKey = models.models.map((m) => m.name).join('\n')

  // 卡片调用次数与上下文已用量随统计轮询（12s）刷新，不阻塞其他模块
  useEffect(() => {
    if (!pollEnabled || !serviceRunning || !modelNamesKey) return
    void management.loadCapabilities(modelNamesKey.split('\n'))
  }, [modelNamesKey, pollEnabled, serviceRunning, management.loadCapabilities])

  useEffect(() => {
    if (!pollEnabled || !serviceRunning || !modelNamesKey) return
    let alive = true
    const names = modelNamesKey.split('\n')
    void Promise.all(names.map(async (name) => {
      try { return [name, await fetchModelUsageStats(name)] as const }
      catch { return null }
    })).then((entries) => {
      if (!alive) return
      const next: Record<string, ModelUsageStats> = {}
      for (const entry of entries) if (entry && entry[1].ok) next[entry[0]] = entry[1]
      setStatsByModel(next)
    })
    return () => { alive = false }
  }, [scheduler.usageTick, pollEnabled, serviceRunning, modelNamesKey])

  useEffect(() => {
    if (scheduler.paused || serviceRunning) { setPortInfo(null); return }
    let alive = true
    const check = () => {
      void fetchPortOccupancy().then((r) => {
        if (!alive) return
        setPortInfo(r.occupied ? r : null)
        if (!r.occupied) setShowPortDetail(false)
      }).catch(() => {})
    }
    check()
    const id = window.setInterval(check, 12000)
    return () => { alive = false; window.clearInterval(id) }
  }, [scheduler.paused, serviceRunning])

  const installed = Boolean(service.status?.installDir || service.status?.executablePath || service.status?.modelDir)
  const topAlert = !installed && service.status ? (
    <div className="md-ws-warning" role="alert">
      未检测到 Ollama 安装，请先前往 <span className="md-mono">https://ollama.com/download</span> 安装后重启 ModelDeck。
    </div>
  ) : portInfo ? (
    <div className="md-port-warning" role="alert">
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <span>端口 11434 被占用</span>
        <button type="button" className="md-text-btn" style={{ color: 'inherit', fontSize: 12 }} onClick={() => setShowPortDetail((v) => !v)}>
          查看占用进程
        </button>
      </div>
      {showPortDetail && (
        <div className="md-mono w-full break-all text-[11px]">
          {portInfo.processName || '未知进程'}{portInfo.pid ? ` · PID ${portInfo.pid}` : ''}{portInfo.executablePath ? ` · ${portInfo.executablePath}` : ''}
        </div>
      )}
    </div>
  ) : undefined

  useEffect(() => {
    if (!prevRunning.current && serviceRunning) void models.refresh()
    prevRunning.current = serviceRunning
  }, [serviceRunning, models.refresh])

  const handleRefresh = () => {
    void models.refresh()
    void usage.refresh()
    onRefresh()
  }

  const handleAction = (action: DeckModelAction) => {
    if (action.type === 'detail') void management.openDetail(action.model)
    else if (action.type === 'edit') void management.openEdit(action.model)
    else if (action.type === 'delete') management.requestDelete(action.model)
    else if (action.type === 'resident') {
      if (action.resident) {
        void setModelResident(action.model.id, true).then((res) => {
          if (!res.ok) pushToast({ text: res.error || '加载常驻模型失败', tone: 'error' })
          else { void loadResident(); handleRefresh() }
        })
      } else {
        setConfirmResidentUnload(action.model)
      }
    }
    else if (action.type === 'toggle') {
      const { model } = action
      const isOn = model.status === 'running' || model.status === 'loaded'
      if (isOn) {
        onToggleModel(model)
        return
      }
      management.setLoadState(model.id, { active: true, downloadedGB: null, totalGB: null, error: null })
      void onToggleModel(model).then((res) => {
        management.setLoadState(model.id, res.ok ? null : {
          active: false, downloadedGB: null, totalGB: null, error: res.error || '加载失败',
        })
      })
    }
  }

  const handleBrowseLibrary = () => {
    void openModelLibrary().then((res) => {
      if (!res.ok) pushToast({ text: res.error || '打开模型库失败', tone: 'error' })
    })
  }

  const loadedModelCount = models.models.filter(
    (m) => m.status === 'running' || m.status === 'loaded',
  ).length

  const handleToggleService = () => { void service.toggleService() }
  const handleRestart = () => { void service.restart() }
  const detailMeasure = management.detailModel ? measure.view(management.detailModel) : null

  return (
    <div className="md-app-shell">
      <TopBar connection={connection} stale={stale} onRefresh={handleRefresh} />

      <div className={`md-main-scroll ${bpFade ? 'md-bp-fade' : ''}`}>
        {/* 第一段：等高双工作区 */}
        <div className="md-workspace-grid" data-model-count={models.models.length}>
          <ServiceWorkspace
            status={service.status}
            autoStart={service.autoStart}
            now={service.now}
            serviceError={service.error}
            loadedModelCount={loadedModelCount}
            dirSize={service.dirSize}
            dirSizeLoading={service.dirSizeLoading}
            logDir={serviceLogDir}
            showServicesMsc={service.status?.launchMode === 'service'}
            onCalculateModelDirSize={(force) => void service.calculateModelDirSize(force)}
            onRecheck={() => void service.recheck()}
            onToggleService={handleToggleService}
            onSetAutoStart={service.applyAutoStart}
            onRestart={handleRestart}
            onOpenLog={() => setShowServiceLog(true)}
            onOpenServicesMsc={() => void service.openServicesMsc()}
            onOpenInstallDir={() => void service.openInstallDir()}
            onRefreshAutoStart={() => void service.refreshAutoStart()}
            topAlert={topAlert}
          />

          <ModelsWorkspace
            models={models.models}
            runningModels={running.result?.models ?? []}
            loading={models.loading}
            error={models.error}
            stale={stale}
            serviceRunning={serviceRunning}
            capabilitiesByModel={management.capabilitiesByModel}
            loadStates={management.loadStates}
            statsByModel={statsByModel}
            metricsByModel={usage.modelMetrics}
            loadedAtByModel={running.result?.loadedAtByModel}
            now={service.now}
            residentModels={residentModels}
            removingModels={management.removingModels}
            onRefresh={handleRefresh}
            onAction={handleAction}
            onBrowseLibrary={handleBrowseLibrary}
          />
        </div>

        {/* 第二段：四栏并列（用量统计 / GPU 负载 / 连接记录 / 消耗分布） */}
        <StatsGrid
          stats={usage}
          gpu={gpu}
          runningModels={running.result?.models ?? []}
          system={system}
          pollEnabled={pollEnabled}
          visible={scheduler.gridVisible}
          serviceRunning={serviceRunning}
          setGridElement={scheduler.setGridElement}
          setGpuElement={scheduler.setGpuElement}
          connection={connections}
          setConnectionElement={setConnEl}
          onGpuAuthorize={() => void gpu.authorize()}
          disabled={!installed}
        />
      </div>

      {/* 第三段：全宽固定底部资源条 */}
      <footer className="md-resource-bar flex items-center px-8">
        <ResourceBar system={system} stale={stale} />
      </footer>

      <ModelDetailDrawer
        model={management.detailModel}
        detail={management.detail}
        usageStats={management.usageStats}
        connectionInfo={management.connectionInfo}
        loading={management.detailLoading}
        measureActive={detailMeasure?.active ?? false}
        measureBusy={detailMeasure?.busy ?? false}
        measureText={detailMeasure ? formatMeasure(detailMeasure) : null}
        onMeasure={management.detailModel ? () => {
          const m = management.detailModel!
          const v = measure.view(m)
          if (v.confirmOpen) measure.confirm(m)
          else if (v.error) measure.retry(m)
          else measure.request(m)
        } : undefined}
        onClose={management.closeDetail}
        onEdit={management.openEdit}
        onDelete={management.requestDelete}
      />
      {detailMeasure?.confirmOpen && management.detailModel && (
        <div className="md-model-drawer-mask" onClick={() => measure.cancel()} role="presentation">
          <div className="md-edit-dialog md-edit-dialog-sm" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="p-5">
              <h3 className="text-[15px] font-semibold" style={{ color: 'var(--md-text)' }}>触发模型加载</h3>
              <p className="mt-3 text-[13px] leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                该模型当前未加载，实测将触发加载，可能耗时较长并占用内存，是否继续？
              </p>
              <div className="mt-6 flex justify-end gap-2">
                <button type="button" className="md-control" onClick={() => measure.cancel()}>取消</button>
                <button type="button" className="md-deck-primary-btn" onClick={() => measure.confirm(management.detailModel!)}>开始实测</button>
              </div>
            </div>
          </div>
        </div>
      )}
      <ModelfileEditDialog
        model={management.editTarget}
        value={management.editText}
        saving={management.editSaving}
        onChange={management.setText}
        onCancel={management.closeEdit}
        onSave={() => void management.saveEdit()}
      />
      <DeleteModelDialog
        model={management.deleteTarget}
        resident={Boolean(management.deleteTarget && residentModels.includes(management.deleteTarget.id))}
        busy={management.deleteBusy}
        onCancel={management.closeDelete}
        onConfirm={() => management.confirmDelete()}
      />
      <ConfirmResidentUnloadDialog
        model={confirmResidentUnload}
        onCancel={() => setConfirmResidentUnload(null)}
        onConfirm={() => {
          const target = confirmResidentUnload
          setConfirmResidentUnload(null)
          if (!target) return
          void setModelResident(target.id, false).then((res) => {
            if (!res.ok) pushToast({ text: res.error || '卸载模型失败', tone: 'error' })
            else { void loadResident(); handleRefresh() }
          })
        }}
      />
      <ServiceLogDrawer open={showServiceLog} onClose={() => setShowServiceLog(false)} />
    </div>
  )
}

function formatMeasure(view: ModelMeasureView): string | null {
  if (view.error) return `实测失败：${view.error}`
  if (view.active) return '正在实测模型性能…'
  const p = view.cache?.performance
  if (!p) return null
  const parts = [
    p.generationSpeed !== null ? `生成速度 ${p.generationSpeed.toFixed(1)} t/s` : null,
    p.ttftMs !== null ? `首字延迟 ${(p.ttftMs / 1000).toFixed(2)} s` : null,
    p.promptSpeed !== null ? `Prompt 速度 ${p.promptSpeed.toFixed(1)} t/s` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}
