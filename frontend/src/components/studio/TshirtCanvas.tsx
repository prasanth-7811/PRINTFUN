import { useRef, useEffect, useState, useCallback } from 'react'
import type { CanvasDesign } from '../../types'
import { type StudioView, type Layout, type Rect, type AreaCm, clampDesignToArea } from '../../config/printArea'
import { drawGarment } from './garment2d'

interface Props {
  designs: CanvasDesign[]
  selectedId: string | null
  tshirtColour: string
  /** Contrast collar / cuff colour of this garment colour, if any. */
  trim?: string | null
  view: StudioView
  onSelect: (id: string | null) => void
  /** Called once when a move / resize / rotate / pinch / nudge finishes (one undo step). */
  onCommit: (id: string, updates: Partial<CanvasDesign>) => void
  onDelete?: (id: string) => void
  /** True-to-scale garment layout and the active print area (px + real cm). */
  layout: Layout
  area: Rect
  areaCm: AreaCm
  zoneLabel: string
}

const W = 400, H = 480
type Pt = { x: number; y: number }
type Corner = 'tl' | 'tr' | 'bl' | 'br'
type Gesture =
  | { kind: 'move'; id: string; grab: Pt; start: CanvasDesign }
  | { kind: 'resize'; id: string; corner: Corner; a0: number; start: CanvasDesign }
  | { kind: 'rotate'; id: string; startAngle: number; start: CanvasDesign }
  | { kind: 'pinch'; id: string; d0: number; a0: number; start: CanvasDesign }

const CORNERS: Corner[] = ['tl', 'tr', 'bl', 'br']
const cornerSign = (c: Corner) => ({ sx: c.includes('r') ? 1 : -1, sy: c.includes('b') ? 1 : -1 })

/** Point in a design's local (unrotated, centre-origin) frame. */
function toLocal(p: Pt, d: CanvasDesign): Pt {
  const cx = d.x + d.width / 2, cy = d.y + d.height / 2
  const r = (-d.rotation * Math.PI) / 180
  const dx = p.x - cx, dy = p.y - cy
  return { x: dx * Math.cos(r) - dy * Math.sin(r), y: dx * Math.sin(r) + dy * Math.cos(r) }
}

export default function TshirtCanvas({
  designs, selectedId, tshirtColour, trim, view, onSelect, onCommit, onDelete, layout, area, areaCm, zoneLabel,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const images = useRef<Record<string, HTMLImageElement>>({})
  const [imagesReady, setImagesReady] = useState(0)
  // Live edit while a gesture is in progress: only this canvas re-renders, the
  // studio page is updated once when the gesture ends (smooth on phones).
  const [live, setLive] = useState<{ id: string; patch: Partial<CanvasDesign> } | null>(null)
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false })
  const gesture = useRef<Gesture | null>(null)
  const pointers = useRef(new Map<number, Pt>())
  const touchMode = useRef(false)
  const downAt = useRef<Pt | null>(null)
  const armed = useRef(false)
  const [cursor, setCursor] = useState('default')

  const shown = live ? designs.map(d => (d.id === live.id ? { ...d, ...live.patch } : d)) : designs

  // Canvas units per CSS pixel (the canvas is fluid; handles stay finger-sized).
  const unitsPerPx = () => {
    const rect = canvasRef.current?.getBoundingClientRect()
    return rect && rect.width ? W / rect.width : 1
  }
  const handleSize = () => (touchMode.current ? 14 : 7) * unitsPerPx()
  const hitRadius = () => (touchMode.current ? 26 : 12) * unitsPerPx()
  const rotateOffset = () => (touchMode.current ? 34 : 24) * unitsPerPx()

  // Preload artwork once; redraw when each image arrives (no async work per frame).
  useEffect(() => {
    for (const d of designs) {
      if (d.type !== 'image' || !d.src || images.current[d.src]) continue
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => setImagesReady(n => n + 1)
      img.src = d.src
      images.current[d.src] = img
    }
  }, [designs])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr
      canvas.height = H * dpr
      canvas.style.width = '100%'
      canvas.style.height = 'auto'
      canvas.style.aspectRatio = `${W} / ${H}`
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    drawGarment(ctx, layout, view, tshirtColour, trim)

    // Print area outline (light on dark garments)
    const n = parseInt(tshirtColour.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
    const dark = ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128
    ctx.save()
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.85)' : 'rgba(79,70,229,0.8)'
    ctx.lineWidth = 1.2
    ctx.setLineDash([5, 4])
    ctx.strokeRect(area.x, area.y, area.width, area.height)
    ctx.restore()

    // Centre guides while snapped
    if (guides.v || guides.h) {
      ctx.save()
      ctx.strokeStyle = '#ec4899'
      ctx.lineWidth = 1
      if (guides.v) { ctx.beginPath(); ctx.moveTo(area.x + area.width / 2, area.y); ctx.lineTo(area.x + area.width / 2, area.y + area.height); ctx.stroke() }
      if (guides.h) { ctx.beginPath(); ctx.moveTo(area.x, area.y + area.height / 2); ctx.lineTo(area.x + area.width, area.y + area.height / 2); ctx.stroke() }
      ctx.restore()
    }

    // Area label
    ctx.save()
    const label = `${zoneLabel} · ${areaCm.width} × ${areaCm.height} cm`
    ctx.font = '600 9px Inter, sans-serif'
    const tw = ctx.measureText(label).width
    const lx = Math.min(Math.max(area.x, 4), W - tw - 8)
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    ctx.fillRect(lx, area.y + 2, tw + 6, 12)
    ctx.fillStyle = 'rgba(79,70,229,0.95)'
    ctx.fillText(label, lx + 3, area.y + 11)
    ctx.restore()

    // Designs
    const hs = handleSize(), ro = rotateOffset()
    for (const d of shown) {
      ctx.save()
      ctx.translate(d.x + d.width / 2, d.y + d.height / 2)
      ctx.rotate((d.rotation * Math.PI) / 180)
      if (d.type === 'image' && d.src) {
        const img = images.current[d.src]
        if (img && img.complete && img.naturalWidth) ctx.drawImage(img, -d.width / 2, -d.height / 2, d.width, d.height)
      } else if (d.type === 'text' && d.text) {
        ctx.font = `${d.fontWeight || 'normal'} ${d.fontSize || 24}px ${d.fontFamily || 'Inter, sans-serif'}`
        ctx.fillStyle = d.color || '#000000'
        ctx.textAlign = (d.textAlign as CanvasTextAlign) || 'center'
        ;(ctx as any).letterSpacing = `${d.letterSpacing || 0}px`
        ctx.textBaseline = 'middle'
        const tx = d.textAlign === 'left' ? -d.width / 2 + 4 : d.textAlign === 'right' ? d.width / 2 - 4 : 0
        ctx.fillText(d.text, tx, 0)
      }
      if (d.id === selectedId) {
        const hw = d.width / 2, hh = d.height / 2
        ctx.strokeStyle = '#6366f1'
        ctx.lineWidth = 1.5 * unitsPerPx()
        ctx.setLineDash([])
        ctx.strokeRect(-hw, -hh, d.width, d.height)
        // rotate handle
        ctx.beginPath(); ctx.moveTo(0, -hh); ctx.lineTo(0, -hh - ro); ctx.stroke()
        ctx.fillStyle = '#fff'
        ctx.beginPath(); ctx.arc(0, -hh - ro, hs * 0.75, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
        // corner handles
        for (const c of CORNERS) {
          const { sx, sy } = cornerSign(c)
          ctx.fillStyle = '#fff'
          ctx.fillRect(sx * hw - hs / 2, sy * hh - hs / 2, hs, hs)
          ctx.strokeRect(sx * hw - hs / 2, sy * hh - hs / 2, hs, hs)
        }
      }
      ctx.restore()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, selectedId, tshirtColour, trim, view, layout, area, areaCm, zoneLabel, guides, imagesReady])

  // Coalesce redraws to one per animation frame.
  const raf = useRef(0)
  useEffect(() => {
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf.current)
  }, [draw])

  const getPos = (e: { clientX: number; clientY: number }): Pt => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { x: (e.clientX - rect.left) * (W / rect.width), y: (e.clientY - rect.top) * (H / rect.height) }
  }

  /** Which part of which design is under the pointer (selected design first). */
  const pick = (p: Pt): { d: CanvasDesign; part: 'body' | 'rotate' | Corner } | null => {
    const r = hitRadius()
    const sel = shown.find(d => d.id === selectedId)
    if (sel) {
      const l = toLocal(p, sel)
      const hw = sel.width / 2, hh = sel.height / 2
      if (Math.hypot(l.x, l.y + hh + rotateOffset()) <= r) return { d: sel, part: 'rotate' }
      for (const c of CORNERS) {
        const { sx, sy } = cornerSign(c)
        if (Math.hypot(l.x - sx * hw, l.y - sy * hh) <= r) return { d: sel, part: c }
      }
      if (Math.abs(l.x) <= hw + r * 0.3 && Math.abs(l.y) <= hh + r * 0.3) return { d: sel, part: 'body' }
    }
    for (let i = shown.length - 1; i >= 0; i--) {
      const d = shown[i]
      const l = toLocal(p, d)
      if (Math.abs(l.x) <= d.width / 2 + 2 && Math.abs(l.y) <= d.height / 2 + 2) return { d, part: 'body' }
    }
    return null
  }

  /** Position of a point along the dragged corner's diagonal (0 = centre, 1 = the corner itself). */
  const alongDiagonal = (p: Pt, s: CanvasDesign, corner: Corner) => {
    const l = toLocal(p, s)
    const { sx, sy } = cornerSign(corner)
    return (l.x * sx * s.width / 2 + l.y * sy * s.height / 2) / ((s.width / 2) ** 2 + (s.height / 2) ** 2)
  }

  /**
   * Scale by `r` while the corner opposite the dragged one stays exactly where it is
   * (keeps the box's own aspect, so nothing jumps). Growth stops at the print-area edge
   * instead of pushing the design somewhere else.
   */
  const anchoredResize = (s: CanvasDesign, corner: Corner, r: number): Partial<CanvasDesign> => {
    const { sx, sy } = cornerSign(corner)
    const t = (s.rotation * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t)
    const cx0 = s.x + s.width / 2, cy0 = s.y + s.height / 2
    const lx = -sx * s.width / 2, ly = -sy * s.height / 2
    const ax = cx0 + lx * cos - ly * sin, ay = cy0 + lx * sin + ly * cos   // fixed (opposite) corner
    const boxAt = (k: number) => {
      const w = s.width * k, h = s.height * k
      const ox = sx * w / 2, oy = sy * h / 2
      const cx = ax + ox * cos - oy * sin, cy = ay + ox * sin + oy * cos
      return { x: cx - w / 2, y: cy - h / 2, width: w, height: h }
    }
    const eps = 0.01
    const inside = (b: { x: number; y: number; width: number; height: number }) =>
      b.x >= area.x - eps && b.y >= area.y - eps &&
      b.x + b.width <= area.x + area.width + eps && b.y + b.height <= area.y + area.height + eps
    const minR = (12 * unitsPerPx()) / Math.min(s.width, s.height)
    let k = Math.max(minR, r)
    if (!inside(boxAt(k))) {
      if (inside(boxAt(1)) && k > 1) {
        let lo = 1, hi = k                     // largest size that still fits, anchor unchanged
        for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (inside(boxAt(mid))) lo = mid; else hi = mid }
        k = lo
      }
    }
    const box = inside(boxAt(k)) ? boxAt(k) : clampDesignToArea(area, boxAt(k))
    return {
      ...box,
      ...(s.type === 'text' ? { fontSize: (s.fontSize || 24) * (box.width / s.width) } : {}),
    }
  }

  /** Scale a design about its centre (keeping its aspect), keep it in the area; text font follows. */
  const scaled = (s: CanvasDesign, width: number, rotation = s.rotation): Partial<CanvasDesign> => {
    const aspect = s.width / s.height
    let w = Math.max(12 * unitsPerPx(), width), h = w / aspect
    const fit = Math.min(1, area.width / w, area.height / h)
    w *= fit; h *= fit
    const cx = s.x + s.width / 2, cy = s.y + s.height / 2
    const box = clampDesignToArea(area, { x: cx - w / 2, y: cy - h / 2, width: w, height: h })
    return {
      ...box, rotation,
      ...(s.type === 'text' ? { fontSize: (s.fontSize || 24) * (box.width / s.width) } : {}),
    }
  }

  const snapRotation = (deg: number, force: boolean) => {
    const near = Math.round(deg / 15) * 15
    return force || Math.abs(deg - near) < 4 ? near : Math.round(deg)
  }

  const pinchInfo = () => {
    const [a, b] = [...pointers.current.values()]
    return { dist: Math.hypot(b.x - a.x, b.y - a.y), angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    touchMode.current = e.pointerType !== 'mouse'
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus({ preventScroll: true })
    const p = getPos(e)
    pointers.current.set(e.pointerId, p)

    // Second finger: pinch to scale + rotate the selected design.
    if (pointers.current.size === 2) {
      const sel = shown.find(d => d.id === (gesture.current?.id ?? selectedId))
      if (sel) {
        const { dist, angle } = pinchInfo()
        gesture.current = { kind: 'pinch', id: sel.id, d0: dist, a0: angle, start: sel }
      }
      return
    }
    const hit = pick(p)
    if (!hit) { onSelect(null); gesture.current = null; return }
    if (hit.d.id !== selectedId) onSelect(hit.d.id)
    const d = hit.d
    if (hit.part === 'rotate') {
      const c = { x: d.x + d.width / 2, y: d.y + d.height / 2 }
      gesture.current = { kind: 'rotate', id: d.id, startAngle: (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI, start: d }
    } else if (hit.part === 'body') {
      gesture.current = { kind: 'move', id: d.id, grab: { x: p.x - d.x, y: p.y - d.y }, start: d }
    } else {
      const a0 = alongDiagonal(p, d, hit.part)
      gesture.current = { kind: 'resize', id: d.id, corner: hit.part, a0: a0 > 0.2 ? a0 : 1, start: d }
    }
    downAt.current = p
    armed.current = false
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = getPos(e)
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, p)
    const g = gesture.current
    if (!g) {
      if (e.pointerType === 'mouse') {
        const hit = pick(p)
        setCursor(!hit ? 'default' : hit.part === 'body' ? 'move' : hit.part === 'rotate' ? 'grab'
          : (hit.part === 'tl' || hit.part === 'br') ? 'nwse-resize' : 'nesw-resize')
      }
      return
    }
    // A click (or a finger that only wobbles) must not move or resize anything.
    if (g.kind !== 'pinch' && !armed.current) {
      const dz = (touchMode.current ? 6 : 3) * unitsPerPx()
      if (downAt.current && Math.hypot(p.x - downAt.current.x, p.y - downAt.current.y) < dz) return
      armed.current = true
    }
    const s = g.start
    if (g.kind === 'move') {
      let x = p.x - g.grab.x, y = p.y - g.grab.y
      // Snap the design's centre to the print area's centre lines.
      const snap = 6 * unitsPerPx()
      const acx = area.x + area.width / 2, acy = area.y + area.height / 2
      const v = Math.abs(x + s.width / 2 - acx) < snap
      const h = Math.abs(y + s.height / 2 - acy) < snap
      if (v) x = acx - s.width / 2
      if (h) y = acy - s.height / 2
      if (v !== guides.v || h !== guides.h) setGuides({ v, h })
      setLive({ id: g.id, patch: clampDesignToArea(area, { x, y, width: s.width, height: s.height }) })
    } else if (g.kind === 'resize') {
      // Relative to where the handle was grabbed, so the size never jumps on the first move.
      // Measured from the fixed corner, so 1 = unchanged, 0 = collapsed onto the anchor.
      const along = alongDiagonal(p, s, g.corner)
      const r = (along + 1) / (g.a0 + 1)
      setLive({ id: g.id, patch: anchoredResize(s, g.corner, r) })
    } else if (g.kind === 'rotate') {
      const c = { x: s.x + s.width / 2, y: s.y + s.height / 2 }
      const a = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI
      setLive({ id: g.id, patch: { rotation: snapRotation(s.rotation + a - g.startAngle, e.shiftKey) } })
    } else if (g.kind === 'pinch' && pointers.current.size >= 2) {
      const { dist, angle } = pinchInfo()
      setLive({ id: g.id, patch: scaled(s, s.width * (dist / g.d0), snapRotation(s.rotation + angle - g.a0, false)) })
    }
  }

  const finish = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    // Lifting one finger of a pinch keeps the pinch result; wait for the last finger.
    if (g?.kind === 'pinch' && pointers.current.size > 0) return
    gesture.current = null
    setGuides({ v: false, h: false })
    if (g && live && live.id === g.id) onCommit(g.id, live.patch)
    setLive(null)
  }

  // Keyboard on laptops: arrows nudge 1 mm (Shift: 1 cm), Delete removes, Esc deselects.
  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const d = designs.find(x => x.id === selectedId)
    if (!d) return
    const step = layout.pxPerCm * (e.shiftKey ? 1 : 0.1)
    const moves: Record<string, Pt> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } }
    if (moves[e.key]) {
      e.preventDefault()
      onCommit(d.id, clampDesignToArea(area, { x: d.x + moves[e.key].x, y: d.y + moves[e.key].y, width: d.width, height: d.height }))
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && onDelete) {
      e.preventDefault(); onDelete(d.id)
    } else if (e.key === 'Escape') {
      onSelect(null)
    }
  }

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      role="application"
      aria-label="Design editor. Drag to move, use corner handles to resize, the top handle to rotate, or pinch with two fingers. Arrow keys nudge the selected design."
      className="w-full max-w-sm mx-auto touch-none select-none block outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-lg"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={e => { if (pointers.current.has(e.pointerId)) finish(e) }}
      onKeyDown={onKeyDown}
    />
  )
}
