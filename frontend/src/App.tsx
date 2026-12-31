import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { CartProvider } from './contexts/CartContext'
import MainLayout from './layouts/MainLayout'
import ScrollToTop from './components/layout/ScrollToTop'
import RouteMeta from './components/layout/RouteMeta'
import NotFoundPage from './pages/NotFoundPage'
import HomePage from './pages/HomePage'
import ShopPage from './pages/ShopPage'
import ProductPage from './pages/ProductPage'
import CartPage from './pages/CartPage'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'

// Route-level code splitting: visitors only download the pages they open.
const AdminLayout = lazy(() => import('./layouts/AdminLayout'))
const DesignLibraryPage = lazy(() => import('./pages/DesignLibraryPage'))
const DesignStudioPage = lazy(() => import('./pages/DesignStudioPage'))
const CheckoutPage = lazy(() => import('./pages/CheckoutPage'))
const OrderSuccessPage = lazy(() => import('./pages/OrderSuccessPage'))
const OrdersPage = lazy(() => import('./pages/OrdersPage'))
const OrderDetailPage = lazy(() => import('./pages/OrderDetailPage'))
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage'))
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'))
const AccountPage = lazy(() => import('./pages/AccountPage'))
const AboutPage = lazy(() => import('./pages/AboutPage'))
const ContactPage = lazy(() => import('./pages/ContactPage'))
const TrackOrderPage = lazy(() => import('./pages/TrackOrderPage'))
const PolicyPage = lazy(() => import('./pages/PolicyPage'))
const AdminLoginPage = lazy(() => import('./pages/admin/AdminLoginPage'))
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'))
const AdminOrdersPage = lazy(() => import('./pages/admin/AdminOrdersPage'))
const AdminProductsPage = lazy(() => import('./pages/admin/AdminProductsPage'))
const AdminCustomersPage = lazy(() => import('./pages/admin/AdminCustomersPage'))
const AdminInventoryPage = lazy(() => import('./pages/admin/AdminInventoryPage'))
const AdminSettingsPage = lazy(() => import('./pages/admin/AdminSettingsPage'))
const AdminReviewsPage = lazy(() => import('./pages/admin/AdminReviewsPage'))
const AdminOrderDetailPage = lazy(() => import('./pages/admin/AdminOrderDetailPage'))
const AdminCouponsPage = lazy(() => import('./pages/admin/AdminCouponsPage'))
const AdminPaymentsPage = lazy(() => import('./pages/admin/AdminPaymentsPage'))



function PageLoader() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center" role="status" aria-label="Loading">
      <div className="w-8 h-8 border-2 border-black border-t-transparent rounded-full animate-spin" />
    </div>
  )
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30000 } } })

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const token = localStorage.getItem('token')
  return token ? <>{children}</> : <Navigate to="/login?redirect=/account" replace />
}

/** Requires a real, verified session — not just a token in storage. */
function VerifiedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isVerified, loading } = useAuth()
  if (loading) return null
  if (!isAuthenticated) return <Navigate to="/login?redirect=/checkout" replace />
  if (!isVerified) return <Navigate to="/verify-email" replace />
  return <>{children}</>
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <CartProvider>
      <BrowserRouter>
        <ScrollToTop />
        <RouteMeta />
        <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/verify-phone" element={<Navigate to="/" replace />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<Navigate to="/forgot-password" replace />} />
          <Route path="/admin/login" element={<AdminLoginPage />} />

              <Route element={<MainLayout />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/shop" element={<ShopPage />} />
                <Route path="/product/:id" element={<ProductPage />} />
                <Route path="/design-library" element={<DesignLibraryPage />} />
                <Route path="/design-studio" element={<DesignStudioPage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/contact" element={<ContactPage />} />
                <Route path="/track-order" element={<TrackOrderPage />} />
                <Route path="/privacy-policy" element={<PolicyPage />} />
                <Route path="/privacy" element={<PolicyPage />} />
                <Route path="/terms" element={<PolicyPage />} />
                <Route path="/terms-and-conditions" element={<PolicyPage />} />
                <Route path="/cancellation-policy" element={<PolicyPage />} />
                <Route path="/refund-policy" element={<PolicyPage />} />
                <Route path="/shipping" element={<PolicyPage />} />
                <Route path="/shipping-policy" element={<PolicyPage />} />
                <Route path="/cart" element={<CartPage />} />
                <Route path="/checkout" element={<VerifiedRoute><CheckoutPage /></VerifiedRoute>} />
                <Route path="/order-success/:id" element={<ProtectedRoute><OrderSuccessPage /></ProtectedRoute>} />
                <Route path="/orders" element={<ProtectedRoute><OrdersPage /></ProtectedRoute>} />
                <Route path="/orders/:id" element={<ProtectedRoute><OrderDetailPage /></ProtectedRoute>} />
                <Route path="/account" element={<ProtectedRoute><AccountPage /></ProtectedRoute>} />
                <Route path="/wishlist" element={<ProtectedRoute><AccountPage /></ProtectedRoute>} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>

              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminDashboard />} />
                <Route path="orders" element={<AdminOrdersPage />} />
                <Route path="orders/:id" element={<AdminOrderDetailPage />} />
                <Route path="products" element={<AdminProductsPage />} />
                <Route path="customers" element={<AdminCustomersPage />} />
                <Route path="inventory" element={<AdminInventoryPage />} />
                <Route path="settings" element={<AdminSettingsPage />} />
                <Route path="designs" element={<AdminProductsPage />} />
                <Route path="coupons" element={<AdminCouponsPage />} />
                <Route path="payments" element={<AdminPaymentsPage />} />
                <Route path="reviews" element={<AdminReviewsPage />} />
                <Route path="shipping" element={<AdminOrdersPage />} />
              </Route>
            </Routes>
        </Suspense>
          </BrowserRouter>
        </CartProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
