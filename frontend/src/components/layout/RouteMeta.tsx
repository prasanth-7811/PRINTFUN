import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { PAGE_META, NOT_FOUND_META, SITE_URL, type PageMeta } from '../../config/seo'

function setTag(selector: string, attr: string, value: string) {
  let el = document.head.querySelector<HTMLElement>(selector)
  if (!el) {
    el = document.createElement(selector.startsWith('link') ? 'link' : 'meta')
    const [, k, v] = selector.match(/\[(\w+(?::\w+)?)="([^"]+)"\]/) || []
    if (k) el.setAttribute(k, v)
    document.head.appendChild(el)
  }
  el.setAttribute(attr, value)
}

/** Set the page title, description, social preview text and canonical address. */
export function applyMeta(meta: PageMeta, path: string) {
  document.title = meta.title
  setTag('meta[name="description"]', 'content', meta.description)
  setTag('meta[property="og:title"]', 'content', meta.title)
  setTag('meta[property="og:description"]', 'content', meta.description)
  setTag('meta[property="og:url"]', 'content', SITE_URL + path)
  setTag('link[rel="canonical"]', 'href', SITE_URL + path)
}

/** Route-level titles; product pages set their own (ProductPage). */
export default function RouteMeta() {
  const { pathname } = useLocation()
  useEffect(() => {
    if (pathname.startsWith('/product/') || pathname.startsWith('/admin')) return
    const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
    applyMeta(PAGE_META[path] || (path.startsWith('/orders/') ? PAGE_META['/orders'] : path.startsWith('/order-success') ? { title: 'Order Placed | PRINTHEAVEN', description: PAGE_META['/orders'].description } : NOT_FOUND_META), path)
  }, [pathname])
  return null
}
