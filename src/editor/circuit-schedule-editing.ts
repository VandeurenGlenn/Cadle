import type { CircuitScheduleLayout, DifferentialProtection, ElectricalBoard, Project } from '../types.js'
import { electricalRailOptions, normalizeElectricalProfile } from './electrical-profile.js'
import { circuitScheduleDescriptionLabel, refreshCircuitScheduleItems, type CircuitScheduleEditorItem, type CircuitScheduleNoteEdit } from './circuit-schedule-page.js'
import { updateCircuitSpecifications } from './layout/onewire-circuit-presentation.js'
import { orderedOneWireDifferentials } from './layout/onewire-topology.js'
import type { SymbolShape } from './model/types.js'
import { circuitFamilyFromKey } from './circuit-analysis.js'
import { nativeStateForProjectPage } from './model/document-state.js'

export const removeEmptyScheduleRail = (
  project: Project, items: readonly CircuitScheduleEditorItem[], boardId: string, railId: string
): Project => {
  const profile = normalizeElectricalProfile(project.electricalProfile)
  const board = profile.boards?.find((item) => item.id === boardId)
  if (!board || !board.rails.some((rail) => rail.id === railId)) throw new Error('De gekozen rail bestaat niet meer.')
  if (board.rails.length <= 1) throw new Error('Een kast moet minstens één rail behouden.')
  const references = (entries: Project['circuitSpecifications']) => Object.values(entries ?? {})
    .some((entry) => (entry.boardId ?? 'main') === boardId && entry.railId === railId)
  const topologyUses = (topology: Project['oneWireTopology']) => Boolean(topology && (
    (boardId === 'main' && (topology.mainDifferential?.railId === railId || topology.solarBreakerRailId === railId)) ||
    topology.additionalDifferentials?.some((entry) => (entry.boardId ?? 'main') === boardId && entry.railId === railId)
  ))
  const boardUses = (boards: ElectricalBoard[] | undefined) =>
    boards?.some((entry) => entry.id === boardId && (
      entry.mainDifferential?.railId === railId || entry.additionalDifferentials?.some((device) => device.railId === railId)))
  const used = items.some((item) => item.boardId === boardId && item.railId === railId && !item.implicitRail) ||
    references(project.circuitSpecifications) || topologyUses(project.oneWireTopology) || boardUses(profile.boards) ||
    Object.entries(project.pages).some(([key, page]) =>
      references(page.circuitSpecifications) || topologyUses(page.oneWireTopology) || boardUses(page.electricalProfile?.boards) ||
      nativeStateForProjectPage(project, key)?.shapes.some((shape) => shape.kind === 'symbol' &&
        (shape.electrical?.boardId ?? 'main') === boardId && shape.electrical?.railId === railId))
  if (used) throw new Error('Deze rail is gekoppeld aan een toestel of kring. Verplaats of ontkoppel die eerst.')
  board.rails = board.rails.filter((rail) => rail.id !== railId)
  return { ...project, electricalProfile: profile }
}

export const assignCircuitScheduleRail = (
  project: Project, items: CircuitScheduleEditorItem[], id: string, boardId: string, railId?: string, addMissingRail = false
): { project: Project; items: CircuitScheduleEditorItem[] } => {
  const item = items.find((item) => item.id === id)
  if (!item) throw new Error('Het toestel bestaat niet meer.')
  const profile = normalizeElectricalProfile(project.electricalProfile)
  const board = profile.boards?.find((item) => item.id === boardId)
  if (!board) throw new Error('De gekozen kast bestaat niet meer.')
  const selected = railId ?? board.rails[0]?.id
  const references = items.filter((item) => item.boardId === boardId).map((item) => item.railId)
  if (addMissingRail && selected && /^rail-[1-9]\d{0,2}$/.test(selected)) references.push(selected)
  board.rails = electricalRailOptions(board, references)
  if (selected && !board.rails.some(({ id }) => id === selected)) throw new Error('De gekozen rail bestaat niet meer.')

  let next: Project = { ...project, electricalProfile: profile }
  if (item.kind === 'circuit') {
    const family = circuitFamilyFromKey(item.id)
    if (item.boardId !== boardId && items.some((other) =>
      other.kind === 'circuit' && other.boardId === boardId && circuitFamilyFromKey(other.id) === family)) {
      throw new Error(`Kring ${family} bestaat al in ${board.name}. Kies een andere kast of wijzig eerst het kringlabel.`)
    }
    next.circuitSpecifications = { ...next.circuitSpecifications,
      [id]: { ...next.circuitSpecifications?.[id], boardId, railId: selected } }
    if (item.boardId !== boardId && next.circuitScheduleLayout?.items) {
      next.circuitScheduleLayout = { ...next.circuitScheduleLayout, items: next.circuitScheduleLayout.items.map((entry) =>
        entry.id === id ? { ...entry, cabinetRow: undefined } : entry) }
    }
    items = items.map((item) => item.id === id ? { ...item, boardId, railId: selected, implicitRail: false } : item)
  } else if (item.kind === 'differential') {
    next = assignScheduleDifferential(next, items, id, boardId, selected || undefined)
  } else if (item.id.startsWith('PV:')) {
    next = assignSchedulePvRail(next, item, boardId, selected || undefined)
  } else throw new Error(`${item.title} heeft geen bewerkbare railkoppeling.`)
  return { project: next, items: refreshCircuitScheduleItems(next, items) }
}

const updateScheduleProtectionSources = (
  project: Project, item: CircuitScheduleEditorItem, boardId: string, railId?: string
): Project => {
  const pages = { ...project.pages }
  for (const pageKey of new Set(item.sourceShapes?.map((reference) => reference.pageKey))) {
    const shapeIds = new Set(item.sourceShapes?.filter((reference) => reference.pageKey === pageKey).map((reference) => reference.shapeId))
    const page = pages[pageKey]
    if (!page) throw new Error('Het schemablad bestaat niet meer.')
    let updated = 0
    const objects = page.schema.objects.map((object) => {
      const wrapper = object as { kind?: string; payload?: { shapes?: unknown[] } }
      if (wrapper.kind !== 'cadle-native-svg-document' || !Array.isArray(wrapper.payload?.shapes)) return object
      return { ...wrapper, payload: { ...wrapper.payload, shapes: wrapper.payload.shapes.map((value) => {
        const shape = value as SymbolShape | undefined
        if (shape?.kind !== 'symbol' || !shapeIds.has(shape.id)) return value
        if (shape.locked) throw new Error(`Ontgrendel ${item.kind === 'differential' ? 'het differentieel' : 'de PV-automaat'} op het eendraads voordat je de kastkoppeling wijzigt.`)
        updated++
        return { ...shape, electrical: { ...shape.electrical, role: 'protection', oneWireEligible: true, boardId, railId } }
      }) } }
    })
    if (updated !== shapeIds.size) throw new Error('De beveiliging kon niet op het opgeslagen schemablad worden teruggevonden.')
    pages[pageKey] = { ...page, schema: { ...page.schema, objects } }
  }
  return { ...project, pages }
}

export const assignSchedulePvRail = (project: Project, item: CircuitScheduleEditorItem, boardId: string, railId?: string): Project => {
  if (!item.id.startsWith('PV:')) throw new Error('De PV-automaat bestaat niet meer.')
  const next = updateScheduleProtectionSources(project, item, boardId, railId)
  if (next.oneWireTopology && item.id === `PV:${item.boardId}:solar-breaker`) {
    next.oneWireTopology = { ...next.oneWireTopology, solarBreakerRailId: railId }
  }
  return next
}

export const applyCircuitScheduleEdits = (
  project: Project, items: readonly CircuitScheduleEditorItem[], layout: CircuitScheduleLayout | undefined,
  edits: readonly CircuitScheduleNoteEdit[]
): Project => {
  const byId = new Map(items.map((item) => [item.id, item]))
  const descriptions = { ...project.circuitScheduleLayout?.protectionDescriptions }
  const symbols = { ...project.circuitScheduleLayout?.circuitSymbols }
  let editedProtection = false
  let editedSymbol = false
  let circuitSpecifications = project.circuitSpecifications
  for (const { id, note, symbolChoice } of edits) {
    const item = byId.get(id)
    if (!item || !circuitScheduleDescriptionLabel(item)) continue
    if (item.kind === 'circuit' && symbolChoice !== undefined) {
      if (symbolChoice === 'auto') delete symbols[id]
      else symbols[id] = symbolChoice
      editedSymbol = true
    }
    if (note === undefined) continue
    const value = note.trim()
    if (item.kind === 'circuit') {
      circuitSpecifications = updateCircuitSpecifications(circuitSpecifications, id, {
        notes: value || (id === circuitFamilyFromKey(id) ? null : '')
      })?.circuitSpecifications ?? circuitSpecifications
    } else {
      if (value && value !== item.title) descriptions[id] = value
      else delete descriptions[id]
      editedProtection = true
    }
  }
  const next = { ...project }
  if (circuitSpecifications !== project.circuitSpecifications) next.circuitSpecifications = circuitSpecifications
  if (layout || editedProtection || editedSymbol) {
    const { protectionDescriptions: _descriptions, circuitSymbols: _symbols, ...placement } = layout ?? project.circuitScheduleLayout ?? {}
    next.circuitScheduleLayout = {
      ...placement,
      ...(Object.keys(descriptions).length ? { protectionDescriptions: descriptions } : {}),
      ...(Object.keys(symbols).length ? { circuitSymbols: symbols } : {})
    }
  }
  return next
}

export const addScheduleDifferential = (
  project: Project, boardId: string, protection: DifferentialProtection, main = false
): Project => {
  const profile = normalizeElectricalProfile(project.electricalProfile)
  const board = profile.boards?.find((board) => board.id === boardId)
  if (!board) throw new Error('De gekozen kast bestaat niet meer.')
  if (![protection.ratedCurrentA, protection.sensitivityMa].every((value) => Number.isFinite(value) && value > 0) ||
    ![2, 3, 4].includes(protection.poles)) throw new Error('Controleer de stroom, gevoeligheid en het pooltal.')
  if (protection.railId && !board.rails.some((rail) => rail.id === protection.railId)) throw new Error('De gekozen rij bestaat niet meer.')
  if (main) {
    if (board.mainDifferential || refreshCircuitScheduleItems(project, []).some((item) =>
      item.boardId === boardId && item.mainDifferential)) throw new Error('Deze kast heeft al een hoofddifferentieel.')
    board.mainDifferential = { ...protection, railId: undefined }
  } else {
    if (board.additionalDifferentials?.some((item) => item.id === protection.id)) throw new Error('Dit differentieel bestaat al in de kast.')
    board.additionalDifferentials = [...(board.additionalDifferentials ?? []), { ...protection, matchExistingSources: false }]
  }
  return { ...project, electricalProfile: profile }
}

export const assignScheduleDifferential = (
  project: Project, items: readonly CircuitScheduleEditorItem[], id: string, boardId: string, railId?: string
): Project => {
  const item = items.find((item) => item.id === id && item.kind === 'differential')
  if (!item) throw new Error('Het differentieel bestaat niet meer.')
  const profile = normalizeElectricalProfile(project.electricalProfile)
  const target = profile.boards?.find((board) => board.id === boardId)
  if (!target) throw new Error('De gekozen kast bestaat niet meer.')
  if (railId && !target.rails.some((rail) => rail.id === railId)) throw new Error('De gekozen rij bestaat niet meer.')
  if (item.topologyMain && boardId !== profile.boards?.[0]?.id) throw new Error('De hoofddifferentieel van de hoofdvoeding kan niet naar een andere kast worden verplaatst.')
  if (item.mainDifferential && item.boardId !== boardId && refreshCircuitScheduleItems(project, []).some((candidate) =>
    candidate.mainDifferential && candidate.boardId === boardId)) throw new Error('De doelkast heeft al een hoofddifferentieel.')
  let next: Project = { ...project, electricalProfile: profile, pages: { ...project.pages } }
  let protectionId = item.protectionId
  if (protectionId !== undefined) {
    const source = profile.boards?.find((board) => board.id === item.boardId)
    const protection = item.mainDifferential ? source?.mainDifferential
      : source?.additionalDifferentials?.find((protection) => protection.id === item.protectionId)
    if (!source || !protection) throw new Error('De opgeslagen beveiliging bestaat niet meer.')
    if (item.mainDifferential) {
      source.mainDifferential = undefined
      target.mainDifferential = { ...protection, railId }
    } else {
      source.additionalDifferentials = source.additionalDifferentials?.filter((entry) => entry.id !== protection.id)
      const ids = new Set(target.additionalDifferentials?.map((entry) => entry.id))
      for (let suffix = 2; ids.has(protectionId); suffix++) protectionId = `${protection.id}-${suffix}`
      target.additionalDifferentials = [...(target.additionalDifferentials ?? []), { ...protection, id: protectionId, railId }]
    }
  }
  if (item.topologyIndex !== undefined && next.oneWireTopology) {
    const ordered = orderedOneWireDifferentials(next.oneWireTopology)
    next = { ...next, oneWireTopology: { ...next.oneWireTopology,
      additionalDifferentials: ordered.map((entry, index) => ({ ...entry, count: 1,
        ...(index === item.topologyIndex ? { boardId, railId } : {}) })) } }
  }
  if (item.protectionId === undefined && item.topologyIndex === undefined && !item.sourceShapes?.length && !item.topologyMain) {
    throw new Error('Dit differentieel heeft geen bewerkbare kastkoppeling.')
  }
  if (item.topologyMain && next.oneWireTopology?.mainDifferential) {
    next.oneWireTopology = { ...next.oneWireTopology, mainDifferential: { ...next.oneWireTopology.mainDifferential, railId } }
  }
  next = updateScheduleProtectionSources(next, item, boardId, railId)
  const refreshed = refreshCircuitScheduleItems(next, items)
  const moved = refreshed.find((candidate) => candidate.kind === 'differential' && candidate.boardId === boardId &&
    (protectionId !== undefined ? candidate.protectionId === protectionId
      : item.topologyIndex !== undefined ? candidate.topologyIndex === item.topologyIndex
        : item.sourceShapes?.some((reference) => candidate.sourceShapes?.some((source) =>
          source.pageKey === reference.pageKey && source.shapeId === reference.shapeId))))
  const layout = next.circuitScheduleLayout
  if (moved && moved.id !== id && layout) {
    const updatedLayout = { ...layout }
    if (layout.items) {
      const used = new Set<string>()
      updatedLayout.items = layout.items
        .map(({ cabinetRow, ...entry }) => entry.id === id ? { ...entry, id: moved.id } : { ...entry, cabinetRow })
        .filter((entry) => { if (used.has(entry.id)) return false; used.add(entry.id); return true })
    }
    const { [id]: description, ...descriptions } = layout.protectionDescriptions ?? {}
    if (description !== undefined) updatedLayout.protectionDescriptions = { ...descriptions, [moved.id]: description }
    next = { ...next, circuitScheduleLayout: updatedLayout }
  }
  return next
}
