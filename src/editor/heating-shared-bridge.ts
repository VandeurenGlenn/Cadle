import type { Point } from './model/types.js'

type Axis = 'x' | 'y'
const axisOf = (a: Point, b: Point): Axis | undefined =>
  Math.abs(a.x - b.x) < 1e-7 ? 'y' : Math.abs(a.y - b.y) < 1e-7 ? 'x' : undefined
const across = (axis: Axis): Axis => axis === 'x' ? 'y' : 'x'

/** Translate a whole paired corridor while preserving its field endpoints. */
export function* shiftHeatingCorridorPair(pair: Point[][], diameter: number): Generator<Point[][]> {
  if (pair.length !== 2 || pair.some((path) => path.length < 5)) return
  const firstAxis = axisOf(pair[0][0], pair[0][1]), lastAxis = axisOf(pair[0].at(-2)!, pair[0].at(-1)!)
  if (!firstAxis || !lastAxis || pair.some((path) =>
    axisOf(path[0], path[1]) !== firstAxis || axisOf(path.at(-2)!, path.at(-1)!) !== lastAxis ||
    axisOf(path[1], path[2]) !== across(firstAxis) || axisOf(path.at(-3)!, path.at(-2)!) !== across(lastAxis))) return
  for (const distance of [diameter / 2, diameter, diameter * 1.5]) {
    for (const dx of [-distance, distance]) for (const dy of [distance, -distance]) for (const sourceSign of [1, -1]) {
      const offset = { x: dx, y: dy }
      const sourceAxis = across(firstAxis), terminalAxis = across(lastAxis)
      const candidate = pair.map((path) => path.map((point, i) => {
        if (i === path.length - 1) return { ...point }
        if (i === 0) return { ...point, [sourceAxis]: point[sourceAxis] + sourceSign * distance }
        if (i === 1) return { ...point, [sourceAxis]: point[sourceAxis] + sourceSign * distance,
          [firstAxis]: point[firstAxis] + offset[firstAxis] }
        if (i === path.length - 2) return { ...point, [terminalAxis]: point[terminalAxis],
          [lastAxis]: point[lastAxis] + offset[lastAxis] }
        return { ...point, x: point.x + dx, y: point.y + dy }
      }))
      if (candidate.some((path, i) => {
        const original = pair[i]
        return (path[1][firstAxis] - path[0][firstAxis]) * (original[1][firstAxis] - original[0][firstAxis]) <= 0 ||
          (path.at(-1)![lastAxis] - path.at(-2)![lastAxis]) *
          (original.at(-1)![lastAxis] - original.at(-2)![lastAxis]) <= 0
      })) continue
      yield candidate
    }
  }
}

type Lead = {
  goal: number; points: Point[]; trunk: Axis; travel: number; advance: number
  before: number; after: number; bridge: number; leave: number
}

/** Rebuild two interleaved source elbows and their shared straight trunk as
 * nested, concentric bends. The caller audits every resulting complete tube. */
export function* sharedHeatingSourceElbows(routes: Point[][], order: number[], radius: number, step: number,
  diameter: number, scale: number): Generator<Point[][]> {
  if (order.length !== 4) return
  const first = routes[order[0]]
  if (first.length < 4) return
  const side = axisOf(first[0], first[1]), trunk = axisOf(first[1], first[2])
  if (!side || !trunk || side === trunk || axisOf(first[2], first[3]) !== side) return
  const advance = Math.sign(first[1][side] - first[0][side]), travel = Math.sign(first[2][trunk] - first[1][trunk])
  if (!advance || !travel || order.some((goal) => {
    const p = routes[goal]
    return p.length < 4 || axisOf(p[0], p[1]) !== side || axisOf(p[1], p[2]) !== trunk ||
      axisOf(p[2], p[3]) !== side || Math.sign(p[1][side] - p[0][side]) !== advance ||
      Math.sign(p[2][trunk] - p[1][trunk]) !== travel ||
      Math.sign(p[3][side] - p[2][side]) !== -advance
  })) return
  const ranked = [...order].sort((a, b) => routes[a][1][trunk] * travel - routes[b][1][trunk] * travel)
  // The distal elbows must branch in the opposite order, otherwise reordering
  // this fan would introduce a crossing farther along the trunk.
  if (ranked.some((goal, i) => i && routes[goal][2][trunk] * travel >= routes[ranked[i - 1]][2][trunk] * travel)) return
  const pitch = Math.max(step * 2, diameter * 1.25)
  const start = Math.min(...ranked.map((goal) => routes[goal][1][trunk] * travel))
  const end = Math.max(...ranked.map((goal) => routes[goal][2][trunk] * travel))
  const level = Math.max(...ranked.map((goal) => routes[goal][1][side] * advance))
  const ranks = new Map(ranked.map((goal, i) => [goal, i]))
  for (let rise = 0; rise <= 8; rise++) for (const extension of [0, step, step * 2]) {
    yield order.map((goal) => {
      const i = ranks.get(goal)!, points = routes[goal]
      return points.map((point, index) => {
        if (index > 3) return { ...point }
        return { ...point,
          ...(index < 2 ? { [trunk]: (start + i * pitch) * travel } : {}),
          ...(index === 0 ? { [side]: point[side] - extension * advance } : {}),
          ...(index === 1 || index === 2 ? { [side]: (level - i * pitch + rise * step) * advance } : {}),
          ...(index === 2 || index === 3 ? { [trunk]: (end - i * pitch) * travel } : {}),
          ...(index === 1 ? { bendRadiusMm: (radius + (3 - i) * pitch) * scale / 8 } : {}),
          ...(index === 2 ? { bendRadiusMm: (radius + i * pitch) * scale / 8 } : {}) }
      })
    })
  }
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
  const emitted = new Set<string>()
  for (const reference of leads) {
    if (!reference || used.has(reference.goal)) continue
    const peers = leads.filter((lead): lead is Lead => Boolean(lead && lead.trunk === reference.trunk &&
      lead.advance === reference.advance && lead.travel === reference.travel && Math.abs(lead.before - reference.before) < radius * 2 &&
      Math.abs(lead.after - reference.after) < radius * 2 && Math.abs(lead.bridge - reference.bridge) < radius * 2))
    const both = new Set(peers.map(({ goal }) => goal))
    const group = peers.filter(({ goal }) => both.has(goal ^ 1))
    if (group.length < 4 || !group.some(({ goal }) => group.some((p) => p.goal >> 1 !== goal >> 1 &&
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
    const circuits = [...new Set(group.map(({ goal }) => goal >> 1))]
    const groups: Lead[][] = group.length <= 10 ? [group] : []
    // A neighbouring pair need not move just because it shares a doorway.
    // Try the actual conflicts separately if the full ribbon hits a coil.
    for (let a = 0; a < circuits.length; a++) for (let b = a + 1; b < circuits.length; b++) {
      if (conflicting(circuits[a], circuits[b])) {
        groups.push(group.filter(({ goal }) => goal >> 1 === circuits[a] || goal >> 1 === circuits[b]))
      }
    }
    for (const group of groups) {
      const key = group.map(({ goal }) => goal).sort((a, b) => a - b).join(',')
      if (emitted.has(key)) continue
      emitted.add(key)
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
}

/** After splitting off the common bridge, a still-parallel tail can touch its
 * return at the next two corners. Move both tail runs by a small amount. */
export function* spaceHeatingBridgeTail(points: Point[], step: number): Generator<Point[]> {
  if (points.length < 9) return
  const horizontal = axisOf(points[5], points[6])
  if (!horizontal) return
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
