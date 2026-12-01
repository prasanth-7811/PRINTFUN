import { useRef, useEffect, useState, useCallback } from 'react'
import type { CanvasDesign } from '../../types'
import { type StudioView, type Layout, type Rect, type AreaCm, clampDesignToArea } from '../../config/printArea'
import { drawGarment } from './garment2d'

interface Props {
  designs: CanvasDesign[]
  selectedId: string | null
  tshirtColour: string
  view: StudioView
  onSelect: (id: string | null) => void
  onUpdate: (id: string, updates: Partial<CanvasDesign>) => void
  onRotate?: (id: string, rotation: number) => void
  onResizeEnd?: () => void
  /** True-to-scale garment layout and the active print area (px + real cm). */
  layout: Layout
  area: Rect
  areaCm: AreaCm
  zoneLabel: string
}

export default function TshirtCanvas({
  designs,
  selectedId,
  tshirtColour,
  view,
  onSelect,
  onUpdate,
  onRotate,
  onResizeEnd,
  layout,
  area,
  areaCm,
  zoneLabel,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [dragging, setDragging] = useState(false)
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 })
  const [resizing, setResizing] = useState(false)
  const [resizeStart, setResizeStart] = useState({
    x: 0, y: 0, w: 0, h: 0, ox: 0, oy: 0, aspect: 1, corner: 'br',
  })
  const [rotating, setRotating] = useState(false)
  const [rotateStart, setRotateStart] = useState({ x: 0, y: 0, angle: 0 })
  const [cursor, setCursor] = useState('crosshair')

  const imagesCache = useRef<Record<string, HTMLImageElement>>({})

  const PRINT_AREA = area

  const loadImage = useCallback((src: string): Promise<HTMLImageElement> => {
    if (imagesCache.current[src]) return Promise.resolve(imagesCache.current[src])
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => { imagesCache.current[src] = img; resolve(img) }
      img.onerror = reject
      img.src = src
    })
  }, [])

  const draw = useCallback(async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // HiDPI / Retina: scale canvas buffer to device pixel ratio for sharp rendering.
    const dpr = window.devicePixelRatio || 1
    const cssW = 400
    const cssH = 480
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr
      canvas.height = cssH * dpr
      // Fluid on small screens; getPos() maps pointer coords back to 400×480.
      canvas.style.width = '100%'
      canvas.style.height = 'auto'
      canvas.style.aspectRatio = `${cssW} / ${cssH}`
      ctx.scale(dpr, dpr)
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height)

    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    // Garment drawn to real proportions (same measurements as the print areas)
    drawGarment(ctx, layout, view, tshirtColour)

    // Printable area
    ctx.save()
    // Light outline on dark garments, indigo on light ones, so the boundary is always visible.
    const n = parseInt(tshirtColour.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
    const dark = ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.85)' : 'rgba(79,70,229,0.8)'
    ctx.lineWidth = 1.2
    ctx.setLineDash([5, 4])
    ctx.strokeRect(PRINT_AREA.x, PRINT_AREA.y, PRINT_AREA.width, PRINT_AREA.height)
    ctx.restore()

    ctx.save()
    // Label sits just inside the top of the area so it never clips off-canvas.
    const label = `${zoneLabel} · ${areaCm.width} × ${areaCm.height} cm`
    ctx.font = '600 9px Inter, sans-serif'
    const tw = ctx.measureText(label).width
    const lx = Math.min(Math.max(PRINT_AREA.x, 4), 400 - tw - 8)
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    ctx.fillRect(lx, PRINT_AREA.y + 2, tw + 6, 12)
    ctx.fillStyle = 'rgba(79,70,229,0.95)'
    ctx.fillText(label, lx + 3, PRINT_AREA.y + 11)
    ctx.restore()

    // Draw designs
    for (const d of designs) {
      ctx.save()
      const cx = d.x + d.width / 2
      const cy = d.y + d.height / 2
      ctx.translate(cx, cy)
      ctx.rotate((d.rotation * Math.PI) / 180)

      if (d.type === 'image' && d.src) {
        try {
          const img = await loadImage(d.src)
          ctx.drawImage(img, -d.width / 2, -d.height / 2, d.width, d.height)
        } catch {}
      } else if (d.type === 'text' && d.text) {
        ctx.font = `${d.fontWeight || 'normal'} ${d.fontSize || 24}px ${d.fontFamily || 'Inter, sans-serif'}`
        ctx.fillStyle = d.color || '#000000'
        ctx.textAlign = (d.textAlign as CanvasTextAlign) || 'center'
        ctx.letterSpacing = `${d.letterSpacing || 0}px`
        // Align inside the text box and centre vertically, so the printed text sits exactly in its box.
        ctx.textBaseline = 'middle'
        const tx = d.textAlign === 'left' ? -d.width / 2 + 4 : d.textAlign === 'right' ? d.width / 2 - 4 : 0
        ctx.fillText(d.text, tx, 0)
      }

      // Selection handles
      if (d.id === selectedId) {
        ctx.strokeStyle = '#6366f1'
        ctx.lineWidth = 2
        ctx.setLineDash([])
        ctx.strokeRect(-d.width / 2 - 4, -d.height / 2 - 4, d.width + 8, d.height + 8)

        // Corner resize handles — drag any one to scale the artwork
        ctx.fillStyle = '#6366f1'
        const hw = d.width / 2 + 4
        const hh = d.height / 2 + 4
        ctx.fillRect(hw - 5, hh - 5, 10, 10)   // bottom-right
        ctx.fillRect(-hw - 5, hh - 5, 10, 10)  // bottom-left
        ctx.fillRect(hw - 5, -hh - 5, 10, 10)  // top-right
        ctx.fillRect(-hw - 5, -hh - 5, 10, 10) // top-left

        // Rotate handle (top-center)
        ctx.beginPath()
        ctx.moveTo(0, -d.height / 2 - 20)
        ctx.lineTo(0, -d.height / 2 - 35)
        ctx.strokeStyle = '#6366f1'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.fillStyle = '#6366f1'
        ctx.beginPath()
        ctx.arc(0, -d.height / 2 - 35, 6, 0, Math.PI * 2)
        ctx.fill()
      }

      ctx.restore()
    }
  }, [designs, selectedId, tshirtColour, view, loadImage, layout, area, areaCm, zoneLabel])

  useEffect(() => { draw() }, [draw])

  const getPos = (e: React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    // Use CSS pixel coordinates — the canvas ctx is already scaled by DPR internally.
    const scaleX = 400 / rect.width
    const scaleY = 480 / rect.height
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY }
  }

  const hitTest = (pos: { x: number; y: number }) => {
    for (let i = designs.length - 1; i >= 0; i--) {
      const d = designs[i]
      const dx = pos.x - (d.x + d.width / 2)
      const dy = pos.y - (d.y + d.height / 2)
      const rad = (-d.rotation * Math.PI) / 180
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad)
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad)
      if (Math.abs(lx) <= d.width / 2 + 4 && Math.abs(ly) <= d.height / 2 + 4) return d
    }
    return null
  }

  const isOnResizeHandle = (pos: { x: number; y: number }, d: CanvasDesign) => {
    const l = d.x - 4, r = d.x + d.width + 4
    const t = d.y - 4, b = d.y + d.height + 4
    const nearX = Math.abs(pos.x - l) < 12 || Math.abs(pos.x - r) < 12
    const nearY = Math.abs(pos.y - t) < 12 || Math.abs(pos.y - b) < 12
    return nearX && nearY
  }

  const getResizeCorner = (pos: { x: number; y: number }, d: CanvasDesign) => {
    const l = d.x - 4, r = d.x + d.width + 4
    const t = d.y - 4, b = d.y + d.height + 4
    const nearL = Math.abs(pos.x - l) < 12
    const nearR = Math.abs(pos.x - r) < 12
    const nearT = Math.abs(pos.y - t) < 12
    const nearB = Math.abs(pos.y - b) < 12
    if (nearR && nearB) return 'br'
    if (nearL && nearB) return 'bl'
    if (nearR && nearT) return 'tr'
    if (nearL && nearT) return 'tl'
    return null
  }

  const isOnRotateHandle = (pos: { x: number; y: number }, d: CanvasDesign) => {
    const cx = d.x + d.width / 2
    const cy = d.y - d.height / 2 - 35
    return Math.hypot(pos.x - cx, pos.y - cy) < 15
  }

  const cursorFor = (pos: { x: number; y: number }) => {
    const d = designs.find(x => x.id === selectedId)
    if (d && isOnRotateHandle(pos, d)) return 'grab'
    if (d && isOnResizeHandle(pos, d)) return 'nwse-resize'
    if (d && hitTest(pos)) return 'move'
    return 'crosshair'
  }

  const clampToPrintArea = (x: number, y: number, w: number, h: number) =>
    clampDesignToArea(area, { x, y, width: w, height: h })

  const onMouseDown = (e: React.MouseEvent) => {
    const pos = getPos(e)
    const hit = hitTest(pos)
    if (!hit) { onSelect(null); return }
    onSelect(hit.id)
    if (isOnResizeHandle(pos, hit)) {
      setResizing(true)
      const aspect = hit.originalWidth && hit.originalHeight
        ? hit.originalWidth / hit.originalHeight
        : hit.width / hit.height
      const corner = getResizeCorner(pos, hit) || 'br'
      setResizeStart({
        x: pos.x, y: pos.y,
        w: hit.width, h: hit.height,
        ox: hit.x, oy: hit.y,
        aspect, corner,
      })
    } else if (isOnRotateHandle(pos, hit)) {
      setRotating(true)
      const cx = hit.x + hit.width / 2
      const cy = hit.y + hit.height / 2
      setRotateStart({ x: pos.x, y: pos.y, angle: hit.rotation })
    } else {
      setDragging(true)
      setDragStart({ x: pos.x - hit.x, y: pos.y - hit.y })
    }
  }

  const onMouseMove = (e: React.MouseEvent) => {
    if (!selectedId) return
    const pos = getPos(e)
    const d = designs.find(x => x.id === selectedId)
    if (!d) return

    if (dragging) {
      const nx = pos.x - dragStart.x
      const ny = pos.y - dragStart.y
      const clamped = clampToPrintArea(nx, ny, d.width, d.height)
      onUpdate(selectedId, clamped)
    } else if (resizing) {
      const { aspect, ox, oy, w: sw, h: sh, corner } = resizeStart
      const dx = pos.x - resizeStart.x
      const dy = pos.y - resizeStart.y

      // Use both axes: pick whichever gives larger delta, respecting corner direction
      const xSign = (corner === 'br' || corner === 'tr') ? 1 : -1
      const ySign = (corner === 'br' || corner === 'bl') ? 1 : -1
      const dwFromX = dx * xSign
      const dwFromY = dy * ySign * aspect
      const dw = Math.abs(dwFromX) >= Math.abs(dwFromY) ? dwFromX : dwFromY

      let nw = Math.max(20, sw + dw)
      let nh = nw / aspect

      // Cap to print area
      const area = PRINT_AREA
      if (nw > area.width) { nw = area.width; nh = nw / aspect }
      if (nh > area.height) { nh = area.height; nw = nh * aspect }

      // Anchor the opposite corner
      let nx = ox, ny = oy
      if (corner === 'br') { nx = ox; ny = oy }
      else if (corner === 'bl') { nx = ox + sw - nw; ny = oy }
      else if (corner === 'tr') { nx = ox; ny = oy + sh - nh }
      else { nx = ox + sw - nw; ny = oy + sh - nh }  // tl

      const clamped = clampToPrintArea(nx, ny, nw, nh)
      onUpdate(selectedId, { width: clamped.width, height: clamped.height, x: clamped.x, y: clamped.y })
    } else if (rotating && onRotate) {
      const cx = d.x + d.width / 2
      const cy = d.y + d.height / 2
      const dx1 = rotateStart.x - cx
      const dy1 = rotateStart.y - cy
      const dx2 = pos.x - cx
      const dy2 = pos.y - cy
      const angle1 = Math.atan2(dy1, dx1) * 180 / Math.PI
      const angle2 = Math.atan2(dy2, dx2) * 180 / Math.PI
      let newAngle = rotateStart.angle + (angle2 - angle1)
      newAngle = Math.round(newAngle / 15) * 15 // Snap to 15 degrees
      onRotate(selectedId, newAngle)
    }
  }

  const onMouseUp = () => {
    const wasResizing = resizing
    setDragging(false); setResizing(false); setRotating(false)
    if (wasResizing) onResizeEnd?.()
  }

  return (
    <canvas
      ref={canvasRef}
      className="w-full max-w-sm mx-auto touch-none select-none block"
      style={{ cursor }}
      // Pointer events cover mouse, touch and pen, so the editor works on phones.
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onMouseDown(e) }}
      onPointerMove={(e) => { onMouseMove(e); setCursor(cursorFor(getPos(e))) }}
      onPointerUp={onMouseUp}
      onPointerCancel={onMouseUp}
    />
  )
}