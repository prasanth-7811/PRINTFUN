import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Store, Tag, Truck, Plug, CheckCircle2, XCircle, Wallet } from 'lucide-react'
import api from '../../services/api'

type Settings = Record<string, string | number>

const TABS = [
  { id: 'charges', label: 'Charges & GST', icon: Tag },
  { id: 'delivery', label: 'Courier', icon: Truck },
  { id: 'payments', label: 'Payments (UPI)', icon: Wallet },
  { id: 'store', label: 'Store details', icon: Store },
  { id: 'integrations', label: 'Integrations', icon: Plug },
] as const

const PRINT_FIELDS = [
  { key: 'print_charge_logo_only', label: 'Logo only' },
  { key: 'print_charge_front_print', label: 'Front print' },
  { key: 'print_charge_back_print', label: 'Back print' },
  { key: 'print_charge_front_logo_back', label: 'Front logo + back print' },
  { key: 'print_charge_full_front_back', label: 'Full front + full back print' },
]
const STORE_FIELDS = [
  { key: 'store_name', label: 'Store name', type: 'text' },
  { key: 'support_email', label: 'Support email', type: 'email' },
  { key: 'support_phone', label: 'Support phone', type: 'tel' },
  { key: 'whatsapp_number', label: 'WhatsApp number', type: 'tel' },
  { key: 'store_address', label: 'Address', type: 'text' },
  { key: 'instagram_url', label: 'Instagram URL', type: 'url' },
  { key: 'facebook_url', label: 'Facebook URL', type: 'url' },
  { key: 'youtube_url', label: 'YouTube URL', type: 'url' },
]
const EDITABLE = [...PRINT_FIELDS.map(f => f.key), 'delivery_base', 'delivery_kids_round_neck', 'gst_percent',
  ...STORE_FIELDS.map(f => f.key), 'upi_id', 'upi_payee_name', 'upi_enabled', 'size_chart']

interface Integrations {
  payments: { enabled: boolean; mode: 'test' | 'live' | null; webhook_configured: boolean }
  email: { enabled: boolean; provider: string | null; from: string; admin_notify_email: string }
  storage: { enabled: boolean; bucket: string | null }
  whatsapp: {
    enabled: boolean; customers: boolean; admin: boolean; provider: 'meta' | 'twilio' | null
    templates: boolean; callmebot: boolean; alert_phone: string | null
  }
  environment: string
}

function Status({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="flex items-start gap-3 p-4 rounded-xl border border-zinc-100">
      {ok ? <CheckCircle2 size={18} className="text-green-600 shrink-0 mt-0.5" /> : <XCircle size={18} className="text-red-500 shrink-0 mt-0.5" />}
      <div>
        <p className="text-sm font-semibold text-zinc-900">{label} <span className={`ml-1 text-xs font-medium ${ok ? 'text-green-600' : 'text-red-500'}`}>{ok ? 'Configured' : 'Not configured'}</span></p>
        <p className="text-xs text-zinc-500 mt-0.5">{detail}</p>
      </div>
    </div>
  )
}

/** Sends a real test alert to the admin email(s) and WhatsApp number(s) and shows what each provider reported. */
function TestAlert() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ email: string[]; whatsapp: string[] } | null>(null)
  const [error, setError] = useState('')
  const run = async () => {
    setBusy(true); setError(''); setResult(null)
    try { setResult((await api.post('/admin/notifications/test')).data) }
    catch (err: any) { setError(err?.response?.data?.message || 'Could not send the test alert.') }
    finally { setBusy(false) }
  }
  const tone = (s: string) => (/failed/i.test(s) ? 'text-red-600' : /dev/.test(s) ? 'text-amber-600' : 'text-green-700')
  return (
    <div className="p-4 rounded-xl border border-zinc-100 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-zinc-900">Test order alerts</p>
          <p className="text-xs text-zinc-500">Sends a test message to your admin email and WhatsApp right now.</p>
        </div>
        <button onClick={run} disabled={busy}
          className="shrink-0 bg-black text-white px-4 py-2 rounded-xl text-xs font-semibold hover:bg-zinc-800 disabled:opacity-50">
          {busy ? 'Sending…' : 'Send test alert'}
        </button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {result && (
        <ul className="text-xs space-y-0.5" role="status">
          {result.email.map(s => <li key={'e' + s} className={tone(s)}>Email · {s}</li>)}
          {result.whatsapp.map(s => <li key={'w' + s} className={tone(s)}>WhatsApp · {s}</li>)}
          {[...result.email, ...result.whatsapp].some(s => /dev/.test(s)) &&
            <li className="text-amber-600">"dev" = no provider configured, so nothing was delivered.</li>}
        </ul>
      )}
    </div>
  )
}

export default function AdminSettingsPage() {
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('charges')
  const [form, setForm] = useState<Settings>({})
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  const settingsQ = useQuery({ queryKey: ['store-settings'], queryFn: async () => (await api.get('/admin/settings')).data as Settings })
  const integrationsQ = useQuery({ queryKey: ['admin-integrations'], queryFn: async () => (await api.get('/admin/integrations')).data as Integrations })

  useEffect(() => {
    if (settingsQ.data) {
      const picked: Settings = {}
      for (const k of EDITABLE) picked[k] = settingsQ.data[k] ?? ''
      setForm(picked)
    }
  }, [settingsQ.data])

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))

  const save = async () => {
    setSaving(true)
    setMsg(null)
    // Send only fields that have a value, so empty inputs never wipe a setting.
    const payload: Settings = {}
    for (const k of EDITABLE) if (form[k] !== '' && form[k] !== undefined) payload[k] = form[k]
    try {
      await api.put('/admin/settings', payload)
      await queryClient.invalidateQueries({ queryKey: ['store-settings'] })
      setMsg({ ok: true, text: 'Saved. Customers see the new values immediately.' })
    } catch (err: any) {
      setMsg({ ok: false, text: err?.response?.data?.message || 'Could not save settings.' })
    } finally {
      setSaving(false)
    }
  }

  if (settingsQ.isLoading) return <div className="h-64 bg-zinc-100 rounded-2xl animate-pulse" />
  if (settingsQ.isError) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-sm text-red-700">
        Could not load settings, so editing is disabled to avoid overwriting them.
        <button onClick={() => settingsQ.refetch()} className="ml-2 underline font-semibold">Retry</button>
      </div>
    )
  }

  const money = (key: string, label: string, hint?: string) => (
    <div key={key}>
      <label htmlFor={key} className="text-sm font-medium text-zinc-700 mb-1.5 block">{label}</label>
      <div className="flex items-center gap-2">
        <span className="text-sm text-zinc-400">₹</span>
        <input id={key} type="number" min={0} step="1" value={form[key] ?? ''} onChange={e => set(key, e.target.value)}
          className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
      </div>
      {hint && <p className="text-xs text-zinc-400 mt-1">{hint}</p>}
    </div>
  )
  const i = integrationsQ.data

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-zinc-900">Settings</h1>
        <p className="text-sm text-zinc-400 mt-1">Every value here is used live by cart, checkout and the design studio.</p>
      </div>

      <div className="flex flex-wrap gap-2 bg-zinc-50 rounded-2xl p-1" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${tab === id ? 'bg-white text-black shadow-sm' : 'text-zinc-500 hover:text-zinc-700'}`}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-zinc-100 p-6 space-y-6">
        {tab === 'charges' && (
          <>
            <div>
              <h2 className="font-bold text-zinc-900">Printing charges (per garment)</h2>
              <div className="grid sm:grid-cols-2 gap-4 mt-4">{PRINT_FIELDS.map(f => money(f.key, f.label))}</div>
            </div>
            <div>
              <h2 className="font-bold text-zinc-900">GST</h2>
              <div className="max-w-xs mt-4">
                <label htmlFor="gst_percent" className="text-sm font-medium text-zinc-700 mb-1.5 block">GST rate (%)</label>
                <input id="gst_percent" type="number" min={0} max={28} step="0.01" value={form.gst_percent ?? ''} onChange={e => set('gst_percent', e.target.value)}
                  className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                <p className="text-xs text-zinc-400 mt-1">Added on top of (goods − discount + courier). Leave at 0 if your prices already include GST.</p>
              </div>
            </div>
            <p className="text-sm text-zinc-500 bg-zinc-50 rounded-xl p-3">
              Garment prices are set per product option on the <Link to="/admin/products" className="underline font-medium">Products</Link> page.
            </p>
          </>
        )}

        {tab === 'delivery' && (
          <div className="grid sm:grid-cols-2 gap-4">
            {money('delivery_base', 'Courier charge (per cart line)', 'Applied to every product line unless a rule below applies.')}
            {money('delivery_kids_round_neck', 'Courier charge: Kids Round Neck')}
          </div>
        )}

        {tab === 'payments' && (
          <div className="space-y-5">
            <div>
              <h2 className="font-bold text-zinc-900">Direct UPI payments (free)</h2>
              <p className="text-sm text-zinc-500 mt-1">Customers pay straight to your UPI ID with a QR code or their UPI app. No gateway, no fees. They enter the 12-digit UPI reference; you check your bank app and click <b>Received, mark paid</b> on the order. You get an email and WhatsApp alert for every payment to verify.</p>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="upi_id" className="text-sm font-medium text-zinc-700 mb-1.5 block">Your UPI ID</label>
                <input id="upi_id" value={form.upi_id ?? ''} onChange={e => set('upi_id', e.target.value.trim())} placeholder="e.g. printheaven@okaxis"
                  className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-black" />
                <p className="text-xs text-zinc-400 mt-1">Use a business / merchant UPI ID if you have one (no daily limits on receiving).</p>
              </div>
              <div>
                <label htmlFor="upi_payee_name" className="text-sm font-medium text-zinc-700 mb-1.5 block">Name shown to customers</label>
                <input id="upi_payee_name" value={form.upi_payee_name ?? ''} onChange={e => set('upi_payee_name', e.target.value)} placeholder="PRINTHEAVEN"
                  className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                <p className="text-xs text-zinc-400 mt-1">Should match the name on the bank account, so customers trust it.</p>
              </div>
            </div>
            <label className="flex items-center gap-3 text-sm text-zinc-700">
              <input type="checkbox" className="w-4 h-4 accent-black" checked={String(form.upi_enabled ?? 'true') !== 'false'}
                onChange={e => set('upi_enabled', e.target.checked ? 'true' : 'false')} />
              Offer UPI at checkout
            </label>
          </div>
        )}

        {tab === 'store' && (
          <div className="grid sm:grid-cols-2 gap-4">
            {STORE_FIELDS.map(f => (
              <div key={f.key}>
                <label htmlFor={f.key} className="text-sm font-medium text-zinc-700 mb-1.5 block">{f.label}</label>
                <input id={f.key} type={f.type} value={form[f.key] ?? ''} onChange={e => set(f.key, e.target.value)}
                  className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
              </div>
            ))}
            <div className="sm:col-span-2">
              <label htmlFor="size_chart" className="text-sm font-medium text-zinc-700 mb-1.5 block">Size chart</label>
              <textarea id="size_chart" rows={8} value={form.size_chart ?? ''} onChange={e => set('size_chart', e.target.value)}
                placeholder={'Round Neck, Adults, M, 52, 71\nRound Neck, Kids, 8-9Y, 38, 50'}
                className="w-full px-4 py-2.5 border border-zinc-200 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-black" />
              <p className="text-xs text-zinc-500 mt-1">
                One size per line: product type (Round Neck, Polo, Oversized or Hoodies), Adults or Kids, size, chest width in cm (measured flat, armpit to armpit), length in cm (shoulder to hem).
                Customers see it as the Size guide on product pages and in the Design Studio.
              </p>
            </div>
          </div>
        )}

        {tab === 'integrations' && (
          integrationsQ.isLoading ? <div className="h-40 bg-zinc-100 rounded-xl animate-pulse" /> : !i ? (
            <p className="text-sm text-red-600">Could not load integration status.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-zinc-500">These are configured with environment variables on the server (never in this panel), so secrets are never shown or stored in the browser.</p>
              <Status ok={i.payments.enabled} label="Razorpay payments"
                detail={i.payments.enabled
                  ? `${i.payments.mode === 'live' ? 'LIVE mode, real money.' : 'TEST mode, no real money.'} Webhook ${i.payments.webhook_configured ? 'configured' : 'NOT configured (set RAZORPAY_WEBHOOK_SECRET)'}.`
                  : 'Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET. Until then orders are placed with payment pending.'} />
              <Status ok={i.email.enabled} label="Email (OTP, order emails)"
                detail={i.email.enabled ? `Provider: ${i.email.provider}. From: ${i.email.from}. Admin alerts to ${i.email.admin_notify_email}.` : 'Set RESEND_API_KEY and a verified MAIL_FROM address.'} />
              <Status ok={i.storage.enabled} label="Cloud file storage"
                detail={i.storage.enabled ? `Bucket: ${i.storage.bucket}` : 'Set the AWS_S3_* variables. Until then artwork is saved inside the order record.'} />
              <Status ok={i.whatsapp.admin} label="WhatsApp alerts to you (admin)"
                detail={i.whatsapp.admin
                  ? `New orders, payments, cancellations and design-change requests go to ${i.whatsapp.alert_phone} via ${i.whatsapp.callmebot ? 'CallMeBot' : i.whatsapp.provider}.`
                  : `Set CALLMEBOT_APIKEY (free) or WhatsApp Business API keys. Alert number: ${i.whatsapp.alert_phone || 'ORDER_ALERT_PHONE not set'}.`} />
              <Status ok={i.whatsapp.customers} label="WhatsApp updates to customers"
                detail={i.whatsapp.customers
                  ? `Order received + every status change (confirmed, printing, packed, shipped, delivered…) via ${i.whatsapp.provider}${i.whatsapp.templates ? ' using approved templates' : '. Templates NOT enabled: messages only reach customers who messaged you in the last 24 h'}.`
                  : 'Needs the WhatsApp Business API (Meta Cloud API or Twilio) with approved templates. Customers still get every update by email.'} />
              <TestAlert />
              <p className="text-xs text-zinc-400">Environment: {i.environment}</p>
            </div>
          )
        )}

        {tab !== 'integrations' && (
          <div className="flex items-center gap-3 pt-2 border-t border-zinc-100">
            <button onClick={save} disabled={saving}
              className="bg-black text-white px-6 py-2.5 rounded-xl text-sm font-semibold hover:bg-zinc-800 disabled:opacity-50">
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            {msg && <p className={`text-sm ${msg.ok ? 'text-green-600' : 'text-red-600'}`} role="status">{msg.text}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
