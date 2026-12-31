import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Trash2, Edit2, ShoppingBag, Tag, ArrowRight } from 'lucide-react'
import { useCart } from '../contexts/CartContext'
import { useAuth } from '../contexts/AuthContext'
import { CURRENCY, PLACEHOLDER_IMAGE, PRINT_OPTIONS, type PrintOptionId } from '../config/brand'
import api from '../services/api'
import { getSavedCoupon, saveCoupon } from '../services/payments'
import { useCartQuote } from '../hooks/useCartQuote'
import PriceSummary from '../components/checkout/PriceSummary'
import SmartImg from '../components/ui/SmartImg'
import { saveLocal } from '../utils/localStore'
import { DRAFT_KEY, parseLayers, type StudioDraft } from '../utils/studioDraft'
import type { CartItem } from '../types'

/** True when a saved design JSON actually contains artwork (not just "[]"). */
function hasLayers(json?: string | null) {
  if (!json) return false
  try { const v = JSON.parse(json); return Array.isArray(v) && v.length > 0 } catch { return false }
}

export default function CartPage() {
  const { items, removeItem, count, syncing } = useCart()
  const { isAuthenticated } = useAuth()
  const navigate = useNavigate()

  // Edit: reopen the line's design in the studio; adding it again replaces this line.
  const editItem = async (item: CartItem) => {
    const front = parseLayers(item.front_design)
    const back = parseLayers(item.back_design)
    if (!front.length && !back.length) { navigate(`/product/${item.product?.id}`); return }
    const draft: StudioDraft = {
      product: String(item.product?.id), variant: item.variant_id ? String(item.variant_id) : null,
      colour: item.colour, sizes: item.sizes, printOption: (item.print_option_id || 'none') as PrintOptionId,
      front, back, savedAt: Date.now(), replacesCartItem: { id: item.id, guestKey: item.guest_key },
    }
    await saveLocal(DRAFT_KEY, draft)
    navigate(`/design-studio?product=${item.product?.id}${item.variant_id ? `&variant=${item.variant_id}` : ''}`)
  }
  const [coupon, setCoupon] = useState(getSavedCoupon())
  const [appliedCoupon, setAppliedCoupon] = useState(getSavedCoupon())
  const [couponError, setCouponError] = useState('')
  const [applying, setApplying] = useState(false)
  const { data: quote, isFetching, error: quoteError } = useCartQuote(appliedCoupon)

  const applyCoupon = async () => {
    const code = coupon.trim().toUpperCase()
    if (!code) return
    setApplying(true)
    setCouponError('')
    try {
      // Signed-in customers get an instant check; for visitors the price quote reports any problem.
      if (isAuthenticated) await api.post('/coupons/validate', { code })
      setAppliedCoupon(code)
      saveCoupon(code)
    } catch (err: any) {
      setCouponError(err?.response?.data?.message || 'Invalid or expired coupon code.')
    } finally {
      setApplying(false)
    }
  }

  const removeCoupon = () => {
    setAppliedCoupon(''); setCoupon(''); setCouponError(''); saveCoupon('')
  }

  if (count === 0 && syncing) {
    return <div className="min-h-screen bg-zinc-50 flex items-center justify-center text-sm text-zinc-500">Loading your cart...</div>
  }

  if (count === 0) {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center px-4">
        <div className="text-center">
          <ShoppingBag size={64} className="text-zinc-200 mx-auto mb-6" />
          <h2 className="text-2xl font-black text-zinc-900 mb-3">Your cart is empty</h2>
          <p className="text-zinc-500 text-sm mb-8">Add some custom T-shirts to get started.</p>
          <Link to="/shop" className="inline-flex items-center gap-2 bg-black text-white px-6 py-3 rounded-xl font-semibold text-sm hover:bg-zinc-800 transition-colors">
            Shop Now <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
        <h1 className="text-3xl font-black text-zinc-900 mb-8">Your Cart ({count})</h1>
        <div className="grid lg:grid-cols-3 gap-8">
          {/* Items */}
          <div className="lg:col-span-2 space-y-4">
            {items.map(item => (
              <div key={item.id} className="bg-white rounded-2xl border border-zinc-100 p-5">
                <div className="flex gap-4">
                  <div className="w-20 h-20 rounded-xl bg-zinc-100 overflow-hidden shrink-0">
                    <SmartImg src={item.front_preview || item.back_preview || item.product?.images?.[0] || PLACEHOLDER_IMAGE} alt={`${item.product?.name || 'Custom garment'} design preview`} className="w-full h-full object-cover" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-semibold text-zinc-900 text-sm">{item.product?.name || 'Custom T-Shirt'}</h3>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="w-4 h-4 rounded-full border border-zinc-200 inline-block" style={{ background: item.colour_hex }} />
                          <span className="text-xs text-zinc-500">{item.colour}</span>
                        </div>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <button onClick={() => editItem(item)} aria-label={`Edit ${item.product?.name || 'item'}`} title="Edit"
                          className="p-1.5 rounded-lg hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700">
                          <Edit2 size={14} />
                        </button>
                        <button onClick={() => removeItem(item.id)} aria-label={`Remove ${item.product?.name || 'item'}`} title="Remove" className="p-1.5 rounded-lg hover:bg-red-50 text-zinc-400 hover:text-red-500">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Sizes */}
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {Object.entries(item.sizes || {}).filter(([, q]) => q > 0).map(([size, qty]) => (
                        <span key={size} className="text-xs bg-zinc-100 text-zinc-700 px-2 py-0.5 rounded-full font-medium">
                          {size} × {qty}
                        </span>
                      ))}
                    </div>

                    {/* Design badges */}
                    <div className="flex gap-1.5 mt-2">
                      {hasLayers(item.front_design) && <span className="text-xs bg-indigo-50 text-indigo-600 px-2 py-0.5 rounded-full">Front Print</span>}
                      {hasLayers(item.back_design) && <span className="text-xs bg-purple-50 text-purple-600 px-2 py-0.5 rounded-full">Back Print</span>}
                      {item.print_option_id && item.print_option_id !== 'none' && (
                        <span className="text-xs bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded-full">
                          {PRINT_OPTIONS.find(o => o.id === item.print_option_id)?.label || 'Custom Print'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Price breakdown (per garment; totals come from the server quote) */}
                <div className="mt-4 pt-4 border-t border-zinc-50 grid grid-cols-3 gap-2 text-xs text-zinc-500">
                  <div><span className="block text-zinc-400">Garment</span><span className="font-semibold text-zinc-700">{CURRENCY}{item.base_price}</span></div>
                  <div><span className="block text-zinc-400">Printing</span><span className="font-semibold text-zinc-700">{CURRENCY}{item.front_print_cost + item.back_print_cost}</span></div>
                  <div><span className="block text-zinc-400">Courier</span><span className="font-semibold text-zinc-700">{CURRENCY}{item.delivery_cost || 0}</span></div>
                </div>
              </div>
            ))}
          </div>

          {/* Summary */}
          <div className="space-y-4">
            {/* Coupon */}
            <div className="bg-white rounded-2xl border border-zinc-100 p-5">
              <h3 className="font-semibold text-sm text-zinc-900 mb-3 flex items-center gap-2"><Tag size={14} /> Coupon Code</h3>
              <div className="flex gap-2">
                <input value={coupon} onChange={e => { setCoupon(e.target.value); setCouponError('') }}
                  placeholder="Enter code"
                  className="flex-1 px-3 py-2 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                <button onClick={applyCoupon} disabled={applying}
                  className="px-4 py-2 bg-black text-white rounded-xl text-sm font-medium hover:bg-zinc-800 disabled:opacity-50">
                  {applying ? '...' : 'Apply'}
                </button>
              </div>
              {appliedCoupon && !quote?.coupon_error && (
                <p className="text-xs text-green-600 mt-2 font-medium flex items-center justify-between">
                  <span>✓ {appliedCoupon} applied{quote ? ` — you save ${CURRENCY}${quote.discount}` : ''}</span>
                  <button onClick={removeCoupon} className="text-zinc-400 hover:text-zinc-700 underline">Remove</button>
                </p>
              )}
              {(couponError || quote?.coupon_error) && (
                <p className="text-xs text-red-500 mt-2" role="alert">{couponError || quote?.coupon_error}</p>
              )}
            </div>

            {/* Order Summary */}
            <div className="bg-white rounded-2xl border border-zinc-100 p-5">
              <h3 className="font-semibold text-sm text-zinc-900 mb-4">Order Summary</h3>
              <PriceSummary quote={quote ?? null} loading={isFetching}
                error={quoteError ? 'Could not calculate the price. Please refresh the page.' : null} />
              <button
                onClick={() => isAuthenticated ? navigate('/checkout') : navigate('/login?redirect=/checkout')}
                disabled={!!quote?.errors.length}
                className="w-full mt-5 bg-black text-white py-3.5 rounded-xl font-semibold text-sm hover:bg-zinc-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-50">
                Proceed to Checkout <ArrowRight size={14} />
              </button>
              {!isAuthenticated && (
                <p className="text-xs text-zinc-500 mt-3 text-center" data-testid="guest-cart-note">
                  Your cart is saved on this device. You'll sign in or create an account at checkout, and nothing in your cart is lost.
                </p>
              )}
              <Link to="/shop" className="block text-center text-xs text-zinc-400 hover:text-zinc-700 mt-3">Continue Shopping</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
