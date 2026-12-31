import { useQuery } from '@tanstack/react-query'
import { authService, type AuthOptions } from '../services/auth'

const OFF: AuthOptions = { google_client_id: null, phone_otp: false }

/**
 * Which sign-in methods the backend has switched on. If the check fails, the
 * pages fall back to email sign-in so nobody is locked out.
 */
export function useAuthOptions() {
  const q = useQuery({
    queryKey: ['auth-options'],
    queryFn: () => authService.getOptions().catch(() => OFF),
    staleTime: 5 * 60_000,
  })
  const options = q.data
  return { options, loading: !options, google: !!options?.google_client_id }
}
