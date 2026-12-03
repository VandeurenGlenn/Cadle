import type { Point, RectShape, Shape } from './model/types.js'
import { heatingPipeGeometry, heatingPipeLocalPoints } from './heating-geometry.js'
import { drawingUnitsForMetres } from './layout/drawing-scale.js'
import { segmentDistance } from './heating-distance.js'

type Box = { x: number; y: number; width: number; height: number }
export type HeatingCircuitLabel = Point & { text: string; fontSize: number; width: number; height: number }

/** A circuit keeps one colour from the source through its complete loop. */
export const heatingCircuitColor = (id: string | undefined, monochrome = false): string => {
  if (monochrome) return '#000000'
  const number = id?.match(/(\d+)$/)?.[1]
  const index = number ? Number(number) : [...id ?? '1'].reduce((sum, c) => sum + c.charCodeAt(0), 0)
  return index % 2 ? '#b42318' : '#175cd3'
}

const sameLevel = (a: number, b: number) => Math.abs(a - b) < 1e-7
const pipeAxis = (a: Point, b: Point) => sameLevel(a.y, b.y) && !sameLevel(a.x, b.x) ? 'x'
  : sameLevel(a.x, b.x) && !sameLevel(a.y, b.y) ? 'y' : undefined

/** Omit fabrication bends from the drawing and show widened return turns on
 * their original lanes. Keep the physical path for lengths and clearance. */
const schematicControls = (points: readonly Point[], pitch: number): Point[] => {
  if (!points.length) return []
  const controls: Point[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    // A wide U is made of two short lateral shifts and its three straight
    // legs. Fold both shifts back to the levels of the incoming/outgoing runs.
    if (i + 6 < points.length) {
      const [a, b, c, d, e, f, g, h] = points.slice(i - 1, i + 7)
      const axis = pipeAxis(a, b)
      if (axis && pipeAxis(c, d) === axis && pipeAxis(e, f) === axis && pipeAxis(g, h) === axis && pipeAxis(d, e)) {
        const cross = axis === 'x' ? 'y' : 'x', sign = Math.sign(b[axis] - a[axis])
        const shiftIn = (c[cross] - b[cross]) * Math.sign(g[cross] - b[cross])
        const shiftOut = (f[cross] - g[cross]) * Math.sign(b[cross] - g[cross])
        if ([c[axis] - b[axis], d[axis] - c[axis], e[axis] - f[axis], f[axis] - g[axis], g[axis] - h[axis]]
          .every((d) => d * sign > 0) && Math.abs(b[cross] - g[cross]) <= pitch * 1.5 &&
          shiftIn < -1e-7 && shiftOut < -1e-7 && Math.max(-shiftIn, -shiftOut) <= pitch / 2) {
          controls.push({ ...d, [cross]: b[cross] }, { ...e, [cross]: g[cross] })
          i += 5
          continue
        }
      }
    }
    controls.push(points[i])
  }
  return controls
}

const orthogonalPoints = (controls: readonly Point[], stepSize: number): Point[] => {
  const points: Point[] = controls.length ? [controls[0]] : []
  for (let i = 1; i < controls.length; i++) {
    const a = controls[i - 1], b = controls[i], axis = pipeAxis(a, b)
    if (axis) points.push(b)
    else if (!sameLevel(a.x, b.x) && !sameLevel(a.y, b.y)) {
      // Tight parallel transitions may share the same narrow corridor.
      // Keep schematic steps within a fraction of a stroke of that corridor.
      const dx = b.x - a.x, dy = b.y - a.y
      const steps = Math.max(1, Math.ceil(Math.min(Math.abs(dx), Math.abs(dy)) / stepSize))
      for (let step = 1; step <= steps; step++) {
        const x = step === steps ? b.x : a.x + dx * step / steps
        const y = step === steps ? b.y : a.y + dy * step / steps
        const previous = points.at(-1)!
        points.push(Math.abs(dx) >= Math.abs(dy) ? { x, y: previous.y } : { x: previous.x, y }, { x, y })
      }
    }
  }
  return points
}

const serializeOrthogonal = ([first, ...rest]: readonly Point[]) => {
  if (!first) return ''
  let path = `M ${first.x} ${first.y}`, previous = first
  for (const point of rest) {
    if (!sameLevel(point.x, previous.x)) path += ` H ${point.x}`
    if (!sameLevel(point.y, previous.y)) path += ` V ${point.y}`
    previous = point
  }
  return path
}

export const heatingSchematicPath = (points: readonly Point[], pitch: number, stroke: number): string =>
  serializeOrthogonal(orthogonalPoints(schematicControls(points, pitch), Math.max(.25, stroke * .35)))

type PipeDrawing = { points: Point[]; runs: { a: Point; b: Point; box: Box }[]; box: Box }
const drawingBox = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) })
const pipeDrawing = (points: Point[]): PipeDrawing => ({
  points,
  runs: points.slice(1).map((b, i) => ({ a: points[i], b, box: drawingBox(points[i], b) })),
  box: drawingBox({ x: Math.min(...points.map((p) => p.x)), y: Math.min(...points.map((p) => p.y)) },
    { x: Math.max(...points.map((p) => p.x)), y: Math.max(...points.map((p) => p.y)) })
})
const drawingsClash = (a: PipeDrawing, b: PipeDrawing, sameCircuit: boolean) => {
  if (!intersects(a.box, b.box)) return false
  const ends = (p: PipeDrawing) => [p.points[0], p.points.at(-1)!]
  const same = (p: Point, q: Point) => sameLevel(p.x, q.x) && sameLevel(p.y, q.y)
  const joints = sameCircuit ? ends(a).filter((p) => ends(b).some((q) => same(p, q))) : []
  return a.runs.some((from) => b.runs.some((to) => {
    if (!intersects(from.box, to.box)) return false
    if (pipeAxis(from.a, from.b) === pipeAxis(to.a, to.b)) {
      const along = pipeAxis(from.a, from.b)
      if (!along) return false
      return Math.min(Math.max(from.a[along], from.b[along]), Math.max(to.a[along], to.b[along])) -
        Math.max(Math.min(from.a[along], from.b[along]), Math.min(to.a[along], to.b[along])) > 1e-7
    }
    const [horizontal, vertical] = pipeAxis(from.a, from.b) === 'x' ? [from, to] : [to, from]
    return !joints.some((p) => same(p, { x: vertical.a.x, y: horizontal.a.y }))
  }))
}

const schematicScenes = new WeakMap<readonly Shape[], { key: string; paths: Map<string, string> }>()

/** Square corners may look like crossings where two physical bends nest. In
 * those places retain the curve corridor using small orthogonal steps. */
export const heatingSchematicPaths = (scene: readonly Shape[]): ReadonlyMap<string, string> => {
  const pipes = scene.filter((shape): shape is RectShape => shape.kind === 'rect' && !shape.hidden && !shape.rotation &&
    !shape.flipX && !shape.flipY && shape.heating?.kind === 'pipe' && !!shape.heating.automatic &&
    !!shape.heating.circuitId && (shape.heating.points?.length ?? 0) > 1)
  const key = JSON.stringify(pipes.map(({ id, start, end, heating, strokeWidth }) =>
    [id, start, end, strokeWidth, heating!.circuitId, heating!.pipeRole, heating!.points, heating!.drawingScale, heating!.spacingMm, heating!.bendRadiusMm, heating!.design?.minBendRadiusMm]))
  const cached = schematicScenes.get(scene)
  if (cached?.key === key) return cached.paths
  const paths = pipes.map((shape) => pipeDrawing(orthogonalPoints(schematicControls(heatingPipeLocalPoints(shape),
    drawingUnitsForMetres(shape.heating!.spacingMm / 1000, shape.heating!.drawingScale)), Math.max(.25, (shape.strokeWidth ?? 2) * .35))))
  const fallback = new Map<number, PipeDrawing>(), switched = new Set<number>()
  const detailed = (i: number) => {
    let path = fallback.get(i)
    if (!path) {
      const pieces = heatingPipeGeometry(pipes[i]).pieces
      path = pipeDrawing(orthogonalPoints(pieces.length ? [pieces[0].a, ...pieces.map((piece) => piece.b)] : [], .18))
      fallback.set(i, path)
    }
    return path
  }
  // Converting a corner in one pair can expose a conflict with an earlier
  // neighbour. Each pipe switches at most once, so stop when a pass is stable.
  let previous: number
  do {
    previous = switched.size
    for (let i = 0; i < pipes.length; i++) for (let j = i + 1; j < pipes.length; j++) {
      if (switched.has(i) && switched.has(j)) continue
      const sameCircuit = pipes[i].heating!.circuitId === pipes[j].heating!.circuitId
      if (!drawingsClash(paths[i], paths[j], sameCircuit)) continue
      const order = pipes[i].heating!.pipeRole === 'loop' ? [j, i] : [i, j]
      const alone = order.find((index) => !switched.has(index) && !drawingsClash(detailed(index), paths[index === i ? j : i], sameCircuit))
      for (const index of alone === undefined ? order : [alone]) {
        paths[index] = detailed(index)
        switched.add(index)
      }
    }
  } while (switched.size > previous)
  const result = new Map(pipes.map((shape, i) => [shape.id, serializeOrthogonal(paths[i].points)]))
  schematicScenes.set(scene, { key, paths: result })
  return result
}

const labels = new Map<string, HeatingCircuitLabel | null>()
const compactId = (id: string) => {
  const number = id.match(/(\d{1,8})$/)?.[1]
  return number ? String(Number(number)) : id
}
const intersects = (a: Box, b: Box) => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y

/** Pick a real empty body pocket, rather than the bounding-box corner or an
 * architectural void between two connected fields. Dense fields may have no
 * readable slot: their ID remains available in the title and circuit table. */
export const heatingCircuitLabelPosition = (shape: RectShape, obstacles: readonly Box[] = []): HeatingCircuitLabel | undefined => {
  const data = shape.heating
  if (!data || data.kind !== 'pipe' || !data.automatic || data.pipeRole !== 'loop' || !data.points?.length) return
  const bounds = { x: Math.min(shape.start.x, shape.end.x), y: Math.min(shape.start.y, shape.end.y),
    width: Math.abs(shape.end.x - shape.start.x), height: Math.abs(shape.end.y - shape.start.y) }
  const cx = bounds.x + bounds.width / 2, cy = bounds.y + bounds.height / 2
  const inverse = (p: Point): Point => {
    const angle = -(shape.rotation ?? 0) * Math.PI / 180, dx = p.x - cx, dy = p.y - cy
    return { x: cx + (dx * Math.cos(angle) - dy * Math.sin(angle)) * (shape.flipX ? -1 : 1),
      y: cy + (dx * Math.sin(angle) + dy * Math.cos(angle)) * (shape.flipY ? -1 : 1) }
  }
  const blocked = obstacles.map((box) => {
    if (!(shape.rotation || shape.flipX || shape.flipY)) return box
    const points = [inverse(box), inverse({ x: box.x + box.width, y: box.y }), inverse({ x: box.x, y: box.y + box.height }),
      inverse({ x: box.x + box.width, y: box.y + box.height })]
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y)
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  }).filter((box) => intersects(box, bounds))
  const text = compactId(data.circuitId ?? data.name)
  const key = JSON.stringify([bounds, data.points, data.circuitId, data.name, data.spacingMm, data.drawingScale, data.design, data.bendRadiusMm,
    shape.rotation, shape.flipX, shape.flipY, shape.strokeWidth, blocked])
  if (labels.has(key)) return labels.get(key) ?? undefined
  const geometry = heatingPipeGeometry({ ...shape, rotation: 0, flipX: false, flipY: false })
  const pieces = geometry.pieces, pitch = drawingUnitsForMetres(data.spacingMm / 1000, data.drawingScale)
  const stroke = (shape.strokeWidth ?? 2) / 2
  const candidates: Point[] = [{ x: cx, y: cy }]
  const runs = pieces.filter(({ a, b }) => Math.hypot(a.x - b.x, a.y - b.y) >= pitch * 2 &&
    (Math.abs(a.x - b.x) < 1e-7 || Math.abs(a.y - b.y) < 1e-7))
  // Midpoints between nearby parallel laying runs find off-centre and concave
  // field cores too. The subsequent curve/fixture checks decide actual safety.
  for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
    const a = runs[i], b = runs[j], vertical = Math.abs(a.a.x - a.b.x) < 1e-7
    if (vertical !== (Math.abs(b.a.x - b.b.x) < 1e-7)) continue
    const gap = vertical ? Math.abs(a.a.x - b.a.x) : Math.abs(a.a.y - b.a.y)
    if (gap < 8 || gap > pitch * 4) continue
    const low = Math.max(Math.min(vertical ? a.a.y : a.a.x, vertical ? a.b.y : a.b.x), Math.min(vertical ? b.a.y : b.a.x, vertical ? b.b.y : b.b.x))
    const high = Math.min(Math.max(vertical ? a.a.y : a.a.x, vertical ? a.b.y : a.b.x), Math.max(vertical ? b.a.y : b.a.x, vertical ? b.b.y : b.b.x))
    if (high - low < 10) continue
    for (const ratio of [.5, .35, .65]) candidates.push(vertical
      ? { x: (a.a.x + b.a.x) / 2, y: low + (high - low) * ratio }
      : { x: low + (high - low) * ratio, y: (a.a.y + b.a.y) / 2 })
  }
  const unique = new Map<string, Point>()
  for (const p of candidates) unique.set(`${p.x.toFixed(2)},${p.y.toFixed(2)}`, p)
  const bucket = Math.max(pitch * 4, 1), nearby = new Map<string, typeof pieces>()
  for (const piece of pieces) {
    for (let y = Math.floor((Math.min(piece.a.y, piece.b.y) - pitch * 2) / bucket); y <= Math.floor((Math.max(piece.a.y, piece.b.y) + pitch * 2) / bucket); y++)
      for (let x = Math.floor((Math.min(piece.a.x, piece.b.x) - pitch * 2) / bucket); x <= Math.floor((Math.max(piece.a.x, piece.b.x) + pitch * 2) / bucket); x++) {
        const key = `${x},${y}`, list = nearby.get(key) ?? []; list.push(piece); nearby.set(key, list)
      }
  }
  // Rank real empty pockets before closeness to the overall bounding centre.
  // A long approach stem can otherwise crowd all candidates out of the body.
  const ordered = [...unique.values()].filter((p) => !blocked.some((box) => intersects(
    { x: p.x - 5, y: p.y - 5, width: 10, height: 10 }, box))).map((point) => ({ point,
      clearance: Math.min(...(nearby.get(`${Math.floor(point.x / bucket)},${Math.floor(point.y / bucket)}`) ?? [])
        .map(({ a, b }) => segmentDistance(point, a, b))) }))
    .filter(({ clearance }) => clearance <= pitch * 2)
    .sort((a, b) => b.clearance - a.clearance || Math.hypot(a.point.x - cx, a.point.y - cy) - Math.hypot(b.point.x - cx, b.point.y - cy)).slice(0, 192)
  const surrounded = (p: Point) => {
    let left = false, right = false, top = false, bottom = false
    for (const { a, b } of pieces) {
      if ((a.y <= p.y && b.y >= p.y || b.y <= p.y && a.y >= p.y) && Math.abs(b.y - a.y) > 1e-7) {
        const x = a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)
        left ||= x < p.x; right ||= x > p.x
      }
      if ((a.x <= p.x && b.x >= p.x || b.x <= p.x && a.x >= p.x) && Math.abs(b.x - a.x) > 1e-7) {
        const y = a.y + (b.y - a.y) * (p.x - a.x) / (b.x - a.x)
        top ||= y < p.y; bottom ||= y > p.y
      }
      if (left && right && top && bottom) return true
    }
    return false
  }
  let chosen: HeatingCircuitLabel | undefined
  for (const fontSize of [12, 10]) {
    const width = Math.max(fontSize * .62, text.length * fontSize * .62) + 2.4, height = fontSize + 2.4
    for (const { point: p } of ordered) {
      const box = { x: p.x - width / 2, y: p.y - height / 2, width, height }
      if (box.x < bounds.x || box.y < bounds.y || box.x + width > bounds.x + bounds.width || box.y + height > bounds.y + bounds.height ||
        blocked.some((other) => intersects(box, other))) continue
      if (pieces.some(({ a, b }) => intersects(box, { x: Math.min(a.x, b.x) - stroke, y: Math.min(a.y, b.y) - stroke,
        width: Math.abs(a.x - b.x) + stroke * 2, height: Math.abs(a.y - b.y) + stroke * 2 }))) continue
      if (surrounded(p)) { chosen = { ...p, text, fontSize, width, height }; break }
    }
    if (chosen) break
  }
  labels.set(key, chosen ?? null)
  if (labels.size > 96) labels.delete(labels.keys().next().value!)
  return chosen
}
