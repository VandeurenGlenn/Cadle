import { oneWireLayoutBounds } from '../layout/onewire-connections.js'
import { connectionMarkerLayout, connectionSegments } from '../model/electrical-connection.js'
import type { Point, Shape } from '../model/types.js'
import { oneWireEnergyFlowSegments, presentHybridFlows } from '../onewire-energy-flow.js'

const arrowPaths = { single: 'M7 0 L-6 -6 V6 Z', both: 'M16 0 L3 -6 V6 Z M-16 0 L-3 -6 V6 Z' }
const captions = { single: 'Energiestroom in één richting', both: 'Energiestroom in beide richtingen' }

/** One fixed direction indicator per lead, independent of the animation phase. */
export const energyFlowArrows = (shapes: Shape[]) => {
  const used = new Set<keyof typeof arrowPaths>()
  const visible = presentHybridFlows(shapes).filter(s => !s.hidden)
  const obstacles = visible.flatMap(s => s.kind === 'symbol' || s.kind === 'text' ? [oneWireLayoutBounds(s)] : [])
  const contacts = visible.flatMap(s => s.kind === 'line' ? [s.start, s.end] : [])
  const arrows: string[] = []
  for (const line of visible) {
    if (line.kind !== 'line' || line.connection?.kind === 'bridge') continue
    // A legacy grid lead without a flow setting doesn't establish whether export is possible.
    if (!line.energyFlow && line.sourceLink?.role === 'grid-incoming') continue
    const flows = oneWireEnergyFlowSegments(line)
    if (!flows.length) continue
    const both = line.energyFlow === 'bidirectional'
    const grid = line.sourceLink?.role === 'grid-incoming'
    const marker = line.connection?.kind === 'cable' && line.connection.labelOwner !== 'circuit'
      ? connectionMarkerLayout(line) : undefined
    const slash = marker && (Math.abs(marker.angle) > 45
      ? { x: marker.x - 32, y: marker.y } : { x: marker.x, y: marker.y + 16 })
    // The animation can repeat the same route for grid power and self-consumption.
    const route = flows.slice(0, connectionSegments(line).length).map(({ from, to }) => ({
      from, dx: to.x - from.x, dy: to.y - from.y, length: Math.hypot(to.x - from.x, to.y - from.y)
    })).sort((a, b) => b.length - a.length)
    for (const { from, dx, dy, length } of route) {
      const compact = grid && length < 100
      const radius = compact ? 10 : both ? 16 : 10
      const gap = compact ? 2 : 4
      if (length < 2 * (radius + gap)) continue
      // Arrowheads are longer along the conductor than across it.
      const rx = (radius * Math.abs(dx) + 8 * Math.abs(dy)) / length
      const ry = (radius * Math.abs(dy) + 8 * Math.abs(dx)) / length
      const clear = (p: Point) => (!slash || Math.hypot(p.x - slash.x, p.y - slash.y) > radius + 8) &&
        !contacts.some(c => Math.hypot(p.x - c.x, p.y - c.y) < radius + gap) &&
        !obstacles.some(b => p.x + rx >= b.x && p.x - rx <= b.x + b.width &&
          p.y + ry >= b.y && p.y - ry <= b.y + b.height)
      const spot = [0.5, 0.35, 0.65, 0.2, 0.8].map(t => ({ x: from.x + t * dx, y: from.y + t * dy })).find(clear)
      if (!spot) continue
      const angle = Math.atan2(dy, dx) * 180 / Math.PI
      const kind = both ? 'both' : 'single'
      used.add(kind)
      arrows.push(`<path data-energy-flow="${kind}" transform="translate(${spot.x} ${spot.y}) rotate(${angle})${compact && both ? ' scale(0.625)' : ''}" fill="#111" stroke="none" d="${arrowPaths[kind]}"/>`)
      break
    }
  }
  const legend = (['single', 'both'] as const).filter(kind => used.has(kind)).map(kind => ({
    caption: captions[kind], arrowPath: arrowPaths[kind]
  }))
  return { markup: arrows.join(''), legend }
}
