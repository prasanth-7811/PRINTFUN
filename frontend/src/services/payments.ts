import api from './api'
import type { CartQuote, PaymentConfig } from '../types'

export const COUPON_STORAGE_KEY = 'ph_coupon_code'

export function getSavedCoupon(): string {
  try { return sessionStorage.getItem(COUPON_STORAGE_KEY) || '' } catch { return '' }
}
export function saveCoupon(code: string) {
  try {
    if (code) sessionStorage.setItem(COUPON_STORAGE_KEY, code)
    else sessionStorage.removeItem(COUPON_STORAGE_KEY)
  } catch { /* storage unavailable: coupon just isn't remembered */ }
}

interface RazorpayOrder {
  key_id: string
  mode: 'test' | 'live'
  razorpay_order_id: string
  amount: number
  currency: string
  order_number: string
  prefill: { name: string; email: string; contact: string }
}

interface RazorpaySuccess {
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void; on: (e: string, cb: (r: any) => void) => void }
  }
}

let scriptPromise: Promise<void> | null = null
function loadRazorpayScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = 'https://checkout.razorpay.com/v1/checkout.js'
      s.onload = () => resolve()
      s.onerror = () => { scriptPromise = null; reject(new Error('Could not load the payment window. Check your connection and try again.')) }
      document.body.appendChild(s)
    })
  }
  return scriptPromise
}

export type PaymentOutcome =
  | { status: 'paid' }
  | { status: 'pending'; message: string }
  | { status: 'failed'; message: string }
  | { status: 'dismissed' }

export const paymentService = {
  async getConfig() {
    const res = await api.get('/payments/config')
    return res.data as PaymentConfig
  },

  async getQuote(couponCode?: string) {
    const res = await api.post('/cart/quote', { coupon_code: couponCode || undefined })
    return res.data as CartQuote
  },

  /** Open Razorpay Checkout for an order and verify the result on the server. */
  async payForOrder(orderId: number): Promise<PaymentOutcome> {
    await loadRazorpayScript()
    const { data } = await api.post('/payments/razorpay/order', { order_id: orderId })
    const rp = data as RazorpayOrder
    return new Promise<PaymentOutcome>((resolve) => {
      let settled = false
      const finish = (o: PaymentOutcome) => { if (!settled) { settled = true; resolve(o) } }
      const checkout = new window.Razorpay!({
        key: rp.key_id,
        amount: rp.amount,
        currency: rp.currency,
        order_id: rp.razorpay_order_id,
        name: 'PRINTHEAVEN',
        description: `Order #${rp.order_number}`,
        prefill: rp.prefill,
        theme: { color: '#0a0a0a' },
        handler: async (resp: RazorpaySuccess) => {
          try {
            const v = await api.post('/payments/razorpay/verify', resp)
            if (v.data.payment_status === 'paid') finish({ status: 'paid' })
            else finish({ status: 'pending', message: v.data.message })
          } catch (err: any) {
            const body = err?.response?.data
            if (body?.payment_status === 'pending') finish({ status: 'pending', message: body.message })
            else finish({ status: 'failed', message: body?.message || 'Payment could not be verified.' })
          }
        },
        modal: {
          ondismiss: () => finish(lastError
            ? { status: 'failed', message: lastError }
            : { status: 'dismissed' }),
        },
      })
      // Razorpay keeps the window open after a failed attempt so the customer
      // can retry; remember the error and report it only if they give up.
      let lastError = ''
      checkout.on('payment.failed', (r: any) => {
        lastError = r?.error?.description || 'Payment failed.'
      })
      checkout.open()
    })
  },
}
