import api from './api'
import type { User } from '../types'

export interface AuthResponse {
  token: string
  user: User
}

export interface FieldErrors {
  [key: string]: string
}

export interface AuthErrorResponse {
  message: string
  errors?: FieldErrors
  verification_required?: boolean
  email?: string
  expired?: boolean
  retry_after?: number
}

export interface AuthOptions { google_client_id: string | null; phone_otp: boolean }

export const authService = {
  async getOptions() {
    return (await api.get('/auth/options')).data as AuthOptions
  },

  async google(credential: string) {
    return (await api.post('/auth/google', { credential })).data as AuthResponse & { new_user?: boolean }
  },

  async phoneSend(phone: string) {
    return (await api.post('/auth/phone/send', { phone })).data as { message: string; cooldown_seconds: number; otp?: string }
  },

  async phoneVerify(phone: string, otp: string, name?: string) {
    return (await api.post('/auth/phone/verify', { phone, otp, name })).data as AuthResponse & { new_user?: boolean }
  },

  async register(data: {
    name: string
    email: string
    phone?: string
    password: string
    confirm_password?: string
    accept_terms?: boolean
  }) {
    const res = await api.post('/auth/register', data)
    return res.data as {
      message: string
      verification_required: boolean
      email: string
      verification_link?: string | null
      mail_error?: string
      // legacy: only present if email_verified=True path is ever restored
      user?: User
      token?: string
    }
  },


  async sendEmailOtp(email: string) {
    const res = await api.post('/auth/send-email-otp', { email })
    return res.data as {
      message: string
      otp?: string
      cooldown_seconds?: number
      verified_provider?: string
    }
  },

  async verifyEmailOtp(email: string, otp: string) {
    const res = await api.post('/auth/verify-email-otp', { email, otp })
    return res.data as {
      message: string
      verified_via_supabase: boolean
      user: User
      token: string
    }
  },


  async login(identifier: string, password: string, remember_me = false) {
    const res = await api.post('/auth/login', { identifier, email: identifier, password, remember_me })
    return res.data as AuthResponse
  },

  async sendLoginOtp(identifier: string) {
    const res = await api.post('/auth/send-login-otp', { identifier })
    return res.data as {
      message: string
      channel: 'email'
      destination_hint?: string
      cooldown_seconds?: number
      otp?: string
      verified_provider?: string
    }
  },

  async verifyLoginOtp(identifier: string, otp: string) {
    const res = await api.post('/auth/verify-login-otp', { identifier, otp })
    return res.data as AuthResponse & { verified_via_supabase?: boolean }
  },

  async adminLogin(email: string, password: string) {
    const res = await api.post('/auth/admin-login', { email, password })
    return res.data as AuthResponse
  },

  /** Ends this session on the server. Pass the token: the page forgets it straight away. */
  async logout(token?: string | null) {
    try {
      await api.post('/auth/logout', null, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
    } catch {
      // Offline or already signed out: the token is discarded in the browser regardless.
    }
  },

  async logoutEverywhere() {
    await api.post('/auth/logout-everywhere')
  },

  async getProfile() {
    const res = await api.get('/auth/me')
    return res.data as User
  },

  async updateProfile(data: Partial<User>) {
    const res = await api.put('/auth/me', data)
    return res.data as User
  },

  async changePassword(current: string, newPass: string) {
    const res = await api.put('/auth/change-password', {
      current_password: current,
      new_password: newPass,
      confirm_password: newPass,
    })
    return res.data as { message: string; token: string }
  },

  /** Download everything we hold about the signed-in customer as a JSON file. */
  async exportMyData() {
    const res = await api.get('/account/export', { responseType: 'blob' })
    return res.data as Blob
  },

  async deleteMyAccount(confirm: string) {
    return (await api.post('/account/delete', { confirm })).data as { message: string }
  },

  async forgotPassword(email: string) {
    const res = await api.post('/auth/forgot-password', { email })
    return res.data as { message: string; reset_link?: string | null; method?: 'code' }
  },

  /** Reset with the 6-digit code Supabase emailed. */
  async resetPasswordWithCode(email: string, otp: string, newPass: string) {
    const res = await api.post('/auth/reset-password-code', {
      email, otp, new_password: newPass, confirm_password: newPass,
    })
    return res.data as { message: string }
  },


}
