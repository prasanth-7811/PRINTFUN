/**
 * True-to-scale garment drawing for the 2D editor and preview images.
 * Uses the same measurements (config/printArea.ts) as the print areas, so what
 * the customer sees on the shirt is where and how big it will be printed.
 *
 * Painted like a product photo: soft studio light, fabric folds and texture,
 * ribbed collar / cuffs, stitched hems. Only the look is drawn here; sizes and
 * positions come from the layout and must not change.
 */
import type { Layout, StudioView } from '../../config/printArea'

type Pt = { x: number; y: number }

function rgb(hex: string) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function shade(hex: string, amt: number) {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v + amt * 255)))
  const [r, g, b] = rgb(hex)
  return `rgb(${ch(r)},${ch(g)},${ch(b)})`
}
const isDark = (hex: string) => {
  const [r, g, b] = rgb(hex)
  return r * 0.299 + g * 0.587 + b * 0.114 < 128
}
const black = (a: number) => `rgba(0,0,0,${a})`
const white = (a: number) => `rgba(255,255,255,${a})`
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const quad = (a: Pt, c: Pt, b: Pt, t: number): Pt => ({
  x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
  y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
})

/** Neck drop (cm) from the high point of the shoulder to the neckline seam at the centre. */
function neckDrop(layout: Layout, view: StudioView) {
  const { kind, kids } = layout.spec
  if (view === 'back') return kind === 'hoodie' ? 3 : 2
  if (kind === 'polo') return kids ? 3 : 4
  if (kind === 'hoodie') return kids ? 5 : 6
  return kids ? 5 : 7.5
}

/** All the key points of the garment for this layout and side. */
function geometry(layout: Layout, view: StudioView) {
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

  const sleeve = (dir: 1 | -1) => {
    const sh = { x: cx + dir * halfShoulder, y: hps + slope }
    const u = { x: Math.cos(angle) * dir, y: Math.sin(angle) }          // along the sleeve
    const p = { x: -dir * Math.sin(angle), y: Math.cos(angle) }        // across, towards the underside
    const outerTop = { x: sh.x + u.x * sleeveLen, y: sh.y + u.y * sleeveLen }
    const outerBottom = { x: outerTop.x + p.x * opening, y: outerTop.y + p.y * opening }
    const pit = { x: cx + dir * halfChest, y: hps + armhole }
    return { dir, sh, outerTop, outerBottom, pit, u, p }
  }
  const neckL = { x: cx - halfNeck, y: hps }, neckR = { x: cx + halfNeck, y: hps }
  const neckMid = { x: cx, y: neckY }
  const neckCtl = (dir: 1 | -1) => ({ x: cx + dir * halfNeck * 0.9, y: neckY + (neckY - hps) * 0.15 })
  return {
    spec, s, cx, neckY, hps, hem, halfChest, halfNeck, slope, longSleeve, sleeveLen, opening,
    L: sleeve(-1), R: sleeve(1), neckL, neckR, neckMid, neckCtl,
  }
}
type Geo = ReturnType<typeof geometry>

/** Garment outline (body + sleeves, neckline cut out). */
function silhouette(g: Geo) {
  const { s, cx, hps, hem, slope, L, R, neckL, neckR, neckMid, neckCtl } = g
  const P = new Path2D()
  const side = (S: Geo['L'], reverse: boolean) => {
    const shoulderCtl = { x: (cx + S.dir * g.halfNeck + S.sh.x) / 2, y: hps + slope * 0.3 }
    const topCtl = { x: (S.sh.x + S.outerTop.x) / 2 - S.p.x * 0.8 * s, y: (S.sh.y + S.outerTop.y) / 2 - S.p.y * 0.8 * s }
    const openCtl = { x: (S.outerTop.x + S.outerBottom.x) / 2 + S.u.x * 0.5 * s, y: (S.outerTop.y + S.outerBottom.y) / 2 + S.u.y * 0.5 * s }
    const underCtl = { x: (S.outerBottom.x + S.pit.x) / 2 + S.p.x * 0.8 * s, y: (S.outerBottom.y + S.pit.y) / 2 + S.p.y * 0.8 * s }
    const sideCtl = { x: S.pit.x - S.dir * 1.2 * s, y: (S.pit.y + hem) / 2 }
    const hemPt = { x: S.pit.x - S.dir * 0.5 * s, y: hem }
    const segs: [Pt, Pt][] = [
      [shoulderCtl, S.sh], [topCtl, S.outerTop], [openCtl, S.outerBottom], [underCtl, S.pit], [sideCtl, hemPt],
    ]
    if (!reverse) { for (const [c, p] of segs) P.quadraticCurveTo(c.x, c.y, p.x, p.y); return }
    // walk the same curves backwards (quadratics are symmetric in their control point)
    const pts = [S.dir === 1 ? neckR : neckL, ...segs.map(x => x[1])]
    for (let i = segs.length - 1; i >= 0; i--) P.quadraticCurveTo(segs[i][0].x, segs[i][0].y, pts[i].x, pts[i].y)
  }
  P.moveTo(neckL.x, neckL.y)
  side(L, false)
  P.quadraticCurveTo(cx, hem + 1.2 * s, R.pit.x - 0.5 * s, hem)
  side(R, true)
  const cr = neckCtl(1), cl = neckCtl(-1)
  P.quadraticCurveTo(cr.x, cr.y, neckMid.x, neckMid.y)
  P.quadraticCurveTo(cl.x, cl.y, neckL.x, neckL.y)
  P.closePath()
  return P
}

/** A blurred stroke (fold shadow / highlight) that works in every browser (no ctx.filter). */
function soft(ctx: CanvasRenderingContext2D, draw: (c: CanvasRenderingContext2D) => void, width: number, color: string, blur: number) {
  const k = ctx.getTransform().a || 1
  const OFF = 5000
  ctx.save()
  ctx.shadowColor = color
  ctx.shadowBlur = blur * k
  ctx.shadowOffsetX = OFF * k
  ctx.translate(-OFF, 0)
  ctx.strokeStyle = '#000'
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.beginPath(); draw(ctx); ctx.stroke()
  ctx.restore()
}

let noise: HTMLCanvasElement | null = null
function fabricNoise() {
  if (noise || typeof document === 'undefined') return noise
  noise = document.createElement('canvas')
  noise.width = noise.height = 96
  const c = noise.getContext('2d')!
  const img = c.createImageData(96, 96)
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rnd() > 0.5 ? 255 : 0
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = Math.round(rnd() * 70)
  }
  c.putImageData(img, 0, 0)
  // faint knit lines
  c.fillStyle = 'rgba(0,0,0,0.18)'
  for (let x = 0; x < 96; x += 3) c.fillRect(x, 0, 1, 96)
  return noise
}

/** Light, folds and shading over the whole garment. ``strength`` < 1 for the overlay on printed artwork. */
function lighting(ctx: CanvasRenderingContext2D, g: Geo, colour: string, strength = 1) {
  const { s, cx, hps, hem, halfChest, L, R } = g
  const D = isDark(colour)
  const sh = (D ? 0.6 : 0.3) * strength, hi = (D ? 0.13 : 0.45) * strength

  // top-to-bottom studio light
  const v = ctx.createLinearGradient(0, hps, 0, hem)
  v.addColorStop(0, white(hi * 0.5)); v.addColorStop(0.45, white(0)); v.addColorStop(1, black(sh * 0.35))
  ctx.fillStyle = v; ctx.fillRect(cx - halfChest * 3, hps - 30 * s, halfChest * 6, hem - hps + 40 * s)
  // soft highlight on the chest
  const r = ctx.createRadialGradient(cx - 4 * s, hps + 16 * s, 0, cx, hps + 18 * s, halfChest * 1.25)
  r.addColorStop(0, white(hi * 0.9)); r.addColorStop(1, white(0))
  ctx.fillStyle = r; ctx.fillRect(cx - halfChest * 3, hps - 30 * s, halfChest * 6, hem - hps + 40 * s)
  // body edges turn away from the light
  const h = ctx.createLinearGradient(cx - halfChest, 0, cx + halfChest, 0)
  h.addColorStop(0, black(sh * 0.55)); h.addColorStop(0.2, black(0)); h.addColorStop(0.8, black(0)); h.addColorStop(1, black(sh * 0.6))
  ctx.fillStyle = h; ctx.fillRect(cx - halfChest * 3, hps - 30 * s, halfChest * 6, hem - hps + 40 * s)

  // folds: armpit drag lines, sleeve creases, a few ripples above the hem
  for (const P of [L, R]) {
    const d = P.dir
    const a = { x: P.pit.x - d * 0.5 * s, y: P.pit.y + 0.5 * s }
    const b = { x: P.pit.x - d * 9 * s, y: P.pit.y + 13 * s }
    const c = { x: P.pit.x - d * 2 * s, y: P.pit.y + 8 * s }
    soft(ctx, k => { k.moveTo(a.x, a.y); k.quadraticCurveTo(c.x, c.y, b.x, b.y) }, 1.6 * s, black(sh * 0.9), 3 * s)
    soft(ctx, k => { k.moveTo(a.x - d * 1.2 * s, a.y + 0.6 * s); k.quadraticCurveTo(c.x - d * 1.4 * s, c.y, b.x - d * 1.2 * s, b.y + 0.3 * s) }, 1.1 * s, white(hi * 0.8), 3 * s)
    const b2 = { x: P.pit.x - d * 6 * s, y: P.pit.y + 22 * s }
    soft(ctx, k => { k.moveTo(P.pit.x - d * 0.6 * s, P.pit.y + 9 * s); k.quadraticCurveTo(P.pit.x - d * 2 * s, P.pit.y + 17 * s, b2.x, b2.y) }, 1.2 * s, black(sh * 0.55), 3.5 * s)
    // sleeve crease
    const m1 = lerp(P.sh, P.outerTop, 0.25), m2 = lerp(P.pit, P.outerBottom, 0.55)
    soft(ctx, k => { k.moveTo(m1.x + P.p.x * 2 * s, m1.y + P.p.y * 2 * s); k.quadraticCurveTo((m1.x + m2.x) / 2 + P.u.x * 2 * s, (m1.y + m2.y) / 2 + P.u.y * 2 * s, m2.x - P.p.x * 1.5 * s, m2.y - P.p.y * 1.5 * s) }, 1.3 * s, black(sh * 0.6), 3.5 * s)
    if (g.longSleeve) {
      for (const t of [0.45, 0.62]) {
        const e1 = lerp(P.sh, P.outerTop, t), e2 = lerp(P.pit, P.outerBottom, t + 0.05)
        soft(ctx, k => { k.moveTo(e1.x + P.p.x * 1 * s, e1.y + P.p.y * 1 * s); k.quadraticCurveTo((e1.x + e2.x) / 2 + P.u.x * 3 * s, (e1.y + e2.y) / 2 + P.u.y * 3 * s, e2.x - P.p.x * 1 * s, e2.y - P.p.y * 1 * s) }, 1.2 * s, black(sh * 0.7), 3 * s)
      }
    }
    // shadow under the sleeve where it meets the body
    soft(ctx, k => { k.moveTo(P.pit.x + d * 0.5 * s, P.pit.y - 0.5 * s); k.lineTo(lerp(P.pit, P.outerBottom, 0.35).x, lerp(P.pit, P.outerBottom, 0.35).y) }, 1.4 * s, black(sh * 0.8), 2.5 * s)
  }
  for (const [x0, x1, y] of [[-0.75, -0.2, 6], [0.1, 0.7, 7.5], [-0.4, 0.25, 11]] as const) {
    const y0 = hem - y * s
    soft(ctx, k => { k.moveTo(cx + x0 * halfChest, y0); k.quadraticCurveTo(cx + (x0 + x1) / 2 * halfChest, y0 + 2.2 * s, cx + x1 * halfChest, y0 - 0.5 * s) }, 1.2 * s, black(sh * 0.45), 3.5 * s)
    soft(ctx, k => { k.moveTo(cx + x0 * halfChest, y0 - 1.3 * s); k.quadraticCurveTo(cx + (x0 + x1) / 2 * halfChest, y0 + 0.9 * s, cx + x1 * halfChest, y0 - 1.8 * s) }, 1 * s, white(hi * 0.6), 3 * s)
  }
}

function dashed(ctx: CanvasRenderingContext2D, s: number, color: string, draw: (c: CanvasRenderingContext2D) => void) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(0.6, 0.12 * s)
  ctx.setLineDash([0.55 * s, 0.4 * s])
  ctx.beginPath(); draw(ctx); ctx.stroke()
  ctx.restore()
}

/** Ribbed band between two curves (sampled), e.g. a collar. */
function ribs(ctx: CanvasRenderingContext2D, a: (t: number) => Pt, b: (t: number) => Pt, n: number, color: string) {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 0.6
  ctx.beginPath()
  for (let i = 1; i < n; i++) { const t = i / n, p = a(t), q = b(t); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y) }
  ctx.stroke(); ctx.restore()
}

const HEX_RE = /^#[0-9a-f]{6}$/i

/**
 * ``trim``: optional contrast colour for the collar rib, sleeve cuffs (and hoodie
 * cuffs, waistband and drawstrings), e.g. a black tee with a lime collar.
 */
export function drawGarment(ctx: CanvasRenderingContext2D, layout: Layout, view: StudioView, colour: string, trim?: string | null) {
  const g = geometry(layout, view)
  const { spec, s, cx, neckY, hps, hem, halfChest, halfNeck, L, R, neckL, neckR, neckMid, neckCtl } = g
  const D = isDark(colour)
  const edge = D ? white(0.1) : black(0.16)
  const stitch = D ? white(0.22) : black(0.2)
  const rib = shade(colour, D ? 0.04 : -0.05)
  const inside = shade(colour, D ? -0.12 : -0.3)
  const body = silhouette(g)
  const crew = spec.kind !== 'polo' && spec.kind !== 'hoodie'
  const tr = trim && HEX_RE.test(trim) ? trim : null
  const ribFill = tr || rib
  const ribLine = isDark(ribFill) ? white(0.08) : black(0.09)

  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // Hoodie front: the hood stands behind the neck; its lining shows through the neckline.
  if (spec.kind === 'hoodie' && view === 'front') {
    const hw = halfNeck * 1.45, hh = 13 * s
    ctx.save()
    ctx.shadowColor = black(0.25); ctx.shadowBlur = 10 * s * (ctx.getTransform().a || 1)
    ctx.fillStyle = shade(colour, D ? 0.02 : -0.04)
    ctx.beginPath()
    ctx.ellipse(cx, hps - 2 * s, hw, hh, 0, Math.PI, 0)
    ctx.lineTo(cx + hw, hps + 3 * s); ctx.lineTo(cx - hw, hps + 3 * s)
    ctx.closePath(); ctx.fill()
    ctx.restore()
    const hg = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0)
    hg.addColorStop(0, black(D ? 0.4 : 0.14)); hg.addColorStop(0.35, black(0)); hg.addColorStop(0.75, black(0)); hg.addColorStop(1, black(D ? 0.45 : 0.16))
    ctx.fillStyle = hg; ctx.fill()
    ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke()
    // seam down the middle of the hood
    dashed(ctx, s, stitch, c => { c.moveTo(cx, hps - 2 * s - hh + 1 * s); c.lineTo(cx, hps - 4 * s) })
    // lining seen through the neck
    ctx.fillStyle = inside
    ctx.beginPath(); ctx.ellipse(cx, hps + 2 * s, halfNeck * 1.02, 8 * s, 0, Math.PI, 0); ctx.lineTo(cx + halfNeck, neckY + 2 * s); ctx.lineTo(cx - halfNeck, neckY + 2 * s); ctx.closePath(); ctx.fill()
  }

  // Crew neck: the inside of the back neck and its rib show above the front neckline.
  if (crew) {
    const backDrop = view === 'front' ? 2 * s : (neckY - hps) * 0.35
    const top = new Path2D()
    top.moveTo(neckL.x, neckL.y)
    top.quadraticCurveTo(cx, view === 'front' ? hps + backDrop * 2 : hps - 1.4 * s, neckR.x, neckR.y)
    const cr = neckCtl(1), cl = neckCtl(-1)
    top.quadraticCurveTo(cr.x, cr.y, neckMid.x, neckMid.y)
    top.quadraticCurveTo(cl.x, cl.y, neckL.x, neckL.y)
    top.closePath()
    const ig = ctx.createLinearGradient(0, hps, 0, neckY)
    if (view === 'front') { ig.addColorStop(0, shade(colour, D ? -0.04 : -0.18)); ig.addColorStop(1, inside) } else { ig.addColorStop(0, ribFill); ig.addColorStop(0.7, tr ? shade(tr, -0.15) : inside); ig.addColorStop(1, inside) }
    ctx.fillStyle = ig; ctx.fill(top)
    if (view === 'front') {
      // back neck rib (seen from inside) + neck tape
      const w = 1.5 * s
      const outer = (t: number) => quad(neckL, { x: cx, y: hps + backDrop * 2 }, neckR, t)
      const inner = (t: number) => quad({ x: neckL.x + 0.5 * s, y: neckL.y + w }, { x: cx, y: hps + backDrop * 2 + w }, { x: neckR.x - 0.5 * s, y: neckR.y + w }, t)
      ctx.fillStyle = ribFill
      ctx.beginPath(); ctx.moveTo(neckL.x, neckL.y); ctx.quadraticCurveTo(cx, hps + backDrop * 2, neckR.x, neckR.y)
      ctx.lineTo(neckR.x - 0.5 * s, neckR.y + w); ctx.quadraticCurveTo(cx, hps + backDrop * 2 + w, neckL.x + 0.5 * s, neckL.y + w); ctx.closePath(); ctx.fill()
      ribs(ctx, outer, inner, 40, ribLine)
      soft(ctx, c => { const a = inner(0.08), b = inner(0.92); c.moveTo(a.x, a.y + 0.6 * s); c.quadraticCurveTo(cx, hps + backDrop * 2 + w + 0.6 * s, b.x, b.y + 0.6 * s) }, 1 * s, black(D ? 0.6 : 0.25), 2 * s)
    }
  }

  // Body with a soft floor shadow
  ctx.save()
  const k = ctx.getTransform().a || 1
  ctx.shadowColor = black(D ? 0.35 : 0.22); ctx.shadowBlur = 16 * s * k; ctx.shadowOffsetY = 5 * s * k
  ctx.fillStyle = colour
  ctx.fill(body)
  ctx.restore()

  ctx.save()
  ctx.clip(body)

  // Cuffs and hem
  for (const P of [L, R]) {
    const cuff = (g.longSleeve ? 6 : 2.2) * s
    const back = { x: -P.u.x * cuff, y: -P.u.y * cuff }
    const a = { x: P.outerTop.x + back.x, y: P.outerTop.y + back.y }, b = { x: P.outerBottom.x + back.x, y: P.outerBottom.y + back.y }
    if (g.longSleeve) {
      ctx.fillStyle = ribFill
      ctx.beginPath(); ctx.moveTo(a.x - P.p.x * 2 * s, a.y - P.p.y * 2 * s); ctx.lineTo(P.outerTop.x - P.p.x * 2 * s + P.u.x * 2 * s, P.outerTop.y - P.p.y * 2 * s + P.u.y * 2 * s)
      ctx.lineTo(P.outerBottom.x + P.p.x * 2 * s + P.u.x * 2 * s, P.outerBottom.y + P.p.y * 2 * s + P.u.y * 2 * s); ctx.lineTo(b.x + P.p.x * 2 * s, b.y + P.p.y * 2 * s); ctx.closePath(); ctx.fill()
      ribs(ctx, t => lerp(a, b, t), t => lerp(P.outerTop, P.outerBottom, t), 14, ribLine)
      soft(ctx, c => { c.moveTo(a.x, a.y); c.lineTo(b.x, b.y) }, 0.8 * s, black(D ? 0.6 : 0.25), 1.5 * s)
    } else {
      if (tr) {
        // contrast sleeve band
        ctx.fillStyle = tr
        ctx.beginPath(); ctx.moveTo(a.x - P.p.x * 2 * s, a.y - P.p.y * 2 * s); ctx.lineTo(P.outerTop.x - P.p.x * 2 * s + P.u.x * 2 * s, P.outerTop.y - P.p.y * 2 * s + P.u.y * 2 * s)
        ctx.lineTo(P.outerBottom.x + P.p.x * 2 * s + P.u.x * 2 * s, P.outerBottom.y + P.p.y * 2 * s + P.u.y * 2 * s); ctx.lineTo(b.x + P.p.x * 2 * s, b.y + P.p.y * 2 * s); ctx.closePath(); ctx.fill()
        ribs(ctx, t => lerp(a, b, t), t => lerp(P.outerTop, P.outerBottom, t), 18, ribLine)
      }
      for (const d of [0, 0.5 * s]) {
        dashed(ctx, s, stitch, c => { c.moveTo(a.x - P.p.x * 2 * s + P.u.x * d, a.y - P.p.y * 2 * s + P.u.y * d); c.lineTo(b.x + P.p.x * 2 * s + P.u.x * d, b.y + P.p.y * 2 * s + P.u.y * d) })
      }
      soft(ctx, c => { c.moveTo(a.x - P.u.x * 0.3 * s, a.y - P.u.y * 0.3 * s); c.lineTo(b.x - P.u.x * 0.3 * s, b.y - P.u.y * 0.3 * s) }, 0.6 * s, white(D ? 0.08 : 0.3), 1.5 * s)
    }
  }
  const hemBand = (spec.kind === 'hoodie' ? 6 : 2.2) * s
  if (spec.kind === 'hoodie') {
    ctx.fillStyle = ribFill
    ctx.beginPath(); ctx.moveTo(cx - halfChest * 2, hem - hemBand); ctx.quadraticCurveTo(cx, hem - hemBand + 1.2 * s, cx + halfChest * 2, hem - hemBand); ctx.lineTo(cx + halfChest * 2, hem + 3 * s); ctx.lineTo(cx - halfChest * 2, hem + 3 * s); ctx.closePath(); ctx.fill()
    ribs(ctx, t => ({ x: cx - halfChest + t * halfChest * 2, y: hem - hemBand + 0.6 * s }), t => ({ x: cx - halfChest + t * halfChest * 2, y: hem + 2 * s }), 70, ribLine)
    soft(ctx, c => { c.moveTo(cx - halfChest, hem - hemBand); c.quadraticCurveTo(cx, hem - hemBand + 1.2 * s, cx + halfChest, hem - hemBand) }, 0.8 * s, black(D ? 0.6 : 0.25), 1.5 * s)
  } else {
    for (const d of [hemBand, hemBand - 0.5 * s]) {
      dashed(ctx, s, stitch, c => { c.moveTo(cx - halfChest * 1.1, hem - d); c.quadraticCurveTo(cx, hem + 1.2 * s - d, cx + halfChest * 1.1, hem - d) })
    }
  }

  lighting(ctx, g, colour)
  const tex = fabricNoise()
  if (tex) {
    const pat = ctx.createPattern(tex, 'repeat')
    if (pat) { ctx.globalAlpha = D ? 0.07 : 0.06; ctx.fillStyle = pat; ctx.fill(body); ctx.globalAlpha = 1 }
  }

  // Armhole seams with a little shadow
  for (const P of [L, R]) {
    const c = { x: P.sh.x - P.dir * 0.4 * s, y: P.pit.y - 3 * s }
    soft(ctx, k2 => { k2.moveTo(P.sh.x - P.dir * 0.3 * s, P.sh.y); k2.quadraticCurveTo(c.x - P.dir * 0.3 * s, c.y, P.pit.x - P.dir * 0.3 * s, P.pit.y) }, 0.8 * s, black(D ? 0.5 : 0.18), 2 * s)
    dashed(ctx, s, stitch, k2 => { k2.moveTo(P.sh.x, P.sh.y); k2.quadraticCurveTo(c.x, c.y, P.pit.x, P.pit.y) })
  }
  // Shoulder seams
  for (const P of [L, R]) dashed(ctx, s, stitch, k2 => { k2.moveTo(P.dir === 1 ? neckR.x : neckL.x, hps + 0.3 * s); k2.lineTo(P.sh.x, P.sh.y + 0.2 * s) })
  ctx.restore() // clip

  ctx.strokeStyle = edge
  ctx.lineWidth = 1
  ctx.stroke(body)

  // Collar rib (crew neck) on the body's neckline
  if (crew) {
    const w = (spec.kids ? 1.4 : 1.8) * s
    const cr = neckCtl(1), cl = neckCtl(-1)
    const open = (t: number) => (t < 0.5 ? quad(neckL, cl, neckMid, t * 2) : quad(neckMid, cr, neckR, (t - 0.5) * 2))
    const L2 = { x: neckL.x - w * 0.6, y: neckL.y + w * 0.25 }, R2 = { x: neckR.x + w * 0.6, y: neckR.y + w * 0.25 }, M2 = { x: cx, y: neckY + w }
    const cl2 = { x: cl.x - w * 0.5, y: cl.y + w }, cr2 = { x: cr.x + w * 0.5, y: cr.y + w }
    const seamC = (t: number) => (t < 0.5 ? quad(L2, cl2, M2, t * 2) : quad(M2, cr2, R2, (t - 0.5) * 2))
    ctx.fillStyle = ribFill
    ctx.beginPath()
    ctx.moveTo(neckL.x, neckL.y); ctx.quadraticCurveTo(cl.x, cl.y, neckMid.x, neckMid.y); ctx.quadraticCurveTo(cr.x, cr.y, neckR.x, neckR.y)
    ctx.lineTo(R2.x, R2.y); ctx.quadraticCurveTo(cr2.x, cr2.y, M2.x, M2.y); ctx.quadraticCurveTo(cl2.x, cl2.y, L2.x, L2.y)
    ctx.closePath(); ctx.fill()
    ribs(ctx, open, seamC, 60, ribLine)
    if (tr) { const rg = ctx.createLinearGradient(cx - halfNeck * 1.2, 0, cx + halfNeck * 1.2, 0); rg.addColorStop(0, black(0.25)); rg.addColorStop(0.5, white(0.12)); rg.addColorStop(1, black(0.25)); ctx.fillStyle = rg; ctx.fill() }
    ctx.strokeStyle = edge; ctx.lineWidth = 0.8; ctx.stroke()
    // light catches the top of the rib, shadow under it
    soft(ctx, c => { const a = open(0.04), b = open(0.96); c.moveTo(a.x, a.y + 0.3 * s); c.quadraticCurveTo(cl.x, neckY + 0.3 * s, cx, neckY + 0.3 * s); c.quadraticCurveTo(cr.x, neckY + 0.3 * s, b.x, b.y + 0.3 * s) }, 0.5 * s, white(D ? 0.12 : 0.4), 1.2 * s)
    ctx.save(); ctx.clip(body)
    soft(ctx, c => { c.moveTo(L2.x, L2.y + 0.5 * s); c.quadraticCurveTo(cl2.x, cl2.y + 0.5 * s, M2.x, M2.y + 0.5 * s); c.quadraticCurveTo(cr2.x, cr2.y + 0.5 * s, R2.x, R2.y + 0.5 * s) }, 0.9 * s, black(D ? 0.55 : 0.2), 2 * s)
    ctx.restore()
    dashed(ctx, s, stitch, c => { c.moveTo(L2.x + 0.2 * s, L2.y + 0.6 * s); c.quadraticCurveTo(cl2.x, cl2.y + 0.6 * s, M2.x, M2.y + 0.6 * s); c.quadraticCurveTo(cr2.x, cr2.y + 0.6 * s, R2.x - 0.2 * s, R2.y + 0.6 * s) })
  }

  // Hoodie back: hood lies flat over the upper back (back print area starts below it).
  if (spec.kind === 'hoodie' && view === 'back') {
    const hw = halfNeck * 1.55, depth = (spec.kids ? 8 : 10.5) * s
    const hood = new Path2D()
    hood.moveTo(cx - hw, hps + 0.5 * s)
    hood.bezierCurveTo(cx - hw * 1.05, hps + depth * 0.7, cx - hw * 0.45, hps + depth, cx, hps + depth)
    hood.bezierCurveTo(cx + hw * 0.45, hps + depth, cx + hw * 1.05, hps + depth * 0.7, cx + hw, hps + 0.5 * s)
    hood.quadraticCurveTo(cx, hps - 1.5 * s, cx - hw, hps + 0.5 * s)
    hood.closePath()
    ctx.save()
    ctx.shadowColor = black(D ? 0.6 : 0.25); ctx.shadowBlur = 5 * s * (ctx.getTransform().a || 1); ctx.shadowOffsetY = 1.5 * s * (ctx.getTransform().a || 1)
    ctx.fillStyle = shade(colour, D ? 0.03 : -0.02); ctx.fill(hood)
    ctx.restore()
    ctx.save(); ctx.clip(hood)
    const hg = ctx.createRadialGradient(cx, hps + depth * 0.3, 0, cx, hps + depth * 0.4, hw * 1.2)
    hg.addColorStop(0, white(D ? 0.06 : 0.25)); hg.addColorStop(1, black(D ? 0.35 : 0.12))
    ctx.fillStyle = hg; ctx.fill(hood)
    ctx.restore()
    ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke(hood)
    dashed(ctx, s, stitch, c => { c.moveTo(cx, hps - 0.6 * s); c.lineTo(cx, hps + depth - 0.6 * s) })
  }

  // Polo collar + placket
  if (spec.kind === 'polo') {
    ctx.strokeStyle = edge; ctx.lineWidth = 1
    if (view === 'front') {
      const pw = (spec.kids ? 2.2 : 3) * s, pl = (spec.kids ? 10 : 15) * s
      ctx.fillStyle = inside
      ctx.beginPath(); ctx.moveTo(neckL.x, neckL.y); ctx.quadraticCurveTo(cx, hps + 3 * s, neckR.x, neckR.y); ctx.lineTo(cx, neckY + 1 * s); ctx.closePath(); ctx.fill()
      // placket
      ctx.fillStyle = shade(colour, D ? 0.03 : -0.03)
      ctx.fillRect(cx - pw / 2, neckY, pw, pl); ctx.strokeRect(cx - pw / 2, neckY, pw, pl)
      dashed(ctx, s, stitch, c => { c.rect(cx - pw / 2 + 0.35 * s, neckY + 0.3 * s, pw - 0.7 * s, pl - 0.6 * s) })
      soft(ctx, c => { c.moveTo(cx - pw / 2 - 0.2 * s, neckY + 1 * s); c.lineTo(cx - pw / 2 - 0.2 * s, neckY + pl) }, 0.6 * s, black(D ? 0.5 : 0.2), 1.5 * s)
      for (let i = 1; i <= 3; i++) {
        const by = neckY + (pl * i) / 3.6, br = 0.6 * s
        ctx.save(); ctx.shadowColor = black(0.35); ctx.shadowBlur = 1.5 * s * (ctx.getTransform().a || 1); ctx.shadowOffsetY = 0.3 * s * (ctx.getTransform().a || 1)
        ctx.fillStyle = '#f4f4f5'; ctx.beginPath(); ctx.arc(cx, by, br, 0, Math.PI * 2); ctx.fill(); ctx.restore()
        ctx.fillStyle = '#a1a1aa'
        for (const dx of [-0.2, 0.2]) { ctx.beginPath(); ctx.arc(cx + dx * s, by, 0.09 * s, 0, Math.PI * 2); ctx.fill() }
      }
      // collar points with a shadow on the body
      for (const dir of [-1, 1]) {
        const c = new Path2D()
        c.moveTo(cx + dir * halfNeck, hps)
        c.quadraticCurveTo(cx + dir * (halfNeck + 2.5 * s), hps + 3 * s, cx + dir * (halfNeck + 3.5 * s), hps + 7 * s)
        c.lineTo(cx + dir * 1.2 * s, neckY + 1 * s)
        c.quadraticCurveTo(cx + dir * halfNeck * 0.5, hps + 2 * s, cx + dir * halfNeck, hps)
        c.closePath()
        ctx.save(); ctx.shadowColor = black(D ? 0.6 : 0.28); ctx.shadowBlur = 3 * s * (ctx.getTransform().a || 1); ctx.shadowOffsetY = 1 * s * (ctx.getTransform().a || 1)
        ctx.fillStyle = shade(colour, D ? 0.04 : -0.02); ctx.fill(c); ctx.restore()
        const cg = ctx.createLinearGradient(cx + dir * halfNeck, hps, cx + dir * 1.2 * s, neckY)
        cg.addColorStop(0, white(D ? 0.06 : 0.3)); cg.addColorStop(1, black(D ? 0.25 : 0.08))
        ctx.fillStyle = cg; ctx.fill(c); ctx.stroke(c)
        if (tr) {
          ctx.save(); ctx.clip(c); ctx.strokeStyle = tr; ctx.lineWidth = 1.1 * s
          ctx.beginPath(); ctx.moveTo(cx + dir * (halfNeck + 3.5 * s), hps + 7 * s); ctx.lineTo(cx + dir * 1.2 * s, neckY + 1 * s); ctx.stroke(); ctx.restore()
        }
        dashed(ctx, s, stitch, k2 => { k2.moveTo(cx + dir * (halfNeck + 2.9 * s), hps + 6.4 * s); k2.lineTo(cx + dir * 1.9 * s, neckY + 0.4 * s) })
      }
    } else {
      const c = new Path2D()
      c.moveTo(neckL.x - 0.6 * s, hps + 0.8 * s)
      c.lineTo(neckL.x - 0.2 * s, hps - 2.4 * s)
      c.quadraticCurveTo(cx, hps - 3.4 * s, neckR.x + 0.2 * s, hps - 2.4 * s)
      c.lineTo(neckR.x + 0.6 * s, hps + 0.8 * s)
      c.quadraticCurveTo(cx, hps + 2 * s, neckL.x - 0.6 * s, hps + 0.8 * s)
      c.closePath()
      ctx.save(); ctx.shadowColor = black(D ? 0.6 : 0.25); ctx.shadowBlur = 3 * s * (ctx.getTransform().a || 1); ctx.shadowOffsetY = 1 * s * (ctx.getTransform().a || 1)
      ctx.fillStyle = shade(colour, D ? 0.03 : -0.03); ctx.fill(c); ctx.restore()
      const cg = ctx.createLinearGradient(0, hps - 3.4 * s, 0, hps + 2 * s)
      cg.addColorStop(0, white(D ? 0.08 : 0.35)); cg.addColorStop(1, black(D ? 0.3 : 0.1))
      ctx.fillStyle = cg; ctx.fill(c); ctx.stroke(c)
      if (tr) {
        ctx.save(); ctx.clip(c); ctx.strokeStyle = tr; ctx.lineWidth = 1.1 * s
        ctx.beginPath(); ctx.moveTo(neckL.x - 0.4 * s, hps - 2.4 * s); ctx.quadraticCurveTo(cx, hps - 3.4 * s, neckR.x + 0.4 * s, hps - 2.4 * s); ctx.stroke(); ctx.restore()
      }
      dashed(ctx, s, stitch, k2 => { k2.moveTo(neckL.x - 0.1 * s, hps - 1.9 * s); k2.quadraticCurveTo(cx, hps - 2.8 * s, neckR.x + 0.1 * s, hps - 1.9 * s) })
    }
  }

  // Hoodie front: hood opening rim, drawstrings, kangaroo pocket (print area ends above it)
  if (spec.kind === 'hoodie' && view === 'front') {
    const cr = neckCtl(1), cl = neckCtl(-1)
    ctx.save()
    ctx.strokeStyle = shade(colour, D ? 0.03 : -0.03); ctx.lineWidth = 2.2 * s
    ctx.beginPath(); ctx.moveTo(neckL.x, neckL.y); ctx.quadraticCurveTo(cl.x, cl.y, neckMid.x, neckMid.y); ctx.quadraticCurveTo(cr.x, cr.y, neckR.x, neckR.y); ctx.stroke()
    ctx.restore()
    dashed(ctx, s, stitch, c => { c.moveTo(neckL.x - 0.8 * s, neckL.y + 0.6 * s); c.quadraticCurveTo(cl.x - 0.8 * s, cl.y + 1.2 * s, neckMid.x, neckMid.y + 1.2 * s); c.quadraticCurveTo(cr.x + 0.8 * s, cr.y + 1.2 * s, neckR.x + 0.8 * s, neckR.y + 0.6 * s) })
    // drawstrings
    const cord = tr || (D ? '#e4e4e7' : '#3f3f46')
    for (const dir of [-1, 1]) {
      const top = { x: cx + dir * 3 * s, y: neckY - 0.6 * s }
      const end = { x: cx + dir * 3.6 * s, y: neckY + 12 * s }
      soft(ctx, c => { c.moveTo(top.x + 0.4 * s, top.y + 0.8 * s); c.quadraticCurveTo(top.x + dir * 1.4 * s + 0.4 * s, (top.y + end.y) / 2, end.x + 0.4 * s, end.y + 0.8 * s) }, 0.5 * s, black(D ? 0.7 : 0.3), 1.5 * s)
      ctx.save(); ctx.strokeStyle = cord; ctx.lineWidth = Math.max(1.2, 0.45 * s)
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.quadraticCurveTo(top.x + dir * 1.4 * s, (top.y + end.y) / 2, end.x, end.y); ctx.stroke()
      ctx.strokeStyle = D ? '#a1a1aa' : '#18181b'; ctx.lineWidth = Math.max(1.6, 0.6 * s)
      ctx.beginPath(); ctx.moveTo(end.x, end.y); ctx.lineTo(end.x + dir * 0.05 * s, end.y + 2 * s); ctx.stroke()
      ctx.restore()
      // metal eyelet
      ctx.save(); ctx.strokeStyle = '#d4d4d8'; ctx.lineWidth = Math.max(1, 0.3 * s); ctx.fillStyle = inside
      ctx.beginPath(); ctx.arc(top.x, top.y, 0.55 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore()
    }
    // kangaroo pocket
    const pTop = hps + (spec.kids ? 30 : 42) * s, pBot = hem - (spec.kids ? 5 : 8) * s
    const wTop = (spec.kids ? 11 : 15) * s, wBot = (spec.kids ? 14 : 19) * s
    const pocket = new Path2D()
    pocket.moveTo(cx - wTop, pTop); pocket.lineTo(cx + wTop, pTop)
    pocket.lineTo(cx + wBot, pBot - 6 * s); pocket.lineTo(cx + wBot, pBot)
    pocket.lineTo(cx - wBot, pBot); pocket.lineTo(cx - wBot, pBot - 6 * s)
    pocket.closePath()
    ctx.save(); ctx.shadowColor = black(D ? 0.55 : 0.2); ctx.shadowBlur = 3 * s * (ctx.getTransform().a || 1); ctx.shadowOffsetY = 0.8 * s * (ctx.getTransform().a || 1)
    ctx.fillStyle = shade(colour, D ? 0.02 : -0.02); ctx.fill(pocket); ctx.restore()
    ctx.save(); ctx.clip(pocket)
    const pg = ctx.createLinearGradient(0, pTop, 0, pBot)
    pg.addColorStop(0, white(D ? 0.05 : 0.2)); pg.addColorStop(1, black(D ? 0.3 : 0.1))
    ctx.fillStyle = pg; ctx.fill(pocket)
    for (const dir of [-1, 1]) {
      soft(ctx, c => { c.moveTo(cx + dir * wTop, pTop); c.lineTo(cx + dir * wBot, pBot - 6 * s) }, 1.2 * s, black(D ? 0.75 : 0.35), 2 * s)
    }
    ctx.restore()
    ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke(pocket)
    dashed(ctx, s, stitch, c => { c.moveTo(cx - wTop + 0.6 * s, pTop + 0.6 * s); c.lineTo(cx + wTop - 0.6 * s, pTop + 0.6 * s) })
    for (const dir of [-1, 1]) dashed(ctx, s, stitch, c => { c.moveTo(cx + dir * (wTop - 0.6 * s), pTop + 0.6 * s); c.lineTo(cx + dir * (wBot - 0.6 * s), pBot - 6 * s + 0.3 * s) })
  }
  ctx.restore()
}

/**
 * Folds and light laid over printed artwork so it looks printed on the fabric
 * (preview images only; the editor keeps artwork crisp).
 */
export function drawGarmentShading(ctx: CanvasRenderingContext2D, layout: Layout, view: StudioView, colour: string) {
  const g = geometry(layout, view)
  ctx.save()
  ctx.clip(silhouette(g))
  lighting(ctx, g, colour, 0.55)
  ctx.restore()
}
