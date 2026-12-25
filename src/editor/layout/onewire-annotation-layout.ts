import type { LineShape, Shape, SymbolShape, TextShape } from '../model/types.js'
import { oneWireLayoutBounds, oneWireSymbolConnectionAnchors } from './onewire-connections.js'
import { oneWireSymbolBounds, oneWireSymbolTerminalInfo } from './onewire-symbol-nodes.js'
import { CABLE_LABEL_LIFT, protectionAnnotationLayout, protectionDescriptionLayout, protectionLabelLayout } from './protection-label-layout.js'
import { connectionSegments } from '../model/electrical-connection.js'
import { paperTextBounds, paperTextLineHeight } from './paper-text-layout.js'
import type { BindingLabelSide } from './symbol-layout.js'
import { nextShapeId } from '../model/model.js'
import { ONE_WIRE_CONDUCTOR_STROKE_WIDTH } from '../constants.js'
import { boardCircuitKey } from '../circuit-analysis.js'
import { oneWireBoardIdForShape } from './onewire-source-sync.js'
import { presentConnectionLabels } from './connection-label-presentation.js'
import type { ProjectCircuitSpecification } from '../../types.js'

export const isOneWireFamilyLabel = (shape: Shape): shape is TextShape =>
  shape.kind === 'text' && shape.sourceLink?.role === 'label' &&
  (shape.sourceLink.kind === 'board' || shape.sourceLink.kind === 'circuit')

export const migrateOneWireBreakerPhaseLabels = (shapes: readonly Shape[]): Shape[] => {
  const key = (shape: Shape) => JSON.stringify([shape.groupId, shape.oneWireRailId, shape.sourceLink?.kind, shape.sourceLink?.id])
  const groups = new Map<string, { breakers: SymbolShape[]; currents: TextShape[] }>()
  const feeds = new Map<string, number>()
  for (const shape of shapes) {
    if (!shape.groupId || !shape.sourceLink) continue
    if (shape.kind === 'line' && shape.sourceLink.role === 'breaker-feed') feeds.set(key(shape), shape.start.y)
    const isBreaker = shape.kind === 'symbol' && shape.sourceLink.role === 'breaker'
    const isCurrent = shape.kind === 'text' && shape.sourceLink.role === 'breaker-current'
    if (!isBreaker && !isCurrent) continue
    const id = key(shape)
    const group = groups.get(id) ?? { breakers: [], currents: [] }
    if (isBreaker) group.breakers.push(shape)
    if (isCurrent) group.currents.push(shape)
    groups.set(id, group)
  }
  return shapes.map((shape) => {
    if (shape.kind !== 'text' || !shape.groupId || !shape.sourceLink ||
      !['breaker-phase', 'breaker-poles', 'breaker-current'].includes(shape.sourceLink.role) ||
      shape.locked || shape.rotation || shape.flipX || shape.flipY) return shape
    const group = groups.get(key(shape))
    if (group?.breakers.length !== 1 || group.currents.length !== 1) return shape
    const breaker = group.breakers[0], current = group.currents[0]
    if (breaker.rotation || breaker.flipX || breaker.flipY || current.rotation || current.flipX || current.flipY ||
      (current.textAnchor && current.textAnchor !== 'start') || /residual-current circuit breaker\.svg$/i.test(breaker.path)) return shape
    const layout = protectionLabelLayout(breaker)
    if (!layout) return shape
    // Older layouts placed the rating where the breaking-capacity box now sits.
    const labels = protectionAnnotationLayout(breaker, feeds.get(key(shape)))!
    const oldRating = Math.abs(current.position.x - layout.rightX) < 0.01 &&
      Math.abs(current.position.y - layout.centerY - 5) < 0.01
    if (shape.sourceLink.role === 'breaker-poles') {
      if (!oldRating || Math.abs(shape.position.x - layout.leftX) >= 0.01 ||
        Math.abs(shape.position.y - layout.centerY - 5) >= 0.01) return shape
      return { ...shape, position: labels.poles }
    }
    if (shape.textAnchor && shape.textAnchor !== 'start') return shape
    if (shape.sourceLink.role === 'breaker-current') {
      return oldRating ? { ...shape, position: labels.current, textAnchor: 'start' as const } : shape
    }
    const description = breaker.symbolTextOverrides?.description ? protectionDescriptionLayout(breaker) : null
    const oldY = Math.max(layout.centerY + 33, description
      ? description.y + Math.max(0, description.lines.length - 1) * description.lineHeight + 28 : 0)
    const belowCurrent = current.position.y + paperTextLineHeight(18 * (current.scale ?? 1))
    const besideBreaker = Math.abs(shape.position.x - layout.rightX) < 0.01 && Math.abs(shape.position.y - oldY) < 0.01
    const belowRating = Math.abs(shape.position.x - current.position.x) < 0.01 && Math.abs(shape.position.y - belowCurrent) < 0.01
    const phase = labels.phase
    const atRail = Math.abs(shape.position.x - current.position.x) < 0.01 && Math.abs(shape.position.y - phase.y) < 0.01
    if (oldRating && (besideBreaker || belowRating || atRail)) return { ...shape, position: phase }
    if (!besideBreaker && !belowRating) return shape
    const y = Math.max(belowCurrent, phase.y)
    if (belowRating && Math.abs(shape.position.y - y) < 0.01) return shape
    return { ...shape, position: { x: current.position.x, y } }
  })
}

export const placeOneWireCountLabels = (shapes: readonly Shape[]): Shape[] => {
  if (!shapes.some((shape) => shape.sourceLink?.role === 'count-label')) return [...shapes]
  const rowKey = (shape: Shape) => JSON.stringify([shape.oneWireRailId, shape.groupId, shape.bindingId])
  const symbols = new Map<string, SymbolShape[]>()
  for (const shape of shapes) {
    if (shape.kind !== 'symbol' || (shape.sourceLink?.role !== 'load' && shape.sourceLink?.role !== 'switch')) continue
    const key = rowKey(shape)
    const row = symbols.get(key)
    if (row) row.push(shape)
    else symbols.set(key, [shape])
  }
  const wires = shapes.flatMap((shape) => shape.kind === 'line' && !shape.hidden
    ? connectionSegments(shape).filter(({ start, end }) => Math.abs(start.x - end.x) < 1e-8)
      .map((segment) => ({ ...segment, radius: (shape.strokeWidth ?? 2) / 2 })) : [])
  return shapes.map((shape) => {
    if (shape.kind !== 'text' || shape.sourceLink?.role !== 'count-label' || shape.hidden || shape.locked) return shape
    const index = /:count:(\d+)$/.exec(shape.generationKey ?? '')?.[1]
    const symbol = index === undefined ? undefined : symbols.get(rowKey(shape))?.[Number(index)]
    if (!symbol || symbol.hidden) return shape
    const body = oneWireLayoutBounds(symbol)
    const label: TextShape = { ...shape, textAnchor: 'middle', rotation: 0, flipX: false, flipY: false,
      position: { x: body.x + body.width / 2, y: body.y } }
    let bounds = paperTextBounds(label)
    label.position.y -= bounds.y + bounds.height - body.y + 6
    bounds = paperTextBounds(label)
    let blockers = wires.filter(({ start, end, radius }) =>
      start.x + radius > bounds.x && start.x - radius < bounds.x + bounds.width &&
      Math.max(start.y, end.y) + radius > bounds.y && Math.min(start.y, end.y) - radius < bounds.y + bounds.height)
    while (blockers.length) {
      label.position.x += Math.max(...blockers.map(({ start, radius }) => start.x + radius + 6)) - bounds.x
      bounds = paperTextBounds(label)
      blockers = wires.filter(({ start, end, radius }) =>
        start.x + radius > bounds.x && start.x - radius < bounds.x + bounds.width &&
        Math.max(start.y, end.y) + radius > bounds.y && Math.min(start.y, end.y) - radius < bounds.y + bounds.height)
    }
    return shape.textAnchor === 'middle' && !shape.rotation && !shape.flipX && !shape.flipY &&
      Math.abs(shape.position.x - label.position.x) < 1e-8 && Math.abs(shape.position.y - label.position.y) < 1e-8
      ? shape : label
  })
}

export const placeOneWireFamilyLabels = (
  shapes: readonly Shape[],
  manual?: { selectedIds: ReadonlySet<string>; side: BindingLabelSide | 'auto' }
): Shape[] => {
  const segments = shapes.flatMap((shape) => shape.kind === 'line' && !shape.hidden
    ? connectionSegments(shape).filter(({ start, end }) => Math.abs(start.x - end.x) < 1e-8 && Math.abs(start.y - end.y) > 1e-8)
      .map((segment) => ({ ...segment, radius: (shape.strokeWidth ?? 2) / 2 })) : [])
  return shapes.map((shape) => {
    if (!isOneWireFamilyLabel(shape) || shape.hidden || shape.locked || shape.rotation || shape.flipX || shape.flipY) return shape
    let label = shape
    if (manual) {
      const breaker = shapes.find((candidate): candidate is SymbolShape =>
        candidate.kind === 'symbol' && candidate.sourceLink?.role === 'breaker' &&
        candidate.sourceLink.id === shape.sourceLink!.id &&
        (shape.groupId ? candidate.groupId === shape.groupId
          : candidate.oneWireRailId === shape.oneWireRailId))
      if (!manual.selectedIds.has(shape.id) && (!breaker || !manual.selectedIds.has(breaker.id))) return shape
      const bottom = breaker && oneWireSymbolConnectionAnchors(breaker).find((anchor) => anchor.side === 'bottom')
      const axisX = bottom?.point.x ?? breaker?.position.x ?? shape.position.x - (shape.bindingLabelOffset?.x ?? 0)
      const origin = { x: axisX, y: shape.position.y - (shape.bindingLabelOffset?.y ?? 0) }
      const bounds = paperTextBounds(shape)
      const offset = manual.side === 'left' ? { x: -8 - (bounds.x + bounds.width - shape.position.x), y: 0 }
        : manual.side === 'right' ? { x: 8 - (bounds.x - shape.position.x), y: 0 }
          : manual.side === 'top' ? { x: 0, y: -bounds.height - 8 }
            : manual.side === 'bottom' ? { x: 0, y: bounds.height + 8 } : { x: 0, y: 0 }
      label = { ...shape, position: { x: origin.x + offset.x, y: origin.y + offset.y } }
      if (manual.side === 'auto') delete label.bindingLabelOffset
      else label.bindingLabelOffset = offset
    }
    if (label.bindingLabelOffset) return label
    const bounds = paperTextBounds(label)
    const crossings = (x: number) => segments.filter(({ start, end, radius }) =>
      start.x + radius > x && start.x - radius < x + bounds.width &&
      Math.max(start.y, end.y) + radius > bounds.y &&
      Math.min(start.y, end.y) - radius < bounds.y + bounds.height)
    if (!crossings(bounds.x).length) return label
    const candidates = [-1, 1].map((direction) => {
      let x = bounds.x
      let blockers = crossings(x)
      while (blockers.length) {
        x = direction < 0
          ? Math.min(...blockers.map(({ start, radius }) => start.x - radius - 8 - bounds.width))
          : Math.max(...blockers.map(({ start, radius }) => start.x + radius + 8))
        blockers = crossings(x)
      }
      return x - bounds.x
    })
    const dx = Math.abs(candidates[0]) <= Math.abs(candidates[1]) ? candidates[0] : candidates[1]
    return { ...label, position: { ...label.position, x: label.position.x + dx } }
  })
}

/** Move only intersecting, generated circuit descriptions into free vertical space.
 * Wires and device locations are never changed, and locked captions stay put. */
export const placeOneWireCircuitDescriptions = (shapes: readonly Shape[], area?: {
  x: number; y: number; width: number; height: number
}): Shape[] => {
  const result = [...shapes]
  const gap = 8
  for (let index = 0; index < result.length; index++) {
    const label = result[index]
    if (label.kind !== 'text' || label.hidden || label.locked || label.rotation || label.flipX || label.flipY ||
      label.bindingLabelOffset || label.sourceLink?.kind !== 'board' || label.sourceLink.role !== 'description' ||
      label.generationKey !== `board:${label.sourceLink.id}:description`) continue
    const bounds = paperTextBounds(label)
    const blockers = result.flatMap((shape, i) => {
      if (i === index || shape.hidden) return []
      const box = oneWireLayoutBounds(shape)
      return box.x < bounds.x + bounds.width + gap && box.x + box.width > bounds.x - gap ? [box] : []
    })
    const collides = (dy: number) => blockers.some(box =>
      box.y < bounds.y + dy + bounds.height + gap && box.y + box.height > bounds.y + dy - gap)
    if (!collides(0)) continue
    // Each edge of a horizontally overlapping bounding box is a possible
    // gap boundary. Evaluate both sides so a caption near a paper edge stays on the page.
    const candidates = blockers.flatMap(box => [
      box.y - gap - bounds.y - bounds.height,
      box.y + box.height + gap - bounds.y
    ]).filter(dy => !collides(dy) &&
      (!area || bounds.y + dy >= area.y && bounds.y + dy + bounds.height <= area.y + area.height))
      .sort((a, b) => Math.abs(a) - Math.abs(b) || a - b)
    if (candidates.length) result[index] = {
      ...label,
      position: { ...label.position, y: label.position.y + candidates[0] }
    }
  }
  return result
}

/** Upgrade generated captions without resetting manually moved labels. */
export const migrateOneWireCableLabels = (shapes: Shape[], specs: Record<string, ProjectCircuitSpecification> = {}) => {
  let next = shapes
  for (const label of shapes) {
    if (label.kind !== 'text' || !label.generationKey || label.locked ||
      label.sourceLink?.role !== 'cable-section' || label.rotation !== -90) continue
    const family = label.sourceLink.id
    const belongs = (s: Shape) => s.oneWireRailId === label.oneWireRailId && s.sourceLink?.kind === 'board' &&
      s.sourceLink.id === family
    const trunk = next.find((s): s is LineShape => s.kind === 'line' && belongs(s) && s.sourceLink?.role === 'trunk')
    if (!trunk || Math.abs(label.position.x - trunk.start.x - 36) > 0.01) continue
    if (label.textAnchor !== 'middle') {
      if (label.textAnchor === 'end') continue
      const breaker = next.find((s): s is SymbolShape => s.kind === 'symbol' && belongs(s) && s.sourceLink?.role === 'breaker')
      if (!breaker || breaker.rotation || breaker.flipY) continue
      const y = protectionAnnotationLayout(breaker)?.cableY
      if (y === undefined) continue
      const limit = next.some(s => belongs(s) && s.sourceLink?.role === 'trunk-distribution')
        ? trunk.start.y - 8 : Infinity
      const previous = Math.min(y + CABLE_LABEL_LIFT, limit)
      const target = Math.min(y, limit)
      if (Math.abs(label.position.y - target) < 0.01 ||
        (Math.abs(label.position.y - previous) > 0.01 && Math.abs(label.position.y - (trunk.start.y - 24)) > 0.01)) continue
      next = next.map(s => s === label ? { ...label, position: { ...label.position, y: target } } : s)
      continue
    }
    const rows = next.flatMap((s) => s.kind === 'line' && s.sourceLink?.role === 'row-wire' &&
      s.oneWireRailId === label.oneWireRailId && s.bindingId?.replace(/\d+$/, '') === family
      ? [s.start, s.end].filter(p => Math.abs(p.x - trunk.start.x) < 0.01).map(p => p.y) : [])
    if (Math.abs(label.position.y - (trunk.start.y + (rows.length ? Math.max(...rows) : trunk.end.y)) / 2) > 0.01) continue
    const breaker = next.find((s): s is SymbolShape => s.kind === 'symbol' && belongs(s) && s.sourceLink?.role === 'breaker')
    if (!breaker) continue
    const board = oneWireBoardIdForShape(breaker, next)
    const scopedKeys = board ? [boardCircuitKey(board, family)] :
      Object.keys(specs).filter(key => key.startsWith('CIRCUIT:') && key.endsWith(`:${family}`))
    const stored = scopedKeys.length === 1 ? specs[scopedKeys[0]] : undefined
    const base = specs[family]
    const fireClass = stored?.cableFireClass ?? (!base?.boardId || base.boardId === board ? base?.cableFireClass : undefined)
      ?? trunk.connection?.fireClass ?? breaker.electrical?.cableFireClass
    const group = next.filter(s => s.oneWireRailId === label.oneWireRailId &&
      (belongs(s) || s.bindingId?.replace(/\d+$/, '') === family))
    const captions = presentConnectionLabels(group.map(s => s === trunk && s.connection && fireClass !== undefined
      ? { ...s, connection: { ...s.connection, fireClass } } : s))
    const updated = new Map(spaceOneWireCircuitAnnotations(captions, family).shapes.map(s => [s.id, s]))
    next = next.map(s => s.sourceLink?.kind === 'board' && s !== label && s !== trunk &&
      !/^trunk-\d+$/.test(s.sourceLink.role ?? '') && s.sourceLink.role !== 'description'
      ? s : updated.get(s.id) ?? s)
  }
  return next
}

// Compact protection values beside the drawn body; 3 mm around cable text.
export const spaceOneWireCircuitAnnotations = (
  shapes: readonly Shape[],
  circuitKey: string,
  { emptyOnly = false, nextId = nextShapeId }: { emptyOnly?: boolean; nextId?: () => string } = {}
) => {
  let next = [...shapes]
  let changed = false
  for (const breaker of shapes.filter((shape): shape is SymbolShape =>
    shape.kind === 'symbol' && shape.sourceLink?.role === 'breaker' && shape.sourceLink.id === circuitKey
  )) {
    const bounds = oneWireSymbolBounds(breaker)
    const terminals = oneWireSymbolTerminalInfo(breaker.path, breaker.scale)
    if (!bounds || !terminals?.top || !terminals.bottom || breaker.rotation || breaker.flipX || breaker.flipY) continue
    const belongs = (shape: Shape) => Boolean(shape.generationKey) && shape.oneWireRailId === breaker.oneWireRailId &&
      (shape.sourceLink?.kind === 'board' ? shape.sourceLink.id === circuitKey : shape.bindingId?.replace(/\d+$/, '') === circuitKey)
    if (shapes.some((shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'inline' &&
      shape.oneWireRailId === breaker.oneWireRailId &&
      shape.sourceLink.id.replace(/\d+$/, '') === circuitKey)) continue
    const allRows = next.filter((shape) => belongs(shape) && shape.sourceLink?.kind !== 'board')
    const rows = allRows.filter((shape) => !shape.hidden)
    if (emptyOnly && allRows.length) continue
    const axisX = breaker.position.x + terminals.bottom.x
    const topY = breaker.position.y + terminals.top.y
    let trunk = next.find((shape): shape is LineShape =>
      shape.kind === 'line' && belongs(shape) && shape.sourceLink?.role === 'trunk')
    if (!allRows.length && !trunk && breaker.generationKey && !breaker.locked && !breaker.hidden &&
      next.some((shape) => belongs(shape) && shape.sourceLink?.role === 'cable-section') &&
      !next.some((shape) => shape.kind === 'line' && !shape.hidden && connectionSegments(shape).some(({ start, end }) =>
        [start, end].some((point) => Math.hypot(point.x - axisX, point.y - topY) < 1e-8)))) {
      const electrical = breaker.electrical
      trunk = {
        id: nextId(), kind: 'line', start: { x: axisX, y: topY }, end: { x: axisX, y: topY - 48 },
        stroke: breaker.stroke ?? '#000000', strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
        bindingId: circuitKey, groupId: breaker.groupId, oneWireRailId: breaker.oneWireRailId,
        sourceLink: { kind: 'board', id: circuitKey, role: 'trunk' }, generationKey: `board:${circuitKey}:trunk`,
        connection: { kind: 'cable',
          showLabel: !next.find((shape) => belongs(shape) && shape.sourceLink?.role === 'cable-section')?.hidden,
          labelOwner: 'circuit',
          conductors: electrical?.cableConductors ?? 3, sectionMm2: electrical?.cableSectionMm2 ?? 2.5,
          hasProtectiveConductor: electrical?.hasProtectiveConductor ?? electrical?.cableConductors !== 4,
          cableType: electrical?.cableType ?? 'VOB', fireClass: electrical?.cableFireClass }
      }
      next.push(trunk)
      changed = true
    }
    const feed = next.find((shape): shape is LineShape =>
      shape.kind === 'line' && belongs(shape) && shape.sourceLink?.role === 'breaker-feed')
    const labels = protectionAnnotationLayout(breaker, feed?.start.y)!
    const cableY = labels.cableY ?? topY - 24
    const distribution = next.find((s): s is LineShape =>
      s.kind === 'line' && belongs(s) && s.sourceLink?.role === 'trunk-distribution')
    const positionLabel = (shape: TextShape, x: number, y: number): TextShape => {
      if (Math.abs(shape.position.x - x) < 1e-8 && Math.abs(shape.position.y - y) < 1e-8) return shape
      changed = true
      return { ...shape, position: { x, y } }
    }
    next = next.map((shape) => {
      if (!belongs(shape) || shape.kind !== 'text') return shape
      switch (shape.sourceLink?.role) {
        case 'breaker-poles': return positionLabel(shape, labels.poles.x, labels.poles.y)
        case 'breaker-current': {
          let current = positionLabel(shape, labels.current.x, labels.current.y)
          if (current.textAnchor !== 'start') {
            changed = true
            current = { ...current, textAnchor: 'start' }
          }
          return current
        }
        case 'breaker-phase': {
          const position = labels.phase
          const phase = positionLabel(shape, position.x, position.y)
          if (phase.textAnchor === 'start') return phase
          changed = true
          return { ...phase, textAnchor: 'start' as const }
        }
        // The rotated letters extend left of their baseline. Keep them wholly
        // to the right of the conductor rather than printing across it.
        case 'cable-section': {
          const cable = positionLabel(shape, axisX + 36, distribution ? Math.min(cableY, distribution.start.y - 8) : cableY)
          if (cable.textAnchor === 'start') return cable
          changed = true
          return { ...cable, textAnchor: 'start' }
        }
        default: return shape
      }
    })
    const cable = next.find((shape) => belongs(shape) && shape.kind === 'text' && shape.sourceLink?.role === 'cable-section')
    if (!cable || (!rows.length && (!trunk || allRows.length))) continue
    const bottom = rows.length ? Math.max(...rows.map((shape) => {
      const box = oneWireLayoutBounds(shape)
      return box.y + box.height
    })) : trunk!.end.y
    const delta = Math.min(0, oneWireLayoutBounds(cable).y - 24 - bottom)
    if (delta > -1e-8) continue
    changed = true
    next = next.map((shape): Shape => {
      if (!belongs(shape)) return shape
      if (shape.kind === 'line' && /^trunk(?:-\d+)?$/.test(shape.sourceLink?.role ?? '')) {
        return { ...shape, end: { ...shape.end, y: shape.end.y + delta } }
      }
      if (shape.sourceLink?.kind === 'board' && shape.sourceLink.role !== 'description') return shape
      if ('position' in shape) return { ...shape, position: { ...shape.position, y: shape.position.y + delta } }
      return { ...shape, start: { ...shape.start, y: shape.start.y + delta }, end: { ...shape.end, y: shape.end.y + delta } }
    })
  }
  return { shapes: next, changed }
}
