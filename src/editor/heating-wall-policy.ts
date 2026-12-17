import type { Point } from './model/types.js'
import { heatingSourceRoom, type HeatingGrid } from './heating-routing.js'
import { heatingWallDistances } from './heating-coverage.js'
import { heatingAccessDistances } from './heating-access-distances.js'

/** Rooms adjoining an already authorised opening in the source-room wall. */
export const heatingSourceShortcutRooms = (grid: HeatingGrid, source: Point, wallCells: ReadonlySet<number>, scale: number): ReadonlySet<number> => {
  const sourceRoom = heatingSourceRoom(grid, source)?.id, result = new Set<number>(), probe = Math.max(1600 / scale, grid.step * 2)
  if (!sourceRoom) return result
  for (const cell of wallCells) {
    const p = grid.point(cell), neighbours = new Set<number>()
    for (const [dx, dy] of [[probe, 0], [-probe, 0], [0, probe], [0, -probe]]) {
      const index = grid.index({ x: p.x + dx, y: p.y + dy })
      if (index >= 0 && grid.room[index] > 0) neighbours.add(grid.room[index])
    }
    if (neighbours.has(sourceRoom)) for (const room of neighbours) if (room !== sourceRoom) result.add(room)
  }
  return result
}

/** A partition needs recognised floor on both sides, even when those sides
 * connect elsewhere. Facades, shafts and furnishings never become shortcuts. */
export const heatingInternalWallCells = (grid: HeatingGrid, scale: number, checkpoint: () => void = () => {}): ReadonlySet<number> => {
  const cells = new Set<number>(), rooms = new Set(grid.rooms.map((room) => room.id))
  const probe = Math.max(1600 / scale, grid.step * 2), doorDistances = heatingWallDistances({ ...grid, wall: grid.door })
  for (let cell = 0; cell < grid.wall.length; cell++) {
    if (cell % 4096 === 0) checkpoint()
    if (!grid.wall[cell] || grid.obstacle[cell] || doorDistances[cell] * grid.step < probe) continue
    const p = grid.point(cell)
    for (const normal of [{ x: 1, y: 0 }, { x: 0, y: 1 }]) {
      const a = grid.index({ x: p.x + normal.x * probe, y: p.y + normal.y * probe })
      const b = grid.index({ x: p.x - normal.x * probe, y: p.y - normal.y * probe })
      if (a < 0 || b < 0 || grid.obstacle[a] || grid.obstacle[b] || !rooms.has(grid.room[a]) || !rooms.has(grid.room[b])) continue
      cells.add(cell)
      break
    }
  }
  return cells
}

/** A fallback is one local internal passage, only when it saves enough
 * distance versus the door network. Source-room walls require explicit permission. */
export const heatingFallbackPassage = (grid: HeatingGrid, source: Point, target: Point, scale: number,
  options: { allowSource?: boolean; sourceOnly?: boolean; minSavingM?: number; checkpoint?: () => void } = {}) => {
  const region = heatingSourceRoom(grid, source), goal = grid.index(target)
  let sourceCell = grid.index(source)
  const sourceRoom = region?.id ?? grid.room[sourceCell]
  if (region && grid.room[sourceCell] !== sourceRoom) sourceCell = region.cells.reduce((best, cell) => {
    const p = grid.point(cell), q = grid.point(best)
    return Math.hypot(p.x - source.x, p.y - source.y) < Math.hypot(q.x - source.x, q.y - source.y) ? cell : best
  }, region.cells[0])
  if (sourceCell < 0 || goal < 0 || sourceRoom <= 0) return undefined
  const size = grid.wall.length, queue = new Int32Array(size)
  const distances = (root: number) => {
    const result = new Int32Array(size).fill(-1)
    if (grid.obstacle[root]) return result
    let read = 0, write = 1; queue[0] = root; result[root] = 0
    while (read < write) {
      if (read % 4096 === 0) options.checkpoint?.()
      const cell = queue[read++], x = cell % grid.width, y = Math.floor(cell / grid.width)
      for (const next of [x ? cell - 1 : -1, x + 1 < grid.width ? cell + 1 : -1, y ? cell - grid.width : -1, y + 1 < grid.height ? cell + grid.width : -1]) {
        if (next < 0 || result[next] >= 0 || grid.obstacle[next] || grid.room[next] < 0 || grid.wall[next] && !grid.door[next]) continue
        result[next] = result[cell] + 1; queue[write++] = next
      }
    }
    return result
  }
  const from = distances(sourceCell), to = distances(goal), baseline = from[goal] < 0 ? Infinity : from[goal]
  const probe = 1600 / scale, saving = (options.minSavingM ?? 2) * 8000 / scale / grid.step, rooms = new Set(grid.rooms.map((room) => room.id))
  let best: { cell: number; normal: Point; a: number; b: number; cost: number } | undefined
  for (let cell = 0; cell < size; cell++) {
    if (cell % 4096 === 0) options.checkpoint?.()
    if (!grid.wall[cell] || grid.door[cell] || grid.obstacle[cell]) continue
    const p = grid.point(cell)
    for (const normal of [{ x: 1, y: 0 }, { x: 0, y: 1 }]) {
      const a = grid.index({ x: p.x + normal.x * probe, y: p.y + normal.y * probe })
      const b = grid.index({ x: p.x - normal.x * probe, y: p.y - normal.y * probe })
      if (a < 0 || b < 0 || !rooms.has(grid.room[a]) || !rooms.has(grid.room[b]) || grid.room[a] === grid.room[b]) continue
      const sourceBoundary = grid.room[a] === sourceRoom || grid.room[b] === sourceRoom
      if (sourceBoundary && !options.allowSource || options.sourceOnly && !sourceBoundary) continue
      const cost = Math.min(from[a] >= 0 && to[b] >= 0 ? from[a] + to[b] : Infinity,
        from[b] >= 0 && to[a] >= 0 ? from[b] + to[a] : Infinity) + 2 * probe / grid.step
      if (!Number.isFinite(cost) || cost + saving > baseline || best && (cost > best.cost || cost === best.cost &&
        Math.hypot(p.x - (source.x + target.x) / 2, p.y - (source.y + target.y) / 2) >=
          Math.hypot(grid.point(best.cell).x - (source.x + target.x) / 2, grid.point(best.cell).y - (source.y + target.y) / 2))) continue
      best = { cell, normal, a: grid.room[a], b: grid.room[b], cost }
    }
  }
  if (!best) return undefined
  const centre = grid.point(best.cell), tangent = { x: -best.normal.y, y: best.normal.x }, cells = new Set<number>(), clearance: number[] = []
  const reach = Math.ceil(2400 / scale / grid.step)
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const x = best.cell % grid.width + dx, y = Math.floor(best.cell / grid.width) + dy
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) continue
    const cell = y * grid.width + x, p = grid.point(cell), along = (p.x - centre.x) * tangent.x + (p.y - centre.y) * tangent.y
    if (Math.abs(along) > 800 / scale || grid.obstacle[cell]) continue
    clearance.push(cell)
    if (!grid.wall[cell] || grid.door[cell]) continue
    const a = grid.room[grid.index({ x: p.x + best.normal.x * probe, y: p.y + best.normal.y * probe })]
    const b = grid.room[grid.index({ x: p.x - best.normal.x * probe, y: p.y - best.normal.y * probe })]
    if (a === best.a && b === best.b || a === best.b && b === best.a) cells.add(cell)
  }
  return cells.size ? { cells, clearance, point: centre, normal: best.normal, rooms: [best.a, best.b],
    savedM: Number.isFinite(baseline) ? (baseline - best.cost) * grid.step * scale / 8000 : Infinity } : undefined
}

/** Doors remain the normal network. Local passages may shorten substantial
 * detours or connect otherwise unreachable rooms through the source wall. */
export const heatingPlanningPassages = (grid: HeatingGrid, source: Point, scale: number, checkpoint: () => void) => {
  const room = heatingSourceRoom(grid, source)
  if (!room) return []
  let root = grid.index(source)
  if (grid.wall[root] || grid.obstacle[root]) root = room.cells.filter((cell) => !grid.obstacle[cell]).reduce((a, b) => {
    const p = grid.point(a), q = grid.point(b)
    return Math.hypot(p.x - source.x, p.y - source.y) < Math.hypot(q.x - source.x, q.y - source.y) ? a : b
  })
  const distances = heatingAccessDistances(grid, [root], new Set(), true, checkpoint)
  const targets = grid.rooms.filter((candidate) => candidate.id !== room.id).flatMap((candidate) => {
    let farthest = -1
    for (const cell of candidate.cells) if (!grid.obstacle[cell] && !grid.loopObstacle[cell] && distances[cell] >= 0 &&
      (farthest < 0 || distances[cell] > distances[farthest])) farthest = cell
    return farthest < 0 ? [] : [grid.point(farthest)]
  })
  const result: NonNullable<ReturnType<typeof heatingFallbackPassage>>[] = []
  for (const sourceOnly of [true, false]) {
    const choices = targets.flatMap((target) => {
      const candidate = heatingFallbackPassage(grid, source, target, scale, { allowSource: sourceOnly, sourceOnly, minSavingM: sourceOnly ? 4 : 2, checkpoint })
      return candidate ? [candidate] : []
    }).sort((a, b) => b.savedM - a.savedM)
    const best = choices.find((candidate) => result.every((old) => Math.hypot(old.point.x - candidate.point.x, old.point.y - candidate.point.y) > 4000 / scale))
    if (best) { result.push(best); break }
  }
  for (const candidate of grid.rooms) {
    if (candidate.id === room.id || candidate.cells.some((cell) => distances[cell] >= 0) ||
      result.some((passage) => passage.rooms.includes(room.id) && passage.rooms.includes(candidate.id))) continue
    const target = candidate.cells.find((cell) => !grid.obstacle[cell] && !grid.loopObstacle[cell])
    if (target === undefined) continue
    const passage = heatingFallbackPassage(grid, source, grid.point(target), scale, { allowSource: true, sourceOnly: true, checkpoint })
    if (passage) result.push(passage)
  }
  return result
}
