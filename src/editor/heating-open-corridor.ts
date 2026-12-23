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
  scale: Args[4], nextId: Args[5], page: Args[6], passages: Args[8], check: Args[9]) {
  const capacity = settings.capacity ?? 12, unit = 8 / scale
  const limits = heatingDesignLimits(settings.diameterMm, settings.design)
  const p = settings.spacingMm * unit, d = settings.diameterMm * unit, r = limits.minBendRadiusMm * unit
  const edge = (settings.edgeMm ?? 100) * unit + 4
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
      Math.min(s.start.x, s.end.x) >= left && Math.max(s.start.x, s.end.x) <= right)
    const passage = passages.find(v => v.rooms.includes(room.id) && v.normal.y === 1)
    const entry = door?.kind === 'door' ? (door.start.x + door.end.x) / 2 : passage?.point.x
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
  const total = rooms.reduce((sum, v) => sum + v.count, 0)
  if (total > capacity || rooms.some(v => v.entry === undefined || v.inside.length > 1 || v.top <= portY + 2 * r ||
    v.left < position.x + size.width + 2 * r || v.count < 1)) return
  const first = Math.min(...rooms.map(v => v.top)), bus = Math.min(...rooms.map(v => v.left)) - 2 * r
  const fields: { room: typeof grid.rooms[number]; paths: Point[][]; top: number; entry: number; count: number; narrow: boolean }[] = []
  for (const { room, box, top, entry, inside, notch, count, narrow } of rooms) {
    check()
    const field = (paths: Point[][]) => fields.push({ room, paths, top, entry: entry!, count, narrow })
    if (inside.length) {
      const o = inside[0]
      const pair = splitObstacleSpirals(box, { left: o.x, right: o.x + o.width, top: o.y, bottom: o.y + o.height }, p, r, d).next().value
      if (!pair || count !== 2) return
      for (const path of pair) field([path])
      continue
    }
    const cuts = Array.from({ length: count + 1 }, (_, i) => box.left + i * (box.right - box.left) / count)
    if (notch?.kind === 'wall' && count === 2) cuts[1] = notch.start.x - edge + p / 2
    for (let i = 0; i < count; i++) {
      const b: Box = { ...box, left: cuts[i] + (i ? p / 2 : 0), right: cuts[i + 1] - (i + 1 < count ? p / 2 : 0) }
      if (count > 2 && i > 0 && i < count - 1) b.top += p / 2
      if (notch?.kind === 'wall' && i) b.bottom = Math.min(notch.start.y, notch.end.y) - edge
      const paths = [...windings(b, 'top', i < count / 2 && count > 1, false, settings, scale, p, r, d, check)]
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
      const y = first - 2 * r - j * lane
      const branch = bus - (2 * rowEnd - 1 - j) * lane
      const level = top === first ? y : top - 2 * r - (j - 2 * fields.filter(v => v.top > top).length) * lane
      const route = [pt(x, portY), pt(x, y)]
      if (top !== first) route.push(pt(branch, y), pt(branch, level))
      if (count === 2 && !narrow && rooms.find(v => v.room === room)?.notch) {
        const via = entry + (2 * before + i - .5) * p
        return [...route, pt(via, level), pt(via, top), pt(q.x, top + 2 * p), pt(q.x, top + 3 * p)]
      }
      if (count === 2 && !narrow && Math.abs(q.x - entry) < 3 * p + r) return [...route, pt(q.x, level), q]
      const side = Math.sign(q.x - entry)
      const inlet = entry + (2 * before + i - count + .5) * Math.max(lane, 2 * d)
      if (narrow) {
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
    if (!chosen) return
    circuits.push(chosen)
  }
  circuits.sort((a, b) => length(b.supply, 'supply') - length(a.supply, 'supply'))
  return finishHeatingLanes(scene, grid, position, settings, scale, nextId, page, circuits, passages, check)
}
