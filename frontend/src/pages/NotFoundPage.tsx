import { useEffect } from 'react'
import { Link } from 'react-router-dom'

/** Shown for any address that doesn't exist (instead of silently jumping to the home page). */
export default function NotFoundPage() {
  useEffect(() => {
    const prev = document.title
    document.title = 'Page not found — PRINTHEAVEN'
    // Tell search engines not to index this soft-404.
    const meta = document.createElement('meta')
    meta.name = 'robots'; meta.content = 'noindex'
    document.head.appendChild(meta)
    return () => { document.title = prev; meta.remove() }
  }, [])
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4 py-16 bg-zinc-50">
      <div className="text-center max-w-md">
        <p className="text-6xl font-black text-zinc-200">404</p>
        <h1 className="text-2xl font-black text-zinc-900 mt-2">Page not found</h1>
        <p className="text-sm text-zinc-500 mt-2">The link may be old or mistyped. Here are some places to go instead:</p>
        <div className="flex flex-wrap justify-center gap-3 mt-6">
          <Link to="/shop" className="bg-black text-white px-5 py-3 rounded-xl text-sm font-semibold hover:bg-zinc-800">Shop T-shirts</Link>
          <Link to="/design-studio" className="border border-zinc-200 px-5 py-3 rounded-xl text-sm font-semibold hover:bg-white">Design your own</Link>
          <Link to="/track-order" className="border border-zinc-200 px-5 py-3 rounded-xl text-sm font-semibold hover:bg-white">Track an order</Link>
        </div>
      </div>
    </div>
  )
}
