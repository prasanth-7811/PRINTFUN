import { useState } from 'react'
import { Ruler } from 'lucide-react'
import { Modal } from '../ui/index'
import { useStoreSettings } from '../../hooks/useStoreSettings'
import { waLink } from '../../utils/whatsapp'

interface Row { size: string; chest: number; length: number }

/** Rows for one product type and audience from the admin "Size chart" setting. */
export function sizeChartRows(chart: unknown, productType?: string | null, audience?: string | null): Row[] {
  if (typeof chart !== 'string' || !productType) return []
  const want = audience === 'kids' ? 'kids' : 'adults'
  return chart.split('\n').map(l => l.split(',').map(p => p.trim())).filter(p => p.length === 5
    && p[0].toLowerCase() === productType.toLowerCase() && p[1].toLowerCase() === want)
    .map(([, , size, chest, length]) => ({ size, chest: Number(chest), length: Number(length) }))
    .filter(r => r.size && Number.isFinite(r.chest) && Number.isFinite(r.length))
}

export default function SizeGuide({ productType, audience, productName }: { productType?: string | null; audience?: string | null; productName?: string }) {
  const [open, setOpen] = useState(false)
  const { data: settings } = useStoreSettings()
  const rows = sizeChartRows(settings?.size_chart, productType, audience)
  const who = audience === 'kids' ? 'Kids' : 'Adults'

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="size-guide-button"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-700 underline underline-offset-2 hover:text-black">
        <Ruler size={14} /> Size guide
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Size guide: ${productName || productType || 'this product'} (${who})`}>
        <div data-testid="size-guide">
          {rows.length > 0 ? (
            <table className="w-full text-sm mb-4">
              <thead>
                <tr className="text-left text-zinc-500 border-b border-zinc-100">
                  <th className="py-2 font-medium">Size</th>
                  <th className="py-2 font-medium">Chest width (cm)</th>
                  <th className="py-2 font-medium">Length (cm)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.size} className="border-b border-zinc-50">
                    <td className="py-2 font-semibold text-zinc-900">{r.size}</td>
                    <td className="py-2 text-zinc-700">{r.chest}</td>
                    <td className="py-2 text-zinc-700">{r.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-zinc-600 mb-4">
              Exact measurements for this product are being added. Message us and we'll send them before you order.{' '}
              <a href={waLink(`Hi PRINTHEAVEN, please share the size chart for ${productName || productType || 'this product'} (${who}).`)}
                target="_blank" rel="noreferrer" className="font-semibold underline">Ask on WhatsApp</a>
            </p>
          )}
          <h3 className="text-sm font-semibold text-zinc-900 mb-1">How to measure</h3>
          <ul className="text-sm text-zinc-600 list-disc pl-5 space-y-1">
            <li>Lay a T-shirt that fits you well flat on a table.</li>
            <li><b>Chest width:</b> measure straight across from armpit to armpit.</li>
            <li><b>Length:</b> measure from the highest point of the shoulder down to the hem.</li>
            <li>Compare with the chart and pick the closest size. Measurements can vary by about 1–2 cm.</li>
          </ul>
        </div>
      </Modal>
    </>
  )
}
