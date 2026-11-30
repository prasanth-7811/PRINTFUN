import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import api from '../../services/api'
import { CURRENCY } from '../../config/brand'

interface PaymentRow {
  id: number; order_id: number; order_number: string | null; provider: string; mode: 'test' | 'live'
  provider_order_id: string | null; provider_payment_id: string | null; amount: number
  status: string; method: string | null; error: string | null; refunded_amount: number; created_at: string
}

const STATUS_STYLE: Record<string, string> = {
  paid: 'bg-green-100 text-green-700', pending: 'bg-amber-100 text-amber-700', created: 'bg-zinc-100 text-zinc-600',
  failed: 'bg-red-100 text-red-700', refunded: 'bg-blue-100 text-blue-700',
}

export default function AdminPaymentsPage() {
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-payments', status, page],
    queryFn: async () => (await api.get('/admin/payments', { params: { status: status || undefined, page } })).data as
      { items: PaymentRow[]; total: number; pages: number },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-zinc-900">Payments</h1>
          <p className="text-sm text-zinc-400 mt-1">Gateway transactions recorded after server-side verification.</p>
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value); setPage(1) }} aria-label="Filter by status"
          className="px-3 py-2 border border-zinc-200 rounded-xl text-sm bg-white">
          <option value="">All statuses</option>
          {['paid', 'pending', 'created', 'failed', 'refunded'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <div className="bg-white rounded-2xl border border-zinc-100 overflow-x-auto">
        {isLoading ? <div className="h-32 animate-pulse bg-zinc-50" /> : isError ? (
          <p className="p-5 text-sm text-red-600">Could not load payments.</p>
        ) : !data?.items.length ? (
          <p className="p-5 text-sm text-zinc-500">No payment transactions yet. Online payments appear here once Razorpay is configured.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-zinc-50 text-xs text-zinc-500 uppercase"><tr>
              {['Date', 'Order', 'Amount', 'Status', 'Method', 'Gateway ID', 'Mode'].map(h => <th key={h} className="text-left px-4 py-3 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody>
              {data.items.map(p => (
                <tr key={p.id} className="border-t border-zinc-50 align-top">
                  <td className="px-4 py-3 whitespace-nowrap">{new Date(p.created_at).toLocaleString('en-IN')}</td>
                  <td className="px-4 py-3"><Link to={`/admin/orders/${p.order_id}`} className="font-semibold underline">#{p.order_number}</Link></td>
                  <td className="px-4 py-3">{CURRENCY}{p.amount}{p.refunded_amount > 0 && <span className="block text-xs text-blue-600">refunded {CURRENCY}{p.refunded_amount}</span>}</td>
                  <td className="px-4 py-3"><span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_STYLE[p.status] || 'bg-zinc-100'}`}>{p.status}</span>
                    {p.error && <span className="block text-xs text-red-500 mt-1 max-w-[16rem]">{p.error}</span>}</td>
                  <td className="px-4 py-3 capitalize">{p.method || '—'}</td>
                  <td className="px-4 py-3 font-mono text-xs">{p.provider_payment_id || p.provider_order_id}</td>
                  <td className="px-4 py-3"><span className={`text-xs font-bold ${p.mode === 'live' ? 'text-green-700' : 'text-amber-600'}`}>{p.mode.toUpperCase()}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.pages > 1 && (
        <div className="flex gap-2">
          <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-3 py-1.5 border rounded-lg text-sm disabled:opacity-40">Previous</button>
          <span className="text-sm py-1.5">Page {page} of {data.pages}</span>
          <button disabled={page >= data.pages} onClick={() => setPage(p => p + 1)} className="px-3 py-1.5 border rounded-lg text-sm disabled:opacity-40">Next</button>
        </div>
      )}
    </div>
  )
}
