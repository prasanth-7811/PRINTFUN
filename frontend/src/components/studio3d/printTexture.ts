import type { CanvasDesign } from '../../types'
import { PRINT_AREA_PX, CANVAS_SIZE, type StudioView } from '../../config/printArea'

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
      ctx.fillText(d.text, 0, (d.fontSize || 24) / 3)
    }
    ctx.restore()
  }
}

/**
 * Render one side's printable area (only) to a transparent canvas.
 * `scale` multiplies the editor's pixel density for a sharper 3D texture.
 */
export async function renderPrintArea(
  designs: CanvasDesign[], view: StudioView, scale = 4, showBoundary = false,
): Promise<HTMLCanvasElement> {
  const area = PRINT_AREA_PX[view]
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
    ctx.setLineDash([6, 5])
    ctx.lineWidth = 1.5
    ctx.strokeStyle = 'rgba(99,102,241,0.85)'
    ctx.strokeRect(area.x + 1, area.y + 1, area.width - 2, area.height - 2)
  }
  return canvas
}

/** Flat 2D mock-up (garment silhouette + artwork), used as preview/fallback. */
export async function render2DPreview(designs: CanvasDesign[], colourHex: string, width = 600): Promise<string> {
  const { width: W, height: H } = CANVAS_SIZE
  const scale = width / W
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(W * scale)
  canvas.height = Math.round(H * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f4f4f5'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.scale(scale, scale)
  ctx.fillStyle = colourHex
  ctx.strokeStyle = '#d4d4d8'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(W * 0.22, H * 0.08)
  ctx.quadraticCurveTo(W * 0.5, H * 0.18, W * 0.78, H * 0.08)
  ctx.lineTo(W * 0.95, H * 0.22)
  ctx.lineTo(W * 0.78, H * 0.35)
  ctx.lineTo(W * 0.78, H * 0.92)
  ctx.lineTo(W * 0.22, H * 0.92)
  ctx.lineTo(W * 0.22, H * 0.35)
  ctx.lineTo(W * 0.05, H * 0.22)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  await drawDesigns(ctx, designs)
  return canvas.toDataURL('image/jpeg', 0.85)
}
