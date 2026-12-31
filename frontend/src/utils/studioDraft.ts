import type { CanvasDesign } from '../types'
import type { PrintOptionId } from '../config/brand'
import type { CartLineRef } from '../contexts/CartContext'

/** The studio's work in progress, kept in the browser so a refresh or sign-in loses nothing. */
export const DRAFT_KEY = 'studio-draft'
export interface StudioDraft {
  product: string
  variant: string | null
  colour: string
  sizes: Record<string, number>
  printOption: PrintOptionId
  front: CanvasDesign[]
  back: CanvasDesign[]
  savedAt: number
  /** Cart line this draft was opened from: it is replaced when the design is added again. */
  replacesCartItem?: CartLineRef
}

/** Read a cart line's saved layers (stored as JSON); anything unreadable counts as none. */
export function parseLayers(json?: string | null): CanvasDesign[] {
  if (!json) return []
  try {
    const list = JSON.parse(json)
    return Array.isArray(list) ? list.filter(d => d && typeof d === 'object' && (d.type === 'image' || d.type === 'text')) : []
  } catch {
    return []
  }
}
