import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle, Clock, AlertCircle } from 'lucide-react'
import { paymentService } from '../../services/payments'
import { CURRENCY } from '../../config/brand'
import type { Order } from '../../types'
import UpiPayPanel from './UpiPayPanel'

/** Shows an order's real payment status and lets the customer (re)try paying. */
export default function PaymentStatusPanel({ order, initialMessage }: { order: Order; initialMessage?: string }) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(initialMessage || '')
  const { data: config } = useQuery({ queryKey: ['payment-config'], queryFn: paymentService.getConfig, staleTime: 60_000 })

  const pay = async () => {
    setBusy(true)
    setMessage('')
    try {
      const outcome = await paymentService.payForOrder(order.id)
      if (outcome.status === 'failed' || outcome.status === 'pending') setMessage(outcome.message)
    } catch (err: any) {
      setMessage(err?.response?.data?.message || err?.message || 'Could not start the payment.')
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['order', String(order.id)] })
      setBusy(false)
    }
  }

  if (order.payment_status === 'paid') {
    return (
      <div className="flex items-start gap-3 bg-green-50 border border-green-200 rounded-xl p-4 text-sm text-green-800">
        <CheckCircle size={18} className="shrink-0 mt-0.5" />
        <div><p className="font-semibold">Payment received</p><p className="text-xs">{CURRENCY}{order.total} confirmed{order.payment_id ? ` · Ref ${order.payment_id}` : ''}</p></div>
      </div>
    )
  }
  if (order.payment_status === 'refunded') {
    return <div className="bg-zinc-100 rounded-xl p-4 text-sm text-zinc-700">Payment refunded.</div>
  }
  if (order.status === 'cancelled') return null
  if (order.payment_method === 'upi') return <UpiPayPanel order={order} />

  const canPayOnline = config?.enabled && order.payment_method === 'razorpay'
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800 space-y-3">
      <div className="flex items-start gap-3">
        {message ? <AlertCircle size={18} className="shrink-0 mt-0.5" /> : <Clock size={18} className="shrink-0 mt-0.5" />}
        <div>
          <p className="font-semibold">Payment pending · {CURRENCY}{order.total}</p>
          <p className="text-xs">
            {message || (canPayOnline
              ? 'Your order is saved. Complete the payment to confirm it.'
              : 'Our team will contact you to collect payment before production starts.')}
          </p>
        </div>
      </div>
      {canPayOnline && (
        <button onClick={pay} disabled={busy}
          className="w-full bg-black text-white py-3 rounded-xl font-semibold text-sm hover:bg-zinc-800 disabled:opacity-50">
          {busy ? 'Opening payment…' : `Pay ${CURRENCY}${order.total} now`}
        </button>
      )}
    </div>
  )
}
