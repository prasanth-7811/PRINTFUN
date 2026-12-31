import { CURRENCY } from '../../config/brand'
import type { CartQuote } from '../../types'

const fmt = (n: number) => `${CURRENCY}${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

/** Transparent breakdown of the server-computed quote. */
export default function PriceSummary({ quote, loading, error }: {
  quote: CartQuote | null
  loading?: boolean
  error?: string | null
}) {
  if (error) {
    return <p className="text-sm text-red-600" role="alert">{error}</p>
  }
  if (loading && !quote) {
    return (
      <div className="space-y-2.5 animate-pulse" aria-busy="true" aria-label="Calculating price">
        {[0, 1, 2].map(i => <div key={i} className="h-4 bg-zinc-100 rounded" />)}
      </div>
    )
  }
  if (!quote) return null

  return (
    <div className={`space-y-2.5 text-sm ${loading ? 'opacity-60' : ''}`}>
      {quote.lines.map(l => (
        <div key={l.key ?? l.cart_item_id} className="text-xs text-zinc-500 border-b border-zinc-50 pb-2">
          <div className="flex justify-between text-zinc-700 font-medium">
            <span className="truncate pr-2">{l.product_name}{l.variant_name ? ` · ${l.variant_name}` : ''}</span>
            <span>{fmt(l.goods_total)}</span>
          </div>
          <div>
            {l.qty} × ({fmt(l.unit_price)} garment
            {l.print_charge > 0 ? ` + ${fmt(l.print_charge)} ${l.print_option_label?.toLowerCase() || 'printing'}` : ''})
          </div>
        </div>
      ))}
      <div className="flex justify-between text-zinc-600"><span>Subtotal</span><span>{fmt(quote.subtotal)}</span></div>
      {quote.discount > 0 && (
        <div className="flex justify-between text-green-600">
          <span>Discount{quote.coupon_code ? ` (${quote.coupon_code})` : ''}</span><span>−{fmt(quote.discount)}</span>
        </div>
      )}
      <div className="flex justify-between text-zinc-600"><span>Courier</span><span>{fmt(quote.courier)}</span></div>
      {quote.gst_percent > 0 && (
        <div className="flex justify-between text-zinc-600"><span>GST ({quote.gst_percent}%)</span><span>{fmt(quote.gst)}</span></div>
      )}
      <div className="border-t border-zinc-100 pt-2.5 flex justify-between font-bold text-zinc-900">
        <span>Total payable</span>
        <span className="text-lg">{fmt(quote.total)}</span>
      </div>
      {quote.errors.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700" role="alert">
          {quote.errors.map(e => <p key={e.key ?? e.cart_item_id}>{e.message} Please remove it from your cart.</p>)}
        </div>
      )}
    </div>
  )
}
