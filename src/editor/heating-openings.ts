import type { Point, Shape, SymbolShape } from './model/types.js'
import { renderedSymbolScale } from './model/symbol-scale.js'
import { isStairVariant } from './model/stair-geometry.js'
import { drawingUnitsForMetres } from './layout/drawing-scale.js'

const heatingSymbolPath = (shape: SymbolShape) =>
  shape.path.replaceAll('%20', ' ').replaceAll('\\', '/').split(/[?#]/)[0]

/** Match the architectural door asset explicitly: a door bell or electric lock
 * is still an appliance, never an opening through a wall. */
export const isHeatingDoorSymbol = (shape: Shape): shape is SymbolShape => shape.kind === 'symbol' &&
  /(?:^|\/)floor plan\/door\.svg$/i.test(heatingSymbolPath(shape))

export const isHeatingStairSymbol = (shape: Shape): shape is SymbolShape => shape.kind === 'symbol' &&
  /(?:^|\/)floor plan\/stairs-[^/]+\.svg$/i.test(heatingSymbolPath(shape))

export const isHeatingSymbolObstacle = (shape: Shape): boolean =>
  !shape.hidden && shape.kind !== 'door' && shape.heatingObstacle !== false &&
  (shape.heatingObstacle === true || shape.heating?.kind === 'exclusion' ||
    (shape.kind === 'rect' && isStairVariant(shape.variant)) ||
    (shape.kind === 'symbol' && !shape.heating)) && !isHeatingDoorSymbol(shape)

type Footprint = { x: number; y: number; width: number; height: number }
/** Source rectangles are floor-plan furnishings unless explicitly allowed.
 * Locking controls editing, not whether a cabinet occupies the floor.
 * Grouped stair treads share
 * one footprint, so the spaces between drawn treads are not laying surface.
 * An enclosing floor/frame rectangle is not furniture. Explicit overrides win. */
export const heatingObstacleBounds = (shapes: readonly Shape[], boundsFor: (shape: Shape) => Footprint, scale?: number): Footprint[] => {
  const groups = new Map<string, Footprint>(), result: Footprint[] = []
  for (const shape of shapes) {
    if (shape.hidden || shape.heatingObstacle === false) continue
    const fixedRect = shape.kind === 'rect' && !shape.heating &&
      (!shape.variant || shape.variant === 'rect' || shape.variant === 'built-in-cabinet')
    if (!isHeatingSymbolObstacle(shape) && !fixedRect) continue
    const b = boundsFor(shape)
    if (fixedRect && shape.heatingObstacle !== true && shapes.some((wall) => wall.kind === 'wall' && !wall.hidden && [wall.start, wall.end].some((p) => p.x > b.x + 4 && p.x < b.x + b.width - 4 && p.y > b.y + 4 && p.y < b.y + b.height - 4))) continue
    if (fixedRect && shape.heatingObstacle !== true) {
      const enclosed = shapes.filter((wall) => wall.kind === 'wall' && !wall.hidden && [wall.start, wall.end].every((p) =>
        p.x >= b.x - 1 && p.x <= b.x + b.width + 1 && p.y >= b.y - 1 && p.y <= b.y + b.height + 1))
      if (enclosed.some((wall) => wall.kind === 'wall' && Math.abs(wall.end.x - wall.start.x) > Math.abs(wall.end.y - wall.start.y)) &&
        enclosed.some((wall) => wall.kind === 'wall' && Math.abs(wall.end.y - wall.start.y) > Math.abs(wall.end.x - wall.start.x))) continue
    }
    if (fixedRect && shape.groupId) {
      const old = groups.get(shape.groupId)
      groups.set(shape.groupId, old ? { x: Math.min(old.x, b.x), y: Math.min(old.y, b.y), width: Math.max(old.x + old.width, b.x + b.width) - Math.min(old.x, b.x), height: Math.max(old.y + old.height, b.y + b.height) - Math.min(old.y, b.y) } : b)
    } else result.push(b)
  }
  const footprints = [...result, ...groups.values()]
  return scale === undefined ? footprints : [...footprints, ...narrowHeatingWallGaps(shapes, footprints, scale)]
}

/** The threshold is the bottom straight edge of Floor plan/door.svg. Use that
 * edge, not the whole swing square, and apply the same flip/rotation as the SVG. */
export const heatingDoorSymbolThreshold = (shape: SymbolShape): { start: Point; end: Point } => {
  const size = 24 * renderedSymbolScale(shape.path, shape.scale), svgScale = size / 201.63517060367454
  const radians = (shape.rotation ?? 0) * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians)
  const transform = (x: number): Point => {
    const dx = (x - 200.5748031496063 / 2) * svgScale * (shape.flipX ? -1 : 1)
    const dy = (198.58792 - 201.63517060367454 / 2) * svgScale * (shape.flipY ? -1 : 1)
    return { x: shape.position.x + dx * cos - dy * sin, y: shape.position.y + dx * sin + dy * cos }
  }
  return { start: transform(1.4593176), end: transform(197.93176) }
}


/** Close unusable straight strips from the finished wall face to a fixed
 * footprint. Clip at openings, so a nearby object cannot seal the doorway. */
const narrowHeatingWallGaps = (shapes: readonly Shape[], footprints: readonly Footprint[], scale: number): Footprint[] => {
  const maxGap = drawingUnitsForMetres(.2, scale)
  const openings = shapes.flatMap((shape) => {
    if (shape.hidden) return []
    if (shape.kind === 'door' || shape.kind === 'gate') return [shape]
    return isHeatingDoorSymbol(shape) ? [heatingDoorSymbolThreshold(shape)] : []
  })
  const gaps: Footprint[] = []
  for (const wall of shapes) {
    if (wall.kind !== 'wall' || wall.hidden) continue
    const { start, end } = wall
    const along = Math.abs(start.y - end.y) < 1e-7 ? 'x' : Math.abs(start.x - end.x) < 1e-7 ? 'y' : undefined
    if (!along) continue
    const across = along === 'x' ? 'y' : 'x'
    const halfWidth = (wall.strokeWidth ?? 6) / 2
    const startAlong = Math.min(start[along], end[along]), endAlong = Math.max(start[along], end[along])
    const openingsAlong = openings.flatMap(({ start: a, end: b }) =>
      Math.max(Math.abs(a[across] - start[across]), Math.abs(b[across] - start[across])) <= halfWidth + 1e-7
        ? [{ low: Math.min(a[along], b[along]), high: Math.max(a[along], b[along]) }] : [])
      .sort((a, b) => a.low - b.low)
    for (const footprint of footprints) {
      const alongSize = along === 'x' ? footprint.width : footprint.height
      const acrossSize = across === 'x' ? footprint.width : footprint.height
      const high = Math.min(endAlong, footprint[along] + alongSize)
      let low = Math.max(startAlong, footprint[along])
      if (high - low <= 1e-7) continue
      const side = footprint[across] >= start[across] ? 1 : -1
      const face = start[across] + side * halfWidth
      const edge = footprint[across] + (side < 0 ? acrossSize : 0)
      const clearance = (edge - face) * side
      if (clearance <= 1e-7 || clearance > maxGap + 1e-7) continue
      const acrossStart = Math.min(face, edge), acrossWidth = Math.abs(edge - face)
      for (const opening of [...openingsAlong, { low: high, high }]) {
        if (opening.high <= low && opening.low < high) continue
        const span = Math.min(high, opening.low) - low
        if (span > 1e-7) gaps.push(along === 'x' ? { x: low, y: acrossStart, width: span, height: acrossWidth }
          : { x: acrossStart, y: low, width: acrossWidth, height: span })
        low = Math.max(low, opening.high)
        if (low >= high) break
      }
    }
  }
  return gaps
}
