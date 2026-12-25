import { HEATING_PLANNING_SLICE_MS, HeatingPlanningPaused } from './heating-planning-session.js'
import { describeHeatingPlan, HeatingPlanningFailure, type HeatingPlanningDiagnostic } from './heating-diagnostics.js'
import type { LineShape, Point, RectShape, Shape } from './model/types.js'
import { drawingLengthMetres, drawingUnitsForMetres, type DrawingScale } from './layout/drawing-scale.js'
import { createHeatingPipe, createHeatingScheduleTables, heatingDefaults, heatingManifoldSize, heatingSchedule, heatingRoomScope, combineHeatingPatterns, sanitizeHeatingCircuitSpacing, heatingTableSize, HEATING_TABLE_ROW_HEIGHT, type HeatingScheduleRow } from './heating-plan.js'
import { buildHeatingGrid, heatingCurveWallConflict, heatingRasterTangentConflict, heatingSourceRoom, heatingWallAllowed, routeHeating, simplifyHeatingPath, heatingRouteCorridor, heatingSharedDoors, segmentDistance, type HeatingGrid } from './heating-routing.js'
import { shapeBounds } from './model/model.js'
import { heatingDesignLimits, sanitizeHeatingDesign, MAX_HEATING_CIRCUITS, DEFAULT_HEATING_CAPACITY, type HeatingDesignInputs } from './heating-design.js'
import { heatingPipeGeometry } from './heating-geometry.js'
import type { HeatingPlanningProgress } from './heating-planner-protocol.js'
import { checkHeatingPlan } from './heating-checks.js'
import { heatingRoomKey, measureHeatingCoverage, heatingCoverageSignature, heatingWallDistances } from './heating-coverage.js'
import { HeatingFeedReservationFailure, reserveHeatingAccess, reserveHeatingFeedPairs, shareSmallHeatingRooms } from './heating-zones.js'
import { heatingConnectionZone } from './heating-connection-zone.js'
import { allocateHeatingCircuits } from './heating-allocation.js'
import { routeHeatingBundle, heatingAccessCapacity } from './heating-bundle.js'
import { openHeatingFlowTerminal, roundHeatingFlowInlet, shiftHeatingInletLane, smoothHeatingFlowLanes } from './heating-flow-lanes.js'
import { heatingConnectionEntryKey, refineHeatingConnectionBundle, type HeatingConnectionRefinementState } from './heating-connection-refinement.js'
import { heatingSpliceCandidates, heatingReopenCandidates } from './heating-splice.js'
import { heatingFeedLanes } from './heating-feed-lanes.js'
import { pruneRedundantHeatingFields, deferHeatingFeedRemnants } from './heating-field-pruning.js'
import { orientHeatingFields } from './heating-field-orientation.js'
import { heatingFallbackPassage, heatingPlanningPassages } from './heating-wall-policy.js'
import { buildHeatingAreaFields, mergeHeatingMeasuredLeads, type HeatingMeasuredLead } from './heating-area-fields.js'
import { heatingAccessDistances } from './heating-access-distances.js'
import { heatingDoorLanes } from './heating-door-lanes.js'
import { openCorridorPlan } from './heating-open-corridor.js'
import { centralHallPlan, isCentralHeatingHall } from './heating-central-hall.js'
import { annularHeatingSpiral } from './heating-area-kernel.js'
import { finishHeatingLanes } from './heating-lane-result.js'
import { heatingObstacleBounds } from './heating-openings.js'
import { heatingPointClearance, heatingEntryTangentConflict } from './heating-clearance.js'
import { repairHeatingCoverageLoops } from './heating-coverage-repair.js'
import { selectHeatingDoorEntries, type HeatingDoorEntrySelectionCache } from './heating-door-entry-selection.js'

import { buildHeatingSpiralFields, heatingPairedEntries, heatingRectangleVariants, openHeatingTurns, type HeatingSpiralField } from './heating-spiral.js'
export { openHeatingTurns } from './heating-spiral.js'

/** Replace a short square sideways step with a gradual transition, where the floor is free. */
export const softenHeatingJogs = (points: Point[], radius: number, free: (p: Point) => boolean, step: number): Point[] => {
  const result: Point[] = []
  for (let i = 0; i < points.length; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1], d = points[i + 2]
    if (a && c && d) {
      const before = Math.hypot(b.x - a.x, b.y - a.y), gap = Math.hypot(c.x - b.x, c.y - b.y), after = Math.hypot(d.x - c.x, d.y - c.y)
      const reach = Math.min(2 * radius, before / 3, after / 3)
      const tangent = radius * Math.tan(Math.atan2(gap, 2 * reach) / 2)
      const ux = (b.x - a.x) / before, uy = (b.y - a.y) / before
      if (gap > 0 && gap < 2 * radius && reach >= tangent && Math.hypot(2 * reach, gap) >= 2 * tangent && (d.x - c.x) * ux + (d.y - c.y) * uy > 0 &&
        Math.abs((c.x - b.x) * ux + (c.y - b.y) * uy) < 1e-7) {
        const from = { x: b.x - ux * reach, y: b.y - uy * reach }, to = { x: c.x + ux * reach, y: c.y + uy * reach }
        const n = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (step / 2))
        if (Array.from({ length: n + 1 }, (_, j) => ({ x: from.x + (to.x - from.x) * j / n, y: from.y + (to.y - from.y) * j / n })).every(free)) {
          result.push(from, to); i++; continue
        }
      }
    }
    result.push(points[i])
  }
  return result
}

export type AutomaticHeatingSettings = { requireSpiral?: boolean; roomCircuitCounts?: Record<string, number>; preferredCapacity?: number; preferredCircuitLengthM?: number; allowExtraCircuit?: boolean; allowLongerCircuits?: boolean; allowWallPassages?: boolean; connectionMode?: 'ports' | 'zone'; diameterMm: number; spacingMm: number; edgeMm?: number; capacity?: number; circuitSpacingMm?: Record<string, number>; shareSmallRooms?: boolean; heatSourceRoom?: boolean; autoHeatHall?: boolean; manifoldSide?: 'auto' | 'top' | 'bottom'; excludedRoomKeys?: string[]; design?: HeatingDesignInputs }
type RoomProposal = { jobs: CircuitJob[]; initialFields: number; finished: boolean; score: number[] }
type HeatingBundleCapture = { grid: HeatingGrid; blocked: Uint8Array; sourceStubs: number[][]; targetStubs: number[][];
  permittedWallCells?: ReadonlySet<number>; coils: RectShape[]; jobs: CircuitJob[]; feedPaths?: number[][] }
type HeatingWorkBudget = { resolvedManifoldSide?: 'top' | 'bottom'; onFieldRejection?: Parameters<typeof buildHeatingAreaFields>[5]['onRejectedPart']; tryAllocatedCounts?: boolean; failedAllocatedCount?: { roomKey: string; count: number }; rejectedAllocations?: Map<string, HeatingFieldAllocationFailure>; lastRejectedAllocation?: { targets: Map<string, number>; key: string; error: HeatingFieldAllocationFailure }; pendingEntryKeys?: Set<string>; onFeedReservations?: (grid: HeatingGrid, nativeFloor: HeatingGrid, targets: ReadonlyMap<string, number>) => void; fieldEntryVariants?: Map<string, number>; measuredLeads?: HeatingMeasuredLead[]; triedRoomAllocations?: Set<string>; allocationBaseTargets?: Map<string, number>; allocationAlternatives?: number; allocationVariant?: number; entryVariants?: Map<string, number>; connectionRefinement?: { key: string; state: HeatingConnectionRefinementState; relaxed?: boolean; preferredDeadline?: number }; session?: HeatingPlanningSession; pauseOnDeadline?: boolean; activeLayoutKey?: string; onBundleGrid?: (capture: HeatingBundleCapture) => void; onAreaParts?: (group: string, parts: { room: string; areaM2: number; boundaries: Point[][] }[]) => void; plannedPassages?: NonNullable<ReturnType<typeof heatingFallbackPassage>>[]; areaTargetsFixed?: boolean; pairedEntries?: boolean; internalWallCells?: ReadonlySet<number>; feedSources?: number[][]; nativeRoom?: Int32Array; nativeRoomAreas?: ReadonlyMap<number, number>; leadAllowances?: Record<string, number>; leadAllowanceM?: number; lengthRetries?: Map<string, number>; requiredGroups?: ReadonlySet<number>; leadDistances?: Int32Array; wallPassage?: ReturnType<typeof heatingFallbackPassage>; wallFallbackTried?: boolean; forbiddenGroups?: ReadonlySet<number>; patternFallbackRooms?: Set<string>; accessTargets?: Point[]; onConnectionCandidate?: (parts: RectShape[], coils: RectShape[], jobs?: CircuitJob[]) => void; connectionZone?: ReturnType<typeof heatingConnectionZone>; roomTargets?: Map<string, number>; suggestedMaxM?: number; targetCount?: number; reflowCircuit?: RectShape[]; focusCells?: Set<number>; lastRouteFailure?: { reason: string; point: Point; detail?: string }; onRouteFailure?: (reason: string, point: Point, detail?: string) => void; diagnostics?: HeatingPlanningDiagnostic; roomCandidates?: Map<string, RoomProposal[]>; reserveAccess?: boolean; lastSplitVariant?: string; loopFactors?: Record<string, number>; preserved?: RectShape[]; existingManifold?: RectShape; onlyRoom?: string; routes: number; sourceScene?: readonly Shape[]; grid?: HeatingGrid; deadline?: number; roomTimeMs?: number; roomDeadline?: number; onProgress?: (value: HeatingPlanningProgress) => void }
const heatingPermittedWalls = (budget: HeatingWorkBudget) => budget.internalWallCells?.size ? budget.internalWallCells : budget.wallPassage?.cells
const checkHeatingDeadline = (budget: HeatingWorkBudget) => {
  if (budget.deadline !== undefined && Date.now() >= budget.deadline) {
    if (budget.pauseOnDeadline) throw new HeatingPlanningPaused()
    throw new Error('De planner heeft binnen de rekentijd geen geldige indeling gevonden. Het bestaande plan is behouden.')
  }
}
type HeatingFeedReservation = { key: string; grid: HeatingGrid; wallCells?: ReadonlySet<number> }
const heatingFeedReservations = new WeakMap<HeatingWorkBudget, HeatingFeedReservation[]>()
const heatingFieldSearches = new WeakMap<HeatingWorkBudget, { count: number; joins: Map<string, Set<string>> }>()
const heatingAreaFieldsCache = new WeakMap<HeatingWorkBudget, { key: string; partitionKey: string; corridor?: Uint8Array;
  result: ReturnType<typeof buildHeatingAreaFields>; selection: HeatingDoorEntrySelectionCache }>()
class HeatingFieldAllocationFailure extends Error {
  constructor(message: string, readonly roomKey?: string, readonly fixedCountFailed = false) { super(message) }
}
const heatingAllocationKey = (budget: HeatingWorkBudget, targets: ReadonlyMap<string, number>) => JSON.stringify([
  [...targets].sort(([a], [b]) => a.localeCompare(b)),
  [...budget.entryVariants ?? []].sort(([a], [b]) => a.localeCompare(b)),
  [...budget.fieldEntryVariants ?? []].sort(([a], [b]) => a.localeCompare(b)),
  budget.measuredLeads, budget.wallPassage?.point, budget.accessTargets, budget.reserveAccess
])
type CircuitJob = HeatingSpiralField
function rasterHeatingPieces(grid: HeatingGrid, pieces: ReturnType<typeof heatingPipeGeometry>['pieces']) {
  const cells: number[] = []
  for (const { a, b } of pieces) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / grid.step))
    for (let i = 0; i <= n; i++) {
      const cell = grid.index({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n })
      if (cells.at(-1) !== cell) cells.push(cell)
    }
  }
  return cells
}
type HeatingSearch = { layouts: Set<string>; lastFailure?: string }
export type HeatingPlanningSession = { work?: HeatingWorkBudget; search?: HeatingSearch; lengthPass?: number; mergeVariant?: number;
  best?: AutomaticHeatingResult; validLayouts?: number }
const rememberHeatingMeasuredLeads = (budget: HeatingWorkBudget, grid: HeatingGrid, coils: RectShape[],
  rows: ReturnType<typeof heatingSchedule>, maximumM: number, scale: DrawingScale, partial = false) => {
  const overLengthRooms = new Set<number>()
  const samples = coils.flatMap((coil) => {
    const points = heatingPipeGeometry(coil).points, a = points[0], b = points.at(-1)!
    const point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, roomId = grid.room[grid.index(point)]
    const row = rows.find((row) => row.id === coil.heating!.circuitId)
    if (!row || roomId <= 0) return []
    if ((row.cutM ?? row.totalM) > maximumM + .05) overLengthRooms.add(roomId)
    return [{ roomId, point, leadM: (row.supplyM + row.returnM) / 2 }]
  })
  // Redistribute the same floor between the same circuits using measured
  // approaches. A long detour must not merely shrink a coil and leave a gap.
  const measured = samples.filter((sample) => overLengthRooms.has(sample.roomId))
  budget.measuredLeads = partial ? mergeHeatingMeasuredLeads(budget.measuredLeads ?? [], measured, scale) :
    [...budget.measuredLeads?.filter((sample) => !overLengthRooms.has(sample.roomId)) ?? [], ...measured]
  heatingAreaFieldsCache.delete(budget)
}

// Independent field entrances need more combinations than the former room-wide
// switches. This bounds search layouts only; manifold capacity is unchanged.
export const MAX_HEATING_LAYOUTS = 24
// Keep tube clearance between neighbouring supply/return pairs.
const automaticManifoldSize = heatingManifoldSize
export const heatingPlanScore = (result: AutomaticHeatingResult): number[] => {
  const owner = result.shapes.find((shape) => shape.heating?.kind === 'manifold')?.heating
  const connections = result.rows.reduce((sum, row) => sum + row.supplyM + row.returnM, 0)
  const mean = result.rows.reduce((sum, row) => sum + row.totalM, 0) / Math.max(1, result.rows.length)
  const spread = result.rows.reduce((sum, row) => sum + (row.totalM - mean) ** 2, 0)
  const gaps = owner?.coverage?.rooms.reduce((sum, room) => sum + room.gapM2, 0) ?? 0
  const uncovered = owner?.coverage?.rooms.reduce((sum, room) =>
    sum + Math.max(0, room.gapM2 - Math.max(.05, room.eligibleM2 * .02)), 0) ?? 0
  const preferredM = owner?.preferredCircuitLengthM ?? 100
  const longestM = Math.max(0, ...result.rows.map((row) => row.cutM ?? row.totalM))
  const loops = result.shapes.filter((shape) => shape.heating?.kind === 'pipe' && shape.heating.pipeRole === 'loop')
  const nonSpirals = loops.filter((loop) => loop.heating?.pattern !== 'spiral').length
  // A thirteenth, shorter circuit must not lose merely because its two extra
  // leads add metres. Compare complete circuit lengths before connection cost.
  // Rank the actual missing floor before shorter connections/loops. A binary
  // whole-floor flag made a 14 m² gap tie with a much better covered proposal,
  // and a large room could hide an almost empty small room in that average.
  return [owner?.audit?.errors ?? 0, uncovered, nonSpirals,
    Math.max(0, longestM - preferredM), longestM, connections, result.wallCrossings, spread, gaps, result.rows.length]
}
const isBetterPlan = (a: AutomaticHeatingResult, b: AutomaticHeatingResult) => {
  const first = heatingPlanScore(a), second = heatingPlanScore(b)
  for (let i = 0; i < first.length; i++) {
    if (Math.abs(first[i] - second[i]) > 1e-6) return first[i] < second[i]
  }
  return false
}

// Collinear grid cells are implied by their endpoints. This exact key avoids
// retaining large raster paths and never relies on a possibly colliding hash.
const layoutKey = (jobs: CircuitJob[]) => jobs.map(({ cells, points }) => {
  if (points) { const forward = JSON.stringify(points), reverse = JSON.stringify([...points].reverse()); return `p:${forward < reverse ? forward : reverse}` }
  const vertices = cells.filter((cell, i) => !i || i === cells.length - 1 || cell - cells[i - 1] !== cells[i + 1] - cell)
  const forward = vertices.join(','), reverse = [...vertices].reverse().join(',')
  return forward < reverse ? forward : reverse
}).join(';')

/** Keep a room's circuits together. Distance controls planning order, while angular
 * order still controls manifold ports to avoid crossing the connection bundle. */
const roomsFarthestFirst = (grid: HeatingGrid, jobs: CircuitJob[], position: Point) => {
  const rooms = new Map<number, { jobs: CircuitJob[]; minX: number; maxX: number; minY: number; maxY: number }>()
  for (const job of jobs) {
    const id = grid.room[job.cells[0]], room = rooms.get(id) ?? { jobs: [], minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
    room.jobs.push(job)
    for (const cell of job.cells) {
      const p = grid.point(cell)
      room.minX = Math.min(room.minX, p.x); room.maxX = Math.max(room.maxX, p.x)
      room.minY = Math.min(room.minY, p.y); room.maxY = Math.max(room.maxY, p.y)
    }
    rooms.set(id, room)
  }
  const distance = (room: { minX: number; maxX: number; minY: number; maxY: number }) =>
    Math.abs((room.minX + room.maxX) / 2 - position.x) + Math.abs((room.minY + room.maxY) / 2 - position.y)
  return [...rooms.values()].sort((a, b) => distance(b) - distance(a)).map((room) => room.jobs)
}


/** Join adjacent leg fields in series before assigning manifold ports. This preserves
 * obstacle-free strips without turning every strip into a separate hydraulic circuit. */
export const mergeHeatingJobs = (grid: HeatingGrid, jobs: CircuitJob[], occupied: Set<number>, settings: AutomaticHeatingSettings, scale: DrawingScale, position: Point, budgetFactor: number, variant: number, budget: HeatingWorkBudget) => {
  // Smaller trial fields do not change the actual per-circuit length limit.
  budgetFactor = 1
  const sharedZone = jobs.some((job) => (job.roomMembers?.length ?? 0) > 1)
  const limits = heatingDesignLimits(settings.diameterMm, settings.design)
  const radius = drawingUnitsForMetres(limits.minBendRadiusMm / 1000, scale)
  const roomTimeout = new Error('Room merge budget exhausted')
  let lastProgress = 0, nextCoil = 0, geometryChecks = 6000
  const roomEnd = budget.roomDeadline ?? Date.now() + 2500
  const checkpoint = () => {
    checkHeatingDeadline(budget)
    const now = Date.now()
    if (now >= roomEnd) throw roomTimeout
    if (now - lastProgress >= 100) { budget.onProgress?.({ phase: 'circuits' }); lastProgress = now }
  }
  const worldPaths = new WeakMap<number[], Point[]>()
  const shape = (cells: number[]) => {
    const id = ++nextCoil
    return createHeatingPipe(`merge-${id}`, openHeatingTurns(worldPaths.get(cells) ?? simplifyHeatingPath(cells.map(grid.point)), radius, drawingUnitsForMetres(settings.diameterMm / 1000, scale)),
      { ...heatingDefaults('pipe', scale), ...settings, automatic: true, circuitId: `VV${id}`, pipeRole: 'loop' })
  }
  const geometries = new WeakMap<RectShape, ReturnType<typeof heatingPipeGeometry>>()
  const geometryFor = (coil: RectShape) => {
    let value = geometries.get(coil)
    if (!value) { value = heatingPipeGeometry(coil); geometries.set(coil, value) }
    return value
  }
  const cached = new WeakMap<CircuitJob, RectShape>()
  const coilFor = (job: CircuitJob) => {
    let value = cached.get(job)
    if (!value) { if (job.points) worldPaths.set(job.cells, job.points); value = shape(job.cells); cached.set(job, value) }
    return value
  }
  const manifoldSize = automaticManifoldSize(settings.capacity ?? MAX_HEATING_CIRCUITS, scale, grid.step)
  const leadMinimumM = (p: Point) => {
    if (budget.leadDistances) {
      const cell = grid.index(p), distance = cell >= 0 ? budget.leadDistances[cell] : -1
      return distance < 0 ? Infinity : drawingLengthMetres(distance * grid.step, scale) + limits.minBendRadiusMm / 1000 + (budget.leadAllowanceM ?? 0) / 2
    }
    if (budget.connectionZone) {
      const b = budget.connectionZone.bounds
      return drawingLengthMetres(Math.max(0, b.x - p.x, p.x - b.x - b.width) + Math.max(0, b.y - p.y, p.y - b.y - b.height), scale)
    }
    const x = Math.max(0, position.x - grid.step - p.x, p.x - position.x - manifoldSize.width - grid.step)
    const y = settings.shareSmallRooms ? Math.abs(p.y - position.y - (settings.manifoldSide === 'top' ? 0 : manifoldSize.height)) : Math.max(0, position.y - grid.step - p.y, p.y - position.y - manifoldSize.height - grid.step)
    return drawingLengthMetres(settings.shareSmallRooms ? x + y : Math.hypot(x, y), scale)
  }
  const exitCache = new WeakMap<RectShape, RectShape[]>()
  const exitsFor = (coil: RectShape) => {
    let value = exitCache.get(coil)
    if (value) return value
    const points = geometryFor(coil).localPoints
    const escape = Math.ceil(radius / grid.step) * grid.step
    value = [0, 1].map((end) => {
      const p = end ? points.at(-1)! : points[0], near = end ? points.at(-2)! : points[1], length = Math.hypot(p.x - near.x, p.y - near.y)
      const dx = (p.x - near.x) / length, dy = (p.y - near.y) / length, room = grid.room[grid.index(p)]
      let reach = escape
      // A merge must leave both remaining ends connected to the room boundary.
      // A short R80 stub can miss a joining U-turn just beyond it that seals the
      // two ends behind the coil. Validate the entire approach before merging.
      for (let n = 1; n <= Math.max(grid.width, grid.height); n++) {
        const cell = grid.index({ x: p.x + dx * n * grid.step, y: p.y + dy * n * grid.step })
        if (cell < 0 || grid.room[cell] !== room || grid.wall[cell]) { reach = Math.max(escape, n * grid.step); break }
      }
      return createHeatingPipe(`exit-${coil.id}-${end}`, [p, { x: p.x + dx * reach, y: p.y + dy * reach }],
        { ...coil.heating!, pipeRole: end ? 'return' : 'supply' })
    })
    exitCache.set(coil, value); return value
  }
  const entryCache = new WeakMap<CircuitJob, number[][]>()
  const maxMerges = jobs.length - 1
  const rasterCache = new WeakMap<RectShape, Set<number>>()
  const physicalCells = (coil: RectShape) => {
    const cached = rasterCache.get(coil)
    if (cached) return cached
    const cells = new Set<number>(), clearance = drawingUnitsForMetres(settings.diameterMm / 1000, scale)
    for (const piece of geometryFor(coil).pieces) {
      const minX = Math.max(0, Math.floor((Math.min(piece.a.x, piece.b.x) - clearance - grid.origin.x) / grid.step)), maxX = Math.min(grid.width - 1, Math.ceil((Math.max(piece.a.x, piece.b.x) + clearance - grid.origin.x) / grid.step))
      const minY = Math.max(0, Math.floor((Math.min(piece.a.y, piece.b.y) - clearance - grid.origin.y) / grid.step)), maxY = Math.min(grid.height - 1, Math.ceil((Math.max(piece.a.y, piece.b.y) + clearance - grid.origin.y) / grid.step))
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const cell = y * grid.width + x
        if (segmentDistance(grid.point(cell), piece.a, piece.b) < clearance - 1e-6) cells.add(cell)
      }
    }
    rasterCache.set(coil, cells); return cells
  }
  const visited = new Uint32Array(grid.wall.length), queue = new Int32Array(grid.wall.length)
  let generation = 0
  const mergeWallOptions = { allowWalls: true, permittedWallCells: heatingPermittedWalls(budget) ?? new Set<number>() }
  const sourceTargets = settings.connectionMode === 'zone' && budget.connectionZone ? new Set(budget.connectionZone.stubs.map((stub) => stub.at(-1)!)) : undefined
  const steps = new Uint16Array(grid.wall.length)
  type SourceAccess = { reachable: boolean[]; totalM: number; capacity: number }
  let previousAccess: Map<CircuitJob, SourceAccess> | undefined
  const sourceAccess = (coils: RectShape[]): SourceAccess[] => {
    const blocked = new Set<number>()
    for (const coil of coils) for (const cell of physicalCells(coil)) blocked.add(cell)
    const paths = coils.map((coil) => {
      const points = geometryFor(coil).points
      return [[points[0], points[1]], [points.at(-1)!, points.at(-2)!]].map(([p, q]) => {
        const length = Math.hypot(p.x - q.x, p.y - q.y), path: number[] = []
        for (let n = 0; n <= Math.ceil(radius / grid.step); n++) path.push(grid.index({ x: p.x + (p.x - q.x) / length * n * grid.step, y: p.y + (p.y - q.y) / length * n * grid.step }))
        return path
      })
    })
    const valid = paths.map((pair) => pair.map((path) => path.every((cell, i) => cell >= 0 && (sourceTargets?.has(cell) || !grid.obstacle[cell]) && heatingWallAllowed(grid, cell, mergeWallOptions) && (!i || !blocked.has(cell)))))
    for (const pair of paths) for (const path of pair) for (const cell of path.slice(0, -1)) if (cell >= 0) blocked.add(cell)
    const stamp = ++generation
    let read = 0, write = 0
    for (const cell of sourceTargets ?? []) if (!blocked.has(cell) && visited[cell] !== stamp) { visited[cell] = stamp; steps[cell] = 0; queue[write++] = cell }
    while (read < write) {
      if (read % 2048 === 0) checkpoint()
      const cell = queue[read++], x = cell % grid.width, y = Math.floor(cell / grid.width)
      for (const next of [x ? cell - 1 : -1, x + 1 < grid.width ? cell + 1 : -1, y ? cell - grid.width : -1, y + 1 < grid.height ? cell + grid.width : -1]) {
        if (next < 0 || visited[next] === stamp || grid.obstacle[next] || !heatingWallAllowed(grid, next, mergeWallOptions) || blocked.has(next)) continue
        visited[next] = stamp; steps[next] = steps[cell] + 1; queue[write++] = next
      }
    }
    const escape = Math.ceil(radius / grid.step) * grid.step
    return coils.map((coil, index) => {
      const roots = paths[index].map((path) => path.at(-1)!)
      const reachable = roots.map((root, end) => valid[index][end] && root >= 0 && visited[root] === stamp)
      const capacity = reachable.every(Boolean) && sourceTargets ? heatingAccessCapacity(grid, [...sourceTargets], roots, blocked, { ...mergeWallOptions, allowSourceObstacles: true, checkpoint }) : 0
      return { reachable, capacity, totalM: reachable.every(Boolean) ? drawingLengthMetres(geometryFor(coil).length + 2 * escape + roots.reduce((sum, root) => sum + steps[root] * grid.step, 0), scale) + limits.allowanceM : Infinity }
    })
  }
  const canReachBoundary = (candidate: RectShape, removed: CircuitJob[]) => {
    const blocked = new Set(physicalCells(candidate))
    for (const job of jobs) if (!removed.includes(job)) for (const cell of physicalCells(coilFor(job))) blocked.add(cell)
    if (sourceTargets) {
      if (!previousAccess) {
        const snapshot = sourceAccess(jobs.map(coilFor))
        previousAccess = new Map(jobs.map((job, index) => [job, snapshot[index]]))
      }
      const remaining = jobs.filter((job) => !removed.includes(job)), access = sourceAccess([candidate, ...remaining.map(coilFor)])
      if (!access[0].reachable.every(Boolean) || access[0].capacity < 2 || access[0].totalM > limits.maxCircuitLengthM) return false
      // An unfinished field is allowed to be repaired by a later join. Preserve
      // every approach that was already usable instead of requiring all raw
      // fields to be solved before the first merge can succeed.
      return remaining.every((job, index) => {
        const before = previousAccess!.get(job)!, after = access[index + 1]
        return after.capacity >= before.capacity && before.reachable.every((required, end) => !required || after.reachable[end]) &&
          (before.totalM > limits.maxCircuitLengthM || after.totalM <= limits.maxCircuitLengthM)
      })
    }
    const points = geometryFor(candidate).points, escape = Math.ceil(radius / grid.step) * grid.step
    let leadM = 0
    for (const [p, near] of [[points[0], points[1]], [points.at(-1)!, points.at(-2)!]]) {
      const length = Math.hypot(p.x - near.x, p.y - near.y), root = grid.index({ x: p.x + (p.x - near.x) / length * escape, y: p.y + (p.y - near.y) / length * escape })
      if (root < 0 || grid.obstacle[root] && !sourceTargets?.has(root) || blocked.has(root)) return false
      const room = grid.room[grid.index(p)]
      if (!sourceTargets && grid.room[root] !== room) continue
      if (sourceTargets?.has(root)) { leadM += drawingLengthMetres(escape, scale); continue }
      let read = 0, write = 1, accessible = false
      queue[0] = root; visited[root] = ++generation; steps[root] = 0
      while (read < write) {
        if (read % 2048 === 0) checkpoint()
        const cell = queue[read++], x = cell % grid.width, y = Math.floor(cell / grid.width)
        for (const next of [x ? cell - 1 : -1, x + 1 < grid.width ? cell + 1 : -1, y ? cell - grid.width : -1, y + 1 < grid.height ? cell + grid.width : -1]) {
          if (next < 0 || blocked.has(next)) continue
          if (sourceTargets?.has(next)) { leadM += drawingLengthMetres(escape + (steps[cell] + 1) * grid.step, scale); accessible = true; break }
          if (grid.obstacle[next] || !heatingWallAllowed(grid, next, mergeWallOptions)) continue
          if (!sourceTargets && (grid.room[next] !== room || grid.wall[next])) { accessible = true; break }
          if (visited[next] !== generation) { visited[next] = generation; steps[next] = steps[cell] + 1; queue[write++] = next }
        }
        if (accessible) break
      }
      if (!accessible) return false
    }
    return drawingLengthMetres(geometryFor(candidate).length, scale) + leadM + limits.allowanceM <= limits.maxCircuitLengthM * budgetFactor
  }
  const groupAllowed = (mask: number) => ![...budget.requiredGroups ?? []].some((group) => (mask & group) !== 0 && (mask & group) !== group && (mask & ~group) !== 0)
  const acceptJoin = (cells: number[], ai: number, bi: number, interior = false, points?: Point[]) => {
    if (points) worldPaths.set(cells, points)
    const sourceMask = (jobs[ai].sourceMask ?? 0) | (jobs[bi].sourceMask ?? 0)
    if (!groupAllowed(sourceMask) || sourceMask && budget.forbiddenGroups?.has(sourceMask)) return false
    const candidate = shape(cells), flexible = settings.connectionMode === 'zone' || sharedZone || interior
    if (budget.pairedEntries && !heatingPairedEntries(geometryFor(candidate).points, settings.spacingMm, scale, grid.step)) return false
    const p = grid.point(cells[0]), q = grid.point(cells.at(-1)!), leadM = leadMinimumM(p) + leadMinimumM(q)
    if (drawingLengthMetres(geometryFor(candidate).length, scale) + leadM + limits.allowanceM > limits.maxCircuitLengthM * budgetFactor) return false
    const geometry = geometryFor(candidate)
    if (geometry.pieces.some((piece) => {
      const n = Math.max(1, Math.ceil(Math.hypot(piece.b.x - piece.a.x, piece.b.y - piece.a.y) / grid.step))
      return Array.from({ length: n + 1 }, (_, j) => grid.index({ x: piece.a.x + (piece.b.x - piece.a.x) * j / n, y: piece.a.y + (piece.b.y - piece.a.y) * j / n }))
        .some((i) => i < 0 || grid.wall[i] || grid.obstacle[i] || grid.feedCorridor?.[i] || grid.room[i] !== grid.room[jobs[ai].cells[0]])
    })) return false
    const others = jobs.flatMap((job, i) => i === ai || i === bi || grid.room[job.cells[0]] !== grid.room[jobs[ai].cells[0]] ? [] : [coilFor(job)])
    const shortExit = (exit: RectShape) => {
      const [p, end] = geometryFor(exit).points, length = Math.hypot(end.x - p.x, end.y - p.y)
      let reach = Math.min(length, Math.ceil(radius / grid.step) * grid.step)
      const native = budget.nativeRoom?.[grid.index(p)], area = native === undefined ? Infinity : budget.nativeRoomAreas?.get(native) ?? Infinity
      if (native !== undefined && area <= 12) for (let n = 1; n <= Math.max(grid.width, grid.height); n++) {
        const point = { x: p.x + (end.x - p.x) / length * n * grid.step, y: p.y + (end.y - p.y) / length * n * grid.step }, cell = grid.index(point)
        if (cell < 0 || budget.nativeRoom![cell] !== native) {
          // A shared-zone join must not curl around the other inlet just past
          // its short tangent. Keep a small room's actual doorway approach open.
          if (cell >= 0 && grid.door[cell]) reach = Math.max(reach, n * grid.step + radius)
          break
        }
      }
      return createHeatingPipe(exit.id, [p, { x: p.x + (end.x - p.x) / length * reach, y: p.y + (end.y - p.y) / length * reach }], exit.heating!)
    }
    const candidateExits = flexible ? exitsFor(candidate).map(shortExit) : exitsFor(candidate)
    const exits = [...candidateExits, ...others.flatMap((coil) => flexible ? exitsFor(coil).map(shortExit) : exitsFor(coil))]
    // Only the new coil and its escape tails changed. Keep their self-checks
    // and comparisons with every other coil; do not re-check unchanged pairs.
    if (--geometryChecks < 0) throw roomTimeout
    const audit = checkHeatingPlan([candidate, ...others, ...exits], [], settings.design, [], {
      focusPipeIds: new Set([candidate.id, ...candidateExits.map((exit) => exit.id)]), checkpoint, geometryFor, stopOnConflict: true
    })
    const conflict = audit.issues.find((issue) => issue.severity === 'error' && (issue.code === 'collision' || issue.code === 'bend'))
    if (conflict) return false
    if (flexible && !canReachBoundary(candidate, [jobs[ai], jobs[bi]])) return false
    jobs[ai] = { ...jobs[ai], rectangular: false, cells, points: worldPaths.get(cells), sourceMask, pattern: combineHeatingPatterns([jobs[ai].pattern, jobs[bi].pattern]), areaM2: jobs[ai].areaM2 + jobs[bi].areaM2, spacingMinMm: Math.min(jobs[ai].spacingMinMm, jobs[bi].spacingMinMm), spacingMaxMm: Math.max(jobs[ai].spacingMaxMm, jobs[bi].spacingMaxMm) }
    jobs.splice(bi, 1)
    previousAccess = undefined
    for (const cell of cells) occupied.add(cell)
    return true
  }
  try {
    for (let pass = 0; pass < maxMerges; pass++) {
      checkpoint()
      if (budget.targetCount && jobs.length <= budget.targetCount) break
      const physicalOccupied = new Set<number>()
      for (const job of jobs) for (const cell of physicalCells(coilFor(job))) physicalOccupied.add(cell)
      const choices: { a: number; b: number; reverseA: boolean; reverseB: boolean; distance: number }[] = []
      for (let a = 0; a < jobs.length; a++) for (let b = a + 1; b < jobs.length; b++) {
        checkpoint()
        if (!groupAllowed((jobs[a].sourceMask ?? 0) | (jobs[b].sourceMask ?? 0))) continue
        if (jobs[a].roomName !== jobs[b].roomName || grid.room[jobs[a].cells[0]] !== grid.room[jobs[b].cells[0]]) continue
        const loopM = drawingLengthMetres(geometryFor(coilFor(jobs[a])).length + geometryFor(coilFor(jobs[b])).length, scale)
        for (const reverseA of [false, true]) for (const reverseB of [false, true]) {
          const from = grid.point(reverseA ? jobs[a].cells[0] : jobs[a].cells.at(-1)!), to = grid.point(reverseB ? jobs[b].cells.at(-1)! : jobs[b].cells[0])
          const inlet = grid.point(reverseA ? jobs[a].cells.at(-1)! : jobs[a].cells[0]), outlet = grid.point(reverseB ? jobs[b].cells[0] : jobs[b].cells.at(-1)!)
          // Bound each orientation using its actual exposed ends, rather than
          // assuming that both manifold leads end at the first point of field A.
          // Allow the fillets to shorten the two new corners by at most 4 radii.
          const connectorM = Math.max(0, drawingLengthMetres(Math.hypot(from.x - to.x, from.y - to.y) - 4 * radius, scale))
          if (loopM + connectorM + leadMinimumM(inlet) + leadMinimumM(outlet) + limits.allowanceM > limits.maxCircuitLengthM * budgetFactor) continue
          choices.push({ a, b, reverseA, reverseB, distance: Math.abs(from.x - to.x) + Math.abs(from.y - to.y) })
        }
      }
      choices.sort((a, b) => variant === 1 ? b.distance - a.distance : a.distance - b.distance)
      const lengths = jobs.map((job) => drawingLengthMetres(geometryFor(coilFor(job)).length, scale))
      if (variant === 2) choices.sort((a, b) => lengths[b.a] + lengths[b.b] - lengths[a.a] - lengths[a.b] || a.distance - b.distance)
      if (variant === 3) choices.sort((a, b) => Math.max(lengths[b.a], lengths[b.b]) - Math.max(lengths[a.a], lengths[a.b]) || lengths[b.a] + lengths[b.b] - lengths[a.a] - lengths[a.b] || a.distance - b.distance)
      let merged = false
      if (settings.shareSmallRooms && budget.routes > 0) {
        const pitch = Math.round(drawingUnitsForMetres(settings.spacingMm / 1000, scale) / grid.step)
        const pairs = jobs.flatMap((_, ai) => jobs.flatMap((_, bi) => ai !== bi && groupAllowed((jobs[ai].sourceMask ?? 0) | (jobs[bi].sourceMask ?? 0)) && !jobs[ai].points && !jobs[bi].points && grid.room[jobs[ai].cells[0]] === grid.room[jobs[bi].cells[0]] ? [{ ai, bi }] : []))
        if (variant >= 2) pairs.sort((a, b) => lengths[b.ai] + lengths[b.bi] - lengths[a.ai] - lengths[a.bi])
        spliceSearch: for (const { ai, bi } of pairs) {
          const length = drawingLengthMetres(geometryFor(coilFor(jobs[ai])).length + geometryFor(coilFor(jobs[bi])).length, scale)
          const lead = leadMinimumM(grid.point(jobs[ai].cells[0])) + leadMinimumM(grid.point(jobs[ai].cells.at(-1)!))
          if (length + lead + limits.allowanceM > limits.maxCircuitLengthM * budgetFactor + 1) continue
          for (const cells of heatingSpliceCandidates(jobs[ai].cells, jobs[bi].cells, grid, pitch, radius / grid.step, checkpoint, Math.ceil(drawingUnitsForMetres(3, scale) / grid.step), jobs[bi].rectangular === true)) {
            checkpoint()
            if (acceptJoin(cells, ai, bi, true)) { merged = true; break spliceSearch }
          }
        }
      }
      if (merged) continue
      for (const choice of choices) {
        const a = choice.reverseA ? [...jobs[choice.a].cells].reverse() : jobs[choice.a].cells,
          b = choice.reverseB ? [...jobs[choice.b].cells].reverse() : jobs[choice.b].cells
        const mergeBlocked = new Set(sharedZone || settings.connectionMode === 'zone' ? physicalOccupied : occupied), reach = Math.ceil(radius / grid.step)
        for (const [j, job] of jobs.entries()) for (const endpoint of [0, 1]) {
          if ((j === choice.a && endpoint === (choice.reverseA ? 0 : 1)) || (j === choice.b && endpoint === (choice.reverseB ? 1 : 0))) continue
          const cells = job.cells, root = endpoint ? cells.at(-1)! : cells[0], direction = endpoint ? root - cells.at(-2)! : root - cells[1]
          for (let n = 1; n <= reach; n++) mergeBlocked.add(root + direction * n)
        }
        if (settings.connectionMode === 'zone') {
          const aPoints = jobs[choice.a].points ?? simplifyHeatingPath(jobs[choice.a].cells.map(grid.point))
          const bPoints = jobs[choice.b].points ?? simplifyHeatingPath(jobs[choice.b].cells.map(grid.point))
          const left = choice.reverseA ? [...aPoints].reverse() : aPoints, right = choice.reverseB ? [...bPoints].reverse() : bPoints
          const trimPairs = [[0, 0], [radius / 2, 0], [0, radius / 2], [radius / 2, radius / 2], [radius, 0], [0, radius], [radius, radius], [2 * radius, 0], [0, 2 * radius], [2 * radius, 2 * radius]]
          for (const [trimA, trimB] of trimPairs) {
            checkpoint()
            const p0 = left.at(-1)!, before = left.at(-2)!, q0 = right[0], after = right[1]
            const uLength = Math.hypot(p0.x - before.x, p0.y - before.y), vLength = Math.hypot(after.x - q0.x, after.y - q0.y)
            if (uLength - trimA < radius || vLength - trimB < radius) continue
            const u = { x: (p0.x - before.x) / uLength, y: (p0.y - before.y) / uLength }, v = { x: (after.x - q0.x) / vLength, y: (after.y - q0.y) / vLength }
            const p = { x: p0.x - u.x * trimA, y: p0.y - u.y * trimA }, q = { x: q0.x + v.x * trimB, y: q0.y + v.y * trimB }
            const along = (q.x - p.x) * u.x + (q.y - p.y) * u.y, dot = u.x * v.x + u.y * v.y, bridges: Point[][] = []
            if (dot > .999 && along > 0) for (const fraction of [.25, 1 / 3]) bridges.push([p, { x: p.x + u.x * along * fraction, y: p.y + u.y * along * fraction }, { x: q.x - v.x * along * fraction, y: q.y - v.y * along * fraction }, q])
            else if (dot < -.999) for (const extra of [radius, 2 * radius, 3 * radius]) {
              const reach = Math.max(0, along) + extra
              bridges.push([p, { x: p.x + u.x * reach, y: p.y + u.y * reach }, { x: q.x - v.x * (reach - along), y: q.y - v.y * (reach - along) }, q])
            }
            else if (Math.abs(dot) < .001) {
              const corner = Math.abs(u.x) > .5 ? { x: q.x, y: p.y } : { x: p.x, y: q.y }
              if ((corner.x - p.x) * u.x + (corner.y - p.y) * u.y >= 0 && (q.x - corner.x) * v.x + (q.y - corner.y) * v.y >= 0) bridges.push([p, corner, q])
            }
            for (const bridge of bridges) {
              const points = [...left.slice(0, -1), ...bridge, ...right.slice(1)].filter((point, i, all) => !i || i === all.length - 1 || Math.abs((point.x - all[i - 1].x) * (all[i + 1].y - point.y) - (point.y - all[i - 1].y) * (all[i + 1].x - point.x)) > 1e-7)
              const cells = [grid.index(points[0])]
              for (let i = 1; i < points.length; i++) {
                const p = points[i - 1], q = points[i], count = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / (grid.step / 2)))
                for (let n = 1; n <= count; n++) {
                  const end = grid.index({ x: p.x + (q.x - p.x) * n / count, y: p.y + (q.y - p.y) * n / count })
                  if (end < 0) break
                  let cell = cells.at(-1)!
                  while (cell % grid.width !== end % grid.width) { cell += Math.sign(end % grid.width - cell % grid.width); cells.push(cell) }
                  while (cell !== end) { cell += Math.sign(end - cell) * grid.width; cells.push(cell) }
                }
              }
              const continuous = jobs[choice.a].points || jobs[choice.b].points || points.some((point, i) => {
                const snapped = grid.point(grid.index(point))
                return Math.hypot(snapped.x - point.x, snapped.y - point.y) > 1e-6 || i > 0 && Math.abs(point.x - points[i - 1].x) > 1e-6 && Math.abs(point.y - points[i - 1].y) > 1e-6
              })
              if (acceptJoin(cells, choice.a, choice.b, true, continuous ? points : undefined)) { merged = true; break }
            }
            if (merged) break
          }
          if (merged) break
        }
        const bridges = function* () {
          const start = grid.point(a.at(-1)!), end = grid.point(b[0])
          for (const corner of sharedZone ? [{ x: end.x, y: start.y }, { x: start.x, y: end.y }] : []) {
            const vertices = [a.at(-1)!, grid.index(corner), b[0]], path = [vertices[0]]
            let valid = true
            for (const target of vertices.slice(1)) {
              const root = path.at(-1)!
              if (target === root) continue
              const step = root % grid.width === target % grid.width ? Math.sign(target - root) * grid.width : Math.sign(target - root)
              const count = (target - root) / step
              if (!Number.isInteger(count) || count < 0 || count > grid.wall.length) { valid = false; break }
              for (let n = 1; n <= count; n++) {
                const cell = root + step * n
                if (grid.room[cell] !== grid.room[a[0]] || grid.wall[cell] || grid.obstacle[cell] || (cell !== b[0] && mergeBlocked.has(cell))) { valid = false; break }
                path.push(cell)
              }
              if (!valid) break
            }
            if (valid) yield path
          }
          checkpoint()
          if (budget.routes <= 0) return
          budget.routes--
          const path = routeHeating(grid, a.at(-1)!, b[0], { roomId: grid.room[a[0]], occupied: mergeBlocked, radiusCells: Math.ceil(2 * radius / grid.step),
            startDirection: a.at(-1)! - a.at(-2)!, endDirection: b[1] - b[0], checkpoint })
          if (path) yield path
        }
        for (const connection of bridges()) {
          const cells = [...a, ...connection.slice(1), ...b.slice(1)]
          const points = jobs[choice.a].points || jobs[choice.b].points ? [
            ...(choice.reverseA ? [...(jobs[choice.a].points ?? simplifyHeatingPath(jobs[choice.a].cells.map(grid.point)))].reverse() : jobs[choice.a].points ?? simplifyHeatingPath(jobs[choice.a].cells.map(grid.point))).slice(0, -1),
            ...simplifyHeatingPath(connection.map(grid.point)),
            ...(choice.reverseB ? [...(jobs[choice.b].points ?? simplifyHeatingPath(jobs[choice.b].cells.map(grid.point)))].reverse() : jobs[choice.b].points ?? simplifyHeatingPath(jobs[choice.b].cells.map(grid.point))).slice(1)
          ] : undefined
          if (!acceptJoin(cells, choice.a, choice.b, false, points)) continue
          merged = true; break
        }
        if (merged) break
      }
      if (merged) continue
      // A fixed inlet can face away from the neighbouring field. Open a window
      // on the facing outer run before attempting a series connection; moving
      // it only after all merging was finished made viable joins unreachable.
      if ((sharedZone || settings.connectionMode === 'zone') && variant >= 2 && budget.routes > 0) {
        const pitch = Math.round(drawingUnitsForMetres(settings.spacingMm / 1000, scale) / grid.step)
        const pairs: { a: number; b: number; distance: number }[] = []
        const centre = (job: CircuitJob) => {
          const points = geometryFor(coilFor(job)).points
          return { x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length }
        }
        for (let a = 0; a < jobs.length; a++) for (let b = a + 1; b < jobs.length; b++) {
          if (!groupAllowed((jobs[a].sourceMask ?? 0) | (jobs[b].sourceMask ?? 0))) continue
          if (jobs[a].points || jobs[b].points || grid.room[jobs[a].cells[0]] !== grid.room[jobs[b].cells[0]]) continue
          const minimum = drawingLengthMetres(geometryFor(coilFor(jobs[a])).length + geometryFor(coilFor(jobs[b])).length, scale)
          const leastLead = (index: number) => Math.min(...geometryFor(coilFor(jobs[index])).points.map(leadMinimumM))
          if (minimum + leastLead(a) + leastLead(b) + limits.allowanceM > limits.maxCircuitLengthM * budgetFactor) continue
          const p = centre(jobs[a]), q = centre(jobs[b])
          pairs.push({ a, b, distance: Math.abs(p.x - q.x) + Math.abs(p.y - q.y) })
        }
        pairs.sort((a, b) => a.distance - b.distance)
        relocated: for (const pair of pairs.slice(0, 6)) {
          const variants = (index: number, toward: Point) => {
            const job = jobs[index]
            let rectangles = entryCache.get(job)
            if (!rectangles) { rectangles = heatingRectangleVariants(job, grid, settings, scale, checkpoint); entryCache.set(job, rectangles) }
            return [job.cells, ...rectangles, ...Array.from(heatingReopenCandidates(job.cells, grid, pitch, radius / grid.step, toward)).slice(0, 2)]
              .flatMap((cells) => [cells, [...cells].reverse()])
          }
          const as = variants(pair.a, centre(jobs[pair.b])), bs = variants(pair.b, centre(jobs[pair.a]))
          const options = as.flatMap((a) => bs.map((b) => ({ a, b, distance: Math.abs(grid.point(a.at(-1)!).x - grid.point(b[0]).x) + Math.abs(grid.point(a.at(-1)!).y - grid.point(b[0]).y) })))
            .sort((a, b) => a.distance - b.distance)
          for (const { a, b, distance } of options.slice(0, 24)) {
            checkpoint()
            const lengths = drawingLengthMetres(geometryFor(shape(a)).length + geometryFor(shape(b)).length + Math.max(0, distance - 4 * radius), scale)
            if (lengths + leadMinimumM(grid.point(a[0])) + leadMinimumM(grid.point(b.at(-1)!)) + limits.allowanceM > limits.maxCircuitLengthM * budgetFactor) continue
            const blocked = new Set<number>()
            for (let index = 0; index < jobs.length; index++) if (index !== pair.a && index !== pair.b) for (const cell of physicalCells(coilFor(jobs[index]))) blocked.add(cell)
            for (const cells of [a, b]) for (const cell of physicalCells(shape(cells))) blocked.add(cell)
            if (--budget.routes < 0) break relocated
            const bridge = routeHeating(grid, a.at(-1)!, b[0], { roomId: grid.room[a[0]], occupied: blocked,
              radiusCells: Math.ceil(2 * radius / grid.step), startDirection: a.at(-1)! - a.at(-2)!, endDirection: b[1] - b[0], checkpoint })
            if (!bridge) continue
            if (acceptJoin([...a, ...bridge.slice(1, -1), ...b], pair.a, pair.b, true)) { merged = true; break relocated }
          }
        }
      }
      if (merged) continue
      if (!merged) break
    }
    return true
  } catch (error) {
    if (error === roomTimeout) return false
    throw error
  }
}

/** Reserve small connector fields before larger neighbours consume them. Nested
 * reservations preserve a useful join while allowing its next neighbour in. */
const regroupHeatingFields = (grid: HeatingGrid, raw: CircuitJob[], initial: CircuitJob[], settings: AutomaticHeatingSettings,
  scale: DrawingScale, position: Point, factor: number, variant: number, budget: HeatingWorkBudget) => {
  const target = budget.targetCount!
  let best = initial, finished = false
  type Node = { bans: Set<number>; required: Set<number>; count: number; distance: number; size: number; depth: number; kind: number }
  const queue: Node[] = [], seen = new Set<string>()
  const box = (job: CircuitJob) => {
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
    for (const p of job.points ?? job.cells.map(grid.point)) { x = Math.min(x, p.x); y = Math.min(y, p.y); right = Math.max(right, p.x); bottom = Math.max(bottom, p.y) }
    return { x, y, right, bottom }
  }
  const length = (job: CircuitJob) => {
    const points = job.points ?? job.cells.map(grid.point)
    return points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0)
  }
  const pitch = drawingUnitsForMetres(settings.spacingMm / 1000, scale)
  const smallLimit = drawingUnitsForMetres(heatingDesignLimits(settings.diameterMm, settings.design).maxCircuitLengthM * .35, scale)
  const add = (node: Node) => {
    const signature = `${[...node.required].sort((a, b) => a - b).join(',')};${[...node.bans].sort((a, b) => a - b).join(',')}`
    if (!seen.has(signature)) { seen.add(signature); queue.push(node) }
  }
  const enqueue = (jobs: CircuitJob[], bans: Set<number>, required: Set<number>, depth: number) => {
    const small = jobs.filter((job) => job.sourceMask && length(job) < smallLimit)
    for (const connector of small) {
      const a = box(connector), mask = connector.sourceMask!
      for (const neighbour of raw) {
        const bit = neighbour.sourceMask!
        if (mask & bit) continue
        const group = mask | bit
        // Only disjoint or nested reservations can be fulfilled in a merge tree.
        if ([...required].some((old) => (old & group) && (old & group) !== old && (old & group) !== group)) continue
        const b = box(neighbour), gap = Math.hypot(Math.max(0, a.x - b.right, b.x - a.right), Math.max(0, a.y - b.bottom, b.y - a.bottom))
        const next = new Set(required); next.add(group)
        add({ bans, required: next, count: jobs.length, distance: Math.round(gap / pitch), size: -length(neighbour), depth: depth + 1, kind: 0 })
      }
    }
    const singles = small.map(box)
    for (const job of jobs) {
      const mask = job.sourceMask ?? 0
      if (!mask || !(mask & (mask - 1)) || bans.has(mask) || required.has(mask)) continue
      const next = new Set(bans); next.add(mask)
      const b = box(job), distance = singles.length ? Math.min(...singles.map((a) => Math.max(0, a.x - b.right, b.x - a.right) + Math.max(0, a.y - b.bottom, b.y - a.bottom))) / pitch : 0
      add({ bans: next, required, count: jobs.length, distance, size: 0, depth: depth + 1, kind: 1 })
    }
    queue.sort((a, b) => a.kind - b.kind || a.count - b.count || b.depth - a.depth || a.distance - b.distance || a.size - b.size)
    if (queue.length > 16) queue.length = 16
  }
  enqueue(initial, new Set(), new Set(budget.requiredGroups), 0)
  for (let run = 0; queue.length && run < 10; run++) {
    checkHeatingDeadline(budget)
    if (budget.roomDeadline !== undefined && Date.now() >= budget.roomDeadline) break
    const node = queue.shift()!, jobs = raw.map((job) => ({ ...job })), occupied = new Set(jobs.flatMap((job) => job.cells))
    const child = { ...budget, forbiddenGroups: node.bans, requiredGroups: node.required, routes: 600 }
    const done = mergeHeatingJobs(grid, jobs, occupied, settings, scale, position, factor, variant, child)
    if (jobs.length < best.length) { best = jobs; finished = done }
    if (jobs.length <= target) return { jobs, finished: true }
    enqueue(jobs, node.bans, node.required, node.depth)
  }
  return { jobs: best, finished }
}

/** Plan complete circuits before checking manifold capacity. Temporary leg fields
 * are allowed to exceed that capacity: several can belong to one circuit. */
export const planHeatingCircuits = (grid: HeatingGrid, settings: AutomaticHeatingSettings, scale: DrawingScale, position: Point,
  { lengthPass = 0, mergeVariant = 0, budget = { routes: 600 } as HeatingWorkBudget, reservedForCoils = [] as readonly number[] } = {}) => {
  if (!grid.rooms.length) return { jobs: [] as CircuitJob[], occupied: new Set<number>(), initialFieldCount: 0, combiningFinished: true }
  const nativeRoom = grid.room, nativeRoomAreas = new Map(grid.rooms.map((room) => [room.id, room.cells.filter((c) => !grid.obstacle[c]).length * (grid.step * scale / 8000) ** 2]))
  let fieldGrid = reservedForCoils.length ? { ...grid, obstacle: grid.obstacle.slice() } : grid
  const sourceRoom = heatingSourceRoom(grid, position)
  const unheated = new Set(settings.heatSourceRoom === false ? sourceRoom?.cells ?? [] : [])
  if (budget.focusCells) for (const room of grid.rooms) for (const cell of room.cells) if (!budget.focusCells.has(cell)) unheated.add(cell)
  if (unheated.size) {
    fieldGrid = { ...fieldGrid, loopObstacle: fieldGrid.loopObstacle.slice() }
    for (const cell of unheated) fieldGrid.loopObstacle[cell] = 1
  }
  for (const cell of reservedForCoils) fieldGrid.obstacle[cell] = 1
  const nativeFloor = { ...grid, rooms: grid.rooms.map((room) => ({ ...room, cells: room.cells.filter((cell) => !unheated.has(cell)) })) }
  if (!nativeFloor.rooms.some((room) => room.cells.length)) return { jobs: [] as CircuitJob[], occupied: new Set<number>(), initialFieldCount: 0, combiningFinished: true }
  if (budget.routes <= 0 && budget.sourceScene && !budget.preserved?.length && !budget.roomTargets)
    throw new Error('De planner kon de deelvlakken nog niet volledig tot kringen samenvoegen. Er is nog geen definitief aantal kringen bepaald.')
  const preferMeanderRoomKeys = mergeVariant >= 4 ? [...budget.patternFallbackRooms ?? []] : []
  const attempt = lengthPass * 8 + mergeVariant + 1
  // Re-spacing one circuit may use only its own pair of ports, even on
  // a mostly empty manifold. Locked circuits also consume capacity.
  const fixed = new Set(budget.preserved?.map((p) => p.heating?.circuitId) ?? [])
  const available = budget.reflowCircuit?.length ? 1 : (settings.capacity ?? 12) - fixed.size
  const counts = { ...settings.roomCircuitCounts }
  for (const key of Object.keys(counts)) {
    if (budget.reflowCircuit?.length) { delete counts[key]; continue }
    const locked = budget.preserved?.filter(p => p.heating?.pipeRole === 'loop' && p.heating.roomKey === key).length ?? 0
    counts[key] -= locked
    if (counts[key] < 1 && grid.rooms.some(room => heatingRoomKey(room) === key))
      throw new Error('Maak eerst de vastgezette kringen in deze ruimte los.')
  }
  if (budget.sourceScene) {
    const original = grid
    let shared = settings.shareSmallRooms ? shareSmallHeatingRooms(fieldGrid, budget.sourceScene, scale, settings.diameterMm, () => checkHeatingDeadline(budget), unheated) : fieldGrid
    budget.reserveAccess = true
    if (!budget.roomTargets) {
      const limits = heatingDesignLimits(settings.diameterMm, settings.design)
      const allocation = allocateHeatingCircuits(shared, position, available, settings.spacingMm, settings.edgeMm ?? 100, scale, settings.preferredCircuitLengthM ?? limits.maxCircuitLengthM, limits.allowanceM, unheated, counts)
      if (!allocation.targets.size) {
        const groups = shared.rooms.filter((room) => room.cells.some((cell) => !unheated.has(cell) && !shared.obstacle[cell] && !shared.loopObstacle[cell])).length
        if (groups > available)
          throw new Error(`De verdeler heeft ${settings.capacity ?? 12} aansluitingen, waarvan ${fixed.size} vastgezet zijn. De ${groups} afzonderlijke leggebieden passen niet in de resterende aansluitingen.`)
      }
      budget.roomTargets = allocation.targets; budget.suggestedMaxM = allocation.suggestedMaxM
      // Prove the first allocation with actual approaches before doing a
      // combinatorial search over layouts that may never need to be built.
      budget.tryAllocatedCounts = allocation.targets.size > 0
    }
    budget.allocationBaseTargets ??= new Map(budget.roomTargets)
    const feedSources = budget.feedSources ?? budget.connectionZone?.stubs
    const wallCells = heatingPermittedWalls(budget)
    const key = JSON.stringify([[...budget.roomTargets], budget.accessTargets]), reservations = heatingFeedReservations.get(budget) ?? []
    const cached = reservations.find((entry) => entry.key === key && entry.wallCells === wallCells)
    if (feedSources && cached) {
      reservations.splice(reservations.indexOf(cached), 1); reservations.push(cached)
      shared = { ...cached.grid, obstacle: shared.obstacle }
      const circuits = (shared.feedPaths?.length ?? 0) / 2
      budget.onProgress?.({ phase: 'feeds', circuits, completedCircuits: circuits, attempt })
    } else {
      shared = reserveHeatingAccess(shared, grid.obstacle, budget.sourceScene, position, scale, settings.diameterMm, settings.capacity ?? 12, heatingDesignLimits(settings.diameterMm, settings.design).minBendRadiusMm, () => checkHeatingDeadline(budget), {
        original, targets: budget.roomTargets, spacingMm: settings.spacingMm, accessTargets: budget.accessTargets, origin: position })
      if (feedSources) {
        const feeds = reserveHeatingFeedPairs({ ...shared, obstacle: grid.obstacle }, original, feedSources, budget.connectionZone?.interior ?? [], budget.roomTargets, unheated,
          scale, settings.diameterMm, heatingDesignLimits(settings.diameterMm, settings.design).minBendRadiusMm, settings.spacingMm,
          wallCells ?? new Set(), () => checkHeatingDeadline(budget),
          (done, total) => budget.onProgress?.({ phase: 'feeds', circuits: total / 2, completedCircuits: Math.floor(done / 2), attempt }))
        shared = { ...feeds, obstacle: shared.obstacle }
        reservations.push({ key, grid: shared, wallCells })
        if (reservations.length > 2) reservations.shift()
        heatingFeedReservations.set(budget, reservations)
      }
    }
    // Reserved guide lanes are an upper estimate, not a minimum connection
    // length. Loose zone ends may stop anywhere on its actual free floor.
    // Keep that lower-bound distance; measured routed leads refine it later.
    if (shared.feedDistances && settings.connectionMode !== 'zone') budget.leadDistances = shared.feedDistances
    budget.onFeedReservations?.(shared, nativeFloor, budget.roomTargets)
    grid = { ...shared, obstacle: grid.obstacle }

    fieldGrid = shared
  }
  budget.onProgress?.({ phase: 'circuits', attempt })
  if (budget.sourceScene && budget.roomTargets) {
    const fixedCounts = budget.areaTargetsFixed || budget.tryAllocatedCounts
    const partitionKey = JSON.stringify([settings, [...budget.roomTargets!], fixedCounts, budget.failedAllocatedCount, budget.allocationVariant ?? 0,
      [...budget.entryVariants ?? []], budget.measuredLeads])
    const fieldKey = () => JSON.stringify([partitionKey, [...budget.fieldEntryVariants ?? []]])
    const key = fieldKey()
    const cached = heatingAreaFieldsCache.get(budget)
    // A failed lead can usually use another entrance of the very same field.
    // Let the doorway selector test that entrance before repartitioning the room.
    const localRetry = settings.connectionMode === 'zone' && budget.pendingEntryKeys?.size &&
      cached?.partitionKey === partitionKey && cached.selection.completed &&
      [...budget.pendingEntryKeys].every((entry) => cached.selection.completed!.jobs.some((job) => job.entryKey === entry && job.entryArea))
    let fieldProgress: { roomName?: string; completedRooms?: number; rooms?: number } = {}
    const reportFields = () => budget.onProgress?.({ phase: 'circuits', attempt, ...fieldProgress, routeAttempts: heatingFieldSearches.get(budget)?.count ?? 0 })
    const result = cached && (cached.key === key || localRetry) && cached.corridor === fieldGrid.feedCorridor ? cached.result : buildHeatingAreaFields(fieldGrid, budget.sourceScene, { ...settings, preferSpiral: true }, scale, position, {
      fieldEntryVariants: budget.fieldEntryVariants, measuredLeads: budget.measuredLeads, allocationVariant: budget.allocationVariant, entryVariants: budget.entryVariants, targets: budget.roomTargets, omitted: unheated, leads: budget.leadDistances,
      nativeGrid: nativeFloor, capacity: available, fixedCounts, skipCount: budget.failedAllocatedCount, roomCircuitCounts: counts,
      // Separate rooms can still have multiple pieces around fixtures or
      // transit pipes. The group boundary already prevents cross-room joins.
      onParts: budget.onAreaParts, reserveFeeds: true, allowPatchJoining: true,
      onRejectedPart: budget.onFieldRejection,
      preferredMaxM: settings.preferredCircuitLengthM ?? heatingDesignLimits(settings.diameterMm, settings.design).maxCircuitLengthM,
      checkpoint: () => checkHeatingDeadline(budget),
      onFieldSearch: (join, route) => {
        let progress = heatingFieldSearches.get(budget)
        if (!progress) { progress = { count: 0, joins: new Map() }; heatingFieldSearches.set(budget, progress) }
        let routes = progress.joins.get(join)
        if (!routes) {
          routes = new Set(); progress.joins.set(join, routes)
        }
        if (!routes.has(route)) { routes.add(route); progress.count++; reportFields() }
      },
      onRoom: (roomName, completedRooms, rooms) => { fieldProgress = { roomName, completedRooms, rooms }; reportFields() }
    })
    budget.failedAllocatedCount = undefined
    if (result.failedRoom) {
      const room = fieldGrid.rooms.find((room) => room.name === result.failedRoom)
      const missing = settings.requireSpiral ? 'geen geldig slakkenhuis gevonden met deze kringindeling' : 'geen geldig doorlopend legvlak gevonden'
      throw new HeatingFieldAllocationFailure(`${result.failedRoom}: ${missing}. ${result.failureDetail ?? ''}`.trim(),
        result.failedRoomKey ?? (room ? heatingRoomKey(room) : undefined), fixedCounts && Boolean(result.failureDetail))
    }
    if (!fixedCounts) budget.allocationAlternatives = result.allocationAlternatives ?? 1
    const selection = cached?.result === result ? cached.selection : {}
    heatingAreaFieldsCache.set(budget, { key, partitionKey, corridor: fieldGrid.feedCorridor, result, selection })
    // A changed allocation rebuilds the feed corridor before it is routed.
    // Defer entrance searches until that final corridor is available.
    const sameAllocation = fixedCounts || !result.targets ||
      (result.targets.size === budget.roomTargets.size &&
        [...result.targets].every(([room, count]) => budget.roomTargets!.get(room) === count))
    let jobs: HeatingSpiralField[]
    try {
      jobs = sameAllocation && settings.connectionMode === 'zone' && budget.connectionZone
        ? selectHeatingDoorEntries(localRetry && cached?.result === result ? selection.completed!.jobs : result.jobs, nativeFloor, budget.sourceScene, position, settings, scale,
          { cache: selection, variants: budget.fieldEntryVariants ??= new Map(), sourceRadiusMm: Math.max(500, budget.connectionZone.radiusMm),
            wallCells: heatingPermittedWalls(budget), checkpoint: () => checkHeatingDeadline(budget) })
        : result.jobs
    } catch (error) {
      if (error instanceof HeatingPlanningPaused)
        heatingAreaFieldsCache.set(budget, { key: fieldKey(), partitionKey, corridor: fieldGrid.feedCorridor, result, selection })
      throw error
    }
    // The selected variants change entrances within these same partitions.
    // Keep the fields under the resulting key when the connection work pauses.
    heatingAreaFieldsCache.set(budget, { key: fieldKey(), partitionKey, corridor: fieldGrid.feedCorridor, result, selection })
    return { jobs: jobs.map((job) => ({ ...job })), occupied: new Set(jobs.flatMap((job) => job.cells)), initialFieldCount: jobs.length, combiningFinished: true }
  }
  const rooms = [...grid.rooms].sort((a, b) => {
    const distance = (r: typeof a) => { const p = grid.point(r.minY * grid.width + r.minX), q = grid.point(r.maxY * grid.width + r.maxX); return Math.abs((p.x + q.x) / 2 - position.x) + Math.abs((p.y + q.y) / 2 - position.y) }
    return distance(b) - distance(a)
  })
  const combined: CircuitJob[] = [], occupied = new Set<number>()
  let initialFieldCount = 0, combiningFinished = true, completedRooms = 0
  const limits = heatingDesignLimits(settings.diameterMm, settings.design), radius = drawingUnitsForMetres(limits.minBendRadiusMm / 1000, scale)
  // Independent rooms need one coherent entrance variant, not independently
  // sorted alternatives that keep reproducing the same obstructed bundle.
  // Shared, irregular zones benefit from the more expensive local packing pool.
  if (!grid.rooms.some((room) => (room.members?.length ?? 0) > 1)) {
    const variant = (mergeVariant % 2 ? 4 : 0) + Math.floor(mergeVariant / 2)
    const fields = buildHeatingSpiralFields(fieldGrid, { ...settings, pairedEntries: budget.pairedEntries, leadAllowances: budget.leadAllowances, leadDistances: budget.leadDistances, leadStubMm: limits.minBendRadiusMm, entryGroups: budget.roomTargets, connectionBounds: budget.connectionZone?.bounds, preferMeanderRoomKeys, loopBudgetByRoom: budget.loopFactors, reserveAccess: budget.reserveAccess }, scale, position, Math.pow(.75, lengthPass), variant, () => checkHeatingDeadline(budget))
    if (budget.connectionZone) {
      orientHeatingFields(fieldGrid, fields.jobs, budget.connectionZone.stubs.map((stub) => stub.at(-1)!), settings.diameterMm, limits.minBendRadiusMm, scale, () => checkHeatingDeadline(budget), heatingPermittedWalls(budget))
      fields.occupied.clear(); for (const field of fields.jobs) for (const cell of field.cells) fields.occupied.add(cell)
    }
    initialFieldCount = fields.jobs.length
    for (const jobs of roomsFarthestFirst(grid, fields.jobs, position)) {
      const routes = Math.min(600, Math.max(80, jobs.length * 32)), roomBudget = { ...budget, routes: budget.routes > 0 ? routes : 0,
        roomDeadline: Date.now() + (budget.roomTimeMs ?? 2500), onProgress: () => budget.onProgress?.({ phase: 'circuits', attempt, rooms: rooms.length, completedRooms, roomName: jobs[0].roomName, remainingFields: jobs.length }) }
      budget.onProgress?.({ phase: 'circuits', attempt, rooms: rooms.length, completedRooms, roomName: jobs[0].roomName })
      const mergeOrder = initialFieldCount > MAX_HEATING_CIRCUITS ? (mergeVariant < 4 ? 0 : 1) : (mergeVariant < 4 ? 1 : 0)
      // Rewind the whole rectangular ring instead of trying to splice
      // four disconnected strips through the appliance in the middle.
      const room = rooms.find(r => heatingRoomKey(r) === jobs[0].roomKey)
      if (room && jobs.length > 1 && roomBudget.routes && Date.now() < roomBudget.roomDeadline &&
        room.cells.length === (room.maxX-room.minX+1)*(room.maxY-room.minY+1)) {
        const blocked = room.cells.filter(c => fieldGrid.obstacle[c])
        const pitch = settings.spacingMm * 8 / scale
        const box = (cells: number[], inset: number) => {
          let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
          for (const cell of cells) {
            const { x, y } = grid.point(cell)
            left = Math.min(left,x); top = Math.min(top,y); right = Math.max(right,x); bottom = Math.max(bottom,y)
          }
          return { x:left+inset, y:top+inset, width:right-left-2*inset, height:bottom-top-2*inset }
        }
        if (blocked.length) {
          const outer = box(room.cells,(settings.edgeMm ?? 100)*8/scale)
          const hole = box(blocked,-pitch/3)
          const points = annularHeatingSpiral(outer,hole,pitch,radius,settings.diameterMm*8/scale)
          if (points) {
            const pipe = createHeatingPipe('ring',openHeatingTurns(points,radius,settings.diameterMm*8/scale),
              { ...heatingDefaults('pipe',scale), ...settings, automatic:true, circuitId:'ring',pipeRole:'loop' })
            const geo = heatingPipeGeometry(pipe), cells = rasterHeatingPieces(grid, geo.pieces)
            const lead = Math.hypot(position.x-points[0].x,position.y-points[0].y)*2
            const measured = measureHeatingCoverage({...grid,rooms:[room]},[pipe],scale,settings.spacingMm,settings.edgeMm)
            const coverage = measured.coverage.rooms[0]
            if (coverage.gapM2 <= coverage.eligibleM2*.02 && cells.every(c=>grid.room[c]===room.id && !fieldGrid.obstacle[c]) &&
              drawingLengthMetres(geo.length+lead,scale)+limits.allowanceM <= limits.maxCircuitLengthM &&
              !checkHeatingPlan([pipe],[],settings.design,[],{strictTubeClearance:true}).errors) {
              const spacing = measured.spacingByCircuit.get('ring')
              jobs.splice(0,jobs.length,{roomKey:heatingRoomKey(room),roomName:room.name,points,cells,pattern:'spiral',
                spacingMinMm:spacing?.min ?? settings.spacingMm, spacingMaxMm:spacing?.max ?? settings.spacingMm,
                areaM2:jobs.reduce((sum,j)=>sum+j.areaM2,0)})
            }
          }
        }
      }
      const finished = roomBudget.routes > 0 ? mergeHeatingJobs(fieldGrid, jobs, fields.occupied, settings, scale, position,
        Math.pow(.85, lengthPass) * (budget.loopFactors?.[jobs[0].roomKey ?? jobs[0].roomName] ?? 1), mergeOrder, roomBudget) : false
      combiningFinished &&= finished
      combined.push(...jobs); completedRooms++
      budget.onProgress?.({ phase: 'circuits', attempt, rooms: rooms.length, completedRooms, roomName: jobs[0].roomName })
    }
    for (const job of combined) for (const cell of job.cells) occupied.add(cell)
    return { jobs: combined, occupied, initialFieldCount, combiningFinished }
  }
  if (!budget.roomTargets) {
    const allocation = allocateHeatingCircuits(fieldGrid, position, available, settings.spacingMm, settings.edgeMm ?? 100, scale, settings.preferredCircuitLengthM ?? limits.maxCircuitLengthM, limits.allowanceM, unheated)
    budget.roomTargets = allocation.targets; budget.suggestedMaxM = allocation.suggestedMaxM
  }
  const pool = budget.roomCandidates ??= new Map()
  const compare = (a: RoomProposal, b: RoomProposal) => {
    for (let i = 0; i < a.score.length; i++) if (Math.abs(a.score[i] - b.score[i]) > 1e-7) return a.score[i] - b.score[i]
    return 0
  }
  for (const room of rooms) {
    checkHeatingDeadline(budget)
    const targetCount = budget.roomTargets.get(heatingRoomKey(room))
    const key = `${room.id}:${lengthPass}:${budget.reserveAccess ? 1 : 0}:${budget.loopFactors?.[heatingRoomKey(room)] ?? 1}:${preferMeanderRoomKeys.includes(heatingRoomKey(room)) ? 1 : 0}:${budget.leadAllowances?.[heatingRoomKey(room)] ?? 0}`
    let candidates = pool.get(key)
    const roomStart = Date.now(), duration = budget.roomTimeMs ?? ((room.members?.length ?? 0) > 1 ? 10000 : budget.connectionZone ? 4000 : 2500)
    const report = (fields = 0, remaining = fields, routeAttempts = 0) => budget.onProgress?.({ phase: 'circuits', attempt, fields, circuits: combined.length,
      rooms: rooms.length, completedRooms, roomName: room.name, remainingFields: remaining, routeAttempts })
    report()
    if (!candidates) {
      candidates = []
      for (let alternative = 0; alternative < (duration <= 0 || budget.routes <= 0 ? 1 : 8); alternative++) {
        if (alternative && Date.now() - roomStart >= duration) break
        const roomGrid = { ...fieldGrid, rooms: [room] }
        let result = buildHeatingSpiralFields(roomGrid, { ...settings, pairedEntries: budget.pairedEntries, leadAllowances: budget.leadAllowances, leadDistances: budget.leadDistances, leadStubMm: limits.minBendRadiusMm, entryGroups: budget.roomTargets, connectionBounds: budget.connectionZone?.bounds, balanceLoads: true, nativeRoom, nativeRoomAreas, preferMeanderRoomKeys, deferCoverage: true, loopBudgetByRoom: budget.loopFactors, reserveAccess: budget.reserveAccess }, scale, position,
          Math.pow(.75, lengthPass) * [1, .75, .5, .35][Math.floor(alternative / 2)], (alternative % 2 ? 4 : 0) + Math.floor(alternative / 2), () => checkHeatingDeadline(budget))
        if (targetCount && result.jobs.length < targetCount) result = buildHeatingSpiralFields(roomGrid,
          { ...settings, pairedEntries: budget.pairedEntries, leadAllowances: budget.leadAllowances, leadDistances: budget.leadDistances, leadStubMm: limits.minBendRadiusMm, entryGroups: budget.roomTargets, connectionBounds: budget.connectionZone?.bounds, balanceLoads: true, nativeRoom, nativeRoomAreas, preferMeanderRoomKeys, deferCoverage: true, loopBudgetByRoom: budget.loopFactors, reserveAccess: budget.reserveAccess }, scale, position,
          Math.pow(.75, lengthPass) * result.jobs.length / targetCount * .95, (alternative % 2 ? 4 : 0) + Math.floor(alternative / 2), () => checkHeatingDeadline(budget))
        const fields = result.jobs, initialFields = fields.length, routes = Math.min(600, Math.max(80, fields.length * 32))
        if (budget.connectionZone) {
          orientHeatingFields(roomGrid, fields, budget.connectionZone.stubs.map((stub) => stub.at(-1)!), settings.diameterMm, limits.minBendRadiusMm, scale, () => checkHeatingDeadline(budget), heatingPermittedWalls(budget))
          result.occupied.clear(); for (const field of fields) for (const cell of field.cells) result.occupied.add(cell)
        }
        const roomBudget: HeatingWorkBudget = { pairedEntries: budget.pairedEntries, nativeRoom, nativeRoomAreas, leadAllowanceM: budget.leadAllowances?.[heatingRoomKey(room)] ?? 0, leadDistances: budget.leadDistances, internalWallCells: budget.internalWallCells, wallPassage: budget.wallPassage, connectionZone: budget.connectionZone, targetCount, routes: budget.routes > 0 && duration > 0 ? routes : 0, deadline: budget.deadline,
          roomDeadline: roomStart + Math.max(0, duration),
          onProgress: () => report(initialFields, fields.length, routes - roomBudget.routes) }
        const roomKeys = new Set(room.members?.map((member) => member.key) ?? [heatingRoomKey(room)])
        const floor = { ...nativeFloor, rooms: nativeFloor.rooms.filter((room) => roomKeys.has(heatingRoomKey(room))) }
        pruneRedundantHeatingFields(floor, fields, settings, scale, () => checkHeatingDeadline(budget))
        deferHeatingFeedRemnants(roomGrid, fields, settings.spacingMm, scale, () => checkHeatingDeadline(budget))
        if (fields.length <= 24) fields.forEach((job, i) => { job.sourceMask = 1 << i })
        const packingGroups = new Map<string, number>()
        for (const job of fields) if (job.packingGroup && job.sourceMask) packingGroups.set(job.packingGroup, (packingGroups.get(job.packingGroup) ?? 0) | job.sourceMask)
        roomBudget.requiredGroups = new Set([...packingGroups.values()].filter((mask) => (mask & (mask - 1)) !== 0))
        const originalFields = fields.map((job) => ({ ...job }))
        let finished = roomBudget.routes > 0 ? mergeHeatingJobs(roomGrid, fields, result.occupied, settings, scale, position,
          Math.pow(.85, lengthPass) * (budget.loopFactors?.[heatingRoomKey(room)] ?? 1), alternative % 4, roomBudget) : false
        pruneRedundantHeatingFields(floor, fields, settings, scale, () => checkHeatingDeadline(budget))
        if (targetCount && fields.length <= targetCount) finished = true
        if ((room.members?.length ?? 0) > 1 && targetCount && fields.length > targetCount && fields.length <= 24) {
          const packed = regroupHeatingFields(roomGrid, originalFields, fields, settings, scale, position,
            Math.pow(.85, lengthPass) * (budget.loopFactors?.[heatingRoomKey(room)] ?? 1), alternative % 4, roomBudget)
          if (packed.jobs.length < fields.length) { fields.splice(0, fields.length, ...packed.jobs); finished = packed.finished }
        }
        pruneRedundantHeatingFields(floor, fields, settings, scale, () => checkHeatingDeadline(budget))
        const pipes = fields.map((field, i) => createHeatingPipe(`room-${room.id}-${i}`, openHeatingTurns(field.points ?? simplifyHeatingPath(field.cells.map(grid.point)), radius, drawingUnitsForMetres(settings.diameterMm / 1000, scale)),
          { ...heatingDefaults('pipe', scale), ...settings, automatic: true, pipeRole: 'loop', circuitId: `field-${i}` }))
        const coverage = measureHeatingCoverage({ ...roomGrid, rooms: [{ ...room, cells: room.cells.filter((cell) => !unheated.has(cell) && !roomGrid.loopObstacle[cell]) }] }, pipes, scale, settings.spacingMm, settings.edgeMm, () => checkHeatingDeadline(budget), false).coverage.rooms[0]
        const lengths = pipes.map((pipe) => drawingLengthMetres(heatingPipeGeometry(pipe).length, scale))
        const body = automaticManifoldSize(settings.capacity ?? 12, scale, grid.step)
        const region = budget.connectionZone?.bounds
        const lead = (p: Point) => budget.leadDistances ? (() => {
          const cell = grid.index(p), distance = cell >= 0 ? budget.leadDistances[cell] : -1
          return distance < 0 ? Infinity : drawingLengthMetres(distance * grid.step, scale) + limits.minBendRadiusMm / 1000 + (roomBudget.leadAllowanceM ?? 0) / 2
        })() : drawingLengthMetres(region
          ? Math.max(0, region.x - p.x, p.x - region.x - region.width) + Math.max(0, region.y - p.y, p.y - region.y - region.height)
          : Math.abs(p.y - position.y - (settings.manifoldSide === 'top' ? 0 : body.height)) + Math.max(0, position.x - p.x, p.x - position.x - body.width), scale)
        const totals = pipes.map((pipe, i) => { const p = heatingPipeGeometry(pipe).points; return lengths[i] + lead(p[0]) + lead(p.at(-1)!) + limits.allowanceM })
        const mean = totals.reduce((a, b) => a + b, 0) / Math.max(1, totals.length)
        const proposal: RoomProposal = { jobs: fields.map((field) => ({ ...field })), initialFields, finished,
          score: [targetCount ? Math.abs(fields.length - targetCount) * 100 + (fields.length < targetCount ? 1000 : 0) : fields.length || (coverage.eligibleM2 > .1 ? 1000 : 0), coverage.eligibleM2 && coverage.gapM2 / coverage.eligibleM2 > .05 ? 1 + coverage.gapM2 : 0, Math.max(0, ...totals), totals.reduce((sum, n) => sum + (n - mean) ** 2, 0), coverage.gapM2, lengths.reduce((a, b) => a + b, 0)] }
        if (!candidates.some((candidate) => layoutKey(candidate.jobs) === layoutKey(proposal.jobs))) candidates.push(proposal)
        candidates.sort(compare)
        if (candidates.length > 3) candidates.length = 3
        const target = Math.max(1, Math.ceil(coverage.eligibleM2 / (settings.spacingMm / 1000) / Math.max(10, limits.maxCircuitLengthM - limits.allowanceM - 5)))
        if (fields.length <= target && Math.max(0, ...totals) <= limits.maxCircuitLengthM - 3 && coverage.gapM2 <= Math.max(.05, coverage.eligibleM2 * .02)) break
      }
      pool.set(key, candidates)
    }
    const selected = candidates[Math.min(Math.floor(mergeVariant / 3), candidates.length - 1)]
    combined.push(...selected.jobs.map((job) => ({ ...job })))
    initialFieldCount += selected.initialFields
    combiningFinished &&= selected.finished
    for (const job of selected.jobs) for (const cell of job.cells) occupied.add(cell)
    completedRooms++; report(selected.initialFields, selected.jobs.length)
  }
  return { jobs: combined, occupied, initialFieldCount, combiningFinished }
}

export type AutomaticHeatingResult = { shapes: RectShape[]; rows: HeatingScheduleRow[]; tableOnSeparatePage: boolean; wallCrossings: number; manifoldShiftMm?: number }
type HeatingRetry = { lengthPass: number; mergeVariant: number }

/** Extra capacity is available during allocation; it is not held back until
 * after accepting long circuits. Saved base values prevent growth on reload. */
export const heatingPlanningSettings = (settings: AutomaticHeatingSettings, canExpand = true): AutomaticHeatingSettings => {
  const preferredCapacity = settings.preferredCapacity ?? settings.capacity ?? DEFAULT_HEATING_CAPACITY
  const preferredCircuitLengthM = settings.preferredCircuitLengthM ?? settings.design?.maxCircuitLengthM ?? 100
  if (!Number.isInteger(preferredCapacity) || preferredCapacity < 1 || preferredCapacity > MAX_HEATING_CIRCUITS ||
    settings.capacity !== undefined && (!Number.isInteger(settings.capacity) || settings.capacity < 1 || settings.capacity > MAX_HEATING_CIRCUITS)) {
    throw new Error('Controleer de verdelercapaciteit.')
  }
  return { ...settings, preferredCapacity, preferredCircuitLengthM,
    capacity: canExpand && settings.allowExtraCircuit ? Math.min(MAX_HEATING_CIRCUITS, preferredCapacity + 1) : settings.capacity,
    design: settings.allowLongerCircuits && !settings.design?.product
      ? { ...settings.design, maxCircuitLengthM: Math.max(preferredCircuitLengthM, 120) } : settings.design }
}

const generateHeatingAttempt = (scene: readonly Shape[], position: Point, settings: AutomaticHeatingSettings,
  scale: DrawingScale, nextId: () => string, pageArea: { x: number; y: number; width: number; height: number },
  lengthPass = 0, mergeVariant = 0, budget: HeatingWorkBudget = { routes: 600 }, search?: HeatingSearch): AutomaticHeatingResult | { retry: HeatingRetry } | { lanes: AutomaticHeatingResult } => {
  if (!Number.isFinite(settings.diameterMm) || settings.diameterMm < 6 || settings.diameterMm > 50 ||
    !Number.isFinite(settings.spacingMm) || settings.spacingMm < 50 || settings.spacingMm > 500) throw new Error('Controleer de buisdiameter en legafstand.')
  settings = { ...settings, edgeMm: settings.edgeMm ?? 100, capacity: settings.capacity ?? DEFAULT_HEATING_CAPACITY, circuitSpacingMm: sanitizeHeatingCircuitSpacing(settings.circuitSpacingMm), design: sanitizeHeatingDesign(settings.design) }
  if (!Number.isInteger(settings.capacity) || settings.capacity < 1 || settings.capacity > MAX_HEATING_CIRCUITS || !Number.isFinite(settings.edgeMm) || settings.edgeMm < 0 || settings.edgeMm > 1000) throw new Error('Controleer randafstand en verdelercapaciteit.')
  const defaultSpacingMm = settings.spacingMm
  const reflowId = budget.reflowCircuit?.[0]?.heating?.circuitId
  if (reflowId) settings = { ...settings, spacingMm: settings.circuitSpacingMm?.[reflowId] ?? defaultSpacingMm }
  // Each compared candidate owns its metadata; coverage measurements must not
  // mutate the input or an earlier valid proposal's retained circuits.
  let preserved = (budget.preserved ?? []).map((pipe) => ({ ...pipe, heating: { ...pipe.heating! } }))
  if (settings.requireSpiral && preserved.some(p => p.heating!.pipeRole === 'loop' && p.heating!.pattern !== 'spiral'))
    throw new Error('Maak de vastgezette kringen zonder slakkenhuis los en herbereken het legplan.')
  const fixedIds = new Set(preserved.map((pipe) => pipe.heating?.circuitId).filter(Boolean))
  if (preserved.some((pipe) => [pipe.heating?.roomKey, ...pipe.heating?.roomMembers?.map((r) => r.key) ?? []].some((key) => key && settings.excludedRoomKeys?.includes(key)))) throw new Error('Maak de vaste kringen in een uitgesloten ruimte eerst los.')
  const freePorts = Array.from({ length: settings.capacity }, (_, i) => i).filter((i) => !fixedIds.has(`VV${String(i + 1).padStart(2, '0')}`) && (!reflowId || i === Number(reflowId.slice(2)) - 1))
  if ([...fixedIds].some((id) => !/^VV\d+$/.test(id) || Number(id.slice(2)) > settings.capacity)) throw new Error('Een vaste kring valt buiten de ingestelde verdelercapaciteit. Maak die kring eerst los of vergroot de capaciteit.')
  if (preserved.length && budget.existingManifold?.heating?.capacity && settings.capacity !== budget.existingManifold.heating.capacity) throw new Error('Maak vaste kringen eerst los voordat je de verdelercapaciteit wijzigt.')
  if (preserved.length && settings.manifoldSide && settings.manifoldSide !== 'auto' && settings.manifoldSide !== (budget.existingManifold?.heating?.manifoldSide ?? 'bottom')) throw new Error('Maak vaste kringen eerst los voordat je de aansluitzijde van de verdeler wijzigt.')
  const limits = heatingDesignLimits(settings.diameterMm, settings.design)
  // Inputs remain fixed throughout this search; only strip direction/phase and splitting
  // vary. Reuse room rasterisation while isolating each attempt's temporary obstacles.
  checkHeatingDeadline(budget)
  if (!budget.grid) budget.onProgress?.({ phase: 'rooms' })
  const template = budget.grid ??= buildHeatingGrid(scene, scale, settings.spacingMm, position, {
    pipeDiameterMm: settings.diameterMm, minBendRadiusMm: limits.minBendRadiusMm
  })
  const sourceRegion = heatingSourceRoom(template, position)
  if (settings.autoHeatHall) {
    settings.heatSourceRoom = !!sourceRegion && isCentralHeatingHall(scene, template, sourceRegion)
  }
  const sourceRoomId = sourceRegion?.id ?? template.room[template.index(position)]
  const included = template.rooms.filter((room) => !settings.excludedRoomKeys?.includes(heatingRoomKey(room)))
  for (const [key, count] of Object.entries(settings.roomCircuitCounts ?? {})) {
    const room = template.rooms.find(room => heatingRoomKey(room) === key)
    if (!room || !Number.isInteger(count) || count < 1 || count > settings.capacity)
      throw new Error('Controleer het vaste aantal kringen per ruimte in de verdelerinstellingen.')
    if (room.id === sourceRoomId && settings.heatSourceRoom === false)
      throw new Error(room.name + ': kies ook verwarmen of zet het vaste aantal kringen op 0.')
  }
  // Start with the real door network. Opening every partition at once lets
  // the cheapest raster path bypass the source door and scatter penetrations.
  if (!budget.internalWallCells) {
    // Reconstruct the same local openings for retained pipes too. Otherwise
    // their two tube centre-lines become two markers for one shared passage.
    budget.plannedPassages = settings.allowWallPassages !== false
      ? heatingPlanningPassages({ ...template, rooms: included }, position, scale, () => checkHeatingDeadline(budget), scene) : []
    budget.internalWallCells = new Set(budget.plannedPassages.flatMap((passage) => [...passage.cells]))
  }
  const isConnectionZone = settings.connectionMode === 'zone'
  const zone = isConnectionZone ? budget.connectionZone ??= heatingConnectionZone(template, scene, position, settings.capacity, settings.diameterMm, limits.minBendRadiusMm, scale,
    { preferDoor: true, sourcePassage: budget.plannedPassages?.find((passage) => passage.rooms.includes(sourceRoomId)) }) : undefined
  if (settings.manifoldSide === 'auto') {
    const size = automaticManifoldSize(settings.capacity, scale, template.step), centre = { x: position.x + size.width / 2, y: position.y + size.height / 2 }
    // If the collector is in the exterior/corridor, the nearest doorway of
    // the included rooms is a better heading than the previous unconditional
    // bottom exit (which pointed away from floors above the collector).
    const doorRooms = sourceRegion ? [sourceRegion] : included
    let nearest: number | undefined, nearestDistance = Infinity
    for (const room of doorRooms) for (const cell of room.cells) if (template.door[cell]) {
      const p = template.point(cell), distance = Math.hypot(p.x - centre.x, p.y - centre.y)
      if (distance < nearestDistance) { nearest = cell; nearestDistance = distance }
    }
    settings.manifoldSide = preserved.length ? budget.existingManifold?.heating?.manifoldSide ?? 'bottom' : nearest !== undefined && template.point(nearest).y < centre.y - template.step ? 'top' : 'bottom'
  }
  budget.resolvedManifoldSide = settings.manifoldSide === 'top' ? 'top' : 'bottom'
  const publishLanes = (result: AutomaticHeatingResult) => {
    if (budget.onFeedReservations) {
      const targets = new Map<string, number>()
      const feedPaths: number[][] = []
      for (const pipe of result.shapes) {
        if (pipe.heating?.kind !== 'pipe') continue
        const key = pipe.heating.roomKey!
        if (pipe.heating.pipeRole === 'loop') { targets.set(key, (targets.get(key) ?? 0) + 1); continue }
        const path = rasterHeatingPieces(template, heatingPipeGeometry(pipe).pieces)
        feedPaths.push(pipe.heating.pipeRole === 'return' ? path.reverse() : path)
      }
      budget.onFeedReservations({ ...template, feedPaths }, template, targets)
    }
    for (const phase of ['feeds', 'circuits', 'connections', 'checks'] as const)
      budget.onProgress?.({ phase, circuits: result.rows.length, completedCircuits: result.rows.length })
    return { lanes: result }
  }
  const scopedLanes = budget.onlyRoom && preserved.length && budget.existingManifold
  if (!lengthPass && !mergeVariant && !sourceRegion && sourceRoomId < 0 && !isConnectionZone &&
    !reflowId && (scopedLanes || !preserved.length && !budget.onlyRoom) && !settings.excludedRoomKeys?.length &&
    settings.manifoldSide !== 'top' && !Object.keys(settings.circuitSpacingMm ?? {}).length &&
    !budget.roomTargets?.size && budget.routes > 0) {
    const result = openCorridorPlan(scene, template, position, settings, scale, nextId, pageArea,
      budget.plannedPassages ?? [], () => checkHeatingDeadline(budget))
    if (result && !scopedLanes) return publishLanes(result)
    if (result && scopedLanes) {
      // Reuse a complete lane solution only if every other room, port
      // and pipe still matches the validated proposal exactly.
      const owner = result.shapes.find(s => s.heating?.kind === 'manifold')!
      const fixed = result.shapes.filter(s => s.heating?.kind === 'pipe' && s.heating.roomKey !== budget.onlyRoom)
      const signature = (s: RectShape) => JSON.stringify([s.start, s.end, s.rotation, s.flipX, s.flipY,
        s.heating?.points, s.heating?.roomKey, s.heating?.circuitId, s.heating?.pipeRole, s.heating?.spacingMm,
        s.heating?.diameterMm, s.heating?.drawingScale, s.heating?.design, s.heating?.bendRadiusMm])
      const originals = new Map(preserved.map(s => [signature(s), s]))
      if (fixed.length === preserved.length && originals.size === fixed.length &&
        signature(owner) === signature(scopedLanes) && fixed.every(s => originals.has(signature(s)))) {
        result.shapes = result.shapes.map(s => fixed.includes(s) ? originals.get(signature(s))! : s)
        owner.heating!.coverage!.signature = heatingCoverageSignature([...scene, ...result.shapes])
        return publishLanes(result)
      }
    }
  }
  if (!lengthPass && !mergeVariant && sourceRegion && !isConnectionZone && !reflowId && !preserved.length &&
    !budget.onlyRoom && !settings.excludedRoomKeys?.length && !Object.keys(settings.circuitSpacingMm ?? {}).length &&
    !budget.roomTargets?.size && budget.routes > 0) {
    const result = centralHallPlan(scene, template, position, settings, scale, nextId, pageArea, () => checkHeatingDeadline(budget))
    if (result) return publishLanes(result)
  }
  // A through corridor can reserve its complete fan before the first
  // spiral. Do not disturb retained circuits or use this for draft zones.
  if (!lengthPass && !mergeVariant && !isConnectionZone && !reflowId && !preserved.length &&
    !budget.onlyRoom && !settings.excludedRoomKeys?.length && settings.manifoldSide === 'top' &&
    !Object.keys(settings.circuitSpacingMm ?? {}).length && !budget.roomTargets?.size &&
    settings.allowWallPassages !== false && budget.plannedPassages?.length) {
    const checkpoint = () => checkHeatingDeadline(budget)
    const tryLanes = (anchor: Point) => {
      for (const preferTurns of [false, true]) {
        const lanes = heatingDoorLanes(scene, template, anchor, settings, scale, budget.plannedPassages!, checkpoint, preferTurns)
        if (!lanes) break
        budget.onProgress?.({ phase: 'checks', circuits: lanes.length })
        const result = finishHeatingLanes(scene, template, anchor, settings, scale, nextId, pageArea, lanes, budget.plannedPassages!, checkpoint)
        if (result) return result
      }
    }
    const exact = tryLanes(position)
    if (exact) return publishLanes(exact)
    // On first placement, a little extra room between the collector and the
    // doorway can make room for the first R80 bends of the complete bundle.
    // Never move an installed collector or put it across a partition.
    if (sourceRegion && !budget.existingManifold && !settings.heatSourceRoom &&
      template.room[template.index(position)] === sourceRegion.id) {
      const { width, height } = automaticManifoldSize(settings.capacity, scale, template.step)
      const obstacles = heatingObstacleBounds(scene, shapeBounds, scale)
      const walls = scene.filter((shape): shape is LineShape => shape.kind === 'wall' && !shape.hidden)
      for (const mm of [100, 200]) {
        const delta = drawingUnitsForMetres(mm / 1000, scale)
        for (const anchor of [{ x: position.x, y: position.y + delta },
          { x: position.x - delta, y: position.y }, { x: position.x + delta, y: position.y },
          { x: position.x, y: position.y - delta }]) {
          checkpoint()
          if (template.room[template.index(anchor)] !== sourceRegion.id) continue
          // Check the swept footprint against the drawn walls, not the
          // routing raster, which adds tube and cell clearance.
          const x0 = Math.min(position.x, anchor.x), y0 = Math.min(position.y, anchor.y)
          const x1 = Math.max(position.x, anchor.x) + width, y1 = Math.max(position.y, anchor.y) + height
          if (obstacles.some(b => x0 < b.x + b.width && x1 > b.x && y0 < b.y + b.height && y1 > b.y)) continue
          if (walls.some(wall => {
            const half = (wall.strokeWidth ?? 6) / 2
            // Clip the wall's centreline against the footprint plus half its thickness.
            let first = 0, last = 1
            for (const [axis, low, high] of [['x', x0 - half, x1 + half], ['y', y0 - half, y1 + half]] as const) {
              const start = wall.start[axis], delta = wall.end[axis] - start
              if (!delta) { if (start <= low || start >= high) return false; continue }
              const a = (low - start) / delta, b = (high - start) / delta
              first = Math.max(first, Math.min(a, b)); last = Math.min(last, Math.max(a, b))
            }
            return first < last
          })) continue
          const result = tryLanes(anchor)
          if (result) return publishLanes({ ...result, manifoldShiftMm: mm })
        }
      }
    }
  }
  const outward = settings.manifoldSide === 'top' ? -1 : 1
  const fixedRoomById = new Map<string, string>()
  for (const pipe of preserved) if (pipe.heating?.pipeRole === 'loop') {
    const anchor = heatingPipeGeometry(pipe).points[0]
    const room = anchor && template.rooms.find((r) => r.id === template.room[template.index(anchor)])
    if (room) fixedRoomById.set(pipe.heating.circuitId!, heatingRoomKey(room))
  }
  preserved = preserved.map((pipe) => !pipe.heating!.roomKey && fixedRoomById.has(pipe.heating!.circuitId!)
    ? { ...pipe, heating: { ...pipe.heating!, roomKey: fixedRoomById.get(pipe.heating!.circuitId!) } } : pipe)
  if (preserved.some((pipe) => [pipe.heating.roomKey, ...pipe.heating.roomMembers?.map((r) => r.key) ?? []].some((key) => key && settings.excludedRoomKeys?.includes(key)))) throw new Error('Maak de vaste kringen in een uitgesloten ruimte eerst los.')
  const coverageGrid = { ...template, rooms: included.filter((room) => settings.heatSourceRoom !== false || room.id !== sourceRoomId) }
  const fixedRooms = new Set(included.filter((room) => {
    const rows = budget.existingManifold?.heating?.rows?.filter((row) => row.roomKey === heatingRoomKey(room) || row.roomMembers?.some((r) => r.key === heatingRoomKey(room)) || fixedRoomById.get(row.id) === heatingRoomKey(room)) ?? []
    return rows.length > 0 && rows.every((row) => fixedIds.has(row.id))
  }).map(heatingRoomKey))
  const scope = budget.onlyRoom ? heatingRoomScope(budget.existingManifold?.heating?.rows ?? [], budget.onlyRoom) : undefined
  const grid = { ...template, rooms: included.filter((room) => !fixedRooms.has(heatingRoomKey(room)) && (!scope || scope.has(heatingRoomKey(room)))),
    obstacle: template.obstacle.slice(), loopObstacle: template.loopObstacle.slice() }
  // A manifold inside the building must not send feeds out through the facade
  // and around the house to bypass coils. A source in an open corridor remains
  // supported for drawings made from separate room outlines.
  if (sourceRoomId > 0) for (let cell = 0; cell < grid.obstacle.length; cell++) if (grid.room[cell] < 0) grid.obstacle[cell] = 1
  for (const pipe of preserved) for (const piece of heatingPipeGeometry(pipe).pieces) {
    const reach = drawingUnitsForMetres((settings.spacingMm + pipe.heating!.spacingMm) / 2000, scale)
    const minX = Math.max(0, Math.floor((Math.min(piece.a.x, piece.b.x) - reach - grid.origin.x) / grid.step)), maxX = Math.min(grid.width - 1, Math.ceil((Math.max(piece.a.x, piece.b.x) + reach - grid.origin.x) / grid.step))
    const minY = Math.max(0, Math.floor((Math.min(piece.a.y, piece.b.y) - reach - grid.origin.y) / grid.step)), maxY = Math.min(grid.height - 1, Math.ceil((Math.max(piece.a.y, piece.b.y) + reach - grid.origin.y) / grid.step))
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const cell = y * grid.width + x
      if (segmentDistance(grid.point(cell), piece.a, piece.b) < reach) grid.loopObstacle[cell] = 1
    }
  }
  if (reflowId && !budget.focusCells) {
    const ownership = measureHeatingCoverage(coverageGrid, [...preserved, ...budget.reflowCircuit!], scale, defaultSpacingMm, settings.edgeMm, () => checkHeatingDeadline(budget), false, true)
    budget.focusCells = new Set(ownership.cellsByCircuit.get(reflowId) ?? [])
    if (!budget.focusCells.size) throw new Error(`Geen bestaand legvlak gevonden voor kring ${reflowId}. Bereken het volledige legplan opnieuw.`)
  }
  if (grid.obstacle[grid.index(position)]) throw new Error('De verdeler staat op een symbool. Kies een vrije positie.')
  const { width: reservedWidth, height: manifoldHeight } = automaticManifoldSize(settings.capacity ?? MAX_HEATING_CIRCUITS, scale, grid.step)
  const heatOnly: number[] = []
  for (let i = 0; i < grid.obstacle.length; i++) {
    const p = grid.point(i)
    if (!isConnectionZone && p.x >= position.x - grid.step && p.x <= position.x + reservedWidth && (outward > 0 ? p.y >= position.y - grid.step && p.y < position.y + manifoldHeight - grid.step : p.y > position.y + grid.step && p.y <= position.y + manifoldHeight + grid.step)) grid.obstacle[i] = 1
    const away = outward * (p.y - position.y - (outward > 0 ? manifoldHeight : 0))
    if (!isConnectionZone && !grid.obstacle[i] && p.x >= position.x - grid.step && p.x <= position.x + reservedWidth && away >= -grid.step && away <= 4 * grid.step) heatOnly.push(i)
  }
  if (zone) heatOnly.push(...zone.reserved)
  if (budget.wallPassage) heatOnly.push(...budget.wallPassage.clearance)
  for (const passage of budget.plannedPassages ?? []) heatOnly.push(...passage.clearance)
  coverageGrid.obstacle = grid.obstacle.slice()
  budget.sourceScene = scene
  const feedPortY = outward > 0 ? grid.point(grid.index({ x: position.x, y: position.y + manifoldHeight })).y : grid.point(grid.index(position)).y
  const feedPortX = grid.point(grid.index({ x: position.x + grid.step * 2, y: feedPortY })).x
  budget.feedSources = zone?.stubs ?? freePorts.flatMap((port) => [0, 1].map((offset) => {
    const old = preserved.length ? budget.existingManifold?.heating?.points?.[port * 2 + offset] : undefined
    const oldWidth = budget.existingManifold ? Math.abs(budget.existingManifold.end.x - budget.existingManifold.start.x) : reservedWidth
    const x = old ? grid.origin.x + (offset ? Math.ceil : Math.floor)((position.x + old.x * oldWidth - grid.origin.x) / grid.step) * grid.step : feedPortX + (port * 3 + offset) * grid.step
    return Array.from({ length: Math.ceil(drawingUnitsForMetres(limits.minBendRadiusMm / 1000, scale) / grid.step) + 1 },
      (_, n) => grid.index({ x, y: feedPortY + outward * n * grid.step }))
  }))
  if (zone && !budget.leadDistances) {
    const reach = drawingUnitsForMetres(Math.max(500, zone.radiusMm) / 1000, scale)
    const ends = sourceRegion?.cells.filter((cell) => !grid.obstacle[cell] && !grid.wall[cell] &&
      Math.hypot(grid.point(cell).x - position.x, grid.point(cell).y - position.y) <= reach) ?? []
    budget.leadDistances = heatingAccessDistances(grid, ends.length ? ends : zone.stubs.map((stub) => stub.at(-1)!),
      heatingPermittedWalls(budget) ?? new Set(), sourceRoomId > 0, () => checkHeatingDeadline(budget))
  }
  const { jobs, occupied, combiningFinished } = planHeatingCircuits(grid, settings, scale, position,
    { lengthPass, mergeVariant, budget, reservedForCoils: heatOnly })
  if (settings.requireSpiral && jobs.some(job => job.pattern !== 'spiral'))
    throw new Error('Geen geldig slakkenhuis gevonden voor alle kringen. Het bestaande legplan is behouden.')
  if (budget.pairedEntries && jobs.some((job) => !heatingPairedEntries(job.points ?? simplifyHeatingPath(job.cells.map(grid.point)), settings.spacingMm, scale, grid.step))) {
    if (mergeVariant < 7 && budget.routes > 0) return { retry: { lengthPass, mergeVariant: mergeVariant + 1 } }
    throw new Error('Geen legvlak gevonden waarbij aanvoer en retour samen bij dezelfde toegang uitkomen.')
  }
  const diagnostic = describeHeatingPlan(coverageGrid, settings, scale, position, jobs.map((job, i) => ({ ...job,
    loopM: drawingLengthMetres(heatingPipeGeometry(createHeatingPipe(`diagnostic-${i}`, openHeatingTurns(job.points ?? simplifyHeatingPath(job.cells.map(grid.point)), drawingUnitsForMetres(limits.minBendRadiusMm / 1000, scale), drawingUnitsForMetres(settings.diameterMm / 1000, scale)), { ...heatingDefaults('pipe', scale), ...settings, automatic: true, pipeRole: 'loop' })).length, scale) })))
  if (!budget.diagnostics || diagnostic.candidateCircuits < budget.diagnostics.candidateCircuits) budget.diagnostics = diagnostic
  if (jobs.length > freePorts.length) {
    if (mergeVariant >= 3 && budget.roomTargets) {
      const counts = new Map<string, number>()
      for (const job of jobs) { const key = job.roomKey ?? job.roomName; counts.set(key, (counts.get(key) ?? 0) + 1) }
      for (const [key, count] of counts) if (count > (budget.roomTargets.get(key) ?? count)) budget.patternFallbackRooms?.add(key)
    }
    // Dense feeder bundles heat part of the same floor. Reserve their corridor
    // before concluding that separately filled laying fields need extra ports.
    // Previously capacity failure returned before this strategy was ever tried.
    if (mergeVariant >= 7 && !budget.reserveAccess && settings.shareSmallRooms) {
      budget.accessTargets = jobs.map((job) => grid.point(job.cells[0]))
      budget.reserveAccess = true
      return { retry: { lengthPass, mergeVariant: 0 } }
    }
    if (!combiningFinished) {
      if (mergeVariant < 7 && budget.routes > 0) return { retry: { lengthPass, mergeVariant: mergeVariant + 1 } }
      throw new Error('De planner kon de deelvlakken nog niet volledig tot kringen samenvoegen. Er is nog geen definitief aantal kringen bepaald.')
    }
    if (mergeVariant < 7 && budget.routes > 0) return { retry: { lengthPass, mergeVariant: mergeVariant + 1 } }
    const report = budget.diagnostics!
    if (report.candidateCircuits <= settings.capacity) throw new Error(search?.lastFailure ?? 'Een indeling binnen de verdelercapaciteit is gevonden, maar nog geen volledig geldig aansluittraject. Het aantal groepen is hier niet de blokkering.')
    report.code = 'capacity'
    report.issues = [{ message: 'Dit aantal is een gevonden indeling, geen bewezen minimum. De leidingraming bevat nog geen aansluitleidingen of snijreserve.' }]
    throw new HeatingPlanningFailure(`Voorlopige indeling: ${report.candidateCircuits} deelkringen voor ${report.areaM2.toFixed(1)} m². De verdeler heeft ${settings.capacity} aansluitingen, waarvan ${fixedIds.size} vastgezet zijn. Rekengrens: ${limits.maxCircuitLengthM} m per kring inclusief aansluitingen. Bekijk de ruimteberekening.`, report)
  }
  if (budget.roomTargets) {
    const required = new Map<string, number>()
    for (const job of jobs) {
      const key = job.roomKey ?? job.roomName
      required.set(key, (required.get(key) ?? 0) + 1)
    }
    if (!budget.areaTargetsFixed && !budget.tryAllocatedCounts) {
      const rejected = budget.rejectedAllocations?.get(heatingAllocationKey(budget, required))
      const exhausted = (budget.allocationVariant ?? 0) >= (budget.allocationAlternatives ?? 1)
      if (rejected || exhausted) {
        if (!exhausted && (budget.allocationVariant ?? 0) + 1 < (budget.allocationAlternatives ?? 1)) {
          budget.allocationVariant = (budget.allocationVariant ?? 0) + 1
          return { retry: { lengthPass, mergeVariant } }
        }
        const last = budget.lastRejectedAllocation
        if (last && last.key === heatingAllocationKey(budget, last.targets)) {
          budget.roomTargets = new Map(last.targets)
          budget.areaTargetsFixed = true
          throw last.error
        }
        throw rejected ?? new HeatingFieldAllocationFailure('Geen verdere verschillende kringindelingen beschikbaar.')
      }
    }
    // Equal totals can still put extra tubes through one room's doorway.
    // Rebuild its reserved approaches once using the selected distribution,
    // then keep that distribution fixed while laying the fields again.
    if (!budget.areaTargetsFixed && (required.size !== budget.roomTargets.size ||
      [...required].some(([key, count]) => count !== budget.roomTargets!.get(key)))) {
      budget.roomTargets = required
      budget.areaTargetsFixed = true
      budget.roomCandidates?.clear()
      return { retry: { lengthPass, mergeVariant } }
    }
  }
  // Order ports by the room's access, rather than its centre behind the walls.
  // Centre angles interleave front and back rows of rooms, forcing their shared
  // approach bundle to cross even though each doorway has a clear route.
  const accesses = new Map<number, Point>()
  for (const room of grid.rooms) {
    let nearest = -1, best = Infinity
    for (const cell of room.cells) if (grid.door[cell]) {
      const p = grid.point(cell), distance = Math.abs(p.x - position.x) + Math.abs(p.y - position.y)
      if (distance < best) { best = distance; nearest = cell }
    }
    if (nearest >= 0) {
      const opening = [...heatingSharedDoors(grid, [nearest])].map(grid.point)
      accesses.set(room.id, { x: opening.reduce((sum, p) => sum + p.x, 0) / opening.length, y: opening.reduce((sum, p) => sum + p.y, 0) / opening.length })
    }
  }
  const centreAngle = (job: CircuitJob) => {
    const points = job.cells.map(grid.point), x = (Math.min(...points.map((p) => p.x)) + Math.max(...points.map((p) => p.x))) / 2,
      y = (Math.min(...points.map((p) => p.y)) + Math.max(...points.map((p) => p.y))) / 2
    return Math.atan2(y - position.y, x - position.x)
  }
  const accessAngle = (job: CircuitJob) => {
    const point = accesses.get(grid.room[job.cells[0]])
    return point ? Math.atan2(point.y - position.y, point.x - position.x) : centreAngle(job)
  }
  // Mirroring the manifold exit also mirrors the order of its fan. Keeping the
  // bottom-exit port order at a top exit forces supply/return pairs to cross.
  jobs.sort((a, b) => outward * (accessAngle(b) - accessAngle(a) || centreAngle(b) - centreAngle(a)))

  if (!jobs.length && !preserved.length) throw new Error('Geen verwarmingsruimte geselecteerd. Controleer de ruimtekeuze en verboden zones.')
  const feedWallOptions = { allowWalls: true, permittedWallCells: heatingPermittedWalls(budget) ?? new Set<number>() }
  const naturalSize = automaticManifoldSize(settings.capacity, scale, grid.step)
  const oldWidth = budget.existingManifold ? Math.abs(budget.existingManifold.end.x - budget.existingManifold.start.x) : naturalSize.width
  const width = preserved.length && budget.existingManifold ? Math.max(oldWidth, naturalSize.width) : naturalSize.width
  const height = preserved.length && budget.existingManifold ? Math.abs(budget.existingManifold.end.y - budget.existingManifold.start.y) : naturalSize.height
  for (const b of isConnectionZone ? [] : heatingObstacleBounds(scene, shapeBounds, scale)) {
    if (position.x < b.x + b.width && position.x + width > b.x && position.y < b.y + b.height && position.y + height > b.y) {
      throw new Error('De verdeler overlapt een symbool. Kies een vrije positie voor de verdeler.')
    }
  }
  const bottom = preserved.length && budget.existingManifold ? position.y + height : grid.point(grid.index({ x: position.x, y: position.y + height })).y
  const portY = outward > 0 ? bottom : grid.point(grid.index(position)).y
  const manifold: RectShape = { id: nextId(), kind: 'rect', start: position,
    end: isConnectionZone ? { x: position.x + drawingUnitsForMetres(.15, scale), y: position.y + drawingUnitsForMetres(.15, scale) } : { x: position.x + width, y: bottom }, strokeWidth: 2,
    heating: { ...heatingDefaults('manifold', scale), ...settings, ...(zone ? { connectionZoneRadiusMm: zone.radiusMm } : {}), spacingMm: defaultSpacingMm, ...(sourceRegion ? { sourceRoomKey: heatingRoomKey(sourceRegion) } : {}), pattern: combineHeatingPatterns([...jobs.map((job) => job.pattern), ...preserved.filter((pipe) => pipe.heating?.pipeRole === 'loop').map((pipe) => pipe.heating!.pattern)]), automatic: true, circuits: jobs.length + fixedIds.size, name: 'Verdeler', planningRooms: template.rooms.map((room) => ({ key: heatingRoomKey(room), name: room.name })), points: [] } }
  const shapes: RectShape[] = [manifold, ...preserved], baseOccupied = new Set(occupied)
  for (const pipe of preserved) for (const piece of heatingPipeGeometry(pipe).pieces) {
    const n = Math.max(1, Math.ceil(Math.hypot(piece.b.x - piece.a.x, piece.b.y - piece.a.y) / (grid.step / 2)))
    for (let i = 0; i <= n; i++) baseOccupied.add(grid.index({ x: piece.a.x + (piece.b.x - piece.a.x) * i / n, y: piece.a.y + (piece.b.y - piece.a.y) * i / n }))
  }
  const centreX = grid.point(grid.index({ x: position.x + grid.step * 2, y: bottom })).x
  const radius = drawingUnitsForMetres(limits.minBendRadiusMm / 1000, scale), radiusCells = Math.ceil(2 * radius / grid.step)
  const stemLength = Math.max(4, radiusCells + 1)
  // Neighbouring pipes need tube clearance, not another full bend diameter of
  // vertical stagger. The latter made a 12-circuit fan extend over four metres.
  const stemStagger = Math.max(1, Math.ceil(drawingUnitsForMetres(settings.diameterMm * 1.1 / 1000, scale) / grid.step))
  const routingWidth = automaticManifoldSize(jobs.length + fixedIds.size, scale, grid.step).width
  const fanDirection = jobs.reduce((sum, job) => sum + grid.point(job.cells[0]).x - position.x - width / 2, 0) >= 0 ? 1 : -1
  const fanExitX = grid.point(grid.index({ x: fanDirection > 0 ? position.x + routingWidth + (radiusCells + 2) * grid.step
    : position.x - (radiusCells + 2) * grid.step, y: bottom })).x
  const legacyStems = Array.from({ length: jobs.length }, (_, i) => [centreX + freePorts[i] * grid.step * 3, centreX + (freePorts[i] * 3 + 1) * grid.step]
    .map((defaultX, offset) => {
      const old = preserved.length ? budget.existingManifold?.heating?.points?.[freePorts[i] * 2 + offset] : undefined
      // Preserve the physical ports while giving a reflow on a coarser raster
      // distinct search roots. Independent nearest rounding can collapse two
      // 20 mm ports onto one 25 mm cell.
      const originalX = old ? position.x + old.x * oldWidth : defaultX
      const x = old ? grid.origin.x + (offset ? Math.ceil : Math.floor)((originalX - grid.origin.x) / grid.step) * grid.step : originalX
      const port = i * 2 + offset, stagger = fanDirection > 0 ? jobs.length * 2 - 1 - port : port
      const cells = Array.from({ length: stemLength + stagger * stemStagger }, (_, j) => grid.index({ x, y: portY + outward * j * grid.step }))
      const y = portY + outward * (cells.length - 1) * grid.step
      for (let next = x + fanDirection * grid.step; fanDirection * (fanExitX - next) >= -1e-6; next += fanDirection * grid.step) cells.push(grid.index({ x: next, y }))
      return cells
    }))
  const availableTails = zone?.stubs.filter((stub) => stub.every((cell) => cell >= 0 && !grid.obstacle[cell] && !occupied.has(cell) && heatingWallAllowed(grid, cell, feedWallOptions))) ?? []
  const stems = zone ? jobs.map((job) => [job.cells[0], job.cells.at(-1)!].map((target) => {
    const p = grid.point(target)
    let best = 0, distance = Infinity
    for (let i = 0; i < availableTails.length; i++) {
      const q = grid.point(availableTails[i].at(-1)!), cost = Math.abs(p.x - q.x) + Math.abs(p.y - q.y)
      if (cost < distance) { distance = cost; best = i }
    }
    return availableTails.splice(best, 1)[0] ?? []
  })) : legacyStems
  if (stems.some((pair) => pair.some((stem) => !stem.length || stem[0] < 0 || grid.obstacle[stem[0]]))) {
    throw new Error('Er is onvoldoende vrije ruimte voor de aansluitingen aan de verdeler.')
  }
  for (const pair of stems) for (const stem of pair) for (const cell of stem) baseOccupied.add(cell)
  const apronGrid = { ...grid, obstacle: grid.obstacle.slice() }
  const apronBottom = stems.length ? Math.max(...stems.flat().map((stem) => grid.point(stem.at(-1)!).y)) + grid.step : bottom
  const apronTop = stems.length ? Math.min(...stems.flat().map((stem) => grid.point(stem.at(-1)!).y)) - grid.step : position.y
  for (let cell = 0; cell < apronGrid.obstacle.length; cell++) {
    const p = grid.point(cell)
    if (p.x > Math.min(position.x - radius, fanExitX) + 1e-6 && p.x < Math.max(position.x + routingWidth + radius, fanExitX) - 1e-6 && (outward > 0 ? p.y >= position.y - grid.step && p.y < apronBottom : p.y > apronTop && p.y <= bottom + grid.step)) apronGrid.obstacle[cell] = 1
  }
  if (search) {
    const key = layoutKey(jobs) + JSON.stringify([isConnectionZone ? 'zone' : fanDirection,
      budget.wallPassage?.point, budget.plannedPassages?.map((passage) => passage.point)])
    if (search.layouts.has(key)) {
      if (budget.pendingEntryKeys?.size) throw new HeatingFieldAllocationFailure('Deze ingang levert dezelfde eerder afgewezen indeling op.',
        jobs.find((job) => job.entryKey && budget.pendingEntryKeys!.has(job.entryKey))?.roomKey)
      const message = search.lastFailure ?? 'Geen passende legindeling gevonden. Dezelfde indeling wordt niet opnieuw doorgerekend.'
      if (budget.areaTargetsFixed && budget.allocationBaseTargets &&
        (budget.allocationVariant ?? 0) + 1 < (budget.allocationAlternatives ?? 1)) throw new HeatingFieldAllocationFailure(message)
      throw new Error(message)
    }
    if (search.layouts.size >= MAX_HEATING_LAYOUTS) throw new Error(search.lastFailure ?? `Geen volledig legplan gevonden na ${MAX_HEATING_LAYOUTS} verschillende indelingen.`)
    search.layouts.add(key); budget.activeLayoutKey = key
  }
  // The fan is a reservation for future ports, not a mandatory route. The
  // route search now starts at the actual manifold ports and prices every wall.
  for (let i = 0; i < settings.capacity; i++) for (const offset of [0, 1]) {
    const old = preserved.length ? budget.existingManifold?.heating?.points?.[i * 2 + offset] : undefined
    manifold.heating!.points![i * 2 + offset] = old ? oldWidth === width ? old : { x: old.x * oldWidth / width, y: old.y }
      : { x: (centreX + (i * 3 + offset) * grid.step - position.x) / width, y: outward > 0 ? 1 : 0 }
  }

  const physicalPort = (index: number, offset: number, root?: number): Point => {
    const snapped = grid.point(root ?? stems[index][offset][0])
    if (!preserved.length || !budget.existingManifold?.heating?.points) return snapped
    const candidates = (root === undefined ? [freePorts[index] * 2 + offset] : freePorts.flatMap((port) => [port * 2, port * 2 + 1])).flatMap((port) => {
      const p = budget.existingManifold!.heating!.points?.[port]
      return p ? [{ x: position.x + p.x * oldWidth, y: position.y + p.y * height }] : []
    })
    return candidates.sort((a, b) => Math.hypot(a.x - snapped.x, a.y - snapped.y) - Math.hypot(b.x - snapped.x, b.y - snapped.y))[0] ?? snapped
  }
  const exactConnectionEnd = (points: Point[], point: Point, atStart: boolean) => {
    if (!points.length) return points
    const path = atStart ? points.map((p) => ({ ...p })) : points.map((p) => ({ ...p })).reverse()
    if (path.length > 1) {
      if (Math.abs(path[1].x - path[0].x) < 1e-7) path[1].x = point.x
      else if (Math.abs(path[1].y - path[0].y) < 1e-7) path[1].y = point.y
    }
    path[0] = point
    return atStart ? path : path.reverse()
  }
  const routePoints = (cells: number[]) => cells.length === 1 ? [grid.point(cells[0]), grid.point(cells[0])] : simplifyHeatingPath(cells.map(grid.point))
  const stemCells = new Set(stems.flat(2))
  const escapes = jobs.map((job, index) => {
    const cells = job.cells, first = cells[0], last = cells.at(-1)!
    return [[stems[index][0].at(-1)!, zone ? stems[index][0].at(-1)! - stems[index][0].at(-2)! : fanDirection], [stems[index][1].at(-1)!, zone ? stems[index][1].at(-1)! - stems[index][1].at(-2)! : fanDirection],
      [first, first - cells[1]], [last, last - cells.at(-2)!]].map(([root, direction]) =>
        Array.from({ length: Math.ceil(radiusCells / 2) }, (_, n) => root + direction * (n + 1)))
  })
  for (const escape of escapes.flat()) for (const cell of escape) baseOccupied.add(cell)
  const ids = jobs.map(() => [nextId(), nextId(), nextId()])
  const common = jobs.map((job, index) => ({ ...heatingDefaults('pipe', scale), ...settings, pattern: job.pattern ?? 'spiral', automatic: true,
    circuitId: `VV${String(freePorts[index] + 1).padStart(2, '0')}`, roomName: job.roomName, ...(job.roomKey ? { roomKey: job.roomKey } : {}), ...(job.roomMembers ? { roomMembers: job.roomMembers } : {}), spacingMinMm: job.spacingMinMm, spacingMaxMm: job.spacingMaxMm }))
  const coils = jobs.map((job, index) => {
    for (const offset of [0, 1]) { const p = physicalPort(index, offset); manifold.heating!.points![2 * freePorts[index] + offset] = { x: (p.x - position.x) / width, y: (p.y - position.y) / (bottom - position.y) } }
    return createHeatingPipe(ids[index][0], openHeatingTurns(job.points ?? routePoints(job.cells), radius, drawingUnitsForMetres(settings.diameterMm / 1000, scale)),
      { ...common[index], name: common[index].circuitId, pipeRole: 'loop', servedAreaM2: job.areaM2 })
  })
  manifold.heating!.activeCircuitIds = [...fixedIds, ...common.map((data) => data.circuitId)]
  budget.onConnectionCandidate?.([], coils, jobs)
  const geometries = new WeakMap<RectShape, ReturnType<typeof heatingPipeGeometry>>()
  const geometryFor = (pipe: RectShape) => {
    let value = geometries.get(pipe)
    if (!value) { value = heatingPipeGeometry(pipe); geometries.set(pipe, value) }
    return value
  }
  const checkpoint = () => checkHeatingDeadline(budget)
  // Route around the rendered tube envelope, including the widened R80 centre
  // returns. Reserving only the original orthogonal waypoints misses those arcs.
  if (isConnectionZone) occupied.clear()
  for (const pipe of [...coils, ...preserved]) for (const piece of geometryFor(pipe).pieces) {
    checkpoint()
    const clearance = drawingUnitsForMetres((settings.diameterMm + pipe.heating!.diameterMm) / 2000, scale)
    const minX = Math.max(0, Math.floor((Math.min(piece.a.x, piece.b.x) - clearance - grid.origin.x) / grid.step)), maxX = Math.min(grid.width - 1, Math.ceil((Math.max(piece.a.x, piece.b.x) + clearance - grid.origin.x) / grid.step))
    const minY = Math.max(0, Math.floor((Math.min(piece.a.y, piece.b.y) - clearance - grid.origin.y) / grid.step)), maxY = Math.min(grid.height - 1, Math.ceil((Math.max(piece.a.y, piece.b.y) + clearance - grid.origin.y) / grid.step))
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const cell = y * grid.width + x
      if (segmentDistance(grid.point(cell), piece.a, piece.b) < clearance - 1e-6) { occupied.add(cell); baseOccupied.add(cell) }
    }
  }
  // A fractional coil endpoint can rasterise into two neighbouring cells.
  // Open only its real joint aperture, retaining every other tube envelope.
  // Otherwise the first outward stub may collide with its own rounded cap.
  const joints = new Map(coils.map((coil) => [coil.id, [geometryFor(coil).points[0], geometryFor(coil).points.at(-1)!]]))
  const jointFree = heatingPointClearance([...coils, ...preserved], settings.diameterMm, scale, { joints, geometryFor })
  for (const points of joints.values()) for (const head of points) {
    const root = grid.index(head), x = root % grid.width, y = Math.floor(root / grid.width)
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (x + dx < 0 || x + dx >= grid.width || y + dy < 0 || y + dy >= grid.height) continue
      const cell = root + dx + dy * grid.width
      if (jointFree(grid.point(cell))) { occupied.delete(cell); baseOccupied.delete(cell) }
    }
  }
  if (budget.onBundleGrid && zone) {
    const sourceStubs = zone.stubs.filter((stub) => stub.every((cell) => cell >= 0 && !grid.obstacle[cell] && !occupied.has(cell) && heatingWallAllowed(grid, cell, feedWallOptions)))
    const targetStubs = jobs.flatMap((job, index) => [[job.cells[0], ...escapes[index][2].slice(0, 1)], [job.cells.at(-1)!, ...escapes[index][3].slice(0, 1)]])
    const blocked = grid.obstacle.slice()
    for (const cell of [...zone.interior, ...occupied]) if (cell >= 0) blocked[cell] = 1
    for (const stub of [...sourceStubs, ...targetStubs]) for (const cell of stub.slice(0, -1)) if (cell >= 0) blocked[cell] = 1
    budget.onBundleGrid({ grid, blocked, sourceStubs, targetStubs, permittedWallCells: feedWallOptions.permittedWallCells, coils, jobs,
      feedPaths: heatingFeedReservations.get(budget)?.at(-1)?.grid.feedPaths })
  }
  let entriesAdvanced = false
  const advanceFailedEntries = (failedJobs: CircuitJob[]) => {
    if (!failedJobs.length) return
    entriesAdvanced = true
    const fields = failedJobs.filter((job) => job.entryKey)
    budget.pendingEntryKeys = new Set(fields.map((job) => job.entryKey!))
    const rooms = new Set(failedJobs.filter((job) => !job.entryKey).flatMap((job) => job.roomMembers?.map((room) => room.key) ?? []))
    budget.entryVariants ??= new Map(); budget.fieldEntryVariants ??= new Map()
    // A room can contain several coils with different approach directions.
    // Change only the failed field's inlet; rotating all its neighbours
    // together can undo the entrances that already connected successfully.
    for (const job of fields) budget.fieldEntryVariants.set(job.entryKey!, (job.entryVariant ?? 0) + 1)
    for (const room of rooms) budget.entryVariants.set(room, (budget.entryVariants.get(room) ?? 0) + 1)
    // After genuinely different entrances, try another feasible allocation
    // within the authorised capacity. A different room distribution can
    // remove a shared approach bottleneck without adding another group.
    if (([...rooms].some((room) => budget.entryVariants!.get(room)! >= 2) ||
      fields.some((job) => budget.fieldEntryVariants!.get(job.entryKey!)! >= 4)) &&
      (budget.allocationVariant ?? 0) + 1 < (budget.allocationAlternatives ?? 1) && budget.allocationBaseTargets) {
      // Change one search dimension at a time. These entrances belong to
      // the layout just attempted; incrementing them as well skips the
      // combination of the next allocation with the current entrances.
      for (const room of rooms) budget.entryVariants.set(room, budget.entryVariants.get(room)! - 1)
      for (const job of fields) budget.fieldEntryVariants.set(job.entryKey!, job.entryVariant ?? 0)
      budget.pendingEntryKeys = undefined
      budget.allocationVariant = (budget.allocationVariant ?? 0) + 1
      budget.roomTargets = new Map(budget.allocationBaseTargets)
      budget.areaTargetsFixed = false
      budget.roomCandidates?.clear()
    }
  }

  let entryConflict: Point | undefined
  const obstructedEntry = jobs.findIndex((_, index) => {
    entryConflict = heatingEntryTangentConflict(coils[index], [...coils.filter((_, i) => i !== index), ...preserved]) ??
      heatingRasterTangentConflict(grid, geometryFor(coils[index]).points, radius, feedWallOptions)
    return Boolean(entryConflict)
  })
  if (obstructedEntry >= 0) {
    budget.onRouteFailure?.('portal', entryConflict ?? geometryFor(coils[obstructedEntry]).points[0], common[obstructedEntry].circuitId)
    const message = `${jobs[obstructedEntry].roomName}: te weinig vrije tangentruimte voor een aansluiting met R${limits.minBendRadiusMm}.`
    if (search) search.lastFailure = message
    if (!budget.reserveAccess) { budget.reserveAccess = true; return { retry: { lengthPass, mergeVariant } } }
    if (mergeVariant < 7) advanceFailedEntries([jobs[obstructedEntry]])
    if (mergeVariant < 7) return { retry: { lengthPass, mergeVariant: mergeVariant + 1 } }
    throw new Error(message)
  }
  const obstacles = heatingObstacleBounds(scene, shapeBounds, scale)
  const lanes = budget.reserveAccess && jobs.some((job) => (job.roomMembers?.length ?? 0) > 1) ? heatingFeedLanes(grid, position, settings.spacingMm, settings.diameterMm, scale) : undefined
  const wallDistances = !isConnectionZone ? heatingWallDistances(grid) : undefined
  const wallBand = drawingUnitsForMetres(.25, scale) / grid.step
  const wallAccess = {
    ...feedWallOptions,
    // Prefer the wall-side strip, but permit a short move away for the door,
    // collector or coil inlet. Wall checks and pipe clearance remain hard.
    ...(wallDistances ? { cellPenalty: Float32Array.from(wallDistances, steps => Math.min(.35, Math.max(0, steps - wallBand) * .035)) } : {}),
    ...(lanes ? { lanePitchCells: lanes.pitchCells, lanePenalty: lanes.penalty } : {}),
    wallEntryPenalty: drawingUnitsForMetres(2, scale) / grid.step,
    manifoldAccess: { point: { x: position.x + width / 2, y: portY }, radius: drawingUnitsForMetres(1, scale),
      entryPenalty: drawingUnitsForMetres(.25, scale) / grid.step }
  }
  const prefixes = new WeakMap<number[], number[] | null>()
  const prefixFor = (stem: number[]) => {
    if (prefixes.has(stem)) return prefixes.get(stem)!
    const blocked = new Set(baseOccupied)
    for (const cell of stem) if (!occupied.has(cell)) blocked.delete(cell)
    const routed = routeHeating(grid, stem[0], stem.at(-1)!, { ...wallAccess, radiusCells,
      startDirection: outward * grid.width, endDirection: fanDirection, occupied: blocked, checkpoint })
    const candidates = [routed, stem].filter((path): path is number[] => Boolean(path) && path.every((cell) => cell >= 0 && !grid.obstacle[cell] && heatingWallAllowed(grid, cell, wallAccess) && (cell === path[0] || cell === path.at(-1) || !blocked.has(cell))))
      .filter((path) => {
        const pipe = createHeatingPipe('prefix-check', routePoints(path), { ...heatingDefaults('pipe', scale), ...settings, automatic: true })
        const geometry = heatingPipeGeometry(pipe)
        return geometry.bends.every((bend) => bend.radiusMm + .1 >= limits.minBendRadiusMm) && !heatingCurveWallConflict(grid, geometry.pieces, wallAccess)
      })
    const rank = (path: number[]) => {
      let penetrations = 0, turns = 0
      for (let i = 1; i < path.length; i++) {
        if (grid.wall[path[i]] && !grid.door[path[i]] && (!grid.wall[path[i - 1]] || grid.door[path[i - 1]])) penetrations++
        if (i > 1 && path[i] - path[i - 1] !== path[i - 1] - path[i - 2]) turns++
      }
      return [penetrations, turns, path.length]
    }
    candidates.sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] })
    const path = candidates[0] ?? null
    prefixes.set(stem, path); return path
  }
  const tooLongRooms = new Set<string>(), tooLongCircuits = new Set<number>(), bundleOverruns = new Map<string, { excess: number; loopM: number }>()
  type Connection = { index: number; parts: RectShape[]; paths: number[][]; reserved: number[] }
  const accessTail = (root: number, direction: number) => {
    const path = [root], room = grid.room[root], tangent = Math.ceil(radiusCells / 2)
    let outside = 0
    for (let n = 1; n <= Math.max(grid.width, grid.height); n++) {
      const cell = root + direction * n, previous = path.at(-1)!
      if (cell < 0 || cell >= grid.wall.length || Math.abs(cell % grid.width - previous % grid.width) + Math.abs(Math.floor(cell / grid.width) - Math.floor(previous / grid.width)) !== 1 || grid.obstacle[cell] || !heatingWallAllowed(grid, cell, wallAccess) || occupied.has(cell)) return null
      path.push(cell)
      if (grid.room[cell] !== room) outside++; else outside = 0
      if (outside >= tangent && !grid.wall[cell]) return path
    }
    return null
  }
  const accessTails = jobs.map((job) => [accessTail(job.cells[0], job.cells[0] - job.cells[1]), accessTail(job.cells.at(-1)!, job.cells.at(-1)! - job.cells.at(-2)!)])
  const pairingReach = Math.ceil(drawingUnitsForMetres((2 * limits.minBendRadiusMm + settings.spacingMm) / 1000, scale) / grid.step)
  const roomBands = new Map<string, Set<number>>()
  const roomBand = (index: number) => {
    const job = jobs[index], keys = new Set(job.roomMembers?.map((room) => room.key) ?? [job.roomKey ?? job.roomName])
    const key = [...keys].sort().join('|')
    const cached = roomBands.get(key)
    if (cached) return cached
    // A joined coil can start in a doorway (native room id 0), and can serve
    // several rooms. Its corridor belongs to that complete zone, not a lookup
    // of the first endpoint in the original, unmerged room raster.
    const queue = [...new Set([...grid.rooms.filter((room) => keys.has(heatingRoomKey(room))).flatMap((room) => room.cells), ...job.cells])], band = new Set(queue)
    let read = 0, end = queue.length
    for (let n = 0; n < pairingReach; n++) {
      while (read < end) {
        if (read % 4096 === 0) checkpoint()
        const cell = queue[read++], x = cell % grid.width, y = Math.floor(cell / grid.width)
        for (const next of [x ? cell - 1 : -1, x + 1 < grid.width ? cell + 1 : -1, y ? cell - grid.width : -1, y + 1 < grid.height ? cell + grid.width : -1]) if (next >= 0 && !band.has(next)) { band.add(next); queue.push(next) }
      }
      end = queue.length
    }
    roomBands.set(key, band); return band
  }
  const pair = (index: number, reverse: boolean, returnFirst: boolean, blocked: Set<number>, completed: Connection[], guided = true, viaAccess = false): Connection | null => {
    if (isConnectionZone && guided) return null
    const cells = reverse ? [...jobs[index].cells].reverse() : jobs[index].cells, first = cells[0], last = cells.at(-1)!
    const [aStem, bStem] = stems[index], firstDirection = cells[1] - first, lastDirection = last - cells.at(-2)!
    const inlet = viaAccess ? accessTails[index][reverse ? 1 : 0] : [first], outlet = viaAccess ? accessTails[index][reverse ? 0 : 1] : [last]
    if (!inlet || !outlet) { budget.onRouteFailure?.('portal', grid.point(first)); return null }
    const inletAccess = inlet.at(-1)!, outletAccess = outlet.at(-1)!
    const aPrefix = guided ? prefixFor(aStem) : [aStem[0]], bPrefix = guided ? prefixFor(bStem) : [bStem[0]]
    if (!aPrefix || !bPrefix) { budget.onRouteFailure?.('fan', grid.point(aStem[0])); return null }
    const departure = guided ? fanDirection : aStem[1] - aStem[0]
    const returnDeparture = guided ? fanDirection : bStem[1] - bStem[0]
    const routingGrid = guided ? apronGrid : grid
    const used = new Set(occupied)
    for (const connection of completed) for (const cell of connection.reserved) used.add(cell)
    const localBlocked = guided ? new Set(blocked) : new Set(used)
    if (viaAccess) for (let i = 0; i < jobs.length; i++) if (i !== index) for (const tail of accessTails[i]) if (tail) for (const cell of tail) localBlocked.add(cell)
    if (!guided) for (let i = 0; i < jobs.length; i++) if (i !== index) {
      for (const path of [...escapes[i].slice(2), ...stems[i].map((stem) => stem.slice(0, Math.ceil(radiusCells / 2) + 1))]) for (const cell of path) localBlocked.add(cell)
    }
    for (const stem of [aStem, bStem]) for (const cell of stem) if (!used.has(cell)) localBlocked.delete(cell)
    for (const escape of escapes[index]) for (const cell of escape) if (!used.has(cell) && !stemCells.has(cell)) localBlocked.delete(cell)
    for (const tail of [inlet, outlet]) for (const cell of tail) if (!used.has(cell) && !stemCells.has(cell)) localBlocked.delete(cell)
    if (guided) for (const path of [aPrefix, bPrefix]) for (const cell of path) localBlocked.add(cell)
    const aBlocked = new Set(localBlocked)
    const coilStartEscape = escapes[index][reverse ? 3 : 2], coilEndEscape = escapes[index][reverse ? 2 : 3]
    for (const cell of returnFirst ? [...escapes[index][0], ...coilStartEscape] : [...escapes[index][1], ...coilEndEscape]) aBlocked.add(cell)
    for (const cell of returnFirst ? inlet : outlet) aBlocked.add(cell)
    const aOptions = { ...wallAccess, radiusCells, occupied: aBlocked, checkpoint,
      startDirection: returnFirst ? lastDirection : departure, endDirection: returnFirst ? -returnDeparture : firstDirection }
    checkHeatingDeadline(budget)
    if (--budget.routes < 0) return null
    const a = returnFirst ? routeHeating(routingGrid, outletAccess, bPrefix.at(-1)!, aOptions) : routeHeating(routingGrid, aPrefix.at(-1)!, inletAccess, aOptions)
    if (!a) { budget.onRouteFailure?.('first-route', grid.point(returnFirst ? last : first)); return null }
    const pairedCorridor = heatingRouteCorridor(grid, a, pairingReach)
    const bOptions = { ...wallAccess, radiusCells, occupied: new Set([...localBlocked, ...a]), checkpoint,
      requiredCorridor: pairedCorridor,
      preferredDoors: heatingSharedDoors(grid, [...a, ...inlet, ...outlet]),
      preferredCorridor: heatingRouteCorridor(grid, a, Math.max(2, Math.ceil(drawingUnitsForMetres(settings.diameterMm * .002, scale) / grid.step))),
      startDirection: returnFirst ? departure : lastDirection, endDirection: returnFirst ? firstDirection : -returnDeparture }
    for (const cell of returnFirst ? outlet : inlet) bOptions.occupied.add(cell)
    const secondStart = returnFirst ? aPrefix.at(-1)! : outletAccess, secondEnd = returnFirst ? inletAccess : bPrefix.at(-1)!
    const makeConnection = (b: number[]): Connection | null => {
      const supply = [...aPrefix.slice(0, -1), ...(returnFirst ? b : a), ...inlet.slice(0, -1).reverse()], returning = [...outlet.slice(0, -1), ...(returnFirst ? a : b), ...bPrefix.slice(0, -1).reverse()]
      const loop = reverse ? createHeatingPipe(ids[index][0], openHeatingTurns(jobs[index].points ? [...jobs[index].points!].reverse() : routePoints(cells), radius, drawingUnitsForMetres(settings.diameterMm / 1000, scale)), coils[index].heating!) : coils[index]
      const loopPoints = geometryFor(loop).points
      const parts = [loop, createHeatingPipe(ids[index][1], exactConnectionEnd(exactConnectionEnd(routePoints(supply), physicalPort(index, 0), true), loopPoints[0], false), { ...common[index], name: `${common[index].circuitId} aanvoer`, pipeRole: 'supply' }),
        createHeatingPipe(ids[index][2], exactConnectionEnd(exactConnectionEnd(routePoints(returning), physicalPort(index, 1), false), loopPoints.at(-1)!, true), { ...common[index], name: `${common[index].circuitId} retour`, pipeRole: 'return' })]
      for (const part of parts) {
        const conflict = heatingCurveWallConflict(grid, geometryFor(part).pieces, wallAccess)
        if (conflict) { budget.onRouteFailure?.('wall', conflict, 'Afgeronde leiding raakt een muur buiten de deur of toegestane doorvoer.'); return null }
      }
      if (parts.reduce((sum, part) => sum + drawingLengthMetres(geometryFor(part).length, scale), 0) + limits.allowanceM > limits.maxCircuitLengthM + .05) { budget.onRouteFailure?.('length', grid.point(first)); tooLongRooms.add(jobs[index].roomKey ?? jobs[index].roomName); return null }
      const geometry = checkHeatingPlan([...preserved, ...coils.filter((_, i) => i !== index && !completed.some((c) => c.index === i)), ...completed.flatMap((c) => c.parts), ...parts], [], settings.design, obstacles,
        { focusPipeIds: new Set(parts.map((part) => part.id)), checkpoint, geometryFor, stopOnConflict: true })
      const conflict = geometry.issues.find((issue) => issue.severity === 'error' && ['collision', 'bend', 'obstacle'].includes(issue.code))
      if (conflict) { budget.onRouteFailure?.(conflict.code, conflict.point ?? grid.point(first), conflict.message); return null }
      const reserved = new Set([...supply, ...returning])
      for (const pipe of parts.slice(1)) for (const piece of geometryFor(pipe).pieces) {
        const clearance = drawingUnitsForMetres(settings.diameterMm / 1000, scale)
        const minX = Math.max(0, Math.floor((Math.min(piece.a.x, piece.b.x) - clearance - grid.origin.x) / grid.step)), maxX = Math.min(grid.width - 1, Math.ceil((Math.max(piece.a.x, piece.b.x) + clearance - grid.origin.x) / grid.step))
        const minY = Math.max(0, Math.floor((Math.min(piece.a.y, piece.b.y) - clearance - grid.origin.y) / grid.step)), maxY = Math.min(grid.height - 1, Math.ceil((Math.max(piece.a.y, piece.b.y) + clearance - grid.origin.y) / grid.step))
        for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
          const cell = y * grid.width + x
          if (segmentDistance(grid.point(cell), piece.a, piece.b) < clearance - 1e-6) reserved.add(cell)
        }
      }
      tooLongRooms.delete(jobs[index].roomKey ?? jobs[index].roomName)
      return { index, parts, paths: [supply, returning], reserved: [...reserved] }
    }
    for (const mode of ['paired', 'room', 'unrestricted'] as const) {
      if (mode === 'room') {
        for (const cell of roomBand(index)) pairedCorridor.add(cell)
      }
      if (budget.routes <= 0) return null
      budget.routes--
      // The first tube's corridor is a preference, not a physical wall.
      // Try the return outside it only after the tighter searches fail.
      const b = routeHeating(routingGrid, secondStart, secondEnd,
        mode === 'unrestricted' ? { ...bOptions, requiredCorridor: undefined } : bOptions)
      if (b) {
        const connection = makeConnection(b)
        if (connection) return connection
      } else budget.onRouteFailure?.('second-route', grid.point(secondStart))
    }
    return null
  }

  const inletRetries = () => (isConnectionZone ? [] : [...tooLongCircuits].map((index) => jobs[index]))
    .filter((job) => job.entryKey && !budget.lengthRetries?.has(`inlet:${job.entryKey}`))
  let bundleTried = false, measuredLength: HeatingScheduleRow | undefined
  // Raster flow feeds keep square jogs right at a coil inlet or a door jamb.
  // Replace the feed pair of a circuit that fails its focused audit with
  // rounded variants of the same corridors; both are audited together.
  const repairFeeds = (connections: Connection[]) => {
    const diameter = drawingUnitsForMetres(settings.diameterMm / 1000, scale)
    const errorCount = (parts: RectShape[], context: Shape[], stop = true) =>
      parts.filter((part) => heatingCurveWallConflict(grid, geometryFor(part).pieces, wallAccess)).length +
      checkHeatingPlan([...preserved, ...context, ...parts], [], settings.design, obstacles, { focusPipeIds: new Set(parts.map((part) => part.id)), checkpoint, geometryFor, strictTubeClearance: true, ...(stop ? { stopOnConflict: true } : {}) })
        .issues.filter((issue) => issue.severity === 'error' && ['collision', 'bend', 'obstacle'].includes(issue.code)).length
    const feedErrors = (parts: RectShape[], context: Shape[]) => errorCount(parts, context) > 0
    const feeds = () => connections.flatMap((connection) => connection.parts.slice(1))
    // A longer rounded corridor must still keep the circuit within its cut length.
    const fits = (parts: RectShape[]) => parts.reduce((sum, part) => sum + drawingLengthMetres(geometryFor(part).length, scale), limits.allowanceM) <= limits.maxCircuitLengthM + .05
    const inletOf = (connection: Connection, role: number) => {
      const coil = geometryFor(coils[connection.index]).points
      return role === 1 ? [coil[0], coil[1]] : [coil.at(-1)!, coil.at(-2)!]
    }
    // Guides run from the manifold to the coil inlet on the raster corridor.
    const guides = new Map<RectShape, Point[]>()
    for (const connection of connections) for (const role of [1, 2]) {
      const part = connection.parts[role], original = geometryFor(part).points
      const cells = role === 1 ? connection.paths[0] : [...connection.paths[1]].reverse()
      const port = role === 1 ? original[0] : original.at(-1)!
      guides.set(part, exactConnectionEnd(exactConnectionEnd(routePoints(cells), port, true), inletOf(connection, role)[0], false))
    }
    const build = (connection: Connection, role: number, vertices: Point[]) => {
      const part = connection.parts[role], [inlet, next] = inletOf(connection, role)
      const candidate = createHeatingPipe(part.id, openHeatingTurns(role === 1 ? vertices : [...vertices].reverse(), radius, diameter), part.heating!)
      const geometry = geometryFor(candidate).points
      const end = role === 1 ? geometry.at(-1)! : geometry[0], before = role === 1 ? geometry.at(-2)! : geometry[1]
      const u = { x: end.x - before.x, y: end.y - before.y }, v = { x: next.x - inlet.x, y: next.y - inlet.y }
      if (Math.hypot(end.x - inlet.x, end.y - inlet.y) > 1e-6 || u.x * v.x + u.y * v.y < .999 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) return
      guides.set(candidate, vertices)
      return candidate
    }
    // A bundle squeezed against a door jamb moves as one corridor: every
    // feed run beside the contact shifts by the same distance.
    const shiftRun = (route: Point[], index: number, shift: number) => {
      const a = route[index], b = route[index + 1], axis = Math.abs(a.x - b.x) < 1e-7 ? 'x' : Math.abs(a.y - b.y) < 1e-7 ? 'y' : undefined
      if (!axis || index < 1 || index + 2 >= route.length) return
      const along = axis === 'x' ? 'y' : 'x', before = route[index - 1], after = route[index + 2]
      if (Math.abs(before[along] - a[along]) > 1e-7 || Math.abs(after[along] - b[along]) > 1e-7) return
      const entry = a[axis] - before[axis], exit = after[axis] - b[axis]
      if (entry * (entry + shift) <= 0 || exit * (exit - shift) <= 0) return
      return route.map((p, i) => i === index || i === index + 1 ? { ...p, [axis]: p[axis] + shift } : p)
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      checkpoint()
      const hit = feeds().map((part) => heatingCurveWallConflict(grid, geometryFor(part).pieces, wallAccess)).find(Boolean)
      if (!hit) break
      let best: { parts: RectShape[][]; errors: number } = { parts: [], errors: errorCount(feeds(), coils, false) }
      for (const vertical of [true, false]) for (const shift of [grid.step, -grid.step, grid.step * 2, -grid.step * 2, grid.step * 3, -grid.step * 3]) {
        const parts = connections.map((connection) => [connection.parts[0], ...[1, 2].map((role) => {
          const part = connection.parts[role], route = smoothHeatingFlowLanes(guides.get(part)!, radius, 0)
          let nearest = -1, distance = 8 * grid.step
          for (let i = 1; i + 2 < route.length; i++) {
            if ((Math.abs(route[i].x - route[i + 1].x) < 1e-7) !== vertical) continue
            const d = segmentDistance(hit, route[i], route[i + 1])
            if (d < distance) { distance = d; nearest = i }
          }
          const moved = nearest >= 0 ? shiftRun(route, nearest, shift) : undefined
          return moved && build(connection, role, moved) || part
        })])
        if (!parts.every(fits)) continue
        const errors = errorCount(parts.flatMap((p) => p.slice(1)), coils, false)
        if (errors < best.errors) best = { parts, errors }
      }
      if (!best.parts.length) break
      best.parts.forEach((parts, index) => { connections[index].parts = parts })
    }
    const variants = (connection: Connection, role: number) => {
      const guide = guides.get(connection.parts[role])!, offsets = [0, -radius / 2, radius / 2, -radius, radius]
      const rounded = offsets.map((offset) => smoothHeatingFlowLanes(guide, radius, offset))
      const candidates = [...rounded, ...openHeatingFlowTerminal(guide, radius, grid.step)]
      for (const path of rounded) for (const variant of roundHeatingFlowInlet(path, radius))
        candidates.push(variant, ...[...shiftHeatingInletLane(variant, radius, grid.step)].slice(0, 16))
      const tried = new Set<string>(), result: RectShape[] = []
      for (const vertices of candidates) {
        const key = JSON.stringify(vertices)
        if (tried.has(key)) continue
        tried.add(key)
        const candidate = build(connection, role, vertices)
        if (candidate) result.push(candidate)
      }
      return result
    }
    const feedsExcept = (connection: Connection, skip = new Set<Connection>()) =>
      connections.filter((other) => other !== connection && !skip.has(other)).flatMap((other) => other.parts.slice(1))
    const failing = new Set(connections.filter((connection) => feedErrors(connection.parts.slice(1), [...coils, ...feedsExcept(connection)])))
    // Repair against the sound circuits first, so two faulty neighbours do
    // not reject each other's rounded corridors; the final audit sees all.
    for (let round = 0; round < 2 && failing.size; round++) for (const connection of connections) {
      if (!failing.has(connection)) continue
      checkpoint()
      const context = [...coils, ...feedsExcept(connection, round ? undefined : failing)]
      if (round && !feedErrors(connection.parts.slice(1), context)) { failing.delete(connection); continue }
      const choices = [1, 2].map((role) => {
        const valid: RectShape[] = []
        for (const candidate of [connection.parts[role], ...variants(connection, role)]) {
          checkpoint()
          if (!feedErrors([candidate], context)) valid.push(candidate)
          if (valid.length === 24) break
        }
        return valid
      })
      const pairs = choices[0].flatMap((supply, i) => choices[1].map((back, j) => ({ supply, back, rank: i + j }))).sort((a, b) => a.rank - b.rank)
      for (const { supply, back } of pairs) {
        checkpoint()
        if (!fits([connection.parts[0], supply, back]) || feedErrors([supply, back], context)) continue
        connection.parts[1] = supply; connection.parts[2] = back
        failing.delete(connection)
        break
      }
    }
  }
  const bundleConnections = (): Connection[] | null => {
    bundleTried = true
    budget.onConnectionCandidate?.([], coils, jobs)
    const reach = Math.ceil(radiusCells / 2)
    const sourceStubs = (zone?.stubs ?? stems.flat().map((stem) => Array.from({ length: reach + 1 }, (_, n) => stem[0] + outward * n * grid.width)))
      .filter((stub) => stub.every((cell, i) => cell >= 0 && !grid.obstacle[cell] && heatingWallAllowed(grid, cell, wallAccess) && ((!isConnectionZone && !i) || !occupied.has(cell))))
    if (sourceStubs.length < jobs.length * 2) { budget.onRouteFailure?.('bundle-sources', position, `${sourceStubs.length} vrije uiteinden voor ${jobs.length * 2} leidingen`); return null }
    // Flow needs only the entrance heading, not a solid R80-long control leg.
    // The complete physical bends are searched and audited separately.
    const targetStubs = jobs.flatMap((job, index) => [[job.cells[0], ...escapes[index][2].slice(0, 1)], [job.cells.at(-1)!, ...escapes[index][3].slice(0, 1)]])
    const blocked = grid.obstacle.slice(), immutable = new Set<number>()
    if (zone) for (const cell of zone.interior) blocked[cell] = 1
    for (const cell of occupied) if (cell >= 0) blocked[cell] = 1
    for (const stub of [...sourceStubs, ...targetStubs]) {
      if (stub.some((cell, i) => cell < 0 || grid.obstacle[cell] || !heatingWallAllowed(grid, cell, wallAccess) || i > 0 && occupied.has(cell))) { budget.onRouteFailure?.('bundle-tangent', grid.point(stub[0]), 'Een rechte aansluiting is geblokkeerd.'); return null }
      for (const cell of stub.slice(0, -1)) { blocked[cell] = 1; immutable.add(cell) }
    }
    const sources = sourceStubs.map((stub) => stub.at(-1)!), goals = targetStubs.map((stub) => stub.at(-1)!)
    const doorSourceIndices = sourceStubs.flatMap((stub, index) =>
      stub.some((cell) => grid.wall[cell] && !grid.door[cell]) ? [] : [index])
    for (const cell of [...sources, ...goals]) if (blocked[cell]) { budget.onRouteFailure?.('bundle-overlap', grid.point(cell), 'Rechte aansluitingen overlappen elkaar.'); return null }
    budget.onBundleGrid?.({ grid, blocked, sourceStubs, targetStubs, permittedWallCells: wallAccess.permittedWallCells, coils, jobs,
      feedPaths: heatingFeedReservations.get(budget)?.at(-1)?.grid.feedPaths })
    for (let trial = 0; trial < 3; trial++) {
      checkpoint()
      if (budget.routes < goals.length) return null
      budget.routes -= goals.length
      const blockedGoals = new Set<number>()
      const competingEntries = new Set(jobs.map(job => grid.room[job.cells[0]])).size > 1
      const roomFirst = !isConnectionZone && trial === 0 && competingEntries
      const pairOrder: number[] = []
      const routeOrder = { roomFirst, onStartPair: (index: number) => {
        pairOrder.push(index)
        budget.onProgress?.({ phase: 'connections', circuits: jobs.length, completedCircuits: pairOrder.length - 1,
          roomName: jobs[index].roomName, attempt: lengthPass * 8 + mergeVariant + 1 })
      } }
      const doorPaths = routeHeatingBundle(grid, doorSourceIndices.map((index) => sources[index]), goals, blocked, { checkpoint, ...routeOrder, cellPenalty: wallAccess.cellPenalty })
        ?.map((path) => ({ ...path, source: doorSourceIndices[path.source] }))
      if (!doorPaths) pairOrder.length = 0
      const preferPassage = new Set(jobs.map((job) => job.roomKey)).size === 1 &&
        heatingFeedReservations.get(budget)?.at(-1)?.grid.feedPaths?.some((path) => path.some((cell) => grid.wall[cell] && !grid.door[cell]))
      const paths = (preferPassage ? null : doorPaths) ?? routeHeatingBundle(grid, sources, goals, blocked, { ...wallAccess, ...routeOrder, checkpoint, onBlocked: (targets) => targets.forEach((target) => { blockedGoals.add(target); const index = Math.floor(target / 2); budget.patternFallbackRooms?.add(jobs[index].roomKey ?? jobs[index].roomName); budget.onRouteFailure?.('bundle-entry', grid.point(goals[target]), `${common[index].circuitId}: ${target % 2 ? 'retour' : 'aanvoer'} niet bereikbaar`) }) }, (done) =>
        budget.onProgress?.({ phase: 'connections', circuits: jobs.length, completedCircuits: Math.floor(done / 2), attempt: lengthPass * 8 + mergeVariant + 1 }))
        ?? doorPaths
      if (!paths) {
        // A disconnected raster inlet needs a different physical entrance too.
        // Changing only the pattern flag leaves area-kernel geometry identical.
        advanceFailedEntries([...new Set([...blockedGoals].map((goal) => jobs[Math.floor(goal / 2)]))])
        return null
      }
      const refinementKey = JSON.stringify(coils.map((coil) => geometryFor(coil).points))
      if (budget.connectionRefinement?.key !== refinementKey) {
        const previous = budget.connectionRefinement
        const progress = previous?.state.priority
        const resumedSeed = progress?.seed && progress.seed.next > (progress.bestSeed?.completed ?? 0)
          ? progress.seed.routes : progress?.bestSeed?.routes
        const old = progress?.solution ?? resumedSeed ?? progress?.root
        const warmPairs = [...previous?.state.warmPairs ?? []]
        const oldCoils = previous ? JSON.parse(previous.key) as Point[][] : []
        const preferredPrefix = resumedSeed ? [...new Set(resumedSeed.refined.map((goal) => goal >> 1))]
          .filter((index) => resumedSeed.refined.includes(index * 2) && resumedSeed.refined.includes(index * 2 + 1))
          .map((index) => heatingConnectionEntryKey(oldCoils[index])) : previous?.state.preferredPrefix
        if (old) for (const [index, points] of oldCoils.entries()) {
          const prepared = progress?.root
          const accepted = old.refined.includes(index * 2) && old.refined.includes(index * 2 + 1)
          const pair = progress?.solution || accepted ? old : prepared
          if (!pair) continue
          if (pair === prepared && index >= (progress?.rootDone ?? 0)) continue
          const coilKey = JSON.stringify(points)
          const existing = warmPairs.findIndex((hint) => hint.coilKey === coilKey)
          if (existing >= 0) warmPairs.splice(existing, 1)
          warmPairs.push({ coilKey, points: pair.points.slice(index * 2, index * 2 + 2),
            bendRadiusMm: pair.bendRadiusMm.slice(index * 2, index * 2 + 2) })
        }
        // A changed inlet does not invalidate every other room. These are
        // hints only: the refiner rechecks them against the complete new floor.
        budget.connectionRefinement = { key: refinementKey, state: { warmPairs: warmPairs.slice(-32), preferredPrefix } }
      }
      const preferredMaxM = Math.min(settings.preferredCircuitLengthM ?? limits.maxCircuitLengthM, limits.maxCircuitLengthM)
      const preferredLimit = Symbol('preferred-connection-search-limit')
      // The preferred limit is a bounded first search, not a new product limit.
      const refine = () => refineHeatingConnectionBundle(grid, paths, sourceStubs, targetStubs, coils,
        budget.connectionRefinement!.relaxed || preferredMaxM >= limits.maxCircuitLengthM ? settings :
          { ...settings, design: { ...settings.design, maxCircuitLengthM: preferredMaxM } }, scale,
        { state: budget.connectionRefinement.state, scene, sourcePosition: zone ? position : undefined, sourceRadiusMm: Math.max(500, zone?.radiusMm ?? 1500), routeOptions: wallAccess, permittedWallCells: wallAccess.permittedWallCells ?? new Set(), obstacles, preserved,
          checkpoint: () => {
            checkpoint()
            const refinement = budget.connectionRefinement!
            if (!refinement.relaxed && preferredMaxM < limits.maxCircuitLengthM &&
              Date.now() >= (refinement.preferredDeadline ??= Date.now() + 30_000)) throw preferredLimit
          },
          entryWitnesses: heatingAreaFieldsCache.get(budget)?.selection.witnesses,
          onPreparedPair: (circle, feeds) => {
            if (!isConnectionZone) return true
            const rows = heatingSchedule([coils[circle], ...feeds]), row = rows[0]
            if (!row || (row.cutM ?? row.totalM) <= limits.maxCircuitLengthM + .05) return true
            // Feed back this physically measured approach immediately. A later
            // difficult room must not block repartitioning an overlong body.
            rememberHeatingMeasuredLeads(budget, grid, [coils[circle]], rows, limits.maxCircuitLengthM, scale, true)
            measuredLength = row
            return false
          },
          onProgress: (done, preparedCircuits, routeAttempts) => budget.onProgress?.({ phase: 'connections', circuits: jobs.length, preparedCircuits, routeAttempts, completedCircuits: Math.floor(done / 2), attempt: lengthPass * 8 + mergeVariant + 1 }) })
      let physical: ReturnType<typeof refine> | undefined
      let preferredTimedOut = false
      // The priority search is useful at competing room entrances, but can
      // starve the direct router on a single door or a large fixed-port fan.
      if (isConnectionZone || (settings.connectionMode === 'ports' && competingEntries && jobs.length <= 4 && trial === 0 && !preserved.length)) {
        try { physical = refine() } catch (error) {
          if (error !== preferredLimit) throw error
          preferredTimedOut = true
        }
      }
      if (isConnectionZone && (preferredTimedOut || physical && physical.refined.length !== paths.length &&
        !physical.failures.some((failure) => failure.reason === 'measured-length')) && !budget.connectionRefinement.relaxed &&
        preferredMaxM < limits.maxCircuitLengthM) {
        budget.connectionRefinement = { key: refinementKey, relaxed: true, state: { warmPairs: budget.connectionRefinement.state.warmPairs } }
        physical = refine()
      }
      // The refiner may reassign sources. Only accept a complete one-to-one
      // mapping to the actual ports; otherwise use the raster bundle below.
      if (!isConnectionZone && physical) {
        const { sources, points, refined } = physical
        if (refined.length !== paths.length || new Set(sources).size !== paths.length ||
          sources.some((source, goal) => {
            const p = grid.point(sourceStubs[source][0]), q = points[goal][0]
            return !q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-6
          })) physical = undefined
      }
      if (physical && physical.refined.length !== paths.length) {
        if (physical.failures.some((failure) => failure.reason === 'measured-length')) {
          // Keep independently audited hints, but discard the old priority
          // state so a pause cannot resume oversized coils as prepared roots.
          budget.connectionRefinement = { key: refinementKey, state: { warmPairs: budget.connectionRefinement.state.warmPairs } }
          budget.onRouteFailure?.('length', position, `${measuredLength!.id}: ${(measuredLength!.cutM ?? measuredLength!.totalM).toFixed(1)} m > ${limits.maxCircuitLengthM} m`)
          return null
        }
        // Change actual field entrances on the next attempt, rather than
        // sending the same stranded seam through the router repeatedly.
        const failedJobs = [...new Set(physical.failures.map((failure) => jobs[Math.floor(failure.goal / 2)]))]
        advanceFailedEntries(failedJobs)
        for (const failure of physical.failures) {
          const connection = `${common[Math.floor(failure.goal / 2)].circuitId}: ${failure.goal % 2 ? 'retour' : 'aanvoer'}`
          const detail = failure.reason === 'inlet-probe'
            ? `${connection}: geen veilige afgeronde aansluiting gevonden binnen het zoekbudget`
            : `${connection}: geen veilige afgeronde aansluiting gevonden`
          budget.onRouteFailure?.(`connection-${failure.reason}`, failure.point, detail)
        }
        return null
      }
      const fullPaths = physical?.paths ?? paths.map((path, goal) => [...sourceStubs[path.source].slice(0, -1), ...path.cells, ...targetStubs[goal].slice(0, -1).reverse()])
      // Flow establishes a complete non-crossing bundle, but its individual
      // square steps have no bend-radius constraint. Re-route each tube with
      // direction-aware rays while retaining every other tube's corridor.
      const orderedGoals = roomFirst && pairOrder.length === jobs.length ? pairOrder.flatMap(i => [2 * i, 2 * i + 1]) : [...fullPaths.keys()]
      for (const goal of orderedGoals) {
        if (physical || budget.routes <= 0) break
        checkpoint(); budget.routes--
        const path = fullPaths[goal], others = new Set(occupied)
        for (let other = 0; other < fullPaths.length; other++) if (other !== goal) for (const cell of fullPaths[other]) others.add(cell)
        const source = sourceStubs[paths[goal].source], target = targetStubs[goal]
        const refined = roomFirst ? routeHeating(grid, path.at(-1)!, path[0], { ...wallAccess, radiusCells, occupied: others, checkpoint,
          startDirection: target[1] - target[0], endDirection: source[0] - source[1] })?.reverse() :
          routeHeating(grid, path[0], path.at(-1)!, { ...wallAccess, radiusCells, occupied: others, checkpoint,
          startDirection: source.length > 1 ? source[1] - source[0] : path[1] - path[0], endDirection: target[0] - target[1] })
        if (refined) fullPaths[goal] = refined
      }
      const connections: Connection[] = []
      for (let index = 0; index < jobs.length; index++) {
        const routes = fullPaths.slice(index * 2, index * 2 + 2), parts = [coils[index]]
        for (let role = 0; role < 2; role++) {
          const cells = role ? [...routes[role]].reverse() : routes[role], own = new Set(cells)
          // All feeds are rounded together below. Their unrounded square
          // corners are not physical obstacles; the final curve audit rejects
          // any actual crossing after both neighbouring paths are smoothed.
          const free = (p: Point) => { const cell = grid.index(p); return cell >= 0 && !grid.obstacle[cell] && (!occupied.has(cell) || own.has(cell)) }
          const physicalPoints = physical?.points[index * 2 + role]
          const points = physicalPoints ? role ? [...physicalPoints].reverse() : physicalPoints :
            openHeatingTurns(softenHeatingJogs(routePoints(cells), radius, free, grid.step), radius, drawingUnitsForMetres(settings.diameterMm / 1000, scale))
          const coilEnd = role ? geometryFor(coils[index]).points.at(-1)! : geometryFor(coils[index]).points[0]
          // Loose connection-zone ends remain at the physical search result;
          // snapping them back to a virtual hardware port would undo that route.
          const connected = physicalPoints ? points : exactConnectionEnd(exactConnectionEnd(points, physicalPort(index, role, routes[role][0]), !role), coilEnd, Boolean(role))
          parts.push(createHeatingPipe(ids[index][role + 1], connected, { ...common[index], ...(physical ? { bendRadiusMm: physical.bendRadiusMm[index * 2 + role] } : {}), name: `${common[index].circuitId} ${role ? 'retour' : 'aanvoer'}`, pipeRole: role ? 'return' : 'supply' }))
        }
        connections.push({ index, parts, paths: [routes[0], [...routes[1]].reverse()], reserved: [...routes[0], ...routes[1]] })
      }
      // Measure the bends after repairing the raster guides. The raw guide
      // can be too long because of little jogs that disappear in the repair.
      if (!physical) repairFeeds(connections)
      for (const { index, parts } of connections) {
        budget.onConnectionCandidate?.(parts, coils)
        const length = parts.reduce((sum, part) => sum + drawingLengthMetres(geometryFor(part).length, scale), 0) + limits.allowanceM
        if (length > limits.maxCircuitLengthM + .05) {
          const key = jobs[index].roomKey ?? jobs[index].roomName, excess = length - limits.maxCircuitLengthM
          tooLongCircuits.add(index); tooLongRooms.add(key)
          if (excess > (bundleOverruns.get(key)?.excess ?? 0)) bundleOverruns.set(key, { excess, loopM: drawingLengthMetres(geometryFor(coils[index]).length, scale) })
          budget.onRouteFailure?.('length', grid.point(jobs[index].cells[0]), `${common[index].circuitId}: ${length.toFixed(1)} m, grens ${limits.maxCircuitLengthM} m`)
        }
      }
      // A changed inlet is measured before the floor is redistributed.
      if (bundleOverruns.size)
        rememberHeatingMeasuredLeads(budget, grid, coils, heatingSchedule(connections.flatMap((connection) => connection.parts)), limits.maxCircuitLengthM, scale)
      if (bundleOverruns.size) return null
      const newParts = connections.flatMap((c) => c.parts.slice(1))
      const audit = checkHeatingPlan([...preserved, ...coils, ...newParts], [], settings.design, obstacles, { focusPipeIds: new Set(newParts.map((p) => p.id)), checkpoint, geometryFor })
      const errors = audit.issues.filter((issue) => issue.severity === 'error' && ['collision', 'bend', 'obstacle'].includes(issue.code))
      for (const part of [...coils, ...newParts]) {
        const point = heatingCurveWallConflict(grid, geometryFor(part).pieces, wallAccess)
        if (point) errors.push({ code: 'wall', severity: 'error', circuits: [part.heating!.circuitId!], point, message: 'Afgeronde leiding kruist een muur buiten de toegestane opening.' })
      }
      if (!errors.length) {
        if (!isConnectionZone) connections.forEach((connection) => { for (const offset of [0, 1]) {
          const goal = connection.index * 2 + offset
          const source = sourceStubs[physical?.sources[goal] ?? paths[goal].source][0], p = physicalPort(connection.index, offset, source)
          manifold.heating!.points![freePorts[connection.index] * 2 + offset] = { x: (p.x - position.x) / width, y: (p.y - position.y) / (bottom - position.y) }
        } })
        return connections
      }
      let changed = false
      for (const issue of errors) {
        if (!issue.point) continue
        budget.onRouteFailure?.(issue.code, issue.point)
        let nearest = -1, distance = Infinity
        for (const path of fullPaths) for (const cell of path) {
          if (immutable.has(cell) || sources.includes(cell) || goals.includes(cell) || blocked[cell]) continue
          const p = grid.point(cell), d = Math.hypot(p.x - issue.point.x, p.y - issue.point.y)
          if (d < distance) { distance = d; nearest = cell }
        }
        if (nearest >= 0) { blocked[nearest] = 1; changed = true }
      }
      if (!changed) return null
    }
    return null
  }

  // Backtrack whole pairs when a greedy connection blocks the next circuit.
  // Validation checks the rendered curves, not just orthogonal grid centre lines.
  budget.onProgress?.({ phase: 'connections', circuits: jobs.length, completedCircuits: 0, attempt: lengthPass * 8 + mergeVariant + 1 })
  let attempts = 0, furthestConnection = 0
  const failed = new Set<string>()
  const byDistance = jobs.map((job, index) => {
    const steps = budget.leadDistances?.[job.cells[0]]
    if (steps >= 0) return { index, distance: steps * grid.step }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const cell of job.cells) {
      const point = grid.point(cell)
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x)
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y)
    }
    return { index, distance: Math.hypot(Math.max(0, minX - position.x, position.x - maxX), Math.max(0, minY - position.y, position.y - maxY)) }
  }).sort((a, b) => b.distance - a.distance || a.index - b.index).map(({ index }) => index)
  const ascending = jobs.map((_, index) => index)
  const byLength = [...ascending].sort((a, b) => Number(tooLongCircuits.has(b)) - Number(tooLongCircuits.has(a)) || geometryFor(coils[b]).length - geometryFor(coils[a]).length)
  let connections: Connection[] | null = !jobs.length ? [] : (jobs.length > 1 || isConnectionZone || reflowId) ? bundleConnections() : null
  if (!connections && measuredLength) {
    if (lengthPass < 3) return { retry: { lengthPass: lengthPass + 1, mergeVariant: 0 } }
    if (budget.tryAllocatedCounts) {
      budget.tryAllocatedCounts = false
      return { retry: { lengthPass: 0, mergeVariant: 0 } }
    }
    throw new Error(`Geen geometrisch geldig legplan: ${measuredLength.id}: ${(measuredLength.cutM ?? measuredLength.totalM).toFixed(1)} m inclusief reserve > grens ${limits.maxCircuitLengthM} m.`)
  }
  if (!connections && bundleOverruns.size) {
    const retries = budget.lengthRetries ??= new Map(), allowances = budget.leadAllowances ??= {}
    // A feed can be overlong only because it rounds its own field to reach
    // the far inlet. Try that field's next physical inlet once before moving
    // floor to a neighbour; the new feed is measured again in full.
    const inlets = inletRetries()
    if (inlets.length) {
      for (const job of inlets) retries.set(`inlet:${job.entryKey}`, 1)
      advanceFailedEntries(inlets)
      return { retry: { lengthPass, mergeVariant } }
    }
    let changed = false
    for (const [room, { excess }] of bundleOverruns) {
      const count = retries.get(room) ?? 0
      if (count >= 2) continue
      // Transfer the measured routing excess to a neighbouring field. Changing
      // only an area factor left the same balanced cut unchanged, or created
      // extra circuits. The complete-length cost must include this allowance.
      allowances[room] = (allowances[room] ?? 0) + excess + .5
      // The polygon partitioner keys its alternatives by the room entry
      // variant; the raster-only allowance does not change those cuts.
      if (settings.requireSpiral) {
        const variants = budget.entryVariants ??= new Map()
        variants.set(room, (variants.get(room) ?? 0) + 2)
      }
      retries.set(room, count + 1); changed = true
    }
    if (changed) return { retry: { lengthPass, mergeVariant } }
  }
  const remainingLayouts = Math.max(1, MAX_HEATING_LAYOUTS - (search?.layouts.size ?? 1) + 1)
  const layoutQuota = Math.max(jobs.length * 8, Math.floor(budget.routes / remainingLayouts))
  const layoutFloor = Math.max(0, budget.routes - layoutQuota)
  let routeFloor = layoutFloor
  byLength.sort((a, b) => Number(tooLongCircuits.has(b)) - Number(tooLongCircuits.has(a)))
  const pairCache = new Map<string, Connection | null>()
  for (const order of connections || isConnectionZone ? [] : [byDistance, byLength, ascending, [...ascending].reverse()]) {
    // A promising prefix needs enough work to finish every room. Dividing the
    // layout quota into thirds stopped a valid sequence after four circuits,
    // then discarded it before even trying the next room.
    routeFloor = layoutFloor
    // Retry only the current and preceding room. Do not revisit all the completed
    // rooms whenever one new connection fails: that search grows exponentially.
    let roomNumber = -1, previousRoom = -1, furthestRoom = 0
    const roomNumbers = order.map((index) => {
      const room = grid.room[jobs[index].cells[0]]
      if (room !== previousRoom) { roomNumber++; previousRoom = room }
      return roomNumber
    })
    const search = (offset: number, blocked: Set<number>, completed: Connection[], decisions: string): Connection[] | null => {
      checkHeatingDeadline(budget)
      if (completed.length > furthestConnection) {
        furthestConnection = completed.length
        budget.onProgress?.({ phase: 'connections', circuits: jobs.length, completedCircuits: completed.length,
          roomName: jobs[order[Math.min(offset, order.length - 1)]].roomName, attempt: lengthPass * 8 + mergeVariant + 1 })
      }
      if (offset === order.length) return [...completed]
      furthestRoom = Math.max(furthestRoom, roomNumbers[offset])
      if (failed.has(decisions) || budget.routes <= routeFloor || (tooLongRooms.size && attempts >= Math.max(12, jobs.length * 2))) return null
      const index = order[offset]
      for (const reverse of [true, false]) for (const returnFirst of (order === byDistance ? [true, false] : [false, true])) {
        if (roomNumbers[offset] < furthestRoom - 1 || ++attempts > 240) return null
        const decision = `${decisions}/${index}:${+reverse}${+returnFirst}`
        let connection: Connection | null
        if (pairCache.has(decision)) connection = pairCache.get(decision)!
        else {
          connection = pair(index, reverse, returnFirst, blocked, completed, true, true) ?? pair(index, reverse, returnFirst, blocked, completed, false, true) ??
            pair(index, reverse, returnFirst, blocked, completed) ?? pair(index, reverse, returnFirst, blocked, completed, false)
          pairCache.set(decision, connection)
          if (pairCache.size > 128) pairCache.delete(pairCache.keys().next().value!)
        }
        if (!connection) continue
        // Mutate and undo the occupied mask instead of retaining a full copy of
        // every completed route at each level of the search tree.
        const added: number[] = []
        for (const cell of connection.reserved) if (!blocked.has(cell)) { blocked.add(cell); added.push(cell) }
        completed.push(connection)
        const result = search(offset + 1, blocked, completed, decision)
        completed.pop()
        for (const cell of added) blocked.delete(cell)
        if (result) return result
      }
      failed.add(decisions)
      return null
    }
    attempts = 0
    // A decision prefix uniquely determines deterministic routes; storing all
    // their cell coordinates in a fingerprint wastes memory without adding state.
    failed.clear()
    connections = search(0, baseOccupied, [], '')
    if (connections) break
  }
  if (!connections && !bundleTried && jobs.length >= 2 && budget.routes >= jobs.length * 2) connections = bundleConnections()
  if (!connections && search) {
    let failedJob = jobs[byDistance[Math.min(furthestConnection, byDistance.length - 1)]]
    const point = budget.lastRouteFailure?.point
    if (point) {
      let nearest = Infinity
      for (const job of jobs) for (const cell of job.cells) {
        const p = grid.point(cell), distance = Math.abs(p.x - point.x) + Math.abs(p.y - point.y)
        if (distance < nearest) { nearest = distance; failedJob = job }
      }
    }
    budget.patternFallbackRooms?.add(failedJob.roomKey ?? failedJob.roomName)
    if (!entriesAdvanced) advanceFailedEntries([failedJob])
    for (const room of tooLongRooms) budget.patternFallbackRooms?.add(room)
    const failedRoom = failedJob.roomName
    search.lastFailure = `${failedRoom}: geen kruisingsvrije aansluiting gevonden met R${limits.minBendRadiusMm}. Controleer de vrije ruimte bij de verdeler en de doorgang naar deze ruimte.`
  }
  if (!connections && settings.allowWallPassages !== false && mergeVariant >= 3 && !budget.internalWallCells?.size && !budget.wallFallbackTried) {
    budget.wallFallbackTried = true
    const target = budget.lastRouteFailure?.point
    if (target) {
      const passage = heatingFallbackPassage(template, position, target, scale)
      if (passage) {
        budget.wallPassage = passage; budget.leadDistances = undefined; budget.roomCandidates?.clear()
        return { retry: { lengthPass, mergeVariant: 0 } }
      }
    }
  }
  if (!connections && budget.routes <= 0) throw new Error(search?.lastFailure ?? 'Geen passende aansluiting gevonden binnen deze indeling. Kies een vrijere verdelerpositie of verdeel het grondplan over meerdere verdelers.')
  if (!connections && !budget.reserveAccess && budget.routes > 40) {
    budget.accessTargets = jobs.map((job) => grid.point(job.cells[0]))
    budget.reserveAccess = true
    return { retry: { lengthPass, mergeVariant } }
  }
  if (!connections && budget.loopFactors && budget.lastSplitVariant !== `${lengthPass}:${mergeVariant}`) {
    for (const room of tooLongRooms) {
      const previous = budget.loopFactors[room] ?? 1
      if (previous > .55) { budget.loopFactors[room] = previous * .8; budget.lastSplitVariant = `${lengthPass}:${mergeVariant}`; return { retry: { lengthPass, mergeVariant } } }
    }
  }
  if (!connections && mergeVariant < 7) return { retry: { lengthPass, mergeVariant: mergeVariant + 1 } }
  if (!connections && lengthPass < 3) return { retry: { lengthPass: lengthPass + 1, mergeVariant: 0 } }
  if (!connections && budget.tryAllocatedCounts) {
    budget.tryAllocatedCounts = false
    return { retry: { lengthPass: 0, mergeVariant: 0 } }
  }
  if (!connections) throw new Error('Geen kruisingsvrije aansluitingen met deze buigradius gevonden. Kies een vrijere verdelerpositie of verdeel het plan over meer verdelers.')
  let wallCrossings = 0
  const markedPassages: Point[] = []
  const markCrossings = (circuitId: string, paths: number[][]) => {
    for (const path of paths) {
      let insideWall = false
      for (const cell of path) {
        const crossing = Boolean(grid.wall[cell] && !grid.door[cell])
        if (crossing && !insideWall) {
          const passage = [...budget.plannedPassages ?? [], ...(budget.wallPassage ? [budget.wallPassage] : [])].find((passage) => passage.cells.has(cell))
          const p = passage?.point ?? grid.point(cell)
          const nearby = markedPassages.some((previous) => {
            const distance = Math.hypot(previous.x - p.x, previous.y - p.y)
            if (distance > 1600 / scale) return false
            const steps = Math.max(1, Math.ceil(distance / grid.step))
            return Array.from({ length: steps + 1 }, (_, index) => {
              const cell = grid.index({ x: previous.x + (p.x - previous.x) * index / steps, y: previous.y + (p.y - previous.y) * index / steps })
              return cell >= 0 && grid.wall[cell] && !grid.door[cell]
            }).every(Boolean)
          })
          if (nearby) { insideWall = true; continue }
          markedPassages.push(p)
          shapes.push({ id: nextId(), kind: 'rect', start: { x: p.x - 4, y: p.y - 4 }, end: { x: p.x + 4, y: p.y + 4 }, variant: 'circle',
            fill: 'white', stroke: '#b42318', strokeWidth: 1, generationKey: `heating-penetration:${circuitId}:${wallCrossings++}` })
        }
        insideWall = crossing
      }
    }
  }
  for (const connection of connections) {
    shapes.push(...connection.parts)
  }
  // Mark the actual curves, including joined loops and retained circuits.
  for (const pipe of [...connections.flatMap((connection) => connection.parts), ...preserved]) {
    const cells: number[] = []
    for (const piece of geometryFor(pipe).pieces) {
      const n = Math.max(1, Math.ceil(Math.hypot(piece.b.x - piece.a.x, piece.b.y - piece.a.y) / grid.step))
      for (let i = 0; i <= n; i++) cells.push(grid.index({ x: piece.a.x + (piece.b.x - piece.a.x) * i / n, y: piece.a.y + (piece.b.y - piece.a.y) * i / n }))
    }
    markCrossings(pipe.heating!.circuitId!, [cells])
  }
  if (isConnectionZone) {
    const endpoints = connections.flatMap((connection) => connection.parts.filter((part) => part.heating!.pipeRole !== 'loop').map((part) => {
      const points = geometryFor(part).points
      return part.heating!.pipeRole === 'supply' ? points[0] : points.at(-1)!
    }))
    manifold.heating!.connectionZoneRadiusMm = Math.max(zone!.radiusMm, budget.existingManifold?.heating?.connectionZoneRadiusMm ?? 0,
      ...endpoints.map((p) => Math.ceil(drawingLengthMetres(Math.hypot(p.x - position.x, p.y - position.y), scale) * 1000 / 50) * 50))
    delete manifold.heating!.points
  }
  const pipes = shapes.filter((shape) => shape.heating?.kind === 'pipe')
  const initialCoverage = measureHeatingCoverage(coverageGrid, pipes, scale, settings.spacingMm, settings.edgeMm, checkpoint, false).coverage
  if (initialCoverage.rooms.some((room) => room.gapM2 > Math.max(.05, room.eligibleM2 * .02))) {
    // Fill remaining access strips inside the same circuits. Source/coil
    // ports, endpoint directions and locked circuits remain immutable.
    budget.onProgress?.({ phase: 'checks', circuits: jobs.length + fixedIds.size })
    const fixed = new Set(preserved.map((pipe) => pipe.heating!.circuitId!))
    const mutableCircuitIds = new Set(pipes.filter((pipe) => !fixed.has(pipe.heating!.circuitId!)).map((pipe) => pipe.heating!.circuitId!))
    const repair = repairHeatingCoverageLoops(coverageGrid, pipes, settings, scale, {
      baselineCoverage: initialCoverage, obstacles, checkpoint, searchMs: 6000, maxCandidates: 96, maxAccepted: 6, mutableCircuitIds })
    const balance = repair.coverage.rooms.some((room) => room.gapM2 > Math.max(.05, room.eligibleM2 * .02))
      ? repairHeatingCoverageLoops(coverageGrid, repair.pipes, settings, scale, {
        baselineCoverage: repair.coverage, obstacles, checkpoint, searchMs: 12000, maxCandidates: 200, maxAccepted: 8,
        mutableCircuitIds, rebalanceRuns: true })
      : repair
    if (repair.changedCircuitIds.length || balance.changedCircuitIds.length) {
      const replacements = new Map(balance.pipes.map((pipe) => [pipe.id, pipe]))
      for (let i = 0; i < shapes.length; i++) if (replacements.has(shapes[i].id)) shapes[i] = replacements.get(shapes[i].id)!
      manifold.heating!.pattern = combineHeatingPatterns(balance.pipes.filter((pipe) => pipe.heating?.pipeRole === 'loop').map((pipe) => pipe.heating!.pattern))
    }
  }
  const measured = measureHeatingCoverage(coverageGrid, shapes.filter((shape) => shape.heating?.kind === 'pipe'), scale, settings.spacingMm, settings.edgeMm, checkpoint)
  manifold.heating!.coverage = measured.coverage
  manifold.heating!.wallPassages = wallCrossings
  manifold.heating!.coverage.signature = heatingCoverageSignature([...scene, ...shapes])
  for (const pipe of shapes) if (pipe.heating?.kind === 'pipe') {
    const areas = measured.areaByRoomCircuit.get(pipe.heating.circuitId!)
    const controlledRooms = new Set(pipe.heating.roomMembers?.map((r) => r.key) ?? (pipe.heating.roomKey ? [pipe.heating.roomKey] : []))
    const members = coverageGrid.rooms.flatMap((room) => controlledRooms.has(heatingRoomKey(room)) && (areas?.get(heatingRoomKey(room)) ?? 0) > .001 ? [{ key: heatingRoomKey(room), name: room.name, areaM2: areas!.get(heatingRoomKey(room))! }] : [])
    if (members.length) pipe.heating = { ...pipe.heating, roomMembers: members, roomKey: members[0].key, roomName: members.map((r) => r.name).join(' / ') }
    if (pipe.heating.pipeRole !== 'loop') continue
    const spacing = measured.spacingByCircuit.get(pipe.heating.circuitId!)
    pipe.heating = { ...pipe.heating, servedAreaM2: members.length ? members.reduce((sum, member) => sum + member.areaM2, 0) : measured.areaByCircuit.get(pipe.heating.circuitId!) ?? 0,
      ...(spacing ? { spacingMinMm: spacing.min, spacingMaxMm: spacing.max } : {}) }
  }
  let rows = heatingSchedule(shapes)
  if (lengthPass < 3 && rows.some((row) => (row.cutM ?? row.totalM) > limits.maxCircuitLengthM + .05)) {
    rememberHeatingMeasuredLeads(budget, grid, coils, rows, limits.maxCircuitLengthM, scale)
    return { retry: { lengthPass: lengthPass + 1, mergeVariant: 0 } }
  }
  budget.onProgress?.({ phase: 'checks', circuits: rows.length })
  const audit = checkHeatingPlan([...scene, ...shapes], rows, settings.design,
    heatingObstacleBounds(scene, shapeBounds, scale), { checkpoint, geometryFor, strictTubeClearance: true, reportTightClearanceMm: 5 })
  for (const shape of shapes) if (shape.heating?.kind === 'pipe' && !preserved.some((pipe) => pipe.id === shape.id)) {
    const point = heatingCurveWallConflict(grid, geometryFor(shape).pieces, wallAccess)
    if (point) throw new Error(`Geen geldig aansluittraject: ${shape.heating.circuitId} raakt een muur buiten een deur of toegestane doorvoer.`)
  }
  const invalidGeometry = audit.issues.find((issue) => issue.severity === 'error' && ['collision', 'bend', 'obstacle', 'continuity', 'length', 'capacity'].includes(issue.code))
  if (invalidGeometry) throw new Error(`Geen geometrisch geldig legplan: ${invalidGeometry.message}`)
  rows = rows.map((row) => ({ ...row, checkMessages: audit.issues.filter((issue) => issue.circuits.includes(row.id)).map((issue) => issue.message) }))
  manifold.heating!.audit = audit; manifold.heating!.rows = rows
  for (const shape of shapes) if (shape.heating?.pipeRole === 'loop') shape.heating.checks = audit.issues.filter((issue) => issue.circuits.includes(shape.heating!.circuitId!))
  const maxRows = Math.max(1, Math.floor((1384 - heatingTableSize(0).height) / HEATING_TABLE_ROW_HEIGHT))
  const tableSize = heatingTableSize(rows.length)
  const collisions = [...scene.filter((shape) => !shape.hidden && shape.kind !== 'image'), ...shapes].map(shapeBounds)
  const candidates = [
    { x: pageArea.x + pageArea.width - tableSize.width, y: pageArea.y + pageArea.height - tableSize.height },
    { x: pageArea.x, y: pageArea.y + pageArea.height - tableSize.height },
    { x: pageArea.x + pageArea.width - tableSize.width, y: pageArea.y },
    { x: pageArea.x, y: pageArea.y }
  ]
  const fits = rows.length <= maxRows && candidates.find((p) => p.x >= pageArea.x && p.y >= pageArea.y && p.x + tableSize.width <= pageArea.x + pageArea.width &&
    p.y + tableSize.height <= pageArea.y + pageArea.height && !collisions.some((b) => p.x < b.x + b.width + 24 && p.x + tableSize.width > b.x - 24 &&
      p.y < b.y + b.height + 24 && p.y + tableSize.height > b.y - 24))
  const tablePosition = fits || { x: 80, y: 80 }
  shapes.push(...createHeatingScheduleTables(rows, { ...heatingDefaults('table', scale), ...settings, pattern: manifold.heating!.pattern, name: 'Kringentabel', audit }, nextId, tablePosition))
  return { shapes, rows, tableOnSeparatePage: !fits, wallCrossings }
}


/** Each unsuccessful layout is released before the next variant starts. Recursive
 * retries would retain its grid overlays, paths and search sets on the call stack. */
export const generateAutomaticHeatingPlan = (scene: readonly Shape[], position: Point, settings: AutomaticHeatingSettings,
  scale: DrawingScale, nextId: () => string, pageArea: { x: number; y: number; width: number; height: number },
  lengthPass = 0, mergeVariant = 0, budget: HeatingWorkBudget = { routes: 600 }): AutomaticHeatingResult => {
  const canExpand = !budget.preserved?.length && !budget.reflowCircuit?.length
  // Automatic layouts must never publish a meander or mixed fallback,
  // including when the collector connections are still a draft.
  settings = { ...heatingPlanningSettings(settings, canExpand), requireSpiral: true }
  if (Object.keys(settings.roomCircuitCounts ?? {}).length) settings = { ...settings, shareSmallRooms: false }
  const session = budget.session
  const search: HeatingSearch = session?.search ?? { layouts: new Set() }
  const work: HeatingWorkBudget = session?.work ?? { ...budget, pairedEntries: false, patternFallbackRooms: new Set(budget.patternFallbackRooms), loopFactors: {}, deadline: budget.deadline ?? Date.now() + HEATING_PLANNING_SLICE_MS,
    onRouteFailure: (reason, point, detail) => { work.lastRouteFailure = { reason, point, detail }; budget.onRouteFailure?.(reason, point, detail) },
    onProgress: (value) => budget.onProgress?.({ ...value, layoutLimit: MAX_HEATING_LAYOUTS,
      attempt: Math.min(MAX_HEATING_LAYOUTS, value.phase === 'circuits' || value.phase === 'feeds' ? search.layouts.size + 1 : Math.max(1, search.layouts.size)) }) }
  work.deadline = budget.deadline ?? Date.now() + HEATING_PLANNING_SLICE_MS
  if (session) { session.work = work; session.search = search; lengthPass = session.lengthPass ?? lengthPass; mergeVariant = session.mergeVariant ?? mergeVariant }
  let best = session?.best, validLayouts = session?.validLayouts ?? 0
  const triedSpiralRooms = new Set<string>()
  let spiralTrial: { room: string; previous?: number } | undefined
  const trySpiralPartition = (plan: AutomaticHeatingResult) => {
    const fixed = new Set(work.preserved?.map((shape) => shape.id))
    const room = plan.shapes.filter((shape) => shape.heating?.kind === 'pipe' && shape.heating.pipeRole === 'loop' &&
      shape.heating.pattern !== 'spiral' && !fixed.has(shape.id))
      .sort((a, b) => (b.heating?.servedAreaM2 ?? 0) - (a.heating?.servedAreaM2 ?? 0))
      .flatMap((shape) => shape.heating?.roomMembers?.map((member) => member.key) ?? (shape.heating?.roomKey ? [shape.heating.roomKey] : []))
      .find((key) => !triedSpiralRooms.has(key) && (work.entryVariants?.get(key) ?? 0) < 2)
    if (!room) return false
    work.entryVariants ??= new Map()
    spiralTrial = { room, previous: work.entryVariants.get(room) }
    triedSpiralRooms.add(room)
    // Room partition variants advance after each pair of inlet variants.
    work.entryVariants.set(room, 2)
    return true
  }
  for (;;) {
    if (session) { session.lengthPass = lengthPass; session.mergeVariant = mergeVariant; session.best = best; session.validLayouts = validLayouts }
    work.activeLayoutKey = undefined
    let result: AutomaticHeatingResult | { retry: HeatingRetry }
    try {
      const attempt = generateHeatingAttempt(scene, position, settings, scale, nextId, pageArea, lengthPass, mergeVariant, work, search)
      if ('lanes' in attempt) return attempt.lanes
      result = attempt
    } catch (error) {
      if (error instanceof HeatingPlanningPaused) {
        if (best && heatingPlanScore(best)[1] <= 1e-6) return best
        // Replay only the interrupted attempt. Completed fields and feed
        // reservations remain cached on this same work object.
        if (work.activeLayoutKey) search.layouts.delete(work.activeLayoutKey)
        throw error
      }
      if (best && heatingPlanScore(best)[1] <= 1e-6) {
        if (spiralTrial && (error instanceof HeatingFieldAllocationFailure || error instanceof HeatingFeedReservationFailure ||
          error instanceof HeatingPlanningFailure)) {
          const { room, previous } = spiralTrial
          if (previous === undefined) work.entryVariants!.delete(room)
          else work.entryVariants!.set(room, previous)
          spiralTrial = undefined
          if (mergeVariant < 7 && trySpiralPartition(best)) { mergeVariant++; continue }
        }
        return best
      }
      if (error instanceof HeatingFieldAllocationFailure && work.pendingEntryKeys?.size) {
        // An alternative inlet may leave no valid local splice. Exhaust its
        // bounded inlet pool before reallocating all rooms or adding a coil.
        let changed = false
        for (const key of work.pendingEntryKeys) {
          const variant = work.fieldEntryVariants?.get(key) ?? 0
          if (variant + 1 < 8) { work.fieldEntryVariants!.set(key, variant + 1); changed = true }
        }
        if (changed) continue
        work.pendingEntryKeys = undefined
      }
      if (error instanceof HeatingFieldAllocationFailure && error.roomKey && settings.roomCircuitCounts?.[error.roomKey]) {
        const variants = work.entryVariants ??= new Map()
        const previous = variants.get(error.roomKey) ?? 0
        if (previous < 3) {
          variants.set(error.roomKey, previous + 1)
          continue
        }
      }
      if (error instanceof HeatingFieldAllocationFailure && work.roomTargets &&
        (work.areaTargetsFixed || work.tryAllocatedCounts && error.fixedCountFailed)) {
        const targets = new Map(work.roomTargets), key = heatingAllocationKey(work, targets)
        const rejected = work.rejectedAllocations ??= new Map()
        if (!rejected.has(key) && rejected.size >= MAX_HEATING_LAYOUTS) {
          if (best) return best
          throw new Error(`Geen volledig legplan gevonden binnen de limiet van ${MAX_HEATING_LAYOUTS} afgewezen kringindelingen.`, { cause: error })
        }
        rejected.set(key, error)
        work.lastRejectedAllocation = { targets, key, error }
      }
      if (error instanceof HeatingFieldAllocationFailure && work.tryAllocatedCounts) {
        work.tryAllocatedCounts = false
        const count = error.roomKey ? work.roomTargets?.get(error.roomKey) : undefined
        work.failedAllocatedCount = error.fixedCountFailed && !work.areaTargetsFixed && error.roomKey && count !== undefined
          ? { roomKey: error.roomKey, count } : undefined
        work.pendingEntryKeys = undefined
        continue
      }
      if (error instanceof HeatingFieldAllocationFailure && work.areaTargetsFixed && work.allocationBaseTargets &&
        (work.allocationVariant ?? 0) + 1 < (work.allocationAlternatives ?? 1)) {
        // Rebuilding the real feed approaches can invalidate the first thermal
        // allocation. Try the next complete allocation instead of declaring
        // the whole floor impossible or accepting a poorly covered fragment.
        work.allocationVariant = (work.allocationVariant ?? 0) + 1
        work.roomTargets = new Map(work.allocationBaseTargets)
        work.areaTargetsFixed = false
        work.roomCandidates?.clear()
        continue
      }
      if (error instanceof HeatingFieldAllocationFailure && error.roomKey && work.roomTargets && !settings.roomCircuitCounts?.[error.roomKey]) {
        const tried = work.triedRoomAllocations ??= new Set<string>()
        tried.add(heatingAllocationKey(work, work.roomTargets))
        const donors = [...work.roomTargets].filter(([key, count]) => key !== error.roomKey && count > 1 && !settings.roomCircuitCounts?.[key]).sort((a, b) => b[1] - a[1])
        let repaired = false
        for (const [key, count] of donors) {
          const targets = new Map(work.roomTargets)
          targets.set(key, count - 1); targets.set(error.roomKey, (targets.get(error.roomKey) ?? 0) + 1)
          const allocationKey = heatingAllocationKey(work, targets)
          if (tried.has(allocationKey) || work.rejectedAllocations?.has(allocationKey) || tried.size >= MAX_HEATING_LAYOUTS) continue
          // Negotiate the same physical port budget with the failing room.
          // A floor-area estimate is only a seed; actual reserved approaches
          // can require a different count distribution without adding a port.
          work.roomTargets = targets; work.areaTargetsFixed = true
          work.roomCandidates?.clear(); repaired = true; break
        }
        if (repaired) continue
      }
      if (error instanceof HeatingFeedReservationFailure && settings.allowWallPassages !== false && !work.internalWallCells?.size && !work.wallFallbackTried && work.grid) {
        work.wallFallbackTried = true
        const passage = heatingFallbackPassage(work.grid, position, error.point, scale)
        if (passage) {
          work.wallPassage = passage; work.leadDistances = undefined; work.roomCandidates?.clear()
          mergeVariant = 0
          continue
        }
      }
      if (best) return best
      if (error instanceof HeatingFeedReservationFailure && work.grid && !work.diagnostics) {
        const source = heatingSourceRoom(work.grid, position)
        const excludeSource = settings.autoHeatHall
          ? !(source && isCentralHeatingHall(scene, work.grid, source))
          : settings.heatSourceRoom === false
        const rooms = work.grid.rooms.filter(room => (!excludeSource || room.id !== source?.id) &&
          !settings.excludedRoomKeys?.includes(heatingRoomKey(room)))
        const diagnostic = describeHeatingPlan({ ...work.grid, rooms }, settings, scale, position, [])
        const blockedRoom = rooms.find(room => room.id === work.grid!.room[work.grid!.index(error.point)])
        throw new HeatingPlanningFailure(error.message, { ...diagnostic, code: 'connection', issues: [{
          message: blockedRoom ? `Eerste geblokkeerde aansluiting: ${blockedRoom.name}. Controleer de vrije doorgang en de plaats van de verdeler.`
            : 'Controleer de vrije doorgangen en maak ruimte voor de aanvoer en retour bij de verdeler.',
          point: error.point
        }] }, { cause: error })
      }
      if (!(error instanceof HeatingPlanningFailure) && work.diagnostics) {
        const message = error instanceof Error ? error.message : 'Geen geldig legplan gevonden.'
        const code = /rekentijd|te lang/i.test(message) ? 'timeout' : /verdeler.*symbool|overlapt|vrije positie/i.test(message) ? 'placement' : /vloer|slakkenhuis|legpatroon/i.test(message) ? 'coverage' : 'connection'
        const last = work.lastRouteFailure, reason = last ? ({ wall: 'muur buiten de toegestane opening', collision: 'buisbotsing', bend: 'te kleine bocht', obstacle: 'voorwerp in het traject', length: 'kringlengte overschreden', portal: 'geen vrije uitloop uit het legvlak', fan: 'onvoldoende plaats aan de verdeler', 'first-route': 'geen vrije eerste aansluiting', 'second-route': 'geen vrije tweede aansluiting', 'bundle-entry': 'onvoldoende vrije doorgang naar de lus' }[last.reason] ?? last.reason) : undefined
        throw new HeatingPlanningFailure(message, { ...work.diagnostics, code, issues: [{ message, point: work.diagnostics.point }, ...(last && reason ? [{ message: `Laatste afgewezen aansluittraject: ${reason}.${last.detail ? ` ${last.detail}.` : ''}`, point: last.point }] : [])] }, { cause: error })
      }
      throw error
    }
    if (!('retry' in result)) {
      if (result.shapes.find((shape) => shape.heating?.kind === 'manifold')?.heating?.pattern === 'spiral') work.patternFallbackRooms?.clear()
      const score = heatingPlanScore(result)
      // A covered layout with meanders is a valid fallback. Use the
      // remaining calculation time to try another partition for its coils.
      if (score[1] <= 1e-6 && score[2] === 0) work.deadline = Math.min(work.deadline, Date.now() + 750)
      if (!best || isBetterPlan(result, best)) best = result
      validLayouts++
      const covered = heatingPlanScore(best)[1] <= 1e-6
      // Compare real, complete solutions while keeping a bounded interactive
      // search. Never discard a valid result when a later alternative times out.
      if (covered && (validLayouts >= 3 || Date.now() + 50 >= work.deadline) || search.layouts.size >= MAX_HEATING_LAYOUTS || work.routes < 80 || mergeVariant >= 7 ||
        (work.preserved?.length && result.shapes.filter((s) => s.heating?.kind === 'pipe').length === work.preserved.length)) return best
      spiralTrial = undefined
      if (score[1] <= 1e-6 && score[2] > 0) trySpiralPartition(best)
      mergeVariant++; work.loopFactors = {}
      continue
    }
    if (lengthPass !== result.retry.lengthPass || mergeVariant !== result.retry.mergeVariant) work.loopFactors = {}
    lengthPass = result.retry.lengthPass
    mergeVariant = result.retry.mergeVariant
  }
}
