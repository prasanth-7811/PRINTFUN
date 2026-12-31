// Build step (after `vite build`): write an HTML file per public page and per
// product, each with its own <title>, description and readable text, so search
// engines and link previews see real content before any script runs. The React
// app still mounts on top of it as usual.
// The untouched app shell is kept as dist/app.html for the other app pages.
//
// Also writes dist/404.html, which Vercel serves with status 404 for unknown
// addresses (see vercel.json).
//
// Products come from the live API (PRERENDER_API to override). If it can't be
// reached the build still succeeds; product pages then fall back to the app.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformSync } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const dist = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'dist')
const API = (process.env.PRERENDER_API || 'https://www.printheaven.co.in/api').replace(/\/$/, '')

// Reuse the titles and descriptions the app uses (src/config/seo.ts).
const seoSrc = fs.readFileSync(path.join(root, 'src/config/seo.ts'), 'utf8')
const seoJs = transformSync(seoSrc, { loader: 'ts', format: 'esm' }).code
const { PAGE_META, NOT_FOUND_META, SITE_URL, productDescription } = await import('data:text/javascript,' + encodeURIComponent(seoJs))

// On a second run index.html is already the pre-rendered home page; start from the saved shell.
const shell = fs.existsSync(path.join(dist, 'app.html')) ? 'app.html' : 'index.html'
const template = fs.readFileSync(path.join(dist, shell), 'utf8')
// The plain app, for pages that are not pre-rendered (cart, checkout, account...).
fs.writeFileSync(path.join(dist, 'app.html'), template)
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function page({ title, description, url, body, noindex = false, image }) {
  let html = template
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(description)}" />`)
    .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(title)}" />`)
    .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(description)}" />`)
    .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${esc(url)}" />`)
  if (image) html = html.replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${esc(image)}" />`)
  const extra = noindex ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${esc(url)}" />`
  html = html.replace('</head>', `    ${extra}\n  </head>`)
  return html.replace('<div id="root"></div>', `<div id="root">${body}</div>`)
}

const NAV = `<nav class="flex flex-wrap gap-4 text-sm mt-8"><a href="/">Home</a><a href="/shop">Shop</a><a href="/design-studio">Design Studio</a><a href="/about">About</a><a href="/contact">Contact</a><a href="/track-order">Track Order</a></nav>`
const wrap = inner => `<main class="max-w-3xl mx-auto px-4 py-16 text-zinc-700">${inner}${NAV}</main>`
const heading = meta => `<h1 class="text-3xl font-black text-zinc-900 mb-4">${esc(meta.title.split(' | ')[0])}</h1><p class="text-zinc-600 mb-6">${esc(meta.description)}</p>`

const fromPrice = p => {
  const prices = (p.variants || []).filter(v => v.configured && v.is_active && !v.coming_soon).map(v => Number(v.price)).filter(n => n > 0)
  return prices.length ? Math.min(...prices) : Number(p.base_price) || null
}
const productList = products => products.length ? `<ul class="space-y-2 mb-6">${products.map(p => {
  const price = fromPrice(p)
  return `<li><a href="/product/${p.id}" class="font-semibold text-zinc-900">${esc(p.name)}</a>${price ? ` from ₹${price}` : ''}</li>`
}).join('')}</ul>` : ''

function write(route, html) {
  const file = route === '/' ? path.join(dist, 'index.html') : path.join(dist, route.replace(/^\//, ''), 'index.html')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, html)
}

let products = []
try {
  const res = await fetch(`${API}/products?per_page=100`, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  products = ((await res.json()).items || []).filter(p => p.is_active !== false)
} catch (err) {
  console.warn(`[prerender] products not loaded (${err.message}); product pages use the app only`)
}

// Indexable pages: the ones in the sitemap.
const PUBLIC = ['/', '/shop', '/design-studio', '/about', '/contact', '/track-order', '/privacy', '/terms', '/cancellation-policy', '/shipping']
for (const route of PUBLIC) {
  const meta = PAGE_META[route]
  const list = route === '/' || route === '/shop' ? productList(products) : ''
  write(route, page({ ...meta, url: SITE_URL + (route === '/' ? '/' : route), body: wrap(heading(meta) + list) }))
}

for (const p of products) {
  const meta = { title: `${p.name} | Custom Printed | PRINTHEAVEN`, description: productDescription(p) }
  const price = fromPrice(p)
  const colours = [...new Set((p.variants || []).flatMap(v => (v.colours || []).map(c => c.name)))]
  const sizes = [...new Set((p.variants || []).flatMap(v => v.sizes || []))]
  const facts = [
    price ? `<li>Price: from ₹${price} per piece, printing and courier extra</li>` : '',
    colours.length ? `<li>Colours: ${esc(colours.join(', '))}</li>` : '',
    sizes.length ? `<li>Sizes: ${esc(sizes.join(', '))}</li>` : '',
    p.fabric || p.material ? `<li>Fabric: ${esc([p.fabric || p.material, p.gsm ? `${p.gsm} GSM` : ''].filter(Boolean).join(', '))}</li>` : '',
  ].join('')
  const body = wrap(`<h1 class="text-3xl font-black text-zinc-900 mb-4">${esc(p.name)}</h1>`
    + (p.description ? `<p class="text-zinc-600 mb-4">${esc(p.description)}</p>` : '')
    + (facts ? `<ul class="list-disc pl-5 mb-6">${facts}</ul>` : '')
    + `<p><a href="/design-studio?product=${p.id}" class="font-semibold underline">Customise it in the Design Studio</a></p>`)
  const image = (p.images || [])[0]
  write(`/product/${p.id}`, page({ ...meta, url: `${SITE_URL}/product/${p.id}`, body,
    image: image ? (image.startsWith('http') ? image : SITE_URL + image) : undefined }))
}

// Unknown addresses: the app shows its "Page not found" screen, served with status 404.
fs.writeFileSync(path.join(dist, '404.html'), page({ ...NOT_FOUND_META, url: SITE_URL + '/404', body: '', noindex: true }))

console.log(`[prerender] ${PUBLIC.length} pages, ${products.length} products, 404.html`)
