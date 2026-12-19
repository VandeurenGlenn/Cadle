import { cableLabelText } from './model/cable-designation.js'
import type { CabinetCircuitSymbol, CabinetSymbolChoice, CircuitScheduleLayout, ElectricalBoard, ElectricalProjectProfile, Project, ProjectCircuitSpecification, UUID } from '../types.js'
import { analyzeCircuits, bindingParts, boardCircuitKey, circuitBindingSpecification, circuitFamilyFromKey, circuitKeyForBoardGroups,
  circuitGroupsByBoard, inferCircuitRole, type CircuitAnalysis, type CircuitGroup } from './circuit-analysis.js'
import type { Shape } from './model/types.js'
import { sanitizeConnection } from './model/electrical-connection.js'
import { nativeStateForProjectPage } from './model/document-state.js'
import { explicitLinkedPageKey } from '../data/page-operations.js'
import { connectedOneWireRails, isOneWireDistributionProtection } from './interaction/connected-conductors.js'
import { oneWireSymbolConnectionAnchors } from './layout/onewire-connections.js'
import { orderedOneWireDifferentials } from './layout/onewire-topology.js'
import { dossierColors as colors, dossierText as text, type DossierCircuitPage } from './export/dossier-page-svg.js'
import { cabinetApplianceSymbols, isCabinetSymbolChoice } from './cabinet-circuit-symbols.js'
import { electricalRailOptions } from './electrical-profile.js'

// Legacy documents sometimes store the display name instead of the board id.
// Exact ids win, and ambiguous names must never combine independent boards.
const scheduleBoardResolver = (profile?: ElectricalProjectProfile) => {
  const boards = profile?.boards ?? []
  const ids = new Set(boards.map(board => board.id))
  const normalize = (value: string) => value.trim().toLowerCase().replace(/[ _-]+/g, '-')
  const aliases = new Map<string, Set<string>>()
  for (const board of boards) {
    for (const value of [board.name, board.id]) {
      const key = normalize(value)
      const matches = aliases.get(key) ?? new Set<string>()
      matches.add(board.id)
      aliases.set(key, matches)
    }
  }
  return (value?: string) => {
    if (!value || ids.has(value)) return value
    const matches = aliases.get(normalize(value))
    return matches?.size === 1 ? [...matches][0] : value
  }
}

const railDestination = (shape: Shape | undefined): { boardId: string; railId: string } | undefined => {
  const link = shape?.sourceLink
  if (link?.kind === 'board' && link.role.startsWith('board:')) return { boardId: link.id, railId: '' }
  if (link?.kind !== 'board' || !link.role.startsWith('rail:')) {
    const stored = /^board:(.+):rail:(rail-\d+)$/.exec(shape?.generationKey ?? '')
    return stored ? { boardId: stored[1], railId: stored[2] } : undefined
  }
  const railId = link.role.slice('rail:'.length)
  const prefix = `${link.id}:`
  return { boardId: link.id, railId: railId.startsWith(prefix) ? railId.slice(prefix.length) : railId }
}

/** Floor-plan devices stay authoritative; schematic data supplies circuit settings and missing families. */
export const analyzeCircuitSchedule = (
  floorPlanShapes: readonly Shape[],
  oneWireShapes: readonly Shape[],
  profile?: ElectricalProjectProfile,
  circuitSpecifications: Record<string, ProjectCircuitSpecification> = {}
): CircuitAnalysis => {
  const boardFor = scheduleBoardResolver(profile)
  circuitSpecifications = Object.fromEntries(Object.entries(circuitSpecifications).map(([key, spec]) =>
    [key, spec.boardId ? { ...spec, boardId: boardFor(spec.boardId) } : spec]))
  floorPlanShapes = floorPlanShapes.map(shape => shape.kind === 'symbol' && shape.electrical?.boardId
    ? { ...shape, electrical: { ...shape.electrical, boardId: boardFor(shape.electrical.boardId) } } : shape)
  const floorPlan = analyzeCircuits(floorPlanShapes, profile, circuitSpecifications)
  const knownBoards = new Map<string, Set<string>>()
  for (const group of floorPlan.groups) {
    const boards = knownBoards.get(group.family) ?? new Set<string>()
    boards.add(group.specification.boardId ?? 'main')
    knownBoards.set(group.family, boards)
  }
  const inferred: Record<string, ProjectCircuitSpecification> = {}
  const additional: Shape[] = []
  const seen = new Set<string>()
  // A move in the schedule updates the family assignment. Older schematic
  // copies can still point to the former rail. Preserve genuinely separate
  // breakers with the same letter on different boards.
  const drawnBoards = new Map<string, Set<string>>()
  const physicalRails = new Map(oneWireShapes.filter((shape) => shape.kind === 'line').map((shape) => [shape.id, shape]))
  for (const shape of oneWireShapes) {
    if (shape.hidden || shape.kind !== 'symbol' || shape.sourceLink?.role !== 'breaker') continue
    const family = bindingParts(shape.bindingId ?? shape.sourceLink.id)?.family
    const owner = boardFor(shape.electrical?.boardId ?? railDestination(physicalRails.get(shape.oneWireRailId ?? ''))?.boardId)
    if (!family || !owner) continue
    const owners = drawnBoards.get(family) ?? new Set<string>()
    owners.add(owner)
    drawnBoards.set(family, owners)
  }
  for (const shape of oneWireShapes) {
    if (shape.hidden) continue
    const bindingId = shape.bindingId ?? (shape.kind === 'symbol' && shape.sourceLink?.kind === 'board' &&
      shape.sourceLink.role === 'breaker' ? shape.sourceLink.id : undefined)
    if (!bindingId) continue
    const binding = bindingParts(bindingId)
    if (!binding) continue
    const destination = railDestination(physicalRails.get(shape.oneWireRailId ?? ''))
    const symbolBoard = boardFor(shape.kind === 'symbol' && !isOneWireDistributionProtection(shape) ? shape.electrical?.boardId : undefined)
    const known = knownBoards.get(binding.family)
    const familyBoard = circuitSpecifications[binding.family]?.boardId
    const assigned = familyBoard && known?.size === 1 && known.has(familyBoard) &&
      drawnBoards.get(binding.family)?.size === 1 &&
      (binding.bindingId === binding.family || !circuitSpecifications[binding.bindingId]?.boardId)
      ? familyBoard : undefined
    const resolved = circuitBindingSpecification(binding, circuitSpecifications, assigned ?? symbolBoard ?? boardFor(destination?.boardId))
    if (!symbolBoard && !destination?.boardId && known && known.size > 1 && !circuitSpecifications[binding.bindingId]?.boardId) continue
    const knownBoard = !symbolBoard && !destination?.boardId && known?.size === 1 ? [...known][0] : undefined
    const boardId = knownBoard ?? resolved.boardId
    const scoped = Boolean(((symbolBoard || destination?.boardId) && !known?.has(boardId)) || (known && known.size > 1) ||
      floorPlan.groups.some((group) => group.family === binding.family && group.circuitKey))
    const circuitKey = scoped
      ? floorPlan.groups.find((group) => group.family === binding.family &&
          (group.specification.boardId ?? 'main') === boardId)?.circuitKey ?? boardCircuitKey(boardId, binding.family)
      : binding.family
    const key = `${circuitKey}:${binding.bindingId}:${shape.generationKey ??
      (shape.sourceLink?.kind === 'device' ? shape.sourceLink.id : shape.id)}`
    if (seen.has(key)) continue
    seen.add(key)
    const previous = inferred[circuitKey] ?? {}
    if (shape.kind === 'text' && shape.sourceLink?.role === 'cable-section') {
      // Older empty circuits have a cable caption but no cable conductor object.
      const match = /^(\d+)([GX])(\d+(?:[.,]\d+)?)\s*mm(?:²|2)(?:\s+(VOB|XVB|XGB|EXVB|other)(?:[\s-]+(.+))?)?$/i
        .exec(shape.text.split(' · ')[0].trim())
      if (match) {
        const cable = sanitizeConnection({ kind: 'cable', conductors: Number(match[1]),
          sectionMm2: Number(match[3].replace(',', '.')), hasProtectiveConductor: match[2].toUpperCase() === 'G',
          cableType: match[4] ?? 'none', fireClass: match[5] })
        if (cable?.conductors && cable.sectionMm2) inferred[circuitKey] = {
          cableConductors: cable.conductors, cableSectionMm2: cable.sectionMm2,
          hasProtectiveConductor: cable.hasProtectiveConductor, cableType: cable.cableType,
          cableFireClass: cable.fireClass, ...previous
        }
      }
    }
    if (shape.kind === 'line' && shape.connection?.kind === 'cable') {
      const cable = shape.connection
      inferred[circuitKey] = {
        ...previous,
        cableConductors: cable.conductors ?? previous.cableConductors,
        cableSectionMm2: cable.sectionMm2 ?? previous.cableSectionMm2,
        cableType: cable.cableType ?? previous.cableType,
        cableFireClass: cable.fireClass ?? previous.cableFireClass,
        hasProtectiveConductor: cable.hasProtectiveConductor ?? previous.hasProtectiveConductor
      }
    }
    if (shape.kind !== 'symbol' && shape.kind !== 'image') continue
    if (shape.kind === 'symbol' && shape.electrical?.oneWireEligible === false) continue
    const role = inferCircuitRole(shape)
    if (role === 'neutral' || role === 'junction') continue
    if (shape.kind === 'symbol' && role === 'protection' && shape.electrical &&
      !isOneWireDistributionProtection(shape)) {
      const { role: _role, oneWireEligible: _eligible, ratedCurrentA, circuitType, ...electrical } = shape.electrical
      inferred[circuitKey] = {
        ...previous,
        ...(destination?.railId ? { railId: destination.railId } : {}),
        ...Object.fromEntries(Object.entries(electrical).filter(([, value]) => value !== undefined)),
        ...(symbolBoard ? { boardId } : {}),
        breakerCurrentA: electrical.breakerCurrentA ?? ratedCurrentA ?? previous.breakerCurrentA,
        ...(circuitType && circuitType !== 'other' ? { circuitType } : {})
      }
    }
    // Generated group IDs describe rows, not logical devices on a floor plan.
    if (!known?.has(boardId)) {
      additional.push({
        ...shape, bindingId, groupId: shape.groupId?.startsWith('onewire-') ? undefined : shape.groupId,
        ...(scoped && shape.kind === 'symbol' ? { electrical: { role, ...shape.electrical, boardId } } : {})
      })
    }
  }
  if (!additional.length && !Object.keys(inferred).length) return floorPlan
  for (const key of Object.keys(inferred)) {
    const family = circuitFamilyFromKey(key)
    const defaults = circuitSpecifications[family]
    const familyDefaults = !defaults?.boardId || key === family || key === boardCircuitKey(defaults.boardId, family) ? defaults : undefined
    inferred[key] = { ...inferred[key], ...familyDefaults, ...circuitSpecifications[key] }
  }
  return analyzeCircuits([...floorPlanShapes, ...additional], profile, { ...circuitSpecifications, ...inferred })
}

const cleanName = (value: string): string =>
  value
    .replace(/\.svg$/i, '')
    .replaceAll(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const wrap = (value: string, max = 24, lines = 3): string[] => {
  const words = value.split(/\s+/).filter(Boolean)
  const result: string[] = []
  for (const word of words) {
    const current = result.at(-1)
    if (!current || `${current} ${word}`.length > max) result.push(word)
    else result[result.length - 1] = `${current} ${word}`
  }
  if (result.length <= lines) return result
  const clipped = result.slice(0, lines)
  clipped[lines - 1] = `${clipped[lines - 1].slice(0, Math.max(1, max - 1))}…`
  return clipped
}

export type ScheduleCircuit = {
  id: string
  boardId: string
  protection: string
  poles: string
  cable: string
  consumers: string[]
  note?: string
  description?: string
  symbols?: readonly CabinetCircuitSymbol[]
  rooms: string[]
  category: string
  modules: number
  railId?: string
  implicitRail?: boolean
  mainDifferential?: boolean
  suppliedCircuitIds?: string[]
  protectionId?: string
  topologyIndex?: number
  topologyMain?: boolean
  sourceShapes?: Array<{ pageKey: string; shapeId: string }>
}

export type CircuitScheduleEditorItem = {
  id: string
  boardId: string
  title: string
  subtitle: string
  poles: string
  ratedCurrent: string
  sensitivity?: string
  symbols?: readonly CabinetCircuitSymbol[]
  symbolChoice?: CabinetSymbolChoice
  note?: string
  defaultDescription?: string
  kind: 'differential' | 'residual-breaker' | 'breaker' | 'meter-breaker' | 'circuit'
  modules: number
  cable?: string
  railId?: string
  implicitRail?: boolean
  differentialIds?: string[]
  circuits?: string[]
  assignmentWarning?: string
  mainDifferential?: boolean
  suppliedCircuitIds?: string[]
  protectionId?: string
  topologyIndex?: number
  topologyMain?: boolean
  sourceShapes?: Array<{ pageKey: string; shapeId: string }>
}

export type CircuitScheduleNoteEdit = { id: string; note?: string; symbolChoice?: CabinetSymbolChoice }
export type CircuitScheduleRailEdit = { id: string; boardId: string; railId: string }

export const canAssignCabinetRail = (item: CircuitScheduleEditorItem): boolean =>
  item.kind === 'circuit' || item.kind === 'differential' || item.id.startsWith('PV:')

export const cabinetSymbols = ({ kind, note, symbolChoice, symbols }: CircuitScheduleEditorItem): readonly CabinetCircuitSymbol[] => {
  if (symbolChoice === 'none') return []
  if (symbolChoice && symbolChoice !== 'auto') return [symbolChoice]
  const appliances = kind === 'circuit' ? cabinetApplianceSymbols(note) : []
  return appliances.length > 0 && appliances.length <= 2 ? appliances : symbols ?? []
}

export const cabinetDeviceRating = (item: CircuitScheduleEditorItem): string =>
  [item.poles, item.ratedCurrent, item.sensitivity].filter(Boolean).join(' ')

const protectionDescriptionLabel = (id: string): string | undefined =>
  id.startsWith('REM:') ? 'remautomaat' : id.startsWith('PV:') ? 'PV-automaat' : id.startsWith('DIFF:') ? 'differentieel' : undefined

export const circuitScheduleDescriptionLabel = (item: CircuitScheduleEditorItem, locale: 'nl' | 'en' = 'nl'): string | undefined => {
  if (locale === 'en') {
    if (item.kind === 'circuit') return `circuit ${circuitFamilyFromKey(item.id)}`
    if (item.mainDifferential) return 'main RCD'
    if (item.id.startsWith('REM:')) return 'limiting breaker'
    if (item.id.startsWith('PV:')) return 'PV breaker'
    if (item.id.startsWith('DIFF:')) return 'RCD'
    return undefined
  }
  if (item.kind === 'circuit') return `kring ${circuitFamilyFromKey(item.id)}`
  if (item.mainDifferential) return 'hoofddifferentieel'
  return protectionDescriptionLabel(item.id)
}

export const circuitScheduleDescription = (item: CircuitScheduleEditorItem): string =>
  item.note ?? (protectionDescriptionLabel(item.id) ? item.title
    : item.defaultDescription ?? (item.kind === 'circuit' && item.title !== item.id ? item.title : ''))

export const circuitScheduleItemLabel = (id: string): string =>
  id.startsWith('DIFF:') ? 'DIFF'
    : id.startsWith('REM:') ? 'REM'
      : id.startsWith('AUT:') ? 'AUT'
        : id.startsWith('SW:') ? 'INT'
          : id.startsWith('PV:') ? 'PV' : circuitFamilyFromKey(id)

const circuitCategory = (type: CircuitGroup['specification']['circuitType']): string => {
  switch (type) {
    case 'lighting':
      return 'Verlichting'
    case 'sockets':
      return 'Stopcontacten'
    case 'motor':
      return 'Motor'
    case 'mixed':
      return 'Gemengde kring'
    default:
      return ''
  }
}

const countedNames = (groups: readonly CircuitGroup[]): string[] => {
  const counts = new Map<string, number>()
  for (const group of groups) {
    const loads = group.components.filter((component) => component.role === 'load' || component.role === 'junction')
    const components = loads.length ? loads : group.components.filter((component) =>
      component.role !== 'switch' && component.role !== 'protection')
    for (const component of components) {
      const name = cleanName(component.name)
      if (!name) continue
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }
  return [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
}

const curveFromRating = (rating: string): string => /^[BCD](?=\s*\d)/.exec(rating.trim().toUpperCase())?.[0] ?? ''

const breakerCurveLabel = (curve: CircuitGroup['specification']['breakerCurve'], rating = '', fallback = ''): string =>
  curve === 'other' ? '' : curve ?? (curveFromRating(rating) || fallback)

const amperageFromRating = (rating: string): number =>
  Number.parseFloat(rating.trim().slice(curveFromRating(rating).length).replace(',', '.'))

export const circuitScheduleRows = (analysis: CircuitAnalysis): ScheduleCircuit[] => {
  const circuits = circuitGroupsByBoard(analysis.groups)
  const familyCounts = new Map<string, number>()
  for (const [group] of circuits) familyCounts.set(group.family, (familyCounts.get(group.family) ?? 0) + 1)
  return circuits.map((groups) => {
    const specification = groups[0].specification
    const family = groups[0].family
    const id = circuitKeyForBoardGroups(groups, familyCounts.get(family)! > 1)
    const curve = breakerCurveLabel(specification.breakerCurve)
    const circuitTypes = groups.flatMap(({ components, specification: groupSpecification }) => groupSpecification.circuitType === 'mixed'
      ? components.filter(({ role }) => role === 'load').map(({ circuitType }) => circuitType)
      : [groupSpecification.circuitType])
    const appliances = new Set(groups.flatMap(({ components }) => components.flatMap(({ role, name, path }) => {
      if (role !== 'load') return []
      const filename = path?.split('/').at(-1)?.replace(/\.svg$/i, '').replaceAll('%20', ' ')
      const pathSymbols = cabinetApplianceSymbols(filename)
      return pathSymbols.length ? pathSymbols : cabinetApplianceSymbols(name)
    })))
    const symbols = appliances.size > 0 && appliances.size <= 2 ? [...appliances]
      : (['sockets', 'lighting'] as const).filter((type) => circuitTypes.includes(type))
    return {
      id,
      boardId: specification.boardId ?? 'main',
      railId: specification.railId ?? 'rail-1',
      ...(!specification.railId ? { implicitRail: true } : {}),
      protection: `${curve}${specification.breakerCurrentA}A`,
      poles: `${specification.poles}P`,
      cable: specification.reserve ? '' : cableLabelText({ conductors: specification.cableConductors, sectionMm2: specification.cableSectionMm2,
        cableType: specification.cableType, fireClass: specification.cableFireClass, hasProtectiveConductor: specification.hasProtectiveConductor },
        specification.hasProtectiveConductor ? undefined : 'x'),
      consumers: countedNames(groups),
      rooms: [
        ...new Set(
          groups.flatMap((group) =>
            group.components.map((component) => component.roomName).filter((name): name is string => Boolean(name))
          )
        )
      ],
      category: specification.reserve ? 'Reserve' : circuitCategory(specification.circuitType),
      ...(symbols.length ? { symbols } : {}),
      modules: Math.max(1, specification.poles),
      ...(specification.notes ? { note: specification.notes } : {})
    }
  })
}

const PAGE_X = 8
const PAGE_Y = 28
const PAGE_W = 194

const differentialRows = (project: Project | null): ScheduleCircuit[] => {
  const boards = project?.electricalProfile?.boards ?? []
  return boards.flatMap((board) => {
    const protections = [
      ...(board.mainDifferential ? [{ ...board.mainDifferential, main: true }] : []),
      ...(board.additionalDifferentials ?? []).map((item) => ({ ...item, main: false }))
    ]
    return protections.map((protection, index) => ({
      id: protection.main ? `DIFF:${board.id}:MAIN` : `DIFF:${board.id}:${protection.id || index}`,
      boardId: board.id,
      protectionId: protection.id,
      railId: protection.railId,
      mainDifferential: protection.main,
      protection: `${protection.ratedCurrentA}A / ${protection.sensitivityMa}mA`,
      poles: `${protection.poles}P`,
      cable: protection.type ? `TYPE ${protection.type}` : '',
      consumers: [],
      rooms: [],
      category: protection.main ? 'Hoofddifferentieel' : 'Differentieel',
      modules: Math.max(1, protection.poles)
    }))
  })
}

const unlabelledBreakerRows = (project: Project | null): ScheduleCircuit[] => {
  if (!project) return []
  const boardFor = scheduleBoardResolver(project.electricalProfile)
  const rows = new Map<string, ScheduleCircuit>()
  for (const [pageKey, page] of Object.entries(project.pages ?? {})) {
    if (page.pageType !== 'onewire') continue
    const buildingScope = explicitLinkedPageKey(project, pageKey) ?? 'legacy'
    const shapes = nativeStateForProjectPage(project, pageKey as UUID)?.shapes ?? []
    for (const shape of shapes) {
      if (shape.kind !== 'symbol' || shape.hidden || inferCircuitRole(shape) !== 'protection' ||
        isOneWireDistributionProtection(shape)) continue
      const topologyRole = /^board:.+:topology:(?:v\d+:)?(main-switch|main-differential|additional-differential-[a-z]+-\d+|residual-breaker|solar-breaker)$/
        .exec(shape.generationKey ?? '')?.[1]
      const role = shape.sourceLink?.role ?? topologyRole ?? ''
      if (shape.electrical?.solar && shape.groupId?.startsWith('solar-installation-')) continue
      if (/^(?:main-switch|main-differential|additional-differential-|residual-breaker|solar-breaker|earth)/.test(role)) continue
      const sourceBinding = shape.bindingId ?? (role === 'breaker' && shape.sourceLink?.kind === 'board'
        ? shape.sourceLink.id : '')
      if (bindingParts(sourceBinding)) continue

      const identity = shape.generationKey
        ? `${buildingScope}:${shape.generationKey}`
        : `${pageKey}:${shape.id}`
      const id = `AUT:${identity}`
      const previous = rows.get(id)
      if (previous) {
        previous.sourceShapes?.push({ pageKey, shapeId: shape.id })
        continue
      }
      const electrical = shape.electrical
      const overrides = shape.symbolTextOverrides ?? {}
      const rating = overrides['rated-current'] || overrides['desc:40A'] || ''
      const current = electrical?.breakerCurrentA ?? electrical?.ratedCurrentA ?? amperageFromRating(rating)
      const poles = electrical?.poles ?? Number.parseInt(overrides.poles ?? overrides['desc:nP'] ?? '', 10)
      const curve = breakerCurveLabel(electrical?.breakerCurve, rating)
      const conductors = electrical?.cableConductors
      const section = electrical?.cableSectionMm2
      const cable = conductors && section
        ? cableLabelText({
            conductors,
            sectionMm2: section,
            cableType: electrical.cableType,
            fireClass: electrical.cableFireClass,
            hasProtectiveConductor: electrical.hasProtectiveConductor
          }, electrical.hasProtectiveConductor ? undefined : 'x')
        : ''
      rows.set(id, {
        id,
        boardId: boardFor(electrical?.boardId) ?? 'unassigned',
        railId: electrical?.railId,
        protection: `${curve}${Number.isFinite(current) ? `${current}A` : '? A'}`,
        poles: Number.isFinite(poles) ? `${poles}P` : '? P',
        cable,
        consumers: [],
        note: 'Geen kring gekoppeld',
        rooms: [],
        category: overrides.description?.trim() || 'Automaat zonder kring',
        modules: Number.isFinite(poles) ? Math.max(1, poles) : 2,
        sourceShapes: [{ pageKey, shapeId: shape.id }]
      })
    }
  }
  return [...rows.values()]
}

const scheduleProtections = (project: Project | null, circuits: Pick<ScheduleCircuit, 'id' | 'boardId' | 'railId'>[]): ScheduleCircuit[] => {
  const rows = differentialRows(project)
  if (!project) return rows
  const boardFor = scheduleBoardResolver(project.electricalProfile)
  const plan = project.oneWireTopology
  // Newly planned devices must not absorb an existing device with identical ratings.
  const separateIds = new Set(project.electricalProfile?.boards?.flatMap((board) =>
    board.additionalDifferentials?.filter((item) => item.matchExistingSources === false)
      .map((item) => `DIFF:${board.id}:${item.id}`) ?? []))
  const mainBoardId = project.electricalProfile?.boards?.[0]?.id ?? 'main'
  if (plan?.mainSwitch) {
    const poles = plan.mainSwitchPoles ?? project.electricalProfile?.defaultPoles ?? 2
    rows.push({ id: `SW:${mainBoardId}:main-switch`, boardId: mainBoardId,
      protection: `${plan.mainSwitch.ratedCurrentA}A`, poles: `${poles}P`, cable: '', consumers: [], rooms: [],
      category: 'Hoofdautomaat', note: 'kWh-kast', modules: Math.max(1, poles) })
  }
  if (plan?.mainDifferential && !rows.some((row) => row.boardId === mainBoardId && row.mainDifferential)) {
    rows.push({ id: `DIFF:${mainBoardId}:MAIN`, boardId: mainBoardId, mainDifferential: true, railId: plan.mainDifferential.railId,
      protection: `${plan.mainDifferential.ratedCurrentA}A / ${plan.mainDifferential.sensitivityMa}mA`,
      poles: `${plan.mainDifferentialPoles ?? project.electricalProfile?.defaultPoles ?? 2}P`,
      cable: `TYPE ${plan.mainDifferential.rcdType ?? 'A'}`, consumers: [], rooms: [],
      category: 'Hoofddifferentieel', modules: plan.mainDifferentialPoles ?? project.electricalProfile?.defaultPoles ?? 2 })
  }
  const topologyMain = plan?.mainDifferential && rows.find((row) => row.boardId === mainBoardId && row.mainDifferential)
  if (topologyMain) {
    topologyMain.topologyMain = true
    topologyMain.railId ??= plan?.mainDifferential?.railId
  }
  const residualId = `REM:${mainBoardId}:residual-breaker`
  if (plan?.residualBreaker) {
    const poles = plan.residualBreakerPoles ?? project.electricalProfile?.defaultPoles ?? 2
    rows.push({ id: residualId, boardId: mainBoardId, protection: `C${plan.residualBreakerRatedCurrentA ?? 40}A`,
      poles: `${poles}P`, cable: '', consumers: [], rooms: [], category: 'Remautomaat',
      note: 'Voedingsbeveiliging', modules: poles })
  }
  if (plan?.solar && plan.solarBreakerRatedCurrentA) {
    const poles = plan.solarBreakerPoles ?? project.electricalProfile?.defaultPoles ?? 2
    rows.push({ id: `PV:${mainBoardId}:solar-breaker`, boardId: mainBoardId, railId: plan.solarBreakerRailId,
      protection: `C${plan.solarBreakerRatedCurrentA}A`, poles: `${poles}P`, cable: '', consumers: [], rooms: [],
      category: 'PV-automaat', modules: Math.max(1, poles) })
  }
  const ordered = plan ? orderedOneWireDifferentials(plan) : []
  const roles = new Map<string, ScheduleCircuit>()
  const matched = new Set<string>()
  for (const [index, item] of ordered.entries()) {
    const boardId = boardFor(item.boardId) ?? mainBoardId
    const role = `additional-differential-${item.purpose}-${index + 1}`
    const current = item.ratedCurrentA ?? plan?.mainDifferential?.ratedCurrentA
    const protection = `${current ? `${current}A` : '? A'} / ${item.sensitivityMa}mA`
    let row = rows.find((row) => !row.mainDifferential && !matched.has(row.id) && !separateIds.has(row.id) &&
      row.boardId === boardId && row.railId === item.railId &&
      row.protection === protection)
    if (!row) {
      row = { id: `DIFF:${boardId}:${role}`, boardId, railId: item.railId,
        protection,
        poles: `${item.poles ?? project.electricalProfile?.defaultPoles ?? 2}P`, cable: `TYPE ${item.rcdType ?? 'A'}`,
        consumers: [], rooms: [], category: item.purpose === 'ev' ? 'Differentieel EV' : 'Differentieel',
        modules: item.poles ?? project.electricalProfile?.defaultPoles ?? 2 }
      rows.push(row)
    }
    matched.add(row.id)
    row.topologyIndex = index
    roles.set(role, row)
  }
  const rowsByIdentity = new Map<string, ScheduleCircuit>()
  const configuredIds = new Set(rows.filter((row) => !separateIds.has(row.id)).map((row) => row.id))
  const represented = new Set<string>()
  const sources = Object.entries(project.pages ?? {}).flatMap(([pageKey, page]) => {
    if (page.pageType !== 'onewire') return []
    const shapes = nativeStateForProjectPage(project, pageKey)?.shapes ?? []
    return shapes.flatMap((shape) => {
      if (shape.kind !== 'symbol' || shape.hidden) return []
      const identity = shape.generationKey ?? `${pageKey}:${shape.id}`
      const topology = /^board:(.+):topology:(?:v\d+:)?(main-switch|main-differential|additional-differential-[a-z]+-\d+|residual-breaker|solar-breaker)$/.exec(shape.generationKey ?? '')
      const installedPv = shape.groupId?.startsWith('solar-installation-') && shape.electrical?.solar && inferCircuitRole(shape) === 'protection'
      const role = installedPv ? 'solar-breaker' : shape.sourceLink?.role ?? topology?.[2]
      if (!['main-switch', 'solar-breaker', 'residual-breaker'].includes(role ?? '') &&
        role !== 'main-differential' && !role?.startsWith('additional-differential-') &&
        !isOneWireDistributionProtection(shape)) return []
      const buildingScope = explicitLinkedPageKey(project, pageKey) ?? 'legacy'
      const sourceIdentity = topology ? `${buildingScope}:board:${topology[1]}:topology:${topology[2]}`
        : `${buildingScope}:${shape.generationKey ?? (shape.sourceLink?.kind === 'board' &&
          /^(main-differential|additional-differential-[a-z]+-\d+|residual-breaker)$/.test(role ?? '')
          ? `board:${shape.sourceLink.id}:topology:${role}` : identity)}`
      const top = oneWireSymbolConnectionAnchors(shape).find((anchor) => anchor.side === 'top')
      const attachedRail = shape.oneWireRailId && shapes.find((rail) => rail.kind === 'line' && rail.id === shape.oneWireRailId)
      const rails = attachedRail ? [attachedRail] : top ? connectedOneWireRails(shapes, top.point) : []
      const supplied = rails.flatMap((rail) => shapes.filter((item) => item.kind === 'symbol' && item.oneWireRailId === rail.id &&
        inferCircuitRole(item) === 'protection' && !isOneWireDistributionProtection(item))
        .flatMap((item) => {
          const family = bindingParts(item.bindingId ?? item.sourceLink?.id ?? '')?.family
          const boardId = boardFor((item.kind === 'symbol' ? item.electrical?.boardId : undefined) ?? railDestination(rail)?.boardId)
          const matches = family ? circuits.filter((circuit) => circuitFamilyFromKey(circuit.id) === family) : []
          return boardId ? matches.filter((circuit) => circuit.boardId === boardId) : matches.length === 1 ? matches : []
        }))
      const destinations = rails.flatMap<Pick<ScheduleCircuit, 'boardId' | 'railId'>>((rail) => {
        const destination = railDestination(rail)
        return destination ? [{ ...destination, boardId: boardFor(destination.boardId) ?? destination.boardId }] : supplied
      })
      const boardIds = new Set(destinations.map((item) => item.boardId))
      const railIds = new Set(destinations.map((item) => item.railId))
      const sourceBoardId = shape.sourceLink?.kind === 'board' ? shape.sourceLink.id : topology?.[1]
      const boardId = role === 'main-switch' ? mainBoardId : boardFor(shape.electrical?.boardId) ?? (boardIds.size === 1 ? [...boardIds][0] : undefined) ??
        (role === 'main-differential' || role === 'main-switch' || role === 'solar-breaker' || role === 'residual-breaker'
          ? sourceBoardId === 'main' ? mainBoardId : boardFor(sourceBoardId) : undefined)
      const railId = shape.electrical?.railId ?? (railIds.size === 1 ? [...railIds][0] : undefined)
      return [{ pageKey, shape, identity, sourceIdentity, role, boardId, railId, supplied: shape.electrical?.railId ? [] : supplied, installedPv }]
    })
  })
  const destinations = new Map<string, { boards: Set<string>; rails: Set<string>; order: number }>()
  for (const source of sources) {
    const destination = destinations.get(source.sourceIdentity) ?? { boards: new Set<string>(), rails: new Set<string>(), order: destinations.size }
    if (source.boardId && source.boardId !== 'unassigned') destination.boards.add(source.boardId)
    if (source.railId) destination.rails.add(source.railId)
    destinations.set(source.sourceIdentity, destination)
  }
  // Resolve a known destination before its unassigned continuation copies.
  const priority = (source: typeof sources[number]) =>
    (source.boardId && source.boardId !== 'unassigned' ? 2 : 0) + (source.railId ? 1 : 0)
  sources.sort((a, b) => destinations.get(a.sourceIdentity)!.order - destinations.get(b.sourceIdentity)!.order ||
    priority(b) - priority(a))
  for (const { pageKey, shape, identity, sourceIdentity, role, boardId, railId, supplied, installedPv } of sources) {
    const destination = destinations.get(sourceIdentity)!
    const conflicting = destination.boards.size > 1 || destination.rails.size > 1
    const key = JSON.stringify([sourceIdentity, ...(conflicting ? [boardId, railId] : [])])
    const previous = rowsByIdentity.get(key)
    if (previous) {
      previous.sourceShapes!.push({ pageKey, shapeId: shape.id })
      previous.railId ??= shape.electrical?.railId
      if (!previous.mainDifferential) {
        previous.railId ??= railId
        if (supplied.length) previous.suppliedCircuitIds = [...new Set([...(previous.suppliedCircuitIds ?? []), ...supplied.map((circuit) => circuit.id)])]
      }
      continue
    }
    const residual = role === 'residual-breaker'
    const mainSwitch = role === 'main-switch'
    const solarBreaker = role === 'solar-breaker'
    let row = residual ? rows.find((item) => item.id === residualId)
      : mainSwitch ? rows.find((item) => item.id === `SW:${boardId ?? mainBoardId}:main-switch`)
        : solarBreaker && !installedPv ? rows.find((item) => item.id === `PV:${boardId ?? mainBoardId}:solar-breaker`)
      : role === 'main-differential' ? rows.find((item) => item.mainDifferential && item.boardId === (boardId ?? mainBoardId))
        : role ? roles.get(role) : undefined
    const values = shape.symbolTextOverrides ?? {}
    const rating = values['rated-current'] || values['desc:40A'] || ''
    const current = shape.electrical?.breakerCurrentA ?? shape.electrical?.ratedCurrentA ?? amperageFromRating(rating)
    const sensitivity = shape.electrical?.rcdSensitivityMa ?? Number.parseFloat(values['residual-current'] ?? values['desc:300mA'] ?? '')
    const poles = shape.electrical?.poles ?? Number.parseInt(values.poles ?? values['desc:nP'] ?? '', 10)
    if (!row && boardId && !residual && !solarBreaker) {
      const matches = rows.filter((item) => configuredIds.has(item.id) && !represented.has(item.id) &&
        item.boardId === boardId && (item.mainDifferential || !item.railId || item.railId === railId) &&
        item.protection === `${current}A / ${sensitivity}mA`)
      const exact = matches.filter((item) => item.mainDifferential || (railId && item.railId === railId))
      if (exact.length === 1) row = exact[0]
      else if (!exact.length && matches.length === 1) row = matches[0]
    }
    if (!row) {
      const prefix = residual ? 'REM' : mainSwitch ? 'SW' : solarBreaker ? 'PV' : 'DIFF'
      const id = installedPv ? `PV:installation:${pageKey}:${shape.id}` : `${prefix}:${boardId ?? 'unassigned'}:${identity}`
      row = { id: rows.some((item) => item.id === id) ? `${id}:${pageKey}:${shape.id}` : id, boardId: boardId ?? 'unassigned', railId,
        mainDifferential: role === 'main-differential',
        protection: residual || mainSwitch || solarBreaker ? `${Number.isFinite(current) ? `${current}A` : '? A'}`
          : `${Number.isFinite(current) ? `${current}A` : '? A'} / ${Number.isFinite(sensitivity) ? `${sensitivity}mA` : '? mA'}`,
        poles: Number.isFinite(poles) ? `${poles}P` : '? P',
        cable: residual || mainSwitch || solarBreaker ? '' : shape.electrical?.rcdType ?? values['rcd-type'] ?? '',
        consumers: [], rooms: [], category: residual ? 'Remautomaat'
          : mainSwitch ? 'Hoofdautomaat' : solarBreaker ? 'PV-automaat' : 'Differentieel (eendraads)',
        ...(residual ? { note: 'Voedingsbeveiliging' } : mainSwitch ? { note: 'kWh-kast' } : {}),
        modules: Number.isFinite(poles) ? poles : 2 }
      rows.push(row)
    }
    represented.add(row.id)
    if (shape.electrical?.railId || (!row.mainDifferential && !row.railId)) row.railId = railId
    row.sourceShapes ??= []
    row.sourceShapes.push({ pageKey, shapeId: shape.id })
    rowsByIdentity.set(key, row)
    if (!row.mainDifferential && supplied.length) row.suppliedCircuitIds = [...new Set([...(row.suppliedCircuitIds ?? []), ...supplied.map((circuit) => circuit.id)])]
    if ((residual || solarBreaker || mainSwitch) && Number.isFinite(current)) {
      const curve = breakerCurveLabel(shape.electrical?.breakerCurve, rating, curveFromRating(row.protection))
      row.protection = `${curve}${current}A`
    } else if (!residual && !solarBreaker && Number.isFinite(current) && Number.isFinite(sensitivity)) {
      row.protection = `${current}A / ${sensitivity}mA`
    }
    if (Number.isFinite(poles) && poles > 0) { row.poles = `${poles}P`; row.modules = poles }
    if (!residual && (shape.electrical?.rcdType || values['rcd-type'])) row.cable = shape.electrical?.rcdType ?? values['rcd-type']
    if (values.description?.trim()) row.category = values.description.trim()
  }
  return rows
}

const configuredRows = (
  rows: readonly ScheduleCircuit[],
  layout: CircuitScheduleLayout | undefined
): Array<{ circuit: ScheduleCircuit; gapBefore: number }> => {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const ordered: ScheduleCircuit[] = []
  for (const item of layout?.items ?? []) {
    const row = byId.get(item.id)
    if (!row) continue
    ordered.push(row)
    byId.delete(item.id)
  }
  ordered.push(...byId.values())
  const gapById = new Map(
    (layout?.items ?? []).map((item) => [item.id, Math.max(0, Math.min(24, item.gapBefore ?? 0))])
  )
  return ordered.map((circuit) => ({ circuit, gapBefore: gapById.get(circuit.id) ?? 0 }))
}

export const circuitScheduleEditorItems = (
  project: Project | null,
  analysis: CircuitAnalysis
): CircuitScheduleEditorItem[] => {
  const circuits = circuitScheduleRows(analysis)
  const protections = scheduleProtections(project, circuits)
  return scheduleEditorItemsForRows([...protections, ...unlabelledBreakerRows(project), ...circuits], project?.circuitScheduleLayout)
}

const scheduleEditorItemsForRows = (rows: readonly ScheduleCircuit[], layout?: CircuitScheduleLayout): CircuitScheduleEditorItem[] => {
  const items: CircuitScheduleEditorItem[] = rows.map((row) => {
    const kind = row.id.startsWith('REM:') ? 'residual-breaker'
      : row.id.startsWith('DIFF:') ? 'differential'
        : row.id.startsWith('AUT:') || row.id.startsWith('PV:') ? 'breaker'
          : row.id.startsWith('SW:') ? 'meter-breaker' : 'circuit'
    const note = kind === 'circuit' ? row.note : protectionDescriptionLabel(row.id) ? layout?.protectionDescriptions?.[row.id] : undefined
    const symbolChoice = kind === 'circuit' ? layout?.circuitSymbols?.[row.id] : undefined
    const [ratedCurrent, sensitivity] = row.protection.split(' / ')
    return {
      id: row.id,
      boardId: row.boardId,
      railId: row.railId,
      ...(row.implicitRail ? { implicitRail: true } : {}),
      mainDifferential: row.mainDifferential,
      suppliedCircuitIds: row.suppliedCircuitIds,
      protectionId: row.protectionId,
      topologyIndex: row.topologyIndex,
      topologyMain: row.topologyMain,
      sourceShapes: row.sourceShapes,
      title: row.category || row.id,
      subtitle: `${kind === 'circuit' ? `${circuitFamilyFromKey(row.id)} · ` : row.id.startsWith('AUT:') ? 'Geen kring · ' : ''}${row.poles} · ${row.protection}${kind === 'differential' && row.cable ? ` · ${row.cable}` : ''}`,
      poles: row.poles,
      ratedCurrent,
      ...(kind === 'differential' && sensitivity ? { sensitivity } : {}),
      ...(row.symbols ? { symbols: row.symbols } : {}),
      ...(symbolChoice && isCabinetSymbolChoice(symbolChoice) ? { symbolChoice } : {}),
      ...(note?.trim() ? { note: note.trim() } : {}),
      ...(kind === 'circuit' && (row.rooms.length || (!row.category && row.consumers.length))
        ? { defaultDescription: (row.rooms.length ? row.rooms : row.consumers).join(', ') } : {}),
      kind,
      modules: row.modules,
      ...(kind === 'circuit' || kind === 'breaker' ? { cable: row.cable } : {})
    }
  })
  return linkCircuitScheduleProtections(items)
}

export const refreshCircuitScheduleItems = (
  project: Project, items: readonly CircuitScheduleEditorItem[]
): CircuitScheduleEditorItem[] => {
  const circuits = items.filter((item) => item.kind === 'circuit')
  return linkCircuitScheduleProtections([
    ...scheduleEditorItemsForRows([...scheduleProtections(project, circuits), ...unlabelledBreakerRows(project)], project.circuitScheduleLayout),
    ...circuits
  ])
}

export const cabinetModulesPerRow = (layout: CircuitScheduleLayout, boardId: string): 18 | 24 =>
  layout.boardModulesPerRow?.[boardId] === 18 ? 18 : layout.boardModulesPerRow?.[boardId] === 24 ? 24
    : layout.modulesPerRow === 18 ? 18 : 24

export const cabinetBoardName = (boards: readonly Pick<ElectricalBoard, 'id' | 'name'>[], boardId: string): string =>
  boards.find((board) => board.id === boardId)?.name ??
  (boardId === 'unassigned' ? 'Niet gekoppeld aan een kast' : boardId === 'main' ? 'Hoofdverdeelbord' : boardId)

export const linkCircuitScheduleProtections = <T extends CircuitScheduleEditorItem>(items: readonly T[]): T[] => {
  const linked: T[] = items.map((item) => ({ ...item, differentialIds: [], circuits: [], assignmentWarning: undefined }))
  const protections = linked.filter((item) => item.kind === 'differential')
  for (const circuit of linked.filter((item) => item.kind === 'circuit')) {
    const main = protections.filter((row) => row.boardId === circuit.boardId && row.mainDifferential)
    const additional = protections.filter((row) => row.boardId === circuit.boardId && !row.mainDifferential &&
      (row.suppliedCircuitIds ? row.suppliedCircuitIds.includes(circuit.id) : row.railId === circuit.railId && Boolean(row.railId)))
    circuit.differentialIds = [...main, ...(additional.length === 1 ? additional : [])].map((row) => row.id)
    if (additional.length > 1) circuit.assignmentWarning = 'Meerdere differentiëlen voor deze rij; controleer de koppeling.'
    else if (!circuit.differentialIds.length) circuit.assignmentWarning = 'Differentieel niet gekoppeld.'
  }
  for (const item of protections) {
    item.circuits = linked.filter((circuit) => circuit.differentialIds?.includes(item.id)).map((circuit) => circuitScheduleItemLabel(circuit.id))
    if (!item.circuits.length) item.assignmentWarning = 'Geen eenduidig gekoppelde kringen.'
  }
  return linked
}

export type CabinetItem = CircuitScheduleEditorItem & { gapBefore: number; cabinetRow?: number }
export type CabinetRow = {
  boardId: string
  cells: Array<{ item: CabinetItem; start: number; span: number }>
  used: number
  number?: number
  railId?: string
  railName?: string
  overflow?: boolean
}

export const cabinetRowTitle = (row: CabinetRow, index: number, locale: 'nl' | 'en' = 'nl'): string => {
  const number = row.number ?? index + 1
  const name = row.railName === `Rail ${number}` ? row.railName
    : `${locale === 'en' ? 'Row' : 'Rij'} ${number}${row.railName && row.railName !== `Rij ${number}` ? ` · ${row.railName}` : ''}`
  return `${name}${row.overflow ? (locale === 'en' ? ' · does not fit on this rail' : ' · past niet op deze rail') : ''}`
}

const assignedCabinetRail = (item: CabinetItem): string | undefined => item.implicitRail ? undefined : item.railId

export const cabinetRowLabels = ({ cells }: CabinetRow): string[] => {
  const numberDifferentials = cells.filter(({ item }) => item.kind === 'differential').length > 1
  let differentialIndex = 0
  return cells.map(({ item }) => numberDifferentials && item.kind === 'differential'
    ? `DIFF ${++differentialIndex}` : circuitScheduleItemLabel(item.id))
}

export const isCabinetDevice = ({ kind }: CircuitScheduleEditorItem): boolean => kind !== 'meter-breaker'

export const configuredScheduleItems = (items: readonly CircuitScheduleEditorItem[], layout: CircuitScheduleLayout): CabinetItem[] => {
  const config = new Map((layout.items ?? []).map((item, index) => [item.id, { ...item, index }]))
  return items.map((item, index) => ({
    ...item,
    gapBefore: config.get(item.id)?.gapBefore ?? 0,
    cabinetRow: config.get(item.id)?.cabinetRow,
    order: config.get(item.id)?.index ?? (layout.items?.length ?? 0) + index
  })).sort((a, b) => a.order - b.order).map(({ order: _order, ...item }) => item)
}

export const configuredCabinetItems = (items: readonly CircuitScheduleEditorItem[], layout: CircuitScheduleLayout): CabinetItem[] =>
  configuredScheduleItems(items.filter(isCabinetDevice), layout)

export const cabinetLayoutItems = (items: readonly CabinetItem[]): NonNullable<CircuitScheduleLayout['items']> =>
  items.filter(isCabinetDevice).map(({ id, gapBefore, cabinetRow }) => ({ id, ...(gapBefore ? { gapBefore } : {}), ...(cabinetRow ? { cabinetRow } : {}) }))

const packUnassignedCabinetRows = (
  items: readonly CabinetItem[], modulesPerRow: 18 | 24
): CabinetRow[] => {
  const devices = items.filter(isCabinetDevice)
  const result: CabinetRow[] = []
  for (const boardId of new Set(devices.map((item) => item.boardId))) {
    let row: CabinetRow = { boardId, cells: [], used: 0 }
    const firstRow = result.length
    const nextRow = () => {
      result.push(row)
      row = { boardId, cells: [], used: 0 }
    }
    for (const item of devices.filter((item) => item.boardId === boardId)) {
      const span = Math.max(1, Math.ceil(item.modules))
      const gap = Math.max(0, Math.min(modulesPerRow, Math.floor(item.gapBefore) || 0))
      while (Number.isSafeInteger(item.cabinetRow) && item.cabinetRow! > result.length - firstRow + 1) nextRow()
      if (row.used + gap + span > modulesPerRow && row.used) nextRow()
      if (gap + span > modulesPerRow && gap) {
        row.used = gap
        nextRow()
      } else row.used += gap
      row.cells.push({ item, start: row.used + 1, span })
      row.used += span
    }
    if (row.used) result.push(row)
  }
  return result
}

export const packCircuitCabinetRows = (
  items: readonly CabinetItem[], width: 18 | 24, boards: readonly ElectricalBoard[] = [], includeEmptyBoards = false
): CabinetRow[] => {
  const devices = items.filter(isCabinetDevice)
  const boardIds = [...devices.map(({ boardId }) => boardId), ...(includeEmptyBoards ? boards.map(({ id }) => id) : [])]
  return [...new Set(boardIds)].flatMap((boardId) => {
    const boardItems = devices.filter((item) => item.boardId === boardId)
    const rails = electricalRailOptions(boards.find((board) => board.id === boardId), boardItems.map(assignedCabinetRail))
    const railNumbers = new Map<string, number>()
    const occupied = new Set<number>()
    for (const { id } of rails) {
      const number = Number(/^rail-([1-9]\d{0,2})$/.exec(id)?.[1])
      if (number) {
        railNumbers.set(id, number)
        occupied.add(number)
      }
    }
    let nextNumber = 1
    for (const { id } of rails) {
      if (railNumbers.has(id)) continue
      while (occupied.has(nextNumber)) nextNumber++
      railNumbers.set(id, nextNumber++)
    }
    const railByNumber = new Map(rails.map((rail) => [railNumbers.get(rail.id)!, rail]))
    const emptyRow = (number: number): CabinetRow => ({ boardId, cells: [], used: 0, railId: railByNumber.get(number)?.id })
    const highestRail = Math.max(0, ...railByNumber.keys())
    if (!boardItems.some(assignedCabinetRail)) {
      const packed = packUnassignedCabinetRows(boardItems, width)
      return Array.from({ length: Math.max(highestRail, packed.length) }, (_, index) => ({
        ...(packed[index] ?? emptyRow(index + 1)), railId: railByNumber.get(index + 1)?.id
      }))
    }
    const placements = new Map<number, CabinetRow[]>()
    for (const { id, name } of rails) {
      const number = railNumbers.get(id)!
      const assigned = boardItems.filter((item) => assignedCabinetRail(item) === id)
      if (!assigned.length) continue
      const spanTotal = assigned.reduce((sum, item) => sum + Math.max(1, Math.ceil(item.modules)), 0)
      let spare = Math.max(0, width - spanTotal)
      const packed = packUnassignedCabinetRows(assigned.map((item) => {
        const gapBefore = Math.max(0, Math.min(spare, Math.floor(item.gapBefore) || 0))
        spare -= gapBefore
        return { ...item, gapBefore, cabinetRow: undefined }
      }), width)
      placements.set(number, packed.map((row, index) => ({ ...row, number, railId: id, railName: name, overflow: index > 0 })))
    }

    let number = 1
    for (const item of boardItems.filter((item) => !assignedCabinetRail(item))) {
      const span = Math.max(1, Math.ceil(item.modules))
      const gap = Math.max(0, Math.min(width, Math.floor(item.gapBefore) || 0))
      if (Number.isSafeInteger(item.cabinetRow)) number = Math.max(number, item.cabinetRow!)
      while (true) {
        const row = placements.get(number)?.[0]
        if (!row) {
          const first = packUnassignedCabinetRows([{ ...item, cabinetRow: undefined }], width)
          for (const part of first) {
            while (placements.has(number)) number++
            placements.set(number, [{ ...part, number, railId: railByNumber.get(number)?.id, railName: railByNumber.get(number)?.name }])
            if (!part.cells.length) number++
          }
          break
        }
        if (row.used + gap + span <= width) {
          row.cells.push({ item, start: row.used + gap + 1, span })
          row.used += gap + span
          break
        }
        number++
      }
    }

    const count = Math.max(highestRail, ...placements.keys())
    return Array.from({ length: count }, (_, index) => placements.get(index + 1) ?? [{
      ...emptyRow(index + 1), number: index + 1, railName: railByNumber.get(index + 1)?.name
    }]).flat()
  })
}

export const moveCabinetItem = (
  rows: readonly CabinetRow[], width: 18 | 24, id: string, rowIndex: number, column: number
): CabinetItem[] | undefined => {
  const origin = rows.find((row) => row.cells.some(({ item }) => item.id === id))
  const source = origin?.cells.find(({ item }) => item.id === id)
  const target = rows[rowIndex]
  if (!source || !origin || target?.overflow) return
  const number = target?.number ?? (target ? rowIndex + 1 : (rows.at(-1)?.number ?? rows.length) + 1)
  const railId = target?.railId ?? `rail-${number}`
  if (origin !== target && source.item.boardId !== 'unassigned' && canAssignCabinetRail(source.item)) {
    if (rows.some((row) => row.railId === railId && row.overflow)) return
    const destinationCells = (target?.cells ?? []).filter(({ item }) => assignedCabinetRail(item) === railId)
    const destination = { boardId: origin.boardId, cells: destinationCells, used: 0 }
    const moved = moveCabinetSlots([
      destination,
      { boardId: origin.boardId, used: source.span, cells: [{ ...source, start: 1 }] }
    ], width, id, 0, column)
    if (!moved || moved.some((item) => item.cabinetRow)) return
    const movedIds = new Set(moved.map((item) => item.id))
    let index = 0
    return rows.flatMap(({ cells }) => cells.map(({ item }) => movedIds.has(item.id)
      ? { ...moved[index++], railId, implicitRail: false } : item))
  }
  if (rows.some((row) => row.number !== undefined)) {
    if (origin.overflow) return
    const assigned = Boolean(assignedCabinetRail(source.item))
    if (assigned && target !== origin) return
    const keep = (cell: CabinetRow['cells'][number]) => Boolean(assignedCabinetRail(cell.item)) === assigned
    const groups = assigned ? [origin] : rows.filter((row) => !row.overflow)
    const freeStart = (row: CabinetRow | undefined) => assigned ? 0
      : (row?.cells.filter((cell) => !keep(cell)).reduce((end, { start, span }) => Math.max(end, start + span - 1), 0) ?? 0)
    const targetStart = freeStart(target)
    if (column < targetStart || column + source.span > width) return
    const movingRows = groups.map((row) => ({
      boardId: row.boardId, used: row.used - freeStart(row),
      cells: row.cells.filter(keep).map((cell) => ({ ...cell, start: cell.start - freeStart(row) }))
    }))
    const moved = moveCabinetSlots(movingRows, width, id, assigned ? 0 : target ? groups.indexOf(target) : groups.length, column - targetStart)
    if (!moved || (assigned && moved.some((item) => item.cabinetRow))) return

    if (!assigned) {
      const byNumber = [...groups.map((row) => row.number!), (groups.at(-1)?.number ?? 0) + 1]
      // Free devices use ordinary cabinet row positions. The packing step
      // leaves assigned modules at the beginning of each numbered rail.
      let position = 0
      for (const item of moved) {
        const span = Math.max(1, Math.ceil(item.modules))
        if (item.cabinetRow) position = Math.max(position, (item.cabinetRow - 1) * width)
        if (position % width + item.gapBefore + span > width) position += width - position % width
        const index = Math.floor(position / width)
        const number = byNumber[index] ?? byNumber.at(-1)! + index - byNumber.length + 1
        const start = position % width + item.gapBefore
        if (freeStart(groups[index]) + start + span > width) return
        item.cabinetRow = number
        position += item.gapBefore + span
      }
    }
    const pending = new Set(moved.map((item) => item.id))
    let index = 0
    return rows.flatMap(({ cells }) => cells.map(({ item }) => pending.has(item.id) ? moved[index++] : item))
  }
  return moveCabinetSlots(rows, width, id, rowIndex, column)
}

export const moveCabinetGroup = (
  rows: readonly CabinetRow[], width: 18 | 24, ids: readonly string[], rowIndex: number, column: number
): CabinetItem[] | undefined => {
  const selectedIds = new Set(ids)
  const cells = rows.flatMap((row) => row.cells)
  const group = cells.filter(({ item }) => selectedIds.has(item.id))
  const first = group[0]
  if (!first || group.length !== selectedIds.size || rowIndex < 0 || rowIndex > rows.length ||
      first.item.boardId === 'unassigned' || group.some(({ item }) => item.boardId !== first.item.boardId || !canAssignCabinetRail(item))) return

  const target = rows[rowIndex]
  const number = target?.number ?? (target ? rowIndex + 1 : (rows.at(-1)?.number ?? rows.length) + 1)
  const railId = target?.railId ?? `rail-${number}`
  if (target?.overflow || rows.some((row) => row.railId === railId && row.overflow)) return

  const destination = (target?.cells ?? []).filter(({ item }) => !selectedIds.has(item.id))
  const linked = destination.filter(({ item }) => assignedCabinetRail(item) === railId)
  const free = destination.filter(({ item }) => assignedCabinetRail(item) !== railId)
  const freeSpan = free.reduce((total, { item, span }) => total + Math.max(0, Math.floor(item.gapBefore) || 0) + span, 0)
  const groupSpan = group.reduce((total, { span }) => total + span, 0)
  if (linked.reduce((total, { span }) => total + span, 0) + groupSpan + freeSpan > width) return

  const used = linked.at(-1) ? linked.at(-1)!.start + linked.at(-1)!.span - 1 : 0
  const placement = moveCabinetSlots([
    { boardId: first.item.boardId, cells: linked, used },
    { boardId: first.item.boardId, cells: [{ item: first.item, start: 1, span: groupSpan }], used: groupSpan }
  ], width, first.item.id, 0, Math.min(column, width - freeSpan - groupSpan))
  if (!placement || placement.some(({ cabinetRow }) => cabinetRow)) return
  const spans = new Map(linked.map(({ item, span }) => [item.id, span]))
  const end = placement.reduce((total, { id, gapBefore }) => total + gapBefore + (spans.get(id) ?? groupSpan), 0)
  if (end + freeSpan > width) return

  const moved = placement.flatMap((item) => item.id === first.item.id
    ? group.map(({ item: device }, index) => ({ ...device, gapBefore: index ? 0 : item.gapBefore })) : [item])
  const movedIds = new Set(moved.map(({ id }) => id))
  let index = 0
  return cells.map(({ item }) => movedIds.has(item.id)
    ? { ...moved[index++], railId, implicitRail: false, cabinetRow: undefined } : item)
}

const moveCabinetSlots = (
  rows: readonly CabinetRow[], width: 18 | 24, id: string, rowIndex: number, column: number
): CabinetItem[] | undefined => {
  const cells = rows.flatMap(({ cells }, index) => cells.map((cell) => ({ ...cell, offset: index * width + cell.start - 1 })))
  const source = cells.find(({ item }) => item.id === id)
  if (!source || (source.span > width && column !== 0)) return
  const offset = rowIndex * width + Math.max(0, Math.min(column, width - source.span))
  if (offset === source.offset) return

  const otherCells = cells.filter(({ item }) => item.id !== id)
  const overlap = otherCells.findIndex((cell) => cell.offset + cell.span > offset)
  otherCells.splice(overlap < 0 ? otherCells.length : overlap, 0, { ...source, offset })

  let end = 0
  return otherCells.map((cell) => {
    let start = Math.max(cell.offset, end)
    if (start % width && (start % width) + cell.span > width) start += width - (start % width)
    const row = Math.floor(start / width)
    const firstInRow = !end || row !== Math.floor((end - 1) / width)
    const gapBefore = firstInRow ? start % width : start - end
    end = start + cell.span
    return { ...cell.item, gapBefore, cabinetRow: firstInRow && row > 0 ? row + 1 : undefined }
  })
}

const ROWS_PER_PAGE = 30
const TABLE_Y = 34
const TABLE_ROW_H = 8

const scheduleTableHeader = (): string => `<g>
  <rect x="${PAGE_X}" y="${PAGE_Y}" width="${PAGE_W}" height="6" fill="${colors.band}"/>
  ${text(12, 32, 'KRING', { size: 2.4, weight: 700, fill: colors.muted })}
  ${text(30, 32, 'TYPE', { size: 2.4, weight: 700, fill: colors.muted })}
  ${text(72, 32, 'BEVEILIGING', { size: 2.4, weight: 700, fill: colors.muted })}
  ${text(100, 32, 'KABEL / TYPE DIFF.', { size: 2.4, weight: 700, fill: colors.muted })}
  ${text(137, 32, 'VERBRUIKERS / OPMERKING', { size: 2.4, weight: 700, fill: colors.muted })}
  ${text(181, 32, 'RUIMTE', { size: 2.4, weight: 700, fill: colors.muted })}
</g>`

const consumerLabels = new Map(Object.entries({
  'wall outlet with grounding and integrated safety shutter for floorplan': 'Geaard stopcontact',
  'electric stove': 'Elektrisch fornuis', 'washing machine': 'Wasmachine', 'electric oven': 'Elektrische oven',
  'microwave oven': 'Microgolfoven', refrigerator: 'Koelkast', dryer: 'Droogkast', dishwasher: 'Vaatwasser',
  'heat pump': 'Warmtepomp', 'heat pump water water': 'Warmtepomp water-water',
  'heat pump indoor unit air air': 'Binnenunit lucht-lucht', lighting: 'Lichtpunt', 'wall light': 'Wandlamp',
  'fluorescent lamp': 'Fluorescentielamp', 'projector with divergent beam': 'Breedstraler', fan: 'Ventilator'
}))

const scheduleConsumerLabel = (label: string) => {
  const count = label.match(/ ×\d+$/)?.[0] ?? ''
  const name = label.slice(0, label.length - count.length)
  return (consumerLabels.get(name) ?? name) + count
}

const scheduleTableRow = (circuit: ScheduleCircuit, rowIndex: number): string => {
  const y = TABLE_Y + rowIndex * TABLE_ROW_H
  const consumers = circuit.note?.trim() || circuit.consumers.map(scheduleConsumerLabel).join(', ') || '—'
  const differential = circuit.id.startsWith('DIFF:')
  const rail = /^rail-(\d+)$/.exec(circuit.railId ?? '')?.[1]
  const type = differential && !circuit.mainDifferential && rail ? `Differentieel · rij ${rail}` : circuit.category || 'Overig'
  const cable = differential ? '' : circuit.cable
  const protection = `${circuit.poles} · ${circuit.protection}`
  const remarks = wrap(consumers, 27, circuit.description ? 1 : 2)
  const remarkLines = circuit.description ? [wrap(circuit.description, 27, 1)[0], remarks[0]] : remarks
  return `<g>
    <rect x="${PAGE_X}" y="${y}" width="${PAGE_W}" height="${TABLE_ROW_H}" fill="${rowIndex % 2 ? colors.stripe : '#ffffff'}" stroke="${colors.rule}" stroke-width="0.3"/>
    ${text(12, y + 5, circuitScheduleItemLabel(circuit.id), { size: 3, weight: 750, fill: colors.accent })}
    ${text(30, y + 5, type, { size: type.length > 23 ? 2.3 : 2.6, weight: 600 })}
    ${text(72, y + 5, protection, { size: differential ? 2.25 : 2.6, weight: 650 })}
    ${differential && circuit.cable ? text(100, y + 5, 'Type ' + circuit.cable.replace(/^type\s+/i, ''), { size: 2.35 }) : ''}
    ${text(100, y + 5, cable, { size: 2.45, fill: colors.ink })}
    ${remarkLines.map((line, index) => text(137, y + (remarkLines.length === 1 ? 5 : 3.2 + index * 3.1), line, { size: 2.45 })).join('')}
    ${text(181, y + 5, wrap(circuit.rooms.join(', '), 16, 1)[0] ?? '', { size: 2.35, fill: colors.muted })}
  </g>`
}

const scheduleBoards = (project: Project | null, rows: readonly ScheduleCircuit[]) => {
  const boards = (project?.electricalProfile?.boards ?? []).map(({ id, name }) => ({ id, name }))
  const known = new Set(boards.map((board) => board.id))
  for (const row of rows) {
    if (known.has(row.boardId)) continue
    boards.push({ id: row.boardId, name: row.boardId === 'main' ? 'Hoofdverdeelbord' : row.boardId })
    known.add(row.boardId)
  }
  return boards.length ? boards : [{ id: 'main', name: 'Hoofdverdeelbord' }]
}

export const buildCircuitSchedulePages = (project: Project | null, analysis: CircuitAnalysis): {
  pages: DossierCircuitPage[]; items: CircuitScheduleEditorItem[]
} => {
  const circuits = circuitScheduleRows(analysis)
  const rows = [...scheduleProtections(project, circuits), ...unlabelledBreakerRows(project), ...circuits]
  const items = scheduleEditorItemsForRows(rows, project?.circuitScheduleLayout)
  const boards = project?.electricalProfile?.boards ?? []
  for (const [index, item] of items.entries()) {
    if (item.kind === 'differential') {
      rows[index].description = item.note
      const coverage = item.mainDifferential && (item.circuits?.length ?? 0) > 8
        ? 'Alle kringen van dit bord' : item.circuits?.join(', ')
      rows[index].note = coverage ? `Voedt: ${coverage}` : item.assignmentWarning
    } else if (item.kind === 'meter-breaker') {
      rows[index].note = `kWh-kast · voedt ${cabinetBoardName(boards, item.boardId)}`
    } else if (protectionDescriptionLabel(item.id) && item.note) rows[index].note = item.note
  }
  const pages = scheduleBoards(project, rows).flatMap((board) => {
    const entries = configuredRows(
      rows.filter((row) => row.boardId === board.id),
      project?.circuitScheduleLayout
    )
    const pageCount = Math.max(1, Math.ceil(entries.length / ROWS_PER_PAGE))
    return Array.from({ length: pageCount }, (_, boardPageIndex) => ({
      board,
      boardPageIndex,
      boardPageCount: pageCount,
      circuits: entries.slice(boardPageIndex * ROWS_PER_PAGE, (boardPageIndex + 1) * ROWS_PER_PAGE)
    }))
  })
  const projectName = project?.name?.trim() || 'Cadle project'
  const dossierPages: DossierCircuitPage[] = pages.map(({ board, boardPageIndex, boardPageCount, circuits }, pageIndex) => ({
    name: `Kringenoverzicht · ${board.name}${boardPageCount > 1 ? ` (${boardPageIndex + 1}/${boardPageCount})` : ''}`,
    type: 'schedule',
    render: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="2480" height="3508">
      <rect width="210" height="297" fill="#ffffff"/>
      <rect x="8" y="7" width="194" height="15" rx="1.5" fill="${colors.navy}"/>
      ${text(13, 13.5, 'VERDEELBORD', { size: 2.4, weight: 650, fill: colors.light })}
      ${text(13, 18, board.name.toUpperCase(), { size: 4, weight: 750, fill: '#ffffff' })}
      ${text(197, 13.5, projectName.toUpperCase(), { size: 2.5, weight: 600, anchor: 'end', fill: colors.light })}
      ${text(197, 18, `${boardPageIndex + 1}/${boardPageCount} · ${pageIndex + 1}/${pages.length}`, { size: 2.4, weight: 600, anchor: 'end', fill: '#ffffff' })}
      ${scheduleTableHeader()}
      ${circuits.map((entry, rowIndex) => scheduleTableRow(entry.circuit, rowIndex)).join('')}
      ${text(8, 291, 'Automatisch gegenereerd uit de kringgegevens van het project', { size: 2.2, fill: colors.muted })}
      ${text(202, 291, `${circuits.filter((entry) => !/^(?:DIFF|REM|AUT|SW|PV):/.test(entry.circuit.id)).length} kringen`, { size: 2.2, weight: 600, anchor: 'end', fill: colors.muted })}
    </svg>`
  }))
  return { pages: dossierPages, items }
}

export const buildCircuitScheduleSvgs = (project: Project | null, analysis: CircuitAnalysis): string[] =>
  buildCircuitSchedulePages(project, analysis).pages.map((page) => page.render())
