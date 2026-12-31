import { ShieldCheck, KeyRound, ShoppingBag } from 'lucide-react'
import SocialSignIn from './SocialSignIn'

const POINTS = [
  { icon: KeyRound, text: 'No password to create or remember' },
  { icon: ShoppingBag, text: 'Your cart, orders and addresses stay saved' },
  { icon: ShieldCheck, text: 'Secure sign-in handled by Google' },
]

/** One-tap "Continue with Google": signs existing customers in and creates new accounts. */
export default function GoogleFirst({ mode, onDone }: { mode: 'login' | 'register'; onDone: () => void }) {
  return (
    <div data-testid="google-first">
      <ul className="space-y-2.5 mb-6">
        {POINTS.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-3 text-sm text-zinc-600">
            <span className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center shrink-0">
              <Icon size={15} className="text-zinc-700" />
            </span>
            {text}
          </li>
        ))}
      </ul>
      <SocialSignIn mode={mode} onDone={onDone} divider={false} />
    </div>
  )
}

/** Placeholder while we check which sign-in methods are on (avoids flashing the wrong form). */
export function AuthOptionsLoading() {
  return (
    <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Loading sign-in options">
      <div className="h-4 bg-zinc-100 rounded w-3/4" />
      <div className="h-4 bg-zinc-100 rounded w-2/3" />
      <div className="h-11 bg-zinc-100 rounded-full mt-6" />
    </div>
  )
}
