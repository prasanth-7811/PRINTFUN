import * as THREE from 'three'

export type FabricKind = 'jersey' | 'pique' | 'fleece'

const cache = new Map<FabricKind, { normal: THREE.CanvasTexture; rough: THREE.CanvasTexture }>()

/** Height field for one tile of knit structure, values 0..1. */
function heightAt(kind: FabricKind, x: number, y: number, size: number): number {
  const u = x / size, v = y / size
  if (kind === 'pique') {
    // Honeycomb-like piqué cells.
    const cx = (u * 8) % 1 - 0.5, cy = (v * 8 + (Math.floor(u * 8) % 2) * 0.5) % 1 - 0.5
    return Math.max(0, 1 - Math.hypot(cx, cy) * 2.2)
  }
  if (kind === 'fleece') {
    // Soft, low-amplitude noise (brushed fleece face).
    return 0.5 + 0.25 * Math.sin(u * 61 + Math.sin(v * 23) * 2) * Math.sin(v * 53 + Math.cos(u * 17))
  }
  // Single-jersey: columns of interlocking V loops.
  const col = (u * 16) % 1
  const row = (v * 22 + Math.abs(col - 0.5)) % 1
  return 0.5 + 0.5 * Math.sin(row * Math.PI) * (1 - Math.abs(col - 0.5) * 1.4)
}

export function fabricMaps(kind: FabricKind) {
  const hit = cache.get(kind)
  if (hit) return hit
  const size = 256
  const h = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = heightAt(kind, x, y, size)

  const nCanvas = document.createElement('canvas')
  nCanvas.width = nCanvas.height = size
  const rCanvas = document.createElement('canvas')
  rCanvas.width = rCanvas.height = size
  const nCtx = nCanvas.getContext('2d')!, rCtx = rCanvas.getContext('2d')!
  const nImg = nCtx.createImageData(size, size), rImg = rCtx.createImageData(size, size)
  const strength = kind === 'fleece' ? 1.2 : 2.4
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (xx: number, yy: number) => h[((yy + size) % size) * size + ((xx + size) % size)]
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      const i = (y * size + x) * 4
      nImg.data[i] = ((-dx / len) * 0.5 + 0.5) * 255
      nImg.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255
      nImg.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255
      nImg.data[i + 3] = 255
      const r = 200 + (1 - h[y * size + x]) * 55
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = r
      rImg.data[i + 3] = 255
    }
  }
  nCtx.putImageData(nImg, 0, 0)
  rCtx.putImageData(rImg, 0, 0)
  const make = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(kind === 'pique' ? 10 : 14, kind === 'pique' ? 10 : 14)
    t.anisotropy = 4
    return t
  }
  const maps = { normal: make(nCanvas), rough: make(rCanvas) }
  cache.set(kind, maps)
  return maps
}

/** Dashed stitch line texture (white dashes on transparent), tiled along U. */
let stitchTex: THREE.CanvasTexture | null = null
export function stitchTexture() {
  if (stitchTex) return stitchTex
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 8
  const ctx = c.getContext('2d')!
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  ctx.fillRect(4, 3, 36, 2)
  stitchTex = new THREE.CanvasTexture(c)
  stitchTex.wrapS = THREE.RepeatWrapping
  stitchTex.repeat.set(60, 1)
  return stitchTex
}
