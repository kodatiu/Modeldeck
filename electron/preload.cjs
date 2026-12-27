const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('modeldeck', {
  system: () => ipcRenderer.invoke('deck:system'),
  request: (kind, reqPath, init) => ipcRenderer.invoke('deck:request', kind, reqPath, init),
  control: (action, model) => ipcRenderer.invoke('deck:control', action, model),
  config: (modelId) => ipcRenderer.invoke('deck:config', modelId),
  revealKey: (modelId) => ipcRenderer.invoke('deck:revealKey', modelId),
  copyKey: (modelId) => ipcRenderer.invoke('deck:copyKey', modelId),
  connections: () => ipcRenderer.invoke('deck:connections'),
  connectionMonitor: (active) => ipcRenderer.send('deck:connectionMonitor', Boolean(active)),
  reauthorize: () => ipcRenderer.invoke('deck:reauthorize'),
  serviceStatus: () => ipcRenderer.invoke('ollama:getStatus'),
  serviceCheck: () => ipcRenderer.invoke('ollama:check'),
  serviceStart: () => ipcRenderer.invoke('ollama:start'),
  serviceStop: () => ipcRenderer.invoke('ollama:stop'),
  serviceRestart: () => ipcRenderer.invoke('ollama:restart'),
  serviceReadLog: () => ipcRenderer.invoke('ollama:readLog'),
  serviceOpenLog: () => ipcRenderer.invoke('ollama:openLog'),
  getAutoStart: () => ipcRenderer.invoke('ollama:getAutoStart'),
  setAutoStart: (enable) => ipcRenderer.invoke('ollama:setAutoStart', enable),
  openServicesMsc: () => ipcRenderer.invoke('ollama:openServicesMsc'),
  openInstallDir: () => ipcRenderer.invoke('ollama:openInstallDir'),
  modelDirSize: (force) => ipcRenderer.invoke('ollama:modelDirSize', force),
  measureModel: (modelId) => ipcRenderer.invoke('ollama:measureModel', modelId),
  clearMeasureCache: (modelId) => ipcRenderer.invoke('ollama:clearMeasureCache', modelId),
  usageStatus: () => ipcRenderer.invoke('usage:getStatus'),
  usageSummary: (range) => ipcRenderer.invoke('usage:getSummary', range),
  usageRecords: (range, page, pageSize) => ipcRenderer.invoke('usage:getRecords', range, page, pageSize),
  usageGroupStats: (range, by) => ipcRenderer.invoke('usage:getGroupStats', range, by),
  usageExportCsv: (range) => ipcRenderer.invoke('usage:exportCsv', range),
  usageSetLogPath: (filePath) => ipcRenderer.invoke('usage:setLogPath', filePath),
  usageOpenLogDir: () => ipcRenderer.invoke('usage:openLogDir'),
  gpuInfo: () => ipcRenderer.invoke('deck:gpu'),
  gpuRetry: () => ipcRenderer.invoke('deck:gpuRetry'),
  gpuAuthorize: () => ipcRenderer.invoke('deck:gpuAuth'),
  runningModels: () => ipcRenderer.invoke('deck:runningModels'),
  modelDetail: (name) => ipcRenderer.invoke('model:detail', name),
  modelResidentList: () => ipcRenderer.invoke('model:residentList'),
  modelSetResident: (name, resident) => ipcRenderer.invoke('model:setResident', name, resident),
  modelDelete: (name) => ipcRenderer.invoke('model:delete', name),
  modelSaveModelfile: (name, modelfile) => ipcRenderer.invoke('model:saveModelfile', name, modelfile),
  usageModelStats: (name) => ipcRenderer.invoke('usage:getModelStats', name),
  openModelLibrary: () => ipcRenderer.invoke('deck:openModelLibrary'),
  portOccupancy: () => ipcRenderer.invoke('deck:portOccupancy'),
  onServiceState: (cb) => {
    const listener = (_e, status) => cb(status)
    ipcRenderer.on('ollama:stateChanged', listener)
    return () => ipcRenderer.removeListener('ollama:stateChanged', listener)
  },
  onPauseState: (cb) => {
    const listener = (_e, state) => cb(state)
    ipcRenderer.on('deck:pauseState', listener)
    return () => ipcRenderer.removeListener('deck:pauseState', listener)
  },
  onToast: (cb) => {
    const listener = (_e, toast) => cb(toast)
    ipcRenderer.on('deck:toast', listener)
    return () => ipcRenderer.removeListener('deck:toast', listener)
  },
})
