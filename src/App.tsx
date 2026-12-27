import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ConfigDrawer } from './components/ConfigDrawer'
import { Dashboard } from './components/Dashboard'
import { ConfirmUnloadDialog, ToastStack } from './components/States'
import { useConnectionQuery, useModelActions, useSystemQuery } from './hooks/useDeckQueries'
import { subscribeToast } from './api/bridge'
import { useDeckStore } from './store/useDeckStore'
import type { Theme, UnifiedModel } from './types'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 2000, refetchOnWindowFocus: false },
  },
})

function useResolvedTheme(theme: Theme) {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const resolved = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
      document.documentElement.dataset.theme = resolved
      document.body.style.background = resolved === 'dark' ? '#1f1f1f' : '#f5f5f5'
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

function Deck() {
  const theme = useDeckStore((s) => s.theme)
  const refreshInterval = useDeckStore((s) => s.refreshInterval)
  const confirmUnload = useDeckStore((s) => s.confirmUnload)
  const toasts = useDeckStore((s) => s.toasts)
  const dismissToast = useDeckStore((s) => s.dismissToast)
  const pushToast = useDeckStore((s) => s.pushToast)
  const setConfirmUnload = useDeckStore((s) => s.setConfirmUnload)
  const [configModel, setConfigModel] = useState<UnifiedModel | null>(null)
  useResolvedTheme(theme)

  useEffect(() => subscribeToast((t) => pushToast({ text: t.text, tone: t.tone })), [pushToast])

  const connectionQuery = useConnectionQuery()
  const systemQuery = useSystemQuery()
  const actions = useModelActions()

  const connection = connectionQuery.data ?? 'stopped'

  const handleToggle = (model: UnifiedModel) => {
    if (model.status === 'running' || model.status === 'loaded') {
      actions.requestStop(model)
      return Promise.resolve({ ok: true })
    }
    return actions.start(model.id)
  }

  return (
    <>
      <Dashboard
        connection={connection}
        connectionStale={connectionQuery.isRefetchError}
        refreshInterval={refreshInterval}
        system={systemQuery.data}
        onRefresh={actions.refresh}
        onToggleModel={handleToggle}
      />

      {confirmUnload && (
        <ConfirmUnloadDialog
          target={confirmUnload}
          onCancel={() => setConfirmUnload(null)}
          onConfirm={() => void actions.confirmStop()}
        />
      )}
      <ConfigDrawer
        model={configModel}
        open={Boolean(configModel)}
        onClose={() => setConfigModel(null)}
      />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Deck />
    </QueryClientProvider>
  )
}
