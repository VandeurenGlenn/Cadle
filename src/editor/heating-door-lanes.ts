import type { AutomaticHeatingSettings } from './automatic-heating-plan.js'
import { heatingRoomKey } from './heating-coverage.js'
import { heatingAccessDistances } from './heating-access-distances.js'
import { heatingDesignLimits } from './heating-design.js'
import { heatingPipeGeometry } from './heating-geometry.js'
import { cornerSpiral } from './heating-lane-concave.js'
import type { LaneCircuit } from './heating-lane-result.js'
import { heatingObstacleBounds } from './heating-openings.js'
import { openHeatingTurns, rectangularHeatingSpiral } from './heating-pattern-geometry.js'
import { createHeatingPipe, heatingDefaults, heatingManifoldSize } from './heating-plan.js'
import { heatingSourceRoom, type HeatingGrid, type HeatingRoom } from './heating-routing.js'
import type { heatingPlanningPassages } from './heating-wall-policy.js'
import { drawingUnitsForMetres, type DrawingScale } from './layout/drawing-scale.js'
import { shapeBounds } from './model/model.js'
import type { Point, Shape } from './model/types.js'

type Box = { left: number; right: number; top: number; bottom: number }
const point = (x: number, y: number) => ({ x, y })
const bounds = (a: Point, b: Point): Box => ({
  left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
  top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y)
})
const width = (b: Box) => b.right - b.left
const height = (b: Box) => b.bottom - b.top
const mid = (b: Box) => (b.left + b.right) / 2

// A trunk serving a row of side doors can be solved without separate shortest
// paths per pipe. Detect the junctions by probing both faces of each door.
// Other door graphs, unsupported recesses or failed checks use the grid solver.
function corridor(scene: readonly Shape[], grid: HeatingGrid, source: HeatingRoom, scale: DrawingScale, pitch: number,
  passages: ReturnType<typeof heatingPlanningPassages>) {
  const walls: Box[] = [], doors: Box[] = []
  for (const s of scene) if (!s.hidden && (s.kind === 'wall' || s.kind === 'door')) {
    if (s.start.x !== s.end.x && s.start.y !== s.end.y) return
    const target = s.kind === 'wall' ? walls : doors
    target.push(bounds(s.start, s.end))
  }
  const at = (x: number, y: number) => grid.rooms.find(r => r.id === grid.room[grid.index(point(x, y))])
  const exit = doors.find(d => width(d) && at(mid(d), d.top + pitch) === source)
  if (!exit) return
  const hall = at(mid(exit), exit.top - pitch)
  const shortcut = passages.find(p => p.rooms.includes(source.id) && p.normal.y && p.point.y > exit.top)
  const below = grid.rooms.find(r => r !== source && shortcut?.rooms.includes(r.id))
  if (!hall || !below || !shortcut) return
  const sideDoors = doors.filter(d => !width(d) && d.left > exit.right &&
    at(d.left - pitch, d.top + height(d) / 2) === hall).sort((a, b) => a.top - b.top)
  const [upper, lower] = sideDoors
  if (sideDoors.length !== 2 || upper.left !== lower.left) return
  const north = at(upper.left + pitch, upper.top + height(upper) / 2)
  const south = at(lower.left + pitch, lower.top + height(lower) / 2)
  const recess = doors.find(d => !width(d) && d.left > exit.right && d.left < upper.left && d.bottom < lower.bottom &&
    at(d.left + pitch, d.top + height(d) / 2) === hall)
  if (!recess) return
  const small = at(recess.left - pitch, recess.top + height(recess) / 2)
  const regions = new Set([source, hall, below, north, south, small])
  if (!north || !south || !small || regions.size !== grid.rooms.length || !grid.rooms.every(r => regions.has(r))) return

  // Snap the raster extents to their surrounding wall axes, not to the
  // drawing origin. Door orientation and the notch determine inlet sides.
  const nearest = (v: number, values: number[]) => values.reduce((a, b) => Math.abs(a - v) < Math.abs(b - v) ? a : b)
  const xs = walls.filter(w => !width(w)).map(w => w.left), ys = walls.filter(w => !height(w)).map(w => w.top)
  if (!xs.length || !ys.length) return
  const box = (r: HeatingRoom) => {
    const a = grid.point(r.minY * grid.width + r.minX), b = grid.point(r.maxY * grid.width + r.maxX)
    return { left: nearest(a.x, xs), right: nearest(b.x, xs), top: nearest(a.y, ys), bottom: nearest(b.y, ys) }
  }
  const wing = box(south), trunk = box(hall), adjacent = box(below), niche = box(small)
  const divider = walls.find(w => !height(w) && w.left > wing.left && w.right < wing.right && w.top > wing.top && w.top < wing.bottom)
  const obstacles = heatingObstacleBounds(scene, shapeBounds, scale).map(b => ({ left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height }))
    .filter(b => width(b) > pitch && height(b) > pitch)
  const bank = obstacles.filter(b => b.left > wing.left && b.top > wing.top && b.right <= wing.right)
  const inset = obstacles.find(b => b.top >= adjacent.top && b.bottom < adjacent.bottom && b.right <= adjacent.right && b.left > adjacent.left)
  const cabinets = obstacles.filter(b => b.top < trunk.top + pitch && b.left < exit.right && b.right < trunk.right)
  const edge = cabinets.find(b => b.left <= trunk.left + pitch)
  const island = cabinets.find(b => edge && b.left > edge.right)
  const stairs = obstacles.find(b => b.left >= adjacent.right && b.right <= recess.left && b.top >= niche.bottom - pitch && b.bottom > niche.bottom && b.bottom < trunk.bottom)
  if (!divider || !bank.length || !inset || !edge || !island || !stairs) return
  return {
    hall, north, south, below, small, wing, trunk, adjacent, niche, divider, upper, lower, exit, shortcut, inset, edge, island,
    cabinetEnd: Math.max(...bank.map(b => b.bottom)), stairs
  }
}

type Feed = (leg: number, entry: Point) => Point[]
type Field = { room: HeatingRoom; box: Box; feed: Feed; number: number; paths: () => Iterable<Point[]> }
type Opening = 'left' | 'right' | 'bottom' | 'top'

// Try neighbouring winding counts, distributing the remainder of the field
// over every pass instead of leaving an unheated strip in the middle.
export function* windings(box: Box, side: Opening, far: boolean, reverse: boolean, settings: AutomaticHeatingSettings,
  scale: DrawingScale, pitch: number, radius: number, diameter: number, check: () => void) {
  const horizontal = side === 'left' || side === 'right'
  const w = width(box), h = height(box)
  if (Math.min(w, h) < 4 * pitch) return
  const mx = side === 'right' || !horizontal && far, my = side === 'bottom' || horizontal && far
  const small = Math.min(w, h)
  for (let count = Math.floor(small / pitch + .15); count >= Math.ceil(small / (1.22 * pitch)); count--) {
    const square = Math.abs(w - h) < pitch
    const sx = small === w || square ? count * pitch : w, sy = small === h || square ? count * pitch : h
    const raw = rectangularHeatingSpiral(sx, sy, settings, scale, check, horizontal ? 'x' : 'y')
    if (!raw) continue
    const path = openHeatingTurns(raw.map(p => point(p.x * w / sx, p.y * h / sy)), radius, diameter)
      .map(p => point(mx ? box.right - p.x : box.left + p.x, my ? box.bottom - p.y : box.top + p.y))
    yield reverse ? path.reverse() : path
  }
}

export function heatingDoorLanes(scene: readonly Shape[], grid: HeatingGrid, position: Point, settings: AutomaticHeatingSettings,
  scale: DrawingScale, passages: ReturnType<typeof heatingPlanningPassages>, check: () => void, preferTurns = false): LaneCircuit[] | undefined {
  const source = heatingSourceRoom(grid, position)
  const limits = heatingDesignLimits(settings.diameterMm, settings.design)
  const unit = drawingUnitsForMetres(.001, scale), p = settings.spacingMm * unit
  const radius = limits.minBendRadiusMm * unit, diameter = settings.diameterMm * unit
  if (!source || radius > p || settings.heatSourceRoom !== false || !passages.length) return
  const layout = corridor(scene, grid, source, scale, p, passages)
  if (!layout) return
  const { hall, north, south, below, small, wing, trunk, adjacent, niche, divider, upper, lower, exit, shortcut, inset, edge, island, cabinetEnd, stairs } = layout
  const margin = Math.max((settings.edgeMm ?? 100) * unit, p) + grid.step * 2.75
  const gap = Math.max(diameter * 1.32, grid.step)
  const max = limits.maxCircuitLengthM - limits.allowanceM
  const metre = unit * 1000
  // Two fields above and below the trunk, a notched side room and a
  // small bay. The split wing needs two consecutive fields on the near
  // side of the recess and a separate field on its far side.
  const westCount = 2, officeCount = 2, splitCount = 3
  const upperCount = settings.capacity - westCount - officeCount - splitCount - 2
  if (upperCount < 2 || upperCount > 6) return
  const counts = new Map([[hall, westCount + officeCount], [north, upperCount], [south, splitCount], [below, 1], [small, 1]])
  for (const [room, n] of counts) if (settings.roomCircuitCounts?.[heatingRoomKey(room)] && settings.roomCircuitCounts[heatingRoomKey(room)] !== n) return

  // Keep the order across the threshold all the way back to the ports.
  const total = settings.capacity * 2, through = total - 2
  const collector = heatingManifoldSize(settings.capacity, scale, grid.step)
  const portStep = (collector.width - p) / (total - 1)
  const shoulder = Math.max(radius + diameter / 2, p * .875)
  const doorStep = (width(exit) - 2 * shoulder) / (through - 1)
  const fanStep = Math.min(doorStep, (position.y - exit.top - radius * 2 + diameter / 4) / (through - 1))
  if (Math.min(portStep, doorStep, fanStep) < diameter * 1.1) return
  const firstBend = exit.top + radius - diameter / 4
  const laneStep = Math.max(gap, p / 4)
  const trunkTop = exit.top - radius - (through - 1) * laneStep
  const fan = (slot: number, turn: (i: number, laneY: number, end: Point) => Point[]): Feed => (i, end) => {
    const j = 2 * slot + i, lane = j - 2
    const x = position.x + p / 2 + j * portStep, y = firstBend + lane * fanStep
    const dx = exit.left + shoulder + lane * doorStep
    const laneY = slot === 1 ? trunkTop + (1 - i) * 3 * p / 8 : trunkTop + lane * laneStep
    return [point(x, position.y), point(x, y), point(dx, y), point(dx, laneY), ...turn(i, laneY, end), end]
  }
  const fields: Field[] = []
  const rectangle = (room: HeatingRoom, box: Box, side: Opening, far: boolean, reverse: boolean, feed: Feed,
    adapt?: (path: Point[]) => Point[]) => {
    fields.push({
      room, box, feed, number: fields.length + 1, paths: function*() {
        for (const path of windings(box, side, far, reverse, settings, scale, p, radius, diameter, check)) yield adapt ? adapt(path) : path
      }
    })
  }
  const corner = (room: HeatingRoom, box: Box, notch: { left: number; right: number; bottom: number }, feed: Feed) =>
    fields.push({
      room, box, feed, number: fields.length + 1, paths: function*() {
        const path = cornerSpiral(box, notch, p, radius, diameter)
        if (path) yield path
      }
    })

  // Spread the paired lanes across the narrowest part of the hallway.
  // The run to the far field is level with both coil ends; no little
  // second bend at the wall. The other pair turns inside the recess.
  const cross = wing.left, turnStep = (cross - niche.right) / (2 * (splitCount + officeCount) + 2)
  const splitSlot = 1 + westCount + upperCount
  const down = (order: number, end: (i: number, y: number, e: Point) => Point[]) =>
    fan(splitSlot + order, (i, y, e) => {
      const lane = 2 * order + i
      const x = cross - (2 + lane) * turnStep, level = lower.top + (lane + 1) * p
      return [point(x, y), point(x, level), ...end(i, level, e)]
    })
  const bottom = wing.bottom - margin, cap = wing.top + Math.max(settings.edgeMm * unit, 1.5 * p)
  const strip = divider.bottom + p
  const left = cross + Math.max(settings.edgeMm * unit, 1.25 * p)
  const near = left + 4 * p, end = divider.left - Math.max(settings.edgeMm * unit, 1.5 * p)
  const split = (cap + strip + p) / 2
  rectangle(south, { left: near, right: end, top: cap, bottom: split - p / 2 }, 'left', false, false,
    down(0, (i, y, e) => [point(cross + margin + i * p, y), point(cross + margin + i * p, e.y)]))
  rectangle(south, { left: divider.right + margin, right: wing.right - margin, top: cabinetEnd + p + diameter, bottom }, 'left', true, true,
    down(2, (i, y, e) => [point(left + (1 - i) * p, y), point(left + (1 - i) * p, e.y)]))
  rectangle(south, { left: near, right: end, top: split + p / 2, bottom: strip + p }, 'right', true, false,
    down(1, (i, y, e) => {
      const x = left + (3 - i) * p, wall = bottom - (2 - i) * p - radius + p / 4
      const bend = divider.right - p / 2 + i * turnStep
      return [point(x, y), point(x, wall), point(bend, wall), point(bend, e.y)]
    }))

  // Longer approaches consume more of a circuit. Allocate narrower fields
  // farther from the door, using the expected extra pair of lead lengths.
  const top = trunk.top + margin, span = wing.right - cross - 2 * margin - (upperCount - 1) * p
  const average = span / upperCount, depth = wing.top - top - 3 * p
  const taper = 2 * average * p / depth + p / 2
  let start = cross + margin
  for (let k = 0; k < upperCount; k++) {
    const slot = 1 + westCount + k
    const right = start + average + ((upperCount - 1) / 2 - k) * taper
    const inlet = upper.bottom + radius + 2 * k * p / 3
    const foot = k === 0 ? inlet - p * .55 : inlet - radius
    const box = { left: start, right, top, bottom: k === upperCount - 1 ? wing.top - p - diameter : foot }
    const fanIn = fan(slot, (i, y, e) => {
      const lane = k * 2 + i, x = cross - p - lane * gap
      const shelf = upper.top + height(upper) * .54 + lane * p * 3 / 8
      if (!k) return [point(x, y), point(x, shelf), point(e.x, shelf)]
      const out = cross + margin - lane * gap, run = inlet + i * p / 3
      return [point(x, y), point(x, shelf), point(out, shelf), point(out, run), point(e.x, run)]
    })
    rectangle(north, box, 'bottom', false, false, fanIn, path => {
      const y = k === 0 ? upper.top + height(upper) / 2 - p / 2 : Math.min(foot, inlet - radius - diameter)
      path[0].y = path.at(-1)!.y = y
      return path
    })
    start = right + p
  }
  // Opposite turns out of the source doorway must peel away before
  // the remaining trunk. Reserve the outside of the fan for the notch.
  const cabinetGap = Math.max(p * .625, diameter)
  const west = { left: edge.right + cabinetGap, right: island.right + radius + 6 * p, top, bottom: trunkTop - p }
  corner(hall, west, { left: island.left - cabinetGap, right: island.right + cabinetGap, bottom: island.bottom + p * .75 },
    fan(1, (_i, y, e) => [point(e.x, y)]))
  rectangle(hall, { left: west.right + p, right: cross - 2 * p - grid.step * 2, top, bottom: trunkTop + 2 * laneStep - radius },
    'bottom', false, false, fan(2, (_i, y, e) => [point(e.x, y)]))

  // Extend the nested offsets of the office into its narrow entrance.
  // Stop when the next pair of fillets no longer fits across the neck.
  const officeSlot = splitSlot + splitCount
  const head = lower.bottom, trunkRight = cross - margin
  const officeTop = stairs.bottom + Math.max(settings.edgeMm * unit, radius + p / 2)
  const officeLeft = adjacent.right + margin
  const seam = (officeLeft + trunkRight) / 2 + 3 * p / 4
  const neck = niche.right + 2 * turnStep + p - diameter, baseY = officeTop + 2 * p + grid.step
  const officeFeed = (order: number) => fan(officeSlot + order, (i, y, e) => {
    const x = cross - (2 + 2 * (splitCount + order) + i) * turnStep
    if (order) return [point(x, y), point(x, e.y)]
    const shelf = head - (2 - i) * p
    return [point(x, y), point(x, shelf), point(e.x, shelf)]
  })
  rectangle(hall, { left: seam + p / 2, right: trunkRight, top: baseY, bottom }, 'top', true, false, officeFeed(0), path => {
    const expanded = path.flatMap(q => {
      const d = q.y - baseY
      if (d < 0 || q.x - neck - d < 2 * radius || Math.abs(q.x - (trunkRight - 2 * p - d)) > 1e-6) return [q]
      const branch = [point(q.x, head + d), point(neck + d, head + d), point(neck + d, q.y)]
      return Math.round(d / p) % 2 ? branch : branch.reverse()
    })
    expanded[0].y = head
    expanded.at(-1)!.y = head + p
    return expanded
  })
  rectangle(hall, { left: officeLeft, right: seam - p / 2, top: officeTop, bottom }, 'right', false, true, officeFeed(1))
  const nicheInset = Math.max(margin, 2 * radius + p / 2)
  rectangle(small, { left: niche.left + margin, right: niche.right - margin, top: niche.top + nicheInset, bottom: niche.bottom - nicheInset },
    'right', false, true, fan(settings.capacity - 1, (i, y, e) => {
      const x = niche.right + p - diameter - i * gap
      return [point(x, y), point(x, e.y)]
    }))
  corner(below, { left: adjacent.left + margin, right: adjacent.right - margin, top: adjacent.top + margin, bottom: adjacent.bottom - margin },
    { left: inset.left - p * .75, right: adjacent.right - margin, bottom: inset.bottom + p * .75 }, (i, e) => {
      const x = position.x + p / 2 + i * portStep, y = position.y - 2 * p - i * radius
      const via = shortcut.point.x + (.5 - i) * p, shelf = adjacent.top + radius + diameter / 2 - i * laneStep
      return [point(x, position.y), point(x, y), point(via, y), point(via, shelf), point(e.x, shelf), e]
    })

  const allowed = new Set(passages.flatMap(t => [...t.cells]))
  const distance = heatingAccessDistances(grid, [grid.index(position)], allowed, true, check)
  const ordered = fields.map(field => {
    const b = field.box
    const reach = Math.max(...[b.left, b.right].flatMap(x => [b.top, b.bottom].map(y => distance[grid.index(point(x, y))])))
    return { field, reach }
  }).sort((a, b) => b.reach - a.reach)
  const circuits: LaneCircuit[] = []
  const geometry = (path: Point[], pipeRole: 'loop' | 'supply' | 'return') => heatingPipeGeometry(createHeatingPipe('candidate', path,
    { ...heatingDefaults('pipe', scale), ...settings, automatic: true, pipeRole }))
  for (const { field } of ordered) {
    check()
    let chosen: LaneCircuit | undefined
    for (const loop of field.paths()) {
      // An even/odd change can fit an extra winding around the centre
      // with less pipe than the first candidate with a long reversal.
      if (chosen && loop.length <= chosen.loop.length) continue
      const supply = field.feed(0, loop[0]), returning = field.feed(1, loop.at(-1)!).reverse()
      const sections = [geometry(loop, 'loop'), geometry(supply, 'supply'), geometry(returning, 'return')]

      if (sections.some(s => s.bends.some(b => b.radiusMm + 1e-6 < limits.minBendRadiusMm))) continue
      if (sections.reduce((sum, s) => sum + s.length, 0) > max * metre) continue
      chosen = { number: field.number, room: field.room, loop, supply, returning }
      if (!preferTurns) break
    }
    if (!chosen) return
    circuits.push(chosen)
  }
  return circuits
}
