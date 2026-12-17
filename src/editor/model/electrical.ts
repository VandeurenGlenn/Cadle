import { sanitizeCableFireClass } from './cable-designation.js'
import { sanitizeSolarInstallation, type SolarInstallation } from '../solar-installation.js'
export type ElectricalRole = 'switch' | 'load' | 'protection' | 'junction' | 'neutral'
export const compareCircuitFamilies = (left: string, right: string): number => {
  if (left === right) return 0
  if (left === 'ALSB') return -1
  if (right === 'ALSB') return 1
  return left.length - right.length || left.localeCompare(right)
}

export type ElectricalCircuitType = 'lighting' | 'sockets' | 'motor' | 'mixed' | 'other'
export type ElectricalPhaseConfiguration =
  | 'single-phase'
  | 'three-phase'
  | 'L1+N'
  | 'L2+N'
  | 'L3+N'
  | 'L1+L2+L3+N'
export type ElectricalCableType = 'none' | 'VOB' | 'XVB' | 'XVB-Cca' | 'XGB' | 'XGB-Cca' | 'EXVB' | 'other'
export type ElectricalCableInstallation =
  | 'conduit'
  | 'conduit-recessed'
  | 'without-conduit'
  | 'on-wall'
  | 'recessed'
  | 'underground'

export type ElectricalDeviceMetadata = {
  solar?: SolarInstallation
  role: ElectricalRole
  oneWireEligible: boolean
  circuitType?: ElectricalCircuitType
  ratedCurrentA?: number
  breakerCurrentA?: number
  breakingCapacityA?: number
  poles?: number
  phaseConfiguration?: ElectricalPhaseConfiguration
  manufacturer?: string
  neutralPosition?: 'left' | 'right'
  productSeries?: string
  productReference?: string
  showPhaseLabel?: boolean
  cableSectionMm2?: number
  cableConductors?: number
  hasProtectiveConductor?: boolean
  cableFireClass?: string
  cableType?: ElectricalCableType
  cableInstallation?: ElectricalCableInstallation
  showCableInstallation?: boolean
  breakerCurve?: 'B' | 'C' | 'D' | 'other'
  rcdSensitivityMa?: number
  rcdType?: 'AC' | 'A' | 'F' | 'B' | 'other'
  boardId?: string
  railId?: string
  notes?: string
  /** Number of outlets represented by one socket point. */
  socketCount?: number
}

export const phaseConfigurationLabel = (
  phase: ElectricalPhaseConfiguration | undefined,
  neutralPosition: 'left' | 'right' = 'right'
): string => {
  if (phase === 'three-phase') return 'L1-L2-L3'
  const active = phase === 'L2+N'
    ? 'L2'
    : phase === 'L3+N'
      ? 'L3'
      : phase === 'L1+L2+L3+N'
        ? 'L1-L2-L3'
        : 'L1'
  return neutralPosition === 'left' ? `N-${active}` : `${active}-N`
}

export const neutralPositionForManufacturer = (
  manufacturer: string | undefined
): 'left' | 'right' | undefined => {
  const normalized = manufacturer?.trim().toLocaleLowerCase('nl-BE') ?? ''
  if (/schneider/.test(normalized)) return 'left'
  if (/\b(?:teco|tecko)\b/.test(normalized)) return 'right'
  return undefined
}

export const defaultManufacturerForDevice = (
  role: ElectricalRole,
  circuitType: ElectricalCircuitType | undefined,
  name = '',
  path = ''
): string | undefined => {
  if (role === 'protection') return 'Schneider Electric'
  const searchable = `${name} ${path}`.toLocaleLowerCase('nl-BE')
  if (
    role === 'switch'
    || circuitType === 'sockets'
    || /\b(?:socket|outlet|stopcontact|schakelaar|switch|drukknop)\b/.test(searchable)
  ) return 'Niko'
  return undefined
}

export const shouldShowPhaseLabel = (
  poles: number | undefined,
  showPhaseLabel: boolean | undefined
): boolean => poles !== 4 && showPhaseLabel !== false

export const phaseConfigurationLabelForPoles = (
  poles: number | undefined,
  phase: ElectricalPhaseConfiguration | undefined,
  neutralPosition: 'left' | 'right' = 'right'
): string => {
  if (poles === 4) return ''
  const isThreePhase = phase === 'three-phase' || phase === 'L1+L2+L3+N'
  if (isThreePhase) return poles === 3 ? 'L1-L2-L3' : ''
  return phaseConfigurationLabel(phase, neutralPosition)
}

export const breakerCurrentLabel = (
  current: number | string,
  curve?: ElectricalDeviceMetadata['breakerCurve']
): string => {
  const text = typeof current === 'number' ? `${current}A` : current
  const rating = /^([BCD])?(\d+(?:\.\d+)?)A$/i.exec(text.trim())
  if (!rating) return text
  const prefix = curve ?? rating[1]?.toUpperCase() ?? 'C'
  return `${prefix === 'other' ? '' : prefix}${rating[2]}A`
}

export const DEFAULT_RCD_TYPE = 'A' as const

export const isRcdType = (value: unknown): value is NonNullable<ElectricalDeviceMetadata['rcdType']> =>
  value === 'AC' || value === 'A' || value === 'F' || value === 'B' || value === 'other'

export const rcdTypeFromLabel = (label: string | undefined): ElectricalDeviceMetadata['rcdType'] => {
  const value = label?.replace(/^Type /i, '')
  return value === 'Other' ? 'other' : isRcdType(value) ? value : undefined
}

export const defaultRcdTypeForDevice = (name: string, path: string): typeof DEFAULT_RCD_TYPE | undefined =>
  /residual-current|differential|differentieel|\brcd\b/i.test(`${name} ${path}`) ? DEFAULT_RCD_TYPE : undefined

export const rcdTypeLabel = (type: ElectricalDeviceMetadata['rcdType'] = DEFAULT_RCD_TYPE): string => {
  return `Type ${type === 'other' ? 'Other' : type}`
}

const finitePositive = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

export const breakerCapacityA = (value?: number): number => finitePositive(value) ?? 3000

const deviceSearchText = (name: string, path: string): string => `${name} ${path}`.toLowerCase()

export const isEarthingDevice = (name: string, path: string): boolean => {
  const searchable = deviceSearchText(name, path)
  // "Wall outlet with grounding" describes a socket contact, not an earthing
  // electrode. Treat grounding words as earthing only outside load terminology.
  if (/\b(socket|outlet|stopcontact)\b/.test(searchable)) return false
  return /\b(earthing|earth|grounding|ground|aarding|equipotential)\b/.test(searchable)
}

export const isDistributionBoardDevice = (name: string, path: string): boolean =>
  /\b(distribution.?board|switchboard|panelboard|board|bord|verdeelbord|verdeelkast|schakelkast|electrical.?cabinet|distribution.?panel)\b/.test(
    deviceSearchText(name, path)
  )

export const isJunctionBoxDevice = (name: string, path: string): boolean =>
  /junction[\s_-]*box|connection[\s_-]*box|lasdoos|aftakdoos/.test(deviceSearchText(name, path))

export const inferElectricalRole = (name: string, path: string): ElectricalRole => {
  const searchable = deviceSearchText(name, path)
  if (isEarthingDevice(name, path)) return 'neutral'
  if (isDistributionBoardDevice(name, path)) return 'junction'
  if (/protection|automaat|breaker|fuse|differential|rcd/.test(searchable)) return 'protection'
  if (/switch|schakel|drukknop|push.?button|contactor|relais|relay/.test(searchable)) return 'switch'
  if (/junction/.test(searchable) || isJunctionBoxDevice(name, path)) return 'junction'
  if (
    /socket|outlet|stopcontact|consumption|lighting|lamp|light|spot|motor|heater|boiler|load|inverter|omvormer|photovolta|\bpv\b|solar/.test(
      searchable
    )
  ) {
    return 'load'
  }
  return 'neutral'
}

export const inferCircuitType = (name: string, path: string): ElectricalCircuitType => {
  const searchable = `${name} ${path}`.toLowerCase()
  if (/socket|outlet|stopcontact/.test(searchable)) return 'sockets'
  if (/motor/.test(searchable)) return 'motor'
  if (/lighting|lamp|light|spot/.test(searchable)) return 'lighting'
  return 'other'
}

export const electricalMetadataFromCatalog = (
  metadata: Record<string, unknown> | undefined,
  name: string,
  path: string
): ElectricalDeviceMetadata => {
  const explicit =
    metadata?.electrical && typeof metadata.electrical === 'object'
      ? (metadata.electrical as Record<string, unknown>)
      : metadata ?? {}
  const candidateRole = explicit.role ?? explicit.bindingRole
  const role: ElectricalRole =
    candidateRole === 'switch' ||
    candidateRole === 'load' ||
    candidateRole === 'protection' ||
    candidateRole === 'junction' ||
    candidateRole === 'neutral'
      ? candidateRole
      : inferElectricalRole(name, path)
  const candidateType = explicit.circuitType
  const circuitType: ElectricalCircuitType =
    candidateType === 'lighting' ||
    candidateType === 'sockets' ||
    candidateType === 'motor' ||
    candidateType === 'mixed' ||
    candidateType === 'other'
      ? candidateType
      : inferCircuitType(name, path)
  const phaseConfiguration =
    typeof explicit.phaseConfiguration === 'string' &&
    ['single-phase', 'three-phase', 'L1+N', 'L2+N', 'L3+N', 'L1+L2+L3+N'].includes(explicit.phaseConfiguration)
      ? explicit.phaseConfiguration as ElectricalPhaseConfiguration
      : undefined
  const manufacturer = typeof explicit.manufacturer === 'string'
    ? explicit.manufacturer.trim() || undefined
    : defaultManufacturerForDevice(role, circuitType, name, path)
  const neutralPosition =
    explicit.neutralPosition === 'left' || explicit.neutralPosition === 'right'
      ? explicit.neutralPosition
      : neutralPositionForManufacturer(manufacturer)

  return {
    role,
    circuitType,
    oneWireEligible: explicit.oneWireEligible !== false && (role !== 'neutral' || explicit.oneWireEligible === true),
    ratedCurrentA: finitePositive(explicit.ratedCurrentA),
    breakerCurrentA: finitePositive(explicit.breakerCurrentA),
    ...(finitePositive(explicit.breakingCapacityA) ? { breakingCapacityA: Number(explicit.breakingCapacityA) } : {}),
    poles: finitePositive(explicit.poles),
    phaseConfiguration,
    manufacturer,
    neutralPosition,
    productSeries: typeof explicit.productSeries === 'string' ? explicit.productSeries.trim() || undefined : undefined,
    productReference: typeof explicit.productReference === 'string' ? explicit.productReference.trim() || undefined : undefined,
    solar: sanitizeSolarInstallation(explicit.solar),
    showPhaseLabel:
      typeof explicit.showPhaseLabel === 'boolean' ? explicit.showPhaseLabel : undefined,
    cableFireClass: sanitizeCableFireClass(explicit.cableFireClass),
    cableSectionMm2: finitePositive(explicit.cableSectionMm2),
    cableConductors: finitePositive(explicit.cableConductors),
    hasProtectiveConductor:
      typeof explicit.hasProtectiveConductor === 'boolean' ? explicit.hasProtectiveConductor : undefined,
    cableType:
      explicit.cableType === 'none' ||
      explicit.cableType === 'VOB' ||
      explicit.cableType === 'XVB' ||
      explicit.cableType === 'XVB-Cca' ||
      explicit.cableType === 'XGB' ||
      explicit.cableType === 'XGB-Cca' ||
      explicit.cableType === 'EXVB' ||
      explicit.cableType === 'other'
        ? explicit.cableType
        : undefined,
    cableInstallation:
      explicit.cableInstallation === 'conduit' ||
      explicit.cableInstallation === 'conduit-recessed' ||
      explicit.cableInstallation === 'without-conduit' ||
      explicit.cableInstallation === 'on-wall' ||
      explicit.cableInstallation === 'recessed' ||
      explicit.cableInstallation === 'underground'
        ? explicit.cableInstallation
        : undefined,
    showCableInstallation:
      typeof explicit.showCableInstallation === 'boolean' ? explicit.showCableInstallation : undefined,
    breakerCurve:
      explicit.breakerCurve === 'B' || explicit.breakerCurve === 'C' || explicit.breakerCurve === 'D' || explicit.breakerCurve === 'other'
        ? explicit.breakerCurve
        : undefined,
    rcdSensitivityMa: finitePositive(explicit.rcdSensitivityMa),
    rcdType: isRcdType(explicit.rcdType) ? explicit.rcdType : defaultRcdTypeForDevice(name, path),
    boardId: typeof explicit.boardId === 'string' ? explicit.boardId.trim() || undefined : undefined,
    railId: typeof explicit.railId === 'string' ? explicit.railId.trim() || undefined : undefined,
    notes: typeof explicit.notes === 'string' ? explicit.notes.trim() || undefined : undefined,
    ...(typeof explicit.socketCount === 'number' && Number.isInteger(explicit.socketCount)
      ? { socketCount: Math.max(1, Math.min(9, explicit.socketCount)) }
      : {})
  }
}

export const sanitizeElectricalMetadata = (value: unknown): ElectricalDeviceMetadata | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const role = raw.role
  if (role !== 'switch' && role !== 'load' && role !== 'protection' && role !== 'junction' && role !== 'neutral') {
    return undefined
  }
  const circuitType = raw.circuitType
  return {
    role,
    oneWireEligible: raw.oneWireEligible !== false,
    circuitType:
      circuitType === 'lighting' ||
      circuitType === 'sockets' ||
      circuitType === 'motor' ||
      circuitType === 'mixed' ||
      circuitType === 'other'
        ? circuitType
        : undefined,
    ratedCurrentA: finitePositive(raw.ratedCurrentA),
    breakerCurrentA: finitePositive(raw.breakerCurrentA),
    ...(finitePositive(raw.breakingCapacityA) ? { breakingCapacityA: Number(raw.breakingCapacityA) } : {}),
    poles: finitePositive(raw.poles),
    phaseConfiguration:
      typeof raw.phaseConfiguration === 'string' &&
      ['single-phase', 'three-phase', 'L1+N', 'L2+N', 'L3+N', 'L1+L2+L3+N'].includes(raw.phaseConfiguration)
        ? raw.phaseConfiguration as ElectricalPhaseConfiguration
        : undefined,
    manufacturer: typeof raw.manufacturer === 'string' ? raw.manufacturer.trim() || undefined : undefined,
    neutralPosition:
      raw.neutralPosition === 'left' || raw.neutralPosition === 'right'
        ? raw.neutralPosition
        : neutralPositionForManufacturer(typeof raw.manufacturer === 'string' ? raw.manufacturer : undefined),
    productSeries: typeof raw.productSeries === 'string' ? raw.productSeries.trim() || undefined : undefined,
    productReference: typeof raw.productReference === 'string' ? raw.productReference.trim() || undefined : undefined,
    solar: sanitizeSolarInstallation(raw.solar),
    showPhaseLabel:
      typeof raw.showPhaseLabel === 'boolean' ? raw.showPhaseLabel : undefined,
    cableFireClass: sanitizeCableFireClass(raw.cableFireClass),
    cableSectionMm2: finitePositive(raw.cableSectionMm2),
    cableConductors: finitePositive(raw.cableConductors),
    hasProtectiveConductor:
      typeof raw.hasProtectiveConductor === 'boolean' ? raw.hasProtectiveConductor : undefined,
    cableType:
      raw.cableType === 'none' ||
      raw.cableType === 'VOB' ||
      raw.cableType === 'XVB' ||
      raw.cableType === 'XVB-Cca' ||
      raw.cableType === 'XGB' ||
      raw.cableType === 'XGB-Cca' ||
      raw.cableType === 'EXVB' ||
      raw.cableType === 'other'
        ? raw.cableType
        : undefined,
    cableInstallation:
      raw.cableInstallation === 'conduit' ||
      raw.cableInstallation === 'conduit-recessed' ||
      raw.cableInstallation === 'without-conduit' ||
      raw.cableInstallation === 'on-wall' ||
      raw.cableInstallation === 'recessed' ||
      raw.cableInstallation === 'underground'
        ? raw.cableInstallation
        : undefined,
    showCableInstallation:
      typeof raw.showCableInstallation === 'boolean' ? raw.showCableInstallation : undefined,
    breakerCurve: raw.breakerCurve === 'B' || raw.breakerCurve === 'C' || raw.breakerCurve === 'D' || raw.breakerCurve === 'other' ? raw.breakerCurve : undefined,
    rcdSensitivityMa: finitePositive(raw.rcdSensitivityMa),
    rcdType: raw.rcdType === 'AC' || raw.rcdType === 'A' || raw.rcdType === 'F' || raw.rcdType === 'B' || raw.rcdType === 'other' ? raw.rcdType : undefined,
    boardId: typeof raw.boardId === 'string' ? raw.boardId.trim() || undefined : undefined,
    railId: typeof raw.railId === 'string' ? raw.railId.trim() || undefined : undefined,
    notes: typeof raw.notes === 'string' ? raw.notes.trim() || undefined : undefined,
    ...(typeof raw.socketCount === 'number' && Number.isInteger(raw.socketCount)
      ? { socketCount: Math.max(1, Math.min(9, raw.socketCount)) }
      : {})
  }
}
