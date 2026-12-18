import type { ElectricalBoard, ElectricalProjectProfile } from '../types.js'
import { DEFAULT_RCD_TYPE } from './model/electrical.js'

type SupplyConfiguration = ElectricalProjectProfile['supplyConfiguration']
type PhaseConfiguration = ElectricalProjectProfile['phaseConfiguration']

const isPhaseConfiguration = (value: unknown): value is PhaseConfiguration =>
  value === 'single-phase' ||
  value === 'three-phase' ||
  value === 'L1+N' ||
  value === 'L2+N' ||
  value === 'L3+N' ||
  value === 'L1+L2+L3+N'

export const phaseConfigurationForSupply = (
  supplyConfiguration: SupplyConfiguration,
  phaseConfiguration?: PhaseConfiguration
): PhaseConfiguration => {
  if (supplyConfiguration === '1x230V+N') {
    return phaseConfiguration === 'L2+N' || phaseConfiguration === 'L3+N' ? phaseConfiguration : 'L1+N'
  }
  if (supplyConfiguration === '3x230V') return 'three-phase'
  if (supplyConfiguration === '3x400V+N') return 'L1+L2+L3+N'
  return isPhaseConfiguration(phaseConfiguration) ? phaseConfiguration : DEFAULT_AREI_PROFILE.phaseConfiguration
}

export const DEFAULT_AREI_PROFILE: ElectricalProjectProfile = {
  standard: 'AREI',
  edition: 'Book 1 (current edition)',
  distributor: '',
  supplyConfiguration: '1x230V+N',
  supplyVoltageV: 230,
  phaseConfiguration: 'single-phase',
  earthingSystem: 'unknown',
  defaultPoles: 2,
  boards: [
    {
      id: 'main',
      name: 'Main distribution board',
      rails: [{ id: 'rail-1', name: 'Rail 1' }]
    }
  ]
}

export const normalizeElectricalProfile = (profile: ElectricalProjectProfile | undefined): ElectricalProjectProfile => {
  const supplyConfiguration: SupplyConfiguration =
    profile?.supplyConfiguration === '3x230V' ||
    profile?.supplyConfiguration === '3x400V+N' ||
    profile?.supplyConfiguration === 'other'
      ? profile.supplyConfiguration
      : '1x230V+N'
  return {
    standard: 'AREI',
    edition: profile?.edition?.trim() || DEFAULT_AREI_PROFILE.edition,
    distributor: profile?.distributor?.trim() || '',
    supplyConfiguration,
    supplyVoltageV:
      typeof profile?.supplyVoltageV === 'number' && profile.supplyVoltageV > 0
        ? profile.supplyVoltageV
        : DEFAULT_AREI_PROFILE.supplyVoltageV,
    phaseConfiguration: phaseConfigurationForSupply(supplyConfiguration, profile?.phaseConfiguration),
    earthingSystem:
      profile?.earthingSystem === 'TT' || profile?.earthingSystem === 'TN' || profile?.earthingSystem === 'IT'
        ? profile.earthingSystem
        : 'unknown',
    defaultPoles:
      typeof profile?.defaultPoles === 'number' && profile.defaultPoles > 0
        ? profile.defaultPoles
        : DEFAULT_AREI_PROFILE.defaultPoles,
    boards: profile?.boards?.length
      ? profile.boards.map((board) => ({
          ...board,
          rails: board.rails?.length ? board.rails.map((rail) => ({ ...rail })) : [{ id: 'rail-1', name: 'Rail 1' }],
          mainDifferential: board.mainDifferential ? { ...board.mainDifferential, type: board.mainDifferential.type ?? DEFAULT_RCD_TYPE } : undefined,
          additionalDifferentials: board.additionalDifferentials?.map((item) => ({ ...item, type: item.type ?? DEFAULT_RCD_TYPE }))
        }))
      : DEFAULT_AREI_PROFILE.boards?.map((board) => ({ ...board, rails: board.rails.map((rail) => ({ ...rail })) }))
  }
}

export const addElectricalBoard = (profile: ElectricalProjectProfile | undefined, name: string) => {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Vul een naam voor de kast in.')
  const boards = profile?.boards?.length
    ? [...profile.boards]
    : normalizeElectricalProfile(undefined).boards ?? []
  const next: ElectricalProjectProfile = { ...(profile ?? normalizeElectricalProfile(undefined)), boards }
  const baseId = trimmed.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'verdeelbord'
  const ids = new Set(boards.map((board) => board.id))
  let id = baseId
  for (let suffix = 2; ids.has(id); suffix += 1) id = `${baseId}-${suffix}`
  boards.push({ id, name: trimmed, rails: [{ id: 'rail-1', name: 'Rail 1' }] })
  return { profile: next, id }
}

export const electricalRailName = (id: string): string => id.replace(/^rail-(\d+)$/, 'Rail $1')

export const electricalRailOptions = (
  board: Pick<ElectricalBoard, 'rails'> | undefined, referenced: readonly (string | undefined)[] = []
) => {
  const rails = [...(board?.rails ?? [])]
  const ids = new Set(rails.map(({ id }) => id))
  for (const id of referenced) {
    if (!id || ids.has(id)) continue
    rails.push({ id, name: electricalRailName(id) })
    ids.add(id)
  }
  return rails
}

export const nextElectricalRailId = (rails: readonly ElectricalBoard['rails'][number][]) => {
  const occupied = new Set(rails.flatMap(({ id }) => {
    const match = /^rail-([1-9]\d{0,2})$/.exec(id)
    return match ? [Number(match[1])] : []
  }))
  let number = 1
  for (const { id } of rails) {
    if (/^rail-[1-9]\d{0,2}$/.test(id)) continue
    while (occupied.has(number)) number++
    occupied.add(number)
  }
  number = 1
  while (occupied.has(number)) number++
  return `rail-${number}`
}

export const addElectricalRail = (
  profile: ElectricalProjectProfile | undefined, boardId: string, source?: ElectricalBoard['rails'][number]
) => {
  const next = normalizeElectricalProfile(profile)
  const board = next.boards?.find((item) => item.id === boardId)
  if (!board) throw new Error('De gekozen kast bestaat niet meer.')
  const ids = new Set(board.rails.map((rail) => rail.id))
  const id = source?.id ?? nextElectricalRailId(board.rails)
  if (ids.has(id)) throw new Error('Deze rail bestaat al in de gekozen kast.')
  board.rails.push(source ? { ...source } : { id, name: electricalRailName(id) })
  return { profile: next, id }
}

export const electricalSupplyLabel = (profile: ElectricalProjectProfile | undefined): string | undefined => {
  if (!profile) return undefined
  const normalized = normalizeElectricalProfile(profile)
  if (normalized.supplyConfiguration !== 'other') return normalized.supplyConfiguration
  const phase = normalized.phaseConfiguration === 'single-phase' ? '1F'
    : normalized.phaseConfiguration === 'three-phase' ? '3F'
      : normalized.phaseConfiguration
  return `${normalized.supplyVoltageV}V · ${phase}`
}
