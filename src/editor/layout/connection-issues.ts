import { paperTextBounds } from './paper-text-layout.js'
import type { LineShape, Point, Shape, SymbolShape } from '../model/types.js'
import { connectionSegments } from '../model/electrical-connection.js'
import { oneWireSymbolConnectionAnchors } from './onewire-connections.js'
import { isOneWireRailShape } from './onewire-regeneration.js'

export type ConnectionIssue = { shapeId: string; endpoint: 'start' | 'end'; point: Point; nearby?: Point }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const closest = (point: Point, start: Point, end: Point): Point => {
  const dx = end.x - start.x, dy = end.y - start.y, squared = dx * dx + dy * dy
  const t = squared ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared)) : 0
  return { x: start.x + t * dx, y: start.y + t * dy }
}

// A labelled circuit continuation has no local device at its upper end.
const hasSheetDestination = (line: LineShape, shapes: readonly Shape[]) => {
  if (line.sourceLink?.role !== 'trunk' || line.connection?.kind !== 'cable' ||
    line.end.y >= line.start.y || Math.abs(line.end.x - line.start.x) > 0.01) return false
  return shapes.some(label => {
    if (label.kind !== 'text' || label.hidden || label.rotation ||
      !/\b(?:deel|blad)\s+(?:\d+|[IVXLCDM]+)\b/i.test(label.text) ||
      (label.oneWireRailId && label.oneWireRailId !== line.oneWireRailId)) return false
    const box = paperTextBounds(label)
    const gap = line.end.y - box.y - box.height
    return gap >= 0 && gap <= 18 * (label.scale ?? 1) &&
      Math.abs(line.end.x - box.x - box.width / 2) <= Math.max(18 * (label.scale ?? 1), box.width / 6)
  })
}

/** Editor guidance for actual endpoints; crossings and deliberate sheet exits stay distinct. */
export const findConnectionIssues = (shapes: readonly Shape[]): ConnectionIssue[] => {
  const lines = shapes.filter((shape): shape is LineShape => shape.kind === 'line' && !shape.hidden)
  const segments = lines.flatMap((line) => connectionSegments(line).map((segment) => ({ ...segment, id: line.id })))
  const devices = shapes.flatMap((shape) => shape.kind === 'symbol' && !shape.hidden
    ? [oneWireSymbolConnectionAnchors(shape)] : [])
  const result: ConnectionIssue[] = []
  for (const line of lines) {
    if ((!line.connection && !line.bindingId && !line.sourceLink) || isOneWireRailShape(line) || (line.strokeWidth ?? 2) >= 4) continue
    const role = line.sourceLink?.role ?? ''
    const route = connectionSegments(line)
    endpoints: for (const endpoint of ['start', 'end'] as const) {
      if (endpoint === 'end' && (role === 'grid-incoming' || role.endsWith('-outgoing') || role === 'residual-outgoing')) continue
      if (endpoint === 'end' && hasSheetDestination(line, shapes)) continue
      const point = line[endpoint]
      const adjacent = endpoint === 'start' ? route[0].end : route[route.length - 1].start
      const dx = adjacent.x - point.x, dy = adjacent.y - point.y
      const facing = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom')
      let nearby: Point | undefined
      let best = 16
      for (const ports of devices) {
        // Prefer the side facing the wire on this device only. Exact contacts always win.
        let candidate: Point | undefined
        let nearest = 16, aligned = false
        for (const port of ports) {
          const gap = distance(point, port.point)
          if (gap < 0.01) continue endpoints
          const matches = port.side === facing
          if (gap > 16 || (aligned && !matches)) continue
          if (gap <= nearest || (matches && !aligned)) {
            candidate = port.point
            nearest = gap
            aligned = matches
          }
        }
        if (candidate && nearest <= best) { nearby = candidate; best = nearest }
      }
      for (const segment of segments) {
        if (segment.id === line.id) continue
        const target = closest(point, segment.start, segment.end)
        const gap = distance(point, target)
        if (gap < 0.01) continue endpoints
        if (gap <= best) { nearby = target; best = gap }
      }
      result.push({ shapeId: line.id, endpoint, point: { ...point }, ...(nearby ? { nearby } : {}) })
    }
  }
  return result
}

// Old grid-snapped conductors can stop within the printed stroke of a terminal.
// Only move free endpoints with a single facing contact, never a junction or device.
export const repairRoundedDeviceContacts = (shapes: Shape[]): Shape[] => {
  const devices = shapes.filter((s): s is SymbolShape => s.kind === 'symbol' && !s.hidden &&
    /\/(?:kwh meter|(?:bidirectional )?inverter)\.svg$/i.test(s.path))
  if (!devices.length) return shapes
  const ports = devices.flatMap(device => oneWireSymbolConnectionAnchors(device).map(port => ({ ...port, device })))
  const lines = new Map(shapes.flatMap(s => s.kind === 'line' ? [[s.id, s] as const] : []))
  const changed = new Map<string, LineShape>()
  for (const { shapeId, endpoint, point, nearby } of findConnectionIssues(shapes)) {
    const line = lines.get(shapeId)
    if (!nearby || !line || line.locked || !line.connection || line.connection.kind === 'bridge') continue
    const segments = connectionSegments(line)
    const adjacent = endpoint === 'end' ? segments.at(-1)!.start : segments[0].end
    const dx = adjacent.x - point.x, dy = adjacent.y - point.y
    const facing = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom')
    const candidates = ports.filter(port => port.side === facing &&
      distance(point, port.point) <= (line.sourceLink?.role === 'trunk' && /inverter/i.test(port.device.path) ? 2 : 0.5))
    if (candidates.length !== 1 || distance(candidates[0].point, nearby) >= 0.01) continue
    const { device, point: contact } = candidates[0]
    if (device.oneWireRailId && line.oneWireRailId && device.oneWireRailId !== line.oneWireRailId) continue
    if (device.bindingId && line.bindingId && device.bindingId.replace(/\d+$/, '') !== line.bindingId.replace(/\d+$/, '')) continue
    changed.set(shapeId, { ...(changed.get(shapeId) ?? line), [endpoint]: contact })
  }
  return changed.size ? shapes.map(s => changed.get(s.id) ?? s) : shapes
}
