export const CABLE_TYPES = ['VOB', 'XVB', 'XVB-Cca', 'XGB', 'XGB-Cca', 'EXVB', 'H1Z2Z2-K', 'other'] as const
export const isCableType = (value: unknown): value is typeof CABLE_TYPES[number] =>
  CABLE_TYPES.some(type => type === value)

export const CABLE_INSTALLATION_LABELS = {
  'conduit-recessed': 'In buis in de muur',
  conduit: 'In buis',
  'without-conduit': 'Zonder buis',
  'on-wall': 'Op de muur',
  recessed: 'In de muur',
  underground: 'Ondergronds'
} as const

export const isCableInstallation = (value: unknown): value is keyof typeof CABLE_INSTALLATION_LABELS =>
  typeof value === 'string' && Object.hasOwn(CABLE_INSTALLATION_LABELS, value)

export const missingCableFields = (cable?: {
  cableType?: string; customCableType?: string; conductors?: number; sectionMm2?: number; installation?: string
}): string[] => [
  !cable?.customCableType?.trim() && (!cable?.cableType?.trim() || ['none', 'other'].includes(cable.cableType)) ? 'type' : '',
  !cable?.sectionMm2 ? 'sectie' : '',
  !cable?.conductors ? 'aders' : '',
  !cable?.installation ? 'plaatsingswijze' : ''
].filter(Boolean)

export const solarCableLabel = (cable: {
  cableType?: string; conductors?: number; sectionMm2?: number; installation?: keyof typeof CABLE_INSTALLATION_LABELS
  hasProtectiveConductor?: boolean; fireClass?: string; name?: string; customCableType?: string
}): string => {
  const missing = missingCableFields(cable)
  const typed = { ...cable, cableType: cable.customCableType || cable.cableType }
  const designation = cable.conductors && cable.sectionMm2
    ? cableLabelText(typed)
    : [cableTypeLabel(typed), cable.conductors && `${cable.conductors} aders`,
        cable.sectionMm2 && `${cable.sectionMm2} mm²`].filter(Boolean).join(' ')
  const warning = missing.length > 2
    ? `AREI: ontbreekt\n${missing.slice(0, 2).join(', ')}\n${missing.slice(2).join(', ')}`
    : missing.length && `AREI: ontbreekt\n${missing.join(', ')}`
  return [[designation, cable.name?.trim()].filter(Boolean).join(' · '), cable.installation && CABLE_INSTALLATION_LABELS[cable.installation],
    warning].filter(Boolean).join('\n')
}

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
