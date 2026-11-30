import { useQuery } from '@tanstack/react-query'
import { Star } from 'lucide-react'
import api from '../../services/api'

interface PublicReview {
  id: number
  rating: number
  text: string | null
  is_verified: boolean
  created_at: string
  user: { name: string }
}

/** Approved customer reviews from the database. Renders nothing if there are none. */
export default function ReviewsList({ productId, limit = 6, title, emptyText }: {
  productId?: number
  limit?: number
  title?: React.ReactNode
  emptyText?: string
}) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['reviews', productId ?? 'all', limit],
    queryFn: async () => {
      const res = await api.get('/reviews', { params: { product_id: productId, limit } })
      return Array.isArray(res.data) ? (res.data as PublicReview[]) : []
    },
  })

  if (isLoading) {
    return <div className="grid md:grid-cols-3 gap-6">{[0, 1, 2].map(i => <div key={i} className="h-36 bg-zinc-100 rounded-2xl animate-pulse" />)}</div>
  }
  if (isError || !data || data.length === 0) {
    return emptyText ? <>{title}<p className="text-sm text-zinc-500">{emptyText}</p></> : null
  }

  return (
    <>
      {title}
      <div className="grid md:grid-cols-3 gap-6">
        {data.map(r => (
          <div key={r.id} className="bg-zinc-50 rounded-2xl p-5">
            <div className="flex items-center gap-1 mb-3" aria-label={`${r.rating} out of 5 stars`}>
              {[1, 2, 3, 4, 5].map(s => <Star key={s} size={14} fill={s <= r.rating ? '#f59e0b' : 'none'} stroke="#f59e0b" />)}
            </div>
            {r.text && <p className="text-sm text-zinc-700 leading-relaxed mb-4">&ldquo;{r.text}&rdquo;</p>}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-zinc-200 flex items-center justify-center text-xs font-bold">{r.user.name[0]}</div>
                <span className="text-sm font-semibold text-zinc-900">{r.user.name}</span>
              </div>
              <span className="text-xs text-zinc-400">{new Date(r.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
            </div>
            {r.is_verified && <p className="text-xs text-green-600 font-medium mt-2">✓ Verified Purchase</p>}
          </div>
        ))}
      </div>
    </>
  )
}
