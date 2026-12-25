import type { AutomaticHeatingSettings } from './automatic-heating-plan.js'
import { heatingDesignLimits } from './heating-design.js'
import { heatingRoomKey } from './heating-coverage.js'
import { windings } from './heating-door-lanes.js'
import { heatingPipeGeometry } from './heating-geometry.js'
import { finishHeatingLanes, type LaneCircuit } from './heating-lane-result.js'
import { heatingObstacleBounds } from './heating-openings.js'
import { createHeatingPipe, heatingDefaults, heatingManifoldSize } from './heating-plan.js'
import { splitObstacleSpirals } from './heating-split-obstacle.js'
import { shapeBounds } from './model/model.js'
import type { Point } from './model/types.js'

const pt = (x: number, y: number) => ({ x, y })
type Box = { left: number; top: number; right: number; bottom: number }
type Args = Parameters<typeof finishHeatingLanes>

/** Open corridors between separate room outlines. Fan out in port order:
 * the deepest row goes around the near edge of the shallower rows. Within
 * each row the farthest pair runs above the nearer pairs. */
export function openCorridorPlan(scene: Args[0], grid: Args[1], position: Point, settings: AutomaticHeatingSettings,
  scale: Args[4], nextId: Args[5], page: Args[6], passages: Args[8], check: Args[9], preferDoor = true, viaDoor?: number, preferShelf = false) {
  const capacity = settings.capacity ?? 12, unit = 8 / scale
  const limits = heatingDesignLimits(settings.diameterMm, settings.design)
  const p = settings.spacingMm * unit, d = settings.diameterMm * unit, r = limits.minBendRadiusMm * unit
  const edge = (settings.edgeMm ?? 100) * unit + 4
  const setback = Math.max(r + d, edge - grid.step)
  const size = heatingManifoldSize(capacity, scale, grid.step)
  const portY = position.y + size.height, lane = Math.max(grid.step, d * 1.5)
  const walls = scene.filter(s => s.kind === 'wall' && !s.hidden)
  const xs: number[] = [], ys: number[] = []
  for (const w of walls) if (w.kind === 'wall') {
    if (w.start.x === w.end.x) xs.push(w.start.x)
    else if (w.start.y === w.end.y) ys.push(w.start.y)
    else return
  }
  if (!xs.length || !ys.length || capacity < grid.rooms.length) return
  const snap = (a: number[], x: number) => a.reduce((v, b) => Math.abs(b - x) < Math.abs(v - x) ? b : v)
  const obstacles = heatingObstacleBounds(scene, shapeBounds, scale)
  const rooms = grid.rooms.map(room => {
    const a = grid.point(room.minY * grid.width + room.minX), b = grid.point(room.maxY * grid.width + room.maxX)
    const top = snap(ys, a.y), left = snap(xs, a.x), right = snap(xs, b.x), bottom = snap(ys, b.y)
    const door = scene.find(s => s.kind === 'door' && !s.hidden && s.start.y === top && s.end.y === top &&
      Math.min(right, Math.max(s.start.x, s.end.x)) - Math.max(left, Math.min(s.start.x, s.end.x)) >= 2 * r + 2 * lane)
    const passage = passages.find(v => v.rooms.includes(room.id) && v.normal.y === 1)
    const entry = door?.kind === 'door' ? (Math.min(right, Math.max(door.start.x, door.end.x)) +
      Math.max(left, Math.min(door.start.x, door.end.x))) / 2 : passage?.point.x
    const inside = obstacles.filter(o => o.x < right && o.x + o.width > left && o.y < bottom && o.y + o.height > top)
    const notch = walls.find(w => w.kind === 'wall' && w.start.x === w.end.x && w.start.x > left && w.start.x < right &&
      Math.max(w.start.y, w.end.y) === bottom && Math.min(w.start.y, w.end.y) > top)
    const box = { left: left + edge, right: right - edge, top: top + edge, bottom: bottom - edge }
    const area = (right - left - 2 * edge) * (bottom - top - 2 * edge)
    const lead = (right - position.x + top - portY) * 2
    const need = Math.ceil(area / p / Math.max(p, (limits.maxCircuitLengthM - limits.allowanceM) * unit * 1000 - lead))
    const count = settings.roomCircuitCounts?.[heatingRoomKey(room)] ?? (inside.length || notch ? 2 : need)
    return { room, box, top, left, entry, inside, notch, count, narrow: !door }
  }).sort((a, b) => b.top - a.top || a.left - b.left)
  // A pair of adjacent rooms can share a single entry from the corridor.
  // Reserve the perimeter strips on both sides of the common door.
  const link = preferDoor && rooms.length === 2 && rooms.every(v => v.inside.length && v.count === 2) &&
    rooms[0].top === rooms[1].top && rooms[1].narrow && Math.abs(rooms[0].box.right + edge - rooms[1].left) < grid.step
    ? scene.find(s => s.kind === 'door' && !s.hidden && s.start.x === rooms[1].left && s.end.x === rooms[1].left) : undefined
  if (link?.kind === 'door' && rooms[0].entry !== undefined) {
    const via = (link.start.y + link.end.y) / 2
    const combined = openCorridorPlan(scene, grid, position, settings, scale, nextId, page, passages, check, false, via)
    if (combined) return combined
  }
  // Keep the existing successful route first. If a centred, narrow inlet
  // sends both pipes diagonally across the outer winding of a single field,
  // try nested rounded shelves in the wall-side strip instead. The full
  // physical, coverage and length audit remains mandatory for both routes.
  const tryShelf = () => !preferShelf && !viaDoor && edge >= r + lane + d && rooms.some(v => v.narrow && v.count === 1)
    ? openCorridorPlan(scene, grid, position, settings, scale, nextId, page, passages, check, preferDoor, viaDoor, true) : undefined
  const total = rooms.reduce((sum, v) => sum + v.count, 0)
  if (total > capacity || rooms.some(v => (v.entry === undefined && !viaDoor) || v.inside.length > 1 || v.top <= portY + 2 * r ||
    v.left < position.x + size.width + 2 * r || v.count < 1)) return
  const first = Math.min(...rooms.map(v => v.top)), bus = Math.min(...rooms.map(v => v.left)) - setback
  const fields: { room: typeof grid.rooms[number]; paths: Point[][]; top: number; entry: number; count: number; narrow: boolean }[] = []
  for (const { room, box, top, entry, inside, notch, count, narrow } of rooms) {
    check()
    const field = (paths: Point[][]) => fields.push({ room, paths, top, entry: entry!, count, narrow })
    if (viaDoor) {
      box.top += 2 * lane
      if (room === rooms[0].room) box.right -= 2 * lane
      else box.left += 3 * lane
    }
    if (inside.length) {
      const o = inside[0]
      const pair = splitObstacleSpirals(box, { left: o.x, right: o.x + o.width, top: o.y, bottom: o.y + o.height }, p, r, d).next().value
      if (!pair || count !== 2) return
      for (const path of pair) field([path])
      continue
    }
    const cuts = Array.from({ length: count + 1 }, (_, i) => box.left + i * (box.right - box.left) / count)
    if (notch?.kind === 'wall' && count === 2) {
      // Transfer the excess area of the long leg to the second winding.
      // Keep an even number of passes plus room for the innermost bend.
      const leg = notch.start.x - edge - box.left
      const short = Math.min(notch.start.y, notch.end.y) - edge - box.top
      const excess = (leg - (box.right - notch.start.x + edge) * short / (box.bottom - box.top)) / 2
      const pairs = Math.round(excess / (2 * p))
      cuts[1] = notch.start.x - edge + p / 2 - pairs * 2 * p - Math.max(p / 8, 2 * r - p)
    }
    for (let i = 0; i < count; i++) {
      const b: Box = { ...box, left: cuts[i] + (i ? p / 2 : 0), right: cuts[i + 1] - (i + 1 < count ? p / 2 : 0) }
      if (count > 2 && i > 0 && i < count - 1) b.top += p / 2
      if (notch?.kind === 'wall' && i) b.bottom = Math.min(notch.start.y, notch.end.y) - edge
      const paths = [...windings(b, 'top', i < count / 2 && count > 1, false, settings, scale, p, r, d, check)]
      if (notch?.kind === 'wall' && i && count === 2) {
        const far = notch.start.x - edge
        const reach = far - b.left
        for (const path of paths) {
          for (let j = path.length - 2; j > 0; j--) {
            const q = path[j], offset = q.x - b.left
            if (offset < 0 || offset > reach/2 || Math.abs(b.bottom - q.y - offset) > p/2) continue
            const extension = [pt(q.x, box.bottom-offset), pt(far-offset,box.bottom-offset), pt(far-offset,q.y)]
            path.splice(j,1,...(path[j-1].x === q.x ? extension : extension.reverse()))
          }
        }
      }
      if (!paths.length) return
      field(paths)
    }
  }
  const circuits: LaneCircuit[] = []
  const length = (points: Point[], pipeRole: 'loop' | 'supply' | 'return') => heatingPipeGeometry(createHeatingPipe('candidate', points,
    { ...heatingDefaults('pipe', scale), ...settings, automatic: true, pipeRole })).length
  for (let k = fields.length - 1; k >= 0; k--) {
    const { room, paths, entry, top, count, narrow } = fields[k]
    const before = fields.slice(0, k).filter(v => v.room === room).length
    const rowEnd = fields.filter(v => v.top >= top).length
    const tail = (q: Point, i: number) => {
      const j = 2 * k + i
      const x = position.x + (j + 1) * size.width / (2 * capacity + 1)
      const y = first - setback - j * lane
      const branch = bus - (2 * rowEnd - 1 - j) * lane
      const level = top === first ? y : top - setback - (j - 2 * fields.filter(v => v.top > top).length) * lane
      const route = [pt(x, portY), pt(x, y)]
      if (top !== first) route.push(pt(branch, y), pt(branch, level))
      if (count === 2 && !narrow && rooms.find(v => v.room === room)?.notch) {
        const via = entry + (2 * before + i - 2.5) * p
        return [...route, pt(via, level), pt(via, top), pt(q.x, top + 2 * p), pt(q.x, top + 3 * p)]
      }
      if (!narrow && Math.abs(q.x - entry) < (count === 2 ? 3 * p + r : 2 * r)) return [...route, pt(q.x, level), q]
      const side = Math.sign(q.x - entry)
      const inlet = entry + (2 * before + i - count + .5) * Math.max(lane, 2 * d)
      if (viaDoor) {
        const station = rooms[0].entry! + (j-3.5)*lane
        const base = top + r
        if (k < 2) {
          const run = Math.max(3*r, 2*p)
          return [...route, pt(station,level),pt(station,base+4*lane),pt(q.x,base+run),pt(q.x,base+run+r)]
        }
        const rank = j - 4, side = rooms[1].left
        const low = viaDoor + (1.5-rank)*lane
        const rail = base + (3-rank)*lane, left = side - edge + rank*lane, right = side + r + lane + (3-rank)*lane
        return [...route,pt(station,level),pt(station,rail),pt(left,rail),pt(left,low),pt(right,low),
          pt(right,rail),pt(q.x,rail),pt(q.x,rail+r)]
      }
      if (narrow) {
        if (preferShelf && count === 1 && Math.abs(q.x - inlet) >= 2 * r && edge >= r + lane + d) {
          const shelf = top + r + (side < 0 ? i : 1 - i) * lane
          return [...route, pt(inlet, level), pt(inlet, shelf), pt(q.x, shelf), pt(q.x, Math.max(q.y, shelf + r + lane / 2))]
        }
        const run = Math.max(3 * r, 2 * p)
        return [...route, pt(inlet, level), pt(inlet, top + r), pt(q.x, top + r + run), pt(q.x, top + 2 * r + run)]
      }
      const shelf = top + r + (side < 0 ? 2 * before + i : 2 * (count - before) - 1 - i) * lane
      return [...route, pt(inlet, level), pt(inlet, shelf), pt(q.x, shelf), pt(q.x, Math.max(q.y, shelf + r))]
    }
    let chosen: LaneCircuit | undefined
    for (const loop of paths) {
      if (loop[0].x > loop.at(-1)!.x) loop.reverse()
      const supply = tail(loop[0], 0), returning = tail(loop.at(-1)!, 1).reverse()
      loop[0] = supply.at(-1)!
      loop[loop.length - 1] = returning[0]
      const metres = (length(loop, 'loop') + length(supply, 'supply') + length(returning, 'return')) / (1000 * unit)
      if (metres + limits.allowanceM > limits.maxCircuitLengthM) continue
      if (!chosen || loop.length > chosen.loop.length) chosen = { room, loop, supply, returning, number: k + 1 }
    }
    if (!chosen) return tryShelf()
    circuits.push(chosen)
  }
  circuits.sort((a, b) => length(b.supply, 'supply') - length(a.supply, 'supply'))
  return finishHeatingLanes(scene, grid, position, settings, scale, nextId, page, circuits, passages, check) ?? tryShelf()
}
