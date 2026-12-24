import type { AutomaticHeatingResult, AutomaticHeatingSettings } from './automatic-heating-plan.js'
import { checkHeatingPlan } from './heating-checks.js'
import { heatingCoverageSignature, heatingRoomKey, measureHeatingCoverage } from './heating-coverage.js'
import { DEFAULT_HEATING_CAPACITY, heatingDesignLimits, MAX_HEATING_CIRCUITS } from './heating-design.js'
import { heatingPipeGeometry } from './heating-geometry.js'
import { heatingObstacleBounds } from './heating-openings.js'
import { createHeatingPipe, createHeatingScheduleTables, heatingDefaults, heatingManifoldSize, heatingSchedule, heatingTableSize } from './heating-plan.js'
import { heatingSourceRoom, type HeatingGrid, type HeatingRoom } from './heating-routing.js'
import type { heatingPlanningPassages } from './heating-wall-policy.js'
import { type DrawingScale } from './layout/drawing-scale.js'
import { shapeBounds } from './model/model.js'
import type { Point, RectShape, Shape } from './model/types.js'

export type LaneCircuit = { room: HeatingRoom; loop: Point[]; supply: Point[]; returning: Point[]; number: number }

// Each piece is filleted separately. A common endpoint alone would still
// permit a zero-radius turn at the join, invisible to the per-piece checks.
const tangentJoin = (left: Point[], right: Point[]) => {
  const a = left.at(-2)!, b = left.at(-1)!, c = right[0], d = right[1]
  const u = b.x - a.x, v = b.y - a.y, x = d.x - c.x, y = d.y - c.y
  return Math.hypot(b.x - c.x, b.y - c.y) < 1e-7 && u * x + v * y > 0 &&
    Math.abs(u * y - v * x) <= 1e-7 * Math.hypot(u, v) * Math.hypot(x, y)
}

// A serpentine alternates turns without completing a revolution. Require
// at least one full turn into the field and one back out around the same core.
const windsBothWays = (points: Point[]) => {
  let angle = 0, min = 0, max = 0
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1]
    const u = b.x - a.x, v = b.y - a.y, x = c.x - b.x, y = c.y - b.y
    angle += Math.atan2(u * y - v * x, u * x + v * y)
    min = Math.min(min, angle); max = Math.max(max, angle)
  }
  const turn = 2 * Math.PI - 1e-7
  return max >= turn && max - angle >= turn || min <= -turn && angle - min >= turn
}

/** Publish a complete port-to-port layout only after checking the actual
 * rounded tubes. A rejected lane proposal leaves the general planner free
 * to try a different partition, without introducing open or partial circuits. */
export const finishHeatingLanes = (scene: readonly Shape[], grid: HeatingGrid, position: Point, settings: AutomaticHeatingSettings,
  scale: DrawingScale, nextId: () => string, page: { x?: number; y?: number; width: number; height: number },
  circuits: LaneCircuit[], passages: ReturnType<typeof heatingPlanningPassages>, checkpoint: () => void): AutomaticHeatingResult | undefined => {
  const capacity = settings.capacity ?? DEFAULT_HEATING_CAPACITY
  if (!circuits.length || capacity < circuits.length || !capacity || capacity > MAX_HEATING_CIRCUITS ||
    settings.connectionMode === 'zone') return
  const source = heatingSourceRoom(grid, position)
  const below = settings.manifoldSide !== 'top'
  const included = grid.rooms.filter(room => !settings.excludedRoomKeys?.includes(heatingRoomKey(room)))
  const rooms = included.filter(room => settings.heatSourceRoom !== false || room.id !== source?.id)
  const counts = new Map(rooms.map(room => [heatingRoomKey(room), 0]))
  const { width, height } = heatingManifoldSize(capacity, scale, grid.step)
  const obstacles = heatingObstacleBounds(scene, shapeBounds, scale)
  if (obstacles.some(b => position.x < b.x + b.width && position.x + width > b.x &&
    position.y < b.y + b.height && position.y + height > b.y)) return

  const points: Point[] = [], pipes: RectShape[] = []
  for (const { number, room, loop, supply, returning } of circuits) {
    const offset = 2 * (number - 1), key = heatingRoomKey(room)
    if (!Number.isInteger(number) || number < 1 || number > circuits.length || points[offset] || !counts.has(key)) return
    if ([supply, loop, returning].some(path => path.length < 2 || path.length > 1000 ||
      path.some((p, i) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || grid.index(p) < 0 ||
        i > 0 && p.x === path[i - 1].x && p.y === path[i - 1].y))) return
    if (!tangentJoin(supply, loop) || !tangentJoin(loop, returning) || !windsBothWays(loop)) return
    for (const [i, port] of [supply[0], returning.at(-1)!].entries()) {
      const bottomPort = settings.heatSourceRoom && source ? port.y > position.y + height/2 : below
      const x = (port.x - position.x) / width, next = i ? returning.at(-2)! : supply[1]
      if (x < 0 || x > 1 || Math.abs(port.y - position.y - (bottomPort ? height : 0)) > 1e-7 || Math.abs(next.x - port.x) > 1e-7 || (bottomPort ? next.y <= port.y : next.y >= port.y)) return
      points[offset + i] = { x, y: bottomPort ? 1 : 0 }
    }
    counts.set(key, counts.get(key)! + 1)
    const circuitId = 'VV' + String(number).padStart(2, '0')
    const data = { ...heatingDefaults('pipe', scale), ...settings, automatic: true, circuitId, pattern: 'spiral' as const,
      roomName: room.name, roomKey: key, roomMembers: [{ key, name: room.name }] }
    for (const [pipeRole, path, name] of [['loop', loop, 'slakkenhuis'], ['supply', supply, 'aanvoer'], ['return', returning, 'retour']] as const)
      pipes.push(createHeatingPipe(nextId(), path, { ...data, pipeRole, name: circuitId + ' ' + name }))
  }
  if (Object.entries(settings.roomCircuitCounts ?? {}).some(([key, n]) => counts.get(key) !== n) ||
    [...counts.values()].some(n => !n)) return
  for (let i = points.length; i < 2 * capacity; i++) points.push({ x: (i + 1) / (2 * capacity + 1), y: below ? 1 : 0 })
  const manifold: RectShape = { id: nextId(), kind: 'rect', start: { ...position },
    end: { x: position.x + width, y: position.y + height }, strokeWidth: 2,
    heating: { ...heatingDefaults('manifold', scale), ...settings, capacity, circuits: circuits.length, automatic: true,
      name: 'Verdeler', pattern: 'spiral', manifoldSide: below ? 'bottom' : 'top', connectionMode: 'ports', points, sourceRoomKey: source && heatingRoomKey(source),
      planningRooms: grid.rooms.map(room => ({ key: heatingRoomKey(room), name: room.name })) } }
  const shapes = [manifold, ...pipes]
  const limits = heatingDesignLimits(settings.diameterMm, settings.design)
  const marked = new Set<number>()
  for (const pipe of pipes) {
    checkpoint()
    const geometry = heatingPipeGeometry(pipe), data = pipe.heating!
    if (!geometry.pieces.length || geometry.bends.some(bend => bend.radiusMm + 1e-6 < limits.minBendRadiusMm)) return
    const room = rooms.find(r => heatingRoomKey(r) === data.roomKey)!
    for (const { a, b } of geometry.pieces) {
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (grid.step / 2)))
      for (let i = 0; i <= steps; i++) {
        const cell = grid.index({ x: a.x + (b.x - a.x) * i / steps, y: a.y + (b.y - a.y) * i / steps })
        if (cell < 0 || (source && grid.room[cell] < 0) || data.pipeRole === 'loop' && grid.room[cell] !== room.id) return
        if (!grid.wall[cell] || grid.door[cell]) continue
        const index = passages.findIndex(p => p.cells.has(cell))
        if (index < 0 || settings.allowWallPassages === false) return
        if (marked.has(index)) continue
        const { x, y } = passages[index].point
        shapes.push({ id: nextId(), kind: 'rect', start: { x: x - 4, y: y - 4 }, end: { x: x + 4, y: y + 4 },
          variant: 'circle', fill: 'white', stroke: '#b42318', strokeWidth: 1,
          generationKey: 'heating-penetration:' + data.circuitId + ':' + marked.size })
        marked.add(index)
      }
    }
  }

  const measured = measureHeatingCoverage({ ...grid, rooms }, pipes, scale, settings.spacingMm, settings.edgeMm, checkpoint)
  if (measured.coverage.rooms.some(room => room.gapM2 > Math.max(.05, room.eligibleM2 * .02))) return
  const all = [...scene, ...shapes]
  manifold.heating!.wallPassages = marked.size
  manifold.heating!.coverage = { ...measured.coverage, signature: heatingCoverageSignature(all) }
  for (const pipe of pipes) {
    const data = pipe.heating!, id = data.circuitId!
    const areaM2 = measured.areaByRoomCircuit.get(id)?.get(data.roomKey!)
    if (!areaM2) return
    data.roomMembers = [{ key: data.roomKey!, name: data.roomName!, areaM2 }]
    if (data.pipeRole !== 'loop') continue
    data.servedAreaM2 = areaM2
    const spacing = measured.spacingByCircuit.get(id)
    if (spacing) { data.spacingMinMm = spacing.min; data.spacingMaxMm = spacing.max }
  }
  const schedule = heatingSchedule(shapes)
  if (schedule.length !== circuits.length || schedule.some(row => !Number.isFinite(row.cutM) || row.cutM! > limits.maxCircuitLengthM)) return
  const audit = checkHeatingPlan(all, schedule, settings.design, obstacles, { checkpoint, strictTubeClearance: true, reportTightClearanceMm: 5 })
  // The shared audit flags conflicts in the manifold zone for review. A new
  // lane solution must clear that zone as well as the rest of the floor.
  if (audit.errors || audit.issues.some(issue => issue.code === 'collision' || issue.code === 'bend')) return
  const checks = (id: string) => audit.issues.filter(issue => issue.circuits.includes(id))
  const rows = schedule.map(row => ({ ...row, checkMessages: checks(row.id).map(issue => issue.message) }))
  manifold.heating!.audit = audit
  manifold.heating!.rows = rows
  for (const pipe of pipes) if (pipe.heating!.pipeRole === 'loop') pipe.heating!.checks = checks(pipe.heating!.circuitId!)

  const table = heatingTableSize(rows.length)
  const boxes = all.filter(s => !s.hidden && s.kind !== 'image').map(shapeBounds)
  const left = page.x ?? 0, top = page.y ?? 0
  const right = left + page.width - table.width, bottom = top + page.height - table.height
  const at = table.height <= 1384 && right >= left && bottom >= top &&
    [{ x: right, y: bottom }, { x: left, y: bottom }, { x: right, y: top }, { x: left, y: top }].find(p =>
      !boxes.some(b => p.x < b.x + b.width + 24 && p.x + table.width > b.x - 24 &&
        p.y < b.y + b.height + 24 && p.y + table.height > b.y - 24))
  shapes.push(...createHeatingScheduleTables(rows, { ...heatingDefaults('table', scale), ...settings,
    pattern: 'spiral', name: 'Kringentabel', audit }, nextId, at || { x: 80, y: 80 }))
  return { shapes, rows, wallCrossings: marked.size, tableOnSeparatePage: !at }
}
