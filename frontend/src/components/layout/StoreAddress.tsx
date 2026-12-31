import { BRAND } from '../../config/brand'
import { useStoreSettings } from '../../hooks/useStoreSettings'

/** The business address from Admin → Settings → Address (falls back to the city). */
export default function StoreAddress() {
  const { data: settings } = useStoreSettings()
  const address = String(settings?.store_address || '').trim()
  return <>{address || BRAND.address}</>
}
