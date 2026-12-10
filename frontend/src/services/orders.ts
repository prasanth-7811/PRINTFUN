import api from './api'
import type { Order, Address, OrderTracking, AdminLiveFeed, UpiDetails } from '../types'

export const orderService = {
  async createOrder(data: {
    address: Address
    coupon_code?: string
    special_instructions?: string
    payment_method?: 'upi' | 'razorpay'
  }) {
    const res = await api.post('/orders', data)
    return res.data as Order
  },

  async getUpi(orderId: number) {
    return (await api.get(`/orders/${orderId}/upi`)).data as UpiDetails
  },

  async submitUpi(orderId: number, utr: string) {
    return (await api.post(`/orders/${orderId}/upi`, { utr })).data as Order
  },

  async getOrders() {
    const res = await api.get('/orders')
    return res.data as Order[]
  },

  async getOrder(id: number | string) {
    const res = await api.get(`/orders/${id}`)
    return res.data as Order
  },

  async getTracking(id: number | string) {
    const res = await api.get(`/orders/${id}/tracking`)
    return res.data as OrderTracking
  },

  /** Public lookup (no login): order number + checkout email. */
  async trackPublic(order_number: string, email: string) {
    const res = await api.post('/orders/track', { order_number, email })
    return res.data as OrderTracking
  },

  async adminLive(since = 0) {
    const res = await api.get('/orders/admin/live', { params: { since } })
    return res.data as AdminLiveFeed
  },

  async adminCouriers() {
    const res = await api.get('/orders/admin/couriers')
    return res.data as string[]
  },

  async cancelOrder(id: number, reason: string) {
    const res = await api.post(`/orders/${id}/cancel`, { reason })
    return res.data
  },

  async resubmitDesign(id: number, data: { front_design?: string; back_design?: string }) {
    const res = await api.post(`/orders/${id}/resubmit-design`, data)
    return res.data
  },

  async getAdminOrders(params?: { status?: string; page?: number; search?: string; payment_status?: string }) {
    const res = await api.get('/orders/admin/all', { params })
    return res.data as { items: Order[]; total: number; page: number; pages: number; latest_id: number }
  },

  async getAdminOrder(id: number | string) {
    const res = await api.get(`/orders/admin/${id}`)
    return res.data as Order
  },

  async updateOrderStatus(id: number | string, data: { status: string; note?: string; tracking_id?: string; courier?: string; estimated_delivery?: string; admin_notes?: string }) {
    const res = await api.put(`/orders/admin/${id}/status`, data)
    return res.data as Order
  },

  async deleteAdminOrder(id: number | string) {
    const res = await api.delete(`/orders/admin/${id}`)
    return res.data as { message: string }
  },
}
