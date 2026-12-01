/**
 * True-to-scale flat garment drawing for the 2D editor and preview images.
 * Uses the same measurements (config/printArea.ts) as the print areas, so what
 * the customer sees on the shirt is where and how big it will be printed.
 */
import type { Layout, StudioView } from '../../config/printArea'

function shade(hex: string, amt: number) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v + amt * 255)))
  const r = ch((n >> 16) & 255), g = ch((n >> 8) & 255), b = ch(n & 255)
  return `rgb(${r},${g},${b})`
}
const isDark = (hex: string) => {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128
}

/** Neck drop (cm) from the high point of the shoulder to the neckline seam at the centre. */
function neckDrop(layout: Layout, view: StudioView) {
  const { kind, kids } = layout.spec
  if (view === 'back') return kind === 'hoodie' ? 3 : 2
  if (kind === 'polo') return kids ? 3 : 4
  if (kind === 'hoodie') return kids ? 5 : 6
  return kids ? 5 : 7.5
}

export function drawGarment(ctx: CanvasRenderingContext2D, layout: Layout, view: StudioView, colour: string) {
  const { spec, pxPerCm: s, centerX: cx, neckY } = layout
  const hps = neckY - neckDrop(layout, view) * s                       // high point shoulder
  const hem = hps + spec.length * s
  const halfChest = (spec.chest / 2) * s
  const halfShoulder = (spec.shoulder / 2) * s
  const halfNeck = (spec.neck / 2) * s
  const armhole = (spec.kids ? 17 : spec.kind === 'oversized' ? 27 : 24) * s
  const slope = (spec.kind === 'oversized' ? 3 : 4) * s
  const longSleeve = spec.kind === 'hoodie'
  const angle = ((longSleeve ? 72 : spec.kind === 'oversized' ? 42 : 35) * Math.PI) / 180
  const sleeveLen = spec.sleeve * s
  const opening = (longSleeve ? (spec.kids ? 8 : 10) : spec.kids ? 12 : spec.kind === 'oversized' ? 21 : 18) * s
  const line = isDark(colour) ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)'
  const seam = isDark(colour) ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.22)'

  const sleevePts = (dir: 1 | -1) => {
    const sh = { x: cx + dir * halfShoulder, y: hps + slope }
    // sleeve runs outward and down from the shoulder point
    const ux = Math.cos(angle) * dir, uy = Math.sin(angle)
    const outerTop = { x: sh.x + ux * sleeveLen, y: sh.y + uy * sleeveLen }
    // sleeve opening: perpendicular to the sleeve, towards its underside
    const px = -dir * Math.sin(angle), py = Math.cos(angle)
    const outerBottom = { x: outerTop.x + px * opening, y: outerTop.y + py * opening }
    const pit = { x: cx + dir * halfChest, y: hps + armhole }
    return { sh, outerTop, outerBottom, pit }
  }

  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // Front view: hood visible behind the neck (drawn first so the body overlaps it).
  if (spec.kind === 'hoodie' && view === 'front') {
    ctx.fillStyle = shade(colour, -0.06)
    ctx.beginPath()
    if (view === 'front') {
      ctx.ellipse(cx, hps - 2 * s, halfNeck * 1.45, 13 * s, 0, Math.PI, 0)
      ctx.lineTo(cx + halfNeck * 1.45, hps + 3 * s)
      ctx.lineTo(cx - halfNeck * 1.45, hps + 3 * s)
    }
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = line; ctx.lineWidth = 1.2; ctx.stroke()
  }

  // Body + sleeves silhouette
  const L = sleevePts(-1), R = sleevePts(1)
  ctx.fillStyle = colour
  ctx.strokeStyle = line
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(cx - halfNeck, hps)
  ctx.lineTo(L.sh.x, L.sh.y)
  ctx.lineTo(L.outerTop.x, L.outerTop.y)
  ctx.lineTo(L.outerBottom.x, L.outerBottom.y)
  ctx.lineTo(L.pit.x, L.pit.y)
  ctx.quadraticCurveTo(L.pit.x + 1.2 * s, (L.pit.y + hem) / 2, L.pit.x + 0.5 * s, hem)
  ctx.quadraticCurveTo(cx, hem + 1.2 * s, R.pit.x - 0.5 * s, hem)
  ctx.quadraticCurveTo(R.pit.x - 1.2 * s, (R.pit.y + hem) / 2, R.pit.x, R.pit.y)
  ctx.lineTo(R.outerBottom.x, R.outerBottom.y)
  ctx.lineTo(R.outerTop.x, R.outerTop.y)
  ctx.lineTo(R.sh.x, R.sh.y)
  ctx.lineTo(cx + halfNeck, hps)
  // neckline (front scoops down to the neck seam, back is shallow)
  ctx.quadraticCurveTo(cx + halfNeck * 0.9, neckY + (neckY - hps) * 0.15, cx, neckY)
  ctx.quadraticCurveTo(cx - halfNeck * 0.9, neckY + (neckY - hps) * 0.15, cx - halfNeck, hps)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // Subtle side shading for depth
  const grad = ctx.createLinearGradient(cx - halfChest, 0, cx + halfChest, 0)
  grad.addColorStop(0, 'rgba(0,0,0,0.07)'); grad.addColorStop(0.18, 'rgba(0,0,0,0)')
  grad.addColorStop(0.82, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,0.07)')
  ctx.fillStyle = grad
  ctx.fill()

  // Sleeve seams + hems / cuffs
  ctx.strokeStyle = seam
  ctx.lineWidth = 1
  for (const P of [L, R]) {
    ctx.beginPath(); ctx.moveTo(P.sh.x, P.sh.y); ctx.lineTo(P.pit.x, P.pit.y); ctx.stroke()
    const cuff = (longSleeve ? 6 : 2) * s
    const t = cuff / sleeveLen
    ctx.beginPath()
    ctx.moveTo(P.outerTop.x - (P.outerTop.x - P.sh.x) * t, P.outerTop.y - (P.outerTop.y - P.sh.y) * t)
    ctx.lineTo(P.outerBottom.x - (P.outerTop.x - P.sh.x) * t, P.outerBottom.y - (P.outerTop.y - P.sh.y) * t)
    ctx.stroke()
  }
  // Hem band
  const hemBand = (spec.kind === 'hoodie' ? 6 : 2) * s
  ctx.beginPath(); ctx.moveTo(cx - halfChest + 0.6 * s, hem - hemBand); ctx.lineTo(cx + halfChest - 0.6 * s, hem - hemBand); ctx.stroke()

  // Neck rib
  ctx.lineWidth = Math.max(1.5, 1.2 * s)
  ctx.strokeStyle = shade(colour, isDark(colour) ? 0.1 : -0.12)
  ctx.beginPath()
  ctx.moveTo(cx - halfNeck * 0.97, hps + 0.6 * s)
  ctx.quadraticCurveTo(cx - halfNeck * 0.85, neckY + (neckY - hps) * 0.1, cx, neckY - 0.4 * s)
  ctx.quadraticCurveTo(cx + halfNeck * 0.85, neckY + (neckY - hps) * 0.1, cx + halfNeck * 0.97, hps + 0.6 * s)
  ctx.stroke()

  // Back view: hood lies flat over the upper back (back print area starts below it).
  if (spec.kind === 'hoodie' && view === 'back') {
    const hw = halfNeck * 1.55, depth = (spec.kids ? 8 : 10.5) * s
    ctx.fillStyle = shade(colour, -0.05)
    ctx.strokeStyle = line; ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(cx - hw, hps + 0.5 * s)
    ctx.bezierCurveTo(cx - hw * 1.05, hps + depth * 0.7, cx - hw * 0.45, hps + depth, cx, hps + depth)
    ctx.bezierCurveTo(cx + hw * 0.45, hps + depth, cx + hw * 1.05, hps + depth * 0.7, cx + hw, hps + 0.5 * s)
    ctx.quadraticCurveTo(cx, hps - 1.5 * s, cx - hw, hps + 0.5 * s)
    ctx.closePath(); ctx.fill(); ctx.stroke()
    ctx.strokeStyle = seam; ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(cx, hps - 0.6 * s); ctx.lineTo(cx, hps + depth - 0.3 * s); ctx.stroke()
  }

  // Garment-specific details
  ctx.lineWidth = 1
  if (spec.kind === 'polo') {
    ctx.fillStyle = shade(colour, -0.05)
    ctx.strokeStyle = line
    if (view === 'front') {
      // collar points
      for (const dir of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(cx + dir * halfNeck, hps)
        ctx.lineTo(cx + dir * (halfNeck + 3.5 * s), hps + 7 * s)
        ctx.lineTo(cx + dir * 1.2 * s, neckY + 1 * s)
        ctx.closePath(); ctx.fill(); ctx.stroke()
      }
      // placket with 3 buttons (print area starts below it)
      const pw = (spec.kids ? 2.2 : 3) * s, pl = (spec.kids ? 10 : 15) * s
      ctx.fillStyle = shade(colour, -0.03)
      ctx.fillRect(cx - pw / 2, neckY, pw, pl); ctx.strokeRect(cx - pw / 2, neckY, pw, pl)
      ctx.fillStyle = '#f4f4f5'
      for (let i = 1; i <= 3; i++) { ctx.beginPath(); ctx.arc(cx, neckY + (pl * i) / 3.6, 0.55 * s, 0, Math.PI * 2); ctx.fill() }
    } else {
      ctx.fillRect(cx - halfNeck, hps - 2.5 * s, halfNeck * 2, 3 * s)
      ctx.strokeRect(cx - halfNeck, hps - 2.5 * s, halfNeck * 2, 3 * s)
    }
  }
  if (spec.kind === 'hoodie' && view === 'front') {
    // drawstrings
    ctx.strokeStyle = isDark(colour) ? '#e4e4e7' : '#52525b'
    ctx.lineWidth = Math.max(1.2, 0.35 * s)
    for (const dx of [-3, 3]) { ctx.beginPath(); ctx.moveTo(cx + dx * s, neckY - 1 * s); ctx.lineTo(cx + dx * 1.05 * s, neckY + 9 * s); ctx.stroke() }
    // kangaroo pocket (front print area ends above it)
    const pTop = hps + (spec.kids ? 30 : 42) * s, pBot = hem - (spec.kids ? 5 : 8) * s
    const wTop = (spec.kids ? 11 : 15) * s, wBot = (spec.kids ? 14 : 19) * s
    ctx.fillStyle = shade(colour, -0.04)
    ctx.strokeStyle = line; ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(cx - wTop, pTop); ctx.lineTo(cx + wTop, pTop)
    ctx.lineTo(cx + wBot, pBot - 6 * s); ctx.lineTo(cx + wBot, pBot)
    ctx.lineTo(cx - wBot, pBot); ctx.lineTo(cx - wBot, pBot - 6 * s)
    ctx.closePath(); ctx.fill(); ctx.stroke()
  }
  ctx.restore()
}
