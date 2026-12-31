import { Link } from 'react-router-dom'
import { BRAND } from '../../config/brand'
import { useStoreSettings } from '../../hooks/useStoreSettings'

export default function Footer() {
  const { data: settings } = useStoreSettings()
  // Only accounts the shop has entered in Admin → Settings are shown.
  const socials = ([['instagram_url', 'Instagram', 'IG'], ['facebook_url', 'Facebook', 'FB'], ['youtube_url', 'YouTube', 'YT']] as const)
    .map(([key, label, short]) => ({ label, short, url: String(settings?.[key] || '').trim() }))
    .filter(s => /^https:\/\/\S+$/.test(s.url))

  return (
    <footer className="bg-zinc-950 text-zinc-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-8 mb-12">
          {/* Brand */}
          <div className="col-span-2">
            <Link to="/" className="font-black text-2xl text-white tracking-tighter">{BRAND.name}</Link>
            <p className="mt-3 text-sm leading-relaxed max-w-xs">{BRAND.tagline}</p>
            {socials.length > 0 && (
              <div className="flex gap-3 mt-5" data-testid="footer-socials">
                {socials.map(x => (
                  <a key={x.label} href={x.url} target="_blank" rel="noreferrer" className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 transition-colors" aria-label={x.label}>
                    <span className="text-xs font-bold">{x.short}</span>
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Shop */}
          <div>
            <h4 className="text-white font-semibold text-sm mb-4">Shop</h4>
            <ul className="space-y-2.5 text-sm">
              {[
                { label: 'All Products', to: '/shop' },
                { label: 'T-Shirts', to: '/shop?category=tshirts' },
                { label: 'Hoodies', to: '/shop?category=hoodies' },
              ].map((item) => (
                <li key={item.label}>
                  <Link to={item.to} className="hover:text-white transition-colors">{item.label}</Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Customize */}
          <div>
            <h4 className="text-white font-semibold text-sm mb-4">Customize</h4>
            <ul className="space-y-2.5 text-sm">
              <li><Link to="/design-studio" className="hover:text-white transition-colors">Design Studio</Link></li>
              <li><Link to="/design-studio" className="hover:text-white transition-colors">Upload Design</Link></li>
            </ul>
          </div>

          {/* Help */}
          <div>
            <h4 className="text-white font-semibold text-sm mb-4">Help</h4>
            <ul className="space-y-2.5 text-sm">
              {[
                { label: 'Contact', to: '/contact' },
                { label: 'FAQ', to: '/#faq' },
                { label: 'Shipping', to: '/shipping' },
                { label: 'Track Order', to: '/track-order' },
              ].map((item) => (
                <li key={item.label}>
                  <Link to={item.to} className="hover:text-white transition-colors">{item.label}</Link>
                </li>
              ))}
              <li>
                <a href={`mailto:${BRAND.email}`} className="text-xs text-zinc-400 hover:text-white transition-colors break-all">
                  {BRAND.email}
                </a>
              </li>
            </ul>
          </div>

          {/* Company */}
          <div>
            <h4 className="text-white font-semibold text-sm mb-4">Company</h4>
            <ul className="space-y-2.5 text-sm">
              {[
                { label: 'About', to: '/about' },
                { label: 'Privacy Policy', to: '/privacy-policy' },
                { label: 'Terms & Conditions', to: '/terms' },
                { label: 'Cancellation & Refund', to: '/cancellation-policy' },
              ].map((item) => (
                <li key={item.label}>
                  <Link to={item.to} className="hover:text-white transition-colors">{item.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="border-t border-zinc-800 pt-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <p>© {new Date().getFullYear()} {BRAND.name}. All rights reserved.</p>
          <p>Made with ♥ in India</p>
        </div>
      </div>
    </footer>
  )
}
