import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import api from '../../services/api'
import { persistImage } from '../../utils/persistImage'
import type { Order } from '../../types'

const EDITABLE = ['placed', 'confirmed', 'design_review', 'design_rejected']
const MAX_BYTES = 3 * 1024 * 1024

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(new Error('Could not read the file.'))
    r.readAsDataURL(file)
  })
}

/** Lets the customer ask for an artwork change before production starts. */
export default function DesignChangeRequest({ order }: { order: Order }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [itemId, setItemId] = useState<number | ''>(order.items.length === 1 ? order.items[0].id : '')
  const [side, setSide] = useState<'front' | 'back'>('front')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const requests = order.design_requests || []
  const editable = EDITABLE.includes(order.status)

  if (!editable && requests.length === 0) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (file) {
      if (!['image/png', 'image/jpeg'].includes(file.type)) { setError('Please upload a PNG or JPG file.'); return }
      if (file.size > MAX_BYTES) { setError('File is too large (max 3 MB).'); return }
      if (itemId === '') { setError('Choose which item the new artwork is for.'); return }
    }
    setBusy(true)
    try {
      const artwork = file ? await persistImage(await readAsDataUrl(file), 'replacement') : undefined
      await api.post(`/orders/${order.id}/design-requests`, {
        message, order_item_id: itemId === '' ? undefined : itemId,
        side: file ? side : undefined, new_artwork: artwork,
      })
      setMessage(''); setFile(null); setOpen(false); setDone(true)
      await qc.invalidateQueries({ queryKey: ['order', String(order.id)] })
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Could not send your request.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-zinc-100 p-5">
      <h3 className="font-semibold text-sm text-zinc-900 mb-3">Design changes</h3>
      {requests.length > 0 && (
        <ul className="space-y-2 mb-3">
          {requests.map(r => (
            <li key={r.id} className="text-xs bg-zinc-50 rounded-xl p-3">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-700">&ldquo;{r.message}&rdquo;</span>
                <span className={`font-semibold ${r.status === 'open' ? 'text-amber-600' : r.status === 'applied' ? 'text-green-600' : 'text-zinc-500'}`}>
                  {r.status === 'open' ? 'Under review' : r.status === 'applied' ? 'Done' : 'Declined'}
                </span>
              </div>
              {r.admin_response && <p className="text-zinc-500 mt-1">PRINTHEAVEN: {r.admin_response}</p>}
            </li>
          ))}
        </ul>
      )}
      {done && <p className="text-xs text-green-600 mb-2" role="status">Request sent. We&apos;ll review it before printing.</p>}
      {editable && !open && (
        <button onClick={() => { setOpen(true); setDone(false) }} className="text-sm font-semibold underline">Request a design change</button>
      )}
      {editable && open && (
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label htmlFor="dc-msg" className="text-xs font-medium text-zinc-700 block mb-1">What should we change?</label>
            <textarea id="dc-msg" required minLength={5} maxLength={2000} rows={3} value={message} onChange={e => setMessage(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-200 rounded-xl text-sm resize-none focus:outline-none focus:ring-2 focus:ring-black" />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="dc-item" className="text-xs font-medium text-zinc-700 block mb-1">Item</label>
              <select id="dc-item" value={itemId} onChange={e => setItemId(e.target.value ? Number(e.target.value) : '')}
                className="w-full px-3 py-2 border border-zinc-200 rounded-xl text-sm bg-white">
                <option value="">Whole order</option>
                {order.items.map(i => <option key={i.id} value={i.id}>{(i.product as any)?.name || 'Item'} · {i.colour}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="dc-side" className="text-xs font-medium text-zinc-700 block mb-1">Side (for new artwork)</label>
              <select id="dc-side" value={side} onChange={e => setSide(e.target.value as 'front' | 'back')}
                className="w-full px-3 py-2 border border-zinc-200 rounded-xl text-sm bg-white">
                <option value="front">Front</option><option value="back">Back</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="dc-file" className="text-xs font-medium text-zinc-700 block mb-1">Replacement artwork (optional, PNG/JPG up to 3 MB)</label>
            <input id="dc-file" type="file" accept="image/png,image/jpeg" onChange={e => setFile(e.target.files?.[0] || null)} className="text-xs" />
          </div>
          {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="bg-black text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50">{busy ? 'Sending…' : 'Send request'}</button>
            <button type="button" onClick={() => setOpen(false)} className="border border-zinc-200 px-4 py-2 rounded-xl text-xs font-semibold">Cancel</button>
          </div>
        </form>
      )}
    </div>
  )
}
