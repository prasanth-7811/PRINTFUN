/**
 * Procedural garment geometry in real-world scale: 1 unit = 20 cm.
 *
 * Body: a lofted surface of elliptical cross-sections (hem → chest → shoulder
 * yoke → neckline) with sloped shoulders, a front neck scoop and subtle drape
 * folds. Front is +Z. y = 0 at the hem.
 */
import * as THREE from 'three'
import type { AreaCm } from '../../config/printArea'

export const CM_PER_UNIT = 20
export type GarmentKind = 'round' | 'oversized' | 'polo' | 'hoodie'

export function garmentKind(productType?: string | null): GarmentKind {
  const t = (productType || '').toLowerCase()
  if (t.includes('hood')) return 'hoodie'
  if (t.includes('polo')) return 'polo'
  if (t.includes('oversize')) return 'oversized'
  return 'round'
}

export interface GarmentSpec {
  kind: GarmentKind
  bodyHeight: number      // hem → shoulder line
  yokeRise: number        // shoulder line → back neck
  shoulderX: number       // half shoulder width
  chest: [number, number] // [rx, rz] at chest
  waist: [number, number]
  hem: [number, number]
  neck: [number, number]  // neckline ellipse
  scoop: number           // front neck drop
  sleeveLength: number
  sleeveAngle: number     // degrees below horizontal
  sleeveRadius: [number, number] // [armhole, cuff]
}

export function specFor(kind: GarmentKind): GarmentSpec {
  const base: GarmentSpec = {
    kind, bodyHeight: 3.3, yokeRise: 0.26, shoulderX: 1.12,
    chest: [1.05, 0.6], waist: [1.0, 0.56], hem: [1.03, 0.58],
    neck: [0.42, 0.34], scoop: 0.32,
    sleeveLength: 1.0, sleeveAngle: 40, sleeveRadius: [0.42, 0.33],
  }
  if (kind === 'oversized') {
    return { ...base, bodyHeight: 3.45, shoulderX: 1.32, chest: [1.2, 0.66], waist: [1.18, 0.64],
      hem: [1.2, 0.66], sleeveLength: 1.25, sleeveAngle: 48, sleeveRadius: [0.5, 0.42] }
  }
  if (kind === 'polo') {
    return { ...base, scoop: 0.12, neck: [0.4, 0.33] }
  }
  if (kind === 'hoodie') {
    return { ...base, bodyHeight: 3.35, shoulderX: 1.2, chest: [1.12, 0.68], waist: [1.08, 0.66],
      hem: [1.05, 0.64], neck: [0.44, 0.36], scoop: 0.14,
      sleeveLength: 2.75, sleeveAngle: 72, sleeveRadius: [0.46, 0.25] }
  }
  return base
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Body cross-section radii at height y (main body only, below the yoke). */
export function bodyRadiiAt(spec: GarmentSpec, y: number): [number, number] {
  const t = y / spec.bodyHeight
  const w = smooth(0, 0.42, t)        // hem → waist
  const c = smooth(0.42, 0.8, t)      // waist → chest
  const rx = lerp(lerp(spec.hem[0], spec.waist[0], w), spec.chest[0], c)
  const rz = lerp(lerp(spec.hem[1], spec.waist[1], w), spec.chest[1], c)
  return [rx, rz]
}

export interface BodyGeometry {
  geometry: THREE.BufferGeometry
  neckRing: THREE.Vector3[]
  hemRing: THREE.Vector3[]
}

export function buildBody(spec: GarmentSpec): BodyGeometry {
  const segU = 96, segMain = 60, segYoke = 18
  const rows = segMain + segYoke
  const positions: number[] = []
  const uvs: number[] = []
  const neckRing: THREE.Vector3[] = []
  const hemRing: THREE.Vector3[] = []
  const totalH = spec.bodyHeight + spec.yokeRise

  for (let j = 0; j <= rows; j++) {
    let y: number, rx: number, rz: number, s = 0
    if (j <= segMain) {
      y = (j / segMain) * spec.bodyHeight
      ;[rx, rz] = bodyRadiiAt(spec, y)
      // Widen into the shoulders just below the yoke.
      const sh = smooth(0.82, 1, y / spec.bodyHeight)
      rx = lerp(rx, spec.shoulderX, sh)
    } else {
      s = (j - segMain) / segYoke                          // 0 shoulder line → 1 neckline
      const [, rzTop] = bodyRadiiAt(spec, spec.bodyHeight)
      rx = lerp(spec.shoulderX, spec.neck[0], 1 - Math.pow(1 - s, 1.6))
      rz = lerp(rzTop, spec.neck[1], Math.pow(s, 0.8))
      y = spec.bodyHeight + spec.yokeRise * Math.sin(s * Math.PI / 2)
    }
    for (let i = 0; i <= segU; i++) {
      const theta = (i / segU) * Math.PI * 2
      const cos = Math.cos(theta), sin = Math.sin(theta)
      const t = y / totalH
      // Drape: soft vertical folds strongest near the hem, plus underarm gathers.
      const fold = 0.016 * Math.pow(1 - Math.min(t, 1), 1.6) * Math.sin(theta * 7 + t * 5)
        + 0.01 * Math.exp(-(((t - 0.78) / 0.07) ** 2)) * Math.pow(Math.abs(cos), 10)
      // Front a touch flatter than the back (chest panel).
      const zScale = sin > 0 ? 0.97 : 1.0
      const px = rx * cos * (1 + fold)
      const pz = rz * sin * zScale * (1 + fold)
      let py = y
      if (s > 0) py -= spec.scoop * Math.pow(Math.max(0, sin), 2.2) * Math.pow(s, 2.4)
      positions.push(px, py, pz)
      uvs.push(i / segU * 2, y / totalH * 2)
      if (j === rows && i < segU) neckRing.push(new THREE.Vector3(px, py, pz))
      if (j === 0 && i < segU) hemRing.push(new THREE.Vector3(px, py, pz))
    }
  }
  const indices: number[] = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * (segU + 1) + i, b = a + segU + 1
      indices.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return { geometry, neckRing, hemRing }
}

/** Sleeve: tapered, slightly elliptical open tube, oriented outward/down. */
export function sleeveTransform(spec: GarmentSpec, side: 1 | -1) {
  const a = THREE.MathUtils.degToRad(spec.sleeveAngle)
  const dir = new THREE.Vector3(Math.cos(a) * side, -Math.sin(a), 0).normalize()
  const start = new THREE.Vector3((spec.shoulderX - 0.3) * side, spec.bodyHeight - 0.12, 0)
  const center = start.clone().addScaledVector(dir, spec.sleeveLength / 2)
  const end = start.clone().addScaledVector(dir, spec.sleeveLength)
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir)
  return { center, end, quat, dir }
}

export function buildSleeve(spec: GarmentSpec) {
  const [r0, r1] = spec.sleeveRadius
  const g = new THREE.CylinderGeometry(r0, r1, spec.sleeveLength, 48, 12, true)
  // Gentle drape folds along the sleeve.
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const ang = Math.atan2(z, x)
    const k = 1 + 0.02 * Math.sin(ang * 5 + y * 6)
    pos.setXYZ(i, x * k, y, z * 0.88 * k)
  }
  g.computeVertexNormals()
  return g
}

/** Closed tube following a ring of points (neck rib, hem band edge). */
export function ringTube(points: THREE.Vector3[], radius: number, offset = new THREE.Vector3()) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => p.clone().add(offset)), true)
  return new THREE.TubeGeometry(curve, 160, radius, 10, true)
}

/** Elliptical band (hem rib, cuffs, stitch line carriers). */
export function band(rx: number, rz: number, height: number) {
  const g = new THREE.CylinderGeometry(1, 1, height, 96, 1, true)
  g.scale(rx, 1, rz)
  return g
}

/** Polo collar: a folded ribbon sweeping out and down from the neckline. */
export function buildPoloCollar(neckRing: THREE.Vector3[]) {
  const pts = neckRing.filter(p => {
    const ang = Math.atan2(p.z, p.x)
    return Math.abs(ang - Math.PI / 2) > 0.16  // leave the front placket opening
  })
  // Order points starting just right of the front opening, going around the back.
  const withAng = pts.map(p => ({ p, a: ((Math.atan2(p.z, p.x) - Math.PI / 2 - 0.16) + Math.PI * 4) % (Math.PI * 2) }))
  withAng.sort((m, n) => m.a - n.a)
  const positions: number[] = []
  const idx: number[] = []
  withAng.forEach(({ p }, i) => {
    const out = new THREE.Vector3(p.x, 0, p.z).normalize()
    const front = Math.max(0, Math.sin(Math.atan2(p.z, p.x)))
    const top = p.clone().add(new THREE.Vector3(0, 0.13, 0)).addScaledVector(out, 0.02)
    const tip = p.clone().addScaledVector(out, 0.3 + front * 0.12).add(new THREE.Vector3(0, -0.06 - front * 0.14, 0))
    positions.push(p.x, p.y, p.z, top.x, top.y, top.z, tip.x, tip.y, tip.z)
    if (i > 0) {
      const a = (i - 1) * 3, b = i * 3
      idx.push(a, b, a + 1, b, b + 1, a + 1, a + 1, b + 1, a + 2, b + 1, b + 2, a + 2)
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Hood shell, open at the front. */
export function buildHood() {
  const g = new THREE.SphereGeometry(0.6, 48, 32, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.78)
  g.scale(0.98, 0.78, 0.7)
  return g
}

const POCKET = { w: 1.35, h: 0.78, yBottom: 0.36 }

function pocketPoint(spec: GarmentSpec, u: number, v: number, lift = 0.026) {
  // u: -0.5..0.5 across, v: 0 bottom → 1 top; trapezoid narrowing upward.
  const x = u * POCKET.w * lerp(1, 0.74, v)
  const y = POCKET.yBottom + v * POCKET.h
  const [rx, rz] = bodyRadiiAt(spec, y)
  const z = rz * 0.97 * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2)) + lift
  return new THREE.Vector3(x, y, z)
}

/** Kangaroo pocket bent to follow the front of the body. */
export function buildPocket(spec: GarmentSpec) {
  const g = new THREE.PlaneGeometry(1, 1, 28, 12)
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const p = pocketPoint(spec, pos.getX(i), pos.getY(i) + 0.5)
    pos.setXYZ(i, p.x, p.y, p.z)
  }
  g.computeVertexNormals()
  return g
}

/** Seam around the pocket's sides and bottom, plus the slanted hand openings. */
export function pocketSeam(spec: GarmentSpec) {
  const pts: THREE.Vector3[] = []
  for (let i = 0; i <= 20; i++) pts.push(pocketPoint(spec, -0.5 + 0.18 * (i / 20), 1 - i / 20, 0.03))   // left opening (slanted)
  for (let i = 1; i <= 30; i++) pts.push(pocketPoint(spec, -0.5 + i / 30, 0, 0.03))                      // bottom
  for (let i = 1; i <= 20; i++) pts.push(pocketPoint(spec, 0.5 - 0.18 * (i / 20), i / 20, 0.03))         // right opening
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, 0.012, 6, false)
}

/**
 * Where a print area sits on the 3D garment (local units). Uses the same
 * measurements as the 2D editor: `area.top` cm below the neckline seam at the
 * centre, `area.centerX` cm across (viewer's right is +x on the front).
 * `cmPerUnit` is 20 for adult garments and smaller for the scaled kids garment.
 */
export function printPlacement(spec: GarmentSpec, side: 'front' | 'back', area: AreaCm, cmPerUnit = CM_PER_UNIT) {
  const neck = side === 'front' ? spec.bodyHeight + spec.yokeRise - spec.scoop : spec.bodyHeight + spec.yokeRise
  const w = area.width / cmPerUnit, h = area.height / cmPerUnit
  const cy = neck - area.top / cmPerUnit - h / 2
  const cx = (side === 'front' ? area.centerX : -area.centerX) / cmPerUnit
  const [rx, rz] = bodyRadiiAt(spec, Math.min(cy, spec.bodyHeight))
  // depth of the body surface at this x (ellipse), so off-centre logos sit on the fabric
  const z = rz * Math.sqrt(Math.max(0.05, 1 - (cx / rx) ** 2))
  return {
    position: new THREE.Vector3(cx, cy, side === 'front' ? z : -z),
    rotation: new THREE.Euler(0, side === 'front' ? 0 : Math.PI, 0),
    scale: new THREE.Vector3(w, h, 1.4),
  }
}
