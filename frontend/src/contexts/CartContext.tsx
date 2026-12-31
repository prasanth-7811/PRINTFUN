import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react'
import type { CartItem, Product } from '../types'
import { cartService, type AddToCartData, type GuestLine } from '../services/cart'
import { loadLocal, saveLocal } from '../utils/localStore'
import { useAuth } from './AuthContext'

/** A cart line kept in the browser before the visitor signs in. */
interface GuestEntry {
  key: string
  data: AddToCartData
  product: Pick<Product, 'id' | 'name' | 'images' | 'type'>
}

const GUEST_KEY = 'guest-cart'

/** Identifies a cart line: the server id, or for a browser cart its saved key. */
export interface CartLineRef { id: number; guestKey?: string }

interface CartContextType {
  items: CartItem[]
  count: number
  total: number
  /** Add a line; `replaces` (a line opened for editing) is removed once the new one is saved. */
  addItem: (data: AddToCartData, product?: GuestEntry['product'], replaces?: CartLineRef) => Promise<void>
  removeItem: (id: number) => Promise<void>
  clearCart: () => Promise<void>
  refresh: () => Promise<void>
  loading: boolean
  /** True while the cart lives in this browser only (visitor not signed in). */
  isGuest: boolean
  guestLines: GuestLine[]
  /** True until the cart has been loaded (and a browser cart moved into the account). */
  syncing: boolean
}

const CartContext = createContext<CartContextType | null>(null)

const toLine = (e: GuestEntry): GuestLine => ({
  key: e.key, product_id: e.data.product_id, variant_id: e.data.variant_id,
  colour: e.data.colour, sizes: e.data.sizes, print_option_id: e.data.print_option_id || 'none',
})

export function CartProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth()
  const [serverItems, setServerItems] = useState<CartItem[]>([])
  const [guest, setGuest] = useState<GuestEntry[]>([])
  const [guestPrices, setGuestPrices] = useState<Record<string, { unit: number; print: number; courier: number; total: number }>>({})
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(true)
  const merging = useRef(false)

  const saveGuest = (next: GuestEntry[]) => { setGuest(next); saveLocal(GUEST_KEY, next) }

  const refresh = async () => {
    if (!isAuthenticated) return
    try { setServerItems(await cartService.getCart()) } catch { /* keep what we have */ }
  }

  // Load the browser cart once; after sign-in, move it into the account cart.
  useEffect(() => {
    let cancelled = false
    setSyncing(true)
    ;(async () => {
      const stored = (await loadLocal<GuestEntry[]>(GUEST_KEY)) || []
      if (cancelled) return
      if (!isAuthenticated) { setGuest(stored); setSyncing(false); return }
      if (stored.length && !merging.current) {
        merging.current = true
        const left: GuestEntry[] = []
        for (const entry of stored) {
          try { await cartService.addToCart(entry.data) } catch { left.push(entry) }
        }
        merging.current = false
        saveGuest(left)
      } else {
        setGuest([])
      }
      if (!cancelled) { await refresh(); setSyncing(false) }
    })()
    return () => { cancelled = true }
  }, [isAuthenticated])

  // Prices for browser-cart lines come from the server, same rules as the account cart.
  useEffect(() => {
    if (isAuthenticated || !guest.length) { setGuestPrices({}); return }
    let cancelled = false
    cartService.guestQuote(guest.map(toLine)).then(q => {
      if (cancelled) return
      const map: typeof guestPrices = {}
      q.lines.forEach(l => { if (l.key) map[l.key] = { unit: l.unit_price, print: l.print_charge, courier: l.courier, total: l.goods_total } })
      setGuestPrices(map)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [guest, isAuthenticated])

  const guestItems: CartItem[] = guest.map((e, i) => {
    const p = guestPrices[e.key]
    return {
      id: -(i + 1), guest_key: e.key, variant_id: e.data.variant_id ?? null, product: e.product as Product,
      colour: e.data.colour, colour_hex: e.data.colour_hex, sizes: e.data.sizes,
      front_design: e.data.front_design, back_design: e.data.back_design,
      print_option_id: e.data.print_option_id || 'none',
      front_preview: e.data.front_preview, back_preview: e.data.back_preview,
      base_price: p?.unit ?? 0, front_print_cost: p?.print ?? 0, back_print_cost: 0,
      delivery_cost: p?.courier ?? 0, total: p?.total ?? 0,
    }
  })

  const items = isAuthenticated ? serverItems : guestItems

  const addItem = async (data: AddToCartData, product?: GuestEntry['product'], replaces?: CartLineRef) => {
    setLoading(true)
    try {
      if (isAuthenticated) {
        await cartService.addToCart(data)
        // A browser-cart line (negative id) was merged into the account under a new id: nothing to remove.
        if (replaces && replaces.id > 0) await cartService.removeFromCart(replaces.id).catch(() => {})
        await refresh()
        return
      }
      // Check the line can be bought before keeping it.
      const key = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      const entry: GuestEntry = { key, data, product: product || ({ id: data.product_id, name: 'Custom T-Shirt', images: [], type: 'Round Neck' } as GuestEntry['product']) }
      const q = await cartService.guestQuote([toLine(entry)])
      if (q.errors.length) throw new Error(q.errors[0].message)
      const next = [...guest.filter(e => !(replaces?.guestKey && e.key === replaces.guestKey)), entry]
      saveGuest(next)
      if (!(await loadLocal<GuestEntry[]>(GUEST_KEY))?.some(x => x.key === key)) {
        throw new Error('Your browser could not save the cart. Please sign in to add this item.')
      }
    } finally {
      setLoading(false)
    }
  }

  const removeItem = async (id: number) => {
    if (id < 0) { saveGuest(guest.filter((_, i) => -(i + 1) !== id)); return }
    await cartService.removeFromCart(id)
    setServerItems(prev => prev.filter(i => i.id !== id))
  }

  const clearCart = async () => {
    if (!isAuthenticated) { saveGuest([]); return }
    await cartService.clearCart()
    setServerItems([])
  }

  const total = items.reduce((sum, i) => sum + i.total, 0)

  return (
    <CartContext.Provider value={{
      items, count: items.length, total, addItem, removeItem, clearCart, refresh, loading,
      isGuest: !isAuthenticated, guestLines: guest.map(toLine), syncing,
    }}>
      {children}
    </CartContext.Provider>
  )
}

export const useCart = () => {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error('useCart must be used within CartProvider')
  return ctx
}
