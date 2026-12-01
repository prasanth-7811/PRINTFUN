import { AlertTriangle, CheckCircle, Info } from 'lucide-react'

interface Props {
  /** Real printed size of the artwork, in centimetres. */
  widthCm: number
  heightCm: number
  originalWidth: number
  originalHeight: number
}

// Effective print resolution = image pixels / printed inches. 200+ DPI prints
// sharp; under ~120 DPI edges and photos look soft on fabric.
export default function QualityIndicator({ widthCm: wCm, heightCm: hCm, originalWidth, originalHeight }: Props) {
  if (!originalWidth || !originalHeight || !wCm || !hCm) return null

  const dpiX = originalWidth / (wCm / 2.54)
  const dpiY = originalHeight / (hCm / 2.54)
  const dpi = Math.min(dpiX, dpiY)

  const widthCm = wCm.toFixed(1)
  const heightCm = hCm.toFixed(1)

  let quality: 'high' | 'medium' | 'low'
  if (dpi >= 200) quality = 'high'
  else if (dpi >= 120) quality = 'medium'
  else quality = 'low'

  const config = {
    high: { icon: CheckCircle, color: 'text-green-600', bg: 'bg-green-50 border-green-200', label: 'High Quality', desc: 'Excellent print quality at this size.' },
    medium: { icon: Info, color: 'text-amber-600', bg: 'bg-amber-50 border-amber-200', label: 'Medium Quality', desc: 'Acceptable quality. Consider a larger file for best results.' },
    low: { icon: AlertTriangle, color: 'text-red-500', bg: 'bg-red-50 border-red-200', label: 'Low Quality', desc: 'Your design may appear blurry at this print size.' },
  }[quality]

  const Icon = config.icon

  return (
    <div className={`rounded-xl border p-3 ${config.bg}`}>
      <div className="flex items-center gap-2 mb-1">
        <Icon size={14} className={config.color} />
        <span className={`text-xs font-semibold ${config.color}`}>{config.label}</span>
        <span className="text-xs text-zinc-400 ml-auto">{Math.round(dpi)} DPI</span>
      </div>
      <p className="text-xs text-zinc-500">{config.desc}</p>
      <p className="text-xs text-zinc-400 mt-1">{widthCm} × {heightCm} cm</p>
    </div>
  )
}
