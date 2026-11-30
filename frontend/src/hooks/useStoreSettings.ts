import { useQuery } from '@tanstack/react-query'
import api from '../services/api'
import { PRINT_OPTIONS } from '../config/brand'

export type StoreSettings = Record<string, unknown>

/** Public store settings managed by the admin (charges, store info). */
export function useStoreSettings() {
  return useQuery({
    queryKey: ['store-settings'],
    queryFn: async () => (await api.get('/admin/settings')).data as StoreSettings,
    staleTime: 60_000,
  })
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v))

/** Per-garment printing charge for an option, from admin settings. */
export function printCharge(settings: StoreSettings | undefined, optionId: string): number | null {
  if (optionId === 'none') return 0
  const v = settings?.[`print_charge_${optionId}`]
  if (v !== undefined && !Number.isNaN(num(v))) return num(v)
  const fallback = PRINT_OPTIONS.find(o => o.id === optionId)
  return settings ? (fallback ? fallback.frontCost + fallback.backCost : null) : null
}

export function courierCharge(settings: StoreSettings | undefined, kidsRoundNeck: boolean): number | null {
  if (!settings) return null
  const v = settings[kidsRoundNeck ? 'delivery_kids_round_neck' : 'delivery_base'] ?? settings.delivery_base
  return v === undefined || Number.isNaN(num(v)) ? null : num(v)
}
