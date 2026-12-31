import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { User, Package, Heart, Bookmark, MapPin, Bell, Lock, LogOut, BadgeCheck, ShieldCheck, Download, Trash2 } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { authService } from '../services/auth'
import api from '../services/api'
import { PasswordField } from '../components/auth/AuthFields'
import Avatar from '../components/ui/Avatar'

interface AccountNotification { id: number; title: string; message: string; is_read: boolean; created_at: string }

function timeAgo(iso: string) {
  const secs = Math.max(0, (Date.now() - new Date(iso.endsWith('Z') ? iso : iso + 'Z').getTime()) / 1000)
  if (secs < 60) return 'just now'
  const units: [number, string][] = [[86400 * 365, 'year'], [86400 * 30, 'month'], [86400, 'day'], [3600, 'hour'], [60, 'minute']]
  for (const [size, name] of units) {
    const n = Math.floor(secs / size)
    if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`
  }
  return 'just now'
}

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'orders', label: 'My Orders', icon: Package },
  { id: 'wishlist', label: 'Wishlist', icon: Heart },
  { id: 'saved', label: 'Saved Designs', icon: Bookmark },
  { id: 'addresses', label: 'Addresses', icon: MapPin },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'password', label: 'Change Password', icon: Lock },
  { id: 'privacy', label: 'Privacy & Data', icon: ShieldCheck },
]

export default function AccountPage() {
  const { user, logout, isVerified, updateProfile } = useAuth()
  const [activeTab, setActiveTab] = useState('profile')
  const [form, setForm] = useState({ name: user?.name || '', email: user?.email || '', phone: user?.phone || '' })
  const [saved, setSaved] = useState(false)
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' })
  const [pwError, setPwError] = useState('')
  const [pwOk, setPwOk] = useState(false)
  const [pwLoading, setPwLoading] = useState(false)
  const navigate = useNavigate()
  const [notes, setNotes] = useState<AccountNotification[] | null>(null)
  const [notesError, setNotesError] = useState(false)

  useEffect(() => {
    if (activeTab !== 'notifications') return
    let cancelled = false
    setNotesError(false)
    api.get('/notifications', { params: { per_page: 50 } })
      .then(res => {
        if (cancelled) return
        setNotes(res.data.items as AccountNotification[])
        if (res.data.unread > 0) api.put('/notifications/read-all').catch(() => {})
      })
      .catch(() => { if (!cancelled) setNotesError(true) })
    return () => { cancelled = true }
  }, [activeTab])
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [confirmWord, setConfirmWord] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [deleted, setDeleted] = useState(false)

  const handleExport = async () => {
    setExportError('')
    setExporting(true)
    try {
      const blob = await authService.exportMyData()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'printheaven-my-data.json'
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setExportError('Could not prepare your data. Please try again in a minute.')
    } finally {
      setExporting(false)
    }
  }

  const finishDeletion = () => {
    logout()
    navigate('/', { replace: true })
  }

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault()
    setDeleteError('')
    setDeleting(true)
    try {
      await authService.deleteMyAccount(confirmWord)
      setDeleted(true)
      setTimeout(finishDeletion, 4000)
    } catch (err: any) {
      setDeleteError(err?.response?.data?.message || 'Could not delete your account. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  const handleSave = async () => {
    setSaved(false)
    try {
      await updateProfile({ name: form.name, phone: form.phone })
      setSaved(true)
    } catch {
      setSaved(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwError('')
    setPwOk(false)
    if (pw.next.length < 8) { setPwError('New password must be at least 8 characters.'); return }
    if (pw.next !== pw.confirm) { setPwError('New passwords do not match.'); return }

    setPwLoading(true)
    try {
      await authService.changePassword(pw.current, pw.next)
      setPwOk(true)
      setPw({ current: '', next: '', confirm: '' })
    } catch (err: any) {
      setPwError(err?.response?.data?.message || 'Could not update password.')
    } finally {
      setPwLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
        <h1 className="text-3xl font-black text-zinc-900 mb-8">My Account</h1>
        <div className="grid lg:grid-cols-4 gap-6">
          {/* Sidebar */}
          <aside className="lg:col-span-1">
            <div className="bg-white rounded-2xl border border-zinc-100 p-4">
              <div className="flex items-center gap-3 p-3 mb-3">
                <Avatar name={user?.name} src={user?.avatar} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <p className="font-semibold text-sm text-zinc-900 truncate">{user?.name}</p>
                    {isVerified ? (
                      <BadgeCheck size={13} className="text-blue-500 shrink-0" />
                    ) : (
                      <span className="text-[10px] font-semibold text-amber-600 bg-amber-100 px-1.5 py-0.5 rounded-full">
                        Unverified
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 truncate">{user?.email || (user?.phone ? `+91 ${user.phone}` : '')}</p>
                </div>
              </div>
              {!isVerified && (
                <Link
                  to="/verify-email"
                  className="block mb-2 mx-1 text-center text-xs font-medium text-blue-600 bg-blue-50 py-2 rounded-lg hover:bg-blue-100"
                >
                  Verify your email →
                </Link>
              )}
              <nav className="space-y-1">
                {TABS.filter(t => t.id !== 'password' || user?.has_password !== false).map(({ id, label, icon: Icon }) => (
                  <button key={id} onClick={() => setActiveTab(id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors text-left ${activeTab === id ? 'bg-zinc-100 text-zinc-900' : 'text-zinc-500 hover:bg-zinc-50 hover:text-zinc-700'}`}>
                    <Icon size={15} />
                    {label}
                  </button>
                ))}
                <button onClick={logout} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-red-500 hover:bg-red-50 transition-colors">
                  <LogOut size={15} /> Logout
                </button>
              </nav>
            </div>
          </aside>

          {/* Content */}
          <div className="lg:col-span-3">
            {activeTab === 'profile' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                <h2 className="font-bold text-lg text-zinc-900 mb-6">Profile Information</h2>
                <div className="space-y-4 max-w-md">
                  <div>
                    <label className="text-sm font-medium text-zinc-700 mb-1.5 block">Full Name</label>
                    <input type="text" value={form.name}
                      onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                      className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-zinc-700 mb-1.5 block">Email</label>
                    <input type="email" value={form.email} disabled
                      onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
                      className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm bg-zinc-50 text-zinc-500 cursor-not-allowed" />
                    <p className="text-xs text-zinc-400 mt-1" data-testid="email-note">
                      {user?.has_password === false && user?.has_email
                        ? 'You sign in with this Google account. No password needed.'
                        : 'Email address cannot be changed.'}
                    </p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-zinc-700 mb-1.5 block">Phone</label>
                    <input type="tel" value={form.phone}
                      onChange={e => setForm(p => ({ ...p, phone: e.target.value }))}
                      className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                  </div>
                  <button onClick={handleSave} className="bg-black text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-zinc-800 transition-colors">
                    Save Changes
                  </button>
                  {saved && <p className="text-sm text-green-600 font-medium">✓ Profile updated</p>}
                </div>
              </div>
            )}

            {activeTab === 'orders' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                <h2 className="font-bold text-lg text-zinc-900 mb-4">My Orders</h2>
                <Link to="/orders" className="text-sm text-black font-semibold underline">View all orders →</Link>
              </div>
            )}

            {activeTab === 'wishlist' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                <h2 className="font-bold text-lg text-zinc-900 mb-4">Wishlist</h2>
                <p className="text-zinc-400 text-sm">Your wishlist is empty. <Link to="/shop" className="text-black underline">Browse products</Link></p>
              </div>
            )}

            {activeTab === 'saved' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                <h2 className="font-bold text-lg text-zinc-900 mb-4">Saved Designs</h2>
                <p className="text-zinc-400 text-sm">No saved designs yet. <Link to="/design-studio" className="text-black underline">Open Design Studio</Link></p>
              </div>
            )}

            {activeTab === 'addresses' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                <h2 className="font-bold text-lg text-zinc-900 mb-4">Saved Addresses</h2>
                <p className="text-zinc-400 text-sm">No saved addresses. Addresses are saved during checkout.</p>
              </div>
            )}

            {activeTab === 'notifications' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                <h2 className="font-bold text-lg text-zinc-900 mb-4">Notifications</h2>
                {notesError ? (
                  <p className="text-sm text-red-600">Could not load your notifications. Please try again.</p>
                ) : notes === null ? (
                  <p className="text-sm text-zinc-400">Loading...</p>
                ) : notes.length === 0 ? (
                  <p className="text-zinc-400 text-sm">No notifications yet. Updates about your orders will appear here.</p>
                ) : (
                  <div className="space-y-3" data-testid="notification-list">
                    {notes.map(n => (
                      <div key={n.id} className={`flex gap-3 p-3 rounded-xl ${n.is_read ? '' : 'bg-blue-50'}`}>
                        <div className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${n.is_read ? 'bg-zinc-200' : 'bg-blue-500'}`} />
                        <div className="min-w-0">
                          <p className={`text-sm ${n.is_read ? 'text-zinc-600' : 'text-zinc-900 font-medium'}`}>{n.title}</p>
                          {n.message && <p className="text-sm text-zinc-500 mt-0.5 break-words">{n.message}</p>}
                          <p className="text-xs text-zinc-400 mt-0.5">{timeAgo(n.created_at)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'password' && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                <h2 className="font-bold text-lg text-zinc-900 mb-6">Change Password</h2>
                <form onSubmit={handleChangePassword} className="space-y-4 max-w-md">
                  {pwError && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">
                      {pwError}
                    </div>
                  )}
                  {pwOk && (
                    <div className="p-3 bg-green-50 border border-green-200 rounded-xl text-sm text-green-700">
                      ✓ Password updated. All other sessions were signed out.
                    </div>
                  )}
                  <PasswordField
                    label="Current Password"
                    value={pw.current}
                    onChange={(v) => setPw(p => ({ ...p, current: v }))}
                    placeholder="Enter your current password"
                    autoComplete="current-password"
                  />
                  <PasswordField
                    label="New Password"
                    value={pw.next}
                    onChange={(v) => setPw(p => ({ ...p, next: v }))}
                    placeholder="At least 8 characters"
                    autoComplete="new-password"
                  />
                  <PasswordField
                    label="Confirm New Password"
                    value={pw.confirm}
                    onChange={(v) => setPw(p => ({ ...p, confirm: v }))}
                    placeholder="Re-enter the new password"
                    autoComplete="new-password"
                  />
                  <button
                    type="submit"
                    disabled={pwLoading || !pw.current || !pw.next || !pw.confirm}
                    className="bg-black text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-zinc-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {pwLoading ? 'Updating...' : 'Update Password'}
                  </button>
                </form>
              </div>
            )}

            {activeTab === 'privacy' && (
              <div className="space-y-6">
                <div className="bg-white rounded-2xl border border-zinc-100 p-6">
                  <h2 className="font-bold text-lg text-zinc-900 mb-2">Download your data</h2>
                  <p className="text-sm text-zinc-500 mb-4 max-w-xl">
                    Get a file with your profile, addresses, orders, reviews and notifications.
                  </p>
                  <button onClick={handleExport} disabled={exporting}
                    className="inline-flex items-center gap-2 bg-black text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-zinc-800 transition-colors disabled:opacity-40">
                    <Download size={15} /> {exporting ? 'Preparing...' : 'Download my data'}
                  </button>
                  {exportError && <p className="text-sm text-red-600 mt-3">{exportError}</p>}
                </div>

                <div className="bg-white rounded-2xl border border-red-100 p-6" data-testid="delete-account">
                  <h2 className="font-bold text-lg text-zinc-900 mb-2">Delete your account</h2>
                  {deleted ? (
                    <div className="p-3 bg-green-50 border border-green-200 rounded-xl text-sm text-green-700 max-w-xl">
                      Your account has been deleted. Signing you out...
                      <button onClick={finishDeletion} className="ml-2 underline font-semibold">Go to home</button>
                    </div>
                  ) : (
                    <form onSubmit={handleDelete} className="max-w-xl">
                      <p className="text-sm text-zinc-500 mb-2">This permanently removes your name, email, phone, addresses, cart, wishlist, reviews and notifications, and signs you out everywhere.</p>
                      <p className="text-sm text-zinc-500 mb-4">We keep your past orders and invoices for 8 years because tax law requires it. You can delete your account once all your orders are delivered or cancelled.</p>
                      <label htmlFor="confirm-delete" className="text-sm font-medium text-zinc-700 mb-1.5 block">Type DELETE to confirm</label>
                      <input id="confirm-delete" value={confirmWord} onChange={e => setConfirmWord(e.target.value)} autoComplete="off"
                        className="w-full max-w-xs px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500" />
                      {deleteError && <p className="text-sm text-red-600 mt-3">{deleteError}</p>}
                      <div>
                        <button type="submit" disabled={deleting || confirmWord.trim().toUpperCase() !== 'DELETE'}
                          className="mt-4 inline-flex items-center gap-2 bg-red-600 text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-red-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                          <Trash2 size={15} /> {deleting ? 'Deleting...' : 'Delete my account'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
