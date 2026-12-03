import type { Point } from './model/types.js'

type Axis = 'x' | 'y'
const axisOf = (a: Point, b: Point): Axis | undefined =>
  Math.abs(a.x - b.x) < 1e-7 ? 'y' : Math.abs(a.y - b.y) < 1e-7 ? 'x' : undefined
const across = (axis: Axis): Axis => axis === 'x' ? 'y' : 'x'

type Lead = {
  goal: number; points: Point[]; trunk: Axis; travel: number; advance: number
  before: number; after: number; bridge: number; leave: number
}

/** Locate a lateral bend followed by another long run, using the supplied
 * direction so that mirrored floors use the same lane ordering. */
const bridgeLead = (points: Point[], goal: number, radius: number): Lead | undefined => {
  if (points.length < 8) return
  const trunk = axisOf(points[1], points[2])
  if (!trunk || axisOf(points[0], points[1]) !== across(trunk) ||
    Math.abs(points[2][trunk] - points[1][trunk]) < radius * 12) return
  const down = across(trunk), travel = Math.sign(points[2][trunk] - points[1][trunk])
  const advance = Math.sign(points[0][down] - points[1][down])
  const bridge = points.findIndex((p, i) => i >= 3 && i + 3 < points.length &&
    axisOf(points[i - 1], p) === down && axisOf(p, points[i + 1]) === trunk &&
    axisOf(points[i + 1], points[i + 2]) === down &&
    (points[i + 1][trunk] - p[trunk]) * travel >= radius * 2 &&
    (points[i + 1][trunk] - p[trunk]) * travel <= radius * 6 &&
    (p[down] - points[i - 1][down]) * advance >= radius * 4 &&
    (points[i + 2][down] - points[i + 1][down]) * advance >= radius * 4)
  if (bridge < 0 || !advance) return
  return { goal, points, trunk, travel, advance, before: points[bridge][trunk], after: points[bridge + 1][trunk],
    bridge: points[bridge][down], leave: bridge + 2 }
}

/** Give both leads of each circuit consistent positions through a shared S.
 * A circuit that branches first gets the first lane at the far elbow. The
 * caller checks the full rounded curves before adopting any of these layouts. */
export function* sharedHeatingBridgeLayouts(routes: Point[][], radius: number, step: number, diameter: number,
  conflicting: (a: number, b: number) => boolean): Generator<{ order: number[]; layouts: Iterable<Point[][]> }> {
  const leads = routes.map((points, goal) => bridgeLead(points, goal, radius))
  const used = new Set<number>()
  for (const reference of leads) {
    if (!reference || used.has(reference.goal)) continue
    const peers = leads.filter((lead): lead is Lead => Boolean(lead && lead.trunk === reference.trunk &&
      lead.advance === reference.advance && lead.travel === reference.travel && Math.abs(lead.before - reference.before) < radius * 2 &&
      Math.abs(lead.after - reference.after) < radius * 2 && Math.abs(lead.bridge - reference.bridge) < radius * 2))
    const both = new Set(peers.map(({ goal }) => goal))
    const group = peers.filter(({ goal }) => both.has(goal ^ 1))
    if (group.length < 6 || group.length > 10 || !group.some(({ goal }) => group.some((p) => p.goal >> 1 !== goal >> 1 &&
      conflicting(goal >> 1, p.goal >> 1)))) continue
    for (const { goal } of group) used.add(goal)
    const { trunk, travel, advance } = reference, down = across(trunk)
    const referenceLeading = (p: Lead) => p.points[0][trunk] * travel
    const leadFor = (goal: number) => leads[goal]!
    const station = (p: Lead) => p.points[p.leave][down] * advance
    group.sort((a, b) => {
      const roomOrder = (p: Lead) => (referenceLeading(p) + referenceLeading(leadFor(p.goal ^ 1))) / 2
      return roomOrder(a) - roomOrder(b) || station(a) - station(b)
    })
    const startStation = Math.min(...group.map(({ points }) => points[0][trunk] * travel))
    const topStation = Math.min(...group.map(({ points }) => points[1][down] * advance))
    const before = Math.max(...group.map((p) => p.before * travel))
    const after = Math.max(...group.map((p) => p.after * travel))
    const bridge = Math.min(...group.map((p) => p.bridge * advance))
    const makePoint = (along: number, side: number): Point =>
      trunk === 'x' ? { x: along * travel, y: side * advance } : { x: side * advance, y: along * travel }
    // Reserve enough width for all tubes. Try the nominal pitch first,
    // with an explicit positive clearance in the tighter alternatives.
    const layouts = function* () {
      for (const pitch of new Set([step * 2, diameter + step / 5, diameter + step / 10].filter((value) => value > diameter)))
        for (const rise of [step * 11, step * 9, step * 7, step * 5, step * 3]) for (const outside of [step * 4, step * 6, step * 2])
          for (const horizontal of [step * 2, 0, -step * 2]) for (const width of [0, -step, step]) {
            yield group.map((lead, i) => {
              const offset = i * pitch, first = startStation - outside + offset, top = topStation - outside + offset
              const firstTurn = before - horizontal - offset, bridgeLevel = bridge - rise + offset, secondTurn = after + width - offset
              return [makePoint(first, lead.points[0][down] * advance), makePoint(first, top),
                makePoint(firstTurn, top), makePoint(firstTurn, bridgeLevel), makePoint(secondTurn, bridgeLevel),
                makePoint(secondTurn, station(lead)), ...lead.points.slice(lead.leave + 1)]
            })
          }
    }
    yield { order: group.map(({ goal }) => goal), layouts: layouts() }
  }
}

/** After splitting off the common bridge, a still-parallel tail can touch its
 * return at the next two corners. Move both tail runs by a small amount. */
export function* spaceHeatingBridgeTail(points: Point[], step: number): Generator<Point[]> {
  const horizontal = axisOf(points[5], points[6])
  if (!horizontal || points.length < 9) return
  const side = across(horizontal)
  const corner = points.findIndex((point, i) => i >= 6 && i + 2 < points.length &&
    axisOf(points[i - 1], point) === horizontal && axisOf(point, points[i + 1]) === side &&
    axisOf(points[i + 1], points[i + 2]) === horizontal)
  if (corner < 0) return
  for (const [outer, inner] of [[-1, -1], [1, 1], [-1, 1], [1, -1]]) yield points.map((point, i) => ({
    ...point,
    [side]: point[side] + (i >= 5 && i <= corner ? outer * step / 2 : 0),
    [horizontal]: point[horizontal] + (i === corner || i === corner + 1 ? inner * step / 2 : 0)
  }))
}
