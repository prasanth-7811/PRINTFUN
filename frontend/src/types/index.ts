export interface User {
  id: number
  name: string
  /** null for accounts created with a mobile number only */
  email: string | null
  has_email?: boolean
  /** false for accounts that sign in with Google (or a mobile code) only */
  has_password?: boolean
  phone?: string
  role: 'customer' | 'admin'
  avatar?: string
  email_verified: boolean
  phone_verified?: boolean
  last_login?: string | null
}

export interface Product {
  id: number
  name: string
  slug: string
  type: ProductType
  description: string
  material: string
  fit: string
  base_price: number
  images: string[]
  colours: ProductColour[]
  sizes: string[]
  rating: number
  review_count: number
  is_featured: boolean
  is_new: boolean
  is_active: boolean
  tags: string[]
  /** which audiences this category is available for */
  audiences: Audience[]
  gsm?: number | null
  fabric?: string | null
  coming_soon: boolean
  variants: ProductVariant[]
}

export type ProductType =
  | 'Round Neck'
  | 'Polo'
  | 'Oversized'
  | 'Hoodies'
  | 'Regular Fit'
  | 'Full Sleeve'
  | 'Half Sleeve'
  | 'V-Neck'

export type Audience = 'kids' | 'adults'

export interface ProductColour {
  name: string
  hex: string
  image?: string
  /** Contrast colour of the collar rib and sleeve cuffs (hex), if the garment has one. */
  trim?: string | null
}

export interface ProductVariant {
  id: number
  product_id: number
  name: string
  slug: string
  audience: Audience
  /** null while kids pricing is unconfigured — not purchasable */
  price: number | null
  fabric?: string | null
  material?: string | null
  gsm?: number | null
  colours: ProductColour[]
  sizes: string[]
  images: string[]
  is_active: boolean
  coming_soon: boolean
  /** has price + sizes + colours, i.e. can be bought */
  configured: boolean
  /** tracked stock: {colour: {size: qty}}; missing combinations are made to order */
  stock?: Record<string, Record<string, number>>
}

export interface Design {
  id: number
  name: string
  category: string
  image_url: string
  is_trending: boolean
  is_featured: boolean
  is_active: boolean
}

export interface DesignCategory {
  id: number
  name: string
  slug: string
}

export interface CanvasDesign {
  id: string
  type: 'image' | 'text'
  src?: string
  text?: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  fontSize?: number
  fontFamily?: string
  fontWeight?: string
  textAlign?: string
  letterSpacing?: number
  color?: string
  originalWidth?: number
  originalHeight?: number
  resolution?: number // DPI
  /** Exact print placement in cm from the top-left of the print area (set at add to cart). */
  print_cm?: { x: number; y: number; width: number; height: number; rotation: number }
}

/** Real print size of a side plus the print area it uses (for production). */
export interface PrintDimensions {
  width: number
  height: number
  area?: { width: number; height: number; top_from_neck: number; center_offset: number }
  zone?: 'full' | 'logo'
  garment?: string
}

export interface CustomizationState {
  productId: number | null
  colour: string
  colourHex: string
  sizes: Record<string, number> // size -> qty
  front: CanvasDesign[]
  back: CanvasDesign[]
  activeView: 'front' | 'back'
  frontDimensions: { width: number; height: number }
  backDimensions: { width: number; height: number }
}

export interface CartItem {
  id: number
  /** browser-cart lines only: the line's saved key */
  guest_key?: string
  /** the purchased variant, if the line was added for a specific one */
  variant_id?: number | null
  product: Product
  colour: string
  colour_hex: string
  sizes: Record<string, number>
  front_design?: string // JSON
  back_design?: string // JSON
  front_dimensions?: PrintDimensions
  back_dimensions?: PrintDimensions
  base_price: number
  front_print_cost: number
  back_print_cost: number
  delivery_cost: number
  print_option_id?: string
  front_preview?: string | null
  back_preview?: string | null
  total: number
}

export interface Order {
  id: number
  order_number: string
  status: OrderStatus
  items: OrderItem[]
  subtotal: number
  delivery: number
  discount: number
  total: number
  payment_status: string
  payment_method: string
  address: Address
  created_at: string
  estimated_delivery?: string
  tracking_id?: string
  courier?: string
  tracking_url?: string | null
  updated_at?: string
  payment_id?: string | null
  coupon_code?: string | null
  special_instructions?: string | null
  gst?: number
  gst_percent?: number
  payment_required?: boolean
  design_requests?: DesignChangeRequest[]
  status_history: OrderStatusHistory[]
}

export interface QuoteLine {
  /** browser-cart line key (visitor not signed in) */
  key?: string | null
  cart_item_id: number
  product_id: number
  product_name: string
  variant_id: number | null
  variant_name: string | null
  colour: string
  sizes: Record<string, number>
  qty: number
  unit_price: number
  print_option_id: string
  print_option_label: string | null
  print_charge: number
  goods_total: number
  courier: number
}

/** Authoritative price breakdown computed by the server. */
export interface CartQuote {
  lines: QuoteLine[]
  errors: { cart_item_id: number | null; key?: string | null; message: string }[]
  subtotal: number
  courier: number
  discount: number
  coupon_code: string | null
  coupon_error: string | null
  gst_percent: number
  gst: number
  total: number
  currency: 'INR'
}

export interface PaymentConfig {
  provider: 'razorpay'
  enabled: boolean
  mode: 'test' | 'live' | null
  key_id: string | null
  upi?: UpiConfig
}

export interface UpiConfig {
  enabled: boolean
  upi_id: string | null
  payee_name: string | null
}

export interface UpiDetails extends UpiConfig {
  link: string | null
  amount: number
  order_number: string
  payment_status: string
  utr: string | null
}

export type OrderStatus =
  | 'placed'
  | 'confirmed'
  | 'design_review'
  | 'design_approved'
  | 'design_rejected'
  | 'printing'
  | 'quality_check'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'

export interface OrderItem {
  id: number
  product: Product
  colour: string
  colour_hex: string
  sizes: Record<string, number>
  front_design?: string
  back_design?: string
  front_dimensions?: PrintDimensions
  back_dimensions?: PrintDimensions
  base_price: number
  front_print_cost: number
  back_print_cost: number
  print_option_id?: string
  front_preview?: string | null
  back_preview?: string | null
  /** supplier photo of the colour that was bought */
  image?: string | null
  total: number
}

export interface DesignChangeRequest {
  id: number
  order_item_id: number | null
  message: string
  side: 'front' | 'back' | null
  new_artwork: string | null
  status: 'open' | 'applied' | 'declined'
  admin_response: string | null
  created_at: string
  updated_at: string
}

export interface OrderStatusHistory {
  status: OrderStatus
  timestamp: string
  note?: string
}

export interface Address {
  id?: number
  full_name: string
  phone: string
  email: string
  line1: string
  line2?: string
  area: string
  city: string
  state: string
  pincode: string
  gst?: string
  company?: string
  instructions?: string
}

export interface Review {
  id: number
  user: { name: string; avatar?: string }
  product_id: number
  rating: number
  text: string
  image?: string
  is_verified: boolean
  created_at: string
}

export interface Coupon {
  code: string
  type: 'percentage' | 'flat'
  value: number
  min_order: number
  expiry: string
}

export interface Notification {
  id: number
  title: string
  message: string
  type: string
  is_read: boolean
  created_at: string
}

export interface Enquiry {
  full_name: string
  phone: string
  email: string
  company?: string
  enquiry_type: string
  quantity?: number
  message: string
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  per_page: number
  pages: number
}

export interface ApiError {
  message: string
  errors?: Record<string, string[]>
}


/** Lightweight live-tracking payload (no artwork data). */
export interface OrderTracking {
  id: number
  order_number: string
  status: OrderStatus
  payment_status: string
  payment_method: string
  tracking_id: string | null
  courier: string | null
  tracking_url: string | null
  estimated_delivery: string | null
  status_history: OrderStatusHistory[]
  is_final: boolean
  total?: number
  created_at: string
  updated_at: string
}

export interface AdminLiveFeed {
  latest_id: number
  new_orders: { id: number; order_number: string; total: number; customer: string | null; created_at: string }[]
  status_counts: Record<string, number>
  awaiting_action: number
  open_design_requests: number
}
