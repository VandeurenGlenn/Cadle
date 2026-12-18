import { oneWireSymbolConnectionAnchors } from './layout/onewire-connections.js'
import type { LineShape, Point, Shape } from './model/types.js'
import { isOneWireRailShape } from './layout/onewire-regeneration.js'
import { connectionSegments } from './model/electrical-connection.js'

export type OneWireEnergyFlowSegment = {
  from: Point
  to: Point
  source: 'default' | 'generator'
}

export const ENERGY_SCENARIO_DURATION = '3.6s'
export const ENERGY_SCENARIO_KEY_TIMES = '0;0.04;0.42;0.5;0.54;0.96;1'

// The first half visualises grid import; the second half visualises PV
// self-consumption and possible surplus export. The windows never overlap.
export const energyScenarioOpacityValues = (source: OneWireEnergyFlowSegment['source']): string =>
  source === 'generator' ? '0;0;0;0;1;1;0' : '0;1;1;0;0;0;0'

const FORWARD_ROLES = new Set([
  'incoming',
  'main-to-rail',
  'residual-to-rail',
  'residual-outgoing'
])

const REVERSE_ROLES = new Set([
  'grid-incoming',
  'solar-branch',
  'solar-breaker-to-inverter',
  'solar-inverter-to-panels'
])

const GENERATOR_ROLES = new Set([
  'solar-branch',
  'solar-breaker-to-inverter',
  'solar-inverter-to-panels'
])

const BIDIRECTIONAL_GENERATOR_FORWARD_ROLES = new Set(['grid-incoming', 'main-switch-to-meter'])
const BIDIRECTIONAL_GENERATOR_REVERSE_ROLES = new Set(['incoming', 'main-to-rail'])

const sourceForRole = (role: string | undefined): OneWireEnergyFlowSegment['source'] =>
  role && (
    GENERATOR_ROLES.has(role) ||
    /(?:^|-)(?:generator|production|producer|wind|pv)(?:-|$)/.test(role)
  )
    ? 'generator'
    : 'default'

const flowSegments = (
  from: Point,
  to: Point,
  source: LineShape['energySource'] | OneWireEnergyFlowSegment['source']
): OneWireEnergyFlowSegment[] =>
  source === 'mixed'
    ? [
        { from, to, source: 'default' },
        { from, to, source: 'generator' }
      ]
    : [{ from, to, source: source === 'generator' ? 'generator' : 'default' }]

const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01
const onRail = (rail: LineShape, point: Point) => connectionSegments(rail).some(({ start, end }) => {
  const dx = end.x - start.x, dy = end.y - start.y
  const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)
  return t >= 0 && t <= 1 && same(point, { x: start.x + t * dx, y: start.y + t * dy })
})

// Follow unlabelled consumer wires from a known supply. Stop at busbars and
// loads. Only actual endpoints and explicit bends connect, never crossings.
const downstreamFlows = (shapes: Shape[], lines: LineShape[], protection: Point[][], poweredRails: LineShape[],
  flows: Map<string, LineShape>) => {
  const earth = shapes.flatMap(s => s.kind === 'symbol' && /\/(?:main earthing connection|earth electrode)\.svg$/i.test(s.path)
    ? oneWireSymbolConnectionAnchors(s).map(a => a.point) : [])
  const manual = lines.filter(s => !s.sourceLink && !s.energyFlow && !flows.has(s.id) &&
    !earth.some(p => same(s.start, p) || same(s.end, p)))
  const queue: Point[] = []
  for (const s of shapes) {
    if (s.hidden || s.kind !== 'text') continue
    if (/^van (?:kast|blad)\b/i.test(s.text.trim())) {
      const ends = manual.flatMap(w => [w.start, w.end]).filter(p =>
        Math.abs(p.x - s.position.x) < 2 && Math.abs(p.y - s.position.y) <= 36)
      if (ends.length === 1) queue.push(ends[0])
    }
    if (/^reserve$/i.test(s.text.trim())) {
      const contact = protection.flat().find(p => Math.abs(p.x - s.position.x) < 2 &&
        p.y > s.position.y && p.y - s.position.y <= 36)
      if (!contact) continue
      const input = protection.find(pair => pair.includes(contact))?.find(p => p !== contact)
      if (!input || lines.some(w => same(w.start, contact) || same(w.end, contact))) continue
      const feed = lines.find(w => w.sourceLink?.role === 'breaker-feed' && !w.energyFlow && same(w.end, input))
      if (feed) flows.set(feed.id, { ...feed, sourceLink: undefined })
    }
  }
  if (!manual.length) return
  for (const wire of lines) {
    if (wire.sourceLink?.role === 'trunk' && !flows.has(wire.id) && (!wire.energyFlow || wire.energyFlow === 'forward'))
      queue.push(wire.end)
  }
  for (const wire of manual) {
    for (const p of [wire.start, wire.end]) {
      if (poweredRails.some(r => onRail(r, p)) && protection.some(pair =>
        pair.some(port => same(port, wire.start) || same(port, wire.end)))) queue.push(p)
    }
  }
  const visited: Point[] = []
  for (const point of queue) {
    if (visited.some(p => same(p, point))) continue
    visited.push(point)
    for (const pair of protection) {
      if (pair.some(p => same(p, point))) queue.push(...pair)
    }
    for (const wire of manual) {
      if (flows.has(wire.id)) continue
      const forward = same(wire.start, point)
      if (!forward && !same(wire.end, point)) continue
      flows.set(wire.id, { ...wire, energyFlow: forward ? 'forward' : 'reverse', energySource: 'mixed' })
      queue.push(forward ? wire.end : wire.start, ...(wire.connection?.via ?? []))
    }
  }
}

// Resolve old and manually wired hybrid branches for display only. Never infer
// a producer from a circuit letter, or propagate through a shared busbar.
export const presentHybridFlows = (shapes: Shape[]): Shape[] => {
  const acPorts: Point[] = []
  const breakerPorts: Point[][] = []
  const supplyPorts: Point[][] = [], protection: Point[][] = [], poweredRails: LineShape[] = []
  for (const shape of shapes) {
    if (shape.kind !== 'symbol' || shape.hidden) continue
    if (/\/bidirectional inverter\.svg$/i.test(shape.path)) {
      // The first terminal is the AC port even after rotation and mirroring.
      const ac = oneWireSymbolConnectionAnchors(shape)[0]
      if (ac) acPorts.push(ac.point)
    } else if (/\/(automaat|kwh meter|residual-current circuit breaker)\.svg$/i.test(shape.path)) {
      // The first two contacts form the through path, including on a rotated meter.
      const ports = oneWireSymbolConnectionAnchors(shape).slice(0, 2).map(a => a.point)
      supplyPorts.push(ports)
      if (!/kwh meter/i.test(shape.path)) protection.push(ports)
      if (/\/automaat\.svg$/i.test(shape.path)) breakerPorts.push(ports)
    }
  }
  const lines = shapes.filter((s): s is LineShape => s.kind === 'line' && !s.hidden &&
    (s.connection?.kind === 'wire' || s.connection?.kind === 'cable') && (s.strokeWidth ?? 2) < 4)
  const flows = new Map<string, LineShape>()
  const toward = (line: LineShape, target: Point) => {
    const reverse = same(line.start, target)
    const connection = line.connection
    flows.set(line.id, { ...line, energyFlow: 'bidirectional', energySource: 'mixed',
      ...(reverse ? { start: line.end, end: line.start, connection: connection?.via
        ? { ...connection, via: [...connection.via].reverse() } : connection } : {}) })
    return reverse ? line.end : line.start
  }
  const producers: Point[] = []
  for (const ac of acPorts) {
    const cable = lines.find(s => same(s.start, ac) || same(s.end, ac))
    if (!cable) continue
    let contact = toward(cable, ac)
    if (cable.sourceLink?.role === 'solar-ac-cable' && cable.groupId) {
      // Generated groups can include a short spacer at the breaker terminal.
      const spacer = lines.find(s => s.groupId === cable.groupId && !s.sourceLink && same(s.end, contact))
      if (spacer) contact = toward(spacer, contact)
    }
    const breaker = breakerPorts.find(ports => ports.some(p => same(p, contact)))
    const input = breaker?.find(p => !same(p, contact))
    if (input) {
      const feed = lines.find(s => same(s.start, input) || same(s.end, input))
      if (feed) producers.push(toward(feed, input))
    } else producers.push(contact)
  }
  // Some older sheets only identify the grid cable. Follow an unbranched
  // service through the meter/protection and stop at the first connected rail.
  const supplies = lines.filter(s => s.sourceLink?.role === 'grid-incoming' && !s.energyFlow)
  if (supplies.length && producers.length) {
    const rails = shapes.filter((s): s is LineShape => s.kind === 'line' && !s.hidden && isOneWireRailShape(s))
    for (const grid of supplies) {
      let point = grid.start
      const path = new Map<LineShape, Point>()
      while (true) {
        const rail = rails.find(r => onRail(r, point))
        if (rail) {
          if (producers.some(p => onRail(rail, p))) {
            poweredRails.push(rail)
            flows.set(grid.id, { ...grid, energyFlow: 'bidirectional' })
            for (const [wire, target] of path) toward(wire, target)
          }
          break
        }
        const ports = supplyPorts.find(pair => pair.some(p => same(p, point)))
        const exit = ports?.find(p => !same(p, point))
        if (!exit) break
        const next = lines.filter(s => same(s.start, exit) || same(s.end, exit))
        const wire = next[0]
        if (next.length !== 1 || wire.energyFlow || wire.sourceLink || path.has(wire)) break
        point = same(wire.start, exit) ? wire.end : wire.start
        path.set(wire, point)
      }
    }
  }
  downstreamFlows(shapes, lines, protection, poweredRails, flows)
  return shapes.map(shape => flows.get(shape.id) ?? shape)
}

const logicalEnergyFlows = (shape: LineShape): OneWireEnergyFlowSegment[] => {
  const role = shape.sourceLink?.role
  const roleSource = shape.energySource ?? sourceForRole(role)
  if (shape.energyFlow === 'forward') return flowSegments(shape.start, shape.end, roleSource)
  if (shape.energyFlow === 'reverse') return flowSegments(shape.end, shape.start, roleSource)
  if (shape.energyFlow === 'bidirectional') {
    return [
      {
        from: shape.start,
        to: shape.end,
        source: roleSource === 'generator' || (role ? BIDIRECTIONAL_GENERATOR_FORWARD_ROLES.has(role) : false)
          ? 'generator'
          : 'default'
      },
      {
        from: shape.end,
        to: shape.start,
        source: roleSource === 'mixed' || roleSource === 'generator' || (role ? BIDIRECTIONAL_GENERATOR_REVERSE_ROLES.has(role) : false)
          ? 'generator'
          : 'default'
      }
    ]
  }
  if (!role) return []
  // A change in the source of supply never reverses a consumer branch.
  if (/^(?:breaker-feed|trunk(?:-\d+|-distribution)?|row-wire|connection-cable)$/.test(role)) {
    return flowSegments(shape.start, shape.end, shape.energySource ?? 'mixed')
  }
  if (FORWARD_ROLES.has(role) || /^additional-differential-.+-(?:to-rail|outgoing)$/.test(role)) {
    return flowSegments(shape.start, shape.end, roleSource)
  }
  if (REVERSE_ROLES.has(role)) return flowSegments(shape.end, shape.start, roleSource)
  return []
}

export const oneWireEnergyFlowSegments = (shape: LineShape): OneWireEnergyFlowSegment[] => {
  const segments = connectionSegments(shape)
  return logicalEnergyFlows(shape).flatMap((flow) => {
    const forward = Math.hypot(flow.from.x - shape.start.x, flow.from.y - shape.start.y) < 0.01
    return (forward ? segments : [...segments].reverse()).map((segment) => ({
      from: forward ? segment.start : segment.end, to: forward ? segment.end : segment.start, source: flow.source
    }))
  })
}

export const oneWireEnergyFlowSegment = (shape: LineShape): OneWireEnergyFlowSegment | null =>
  oneWireEnergyFlowSegments(shape)[0] ?? null
