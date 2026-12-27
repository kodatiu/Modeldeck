import { useEffect } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  checkServiceStatus,
  fetchServiceStatus,
  startOllamaService,
  stopOllamaService,
  subscribeServiceState,
} from '../api/bridge'
import type { OllamaServiceStatus, ServiceActionResult } from '../types'

export function useServiceStatus() {
  const qc = useQueryClient()
  const query = useQuery<ServiceActionResult>({
    queryKey: ['ollamaService'],
    queryFn: fetchServiceStatus,
    refetchInterval: (q) => (q.state.data?.status?.state === 'starting' ? 500 : 10000),
    retry: false,
    placeholderData: keepPreviousData,
  })

  useEffect(() => subscribeServiceState((status: OllamaServiceStatus) => {
    qc.setQueryData(['ollamaService'], { ok: true, status })
  }), [qc])

  const status = query.data?.status ?? null
  const setStatus = (next: OllamaServiceStatus) => qc.setQueryData(['ollamaService'], { ok: true, status: next })

  return {
    ...query,
    status,
    setStatus,
    check: checkServiceStatus,
    start: startOllamaService,
    stop: stopOllamaService,
  }
}
