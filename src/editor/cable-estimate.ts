import type { Project } from '../types.js'
import { oneWireInstallationRootKey } from '../data/page-operations.js'
import type { LineShape, Point } from './model/types.js'
import type { CircuitScheduleEditorItem } from './circuit-schedule-page.js'
import { bindingParts, circuitBindingSpecification, circuitFamilyFromKey, inferCircuitRole } from './circuit-analysis.js'
import { normalizeElectricalProfile } from './electrical-profile.js'
import { nativeStateForProjectPage, type NativeDocumentState } from './model/document-state.js'
import { isDistributionBoardDevice } from './model/electrical.js'
import { shapeBounds } from './model/model.js'
import { drawingLengthMetres, isDrawingScale } from './layout/drawing-scale.js'

export type FloorPlanBoardLocation = {
  key: string
  pageKey: string
  shapeId: string
  label: string
  position: Point
  boardId?: string
}

export type CircuitCableEstimate = {
  id: string
  boardId: string
  cable: string
  metres: number | null
  verticalMetres: number | null
  complete: boolean
  notes: string[]
}

export const METRES_PER_FLOOR = 3

type ActiveFloorPlan = { key: string; state: NativeDocumentState }

const floorPlans = (project: Project, active?: ActiveFloorPlan) => Object.entries(project.pages)
  .filter(([, page]) => page.pageType === 'groundplan' && !page.heatingPlanOf && !page.heatingScheduleOf)
  .map(([key, page]) => ({ key, page, state: active?.key === key ? active.state : nativeStateForProjectPage(project, key) }))

type FloorPlan = ReturnType<typeof floorPlans>[number]

const boardLocations = (plans: readonly FloorPlan[]): FloorPlanBoardLocation[] =>
  plans.flatMap(({ key, page, state }) => (state?.shapes ?? []).flatMap((shape, index) =>
    !shape.hidden && (shape.kind === 'symbol' || shape.kind === 'image') && isDistributionBoardDevice(shape.name, shape.path)
      ? [{
          key: `${key}/${shape.id}`, pageKey: key, shapeId: shape.id, position: shape.position,
          label: `${page.name} - ${shape.bindingId || shape.name} (${index + 1})`,
          boardId: shape.kind === 'symbol' ? shape.electrical?.boardId : undefined
        }] : []))

export const floorPlanBoardLocations = (project: Project): FloorPlanBoardLocation[] => boardLocations(floorPlans(project))

export const cableEstimateBoardLocation = (
  project: Project, boardId: string, locations = floorPlanBoardLocations(project)
): FloorPlanBoardLocation | undefined => {
  const boards = normalizeElectricalProfile(project.electricalProfile).boards ?? []
  const saved = boards.find((board) => board.id === boardId)?.floorPlanLocation
  if (saved) return locations.find((location) => location.pageKey === saved.pageKey && location.shapeId === saved.shapeId)
  const assigned = locations.filter((location) => location.boardId === boardId)
  if (assigned.length) return assigned.length === 1 ? assigned[0] : undefined
  return boards.length === 1 && boards[0].id === boardId && locations.length === 1 && !locations[0].boardId
    ? locations[0] : undefined
}

const horizontalDistance = (a: Point, b: Point): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

// A rectilinear minimum spanning tree estimates the shared network on a floor.
const estimatedNetworkLength = (points: readonly Point[]): number => {
  const distances = points.map((_, index) => index ? Infinity : 0)
  const visited = new Set<number>()
  let length = 0
  while (visited.size < points.length) {
    let nearest = -1
    for (let index = 0; index < points.length; index++) {
      if (!visited.has(index) && (nearest === -1 || distances[index] < distances[nearest])) nearest = index
    }
    visited.add(nearest)
    length += distances[nearest]
    for (let index = 0; index < points.length; index++) {
      if (visited.has(index)) continue
      distances[index] = Math.min(distances[index], horizontalDistance(points[index], points[nearest]))
    }
  }
  return length
}

const floorLevel = (name: string): number | 'attic' | undefined => {
  const title = name.trim().toLowerCase().replace(/−/g, '-')
  const numberedFloor = /\b(?:verdiep(?:ing)?|etage|niveau|level|floor)\s*[:.]?\s*([+-]?\d+)\b/u.exec(title)
    ?? /(?:^|\s|\()([+-]?\d+)\s*(?:ste|de|e|°|st|nd|rd|th)?\s*(?:verdiep(?:ing)?|etage|niveau|level|floor)\b/u.exec(title)
    ?? /^([+-]\d+)$/u.exec(title)
  if (numberedFloor) return Number(numberedFloor[1])
  if (/\b(?:gelijkvloers|begane grond|benedenverdieping|beneden|ground floor)\b/u.test(title)) return 0
  if (/\b(?:kelder|souterrain|basement)\b/u.test(title)) return -1
  if (/\b(?:eerste verdieping|eerste verdiep|bovenverdieping|boven|first floor)\b/u.test(title) ||
      /^(?:verdiep(?:ing)?|etage)$/u.test(title)) return 1
  if (/\b(?:tweede verdieping|tweede verdiep|second floor)\b/u.test(title)) return 2
  if (/\b(?:derde verdieping|derde verdiep|third floor)\b/u.test(title)) return 3
  if (/\b(?:zolder|attic)\b/u.test(title)) return 'attic'
}

const pointInMetres = ({ x, y }: Point, scale: number): Point =>
  ({ x: drawingLengthMetres(x, scale), y: drawingLengthMetres(y, scale) })

const wallOrigin = (plan: FloorPlan): Point | undefined => {
  const walls = (plan.state?.shapes ?? []).filter((shape): shape is LineShape => shape.kind === 'wall' && !shape.hidden)
  if (!walls.length) return undefined
  return {
    x: Math.min(...walls.map(({ start, end }) => Math.min(start.x, end.x))),
    y: Math.min(...walls.map(({ start, end }) => Math.min(start.y, end.y)))
  }
}

type MeasuredFloor = { level: number; points: Point[]; wallOrigin?: Point }

const floorConnection = (from: MeasuredFloor, to: MeasuredFloor): number => {
  // Use corresponding wall bounds as a reference when drawings were placed separately on their sheets.
  const offset = from.wallOrigin && to.wallOrigin
    ? { x: to.wallOrigin.x - from.wallOrigin.x, y: to.wallOrigin.y - from.wallOrigin.y }
    : { x: 0, y: 0 }
  let shortest = Infinity
  for (const point of from.points) {
    const projected = { x: point.x + offset.x, y: point.y + offset.y }
    for (const target of to.points) shortest = Math.min(shortest, horizontalDistance(projected, target))
  }
  return shortest
}

export const estimateCircuitCables = (
  project: Project,
  items: readonly CircuitScheduleEditorItem[],
  active?: ActiveFloorPlan
): CircuitCableEstimate[] => {
  const plans = floorPlans(project, active)
  const locations = boardLocations(plans)
  const levels = new Map(plans.map(({ key, page }) => [key, floorLevel(page.name)]))
  const highestFloor = Math.max(0, ...[...levels.values()].filter((level): level is number => typeof level === 'number'))
  for (const [key, level] of levels) {
    if (level === 'attic') levels.set(key, highestFloor + 1)
  }
  const plansByKey = new Map(plans.map((plan) => [plan.key, plan]))
  const origins = new Map(plans.map((plan) => [plan.key, wallOrigin(plan)]))
  const installations = new Map(plans.map(({ key }) => [key, oneWireInstallationRootKey(project, key)]))
  return items.filter((item) => item.kind === 'circuit').map((item) => {
    const notes: string[] = []
    const devices = new Map(plans.map(({ key, state }) => [key, (state?.shapes ?? []).flatMap((shape) => {
      const binding = bindingParts(shape.bindingId ?? '')
      if (shape.hidden || binding?.family !== circuitFamilyFromKey(item.id) ||
        (shape.kind === 'symbol' && shape.electrical?.oneWireEligible === false)) return []
      const board = circuitBindingSpecification(binding, project.circuitSpecifications ?? {}, shape.kind === 'symbol' ? shape.electrical?.boardId : undefined)
      if (item.id !== binding.family && board.boardId !== item.boardId) return []
      const role = inferCircuitRole(shape)
      if (role !== 'load' && role !== 'switch') return []
      const bounds = shapeBounds(shape)
      return [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }]
    })]))
    const location = cableEstimateBoardLocation(project, item.boardId, locations)
    const boardPlan = location && plansByKey.get(location.pageKey)
    const scale = boardPlan?.state?.drawingScale
    const deviceCount = [...devices.values()].reduce((count, points) => count + points.length, 0)
    if (!deviceCount) notes.push('Geen gelabelde verbruikers of schakelaars op het situatieplan.')
    if (!location) notes.push('Koppel een unieke kastpositie op het situatieplan.')
    if (location && !isDrawingScale(scale)) notes.push('Tekenschaal ontbreekt op het situatieplan van de kast.')
    const result = { id: item.id, boardId: item.boardId, cable: item.cable ?? 'Kabel niet opgegeven', notes }
    if (!location || !boardPlan || !isDrawingScale(scale) || !deviceCount) {
      return { ...result, metres: null, verticalMetres: null, complete: false }
    }

    const local = devices.get(boardPlan.key) ?? []
    const level = levels.get(boardPlan.key)
    const genericGroundPlan = /^(?:situatieplan|grondplan|floor plan)$/iu.test(boardPlan.page.name.trim())
      && ![...levels.values()].includes(0)
    const boardLevel = typeof level === 'number' ? level : genericGroundPlan ? 0 : undefined
    const boardOrigin = origins.get(boardPlan.key)
    const root: MeasuredFloor = {
      level: boardLevel ?? 0,
      points: [location.position, ...local].map((point) => pointInMetres(point, scale)),
      wallOrigin: boardOrigin && pointInMetres(boardOrigin, scale)
    }
    const candidates = new Map<number, FloorPlan[]>()
    const boardInstallation = installations.get(boardPlan.key)
    for (const plan of plans) {
      const targetLevel = levels.get(plan.key)
      const installation = installations.get(plan.key)
      if (plan.key === boardPlan.key || !devices.get(plan.key)?.length || boardLevel === undefined ||
          typeof targetLevel !== 'number' || targetLevel === boardLevel ||
          (boardInstallation && installation && installation !== boardInstallation)) continue
      candidates.set(targetLevel, [...(candidates.get(targetLevel) ?? []), plan])
    }

    const floors: MeasuredFloor[] = [root]
    let measuredDevices = local.length
    for (const [level, [plan, duplicate]] of candidates) {
      const targetScale = plan.state?.drawingScale
      if (duplicate || !isDrawingScale(targetScale)) continue
      const targetPoints = devices.get(plan.key)!
      const origin = origins.get(plan.key)
      floors.push({
        level, points: targetPoints.map((point) => pointInMetres(point, targetScale)),
        wallOrigin: origin && pointInMetres(origin, targetScale)
      })
      measuredDevices += targetPoints.length
    }
    floors.sort((a, b) => a.level - b.level)
    let horizontal = 0
    for (const [index, floor] of floors.entries()) {
      horizontal += estimatedNetworkLength(floor.points)
      if (index > 0) horizontal += floorConnection(floors[index - 1], floor)
    }
    const floorChanges = floors.at(-1)!.level - floors[0].level
    const vertical = floorChanges * METRES_PER_FLOOR
    if (vertical) notes.push(`Incl. ca. ${formatCableMetres(vertical)} stijg-/daaltraject (${METRES_PER_FLOOR} m per verdieping).`)
    const remaining = deviceCount - measuredDevices
    if (remaining) {
      notes.push(`Niet geraamd op andere bladen: ${remaining} ${remaining === 1 ? 'punt' : 'punten'}. Verdieping, koppeling of tekenschaal ontbreekt of is onduidelijk.`)
    }
    return {
      ...result, metres: measuredDevices ? horizontal + vertical : null,
      verticalMetres: measuredDevices ? vertical : null, complete: remaining === 0
    }
  })
}

const cableTotals = (estimates: readonly CircuitCableEstimate[]) => estimates.reduce((total, estimate) => ({
  count: total.count + 1,
  measured: total.measured + Number(estimate.metres !== null),
  complete: total.complete + Number(estimate.complete),
  metres: total.metres + (estimate.metres ?? 0),
  verticalMetres: total.verticalMetres + (estimate.verticalMetres ?? 0)
}), { count: 0, measured: 0, complete: 0, metres: 0, verticalMetres: 0 })

export const summarizeCircuitCables = (estimates: readonly CircuitCableEstimate[]) => {
  const byCable = new Map<string, CircuitCableEstimate[]>()
  for (const estimate of estimates) {
    const entries = byCable.get(estimate.cable)
    if (entries) entries.push(estimate)
    else byCable.set(estimate.cable, [estimate])
  }
  return {
    ...cableTotals(estimates),
    byCable: [...byCable].map(([cable, entries]) => ({ cable, ...cableTotals(entries) }))
  }
}

export const formatCableMetres = (metres: number): string =>
  `${metres.toLocaleString('nl-BE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m`
