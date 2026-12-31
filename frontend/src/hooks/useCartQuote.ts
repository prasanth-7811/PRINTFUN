import { useQuery } from '@tanstack/react-query'
import { useCart } from '../contexts/CartContext'
import { useAuth } from '../contexts/AuthContext'
import { paymentService } from '../services/payments'
import { cartService } from '../services/cart'

/** Server-computed price breakdown for the current cart (+ coupon). */
export function useCartQuote(couponCode: string) {
  const { items, guestLines } = useCart()
  const { isAuthenticated } = useAuth()
  const cartKey = items.map(i => `${i.id}:${JSON.stringify(i.sizes)}:${(i as any).print_option_id}`).join('|')
  return useQuery({
    queryKey: ['cart-quote', isAuthenticated, couponCode, cartKey],
    // Visitors who are not signed in get the same server price for their browser cart.
    queryFn: () => (isAuthenticated ? paymentService.getQuote(couponCode) : cartService.guestQuote(guestLines, couponCode)),
    enabled: items.length > 0,
    staleTime: 0,
  })
}
