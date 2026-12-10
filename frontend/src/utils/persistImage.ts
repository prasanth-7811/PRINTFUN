import api from '../services/api'

// Remembered for the browser session so we do not retry an upload the server cannot store.
const STORAGE_FLAG = 'ph_storage_unavailable'
let storageUnavailable = (() => { try { return sessionStorage.getItem(STORAGE_FLAG) === '1' } catch { return false } })()

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',')
  const mime = head.match(/data:(.*?);/)?.[1] || 'image/png'
  const bin = atob(body)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

/**
 * Upload a data-URL image to PRINTHEAVEN cloud storage and return its URL.
 * When storage is not configured (the server answers 503), the data URL is
 * returned unchanged so the design is still saved with the order.
 */
export async function persistImage(src: string, name = 'artwork'): Promise<string> {
  if (!src.startsWith('data:image/') || storageUnavailable) return src
  const blob = dataUrlToBlob(src)
  const ext = blob.type === 'image/png' ? 'png' : 'jpg'
  const form = new FormData()
  form.append('file', blob, `${name}.${ext}`)
  try {
    const res = await api.post('/designs/upload', form, { headers: { 'Content-Type': 'multipart/form-data' } })
    return res.data.url as string
  } catch (err: any) {
    const status = err?.response?.status
    // Storage not configured, misconfigured or down (any 5xx), or a network
    // hiccup: keep the image inline so the customer's order still goes through.
    if (!status || status >= 500) {
      if (status === 503) {
        storageUnavailable = true
        try { sessionStorage.setItem(STORAGE_FLAG, '1') } catch { /* ignore */ }
      }
      return src
    }
    // 4xx = the file itself was rejected (wrong type/too big): tell the customer.
    throw new Error(err?.response?.data?.message || 'Could not upload your artwork. Please try again.')
  }
}

/** Downscale a data URL to at most `maxWidth` pixels wide (JPEG). */
export async function shrinkDataUrl(src: string, maxWidth = 700): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = reject
    i.src = src
  })
  if (img.naturalWidth <= maxWidth) return src
  const c = document.createElement('canvas')
  c.width = maxWidth
  c.height = Math.round(img.naturalHeight * (maxWidth / img.naturalWidth))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.85)
}
