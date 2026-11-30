import { useQuery } from '@tanstack/react-query'
import { useCart } from '../contexts/CartContext'
import { useAuth } from '../contexts/AuthContext'
import { paymentService } from '../services/payments'

/** Server-computed price breakdown for the current cart (+ coupon). */
export function useCartQuote(couponCode: string) {
  const { items } = useCart()
  const { isAuthenticated } = useAuth()
  const cartKey = items.map(i => `${i.id}:${JSON.stringify(i.sizes)}:${(i as any).print_option_id}`).join('|')
  return useQuery({
    queryKey: ['cart-quote', couponCode, cartKey],
    queryFn: () => paymentService.getQuote(couponCode),
    enabled: isAuthenticated && items.length > 0,
    staleTime: 0,
  })
}
