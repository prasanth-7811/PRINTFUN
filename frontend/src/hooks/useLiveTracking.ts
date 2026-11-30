import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { orderService } from '../services/orders'

const POLL_MS = 15_000

/**
 * Live order status: polls a tiny endpoint every 15 s while the tab is
 * visible, stops for delivered/cancelled orders, and refreshes the full
 * order (items, design requests, payment) whenever something changed.
 */
export function useLiveTracking(orderId: string | undefined) {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['order-tracking', orderId],
    queryFn: () => orderService.getTracking(orderId!),
    enabled: !!orderId,
    refetchInterval: (query) => (query.state.data?.is_final ? false : POLL_MS),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
  const lastUpdated = useRef<string | undefined>(undefined)
  useEffect(() => {
    const u = q.data?.updated_at
    if (!u) return
    if (lastUpdated.current && lastUpdated.current !== u) {
      qc.invalidateQueries({ queryKey: ['order', String(orderId)] })
    }
    lastUpdated.current = u
  }, [q.data?.updated_at, orderId, qc])
  return { tracking: q.data, lastChecked: q.dataUpdatedAt, isError: q.isError }
}
