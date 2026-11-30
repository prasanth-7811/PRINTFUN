import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useCart } from '../contexts/CartContext'
import { useAuth } from '../contexts/AuthContext'
import { orderService } from '../services/orders'
import { paymentService, getSavedCoupon, saveCoupon } from '../services/payments'
import { useCartQuote } from '../hooks/useCartQuote'
import PriceSummary from '../components/checkout/PriceSummary'
import { CURRENCY, PLACEHOLDER_IMAGE } from '../config/brand'
import type { Address } from '../types'
import SmartImg from '../components/ui/SmartImg'

const STATES = ['Andaman and Nicobar Islands','Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chandigarh','Chhattisgarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Goa','Gujarat','Haryana','Himachal Pradesh','Jammu and Kashmir','Jharkhand','Karnataka','Kerala','Ladakh','Lakshadweep','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Puducherry','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal']

export default function CheckoutPage() {
  const { items, refresh } = useCart()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [step, setStep] = useState<'address' | 'payment'>('address')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const couponCode = getSavedCoupon()
  const { data: quote, isFetching, error: quoteError } = useCartQuote(couponCode)
  const { data: payConfig, isLoading: configLoading } = useQuery({
    queryKey: ['payment-config'], queryFn: paymentService.getConfig, staleTime: 60_000,
  })
  const [address, setAddress] = useState<Address>({
    full_name: user?.name || '', phone: user?.phone || '', email: user?.email || '',
    line1: '', line2: '', area: '', city: '', state: 'Tamil Nadu', pincode: '', gst: '', company: '', instructions: ''
  })

  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setAddress(a => ({ ...a, [k]: e.target.value }))

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!/^\d{6}$/.test(address.pincode.trim())) { setError('Enter a valid 6-digit pincode.'); return }
    if (address.phone.replace(/\D/g, '').length < 10) { setError('Enter a valid 10-digit mobile number.'); return }
    setStep('payment')
  }

  const online = !!payConfig?.enabled

  const handlePlaceOrder = async () => {
    if (loading) return
    setLoading(true)
    setError('')
    let orderId: number | null = null
    try {
      const order = await orderService.createOrder({
        address, coupon_code: quote?.coupon_code || undefined,
        special_instructions: address.instructions || undefined,
      })
      orderId = order.id
      saveCoupon('')
      await refresh()               // the server emptied the cart
      if (!order.payment_required) {
        navigate(`/order-success/${order.id}`)
        return
      }
      const outcome = await paymentService.payForOrder(order.id)
      navigate(`/order-success/${order.id}`, { state: { payment: outcome } })
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Something went wrong. Please try again.'
      if (orderId) {
        // The order exists; payment can be retried from the order page.
        navigate(`/order-success/${orderId}`, { state: { payment: { status: 'failed', message: msg } } })
      } else {
        setError(msg)
      }
    } finally {
      setLoading(false)
    }
  }

  if (items.length === 0 && !loading) {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center px-4">
        <div className="text-center">
          <h1 className="text-2xl font-black text-zinc-900 mb-3">Your cart is empty</h1>
          <button onClick={() => navigate('/shop')} className="bg-black text-white px-6 py-3 rounded-xl font-semibold text-sm">Shop now</button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
        <h1 className="text-3xl font-black text-zinc-900 mb-2">Checkout</h1>

        {/* Steps */}
        <div className="flex items-center gap-3 mb-8">
          {['address', 'payment'].map((s, i) => (
            <div key={s} className="flex items-center gap-2">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${step === s || (s === 'address' && step === 'payment') ? 'bg-black text-white' : 'bg-zinc-200 text-zinc-500'}`}>{i + 1}</div>
              <span className={`text-sm font-medium capitalize ${step === s ? 'text-zinc-900' : 'text-zinc-400'}`}>{s}</span>
              {i === 0 && <span className="text-zinc-300 mx-1">→</span>}
            </div>
          ))}
        </div>

        <div className="grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2">
            {step === 'address' && (
              <form onSubmit={handleAddressSubmit} className="bg-white rounded-2xl border border-zinc-100 p-6 space-y-4">
                <h2 className="font-bold text-lg text-zinc-900">Delivery Address</h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  {[
                    { label: 'Full Name *', key: 'full_name', type: 'text', placeholder: 'Rahul Sharma', required: true },
                    { label: 'Mobile *', key: 'phone', type: 'tel', placeholder: '+91 98765 43210', required: true },
                    { label: 'Email *', key: 'email', type: 'email', placeholder: 'you@example.com', required: true },
                    { label: 'Company Name', key: 'company', type: 'text', placeholder: 'Optional', required: false },
                  ].map(f => (
                    <div key={f.key}>
                      <label className="text-sm font-medium text-zinc-700 mb-1.5 block">{f.label}</label>
                      <input type={f.type} required={f.required} value={address[f.key as keyof Address] as string}
                        onChange={set(f.key as keyof Address)} placeholder={f.placeholder}
                        className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                    </div>
                  ))}
                  <div className="sm:col-span-2">
                    <label className="text-sm font-medium text-zinc-700 mb-1.5 block">Address Line 1 *</label>
                    <input required value={address.line1} onChange={set('line1')} placeholder="House/Flat No., Street"
                      className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-sm font-medium text-zinc-700 mb-1.5 block">Address Line 2</label>
                    <input value={address.line2 || ''} onChange={set('line2')} placeholder="Landmark, Area (optional)"
                      className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                  </div>
                  {[
                    { label: 'Area *', key: 'area', placeholder: 'Locality / Area', required: true },
                    { label: 'City *', key: 'city', placeholder: 'Chennai', required: true },
                    { label: 'Pincode *', key: 'pincode', placeholder: '600001', required: true },
                    { label: 'GST Number', key: 'gst', placeholder: 'Optional', required: false },
                  ].map(f => (
                    <div key={f.key}>
                      <label className="text-sm font-medium text-zinc-700 mb-1.5 block">{f.label}</label>
                      <input required={f.required} value={address[f.key as keyof Address] as string}
                        onChange={set(f.key as keyof Address)} placeholder={f.placeholder}
                        className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                    </div>
                  ))}
                  <div>
                    <label className="text-sm font-medium text-zinc-700 mb-1.5 block">State *</label>
                    <select required value={address.state} onChange={set('state')}
                      className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black bg-white">
                      {STATES.map(s => <option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-sm font-medium text-zinc-700 mb-1.5 block">Special Delivery Instructions</label>
                    <textarea value={address.instructions || ''} onChange={set('instructions')} rows={2} placeholder="Any special instructions for delivery..."
                      className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black resize-none" />
                  </div>
                </div>
                {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
                <button type="submit" className="w-full bg-black text-white py-3.5 rounded-xl font-semibold text-sm hover:bg-zinc-800 transition-colors">
                  Continue to Payment →
                </button>
              </form>
            )}

            {step === 'payment' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6 space-y-5">
                <div className="flex items-center gap-3">
                  <button onClick={() => setStep('address')} className="text-sm text-zinc-500 hover:text-black">← Back</button>
                  <h2 className="font-bold text-lg text-zinc-900">Payment Method</h2>
                </div>

                {configLoading ? (
                  <div className="h-16 bg-zinc-100 rounded-xl animate-pulse" />
                ) : online ? (
                  <div className="p-4 rounded-xl border-2 border-black bg-zinc-50">
                    <p className="font-semibold text-sm text-zinc-900">Pay online with Razorpay</p>
                    <p className="text-xs text-zinc-500">UPI, credit/debit cards, net banking and wallets. Your payment is confirmed by our server before the order is marked paid.</p>
                    {payConfig?.mode === 'test' && (
                      <p className="mt-2 text-xs font-semibold text-amber-700">TEST MODE: use Razorpay test cards; no real money is charged.</p>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-800">
                    <p className="font-semibold">Online payment isn&apos;t available yet</p>
                    <p className="text-xs mt-1">You can still place your order. It will be saved with payment <b>pending</b>, and our team will contact you to collect payment before production starts.</p>
                  </div>
                )}

                {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

                <button onClick={handlePlaceOrder} disabled={loading || configLoading || !quote || isFetching || !!quote?.errors.length}
                  className="w-full bg-black text-white py-4 rounded-xl font-bold text-sm hover:bg-zinc-800 transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
                  {loading
                    ? <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Processing...</>
                    : quote
                      ? (online ? `Pay ${CURRENCY}${quote.total}` : `Place order (${CURRENCY}${quote.total}, payment pending)`)
                      : 'Calculating total...'}
                </button>
              </div>
            )}
          </div>

          {/* Order Summary */}
          <div className="bg-white rounded-2xl border border-zinc-100 p-5 h-fit">
            <h3 className="font-semibold text-sm text-zinc-900 mb-4">Order Summary</h3>
            <div className="space-y-3 mb-4">
              {items.map(item => (
                <div key={item.id} className="flex gap-3">
                  <div className="w-12 h-12 rounded-lg bg-zinc-100 overflow-hidden shrink-0">
                    <SmartImg src={item.product?.images?.[0] || PLACEHOLDER_IMAGE} alt="" className="w-full h-full object-cover" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-zinc-900 truncate">{item.product?.name || 'Custom T-Shirt'}</p>
                    <p className="text-xs text-zinc-400">{item.colour}</p>
                    <p className="text-xs text-zinc-400">{Object.entries(item.sizes || {}).filter(([, q]) => q > 0).map(([sz, q]) => `${sz}×${q}`).join(', ')}</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-zinc-100 pt-3">
              <PriceSummary quote={quote ?? null} loading={isFetching}
                error={quoteError ? 'Could not calculate the price. Please refresh the page.' : null} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
