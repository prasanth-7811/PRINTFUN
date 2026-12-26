import type { CanvasDesign } from '../../types'
import { CANVAS_SIZE, type Layout, type Rect, type StudioView } from '../../config/printArea'
import { drawGarment, drawGarmentShading } from './garment2d'

const imageCache = new Map<string, Promise<HTMLImageElement>>()

export function loadImage(src: string): Promise<HTMLImageElement> {
  let p = imageCache.get(src)
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => resolve(img)
      img.onerror = () => { imageCache.delete(src); reject(new Error('image failed to load')) }
      img.src = src
    })
    imageCache.set(src, p)
  }
  return p
}

/** Draw designs exactly as the 2D editor does (same coordinates and rotation). */
async function drawDesigns(ctx: CanvasRenderingContext2D, designs: CanvasDesign[]) {
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  for (const d of designs) {
    ctx.save()
    ctx.translate(d.x + d.width / 2, d.y + d.height / 2)
    ctx.rotate((d.rotation * Math.PI) / 180)
    if (d.type === 'image' && d.src) {
      try {
        ctx.drawImage(await loadImage(d.src), -d.width / 2, -d.height / 2, d.width, d.height)
      } catch { /* missing image: leave blank rather than break the render */ }
    } else if (d.type === 'text' && d.text) {
      ctx.font = `${d.fontWeight || 'normal'} ${d.fontSize || 24}px ${d.fontFamily || 'Inter, sans-serif'}`
      ctx.fillStyle = d.color || '#000000'
      ctx.textAlign = (d.textAlign as CanvasTextAlign) || 'center'
      ;(ctx as any).letterSpacing = `${d.letterSpacing || 0}px`
      // Align inside the text box and centre vertically, so the printed text sits exactly in its box.
      ctx.textBaseline = 'middle'
      const tx = d.textAlign === 'left' ? -d.width / 2 + 4 : d.textAlign === 'right' ? d.width / 2 - 4 : 0
      ctx.fillText(d.text, tx, 0)
    }
    ctx.restore()
  }
}

/**
 * Render one print area (only) to a transparent canvas for the 3D decal.
 * The texture is ~1024 px wide whatever the garment, so artwork stays sharp.
 */
export async function renderPrintArea(
  designs: CanvasDesign[], area: Rect, showBoundary = false, boundaryColor = 'rgba(79,70,229,0.85)',
): Promise<HTMLCanvasElement> {
  const scale = 1024 / area.width
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(area.width * scale)
  canvas.height = Math.round(area.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.translate(-area.x, -area.y)
  // Clip so artwork is never shown outside the printable boundary.
  ctx.beginPath()
  ctx.rect(area.x, area.y, area.width, area.height)
  ctx.clip()
  await drawDesigns(ctx, designs)
  if (showBoundary) {
    ctx.setLineDash([6 / scale * 4, 5 / scale * 4])
    ctx.lineWidth = 6 / scale
    ctx.strokeStyle = boundaryColor
    ctx.strokeRect(area.x + 1 / scale, area.y + 1 / scale, area.width - 2 / scale, area.height - 2 / scale)
  }
  return canvas
}

/** Flat, true-to-scale 2D mock-up (garment + artwork), used as preview/fallback. */
export async function render2DPreview(designs: CanvasDesign[], colourHex: string, layout: Layout, view: StudioView, width = 600, trim?: string | null): Promise<string> {
  const { width: W, height: H } = CANVAS_SIZE
  const scale = width / W
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(W * scale)
  canvas.height = Math.round(H * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f4f4f5'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.scale(scale, scale)
  drawGarment(ctx, layout, view, colourHex, trim)
  await drawDesigns(ctx, designs)
  drawGarmentShading(ctx, layout, view, colourHex)
  return canvas.toDataURL('image/jpeg', 0.85)
}
