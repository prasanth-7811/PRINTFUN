import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import api from '../../services/api'
import { CURRENCY } from '../../config/brand'

interface Coupon {
  id: number; code: string; type: 'percentage' | 'flat'; value: number; min_order: number
  max_uses: number | null; used_count: number; is_active: boolean; expiry: string | null
}

const EMPTY = { code: '', type: 'percentage' as 'percentage' | 'flat', value: '', min_order: '', max_uses: '', expiry: '' }

export default function AdminCouponsPage() {
  const qc = useQueryClient()
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState('')
  const { data: coupons = [], isLoading, isError } = useQuery({
    queryKey: ['admin-coupons'], queryFn: async () => (await api.get('/coupons')).data as Coupon[],
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-coupons'] })

  const create = useMutation({
    mutationFn: () => api.post('/coupons', {
      code: form.code, type: form.type, value: Number(form.value), min_order: Number(form.min_order || 0),
      max_uses: form.max_uses ? Number(form.max_uses) : null, expiry: form.expiry || null,
    }),
    onSuccess: () => { setForm(EMPTY); setError(''); refresh() },
    onError: (e: any) => setError(e?.response?.data?.message || 'Could not create coupon.'),
  })
  const toggle = useMutation({
    mutationFn: (c: Coupon) => api.put(`/coupons/${c.id}`, { is_active: !c.is_active }), onSuccess: refresh,
  })
  const remove = useMutation({ mutationFn: (id: number) => api.delete(`/coupons/${id}`), onSuccess: refresh })

  const input = 'w-full px-3 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black'

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-zinc-900">Coupons</h1>
        <p className="text-sm text-zinc-400 mt-1">Discounts are validated and applied on the server at checkout.</p>
      </div>

      <form onSubmit={e => { e.preventDefault(); create.mutate() }} className="bg-white rounded-2xl border border-zinc-100 p-5 grid sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
        <div><label className="text-xs font-medium text-zinc-600 block mb-1" htmlFor="c-code">Code</label>
          <input id="c-code" required value={form.code} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} className={input} placeholder="DIWALI10" /></div>
        <div><label className="text-xs font-medium text-zinc-600 block mb-1" htmlFor="c-type">Type</label>
          <select id="c-type" value={form.type} onChange={e => setForm({ ...form, type: e.target.value as 'percentage' | 'flat' })} className={`${input} bg-white`}>
            <option value="percentage">Percentage %</option><option value="flat">Flat ₹</option></select></div>
        <div><label className="text-xs font-medium text-zinc-600 block mb-1" htmlFor="c-val">Value</label>
          <input id="c-val" required type="number" min={1} max={form.type === 'percentage' ? 100 : undefined} value={form.value} onChange={e => setForm({ ...form, value: e.target.value })} className={input} /></div>
        <div><label className="text-xs font-medium text-zinc-600 block mb-1" htmlFor="c-min">Min order ₹</label>
          <input id="c-min" type="number" min={0} value={form.min_order} onChange={e => setForm({ ...form, min_order: e.target.value })} className={input} /></div>
        <div><label className="text-xs font-medium text-zinc-600 block mb-1" htmlFor="c-max">Max uses</label>
          <input id="c-max" type="number" min={1} value={form.max_uses} onChange={e => setForm({ ...form, max_uses: e.target.value })} className={input} placeholder="Unlimited" /></div>
        <div><label className="text-xs font-medium text-zinc-600 block mb-1" htmlFor="c-exp">Expires</label>
          <input id="c-exp" type="date" value={form.expiry} onChange={e => setForm({ ...form, expiry: e.target.value })} className={input} /></div>
        <div className="sm:col-span-3 lg:col-span-6 flex items-center gap-3">
          <button type="submit" disabled={create.isPending} className="bg-black text-white px-5 py-2 rounded-xl text-sm font-semibold disabled:opacity-50">
            {create.isPending ? 'Creating…' : 'Create coupon'}</button>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-zinc-100 overflow-x-auto">
        {isLoading ? <div className="h-32 animate-pulse bg-zinc-50" /> : isError ? (
          <p className="p-5 text-sm text-red-600">Could not load coupons.</p>
        ) : coupons.length === 0 ? (
          <p className="p-5 text-sm text-zinc-500">No coupons yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-zinc-50 text-xs text-zinc-500 uppercase"><tr>
              {['Code', 'Discount', 'Min order', 'Used', 'Expires', 'Status', ''].map(h => <th key={h} className="text-left px-4 py-3 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody>
              {coupons.map(c => {
                const expired = c.expiry && new Date(c.expiry) < new Date()
                return (
                  <tr key={c.id} className="border-t border-zinc-50">
                    <td className="px-4 py-3 font-bold">{c.code}</td>
                    <td className="px-4 py-3">{c.type === 'percentage' ? `${c.value}%` : `${CURRENCY}${c.value}`}</td>
                    <td className="px-4 py-3">{CURRENCY}{c.min_order}</td>
                    <td className="px-4 py-3">{c.used_count}{c.max_uses ? ` / ${c.max_uses}` : ''}</td>
                    <td className="px-4 py-3">{c.expiry ? new Date(c.expiry).toLocaleDateString('en-IN') : '—'}{expired && <span className="ml-1 text-xs text-red-500">expired</span>}</td>
                    <td className="px-4 py-3">
                      <button onClick={() => toggle.mutate(c)} className={`text-xs font-semibold px-2.5 py-1 rounded-full ${c.is_active ? 'bg-green-100 text-green-700' : 'bg-zinc-100 text-zinc-500'}`}>
                        {c.is_active ? 'Active' : 'Paused'}</button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => { if (confirm(`Delete coupon ${c.code}?`)) remove.mutate(c.id) }} aria-label={`Delete ${c.code}`} className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-50"><Trash2 size={14} /></button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
