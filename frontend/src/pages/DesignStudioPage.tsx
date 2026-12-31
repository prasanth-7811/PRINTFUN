import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { Trash2, Copy, Undo2, Redo2, Type, ShoppingCart, RotateCw, Minus, Plus, Lock, Unlock, ImagePlus, MessageCircle } from 'lucide-react'
import { nanoid } from 'nanoid'
import { useQuery } from '@tanstack/react-query'
import TshirtCanvas from '../components/studio/TshirtCanvas'
import UploadPanel from '../components/studio/UploadPanel'
import PricePanel from '../components/studio/PricePanel'
import SizeGuide from '../components/shop/SizeGuide'
import QualityIndicator from '../components/studio/QualityIndicator'
import { render2DPreview } from '../components/studio/printTexture'
import { persistImage, shrinkDataUrl } from '../utils/persistImage'
import { loadLocal, saveLocal, removeLocal } from '../utils/localStore'
import { DRAFT_KEY, type StudioDraft } from '../utils/studioDraft'
import { waLink } from '../utils/whatsapp'

import type { CanvasDesign, Audience, ProductColour } from '../types'
import { useAuth } from '../contexts/AuthContext'
import { useCart, type CartLineRef } from '../contexts/CartContext'
import { PRINT_OPTIONS, BRAND, type PrintOptionId } from '../config/brand'
import { useStoreSettings, printCharge, courierCharge as courierChargeFor } from '../hooks/useStoreSettings'
import { productService } from '../services/products'
import {
  type StudioView, type Rect, garmentSpec, garmentLayout, areaRect, areaCm, zoneFor,
  fitDesignToArea, clampDesignToArea, refitDesigns, designCm,
} from '../config/printArea'

/** Full-resolution version of a library image (Unsplash URLs carry a width parameter). */
function hiResImage(src: string) {
  return /images\.unsplash\.com/.test(src) ? src.replace(/([?&])w=\d+/, '$1w=2000').replace(/([?&])q=\d+/, '$1q=90') : src
}
function isDarkHex(hex: string) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128
}

const FALLBACK_COLOURS: ProductColour[] = [
  { name: 'Black', hex: '#1a1a1a' },
  { name: 'White', hex: '#f5f5f5' },
  { name: 'Grey', hex: '#9ca3af' },
  { name: 'Navy', hex: '#1e3a5f' },
  { name: 'Red', hex: '#dc2626' },
  { name: 'Green', hex: '#16a34a' },
  { name: 'Yellow', hex: '#eab308' },
  { name: 'Purple', hex: '#7c3aed' },
]
const FALLBACK_SIZES = ['M', 'L', 'XL']
const FONTS = ['Inter', 'Georgia', 'Impact', 'Courier New', 'Arial Black']

type View = StudioView

/** Space in a text box that does not grow with the font size (letter spacing + padding), in px. */
const textPad = (d: { text?: string; letterSpacing?: number }) => (d.letterSpacing || 0) * (d.text?.length || 0) + 8

interface DesignWithView {
  front: CanvasDesign[]
  back: CanvasDesign[]
}

export default function DesignStudioPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const { isAuthenticated } = useAuth()
  const { addItem } = useCart()

  const [colour, setColour] = useState<ProductColour>(FALLBACK_COLOURS[0])
  const [view, setView] = useState<View>('front')
  const [cartError, setCartError] = useState('')
  const [frontDesigns, setFrontDesigns] = useState<CanvasDesign[]>([])
  const [backDesigns, setBackDesigns] = useState<CanvasDesign[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [sizeQty, setSizeQty] = useState<Record<string, number>>({})
  const [history, setHistory] = useState<DesignWithView[]>([])
  const [historyIdx, setHistoryIdx] = useState(-1)
  const [activeTab, setActiveTab] = useState<'upload' | 'text'>('upload')
  const [textInput, setTextInput] = useState('Your Text')
  const textColorTouched = useRef(false)
  const [textFont, setTextFont] = useState('Inter')
  const [textSize, setTextSize] = useState(32)
  const [textColor, setTextColor] = useState('#000000')
  const [textWeight, setTextWeight] = useState('normal')
  const [textAlign, setTextAlign] = useState<'left' | 'center' | 'right'>('center')
  const [letterSpacing, setLetterSpacing] = useState(0)
  const [addingToCart, setAddingToCart] = useState(false)
  const [lockAspect, setLockAspect] = useState(true)
  const [printOptionId, setPrintOptionId] = useState<PrintOptionId>('none')

  // --- Resolve the product + variant being customised ---------------------
  const productIdParam = searchParams.get('product')
  const { data: paramProduct } = useQuery({
    queryKey: ['product', productIdParam],
    queryFn: () => productService.getProduct(productIdParam!),
    enabled: !!productIdParam,
  })
  // Live catalogue for the garment picker (and the default when the studio is
  // opened without a ?product= link).
  const { data: catalogue } = useQuery({
    queryKey: ['studio-catalogue'],
    queryFn: () => productService.getProducts({ per_page: 50 }),
  })
  const studioProducts = (catalogue?.items || []).filter(p => !p.coming_soon)
  // Opened without a product (e.g. from a design): start on the round neck T-shirt.
  const defaultProduct = studioProducts.find(p => p.type === 'Round Neck') || studioProducts[0]
  const product = paramProduct ?? (productIdParam ? undefined : defaultProduct)
  const chooseProduct = (id: string) => {
    const next = new URLSearchParams(searchParams)
    next.set('product', id)
    next.delete('variant')
    setSearchParams(next, { replace: true })
  }

  const audienceParam = (searchParams.get('audience') as Audience | null) || null
  const variantParam = searchParams.get('variant')

  const variant = useMemo(() => {
    if (!product) return null
    const variants = product.variants || []
    if (variantParam) {
      const byId = variants.find(v => String(v.id) === variantParam)
      if (byId) return byId
    }
    const wantedAudience = audienceParam || 'adults'
    return variants.find(v => v.audience === wantedAudience && v.configured && v.is_active)
      || variants.find(v => v.configured && v.is_active)
      || variants[0]
      || null
  }, [product, variantParam, audienceParam])

  // Only the colours/sizes this variant actually offers.
  const productColours = variant?.colours?.length ? variant.colours : (product?.colours?.length ? product.colours : FALLBACK_COLOURS)
  const productSizes = variant?.sizes?.length ? variant.sizes : (product?.sizes?.length ? product.sizes : FALLBACK_SIZES)
  const unitPrice = variant?.price ?? product?.base_price ?? 0
  const buyable = !!(variant && variant.configured && !variant.coming_soon && !product?.coming_soon)

  // True-to-scale garment + print areas for this product/audience/print option.
  const spec = useMemo(() => garmentSpec(product?.type, variant?.audience), [product?.type, variant?.audience])
  const layout = useMemo(() => garmentLayout(spec), [spec])
  const frontZone = zoneFor('front', printOptionId)
  const frontArea = useMemo(() => areaRect(layout, 'front', frontZone), [layout, frontZone])
  const backArea = useMemo(() => areaRect(layout, 'back', 'full'), [layout])
  const areaFor = (v: StudioView) => (v === 'front' ? frontArea : backArea)
  const activeArea = areaFor(view)
  const activeAreaCm = areaCm(spec, view, view === 'front' ? frontZone : 'full')
  const zoneLabel = view === 'front' && frontZone === 'logo' ? 'Logo area (left chest)' : `${view === 'front' ? 'Front' : 'Back'} print area`

  // When the garment or print option changes, keep each design's real size and
  // position and fit it into the new area (e.g. switching to "Logo only").
  const prevGeom = useRef<{ s: number; f: Rect; b: Rect } | null>(null)
  useEffect(() => {
    const prev = prevGeom.current
    prevGeom.current = { s: layout.pxPerCm, f: frontArea, b: backArea }
    if (!prev) return
    setFrontDesigns(list => refitDesigns(list, prev.f, prev.s, frontArea, layout.pxPerCm))
    setBackDesigns(list => refitDesigns(list, prev.b, prev.s, backArea, layout.pxPerCm))
  }, [layout, frontArea, backArea])

  // Courier + printing charges come from the admin settings (same source the
  // server uses to price the cart).
  const isKidsRoundNeck = product?.type === 'Round Neck' && variant?.audience === 'kids'
  const { data: storeSettings } = useStoreSettings()
  const courierCharge = courierChargeFor(storeSettings, isKidsRoundNeck)

  // Keep the print option consistent with the sides that have designs, without
  // overriding a valid choice (e.g. a customer who picked "Logo only").
  useEffect(() => {
    const hasFront = frontDesigns.length > 0
    const hasBack = backDesigns.length > 0
    const fits: Record<string, PrintOptionId[]> = {
      none: ['none'], front: ['front_print', 'logo_only'], back: ['back_print'], both: ['full_front_back', 'front_logo_back'],
    }
    const key = hasFront && hasBack ? 'both' : hasFront ? 'front' : hasBack ? 'back' : 'none'
    setPrintOptionId(cur => (fits[key].includes(cur) ? cur : fits[key][0]))
  }, [frontDesigns.length, backDesigns.length])

  // Keep the chosen colour inside the variant's available colours.
  useEffect(() => {
    const match = productColours.find(c => c.name === colour.name)
    if (!match) setColour(productColours[0] || FALLBACK_COLOURS[0])
    else if (match.hex !== colour.hex || (match.trim || null) !== (colour.trim || null)) setColour(match)
  }, [productColours, colour.name, colour.hex, colour.trim])

  // Drop any quantity for a size this variant doesn't offer.
  useEffect(() => {
    setSizeQty(prev => {
      const next: Record<string, number> = {}
      Object.entries(prev).forEach(([size, qty]) => {
        if (productSizes.includes(size) && qty > 0) next[size] = qty
      })
      return Object.keys(next).length === Object.keys(prev).length ? prev : next
    })
  }, [productSizes])

  const designs = view === 'front' ? frontDesigns : backDesigns
  const setDesigns = view === 'front' ? setFrontDesigns : setBackDesigns

  // Initialize from URL params
  useEffect(() => {
    const designImage = searchParams.get('designImage')
    const designName = searchParams.get('designName')
    const productId = searchParams.get('product')
    const colourParam = searchParams.get('colour')
    
    if (colourParam) {
      const c = productColours.find(x => x.name.toLowerCase() === colourParam.toLowerCase())
        || FALLBACK_COLOURS.find(x => x.name.toLowerCase() === colourParam.toLowerCase())
      if (c) setColour(c)
    }
    
    if (designImage) {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.crossOrigin = 'anonymous'
      img.onload = () => {
        const fit = fitDesignToArea(areaRect(garmentLayout(garmentSpec(null)), 'front', 'full'), img.naturalWidth, img.naturalHeight)
        const d: CanvasDesign = {
          id: nanoid(), type: 'image', src: hiResImage(designImage),
          x: fit.x, y: fit.y, width: fit.width, height: fit.height, rotation: 0,
          originalWidth: img.naturalWidth, originalHeight: img.naturalHeight,
        }
        setFrontDesigns([d])
        setSelectedId(d.id)
      }
      img.src = hiResImage(designImage)
    }
  }, [])

  const pushHistory = useCallback((f: CanvasDesign[], b: CanvasDesign[]) => {
    setHistory(prev => [...prev.slice(0, historyIdx + 1), { front: f, back: b }])
    setHistoryIdx(prev => prev + 1)
  }, [historyIdx])

  const undo = () => {
    if (historyIdx <= 0) return
    const prev = history[historyIdx - 1]
    setFrontDesigns(prev.front); setBackDesigns(prev.back)
    setHistoryIdx(i => i - 1)
    setSelectedId(id => (prev.front.concat(prev.back).some(d => d.id === id) ? id : null))
  }

  const redo = () => {
    if (historyIdx >= history.length - 1) return
    const next = history[historyIdx + 1]
    setFrontDesigns(next.front); setBackDesigns(next.back)
    setHistoryIdx(i => i + 1)
    setSelectedId(id => (next.front.concat(next.back).some(d => d.id === id) ? id : null))
  }

  const updateDesign = (id: string, updates: Partial<CanvasDesign>) => {
    setDesigns(prev => prev.map(d => {
      if (d.id !== id) return d
      const next = { ...d, ...updates }
      // Text: when the wording, font, size or spacing changes, resize the box to the
      // real text (keeping its centre) so what's shown — and printed — fits the box.
      const textChanged = ['text', 'fontSize', 'fontFamily', 'fontWeight', 'letterSpacing'].some(k => k in updates)
      if (next.type === 'text' && next.text && textChanged) {
        const m = document.createElement('canvas').getContext('2d')!
        m.font = `${next.fontWeight || 'normal'} ${next.fontSize || 24}px ${next.fontFamily || 'Inter, sans-serif'}`
        const w = m.measureText(next.text).width + (next.letterSpacing || 0) * next.text.length + 8
        const h = (next.fontSize || 24) * 1.3
        const cx = d.x + d.width / 2, cy = d.y + d.height / 2
        const box = clampDesignToArea(activeArea, { x: cx - w / 2, y: cy - h / 2, width: w, height: h })
        // If it had to shrink to fit the print area, shrink the font to match.
        return { ...next, ...box, fontSize: (next.fontSize || 24) * (box.width / w) }
      }
      return next
    }))
  }

  // Rotation slider / quick-angle buttons in the side panel.
  const rotateDesign = (id: string, rotation: number) => {
    updateDesign(id, { rotation })
  }

  // A finished canvas gesture (move/resize/rotate/pinch/nudge): apply it and record
  // one undo step with the resulting lists.
  const commitDesign = (id: string, patch: Partial<CanvasDesign>) => {
    const apply = (list: CanvasDesign[]) => list.map(d => (d.id === id ? { ...d, ...patch } : d))
    const nextF = view === 'front' ? apply(frontDesigns) : frontDesigns
    const nextB = view === 'back' ? apply(backDesigns) : backDesigns
    setFrontDesigns(nextF)
    setBackDesigns(nextB)
    pushHistory(nextF, nextB)
  }

  const deleteSelected = () => {
    if (!selectedId) return
    const next = designs.filter(d => d.id !== selectedId)
    setDesigns(next); setSelectedId(null)
    pushHistory(view === 'front' ? next : frontDesigns, view === 'back' ? next : backDesigns)
  }

  const duplicateSelected = () => {
    const d = designs.find(x => x.id === selectedId)
    if (!d) return
    const copy = { ...d, id: nanoid(), x: d.x + 10, y: d.y + 10 }
    const next = [...designs, copy]
    setDesigns(next); setSelectedId(copy.id)
    pushHistory(view === 'front' ? next : frontDesigns, view === 'back' ? next : backDesigns)
  }

  const handleUpload = (_file: File, dataUrl: string, w: number, h: number) => {
    const fit = fitDesignToArea(activeArea, w, h)
    const d: CanvasDesign = {
      id: nanoid(), type: 'image', src: dataUrl,
      x: fit.x, y: fit.y, width: fit.width, height: fit.height, rotation: 0,
      originalWidth: w, originalHeight: h,
    }
    const next = [...designs, d]
    setDesigns(next); setSelectedId(d.id)
    pushHistory(view === 'front' ? next : frontDesigns, view === 'back' ? next : backDesigns)
  }

  const addText = () => {
    if (!textInput.trim()) return
    // Default black text on a dark garment is invisible: use white unless the customer chose a colour.
    const fill = !textColorTouched.current && isDarkHex(colour.hex) ? '#ffffff' : textColor
    // Measure the text so its box (and the print size shown) matches what prints.
    const m = document.createElement('canvas').getContext('2d')!
    m.font = `${textWeight} ${textSize}px ${textFont}`
    const width = m.measureText(textInput).width + letterSpacing * textInput.length + 8
    // New text starts at no more than half the print area's width; the Size slider makes it bigger.
    const start = Math.min(1, (activeArea.width * 0.5) / width)
    const box = clampDesignToArea(activeArea, {
      width: width * start, height: textSize * 1.3 * start,
      x: activeArea.x + (activeArea.width - width * start) / 2, y: activeArea.y + activeArea.height * 0.4,
    })
    const d: CanvasDesign = {
      id: nanoid(), type: 'text', text: textInput, ...box, rotation: 0,
      fontSize: textSize * Math.max(0.01, (box.width - textPad({ text: textInput, letterSpacing })) / (width - textPad({ text: textInput, letterSpacing }))), fontFamily: textFont, fontWeight: textWeight, color: fill, textAlign, letterSpacing,
    }
    const next = [...designs, d]
    setDesigns(next); setSelectedId(d.id)
    pushHistory(view === 'front' ? next : frontDesigns, view === 'back' ? next : backDesigns)
  }

  const selected = designs.find(d => d.id === selectedId)
  const totalQty = Object.values(sizeQty).reduce((a, b) => a + b, 0)

  // Max printable size for the side (and zone) currently being edited
  const MAX_PRINT_WIDTH_CM = activeAreaCm.width
  const MAX_PRINT_HEIGHT_CM = activeAreaCm.height

  // Real printed size in cm (the canvas is drawn to the garment's true scale)
  const getDimensionsCm = (d: CanvasDesign) => ({
    width: d.width / layout.pxPerCm,
    height: d.height / layout.pxPerCm,
  })

  // Real printed size (in cm) of the largest design on a given side — used for the
  // order record so production knows what size to print.
  const largestDesignCm = (v: StudioView, list: CanvasDesign[]) => {
    const scale = layout.pxPerCm
    const zone = v === 'front' ? frontZone : 'full'
    const a = areaCm(spec, v, zone)
    const biggest = list.reduce((best, d) =>
      (d.width * d.height) > (best.width * best.height) ? d : best, list[0])
    return {
      width: +(biggest.width / scale).toFixed(1),
      height: +(biggest.height / scale).toFixed(1),
      // Production reference: which print area this side uses and where it sits.
      area: { width: a.width, height: a.height, top_from_neck: a.top, center_offset: a.centerX },
      zone, garment: spec.label,
    }
  }

  const handleDimensionChange = (dim: 'width' | 'height', value: string) => {
    if (!selected) return
    const num = parseFloat(value)
    if (isNaN(num) || num <= 0) return

    const maxCm = dim === 'width' ? MAX_PRINT_WIDTH_CM : MAX_PRINT_HEIGHT_CM
    if (num > maxCm) return

    const px = num * layout.pxPerCm

    if (lockAspect && selected.originalWidth && selected.originalHeight) {
      const aspect = selected.originalWidth / selected.originalHeight
      const otherPx = dim === 'width' ? px / aspect : px * aspect
      const otherCm = dim === 'width' ? num / aspect : num * aspect
      const otherMaxCm = dim === 'width' ? MAX_PRINT_HEIGHT_CM : MAX_PRINT_WIDTH_CM

      if (otherCm <= otherMaxCm) {
        const next = { ...selected, [dim]: px, [dim === 'width' ? 'height' : 'width']: otherPx }
        updateDesign(selectedId!, clampDesignToArea(activeArea, next))
      }
    } else {
      updateDesign(selectedId!, clampDesignToArea(activeArea, { ...selected, [dim]: px }))
    }
  }

  const handleAddToCart = async () => {
    if (!product || !buyable) { alert('This variant is not available for purchase yet. Please contact us for pricing.'); return }
    if (totalQty === 0) { alert('Please select at least one size and quantity.'); return }
    if (frontDesigns.length === 0 && backDesigns.length === 0) { alert('Add a design to continue'); return }

    setAddingToCart(true)
    setCartError('')
    try {
      // Mock-up image of each side for the cart and the order.
      const preview = async (side: 'front' | 'back', list: CanvasDesign[]) => {
        if (!list.length) return undefined
        const url = await render2DPreview(list, colour.hex, layout, side, 600, colour.trim)
        const small = await shrinkDataUrl(url)
        return isAuthenticated ? persistImage(small, `${side}-preview`) : small
      }
      // Store uploaded artwork in cloud storage (when configured) instead of inline.
      // Each layer carries its exact print position/size in cm (from the top-left
      // of its print area), so production doesn't depend on screen pixels.
      const persistLayers = (list: CanvasDesign[], side: StudioView) => Promise.all(list.map(async d => ({
        ...(d.type === 'image' && d.src && isAuthenticated ? { ...d, src: await persistImage(d.src, 'artwork') } : d),
        print_cm: designCm(layout, areaFor(side), d),
      })))
      const [front, back] = await Promise.all([persistLayers(frontDesigns, 'front'), persistLayers(backDesigns, 'back')])
      const [front_preview, back_preview] = await Promise.all([preview('front', front), preview('back', back)])
      // Opened from the cart's edit button: the new version replaces the old line.
      await addItem({
        front_preview, back_preview,
        product_id: product!.id,
        variant_id: variant?.id,
        colour: colour.name, colour_hex: colour.hex, sizes: sizeQty,
        front_design: JSON.stringify(front),
        back_design: JSON.stringify(back),
        front_dimensions: frontDesigns.length ? largestDesignCm('front', frontDesigns) : undefined,
        back_dimensions: backDesigns.length ? largestDesignCm('back', backDesigns) : undefined,
        print_option_id: printOptionId,
      }, { id: product!.id, name: product!.name, images: product!.images, type: product!.type }, replacesCartItem.current ?? undefined)
      replacesCartItem.current = null
      await removeLocal(DRAFT_KEY)
      navigate('/cart')
    } catch (err: any) {
      setCartError(err?.response?.data?.message || err?.message || 'Could not add to cart. Please try again.')
      setAddingToCart(false)
    }
  }


  const resetView = () => {
    const next: CanvasDesign[] = []
    setDesigns(next); setSelectedId(null)
    pushHistory(view === 'front' ? next : frontDesigns, view === 'back' ? next : backDesigns)
  }

  // --- Draft: restore the last unfinished design, then keep saving it ---------
  const pendingDraft = useRef<StudioDraft | null>(null)
  const replacesCartItem = useRef<CartLineRef | null>(null)
  const draftReady = useRef(false)
  useEffect(() => {
    if (searchParams.get('designImage')) { draftReady.current = true; return }
    loadLocal<StudioDraft>(DRAFT_KEY).then(d => {
      const wanted = searchParams.get('product')
      if (!d || (!d.front?.length && !d.back?.length) || (wanted && wanted !== d.product)) { draftReady.current = true; return }
      pendingDraft.current = d
      if (!wanted) {
        const next = new URLSearchParams(searchParams)
        next.set('product', d.product)
        if (d.variant) next.set('variant', d.variant)
        setSearchParams(next, { replace: true })
      }
    })
  }, [])
  // Apply the draft once its garment has loaded, so positions match the saved layout.
  useEffect(() => {
    const d = pendingDraft.current
    if (!d || !product || String(product.id) !== d.product) return
    if (d.variant && variant && String(variant.id) !== d.variant) return
    pendingDraft.current = null
    replacesCartItem.current = d.replacesCartItem ?? null
    const c = productColours.find(x => x.name === d.colour)
    if (c) setColour(c)
    setSizeQty(d.sizes || {})
    setPrintOptionId(d.printOption || 'none')
    setFrontDesigns(d.front || []); setBackDesigns(d.back || [])
    pushHistory(d.front || [], d.back || [])
    draftReady.current = true
  }, [product, variant, productColours])
  useEffect(() => {
    if (!draftReady.current || !product) return
    const t = setTimeout(() => {
      if (!frontDesigns.length && !backDesigns.length) { removeLocal(DRAFT_KEY); return }
      const draft: StudioDraft = {
        product: String(product.id), variant: variant ? String(variant.id) : null, colour: colour.name,
        sizes: sizeQty, printOption: printOptionId, front: frontDesigns, back: backDesigns, savedAt: Date.now(),
        ...(replacesCartItem.current != null ? { replacesCartItem: replacesCartItem.current } : {}),
      }
      saveLocal(DRAFT_KEY, draft)
    }, 500)
    return () => clearTimeout(t)
  }, [product, variant, colour.name, sizeQty, printOptionId, frontDesigns, backDesigns])

  const hasDesigns = frontDesigns.length > 0 || backDesigns.length > 0

  const switchSide = (v: View) => { setView(v); setSelectedId(null) }

  // Size slider for the selected artwork: keeps its centre and shape, stays inside the print area.
  const resizeSelectedTo = (widthCm: number) => {
    if (!selected) return
    const w = widthCm * layout.pxPerCm
    const h = w * (selected.height / selected.width)
    const cx = selected.x + selected.width / 2, cy = selected.y + selected.height / 2
    const box = clampDesignToArea(activeArea, { x: cx - w / 2, y: cy - h / 2, width: w, height: h })
    if (selected.type === 'text') {
      // A text box is its measured text plus fixed padding, so scale only the text part.
      const pad = textPad(selected)
      const scale = Math.max(0.01, (box.width - pad) / Math.max(1, selected.width - pad))
      updateDesign(selected.id, { ...box, fontSize: (selected.fontSize || 24) * scale })
    } else updateDesign(selected.id, box)
  }
  const centreSelected = () => {
    if (!selected) return
    updateDesign(selected.id, {
      x: activeArea.x + (activeArea.width - selected.width) / 2,
      y: activeArea.y + (activeArea.height - selected.height) / 2,
    })
  }
  // Largest width the selected artwork can have at its current shape.
  const maxWidthCm = selected
    ? Math.min(activeAreaCm.width, activeAreaCm.height * (selected.width / selected.height))
    : activeAreaCm.width

  const printCost = printCharge(storeSettings, printOptionId) ?? 0
  const perPiece = unitPrice + printCost
  const orderTotal = perPiece * Math.max(totalQty, 1) + (courierCharge ?? 0)
  const blockedReason = !buyable
    ? (variant?.audience === 'kids' ? 'Contact us for kids pricing' : 'This item is coming soon')
    : !hasDesigns ? 'Add a photo or text in step 3' : totalQty === 0 ? 'Choose a size in step 5' : ''

  const TEXT_SWATCHES = ['#000000', '#ffffff', '#dc2626', '#2563eb', '#16a34a', '#eab308', '#7c3aed', '#ec4899']

  const step = (n: number, title: string, done: boolean, summary?: string) => (
    <div className="flex items-center gap-3 mb-3">
      <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${done ? 'bg-black text-white' : 'bg-zinc-100 text-zinc-600'}`}>{n}</span>
      <h2 className="font-semibold text-zinc-900">{title}</h2>
      {summary && <span className="ml-auto text-sm text-zinc-500 truncate">{summary}</span>}
    </div>
  )

  const addToCartButton = (cls: string) => (
    <button onClick={handleAddToCart} disabled={addingToCart || !!blockedReason}
      className={`bg-black text-white rounded-xl font-bold text-sm hover:bg-zinc-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${cls}`}>
      {addingToCart
        ? <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> Adding…</>
        : <><ShoppingCart size={16} /> Add to Cart</>}
    </button>
  )

  return (
    <div className="min-h-screen bg-zinc-50 pb-24 lg:pb-0">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px] gap-6 [&>*]:min-w-0">

          {/* ---------- Preview ---------- */}
          <div className="lg:sticky lg:top-20 self-start space-y-3">
            <div className="bg-white rounded-2xl border border-zinc-100 p-3 sm:p-5">
              <div className="flex items-center gap-2 mb-3">
                <div className="flex gap-1 bg-zinc-100 rounded-xl p-1" role="tablist" aria-label="Side">
                  {(['front', 'back'] as const).map(v => (
                    <button key={v} role="tab" aria-selected={view === v} onClick={() => switchSide(v)}
                      className={`px-4 py-2 rounded-lg text-sm font-semibold capitalize ${view === v ? 'bg-white shadow-sm text-black' : 'text-zinc-500 hover:text-zinc-800'}`}>
                      {v}{(v === 'front' ? frontDesigns : backDesigns).length > 0 && <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-green-500 align-middle" />}
                    </button>
                  ))}
                </div>
                <div className="ml-auto flex items-center">
                  <button onClick={undo} disabled={historyIdx <= 0} className="p-2.5 rounded-lg hover:bg-zinc-100 disabled:opacity-30" title="Undo" aria-label="Undo"><Undo2 size={18} /></button>
                  <button onClick={redo} disabled={historyIdx >= history.length - 1} className="p-2.5 rounded-lg hover:bg-zinc-100 disabled:opacity-30" title="Redo" aria-label="Redo"><Redo2 size={18} /></button>
                </div>
              </div>

              <div className="mx-auto max-w-md">
                <TshirtCanvas layout={layout} area={activeArea} areaCm={activeAreaCm} zoneLabel={zoneLabel}
                  designs={designs} selectedId={selectedId} tshirtColour={colour.hex} trim={colour.trim} view={view}
                  onSelect={setSelectedId} onCommit={commitDesign} onDelete={() => deleteSelected()} />
              </div>
              {!designs.length && (
                <p className="text-center text-sm text-zinc-500 mt-2">Add a photo or text in step 3. It goes inside the dotted print area.</p>
              )}
              {designs.length > 0 && !selected && (
                <p className="text-center text-sm text-zinc-500 mt-2">Tap your design to move, resize or rotate it.</p>
              )}
            </div>

            {/* Selected design controls */}
            {selected && (
              <div className="bg-white rounded-2xl border border-zinc-100 p-4 space-y-3" data-testid="selected-controls">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900">{selected.type === 'text' ? 'Edit text' : 'Adjust photo'}</h3>
                  <div className="ml-auto flex items-center gap-1">
                    <button onClick={centreSelected} className="px-3 py-2 rounded-lg text-xs font-medium border border-zinc-200 hover:bg-zinc-50">Centre</button>
                    <button onClick={() => rotateDesign(selected.id, ((selected.rotation || 0) + 90 + 180) % 360 - 180)} className="p-2 rounded-lg border border-zinc-200 hover:bg-zinc-50" title="Rotate 90°" aria-label="Rotate 90 degrees"><RotateCw size={16} /></button>
                    <button onClick={duplicateSelected} className="p-2 rounded-lg border border-zinc-200 hover:bg-zinc-50" title="Duplicate" aria-label="Duplicate"><Copy size={16} /></button>
                    <button onClick={deleteSelected} className="p-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50" title="Remove" aria-label="Remove design"><Trash2 size={16} /></button>
                  </div>
                </div>

                {selected.type === 'text' && (
                  <>
                    <input value={selected.text || ''} aria-label="Text"
                      onChange={e => e.target.value.trim() && updateDesign(selected.id, { text: e.target.value })}
                      className="w-full px-3 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                    <div className="flex gap-2">
                      <select value={selected.fontFamily} onChange={e => updateDesign(selected.id, { fontFamily: e.target.value })}
                        aria-label="Font" className="flex-1 px-3 py-2 border border-zinc-200 rounded-xl text-sm bg-white">
                        {FONTS.map(f => <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>)}
                      </select>
                      <button onClick={() => updateDesign(selected.id, { fontWeight: selected.fontWeight === 'bold' ? 'normal' : 'bold' })}
                        className={`px-4 rounded-xl border text-sm font-bold ${selected.fontWeight === 'bold' ? 'bg-black text-white border-black' : 'border-zinc-200'}`} aria-pressed={selected.fontWeight === 'bold'}>B</button>
                    </div>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Text colour">
                      {TEXT_SWATCHES.map(c => (
                        <button key={c} onClick={() => updateDesign(selected.id, { color: c })} aria-label={`Colour ${c}`}
                          className={`w-8 h-8 rounded-full border-2 ${selected.color === c ? 'border-black ring-2 ring-offset-1 ring-black' : 'border-zinc-200'}`} style={{ background: c }} />
                      ))}
                      <input type="color" value={selected.color || '#000000'} onChange={e => updateDesign(selected.id, { color: e.target.value })}
                        aria-label="Custom colour" className="w-8 h-8 rounded-full border border-zinc-200 cursor-pointer" />
                    </div>
                  </>
                )}

                <div>
                  <div className="flex justify-between text-xs text-zinc-500 mb-1">
                    <label htmlFor="sel-size">Size</label>
                    <span>{getDimensionsCm(selected).width.toFixed(1)} × {getDimensionsCm(selected).height.toFixed(1)} cm</span>
                  </div>
                  <input id="sel-size" type="range" min={2} max={Math.max(2.5, +maxWidthCm.toFixed(1))} step={0.1}
                    value={Math.min(getDimensionsCm(selected).width, maxWidthCm)}
                    onChange={e => resizeSelectedTo(Number(e.target.value))} className="w-full accent-black" />
                </div>
                <div>
                  <div className="flex justify-between text-xs text-zinc-500 mb-1">
                    <label htmlFor="sel-rot">Rotate</label><span>{Math.round(selected.rotation || 0)}°</span>
                  </div>
                  <input id="sel-rot" type="range" min={-180} max={180} value={selected.rotation || 0}
                    onChange={e => rotateDesign(selected.id, Number(e.target.value))} className="w-full accent-black" />
                </div>

                {selected.type === 'image' && selected.originalWidth && (
                  <QualityIndicator widthCm={getDimensionsCm(selected).width} heightCm={getDimensionsCm(selected).height}
                    originalWidth={selected.originalWidth} originalHeight={selected.originalHeight || selected.originalWidth} />
                )}

                {selected.type === 'image' && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-zinc-600 select-none">Exact size in cm</summary>
                    <div className="mt-2 space-y-2">
                      <button onClick={() => setLockAspect(!lockAspect)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${lockAspect ? 'bg-black text-white' : 'border border-zinc-200 text-zinc-600'}`}>
                        {lockAspect ? <Lock size={12} /> : <Unlock size={12} />} Keep shape
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        {(['width', 'height'] as const).map(dim => (
                          <div key={dim}>
                            <label className="text-xs text-zinc-400 mb-1 block capitalize">{dim} (max {dim === 'width' ? MAX_PRINT_WIDTH_CM : MAX_PRINT_HEIGHT_CM} cm)</label>
                            <input type="number" value={getDimensionsCm(selected)[dim].toFixed(1)}
                              onChange={e => handleDimensionChange(dim, e.target.value)} step="0.5" min="1"
                              max={dim === 'width' ? MAX_PRINT_WIDTH_CM : MAX_PRINT_HEIGHT_CM}
                              className="w-full px-2 py-1.5 border border-zinc-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                          </div>
                        ))}
                      </div>
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>

          {/* ---------- Steps ---------- */}
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-zinc-100 p-5">
              <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">Customise</p>
              <h1 className="text-xl sm:text-2xl font-black text-zinc-900 mt-1">{product?.name || 'Your custom T-shirt'}</h1>
              <div className="flex items-baseline gap-2 mt-2">
                <span className="text-2xl font-black">₹{perPiece}</span>
                <span className="text-sm text-zinc-500">per piece{printCost > 0 ? ' incl. printing' : ''} · + ₹{courierCharge ?? 0} courier</span>
              </div>
              {variant && <p className="text-xs text-zinc-400 mt-1">{variant.name} · {variant.audience === 'kids' ? 'Kids' : 'Adults'}{variant.gsm ? ` · ${variant.gsm} GSM` : ''}</p>}
            </div>

            {/* 1. Product */}
            {studioProducts.length > 0 && (
              <section className="bg-white rounded-2xl border border-zinc-100 p-5">
                {step(1, 'Choose product', !!product, product?.type)}
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Product">
                  {studioProducts.map(p => (
                    <button key={p.id} role="radio" aria-checked={product?.id === p.id} onClick={() => chooseProduct(String(p.id))}
                      className={`text-left p-3 rounded-xl border-2 text-sm transition-colors ${product?.id === p.id ? 'border-black bg-zinc-50' : 'border-zinc-100 hover:border-zinc-300'}`}>
                      <span className="font-semibold text-zinc-900 block leading-tight">{p.name}</span>
                      <span className="text-xs text-zinc-500">from ₹{p.base_price}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* 2. Colour */}
            <section className="bg-white rounded-2xl border border-zinc-100 p-5">
              {step(2, 'Colour', true, colour.name)}
              <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Colour">
                {productColours.map(c => (
                  <button key={c.name} role="radio" aria-checked={colour.name === c.name} onClick={() => setColour(c)} title={c.name} aria-label={c.name}
                    className={`w-10 h-10 rounded-full border-2 transition-all ${colour.name === c.name ? 'border-black ring-2 ring-offset-2 ring-black' : 'border-zinc-200 hover:border-zinc-400'}`}
                    style={{ background: c.trim ? `conic-gradient(from 200deg, ${c.trim} 0 22%, ${c.hex} 22% 100%)` : c.hex }} />
                ))}
              </div>
              {colour.trim && <p className="text-xs text-zinc-500 mt-2">{colour.name} with contrast collar and cuffs</p>}
            </section>

            {/* 3. Design */}
            <section className="bg-white rounded-2xl border border-zinc-100 p-5">
              {step(3, 'Add your design', hasDesigns, hasDesigns ? `Front ${frontDesigns.length} · Back ${backDesigns.length}` : undefined)}
              <div className="flex gap-1 bg-zinc-100 rounded-xl p-1 mb-3" role="tablist" aria-label="Print side">
                {(['front', 'back'] as const).map(v => (
                  <button key={v} role="tab" aria-selected={view === v} onClick={() => switchSide(v)}
                    className={`flex-1 py-2 rounded-lg text-sm font-semibold ${view === v ? 'bg-white shadow-sm text-black' : 'text-zinc-500'}`}>
                    {v === 'front' ? 'Front side' : 'Back side'}
                  </button>
                ))}
              </div>
              <div className="flex gap-1 mb-3">
                {(['upload', 'text'] as const).map(t => (
                  <button key={t} onClick={() => setActiveTab(t)}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-medium border-2 ${activeTab === t ? 'border-black text-black' : 'border-zinc-100 text-zinc-600 hover:border-zinc-300'}`}>
                    {t === 'upload' ? <><ImagePlus size={16} /> Photo</> : <><Type size={16} /> Text</>}
                  </button>
                ))}
              </div>

              {activeTab === 'upload' && <UploadPanel onUpload={handleUpload} />}

              {activeTab === 'text' && (
                <div className="space-y-3">
                  <input value={textInput} onChange={e => setTextInput(e.target.value)} placeholder="Type your text" aria-label="Your text" maxLength={60}
                    className="w-full px-3 py-2.5 border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black" />
                  <div className="flex gap-2">
                    <select value={textFont} onChange={e => setTextFont(e.target.value)} aria-label="Font"
                      className="flex-1 px-3 py-2 border border-zinc-200 rounded-xl text-sm bg-white">
                      {FONTS.map(f => <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>)}
                    </select>
                    <button onClick={() => setTextWeight(textWeight === 'bold' ? 'normal' : 'bold')} aria-pressed={textWeight === 'bold'}
                      className={`px-4 rounded-xl border text-sm font-bold ${textWeight === 'bold' ? 'bg-black text-white border-black' : 'border-zinc-200'}`}>B</button>
                  </div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Text colour">
                    {TEXT_SWATCHES.map(c => (
                      <button key={c} onClick={() => { textColorTouched.current = true; setTextColor(c) }} aria-label={`Colour ${c}`}
                        className={`w-8 h-8 rounded-full border-2 ${textColorTouched.current && textColor === c ? 'border-black ring-2 ring-offset-1 ring-black' : 'border-zinc-200'}`} style={{ background: c }} />
                    ))}
                  </div>
                  <button onClick={addText} disabled={!textInput.trim()}
                    className="w-full py-3 bg-black text-white rounded-xl text-sm font-semibold hover:bg-zinc-800 disabled:opacity-40 flex items-center justify-center gap-2">
                    <Type size={14} /> Add text to {view}
                  </button>
                </div>
              )}

              {designs.length > 0 && (
                <div className="mt-3 pt-3 border-t border-zinc-100 flex items-center justify-between text-sm">
                  <span className="text-zinc-600">{designs.length} item{designs.length > 1 ? 's' : ''} on the {view}</span>
                  <button onClick={resetView} className="text-red-600 font-medium hover:underline">Clear {view}</button>
                </div>
              )}
            </section>

            {/* 4. Print option */}
            <section className="bg-white rounded-2xl border border-zinc-100 p-5">
              {step(4, 'Print type', hasDesigns, hasDesigns ? PRINT_OPTIONS.find(o => o.id === printOptionId)?.label : undefined)}
              <div className="space-y-2" role="radiogroup" aria-label="Print type">
                {PRINT_OPTIONS.filter(o => o.id !== 'none').map(opt => {
                  const charge = printCharge(storeSettings, opt.id)
                  return (
                    <label key={opt.id} className={`flex items-center justify-between p-3 rounded-xl border-2 cursor-pointer ${printOptionId === opt.id ? 'border-black bg-zinc-50' : 'border-zinc-100 hover:border-zinc-300'}`}>
                      <span className="flex items-center gap-2.5">
                        <input type="radio" name="printOption" value={opt.id} checked={printOptionId === opt.id}
                          onChange={() => setPrintOptionId(opt.id as PrintOptionId)} className="accent-black" />
                        <span className="text-sm font-medium text-zinc-800">{opt.label}</span>
                      </span>
                      <span className="text-sm font-semibold text-zinc-700">{charge === null ? '…' : `+₹${charge}`}</span>
                    </label>
                  )
                })}
              </div>
            </section>

            {/* 5. Sizes */}
            <section className="bg-white rounded-2xl border border-zinc-100 p-5">
              {step(5, 'Size & quantity', totalQty > 0, totalQty > 0 ? `${totalQty} piece${totalQty > 1 ? 's' : ''}` : undefined)}
              <div className="-mt-1 mb-3"><SizeGuide productType={product?.type} audience={variant?.audience} productName={product?.name} /></div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {productSizes.map(size => {
                  const qty = sizeQty[size] || 0
                  return (
                    <div key={size} className={`flex items-center justify-between p-2 rounded-xl border-2 ${qty > 0 ? 'border-black bg-zinc-50' : 'border-zinc-100'}`}>
                      <span className="text-sm font-bold pl-1">{size}</span>
                      <div className="flex items-center gap-1">
                        <button onClick={() => setSizeQty(p => ({ ...p, [size]: Math.max(0, (p[size] || 0) - 1) }))} aria-label={`Fewer ${size}`}
                          disabled={qty === 0} className="w-8 h-8 rounded-lg border border-zinc-200 flex items-center justify-center hover:bg-zinc-100 disabled:opacity-30"><Minus size={14} /></button>
                        <span className="w-6 text-center text-sm font-semibold" aria-label={`${size} quantity`}>{qty}</span>
                        <button onClick={() => setSizeQty(p => ({ ...p, [size]: (p[size] || 0) + 1 }))} aria-label={`More ${size}`}
                          className="w-8 h-8 rounded-lg border border-zinc-200 flex items-center justify-center hover:bg-zinc-100"><Plus size={14} /></button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            {/* Summary */}
            <PricePanel basePrice={unitPrice} printOptionId={printOptionId} printCost={printCost}
              totalQty={totalQty} courierCharge={courierCharge ?? 0} couponDiscount={0} />
            <div className="hidden lg:block space-y-2">
              {addToCartButton('w-full py-4')}
              {blockedReason && <p className="text-sm text-zinc-500 text-center">{blockedReason}</p>}
            </div>
            {cartError && <p className="text-sm text-red-600" role="alert">{cartError}</p>}
            <a href={waLink(`Hi ${BRAND.name}! I need help with my design in the studio.`)} target="_blank" rel="noopener noreferrer"
              data-testid="studio-whatsapp"
              className="flex items-center justify-center gap-2 text-sm font-medium text-green-700 hover:text-green-800 pb-2">
              <MessageCircle size={16} fill="currentColor" strokeWidth={0} /> Need help? Chat with us on WhatsApp
            </a>
          </div>
        </div>
      </div>

      {/* Mobile: price + Add to Cart always in reach */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-zinc-200 px-4 py-3 flex items-center gap-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <div className="min-w-0">
          <p className="text-lg font-black leading-tight">₹{orderTotal}</p>
          <p className="text-xs text-zinc-500 truncate">{blockedReason || `${totalQty} piece${totalQty > 1 ? 's' : ''} incl. courier`}</p>
        </div>
        {addToCartButton('ml-auto px-6 py-3.5')}
      </div>
    </div>
  )
}
