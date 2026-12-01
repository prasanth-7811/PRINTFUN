/**
 * Real-world garment and print-area measurements — the single source of truth
 * for the 2D editor, the 3D preview, preview images and the admin print files.
 *
 * All values are centimetres for a size M adult garment (kids: age 8–9).
 * Print areas are positioned from the neckline seam at the centre (front: centre
 * front neck, back: centre back neck). `centerX` is the horizontal offset of the
 * area's centre from the garment's centre line as seen when looking at it
 * (positive = viewer's right, i.e. the wearer's left chest).
 *
 * To change a print size, edit the numbers below — everything else follows.
 */
export type StudioView = 'front' | 'back'
export type GarmentKind = 'round' | 'oversized' | 'polo' | 'hoodie'
export type PrintZone = 'full' | 'logo'

export interface AreaCm { width: number; height: number; top: number; centerX: number }
export interface GarmentSpec {
  kind: GarmentKind
  kids: boolean
  label: string
  chest: number        // flat chest width (half circumference)
  length: number       // high point shoulder to hem
  shoulder: number     // shoulder seam to shoulder seam
  sleeve: number       // sleeve length from shoulder seam
  neck: number         // neck opening width
  print: { front: AreaCm; back: AreaCm; logo: AreaCm }
}

const A = (width: number, height: number, top: number, centerX = 0): AreaCm => ({ width, height, top, centerX })

const ADULT: Record<GarmentKind, GarmentSpec> = {
  round: {
    kind: 'round', kids: false, label: 'Round neck T-shirt', chest: 52, length: 71, shoulder: 46, sleeve: 20, neck: 18,
    print: { front: A(30, 36, 8), back: A(29.7, 42, 6), logo: A(10, 10, 8, 11) },
  },
  oversized: {
    kind: 'oversized', kids: false, label: 'Oversized T-shirt', chest: 58, length: 73, shoulder: 56, sleeve: 22, neck: 19,
    print: { front: A(30, 36, 9), back: A(29.7, 42, 7), logo: A(10, 10, 9, 12) },
  },
  polo: {
    // Front print sits below the 3-button placket (about 15 cm long).
    kind: 'polo', kids: false, label: 'Polo T-shirt', chest: 53, length: 72, shoulder: 47, sleeve: 21, neck: 17,
    print: { front: A(26, 28, 18), back: A(29.7, 40, 8), logo: A(9, 9, 7, 11) },
  },
  hoodie: {
    // Front print sits between the neckline and the kangaroo pocket; back print below the hood.
    kind: 'hoodie', kids: false, label: 'Hoodie', chest: 56, length: 70, shoulder: 50, sleeve: 62, neck: 20,
    print: { front: A(28, 22, 10), back: A(29.7, 40, 12), logo: A(9, 9, 9, 11) },
  },
}

const KIDS: GarmentSpec = {
  kind: 'round', kids: true, label: 'Kids T-shirt', chest: 38, length: 50, shoulder: 32, sleeve: 14, neck: 14,
  print: { front: A(20, 24, 6), back: A(20, 28, 5), logo: A(7, 7, 6, 8) },
}

export function garmentKind(productType?: string | null): GarmentKind {
  const t = (productType || '').toLowerCase()
  if (t.includes('hood')) return 'hoodie'
  if (t.includes('polo')) return 'polo'
  if (t.includes('oversize')) return 'oversized'
  return 'round'
}

export function garmentSpec(productType?: string | null, audience?: string | null): GarmentSpec {
  const kind = garmentKind(productType)
  if (audience === 'kids') {
    // Kids garments share the kids block; keep the garment style for drawing.
    return { ...KIDS, kind: kind === 'hoodie' || kind === 'polo' ? kind : 'round',
      label: `Kids ${ADULT[kind].label.toLowerCase()}`,
      sleeve: kind === 'hoodie' ? 44 : KIDS.sleeve }
  }
  return ADULT[kind]
}

// ---------------------------------------------------------------- 2D layout --

export const CANVAS_SIZE = { width: 400, height: 480 }
export interface Rect { x: number; y: number; width: number; height: number }

export interface Layout {
  pxPerCm: number
  centerX: number      // canvas x of the garment centre line
  neckY: number        // canvas y of the neckline seam (centre front/back)
  spec: GarmentSpec
}

/** Fit the whole garment (body + sleeves) on the canvas at true proportions. */
export function garmentLayout(spec: GarmentSpec): Layout {
  const { width: W, height: H } = CANVAS_SIZE
  const sleeveReach = spec.kind === 'hoodie' ? spec.sleeve * 0.34 : spec.sleeve * 0.62
  const totalW = spec.shoulder + 2 * sleeveReach + 4
  const totalH = spec.length + (spec.kind === 'hoodie' ? 16 : 6)
  const pxPerCm = Math.min((W - 16) / totalW, (H - 24) / totalH)
  const top = spec.kind === 'hoodie' ? 14 * pxPerCm : 6 * pxPerCm
  return { pxPerCm, centerX: W / 2, neckY: top + (H - 24 - totalH * pxPerCm) / 2 + 12, spec }
}

/** The area's real size (cm) for a side and print zone. */
export function areaCm(spec: GarmentSpec, view: StudioView, zone: PrintZone): AreaCm {
  return view === 'front' && zone === 'logo' ? spec.print.logo : spec.print[view]
}

/** The print area in canvas pixels. */
export function areaRect(layout: Layout, view: StudioView, zone: PrintZone): Rect {
  const a = areaCm(layout.spec, view, zone)
  const s = layout.pxPerCm
  return {
    x: layout.centerX + (a.centerX - a.width / 2) * s,
    y: layout.neckY + a.top * s,
    width: a.width * s,
    height: a.height * s,
  }
}

/** Which zone a side uses for a printing option (logo options limit the front to the logo box). */
export function zoneFor(view: StudioView, printOptionId: string): PrintZone {
  return view === 'front' && (printOptionId === 'logo_only' || printOptionId === 'front_logo_back') ? 'logo' : 'full'
}

// ------------------------------------------------------------- placements ----

/** Fit uploaded artwork inside an area at a natural default size, centred. */
export function fitDesignToArea(area: Rect, originalWidth: number, originalHeight: number) {
  const aspect = originalWidth && originalHeight ? originalWidth / originalHeight : 1
  let width = area.width * 0.6
  let height = width / aspect
  if (height > area.height * 0.6) { height = area.height * 0.6; width = height * aspect }
  return { width, height, x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2 }
}

/** Keep a design fully inside an area (shrinking it if it is bigger). */
export function clampDesignToArea(area: Rect, d: { x: number; y: number; width: number; height: number }) {
  let { width, height } = d
  const shrink = Math.min(1, area.width / width, area.height / height)
  width *= shrink
  height *= shrink
  return {
    width, height,
    x: Math.max(area.x, Math.min(d.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(d.y, area.y + area.height - height)),
  }
}

/**
 * Move designs from one area/scale to another keeping their real size (cm) and
 * their position relative to the area centre; anything that no longer fits is
 * scaled down and kept inside. Used when the garment or print option changes.
 */
export function refitDesigns<T extends { x: number; y: number; width: number; height: number; fontSize?: number }>(
  list: T[], from: Rect, fromPxPerCm: number, to: Rect, toPxPerCm: number,
): T[] {
  if (from.x === to.x && from.y === to.y && from.width === to.width && from.height === to.height && fromPxPerCm === toPxPerCm) return list
  const k = toPxPerCm / fromPxPerCm
  return list.map(d => {
    const cx = (d.x + d.width / 2 - (from.x + from.width / 2)) * k
    const cy = (d.y + d.height / 2 - (from.y + from.height / 2)) * k
    const width = d.width * k, height = d.height * k
    const moved = { x: to.x + to.width / 2 + cx - width / 2, y: to.y + to.height / 2 + cy - height / 2, width, height }
    const c = clampDesignToArea(to, moved)
    const fontScale = (c.width / width) * k
    return { ...d, ...c, ...(d.fontSize ? { fontSize: Math.max(6, d.fontSize * fontScale) } : {}) }
  })
}

/** Exact print placement of a design in cm, relative to the print area's top-left. */
export function designCm(layout: Layout, area: Rect, d: { x: number; y: number; width: number; height: number; rotation?: number }) {
  const s = layout.pxPerCm
  const r = (n: number) => Math.round(n * 10) / 10
  return { x: r((d.x - area.x) / s), y: r((d.y - area.y) / s), width: r(d.width / s), height: r(d.height / s), rotation: Math.round(d.rotation || 0) }
}
