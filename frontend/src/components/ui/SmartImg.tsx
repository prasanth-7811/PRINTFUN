import { useState, type ImgHTMLAttributes } from 'react'

/** Bundled supplier photos have a WebP copy next to each PNG (~85% smaller). */
export function optimizedSrc(src?: string | null): string | undefined {
  if (!src) return undefined
  return /^\/products\/[^?#]+\.png$/i.test(src) ? src.replace(/\.png$/i, '.webp') : src
}

/**
 * <img> for product photos: serves the WebP copy, falls back to the original
 * if it is missing, and lazy-loads unless `eager` (above-the-fold images).
 */
export default function SmartImg({ src, eager, onError, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { eager?: boolean }) {
  const [failed, setFailed] = useState(false)
  const best = failed ? src : optimizedSrc(src)
  return (
    <img
      {...rest}
      src={best}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={(e) => { if (!failed && best !== src) setFailed(true); else onError?.(e) }}
    />
  )
}
