import type { CanvasDesign, PrintDimensions } from '../types'
import { loadImage } from '../components/studio3d/printTexture'

/** Print-ready export: one transparent PNG per side, at real size, every layer in its exact place. */

export const PRINT_DPI = 300
const PX_PER_CM = PRINT_DPI / 2.54
// Browsers refuse canvases much larger than this; stay safely under it.
const MAX_PIXELS = 60_000_000

type Layer = Partial<CanvasDesign>
type Cm = NonNullable<CanvasDesign['print_cm']>

/** Size of the print sheet in cm: the saved print area, or (older orders) the extent of the layers. */
export function sheetCm(layers: Layer[], dims?: PrintDimensions | null) {
  if (dims?.area?.width && dims.area.height) return { width: dims.area.width, height: dims.area.height }
  let w = 0, h = 0
  for (const l of layers) if (l.print_cm) { w = Math.max(w, l.print_cm.x + l.print_cm.width); h = Math.max(h, l.print_cm.y + l.print_cm.height) }
  return { width: w, height: h }
}

export function canExportPrintFile(layers: Layer[]) {
  return layers.some(l => l.print_cm && ((l.type === 'image' && l.src) || (l.type === 'text' && l.text)))
}

// --- PNG DPI metadata (pHYs chunk) so RIP / print software reads the true size -------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
async function withDpi(png: Blob, dpi: number): Promise<Blob> {
  const src = new Uint8Array(await png.arrayBuffer())
  const ppm = Math.round(dpi / 0.0254)
  const chunk = new Uint8Array(21)
  const v = new DataView(chunk.buffer)
  v.setUint32(0, 9)
  chunk.set([0x70, 0x48, 0x59, 0x73], 4) // "pHYs"
  v.setUint32(8, ppm); v.setUint32(12, ppm); chunk[16] = 1 // unit: metre
  v.setUint32(17, crc32(chunk.subarray(4, 17)))
  const at = 33 // PNG signature (8) + IHDR chunk (25)
  const out = new Uint8Array(src.length + chunk.length)
  out.set(src.subarray(0, at)); out.set(chunk, at); out.set(src.subarray(at), at + chunk.length)
  return new Blob([out], { type: 'image/png' })
}

/**
 * Render a side to a transparent PNG at `dpi` (default 300), sized to the print area in cm.
 * Positions/sizes come from each layer's saved print_cm, so it matches the customer's design exactly.
 */
export async function renderPrintFile(layers: Layer[], dims?: PrintDimensions | null, dpi = PRINT_DPI) {
  const sheet = sheetCm(layers, dims)
  if (!sheet.width || !sheet.height) throw new Error('This side has no printable layers.')
  let ppcm = dpi / 2.54
  const pixels = sheet.width * ppcm * sheet.height * ppcm
  if (pixels > MAX_PIXELS) ppcm *= Math.sqrt(MAX_PIXELS / pixels)
  const realDpi = Math.round(ppcm * 2.54)

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(sheet.width * ppcm)
  canvas.height = Math.round(sheet.height * ppcm)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Your browser could not create the print canvas.')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  const missing: string[] = []
  for (const [i, l] of layers.entries()) {
    const cm = l.print_cm as Cm | undefined
    if (!cm) { missing.push(`layer ${i + 1} (no saved size)`); continue }
    const w = cm.width * ppcm, h = cm.height * ppcm
    ctx.save()
    ctx.translate((cm.x + cm.width / 2) * ppcm, (cm.y + cm.height / 2) * ppcm)
    ctx.rotate(((cm.rotation || 0) * Math.PI) / 180)
    if (l.type === 'image' && l.src) {
      try { ctx.drawImage(await loadImage(l.src), -w / 2, -h / 2, w, h) }
      catch { missing.push(`artwork ${i + 1} (image could not be loaded)`) }
    } else if (l.type === 'text' && l.text) {
      // Editor units → print pixels, using the layer's own box so text keeps its proportions.
      const k = l.width ? w / l.width : ppcm / 8
      const family = l.fontFamily || 'Inter'
      const font = `${l.fontWeight || 'normal'} ${(l.fontSize || 24) * k}px ${family}, sans-serif`
      try { await document.fonts.load(font, l.text) } catch { /* fall back to what is installed */ }
      ctx.font = font
      ctx.fillStyle = l.color || '#000000'
      ctx.textAlign = (l.textAlign as CanvasTextAlign) || 'center'
      ;(ctx as any).letterSpacing = `${(l.letterSpacing || 0) * k}px`
      ctx.textBaseline = 'middle'
      const tx = l.textAlign === 'left' ? -w / 2 + 4 * k : l.textAlign === 'right' ? w / 2 - 4 * k : 0
      ctx.fillText(l.text, tx, 0)
    }
    ctx.restore()
  }

  let blob: Blob | null
  try {
    blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'))
  } catch {
    throw new Error('An artwork image is hosted where the browser cannot read it. Download the artwork files individually.')
  }
  if (!blob) throw new Error('Could not create the PNG (file too large for this browser).')
  return {
    blob: await withDpi(blob, realDpi),
    widthPx: canvas.width, heightPx: canvas.height, dpi: realDpi,
    widthCm: sheet.width, heightCm: sheet.height, missing,
  }
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Download any URL (including data: URLs) as a named file; falls back to opening it. */
export async function saveUrl(url: string, filenameBase: string) {
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error(String(r.status))
    const blob = await r.blob()
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg')
    saveBlob(blob, `${filenameBase}.${ext}`)
  } catch {
    window.open(url, '_blank', 'noopener')
  }
}
