import { useCallback, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { AuthLayout, FormField, PasswordField, SubmitButton } from '../components/auth/AuthFields'
import type { AuthErrorResponse } from '../services/auth'
import SocialSignIn from '../components/auth/SocialSignIn'
import GoogleFirst, { AuthOptionsLoading } from '../components/auth/GoogleFirst'
import { useAuthOptions } from '../hooks/useAuthOptions'

export default function LoginPage() {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState('')
  const { loading: optionsLoading, google } = useAuthOptions()
  // With Google on, the email form is only for customers who signed up with a password before.
  const [showEmail, setShowEmail] = useState(false)

  const { login, loading } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const redirect = searchParams.get('redirect') || '/'

  const onSocialDone = useCallback(() => navigate(redirect + (redirect === '/' ? '?loggedin=1' : '')), [navigate, redirect])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!identifier.trim()) {
      setError('Please enter your email address.')
      return
    }
    if (!password) {
      setError('Please enter your password.')
      return
    }

    try {
      await login(identifier.trim(), password, remember)
      navigate(redirect + (redirect === '/' ? '?loggedin=1' : ''))
    } catch (err: any) {
      const body = err?.response?.data as AuthErrorResponse | undefined
      if (body?.verification_required) {
        navigate(`/verify-email?email=${encodeURIComponent(body.email || identifier)}`)
        return
      }
      setError(body?.message || 'Incorrect email or password.')
    }
  }

  const emailForm = (
    <form onSubmit={handleSubmit} className="space-y-4">
      <FormField
        id="identifier"
        label="Email Address"
        type="email"
        value={identifier}
        onChange={setIdentifier}
        placeholder="Enter your registered email address"
        autoComplete="email"
        required
      />
      <div>
        <PasswordField
          id="password"
          label="Password"
          value={password}
          onChange={setPassword}
          placeholder="Enter your password"
          autoComplete="current-password"
        />
        <div className="flex items-center justify-between mt-3">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="rounded border-zinc-300 text-black focus:ring-black"
            />
            <span className="text-sm text-zinc-600">Remember me</span>
          </label>
          <Link to="/forgot-password" className="text-xs text-zinc-500 hover:text-black">
            Forgot password?
          </Link>
        </div>
      </div>
      <SubmitButton loading={loading}>Sign In</SubmitButton>
    </form>
  )
  const errorBox = error && (
    <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">
      {error}
    </div>
  )

  if (optionsLoading) {
    return <AuthLayout title="Welcome" subtitle="Sign in or create your PRINTHEAVEN account"><AuthOptionsLoading /></AuthLayout>
  }

  if (google) {
    return (
      <AuthLayout
        title="Welcome"
        subtitle="Sign in or create your account in one tap"
        footer={
          <p className="text-sm text-zinc-500">
            New to PRINTHEAVEN? Continue with Google and your account is created for you.
          </p>
        }
      >
        <GoogleFirst mode="login" onDone={onSocialDone} />
        <div className="mt-6 pt-5 border-t border-zinc-100">
          {!showEmail ? (
            <button type="button" onClick={() => setShowEmail(true)} data-testid="show-email-login"
              className="w-full text-sm text-zinc-500 hover:text-black">
              Signed up with email and password before? <span className="font-semibold underline">Sign in with email</span>
            </button>
          ) : (
            <div data-testid="email-login">
              <p className="text-xs text-zinc-500 mb-4">
                For accounts made with an email and password. If you signed up with Google, use the button above.
              </p>
              {errorBox}
              {emailForm}
            </div>
          )}
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="Welcome Back"
      subtitle="Sign in to your PRINTHEAVEN account"
      footer={
        <div className="space-y-3">
          <p className="text-sm text-zinc-500">
            Don't have an account?{' '}
            <Link to="/register" className="text-black font-semibold hover:underline">
              Create one
            </Link>
          </p>
        </div>
      }
    >
      {errorBox}

      <SocialSignIn mode="login" onDone={onSocialDone} />

      {emailForm}
    </AuthLayout>
  )
}
