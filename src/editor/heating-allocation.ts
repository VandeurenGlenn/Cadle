import type { Point } from './model/types.js'
import type { HeatingGrid } from './heating-routing.js'
import { heatingRoomKey, heatingWallDistances } from './heating-coverage.js'

/** Allocate manifold groups by their estimated complete length, including the
 * approach to each room. This is a planning target, not product certification. */
export const allocateHeatingCircuits = (grid: HeatingGrid, point: Point, capacity: number, spacingMm: number, edgeMm: number,
  scale: number, maxM: number, allowanceM: number, omitted: ReadonlySet<number>, counts: Record<string, number> = {}) => {
  const distance = heatingWallDistances(grid), cellArea = (grid.step * scale / 8000) ** 2
  const rooms = grid.rooms.flatMap((room) => {
    const cells = room.cells.filter((c) => !omitted.has(c) && !grid.obstacle[c] && !grid.loopObstacle[c] && distance[c] * grid.step * scale / 8 >= edgeMm)
    if (cells.length * cellArea < .1) return []
    const centre = cells.reduce((p, c) => { const q = grid.point(c); p.x += q.x / cells.length; p.y += q.y / cells.length; return p }, { x: 0, y: 0 })
    const leadM = 2 * (Math.abs(centre.x - point.x) + Math.abs(centre.y - point.y)) * scale / 8000
    const key = heatingRoomKey(room)
    return [{ key, floorM: cells.length * cellArea / (spacingMm / 1000), leadM, count: Object.hasOwn(counts, key) ? counts[key] : 1 }]
  })
  if (!rooms.length || rooms.length > capacity) return { targets: new Map<string, number>(), suggestedMaxM: maxM }
  const totalFloor = rooms.reduce((n, room) => n + room.floorM, 0), meanLead = rooms.reduce((n, room) => n + room.floorM * room.leadM, 0) / totalFloor
  const requested = Math.min(capacity, Math.max(rooms.length, Math.ceil(totalFloor / Math.max(10, Math.min(100, maxM) - meanLead - allowanceM))))
  const reserved = rooms.reduce((sum, room) => sum + room.count, 0)
  if (reserved > capacity) throw new Error('De vastgelegde kringen en overige ruimtes passen niet op de verdeler.')
  const free = rooms.filter(room => !Object.hasOwn(counts, room.key))
  const longestFirst = (a: typeof rooms[number], b: typeof rooms[number]) =>
    b.floorM / b.count + b.leadM - a.floorM / a.count - a.leadM
  for (let i = reserved; i < requested && free.length; i++) {
    free.sort(longestFirst)
    free[0].count++
  }
  // The average lead estimate must not leave a long, irregular room without
  // a usable group while the manifold still has spare outlets.
  for (let used = Math.max(requested, reserved); used < capacity && free.length; used++) {
    free.sort(longestFirst)
    // A single room can try one complete circuit before splitting; final
    // geometry and measured approaches still enforce the actual length.
    if (free[0].floorM / free[0].count + free[0].leadM + allowanceM <= maxM * (rooms.length === 1 ? 1 : .9)) break
    free[0].count++
  }
  const suggestedMaxM = Math.ceil(Math.max(...rooms.map((r) => r.floorM / r.count + r.leadM + allowanceM)) / 5) * 5
  return { targets: new Map(rooms.map((r) => [r.key, r.count])), suggestedMaxM }
}
