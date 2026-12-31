/**
 * Page titles and descriptions. Used by the running site (RouteMeta) and by the
 * build-time pre-render script (scripts/prerender.mjs), so keep it plain data.
 */
export interface PageMeta { title: string; description: string }

export const SITE_NAME = 'PRINTHEAVEN'
export const SITE_URL = 'https://www.printheaven.co.in'

export const PAGE_META: Record<string, PageMeta> = {
  '/': {
    title: 'PRINTHEAVEN | Custom T-Shirt & Hoodie Printing in India',
    description: 'Design your own T-shirt or hoodie online. Upload your artwork or add text, see the live price, and get it printed and delivered across India.',
  },
  '/shop': {
    title: 'Shop Custom T-Shirts, Polos & Hoodies | PRINTHEAVEN',
    description: 'Round neck, oversized and polo T-shirts and hoodies for adults and kids, ready for your own print. See prices, colours and sizes.',
  },
  '/design-studio': {
    title: 'Design Studio: Make Your Own T-Shirt | PRINTHEAVEN',
    description: 'Upload your design or add text, place it on the front and back, choose colour and sizes, and see the exact price before you order.',
  },
  '/design-library': {
    title: 'Design Library | PRINTHEAVEN',
    description: 'Original print-ready designs are coming soon. Meanwhile, print your own artwork or text in the Design Studio.',
  },
  '/about': {
    title: 'About PRINTHEAVEN | Custom Printing Made Simple',
    description: 'PRINTHEAVEN prints your own designs on T-shirts and hoodies, with transparent pricing and tracked delivery across India.',
  },
  '/contact': {
    title: 'Contact PRINTHEAVEN | Custom & Bulk Orders',
    description: 'Questions about a custom order, bulk pricing or your design? Contact PRINTHEAVEN by email, phone or WhatsApp.',
  },
  '/track-order': {
    title: 'Track Your Order | PRINTHEAVEN',
    description: 'Track your PRINTHEAVEN order with your order number and email address.',
  },
  '/cart': { title: 'Your Cart | PRINTHEAVEN', description: 'Review the items in your PRINTHEAVEN cart and continue to checkout.' },
  '/checkout': { title: 'Checkout | PRINTHEAVEN', description: 'Enter your delivery address and pay for your PRINTHEAVEN order.' },
  '/login': { title: 'Sign In | PRINTHEAVEN', description: 'Sign in to your PRINTHEAVEN account to check out and track your orders.' },
  '/register': { title: 'Create an Account | PRINTHEAVEN', description: 'Create a PRINTHEAVEN account to order custom printed T-shirts and hoodies.' },
  '/forgot-password': { title: 'Reset Your Password | PRINTHEAVEN', description: 'Reset the password for your PRINTHEAVEN account.' },
  '/account': { title: 'My Account | PRINTHEAVEN', description: 'Your PRINTHEAVEN profile, orders, notifications and privacy settings.' },
  '/orders': { title: 'My Orders | PRINTHEAVEN', description: 'See and track your PRINTHEAVEN orders.' },
  '/privacy': { title: 'Privacy Policy | PRINTHEAVEN', description: 'What personal information PRINTHEAVEN collects, why, how long it is kept, and your rights.' },
  '/terms': { title: 'Terms & Conditions | PRINTHEAVEN', description: 'The terms for using the PRINTHEAVEN website and ordering custom printed products.' },
  '/cancellation-policy': { title: 'Cancellation & Refund Policy | PRINTHEAVEN', description: 'When you can cancel a PRINTHEAVEN order, and how damaged or wrong items are refunded or reprinted.' },
  '/shipping': { title: 'Shipping Policy | PRINTHEAVEN', description: 'Production and delivery times, courier charges and order tracking for PRINTHEAVEN orders.' },
}

// Other addresses for the same pages.
PAGE_META['/privacy-policy'] = PAGE_META['/privacy']
PAGE_META['/terms-and-conditions'] = PAGE_META['/terms']
PAGE_META['/refund-policy'] = PAGE_META['/cancellation-policy']
PAGE_META['/shipping-policy'] = PAGE_META['/shipping']
PAGE_META['/wishlist'] = PAGE_META['/account']

export const NOT_FOUND_META: PageMeta = { title: 'Page Not Found | PRINTHEAVEN', description: 'This page does not exist. Browse custom T-shirts and hoodies or open the Design Studio.' }

/** Short plain-text description for a product (search results show about 155 characters). */
export function productDescription(p: { name: string; description?: string | null; type?: string; base_price?: number | string }) {
  const text = (p.description || '').replace(/\s+/g, ' ').trim()
  const base = text || `Custom printed ${p.name} from PRINTHEAVEN. Add your own design and choose colour and sizes.`
  return base.length > 155 ? base.slice(0, 152).replace(/\s+\S*$/, '') + '...' : base
}
