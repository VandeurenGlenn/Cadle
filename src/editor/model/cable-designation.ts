export const CABLE_TYPES = ['VOB', 'XVB', 'XVB-Cca', 'XGB', 'XGB-Cca', 'EXVB', 'H1Z2Z2-K', 'other'] as const
export const isCableType = (value: unknown): value is typeof CABLE_TYPES[number] =>
  CABLE_TYPES.some(type => type === value)

export const sanitizeCableFireClass = (value: unknown): string | undefined =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 80) : undefined

export const withCableFireClass = (text: string, fireClass?: string): string => {
  const value = sanitizeCableFireClass(fireClass)
  return !value || text.toLowerCase().endsWith(value.toLowerCase()) ? text : `${text} ${value}`.trim()
}

export const cableTypeLabel = (cable: { cableType?: string; fireClass?: string }): string => {
  const fireClass = sanitizeCableFireClass(cable.fireClass)
  const type = cable.cableType === 'none' || cable.cableType === 'other' ? '' : (cable.cableType?.trim() ?? '')
  // Older files encode Cca in the cable type. A detailed class replaces it.
  const base = type.replace(/-Cca$/i, fireClass ? '' : ' Cca')
  return withCableFireClass(base, fireClass)
}

export const cableLabelText = (cable: {
  conductors?: number; sectionMm2?: number; hasProtectiveConductor?: boolean; cableType?: string; fireClass?: string
}, conductorMarker?: 'x'): string => {
  const marker = conductorMarker ?? ((cable.hasProtectiveConductor ?? cable.conductors !== 4) ? 'G' : 'X')
  const type = cableTypeLabel(cable)
  if (cable.cableType === 'H1Z2Z2-K') {
    const count = cable.conductors ?? 1
    return `${count > 1 ? `${count} × ` : ''}1 × ${cable.sectionMm2 ?? 6} mm² ${type}`
  }
  return `${cable.conductors ?? 3}${marker}${cable.sectionMm2 ?? 1.5} mm²${type ? ` ${type}` : ''}`
}
