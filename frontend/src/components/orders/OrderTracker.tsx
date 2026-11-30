import { useEffect, useRef, useState } from 'react'
import { Truck, CheckCircle, Clock, XCircle, AlertTriangle, ExternalLink, Copy } from 'lucide-react'
import type { OrderTracking } from '../../types'

const STEPS: { status: string; label: string; hint: string }[] = [
  { status: 'placed', label: 'Order Placed', hint: 'We have received your order.' },
  { status: 'confirmed', label: 'Confirmed', hint: 'Your order is confirmed.' },
  { status: 'design_review', label: 'Design Review', hint: 'Our team is checking your artwork for print quality.' },
  { status: 'design_approved', label: 'Design Approved', hint: 'Artwork approved and ready for printing.' },
  { status: 'printing', label: 'Production', hint: 'Your garments are being printed.' },
  { status: 'quality_check', label: 'Quality Check', hint: 'Every piece is inspected before packing.' },
  { status: 'packed', label: 'Packed', hint: 'Packed and waiting for courier pickup.' },
  { status: 'shipped', label: 'Shipped', hint: 'Handed to the courier.' },
  { status: 'out_for_delivery', label: 'Out for Delivery', hint: 'Arriving today.' },
  { status: 'delivered', label: 'Delivered', hint: 'Delivered. Enjoy your PRINTHEAVEN order!' },
]
export const STATUS_LABEL: Record<string, string> = {
  ...Object.fromEntries(STEPS.map(s => [s.status, s.label])),
  design_rejected: 'Design Rejected', cancelled: 'Cancelled',
}
const fmtDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)
  ? new Date(v + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  : v
const fmt = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function useAgo(iso?: number) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 5000); return () => clearInterval(t) }, [])
  if (!iso) return ''
  const s = Math.max(0, Math.round((Date.now() - iso) / 1000))
  return s < 10 ? 'just now' : s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`
}

/** Status timeline + courier card. `live` shows the polling indicator. */
export default function OrderTracker({ tracking, live, lastChecked }: {
  tracking: OrderTracking
  live?: boolean
  lastChecked?: number
}) {
  const ago = useAgo(lastChecked)
  const [copied, setCopied] = useState(false)
  // Briefly highlight the panel when the status changes while watching.
  const prev = useRef(tracking.status)
  const [flash, setFlash] = useState(false)
  useEffect(() => {
    if (prev.current !== tracking.status) {
      prev.current = tracking.status
      setFlash(true)
      const t = setTimeout(() => setFlash(false), 4000)
      return () => clearTimeout(t)
    }
  }, [tracking.status])

  const history = tracking.status_history
  const reached = (status: string) => history.some(h => h.status === status)
  const cancelled = tracking.status === 'cancelled'
  const rejected = tracking.status === 'design_rejected'
  const currentIdx = STEPS.findIndex(s => s.status === tracking.status)
  // Furthest step reached (for cancelled/rejected orders the current status isn't a step).
  const lastIdx = currentIdx >= 0 ? currentIdx
    : Math.max(...STEPS.map((s, i) => (reached(s.status) ? i : -1)), 0)
  const steps = cancelled ? STEPS.slice(0, lastIdx + 1) : STEPS

  return (
    <div className={`bg-white rounded-2xl border p-6 transition-colors duration-700 ${flash ? 'border-green-400 ring-2 ring-green-100' : 'border-zinc-100'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <h2 className="font-bold text-zinc-900 flex items-center gap-2"><Truck size={16} /> Order Tracking</h2>
        {live && !tracking.is_final && (
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" aria-live="polite">
            <span className="relative flex h-2 w-2"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" /><span className="relative inline-flex rounded-full h-2 w-2 bg-green-500" /></span>
            Live{ago ? ` · updated ${ago}` : ''}
          </span>
        )}
      </div>

      {flash && <p className="mb-4 text-sm font-semibold text-green-700" role="status">Status updated: {STATUS_LABEL[tracking.status] || tracking.status}</p>}

      {rejected && (
        <div className="mb-5 flex gap-2 bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-700">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <div><p className="font-semibold">Your design needs changes before printing</p>
            <p className="text-xs mt-0.5">{[...history].reverse().find(h => h.status === 'design_rejected')?.note || 'Please check the note from our team and send a design change request.'}</p></div>
        </div>
      )}

      {(tracking.courier || tracking.tracking_id || tracking.estimated_delivery) && (
        <div className="mb-6 grid sm:grid-cols-3 gap-3 bg-zinc-50 rounded-xl p-4 text-sm">
          {tracking.estimated_delivery && <div><p className="text-xs text-zinc-400">Estimated delivery</p><p className="font-semibold text-zinc-900">{fmtDay(tracking.estimated_delivery)}</p></div>}
          {tracking.courier && <div><p className="text-xs text-zinc-400">Courier</p><p className="font-semibold text-zinc-900">{tracking.courier}</p></div>}
          {tracking.tracking_id && (
            <div className="min-w-0">
              <p className="text-xs text-zinc-400">Tracking</p>
              {tracking.tracking_url ? (
                <a href={tracking.tracking_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-zinc-900 underline break-all">
                  {tracking.tracking_id.startsWith('https://') ? 'Track on courier site' : tracking.tracking_id} <ExternalLink size={12} />
                </a>
              ) : (
                <button onClick={() => { navigator.clipboard?.writeText(tracking.tracking_id!); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
                  className="inline-flex items-center gap-1 font-semibold text-zinc-900 break-all" title="Copy tracking number">
                  {tracking.tracking_id} <Copy size={12} /> {copied && <span className="text-xs text-green-600">copied</span>}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <ol className="relative">
        <div className="absolute left-4 top-0 bottom-0 w-0.5 bg-zinc-100" aria-hidden />
        {steps.map((step, i) => {
          const entry = [...history].reverse().find(h => h.status === step.status)
          const done = !cancelled ? i < lastIdx || (i === lastIdx && tracking.status === 'delivered') : i <= lastIdx
          const current = !cancelled && !rejected && i === currentIdx && tracking.status !== 'delivered'
          return (
            <li key={step.status} className="flex gap-4 relative pb-5 last:pb-0">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 z-10 ${
                current ? 'bg-black text-white' : done ? 'bg-green-500 text-white' : 'bg-zinc-100 text-zinc-400'}`}>
                {done ? <CheckCircle size={14} /> : current ? <Clock size={14} /> : <span className="w-2 h-2 rounded-full bg-current" />}
              </div>
              <div className="flex-1">
                <p className={`text-sm font-semibold ${done || current ? 'text-zinc-900' : 'text-zinc-400'}`}>{step.label}</p>
                {current && <p className="text-xs text-zinc-500">{step.hint}</p>}
                {entry && <p className="text-xs text-zinc-400 mt-0.5">{fmt(entry.timestamp)}</p>}
                {entry?.note && <p className="text-xs text-zinc-600 mt-1 bg-zinc-50 rounded-lg px-2 py-1">{entry.note}</p>}
              </div>
            </li>
          )
        })}
        {cancelled && (
          <li className="flex gap-4 relative">
            <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 z-10 bg-red-500 text-white"><XCircle size={14} /></div>
            <div><p className="text-sm font-semibold text-red-600">Cancelled</p>
              {(() => { const e = [...history].reverse().find(h => h.status === 'cancelled'); return e ? <p className="text-xs text-zinc-400">{fmt(e.timestamp)}{e.note ? ` · ${e.note}` : ''}</p> : null })()}</div>
          </li>
        )}
      </ol>

      {history.length > 0 && (
        <details className="mt-6 text-sm">
          <summary className="cursor-pointer text-zinc-500 hover:text-zinc-800 text-xs font-semibold">Full activity ({history.length})</summary>
          <ul className="mt-3 space-y-2">
            {[...history].reverse().map((h, i) => (
              <li key={i} className="text-xs text-zinc-600 flex gap-2">
                <span className="text-zinc-400 shrink-0 w-28">{fmt(h.timestamp)}</span>
                <span><b>{STATUS_LABEL[h.status] || h.status}</b>{h.note ? ` · ${h.note}` : ''}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
