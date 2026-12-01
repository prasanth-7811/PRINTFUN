import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, Decal } from '@react-three/drei'
import * as THREE from 'three'
import type { CanvasDesign } from '../../types'
import { fabricMaps, stitchTexture, type FabricKind } from './fabric'
import { renderPrintArea } from './printTexture'
import {
  buildBody, buildSleeve, sleeveTransform, ringTube, band, buildPoloCollar, buildHood,
  buildPocket, pocketSeam, printPlacement, specFor, bodyRadiiAt, CM_PER_UNIT, type GarmentSpec,
} from './garmentGeometry'
import { areaCm, type GarmentSpec as PrintSpec, type Rect, type PrintZone } from '../../config/printArea'

export type CameraView = 'front' | 'back' | 'left' | 'right'
export interface Studio3DHandle {
  setView: (v: CameraView) => void
  /** Render the garment from one side and return a JPEG data URL. */
  snapshot: (v: 'front' | 'back') => Promise<string>
}

interface Props {
  productType?: string | null
  /** Real garment measurements + the exact print areas used by the 2D editor. */
  printSpec: PrintSpec
  frontArea: Rect
  backArea: Rect
  frontZone: PrintZone
  colourHex: string
  frontDesigns: CanvasDesign[]
  backDesigns: CanvasDesign[]
  showBoundary: boolean
  initialView?: CameraView
}

const TARGET = new THREE.Vector3(0, 1.75, 0)
const DIST = 10.4
const VIEW_POS: Record<CameraView, THREE.Vector3> = {
  front: new THREE.Vector3(0, 1.95, DIST),
  back: new THREE.Vector3(0, 1.95, -DIST),
  left: new THREE.Vector3(-DIST, 1.95, 0),
  right: new THREE.Vector3(DIST, 1.95, 0),
}

/** Live CanvasTexture of one side's print area, re-rendered on every change. */
function usePrintTexture(designs: CanvasDesign[], area: Rect, showBoundary: boolean, darkGarment: boolean) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null)
  useEffect(() => {
    let alive = true
    renderPrintArea(designs, area, showBoundary, darkGarment ? 'rgba(255,255,255,0.8)' : 'rgba(79,70,229,0.85)').then(canvas => {
      if (!alive) return
      const t = new THREE.CanvasTexture(canvas)
      t.colorSpace = THREE.SRGBColorSpace
      t.anisotropy = 8
      setTexture(prev => { prev?.dispose(); return t })
    })
    return () => { alive = false }
  }, [designs, area, showBoundary, darkGarment])
  return texture
}

function Garment({ spec, colourHex, frontTex, backTex, front, back }: {
  spec: GarmentSpec; colourHex: string
  frontTex: THREE.Texture | null; backTex: THREE.Texture | null
  front: ReturnType<typeof printPlacement>; back: ReturnType<typeof printPlacement>
}) {
  const fabric: FabricKind = spec.kind === 'polo' ? 'pique' : spec.kind === 'hoodie' ? 'fleece' : 'jersey'
  const { normal, rough } = fabricMaps(fabric)
  const body = useMemo(() => buildBody(spec), [spec])
  const sleeveGeo = useMemo(() => buildSleeve(spec), [spec])
  const sleeves = useMemo(() => ([1, -1] as const).map(s => sleeveTransform(spec, s)), [spec])
  const neckRib = useMemo(() => ringTube(body.neckRing, spec.kind === 'hoodie' ? 0.035 : 0.045), [body, spec.kind])
  const collar = useMemo(() => (spec.kind === 'polo' ? buildPoloCollar(body.neckRing) : null), [body, spec.kind])
  const hood = useMemo(() => (spec.kind === 'hoodie' ? buildHood() : null), [spec.kind])
  const pocket = useMemo(() => (spec.kind === 'hoodie' ? buildPocket(spec) : null), [spec])
  const seam = useMemo(() => (spec.kind === 'hoodie' ? pocketSeam(spec) : null), [spec])
  const seamMat = useMemo(() => new THREE.MeshStandardMaterial({
    color: new THREE.Color(colourHex).multiplyScalar(0.6), roughness: 0.9 }), [colourHex])
  const hemRx = spec.hem[0], hemRz = spec.hem[1]

  const material = useMemo(() => new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colourHex), roughness: fabric === 'fleece' ? 0.95 : 0.88,
    roughnessMap: rough, normalMap: normal,
    normalScale: new THREE.Vector2(fabric === 'pique' ? 0.55 : 0.35, fabric === 'pique' ? 0.55 : 0.35),
    // Sheen tinted to the garment colour: a white sheen washed dark fabrics out to grey.
    sheen: 0.4, sheenRoughness: 0.8, sheenColor: new THREE.Color(colourHex).lerp(new THREE.Color('#ffffff'), 0.4),
    side: THREE.DoubleSide,
  }), [colourHex, fabric, normal, rough])
  const ribMaterial = useMemo(() => {
    const m = material.clone()
    m.color = new THREE.Color(colourHex).multiplyScalar(0.92)
    m.normalScale = new THREE.Vector2(0.8, 0.8)
    return m
  }, [material, colourHex])
  const stitchMat = useMemo(() => new THREE.MeshBasicMaterial({
    map: stitchTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }), [])
  useEffect(() => () => { material.dispose(); ribMaterial.dispose() }, [material, ribMaterial])

  const isHoodie = spec.kind === 'hoodie'
  const ribH = isHoodie ? 0.3 : 0.0
  const neckFrontY = spec.bodyHeight + spec.yokeRise - spec.scoop
  // Front surface depth at height y (for trims that sit on the chest).
  const frontZ = (y: number) => bodyRadiiAt(spec, Math.min(y, spec.bodyHeight))[1] * 0.97

  return (
    <group>
      <mesh geometry={body.geometry} material={material} castShadow receiveShadow>
        {frontTex && (
          <Decal position={front.position} rotation={front.rotation} scale={front.scale}>
            <meshStandardMaterial map={frontTex} transparent alphaTest={0.02} polygonOffset polygonOffsetFactor={-4}
              roughness={0.85} metalness={0} depthWrite={false} />
          </Decal>
        )}
        {backTex && (
          <Decal position={back.position} rotation={back.rotation} scale={back.scale}>
            <meshStandardMaterial map={backTex} transparent alphaTest={0.02} polygonOffset polygonOffsetFactor={-4}
              roughness={0.85} metalness={0} depthWrite={false} />
          </Decal>
        )}
      </mesh>

      {sleeves.map((t, i) => (
        <group key={i}>
          <mesh geometry={sleeveGeo} material={material} position={t.center} quaternion={t.quat} castShadow />
          {/* Cuff: rib on hoodie/polo, stitched hem on tees */}
          <mesh position={t.end.clone().addScaledVector(t.dir, -0.06)} quaternion={t.quat}
            geometry={band(spec.sleeveRadius[1] + 0.012, (spec.sleeveRadius[1] + 0.012) * 0.88, isHoodie ? 0.32 : 0.1)}
            material={isHoodie || spec.kind === 'polo' ? ribMaterial : material} />
          <mesh position={t.end.clone().addScaledVector(t.dir, -0.16)} quaternion={t.quat}
            geometry={band(spec.sleeveRadius[1] + 0.03, (spec.sleeveRadius[1] + 0.03) * 0.88, 0.02)} material={stitchMat} />
        </group>
      ))}

      {/* Neck rib */}
      {spec.kind !== 'polo' && <mesh geometry={neckRib} material={ribMaterial} castShadow />}

      {/* Hem: rib band on hoodies, double-needle stitch on the rest */}
      {isHoodie && (
        <mesh position={[0, ribH / 2 - 0.02, 0]} geometry={band(hemRx + 0.012, hemRz + 0.012, ribH)} material={ribMaterial} />
      )}
      <mesh position={[0, ribH + 0.12, 0]} geometry={band(hemRx + 0.006, hemRz + 0.006, 0.02)} material={stitchMat} />

      {collar && (
        <>
          <mesh geometry={collar} material={ribMaterial} castShadow />
          {/* Placket + buttons */}
          <mesh position={[0, neckFrontY - 0.34, frontZ(neckFrontY - 0.34) + 0.012]}>
            <boxGeometry args={[0.2, 0.62, 0.025]} />
            <primitive object={ribMaterial} attach="material" />
          </mesh>
          {[0.15, 0.38].map(dy => (
            <mesh key={dy} rotation={[Math.PI / 2, 0, 0]}
              position={[0, neckFrontY - dy - 0.08, frontZ(neckFrontY - dy - 0.08) + 0.03]}>
              <cylinderGeometry args={[0.035, 0.035, 0.02, 16]} />
              <meshStandardMaterial color="#f5f5f4" roughness={0.3} />
            </mesh>
          ))}
        </>
      )}

      {hood && (
        <mesh geometry={hood} material={material} castShadow
          position={[0, spec.bodyHeight + spec.yokeRise - 0.02, -0.5]} rotation={[-1.0, 0, 0]} />
      )}
      {isHoodie && (
        <>
          {pocket && <mesh geometry={pocket} material={ribMaterial} castShadow receiveShadow />}
          {seam && <mesh geometry={seam} material={seamMat} />}
          {[-0.17, 0.17].map(x => (
            <group key={x}>
              <mesh position={[x, neckFrontY - 0.36, frontZ(neckFrontY - 0.36) + 0.03]}>
                <cylinderGeometry args={[0.018, 0.018, 0.7, 8]} />
                <meshStandardMaterial color="#f4f4f5" roughness={0.8} />
              </mesh>
              <mesh position={[x, neckFrontY - 0.73, frontZ(neckFrontY - 0.73) + 0.03]}>
                <cylinderGeometry args={[0.024, 0.024, 0.08, 8]} />
                <meshStandardMaterial color="#a1a1aa" metalness={0.6} roughness={0.35} />
              </mesh>
            </group>
          ))}
        </>
      )}
    </group>
  )
}

/** Soft radial floor shadow (no visible floor edge). */
function SoftShadow() {
  const texture = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 256
    const ctx = c.getContext('2d')!
    const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128)
    g.addColorStop(0, 'rgba(0,0,0,0.32)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 256, 256)
    return new THREE.CanvasTexture(c)
  }, [])
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0]}>
      <planeGeometry args={[3.6, 2.2]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  )
}

function CameraRig({ controlsRef, desired }: { controlsRef: React.RefObject<any>; desired: React.RefObject<THREE.Vector3 | null> }) {
  const { camera } = useThree()
  useFrame(() => {
    const goal = desired.current
    if (!goal) return
    camera.position.lerp(goal, 0.12)
    controlsRef.current?.target.lerp(TARGET, 0.12)
    controlsRef.current?.update()
    if (camera.position.distanceTo(goal) < 0.01) desired.current = null
  })
  return null
}

function Snapshotter({ register }: { register: (fn: (v: 'front' | 'back') => Promise<string>) => void }) {
  const { gl, scene, camera } = useThree()
  useEffect(() => {
    register(async (v) => {
      const cam = camera as THREE.PerspectiveCamera
      const saved = cam.position.clone()
      cam.position.copy(VIEW_POS[v])
      cam.lookAt(TARGET)
      gl.render(scene, cam)
      const url = gl.domElement.toDataURL('image/jpeg', 0.85)
      cam.position.copy(saved)
      cam.lookAt(TARGET)
      return url
    })
  }, [gl, scene, camera, register])
  return null
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

const Studio3D = forwardRef<Studio3DHandle, Props>(function Studio3D(
  { printSpec, frontArea, backArea, frontZone, colourHex, frontDesigns, backDesigns, showBoundary, initialView = 'front' }, ref,
) {
  const spec = useMemo(() => specFor(printSpec.kind), [printSpec.kind])
  // Kids garments are modelled at true size relative to adults.
  const k = printSpec.kids ? printSpec.chest / 52 : 1
  const front = useMemo(() => printPlacement(spec, 'front', areaCm(printSpec, 'front', frontZone), CM_PER_UNIT * k), [spec, printSpec, frontZone, k])
  const back = useMemo(() => printPlacement(spec, 'back', areaCm(printSpec, 'back', 'full'), CM_PER_UNIT * k), [spec, printSpec, k])
  const dark = useMemo(() => { const c = new THREE.Color(colourHex); return c.r * 0.299 + c.g * 0.587 + c.b * 0.114 < 0.5 }, [colourHex])
  const frontTex = usePrintTexture(frontDesigns, frontArea, showBoundary, dark)
  const backTex = usePrintTexture(backDesigns, backArea, showBoundary, dark)
  const controlsRef = useRef<any>(null)
  const desired = useRef<THREE.Vector3 | null>(null)
  const snapRef = useRef<((v: 'front' | 'back') => Promise<string>) | null>(null)

  useImperativeHandle(ref, () => ({
    setView: (v) => { desired.current = VIEW_POS[v].clone() },
    snapshot: async (v) => {
      if (!snapRef.current) throw new Error('3D view not ready')
      return snapRef.current(v)
    },
  }), [])

  return (
    <Canvas shadows dpr={[1, 2]} gl={{ preserveDrawingBuffer: true, antialias: true }}
      camera={{ position: VIEW_POS[initialView].toArray(), fov: 32, near: 0.1, far: 100 }}
      onCreated={({ gl }) => {
        // Neutral tone mapping keeps garment and print colours close to the real
        // swatch (ACES shifted hues and lifted blacks to grey).
        gl.toneMapping = THREE.NeutralToneMapping
        gl.outputColorSpace = THREE.SRGBColorSpace
        gl.setClearColor('#f4f4f5')
      }}>
      <hemisphereLight args={['#ffffff', '#d4d4d8', 0.7]} />
      <directionalLight position={[4, 7, 6]} intensity={1.35} castShadow
        shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-bias={-0.0004} />
      <directionalLight position={[-5, 4, -6]} intensity={1.05} />
      <directionalLight position={[5, 3, -5]} intensity={0.5} />
      <directionalLight position={[0, 2, 8]} intensity={0.35} />
      <directionalLight position={[-6, 5, 3]} intensity={0.45} />
      <group scale={k}>
        <Garment spec={spec} colourHex={colourHex} frontTex={frontTex} backTex={backTex} front={front} back={back} />
      </group>
      <SoftShadow />
      <OrbitControls ref={controlsRef} target={TARGET} enablePan enableDamping
        minDistance={3.5} maxDistance={16} maxPolarAngle={Math.PI * 0.85} />
      <CameraRig controlsRef={controlsRef} desired={desired} />
      <Snapshotter register={fn => { snapRef.current = fn }} />
    </Canvas>
  )
})

export default Studio3D
