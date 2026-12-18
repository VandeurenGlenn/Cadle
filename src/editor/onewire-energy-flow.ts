import { oneWireSymbolConnectionAnchors } from './layout/onewire-connections.js'
import type { LineShape, Point, Shape } from './model/types.js'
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

// Resolve old and manually wired hybrid branches for display only. Never infer
// a producer from a circuit letter, or propagate through a shared busbar.
export const presentHybridFlows = (shapes: Shape[]): Shape[] => {
  const acPorts: Point[] = []
  const breakerPorts: Point[][] = []
  for (const shape of shapes) {
    if (shape.kind !== 'symbol' || shape.hidden) continue
    if (/\/bidirectional inverter\.svg$/i.test(shape.path)) {
      // The first terminal is the AC port even after rotation and mirroring.
      const ac = oneWireSymbolConnectionAnchors(shape)[0]
      if (ac) acPorts.push(ac.point)
    } else if (/\/automaat\.svg$/i.test(shape.path)) {
      breakerPorts.push(oneWireSymbolConnectionAnchors(shape).map(a => a.point))
    }
  }
  if (!acPorts.length) return shapes
  const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01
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
      if (feed) toward(feed, input)
    }
  }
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
