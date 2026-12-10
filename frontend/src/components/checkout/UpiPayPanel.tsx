import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
import { Copy, Check, Smartphone, Clock } from 'lucide-react'
import { orderService } from '../../services/orders'
import { CURRENCY } from '../../config/brand'
import type { Order } from '../../types'

/**
 * Direct UPI payment (no gateway, no fees): QR code + "open UPI app" link with the exact
 * amount and order number, then the customer enters the 12-digit UTR for us to verify.
 */
export default function UpiPayPanel({ order }: { order: Order }) {
  const queryClient = useQueryClient()
  const { data: upi, isLoading, error: loadError } = useQuery({
    queryKey: ['order-upi', order.id, order.payment_status],
    queryFn: () => orderService.getUpi(order.id),
  })
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [utr, setUtr] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isPhone = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)

  useEffect(() => {
    if (!upi?.link) return
    QRCode.toDataURL(upi.link, { width: 480, margin: 1, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''))
  }, [upi?.link])

  const copy = async () => {
    try { await navigator.clipboard.writeText(upi?.upi_id || ''); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* ignore */ }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = utr.replace(/[\s-]/g, '')
    if (!/^\d{12}$/.test(clean)) { setError('The UPI reference number (UTR) has 12 digits.'); return }
    setBusy(true); setError('')
    try {
      await orderService.submitUpi(order.id, clean)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['order', String(order.id)] }),
        queryClient.invalidateQueries({ queryKey: ['order-upi', order.id] }),
      ])
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not submit the reference. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (order.payment_status === 'verifying') {
    return (
      <div className="flex items-start gap-3 bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-900">
        <Clock size={18} className="shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">Payment submitted · verifying</p>
          <p className="text-xs mt-0.5">We are checking your UPI payment of {CURRENCY}{order.total} (reference {order.payment_id}). You will get an email as soon as it is confirmed.</p>
        </div>
      </div>
    )
  }

  if (isLoading) return <div className="h-48 bg-zinc-100 rounded-xl animate-pulse" />
  if (loadError || !upi?.enabled || !upi.link) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
        <p className="font-semibold">Payment pending · {CURRENCY}{order.total}</p>
        <p className="text-xs">UPI payment details are not available right now. Our team will contact you to collect payment.</p>
      </div>
    )
  }

  return (
    <div className="bg-white border-2 border-black rounded-2xl p-4 sm:p-5 space-y-4 text-sm">
      <div>
        <p className="font-bold text-zinc-900 text-base">Pay {CURRENCY}{upi.amount} by UPI</p>
        <p className="text-xs text-zinc-500">GPay, PhonePe, Paytm, BHIM or any UPI app. No extra charges.</p>
      </div>

      {isPhone && (
        <a href={upi.link}
          className="flex items-center justify-center gap-2 w-full bg-black text-white py-3.5 rounded-xl font-bold hover:bg-zinc-800">
          <Smartphone size={18} /> Pay {CURRENCY}{upi.amount} with UPI app
        </a>
      )}

      <div className={`flex ${isPhone ? 'flex-col items-center' : 'flex-col sm:flex-row'} gap-4 items-center`}>
        {qr && (
          <div className="text-center shrink-0">
            <img src={qr} alt={`UPI QR code to pay ${CURRENCY}${upi.amount} to ${upi.payee_name}`} className="w-44 h-44 rounded-lg border border-zinc-200" />
            <p className="text-[11px] text-zinc-500 mt-1">{isPhone ? 'Or scan from another phone' : 'Scan with any UPI app'}</p>
          </div>
        )}
        <dl className="w-full space-y-2 text-xs">
          <div className="flex justify-between gap-2"><dt className="text-zinc-500">Pay to</dt><dd className="font-semibold text-right">{upi.payee_name}</dd></div>
          <div className="flex justify-between gap-2 items-center">
            <dt className="text-zinc-500">UPI ID</dt>
            <dd className="flex items-center gap-1.5 font-mono font-semibold break-all text-right">
              {upi.upi_id}
              <button type="button" onClick={copy} aria-label="Copy UPI ID" className="p-1 rounded hover:bg-zinc-100">
                {copied ? <Check size={14} className="text-green-600" /> : <Copy size={14} />}
              </button>
            </dd>
          </div>
          <div className="flex justify-between gap-2"><dt className="text-zinc-500">Amount</dt><dd className="font-bold text-right">{CURRENCY}{upi.amount}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-zinc-500">Note</dt><dd className="font-semibold text-right">Order {upi.order_number}</dd></div>
        </dl>
      </div>

      <form onSubmit={submit} className="pt-3 border-t border-zinc-100 space-y-2">
        <label htmlFor="upi-utr" className="block font-semibold text-zinc-900">After paying, enter the UPI reference number</label>
        <p className="text-xs text-zinc-500">In your UPI app open the payment, then copy the 12-digit <b>UPI Ref No.</b> / <b>UTR</b>.</p>
        <div className="flex gap-2">
          <input id="upi-utr" inputMode="numeric" autoComplete="off" value={utr} maxLength={16}
            onChange={e => setUtr(e.target.value.replace(/[^\d\s-]/g, ''))} placeholder="12-digit UTR"
            className="flex-1 min-w-0 px-4 py-3 border border-zinc-200 rounded-xl text-base sm:text-sm font-mono focus:outline-none focus:ring-2 focus:ring-black" />
          <button type="submit" disabled={busy || utr.replace(/\D/g, '').length < 12}
            className="bg-black text-white px-4 sm:px-5 rounded-xl font-semibold text-sm hover:bg-zinc-800 disabled:opacity-40">
            {busy ? 'Sending…' : 'I have paid'}
          </button>
        </div>
        {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
        <p className="text-[11px] text-zinc-400">We confirm every payment against our bank account before starting production.</p>
      </form>
    </div>
  )
}
