import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { orderService } from '../services/orders'
import OrderTracker from '../components/orders/OrderTracker'
import { useAuth } from '../contexts/AuthContext'

/** Public order tracking: order number + checkout email, refreshes live. */
export default function TrackOrderPage() {
  const [params] = useSearchParams()
  const { isAuthenticated } = useAuth()
  const [number, setNumber] = useState(params.get('order') || '')
  const [email, setEmail] = useState('')
  const [query, setQuery] = useState<{ number: string; email: string } | null>(null)

  const { data, error, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ['public-track', query?.number, query?.email],
    queryFn: () => orderService.trackPublic(query!.number, query!.email),
    enabled: !!query,
    retry: false,
    refetchInterval: (q) => (q.state.data && !q.state.data.is_final ? 30_000 : false),
    refetchIntervalInBackground: false,
  })
  const message = (error as any)?.response?.data?.message || (error ? 'Could not look up that order. Please try again.' : '')

  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
        <h1 className="text-3xl font-black text-zinc-900 mb-2">Track your order</h1>
        <p className="text-sm text-zinc-500 mb-6">
          Enter the order number from your confirmation and the email you used at checkout.
          {isAuthenticated && <> Or see all your orders on <Link to="/orders" className="underline font-medium">My Orders</Link>.</>}
        </p>
        <form onSubmit={e => { e.preventDefault(); setQuery({ number: number.trim(), email: email.trim() }) }}
          className="bg-white rounded-2xl border border-zinc-100 p-5 grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end mb-6">
          <div>
            <label htmlFor="t-num" className="text-xs font-medium text-zinc-600 block mb-1">Order number</label>
            <input id="t-num" required value={number} onChange={e => setNumber(e.target.value)} placeholder="Order number from your confirmation"
              className="w-full px-3 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
          </div>
          <div>
            <label htmlFor="t-email" className="text-xs font-medium text-zinc-600 block mb-1">Email</label>
            <input id="t-email" required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email used at checkout" autoComplete="email"
              className="w-full px-3 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
          </div>
          <button type="submit" disabled={isFetching && !data}
            className="bg-black text-white px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50">
            <Search size={14} /> {isFetching && !data ? 'Looking up…' : 'Track'}
          </button>
        </form>
        {message && <p className="text-sm text-red-600 mb-4" role="alert">{message}</p>}
        {data && (
          <>
            <p className="text-sm text-zinc-600 mb-3">Order <b>#{data.order_number}</b> · placed {new Date(data.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
            <OrderTracker tracking={data} live lastChecked={dataUpdatedAt} />
          </>
        )}
      </div>
    </div>
  )
}
