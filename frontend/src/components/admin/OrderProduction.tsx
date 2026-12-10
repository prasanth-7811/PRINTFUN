import { useState } from 'react'
import { Download, FileImage, Loader2, Printer } from 'lucide-react'
import api from '../../services/api'
import type { Order, OrderItem, CanvasDesign } from '../../types'
import { CURRENCY } from '../../config/brand'
import type { StudioView } from '../../config/printArea'
import { canExportPrintFile, renderPrintFile, saveBlob, saveUrl, sheetCm, PRINT_DPI } from '../../utils/printFile'

// Designs saved before print_cm existed used a fixed 8 px per cm canvas scale.
const LEGACY_PX_PER_CM = 8

function layers(json?: string | null): (Partial<CanvasDesign> & { note?: string })[] {
  if (!json) return []
  try {
    const v = JSON.parse(json)
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

function downloadName(order: Order, item: OrderItem, side: string, i: number) {
  return `${order.order_number}-item${item.id}-${side}-${i + 1}`
}

const sideLayers = (item: OrderItem, side: StudioView) => layers(side === 'front' ? item.front_design : item.back_design)
const sideDims = (item: OrderItem, side: StudioView) => (side === 'front' ? item.front_dimensions : item.back_dimensions)
const printFileName = (order: Order, item: OrderItem, side: string) => `${order.order_number}-item${item.id}-${side}-print-${PRINT_DPI}dpi.png`
async function downloadPrintFile(order: Order, item: OrderItem, side: StudioView) {
  const r = await renderPrintFile(sideLayers(item, side), sideDims(item, side))
  saveBlob(r.blob, printFileName(order, item, side))
  return r
}

/** Transparent PNG of the whole print area at real size (300 DPI), every layer placed exactly. */
function PrintFileButton({ order, item, side }: { order: Order; item: OrderItem; side: StudioView }) {
  const [state, setState] = useState<{ busy?: boolean; msg?: string; error?: string }>({})
  const list = sideLayers(item, side)
  if (!canExportPrintFile(list)) return null
  const sheet = sheetCm(list, sideDims(item, side))
  const run = async () => {
    setState({ busy: true })
    try {
      const r = await downloadPrintFile(order, item, side)
      setState({ msg: `${r.widthPx} × ${r.heightPx} px · ${r.widthCm} × ${r.heightCm} cm at ${r.dpi} DPI${r.missing.length ? ' · skipped ' + r.missing.join(', ') : ''}` })
    } catch (e: any) {
      setState({ error: e?.message || 'Could not build the print file.' })
    }
  }
  return (
    <div className="mt-2">
      <button onClick={run} disabled={state.busy}
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-zinc-900 text-white text-xs font-semibold hover:bg-zinc-700 disabled:opacity-60">
        {state.busy ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
        Download print file (PNG, {sheet.width} × {sheet.height} cm, {PRINT_DPI} DPI)
      </button>
      {state.msg && <p className="text-[11px] text-emerald-700 mt-1">Saved · {state.msg}</p>}
      {state.error && <p className="text-[11px] text-red-600 mt-1">{state.error}</p>}
    </div>
  )
}

/** Download every print file and original artwork in the order, one after another. */
function DownloadAll({ order }: { order: Order }) {
  const [state, setState] = useState<{ busy?: boolean; msg?: string }>({})
  const run = async () => {
    setState({ busy: true })
    let files = 0
    const problems: string[] = []
    for (const item of order.items) {
      for (const side of ['front', 'back'] as StudioView[]) {
        const list = sideLayers(item, side)
        if (canExportPrintFile(list)) {
          try { await downloadPrintFile(order, item, side); files++ } catch (e: any) { problems.push(`item ${item.id} ${side}: ${e?.message}`) }
        }
        for (const [i, d] of list.entries()) {
          if (d.type === 'image' && d.src) { await saveUrl(d.src, downloadName(order, item, side, i) + '-original'); files++ }
        }
        await new Promise(r => setTimeout(r, 300)) // browsers throttle bursts of downloads
      }
    }
    setState({ msg: `${files} file${files === 1 ? '' : 's'} downloaded${problems.length ? ' · ' + problems.join('; ') : ''}` })
  }
  return (
    <div className="flex flex-col items-end">
      <button onClick={run} disabled={state.busy}
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-900 hover:bg-zinc-50 disabled:opacity-60">
        {state.busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Download all
      </button>
      {state.msg && <p className="text-[11px] text-zinc-500 mt-1">{state.msg}</p>}
    </div>
  )
}

/** Print-ready view of every item: previews, artwork files, sizes in cm. */
function PrintFiles({ order }: { order: Order }) {
  return (
    <div className="bg-white rounded-3xl border border-zinc-100 p-6 shadow-sm">
      <div className="flex items-start justify-between gap-3 mb-4">
        <h2 className="font-bold text-base text-zinc-900 flex items-center gap-2"><FileImage size={16} /> Print files</h2>
        <DownloadAll order={order} />
      </div>
      <div className="space-y-6">
        {order.items.map(item => (
          <div key={item.id} className="border border-zinc-100 rounded-2xl p-4">
            <p className="text-sm font-bold text-zinc-900 mb-3">
              {(item.product as any)?.name || 'Custom garment'} · {item.colour} · {item.print_option_id?.replace(/_/g, ' ')}
            </p>
            <div className="grid sm:grid-cols-2 gap-4">
              {(['front', 'back'] as StudioView[]).map(side => {
                const list = layers(side === 'front' ? item.front_design : item.back_design)
                const preview = side === 'front' ? item.front_preview : item.back_preview
                const dims = side === 'front' ? item.front_dimensions : item.back_dimensions
                return (
                  <div key={side}>
                    <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-2">{side}</p>
                    {preview
                      ? <a href={preview} target="_blank" rel="noreferrer"><img src={preview} alt={`${side} mock-up`} className="w-full rounded-xl border border-zinc-100 bg-zinc-50" /></a>
                      : <div className="text-xs text-zinc-400 bg-zinc-50 rounded-xl p-3">{list.length ? 'No mock-up saved.' : 'No print on this side.'}</div>}
                    {list.length > 0 && (
                      <ul className="mt-2 space-y-1.5">
                        {list.map((d, i) => (
                          <li key={d.id || i} className="text-xs text-zinc-600 flex items-center justify-between gap-2">
                            <span>
                              {d.type === 'text' ? `Text "${d.text}" (${d.fontFamily || 'Inter'}, ${d.color})` : `Artwork ${i + 1}`}
                              {d.print_cm
                                ? ` · ${d.print_cm.width} × ${d.print_cm.height} cm · ${d.print_cm.x} cm from left, ${d.print_cm.y} cm from top of print area`
                                : d.width && d.height ? ` · ≈${(d.width / LEGACY_PX_PER_CM).toFixed(1)} × ${(d.height / LEGACY_PX_PER_CM).toFixed(1)} cm` : ''}
                              {(d.print_cm?.rotation ?? d.rotation) ? ` · rotated ${Math.round(d.print_cm?.rotation ?? d.rotation ?? 0)}°` : ''}
                              {d.note ? ` · ${d.note}` : ''}
                            </span>
                            {d.type === 'image' && d.src && (
                              <button type="button" onClick={() => saveUrl(d.src!, downloadName(order, item, side, i) + '-original')}
                                className="inline-flex items-center gap-1 font-semibold text-zinc-900 underline shrink-0">
                                <Download size={12} /> Original
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <PrintFileButton order={order} item={item} side={side} />
                    {list.length > 0 && dims && (
                      <p className="text-[11px] text-zinc-500 mt-1">
                        Largest print: {dims.width} × {dims.height} cm
                        {dims.area && <> · {dims.zone === 'logo' ? 'Logo area' : 'Print area'} {dims.area.width} × {dims.area.height} cm, top edge {dims.area.top_from_neck} cm below the neck seam{dims.area.center_offset ? `, centre ${Math.abs(dims.area.center_offset)} cm to the wearer's ${dims.area.center_offset > 0 ? 'left' : 'right'}` : ''}</>}
                        {dims.garment && <> · {dims.garment}</>}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function DesignRequests({ order, onChange }: { order: Order; onChange: () => void }) {
  const [response, setResponse] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  const reqs = order.design_requests || []
  if (!reqs.length) return null
  const resolve = async (id: number, status: 'applied' | 'declined') => {
    setBusy(id)
    setError('')
    try {
      await api.put(`/orders/admin/design-requests/${id}`, { status, response: response[id] || '' })
      onChange()
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not update the request.')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="bg-white rounded-3xl border border-zinc-100 p-6 shadow-sm">
      <h2 className="font-bold text-base text-zinc-900 mb-4">Design change requests</h2>
      <div className="space-y-4">
        {reqs.map(r => (
          <div key={r.id} className="border border-zinc-100 rounded-2xl p-4 text-sm">
            <div className="flex justify-between gap-2">
              <p className="text-zinc-800">&ldquo;{r.message}&rdquo;</p>
              <span className={`text-xs font-semibold px-2 py-0.5 rounded-full h-fit ${r.status === 'open' ? 'bg-amber-100 text-amber-700' : r.status === 'applied' ? 'bg-green-100 text-green-700' : 'bg-zinc-100 text-zinc-600'}`}>{r.status}</span>
            </div>
            <p className="text-xs text-zinc-400 mt-1">{new Date(r.created_at).toLocaleString('en-IN')}{r.side ? ` · ${r.side}` : ''}{r.order_item_id ? ` · item ${r.order_item_id}` : ''}</p>
            {r.new_artwork && (
              <a href={r.new_artwork} target="_blank" rel="noreferrer" className="block mt-2">
                <img src={r.new_artwork} alt="Replacement artwork" className="max-h-40 rounded-lg border border-zinc-100 bg-zinc-50" />
              </a>
            )}
            {r.status === 'open' ? (
              <div className="mt-3 space-y-2">
                <input value={response[r.id] || ''} onChange={e => setResponse({ ...response, [r.id]: e.target.value })}
                  placeholder="Reply to the customer (optional)" aria-label="Reply to the customer"
                  className="w-full px-3 py-2 border border-zinc-200 rounded-xl text-sm" />
                <div className="flex gap-2">
                  <button disabled={busy === r.id} onClick={() => resolve(r.id, 'applied')} className="bg-black text-white px-4 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50">
                    {r.new_artwork ? 'Apply new artwork' : 'Mark done'}</button>
                  <button disabled={busy === r.id} onClick={() => resolve(r.id, 'declined')} className="border border-zinc-200 px-4 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50">Decline</button>
                </div>
              </div>
            ) : r.admin_response && <p className="text-xs text-zinc-500 mt-2">Reply: {r.admin_response}</p>}
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
    </div>
  )
}

interface PaymentRecord { id: number; status: string; amount: number; method: string | null; mode: string; provider_payment_id: string | null; provider_order_id: string | null; error: string | null; created_at: string }

function Payments({ order, onChange }: { order: Order & { payments?: PaymentRecord[] }; onChange: () => void }) {
  const [reference, setReference] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const record = async () => {
    if (!confirm(`Mark order #${order.order_number} as paid (${CURRENCY}${order.total}) with reference ${reference}?`)) return
    setBusy(true)
    setError('')
    try {
      await api.put(`/orders/admin/${order.id}/payment`, { payment_status: 'paid', reference })
      setReference('')
      onChange()
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not record payment.')
    } finally {
      setBusy(false)
    }
  }
  const verifyUpi = async (received: boolean) => {
    const question = received
      ? `Confirm you received ${CURRENCY}${order.total} with UPI reference ${order.payment_id} in your bank / UPI app?`
      : `Mark UPI reference ${order.payment_id} as NOT received? The customer will be asked to check it or pay again.`
    if (!confirm(question)) return
    setBusy(true)
    setError('')
    try {
      await api.put(`/orders/admin/${order.id}/payment`, received
        ? { payment_status: 'paid', reference: order.payment_id }
        : { payment_status: 'pending' })
      onChange()
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not update the payment.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="bg-white rounded-3xl border border-zinc-100 p-6 shadow-sm">
      {order.payment_method === 'upi' && order.payment_status === 'verifying' && (
        <div className="mb-5 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-bold text-amber-900">Verify UPI payment</p>
          <p className="text-sm text-amber-900 mt-1">
            Customer says they paid <b>{CURRENCY}{order.total}</b>. UPI reference (UTR):{' '}
            <span className="font-mono font-bold select-all">{order.payment_id}</span>
          </p>
          <p className="text-xs text-amber-800 mt-1">Open your bank or UPI app and find this amount and reference before confirming.</p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button onClick={() => verifyUpi(true)} disabled={busy}
              className="bg-emerald-600 text-white px-4 py-2 rounded-xl text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50">Received, mark paid</button>
            <button onClick={() => verifyUpi(false)} disabled={busy}
              className="bg-white border border-red-200 text-red-700 px-4 py-2 rounded-xl text-xs font-semibold hover:bg-red-50 disabled:opacity-50">Not received</button>
          </div>
        </div>
      )}
      <h2 className="font-bold text-base text-zinc-900 mb-3">Payment records</h2>
      {(order.payments || []).length === 0
        ? <p className="text-sm text-zinc-500">No gateway transactions for this order.</p>
        : (
          <ul className="space-y-2 text-sm">
            {order.payments!.map(p => (
              <li key={p.id} className="flex justify-between gap-2 border-b border-zinc-50 pb-2">
                <span>{new Date(p.created_at).toLocaleString('en-IN')} · <span className="font-mono text-xs">{p.provider_payment_id || p.provider_order_id}</span> · {p.method || '—'} · <b>{p.mode.toUpperCase()}</b>
                  {p.error && <span className="block text-xs text-red-500">{p.error}</span>}</span>
                <span className="font-semibold">{p.status} · {CURRENCY}{p.amount}</span>
              </li>
            ))}
          </ul>
        )}
      {order.payment_status !== 'paid' && order.status !== 'cancelled' && (
        <div className="mt-4 pt-4 border-t border-zinc-100">
          <p className="text-xs text-zinc-500 mb-2">Collected payment outside the gateway (UPI to shop, bank transfer)? Record it with the transaction reference.</p>
          <div className="flex gap-2">
            <input value={reference} onChange={e => setReference(e.target.value)} placeholder="UTR / transaction reference" aria-label="Transaction reference"
              className="flex-1 px-3 py-2 border border-zinc-200 rounded-xl text-sm" />
            <button onClick={record} disabled={busy || reference.trim().length < 4} className="bg-black text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-40">Mark paid</button>
          </div>
          {error && <p className="text-sm text-red-600 mt-2" role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}

export default function OrderProduction({ order, onChange }: { order: Order; onChange: () => void }) {
  return (
    <>
      <PrintFiles order={order} />
      <DesignRequests order={order} onChange={onChange} />
      <Payments order={order as Order & { payments?: PaymentRecord[] }} onChange={onChange} />
    </>
  )
}
