import { useEffect, useRef, useState } from 'react'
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

const radioCard = (on: boolean) =>
  `w-full text-left p-4 rounded-xl border-2 transition-colors ${on ? 'border-black bg-zinc-50' : 'border-zinc-200 hover:border-zinc-400'}`
const radioDot = (on: boolean) => `w-4 h-4 rounded-full border-2 shrink-0 ${on ? 'border-black bg-black' : 'border-zinc-300'}`

const inputCls ='w-full px-4 py-3 border border-zinc-200 rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-black'

/** As the customer types or pastes: keep digits, drop a +91 / 0 prefix, max 10 digits. */
function cleanMobileInput(raw: string) {
  let d = raw.replace(/\D/g, '')
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2)
  if (d.length > 10 && d.startsWith('0')) d = d.slice(1)
  if (d.startsWith('0')) d = d.slice(1)
  return d.slice(0, 10)
}

/** 10-digit Indian mobile from any stored format (+91…, 0…, spaces). */
function toMobile10(phone?: string | null) {
  const d = (phone || '').replace(/\D/g, '')
  return d.length >= 10 ? d.slice(-10) : d
}

function Field({ id, label, required, hint, children }: { id: string; label: string; required?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-zinc-700 mb-1.5 block">
        {label}{required ? <span className="text-red-500"> *</span> : <span className="text-zinc-400 font-normal"> (optional)</span>}
      </label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-xs text-zinc-400 mt-1">{hint}</p>}
    </div>
  )
}

export default function CheckoutPage() {
  const { items, refresh, syncing } = useCart()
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
    full_name: user?.name || '', phone: toMobile10(user?.phone), email: user?.email || '',
    line1: '', line2: '', area: '', city: '', state: 'Tamil Nadu', pincode: '', gst: '', company: '', instructions: ''
  })

  const topRef = useRef<HTMLDivElement>(null)
  const [showBusiness, setShowBusiness] = useState(false)
  const [showSummary, setShowSummary] = useState(false)

  // Land at the top of the checkout whenever the step changes (on phones the
  // "Continue" button is far down the page, so the next step would otherwise
  // open above the screen).
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    topRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior })
  }, [step])

  // Show a field's problem right where it is.
  const fail = (message: string, fieldId?: string) => {
    setError(message)
    const el = fieldId ? document.getElementById(fieldId) : null
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); (el as HTMLInputElement).focus({ preventScroll: true }) }
  }

  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setAddress(a => ({ ...a, [k]: e.target.value }))

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!/^[6-9]\d{9}$/.test(address.phone)) return fail('Enter a valid 10-digit mobile number (starts with 6, 7, 8 or 9).', 'co-phone')
    if (!/^[1-9]\d{5}$/.test(address.pincode.trim())) return fail('Enter a valid 6-digit pincode.', 'co-pincode')
    if (address.gst && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(address.gst.trim().toUpperCase())) {
      setShowBusiness(true)
      return fail('GST number should be 15 characters, e.g. 33ABCDE1234F1Z5.', 'co-gst')
    }
    setStep('payment')
  }

  const online = !!payConfig?.enabled
  const upiOn = !!payConfig?.upi?.enabled
  const [method, setMethod] = useState<'upi' | 'razorpay' | null>(null)
  // Default: free direct UPI when the store has set it up, else the gateway.
  const chosen = method ?? (upiOn ? 'upi' : online ? 'razorpay' : null)

  const handlePlaceOrder = async () => {
    if (loading) return
    setLoading(true)
    setError('')
    let orderId: number | null = null
    try {
      const order = await orderService.createOrder({
        address, coupon_code: quote?.coupon_code || undefined,
        special_instructions: address.instructions || undefined,
        payment_method: chosen ?? undefined,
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

  if (items.length === 0 && syncing) {
    return <div className="min-h-screen bg-zinc-50 flex items-center justify-center text-sm text-zinc-500">Loading your cart...</div>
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
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
        <div ref={topRef} className="scroll-mt-20" />
        <h1 className="text-2xl sm:text-3xl font-black text-zinc-900 mb-2">Checkout</h1>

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

        {/* Phones: total visible straight away, details on tap */}
        <div className="lg:hidden mb-4 bg-white rounded-2xl border border-zinc-100">
          <button type="button" onClick={() => setShowSummary(v => !v)} aria-expanded={showSummary}
            className="w-full flex items-center justify-between px-4 py-3 text-sm">
            <span className="font-semibold text-zinc-800">{showSummary ? 'Hide' : 'Show'} order summary ({items.length} item{items.length === 1 ? '' : 's'})</span>
            <span className="font-black text-zinc-900">{quote ? `${CURRENCY}${quote.total}` : '…'}</span>
          </button>
          {showSummary && (
            <div className="px-4 pb-4 border-t border-zinc-100 pt-3">
              <PriceSummary quote={quote ?? null} loading={isFetching}
                error={quoteError ? 'Could not calculate the price. Please refresh the page.' : null} />
            </div>
          )}
        </div>

        <div className="grid lg:grid-cols-3 gap-6 lg:gap-8">
          <div className="lg:col-span-2">
            {step === 'address' && (
              <form onSubmit={handleAddressSubmit} noValidate={false} className="bg-white rounded-2xl border border-zinc-100 p-5 sm:p-6 space-y-5">
                <section className="space-y-4">
                  <h2 className="font-bold text-lg text-zinc-900">Contact</h2>
                  <Field id="co-name" label="Full name" required>
                    <input id="co-name" required value={address.full_name} onChange={set('full_name')} autoComplete="name"
                      placeholder="Full name of the person receiving the order" className={inputCls} />
                  </Field>
                  <Field id="co-phone" label="Mobile number" required hint="The courier will call this number for delivery.">
                    <div className="flex rounded-xl border border-zinc-200 focus-within:ring-2 focus-within:ring-black overflow-hidden">
                      <span className="px-3 flex items-center text-sm text-zinc-500 bg-zinc-50 border-r border-zinc-200 select-none">+91</span>
                      <input id="co-phone" required type="tel" inputMode="numeric" autoComplete="tel-national"
                        placeholder="10-digit mobile number" aria-describedby="co-phone-hint"
                        value={address.phone} onChange={e => setAddress(a => ({ ...a, phone: cleanMobileInput(e.target.value) }))}
                        className="flex-1 min-w-0 px-3 py-3 text-base sm:text-sm focus:outline-none tracking-wide" />
                    </div>
                  </Field>
                  <Field id="co-email" label="Email" required hint="Order updates are sent here.">
                    <input id="co-email" required type="email" autoComplete="email" value={address.email || ''} onChange={set('email')}
                      placeholder="Email for order updates" className={inputCls} />
                  </Field>
                </section>

                <section className="space-y-4 pt-1">
                  <h2 className="font-bold text-lg text-zinc-900">Delivery address</h2>
                  <Field id="co-line1" label="House / flat no., street" required>
                    <input id="co-line1" required value={address.line1} onChange={set('line1')} autoComplete="address-line1"
                      placeholder="House / flat number and street name" className={inputCls} />
                  </Field>
                  <Field id="co-line2" label="Landmark">
                    <input id="co-line2" value={address.line2 || ''} onChange={set('line2')} autoComplete="address-line2"
                      placeholder="A nearby landmark" className={inputCls} />
                  </Field>
                  <div className="grid grid-cols-2 gap-3 sm:gap-4">
                    <Field id="co-pincode" label="Pincode" required>
                      <input id="co-pincode" required inputMode="numeric" autoComplete="postal-code"
                        value={address.pincode} onChange={e => setAddress(a => ({ ...a, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                        placeholder="6-digit pincode" className={inputCls} />
                    </Field>
                    <Field id="co-area" label="Area" required>
                      <input id="co-area" required value={address.area} onChange={set('area')} autoComplete="address-level3"
                        placeholder="Locality or area" className={inputCls} />
                    </Field>
                    <Field id="co-city" label="City" required>
                      <input id="co-city" required value={address.city} onChange={set('city')} autoComplete="address-level2"
                        placeholder="Your city" className={inputCls} />
                    </Field>
                    <Field id="co-state" label="State" required>
                      <select id="co-state" required value={address.state} onChange={set('state')} autoComplete="address-level1"
                        className={`${inputCls} bg-white`}>
                        {STATES.map(s => <option key={s}>{s}</option>)}
                      </select>
                    </Field>
                  </div>
                  <Field id="co-notes" label="Delivery instructions">
                    <textarea id="co-notes" value={address.instructions || ''} onChange={set('instructions')} rows={2}
                      placeholder="Anything the courier should know" className={`${inputCls} resize-none`} />
                  </Field>
                </section>

                <section>
                  <button type="button" onClick={() => setShowBusiness(v => !v)} aria-expanded={showBusiness}
                    className="text-sm font-semibold text-zinc-700 underline underline-offset-2">
                    {showBusiness ? 'Hide business details' : 'Buying for a business? Add company & GST'}
                  </button>
                  {showBusiness && (
                    <div className="grid sm:grid-cols-2 gap-4 mt-4">
                      <Field id="co-company" label="Company name">
                        <input id="co-company" value={address.company || ''} onChange={set('company')} autoComplete="organization" className={inputCls} />
                      </Field>
                      <Field id="co-gst" label="GST number">
                        <input id="co-gst" value={address.gst || ''} maxLength={15} placeholder="15-character GSTIN"
                          onChange={e => setAddress(a => ({ ...a, gst: e.target.value.toUpperCase().replace(/\s/g, '') }))}
                          className={`${inputCls} uppercase`} />
                      </Field>
                    </div>
                  )}
                </section>

                {error && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2" role="alert">{error}</p>}
                <button type="submit" className="w-full bg-black text-white py-4 rounded-xl font-semibold text-base sm:text-sm hover:bg-zinc-800 transition-colors">
                  Continue to Payment{quote ? ` · ${CURRENCY}${quote.total}` : ''} →
                </button>
              </form>
            )}

            {step === 'payment' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6 space-y-5">
                <div className="flex items-center gap-3">
                  <button onClick={() => setStep('address')} className="text-sm text-zinc-500 hover:text-black">← Back</button>
                  <h2 className="font-bold text-lg text-zinc-900">Payment Method</h2>
                </div>

                <div className="rounded-xl bg-zinc-50 p-4 text-sm text-zinc-700 flex justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wide mb-1">Delivering to</p>
                    <p className="font-semibold text-zinc-900">{address.full_name} · +91 {address.phone}</p>
                    <p className="break-words">{[address.line1, address.line2, address.area, address.city, address.state, address.pincode].filter(Boolean).join(', ')}</p>
                  </div>
                  <button onClick={() => setStep('address')} className="text-sm font-semibold underline shrink-0 self-start">Edit</button>
                </div>

                {configLoading ? (
                  <div className="h-16 bg-zinc-100 rounded-xl animate-pulse" />
                ) : (upiOn || online) ? (
                  <div className="space-y-3" role="radiogroup" aria-label="Payment method">
                    {upiOn && (
                      <button type="button" role="radio" aria-checked={chosen === 'upi'} onClick={() => setMethod('upi')}
                        className={radioCard(chosen === 'upi')}>
                        <p className="font-semibold text-sm text-zinc-900 flex items-center gap-2">
                          <span className={radioDot(chosen === 'upi')} />
                          UPI (GPay, PhonePe, Paytm, BHIM)
                          <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">No extra charges</span>
                        </p>
                        <p className="text-xs text-zinc-500 mt-1 ml-6">After placing the order you get a QR code and a button that opens your UPI app with the amount filled in. Then enter the 12-digit UPI reference number.</p>
                      </button>
                    )}
                    {online && (
                      <button type="button" role="radio" aria-checked={chosen === 'razorpay'} onClick={() => setMethod('razorpay')}
                        className={radioCard(chosen === 'razorpay')}>
                        <p className="font-semibold text-sm text-zinc-900 flex items-center gap-2">
                          <span className={radioDot(chosen === 'razorpay')} />
                          Cards, net banking, wallets (Razorpay)
                        </p>
                        <p className="text-xs text-zinc-500 mt-1 ml-6">Paid and confirmed instantly. Your payment is verified by our server before the order is marked paid.</p>
                        {payConfig?.mode === 'test' && (
                          <p className="mt-2 ml-6 text-xs font-semibold text-amber-700">TEST MODE: use Razorpay test cards; no real money is charged.</p>
                        )}
                      </button>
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
                      ? (chosen === 'razorpay' ? `Pay ${CURRENCY}${quote.total}` : chosen === 'upi' ? `Place order & pay ${CURRENCY}${quote.total} by UPI` : `Place order (${CURRENCY}${quote.total}, payment pending)`)
                      : 'Calculating total...'}
                </button>
              </div>
            )}
          </div>

          {/* Order Summary (desktop sidebar; phones use the bar above) */}
          <div className="hidden lg:block bg-white rounded-2xl border border-zinc-100 p-5 h-fit lg:sticky lg:top-24">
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
