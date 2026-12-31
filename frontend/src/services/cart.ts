import api from './api'
import type { CartItem, PrintDimensions, CartQuote } from '../types'

/**
 * A missing /api/* is answered by the SPA fallback (a 200 carrying HTML), so
 * never trust the shape of a response before handing it to .map().
 */
function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value : []
}

export interface AddToCartData {
  product_id: number
  variant_id?: number
  colour: string
  colour_hex: string
  sizes: Record<string, number>
  front_design?: string
  back_design?: string
  front_dimensions?: PrintDimensions
  back_dimensions?: PrintDimensions
  print_option_id?: string
  front_preview?: string
  back_preview?: string
}

/** What the server needs to price a browser-cart line. */
export interface GuestLine {
  key: string
  product_id: number
  variant_id?: number | null
  colour: string
  sizes: Record<string, number>
  print_option_id: string
}

export const cartService = {
  async getCart() {
    const res = await api.get('/cart')
    return asArray<CartItem>(res.data)
  },

  async addToCart(data: AddToCartData) {
    const res = await api.post('/cart', data)
    return res.data as CartItem
  },

  /** Price a cart kept in the browser (visitor not signed in). Nothing is stored. */
  async guestQuote(lines: GuestLine[], couponCode?: string) {
    const res = await api.post('/cart/guest-quote', { lines, coupon_code: couponCode || undefined })
    return res.data as CartQuote
  },

  async removeFromCart(id: number) {
    await api.delete(`/cart/${id}`)
  },

  async clearCart() {
    await api.delete('/cart')
  },
}
