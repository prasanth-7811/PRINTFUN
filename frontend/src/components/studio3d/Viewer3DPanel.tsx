import { forwardRef, useState } from 'react'
import Studio3D, { webglAvailable, type Studio3DHandle, type CameraView } from './Studio3D'
import type { CanvasDesign } from '../../types'
import { areaCm, type GarmentSpec, type Layout, type Rect, type PrintZone } from '../../config/printArea'

interface Props {
  productType?: string | null
  spec: GarmentSpec
  layout: Layout
  frontArea: Rect
  backArea: Rect
  frontZone: PrintZone
  colourHex: string
  frontDesigns: CanvasDesign[]
  backDesigns: CanvasDesign[]
  onUnavailable?: () => void
}

const VIEWS: { id: CameraView; label: string }[] = [
  { id: 'front', label: 'Front' }, { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' }, { id: 'right', label: 'Right' },
]

/** Interactive 3D garment preview (lazy-loaded). Mirrors the 2D editor live. */
const Viewer3DPanel = forwardRef<Studio3DHandle, Props>(function Viewer3DPanel(props, ref) {
  const [supported] = useState(webglAvailable)
  const [showBoundary, setShowBoundary] = useState(true)
  // Optional deep link: ?camera=back|left|right
  const [active, setActive] = useState<CameraView>(() => {
    const c = new URLSearchParams(window.location.search).get('camera')
    return c === 'back' || c === 'left' || c === 'right' ? c : 'front'
  })

  if (!supported) {
    return (
      <div className="aspect-[4/5] w-full rounded-2xl bg-zinc-50 border border-zinc-100 flex items-center justify-center p-6 text-center">
        <div>
          <p className="font-semibold text-sm text-zinc-900">3D preview isn&apos;t supported on this device</p>
          <p className="text-xs text-zinc-500 mt-1">Your browser has WebGL turned off. The 2D editor has every design tool, so you can keep designing there.</p>
          {props.onUnavailable && (
            <button onClick={props.onUnavailable} className="mt-3 text-xs font-semibold underline">Back to 2D editor</button>
          )}
        </div>
      </div>
    )
  }

  const go = (v: CameraView) => {
    setActive(v)
    if (ref && typeof ref !== 'function') ref.current?.setView(v)
  }

  return (
    <div className="w-full">
      <div className="relative aspect-[4/5] w-full rounded-2xl overflow-hidden bg-zinc-100 touch-none"
        role="img" aria-label="Interactive 3D preview of your garment. Drag to rotate, scroll or pinch to zoom.">
        <Studio3D ref={ref} initialView={active} productType={props.productType} colourHex={props.colourHex}
          printSpec={props.spec} frontArea={props.frontArea} backArea={props.backArea} frontZone={props.frontZone}
          frontDesigns={props.frontDesigns} backDesigns={props.backDesigns} showBoundary={showBoundary} />
        <p className="absolute bottom-2 left-0 right-0 text-center text-[11px] text-zinc-500 pointer-events-none">
          Drag to rotate · Scroll/pinch to zoom · Right-drag to pan
        </p>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-1.5" role="group" aria-label="Camera view">
        {VIEWS.map(v => (
          <button key={v.id} onClick={() => go(v.id)} aria-pressed={active === v.id}
            className={`py-1.5 text-xs rounded-lg border transition-colors ${active === v.id ? 'bg-black text-white border-black' : 'border-zinc-200 hover:bg-zinc-50'}`}>
            {v.label}
          </button>
        ))}
      </div>
      <label className="mt-2 flex items-center gap-2 text-xs text-zinc-600">
        <input type="checkbox" checked={showBoundary} onChange={e => setShowBoundary(e.target.checked)} />
        Show printable area ({props.frontZone === 'logo' ? 'logo' : 'front'} {areaCm(props.spec, 'front', props.frontZone).width}×{areaCm(props.spec, 'front', props.frontZone).height} cm,
        back {areaCm(props.spec, 'back', 'full').width}×{areaCm(props.spec, 'back', 'full').height} cm)
      </label>
    </div>
  )
})

export default Viewer3DPanel
