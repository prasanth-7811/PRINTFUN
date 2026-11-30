import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bell, BellOff, X } from 'lucide-react'
import { orderService } from '../../services/orders'
import type { AdminLiveFeed } from '../../types'
import { CURRENCY } from '../../config/brand'

const MUTE_KEY = 'ph_admin_mute'
const readMute = () => { try { return localStorage.getItem(MUTE_KEY) === '1' } catch { return false } }

function chime() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext
    const ctx = new Ctx()
    ;[880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.15)
      g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + i * 0.15 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.15 + 0.25)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + i * 0.15)
      o.stop(ctx.currentTime + i * 0.15 + 0.3)
    })
    setTimeout(() => ctx.close(), 800)
  } catch { /* audio not allowed: visual alert still shows */ }
}

/** Polls the admin live feed; exposes counts for nav badges and pops new-order alerts. */
export function useAdminLive() {
  const since = useRef(0)
  const [alerts, setAlerts] = useState<AdminLiveFeed['new_orders']>([])
  const [muted, setMuted] = useState(readMute)
  const q = useQuery({
    queryKey: ['admin-live'],
    queryFn: async () => {
      const feed = await orderService.adminLive(since.current)
      if (since.current && feed.new_orders.length) {
        setAlerts(prev => [...feed.new_orders.filter(n => !prev.some(p => p.id === n.id)), ...prev].slice(0, 5))
        if (!readMute()) chime()
      }
      since.current = Math.max(since.current, feed.latest_id)
      return feed
    },
    refetchInterval: 20_000,
    refetchIntervalInBackground: true,   // admins often keep the panel in a background tab
  })
  const toggleMute = () => setMuted(m => { const n = !m; try { localStorage.setItem(MUTE_KEY, n ? '1' : '0') } catch { /* ignore */ } return n })
  return { feed: q.data, alerts, dismiss: (id: number) => setAlerts(a => a.filter(x => x.id !== id)), clear: () => setAlerts([]), muted, toggleMute }
}

export default function LiveOrderAlerts({ live }: { live: ReturnType<typeof useAdminLive> }) {
  const { pathname } = useLocation()
  const { alerts, dismiss, clear, muted, toggleMute } = live
  // Unseen new orders appear in the browser tab title.
  useEffect(() => {
    const base = 'PRINTHEAVEN Admin'
    document.title = alerts.length ? `(${alerts.length}) New order${alerts.length > 1 ? 's' : ''} · ${base}` : base
    return () => { document.title = 'PRINTHEAVEN' }
  }, [alerts.length])
  useEffect(() => { if (pathname === '/admin/orders') clear() }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <button onClick={toggleMute} title={muted ? 'Turn new-order sound on' : 'Mute new-order sound'}
        aria-label={muted ? 'Turn new-order sound on' : 'Mute new-order sound'}
        className="p-2 rounded-lg hover:bg-zinc-100 text-zinc-500">
        {muted ? <BellOff size={16} /> : <Bell size={16} />}
      </button>
      <div className="fixed bottom-5 right-5 z-50 space-y-2 w-80 max-w-[calc(100vw-2.5rem)]" aria-live="polite">
        {alerts.map(a => (
          <div key={a.id} className="bg-zinc-900 text-white rounded-2xl shadow-xl p-4 flex gap-3 items-start">
            <span className="mt-1 h-2.5 w-2.5 rounded-full bg-green-400 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold">New order #{a.order_number}</p>
              <p className="text-xs text-zinc-300">{a.customer || 'Customer'} · {CURRENCY}{a.total}</p>
              <Link to={`/admin/orders/${a.id}`} onClick={() => dismiss(a.id)} className="text-xs font-semibold underline mt-1 inline-block">Open order</Link>
            </div>
            <button onClick={() => dismiss(a.id)} aria-label="Dismiss" className="text-zinc-400 hover:text-white"><X size={14} /></button>
          </div>
        ))}
      </div>
    </>
  )
}
