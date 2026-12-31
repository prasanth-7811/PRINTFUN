import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Smartphone } from 'lucide-react'
import { authService } from '../../services/auth'
import { useAuthOptions } from '../../hooks/useAuthOptions'
import { useAuth } from '../../contexts/AuthContext'
import { FormField, SubmitButton, useCountdown } from './AuthFields'

declare global {
  interface Window {
    google?: any
  }
}

const GSI_SRC = 'https://accounts.google.com/gsi/client'

function loadGsi(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`)
    const s = existing || document.createElement('script')
    s.addEventListener('load', () => resolve())
    s.addEventListener('error', () => reject(new Error('gsi')))
    if (!existing) {
      s.src = GSI_SRC
      s.async = true
      s.defer = true
      document.head.appendChild(s)
    }
  })
}

/**
 * "Continue with Google" and "Continue with mobile number" (SMS code).
 * Works for both sign-in and sign-up: new customers get an account on the spot.
 * Renders nothing when neither method is switched on in the backend.
 */
export default function SocialSignIn({ mode, onDone, divider = true }: {
  mode: 'login' | 'register'
  onDone: () => void
  /** Show the "or use email" line (when an email form follows). */
  divider?: boolean
}) {
  const { signInWithSession } = useAuth()
  const { options } = useAuthOptions()
  const [error, setError] = useState('')
  const googleRef = useRef<HTMLDivElement>(null)
  const [googleBusy, setGoogleBusy] = useState(false)

  // Phone flow
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [phone, setPhone] = useState('')
  const [step, setStep] = useState<'number' | 'code'>('number')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [needsName, setNeedsName] = useState(false)
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [sendKey, setSendKey] = useState(0)
  const remaining = useCountdown(60, step === 'code', sendKey)

  // Google button
  useEffect(() => {
    const clientId = options?.google_client_id
    if (!clientId || !googleRef.current) return
    let cancelled = false
    loadGsi()
      .then(() => {
        if (cancelled || !googleRef.current) return
        window.google.accounts.id.initialize({
          client_id: clientId,
          ux_mode: 'popup',
          cancel_on_tap_outside: true,
          callback: async ({ credential }: { credential: string }) => {
            setError('')
            setGoogleBusy(true)
            try {
              const res = await authService.google(credential)
              await signInWithSession(res.token, res.user)
              onDone()
            } catch (err: any) {
              setError(err?.response?.data?.message
                || (err?.response ? 'Google sign-in failed. Please try again.' : 'No connection. Check your internet and try again.'))
            } finally {
              setGoogleBusy(false)
            }
          },
        })
        const width = Math.min(400, googleRef.current.offsetWidth || 320)
        window.google.accounts.id.renderButton(googleRef.current, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: mode === 'register' ? 'signup_with' : 'continue_with',
          logo_alignment: 'center',
          width,
        })
      })
      .catch(() => !cancelled && setError('Could not load Google sign-in. Check your connection.'))
    return () => {
      cancelled = true
    }
  }, [options?.google_client_id, mode, onDone, signInWithSession])

  if (!options || (!options.google_client_id && !options.phone_otp)) return null

  const digits = phone.replace(/\D/g, '').slice(-10)

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setError('')
    if (!/^[6-9]\d{9}$/.test(digits)) {
      setError('Enter a valid 10-digit mobile number.')
      return
    }
    setBusy(true)
    try {
      const res = await authService.phoneSend(digits)
      setInfo(res.otp ? `${res.message} (test code: ${res.otp})` : res.message)
      setStep('code')
      setCode('')
      setSendKey((k) => k + 1)
    } catch (err: any) {
      const body = err?.response?.data
      if (body?.retry_after_seconds || body?.cooldown_seconds) setStep('code')
      setError(body?.message || 'Could not send the code. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code.')
      return
    }
    if (needsName && name.trim().length < 2) {
      setError('Enter your name.')
      return
    }
    setBusy(true)
    try {
      const res = await authService.phoneVerify(digits, code, name.trim() || undefined)
      await signInWithSession(res.token, res.user)
      onDone()
    } catch (err: any) {
      const body = err?.response?.data
      if (body?.needs_name) {
        setNeedsName(true)
        setInfo('')
      }
      setError(body?.message || 'Could not verify the code. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mb-6">
      {error && (
        <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {options.google_client_id && (
          <div className="relative flex justify-center min-h-[44px]">
            <div ref={googleRef} className="w-full flex justify-center" data-testid="google-button" />
            {googleBusy && (
              <div className="absolute inset-0 bg-white/80 flex items-center justify-center text-sm text-zinc-600">
                Signing you in...
              </div>
            )}
          </div>
        )}

        {options.phone_otp && !phoneOpen && (
          <button
            type="button"
            onClick={() => {
              setPhoneOpen(true)
              setError('')
            }}
            className="w-full flex items-center justify-center gap-2 border border-zinc-300 rounded-full py-2.5 min-h-[44px] text-sm font-medium text-zinc-800 hover:bg-zinc-50 transition-colors"
          >
            <Smartphone className="w-4 h-4" />
            Continue with mobile number
          </button>
        )}

        {options.phone_otp && phoneOpen && (
          <div className="border border-zinc-200 rounded-xl p-4 space-y-3" data-testid="phone-signin">
            {step === 'number' ? (
              <form onSubmit={sendCode} className="space-y-3">
                <div>
                  <label htmlFor="ph-number" className="block text-sm font-medium text-zinc-700 mb-1.5">
                    Mobile number
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center px-3 border border-r-0 border-zinc-200 rounded-l-xl bg-zinc-50 text-sm text-zinc-600">
                      +91
                    </span>
                    <input
                      id="ph-number"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      maxLength={14}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/[^\d ]/g, ''))}
                      placeholder="98765 43210"
                      className="w-full px-4 py-3 border border-zinc-200 rounded-r-xl text-sm focus:outline-none focus:ring-2 focus:ring-black focus:border-transparent"
                      autoFocus
                    />
                  </div>
                  <p className="text-xs text-zinc-400 mt-1.5">We'll text you a 6-digit code. No password needed.</p>
                </div>
                <SubmitButton loading={busy}>Send code</SubmitButton>
              </form>
            ) : (
              <form onSubmit={verify} className="space-y-3">
                {info && <p className="text-sm text-zinc-600">{info}</p>}
                <div>
                  <label htmlFor="ph-code" className="block text-sm font-medium text-zinc-700 mb-1.5">
                    6-digit code
                  </label>
                  <input
                    id="ph-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-4 py-3 border border-zinc-200 rounded-xl text-lg tracking-[0.4em] text-center focus:outline-none focus:ring-2 focus:ring-black focus:border-transparent"
                    autoFocus
                  />
                </div>
                {(needsName || mode === 'register') && (
                  <FormField
                    id="ph-name"
                    label={needsName ? 'Your name (new account)' : 'Your name (for new accounts)'}
                    value={name}
                    onChange={setName}
                    placeholder="Enter your full name"
                    autoComplete="name"
                  />
                )}
                <SubmitButton loading={busy}>{needsName ? 'Create account' : 'Verify and continue'}</SubmitButton>
                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('number')
                      setNeedsName(false)
                      setError('')
                      setInfo('')
                    }}
                    className="text-zinc-500 hover:text-black"
                  >
                    Change number
                  </button>
                  <button
                    type="button"
                    disabled={remaining > 0 || busy}
                    onClick={() => sendCode()}
                    className="text-zinc-700 font-medium hover:text-black disabled:text-zinc-400"
                  >
                    {remaining > 0 ? `Resend code in ${remaining}s` : 'Resend code'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      <p className="text-xs text-zinc-500 mt-3 text-center">
        By continuing with {[options.google_client_id && 'Google', options.phone_otp && 'your mobile number'].filter(Boolean).join(' or ')} you agree to our{' '}
        <Link to="/terms" className="underline hover:text-black">Terms</Link> and{' '}
        <Link to="/privacy" className="underline hover:text-black">Privacy Policy</Link>.
      </p>

      {divider && (
        <div className="flex items-center gap-3 mt-6">
          <div className="h-px flex-1 bg-zinc-200" />
          <span className="text-xs text-zinc-400">or use email</span>
          <div className="h-px flex-1 bg-zinc-200" />
        </div>
      )}
    </div>
  )
}
