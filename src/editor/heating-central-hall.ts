import { heatingRoomKey } from './heating-coverage.js'
import { heatingDesignLimits } from './heating-design.js'
import { windings } from './heating-door-lanes.js'
import { finishHeatingLanes, type LaneCircuit } from './heating-lane-result.js'
import { heatingManifoldSize } from './heating-plan.js'
import { heatingSourceRoom } from './heating-routing.js'
import type { Point } from './model/types.js'

type A = Parameters<typeof finishHeatingLanes>
const pt = (x: number, y: number) => ({ x, y })

// Decide before selecting a solver: if the lane proposal fails, the grid
// solver must still include the hall. A utility room is not a through hall.
export function isCentralHeatingHall(scene: A[0], grid: A[1], hall: LaneCircuit['room']) {
  const horizontal = hall.maxX - hall.minX >= hall.maxY - hall.minY
  const sides = new Set<number>(), neighbours = new Set<number>()
  for (const door of scene) {
    if (door.hidden || door.kind !== 'door') continue
    const { start, end } = door
    if (horizontal ? start.y !== end.y : start.x !== end.x) continue
    const x = (start.x + end.x) / 2, y = (start.y + end.y) / 2
    const across = (sign: number) => {
      for (let i = 1; i <= 8; i++) {
        const delta = sign * i * grid.step
        const cell = grid.index(horizontal ? pt(x, y + delta) : pt(x + delta, y))
        if (cell >= 0 && !grid.wall[cell] && grid.room[cell] > 0) return grid.room[cell]
      }
      return -1
    }
    const a = across(-1), b = across(1)
    if (a < 0 || b < 0 || a === b || (a !== hall.id && b !== hall.id)) continue
    sides.add(a === hall.id ? 1 : -1)
    neighbours.add(a === hall.id ? b : a)
  }
  return sides.size === 2 && neighbours.size >= 3
}

/** Feed opposite banks of rooms from a manifold at the end of the hall.
 * Each pair peels off its own side of the bundle, with no passage through
 * another room. Mirroring the frame also handles the opposite end. */
export function centralHallPlan(scene: A[0], grid: A[1], position: Point, settings: A[3], scale: A[4],
  nextId: A[5], page: A[6], check: A[9]) {
  const hall = heatingSourceRoom(grid, position)
  if (!hall) return
  const heat = settings.heatSourceRoom === true
  const capacity = settings.capacity ?? 12, unit = 8 / scale
  const { width, height } = heatingManifoldSize(capacity, scale, grid.step)
  const p = settings.spacingMm * unit, d = settings.diameterMm * unit
  const r = heatingDesignLimits(settings.diameterMm, settings.design).minBendRadiusMm * unit
  const edge = (settings.edgeMm ?? 100) * unit + 4
  const pitch = Math.max(d * 1.5, grid.step), up = settings.manifoldSide === 'top'
  const mirror = position.x + width / 2 > grid.origin.x + (hall.minX + hall.maxX) * grid.step / 2
  const fx = (x: number) => mirror ? position.x + width - x : x - position.x
  const fy = (y: number) => up ? position.y - y : y - position.y - height
  const world = (q: Point) => pt(mirror ? position.x + width - q.x : position.x + q.x,
    up ? position.y - q.y : position.y + height + q.y)
  const xs: number[] = [], ys: number[] = [], doors: Point[] = []
  for (const s of scene) if (!s.hidden) {
    if (s.kind === 'wall') {
      if (s.start.x === s.end.x) xs.push(fx(s.start.x))
      if (s.start.y === s.end.y) ys.push(fy(s.start.y))
    }
    if (s.kind === 'door' && s.start.y === s.end.y) doors.push(pt(fx((s.start.x + s.end.x) / 2), fy(s.start.y)))
  }
  if (!xs.length || !ys.length) return
  const snap = (a: number[], x: number) => a.reduce((v, b) => Math.abs(b - x) < Math.abs(v - x) ? b : v)
  const rooms = grid.rooms.filter(room => room !== hall).map(room => {
    const a = grid.point(room.minY * grid.width + room.minX), b = grid.point(room.maxY * grid.width + room.maxX)
    const left = snap(xs, Math.min(fx(a.x), fx(b.x))), right = snap(xs, Math.max(fx(a.x), fx(b.x)))
    const top = snap(ys, Math.min(fy(a.y), fy(b.y))), bottom = snap(ys, Math.max(fy(a.y), fy(b.y)))
    const sign = top > 0 ? 1 : -1, wall = sign > 0 ? top : bottom
    const door = doors.find(q => q.y === wall && q.x > left && q.x < right &&
      grid.room[grid.index(world(pt(q.x, wall - sign * Math.max(p, 2 * r))))] === hall.id)
    const count = settings.roomCircuitCounts?.[heatingRoomKey(room)] ?? 1
    return { room, left, right, top, bottom, sign, wall, door, count }
  })
  if (!rooms.length || rooms.some(v => !v.door || v.door.x < width + 2 * r || v.count > 2)) return
  const total = rooms.reduce((sum, v) => sum + v.count, 0)
  const near = rooms.filter(v => v.sign > 0).reduce((n, v) => n + v.count, 0)
  const opposite = total - near
  if (heat && (!near || !opposite || total >= capacity)) return
  if (total > capacity) return
  const farWall = snap(xs, fx(grid.point(hall.minY * grid.width + (mirror ? hall.minX : hall.maxX)).x)) - edge
  const circuits: LaneCircuit[] = []
  for (const sign of [-1, 1]) {
    const bank = rooms.filter(v => v.sign === sign).sort((a, b) => a.left - b.left)
    let offset = 0
    for (const [bankIndex, { room, left, right, top, bottom, wall, door, count }] of bank.entries()) {
      const centre = (left + right) / 2
      for (let k = 0; k < count; k++) {
        const box = {
          left: k ? centre + p / 2 : left + edge, right: count === 2 && !k ? centre - p / 2 : right - edge,
          top: top + edge, bottom: bottom - edge
        }
        const loop = windings(box, sign > 0 ? 'top' : 'bottom', count === 2 && !k, false, settings, scale, p, r, d, check).next().value
        if (!loop) return
        if (loop[0].x > loop.at(-1)!.x) loop.reverse()
        const number = sign > 0 ? offset + 1 : heat ? near + offset + 1 : total - offset
        const feed = (q: Point, i: number) => {
          const index = 2 * offset + i
          const j = sign > 0 || heat ? index : 2 * total - 1 - index
          const x = (j + 1) * width / (2 * capacity + 1)
          const y = sign > 0 ? wall - edge - index * pitch : (heat ? wall + edge : Math.max(r, wall + edge)) + index * pitch
          const route = [pt(x, heat && sign < 0 ? -height : 0), pt(x, y)]
          if (heat && !index) {
            const start = snap(xs, fx(grid.point(hall.minY * grid.width + (mirror ? hall.maxX : hall.minX)).x)) + edge
            if (start < x - 2 * r) route.splice(1, 1, pt(x, route[0].y + sign * r), pt(start, route[0].y + sign * r), pt(start, y))
          }
          if (count === 2) return [...route, pt(q.x, y), q]
          if (heat && offset > 0 && !i) {
            const previous = bank[bankIndex - 1]?.door
            if (previous) {
              const shift = sign * index * pitch
              route.push(pt(previous.x + p, y), pt(previous.x + 3 * p, y + shift))
              route.push(pt(door!.x - 3 * p, y + shift))
            }
          }
          const inlet = door!.x + (i - .5) * p, shelf = wall + sign * (r + i * pitch)
          q.y = shelf + sign * r
          if (heat && i && room === bank.at(-1)!.room && farWall - inlet > 4 * r) {
            const out = wall - sign * edge
            const back = out - sign * Math.max(2 * r, Math.abs(y - out))
            route.push(pt(farWall - 4 * r, y), pt(farWall - 2 * r, back), pt(farWall, back), pt(farWall, out))
            return [...route, pt(inlet, out), pt(inlet, shelf), pt(q.x, shelf), q]
          }
          return [...route, pt(inlet, y), pt(inlet, shelf), pt(q.x, shelf), q]
        }
        const supply = feed(loop[0], 0), returning = feed(loop.at(-1)!, 1)
        circuits.push({ number, room, loop: loop.map(world), supply: supply.map(world), returning: returning.reverse().map(world) })
        offset++
      }
    }
  }
  if (heat) {
    const top = rooms.find(v => v.sign < 0)!.wall + edge + (2 * opposite - 1) * pitch
    const bottom = rooms.find(v => v.sign > 0)!.wall - edge - (2 * near - 1) * pitch
    const right = farWall
    const left = (2 * near + 2) * width / (2 * capacity + 1) + r
    // Reserve both bundles and their end turns. An odd number of gaps
    // gives paired outward and inward runs without a missing centre pass.
    const minY = top + pitch + Math.max(0, 2 * r - (2 * opposite - 1) * pitch)
    const maxY = bottom - pitch - Math.max(0, 2 * r - (2 * near - 1) * pitch)
    const gaps = Math.max(5, 2 * Math.round(((maxY - minY) / (p + grid.step * .75) - 1) / 2) + 1)
    const span = Math.min(maxY - minY, gaps * (p + grid.step * 1.35))
    if (span < gaps * 2 * r) return
    const box = { left, right, bottom: maxY }
    const nominal = gaps * p
    const loop = windings({ ...box, top: maxY - nominal }, 'left', true, false, settings, scale, p, Math.min(r, p / 2), d, check).next().value
    if (loop) for (const q of loop) q.y = maxY - (maxY - q.y) * span / nominal
    if (!loop) return
    const feed = (q: Point, i: number) => {
      const x = (2 * near + 1 + i) * width / (2 * capacity + 1)
      return [pt(x, 0), pt(x, q.y), q].map(world)
    }
    circuits.push({ number: total + 1, room: hall, loop: loop.map(world), supply: feed(loop[0], 0), returning: feed(loop.at(-1)!, 1).reverse() })
    settings = { ...settings, heatSourceRoom: true, autoHeatHall: false }
  }
  const reach = (c: LaneCircuit) => Math.max(...c.loop.map(q => fx(q.x)))
  circuits.sort((a, b) => reach(b) - reach(a))
  return finishHeatingLanes(scene, grid, position, settings, scale, nextId, page, circuits, [], check)
}
