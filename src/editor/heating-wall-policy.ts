import type { Point, Shape } from './model/types.js'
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

/** Separately drawn rooms can share a doorway but have no door from the
 * open collector corridor. Reserve one local inlet per inaccessible room,
 * never a general permission to travel through perimeter walls. */
const corridorPassages = (grid: HeatingGrid, source: Point, scale: number, checkpoint: () => void, scene: readonly Shape[]) => {
  const root = grid.index(source)
  const result: NonNullable<ReturnType<typeof heatingFallbackPassage>>[] = []
  if (root < 0 || grid.room[root] !== -1 || grid.obstacle[root]) return result
  const access = heatingAccessDistances(grid, [root], new Set(), false, checkpoint)
  const blocked = grid.rooms.filter(room => !room.cells.some(cell => access[cell] >= 0))
  if (!blocked.length) return result
  // Furniture blocking an existing doorway must not turn it into permission
  // to make another opening. Check structural reachability separately.
  const doorAccess = heatingAccessDistances({ ...grid, obstacle: new Uint8Array(grid.wall.length) }, [root], new Set(), false, checkpoint)
  const windows = scene.flatMap(shape => shape.kind === 'window' && !shape.hidden ? [shape] : [])
  const half = Math.floor(800 / scale / grid.step), approach = Math.ceil(1600 / scale / grid.step)
  const depth = Math.ceil(2400 / scale / grid.step)
  if (half < 1) return result
  for (const room of blocked) {
    if (room.cells.some(cell => doorAccess[cell] >= 0)) continue
    // Test the wall facing the source first, starting at its midpoint.
    const sides = [
      { axis: 'y', edge: room.minY, sign: 1, lo: room.minX, hi: room.maxX },
      { axis: 'y', edge: room.maxY, sign: -1, lo: room.minX, hi: room.maxX },
      { axis: 'x', edge: room.minX, sign: 1, lo: room.minY, hi: room.maxY },
      { axis: 'x', edge: room.maxX, sign: -1, lo: room.minY, hi: room.maxY }
    ] as const
    const candidates = sides.map(side => ({ ...side, distance: side.sign *
      (side.edge - (source[side.axis] - grid.origin[side.axis]) / grid.step) }))
      .filter(side => side.distance > approach).sort((a, b) => a.distance - b.distance)
    for (const { axis, edge, sign, lo, hi } of candidates) {
      const normal = axis === 'y' ? { x: 0, y: sign } : { x: sign, y: 0 }
      const cellAt = (along: number, intoRoom: number) => axis === 'y'
        ? (edge + sign * intoRoom) * grid.width + along : along * grid.width + edge + sign * intoRoom
      const mid = Math.round((lo + hi) / 2)
      const centres = Array.from({ length: Math.max(0, hi - lo + 1 - 2 * half) }, (_, i) => lo + half + i)
        .sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))
      for (const centre of centres) {
        checkpoint()
        let thickness = 0
        while (thickness < depth && grid.wall[cellAt(centre, -1 - thickness)]) thickness++
        if (!thickness || thickness === depth) continue
        const cells = new Set<number>(), clearance: number[] = []
        let clear = true
        for (let lane = centre - half; lane <= centre + half && clear; lane++) {
          for (let i = -thickness - approach; i <= approach; i++) {
            const cell = cellAt(lane, i)
            const wall = i < 0 && i >= -thickness
            if (grid.obstacle[cell] || grid.door[cell] ||
              (wall ? !grid.wall[cell] : i >= 0 ? grid.room[cell] !== room.id : grid.room[cell] !== -1 || access[cell] < 0)) {
              clear = false; break
            }
            if (wall) cells.add(cell)
            clearance.push(cell)
          }
        }
        if (!clear) continue
        const inner = grid.point(cellAt(centre, -1)), outer = grid.point(cellAt(centre, -thickness))
        const point = { x: (inner.x + outer.x) / 2, y: (inner.y + outer.y) / 2 }
        if (windows.some(({ start, end }) => point.x >= Math.min(start.x, end.x) - approach * grid.step &&
          point.x <= Math.max(start.x, end.x) + approach * grid.step && point.y >= Math.min(start.y, end.y) - approach * grid.step &&
          point.y <= Math.max(start.y, end.y) + approach * grid.step)) continue
        result.push({ cells, clearance, point, normal, rooms: [room.id, -1], savedM: Infinity })
        break
      }
      if (result.at(-1)?.rooms[0] === room.id) break
    }
  }
  return result
}

/** Doors remain the normal network. Local passages may shorten substantial
 * detours or connect otherwise unreachable rooms through the source wall. */
export const heatingPlanningPassages = (grid: HeatingGrid, source: Point, scale: number, checkpoint: () => void, scene: readonly Shape[] = []) => {
  const room = heatingSourceRoom(grid, source)
  if (!room) return corridorPassages(grid, source, scale, checkpoint, scene)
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
