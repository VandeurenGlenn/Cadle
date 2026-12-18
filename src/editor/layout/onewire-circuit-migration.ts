import { translateShape } from '../interaction/shape-transforms.js'
import { oneWireSymbolConnectionAnchors } from './onewire-connections.js'
import type { LineShape, Point, Shape, SymbolShape } from '../model/types.js'
import { buildKamrailCircuitBundle, isOneWireCountedComponent, type BuildKamrailCircuitBundleInput } from './onewire-helpers.js'
import { isOneWireRailShape, reconcileGeneratedOneWire } from './onewire-regeneration.js'
import { spaceOneWireCircuitAnnotations } from './onewire-annotation-layout.js'
import { repairOneWireInlineConnections } from '../interaction/onewire-inline-placement.js'
import {
  oneWireSymbolNodeInfo,
  oneWireSymbolScaleFor,
  oneWireSymbolStrokeWidthFor,
  oneWireSymbolTerminalInfo
} from './onewire-symbol-nodes.js'

type MigrationDependencies = Pick<
  BuildKamrailCircuitBundleInput,
  | 'nextShapeId'
  | 'oneWireComponentSymbol'
  | 'oneWireSymbolScale'
  | 'symbolContentBounds'
  | 'branchStroke'
  | 'minimumRowY'
> & {
  resolveSource?: (breaker: SymbolShape, previous: readonly Shape[]) => {
    familyComponents: BuildKamrailCircuitBundleInput['familyComponents']
    signature: string
  } | undefined
}

// Older drawings have manual devices between the cable and the first vertical
// row without an inline source link. Only reconnect a proven pair of contacts.
const restoreManualRowConnection = (shapes: readonly Shape[], previous: Shape[], rebuilt: Shape[]): Shape[] => {
  const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01
  const trunkOf = (items: Shape[]) => items.find((s): s is LineShape =>
    s.kind === 'line' && s.sourceLink?.role === 'trunk')
  const old = trunkOf(previous)
  const trunk = trunkOf(rebuilt)
  if (!old || !trunk || rebuilt.some(s => s.sourceLink?.role === 'trunk-distribution')) return rebuilt
  const row = rebuilt.find((s): s is LineShape => s.kind === 'line' && s.sourceLink?.role === 'row-wire' &&
    same(s.start, trunk.end) && s.end.y < s.start.y && Math.abs(s.start.x - s.end.x) < 0.01)
  if (!row) return rebuilt
  const original = previous.find((s): s is LineShape => s.kind === 'line' && s.id === row.id)
  if (!original || original.start.y >= old.end.y) return rebuilt
  for (const device of shapes) {
    if (device.kind !== 'symbol' || device.hidden || device.generationKey || device.sourceLink ||
      (device.oneWireRailId && device.oneWireRailId !== trunk.oneWireRailId)) continue
    const ports = oneWireSymbolConnectionAnchors(device)
    if (!ports.some(p => p.side === 'bottom' && same(p.point, old.end)) ||
        !ports.some(p => p.side === 'top' && same(p.point, original.start))) continue
    const dy = Math.min(0, original.start.y - row.start.y)
    return rebuilt.map(s => {
      if (s === trunk) return { ...trunk, end: old.end }
      if (s === row) return { ...row, start: original.start, end: { ...row.end, y: row.end.y + dy } }
      return s.sourceLink?.kind === 'board' ? s : translateShape(s, 0, dy)
    })
  }
  return rebuilt
}

export const migrateOneWireCircuitGeometry = (shapes: readonly Shape[], deps: MigrationDependencies): Shape[] => {
  const rails = shapes.filter((shape): shape is LineShape => shape.kind === 'line' && isOneWireRailShape(shape))
  const breakers = shapes.filter(
    (shape): shape is SymbolShape =>
      shape.kind === 'symbol' && shape.sourceLink?.role === 'breaker' && Boolean(shape.generationKey)
  )
  if (!rails.length || !breakers.length) return [...shapes]
  const replacements = new Map<string, Shape[]>()
  const removed = new Set<string>()
  for (const breaker of breakers) {
    const family = breaker.sourceLink!.id
    const bottom = oneWireSymbolTerminalInfo(breaker.path, breaker.scale)?.bottom
    if (!bottom) continue
    const anchorX = breaker.position.x + bottom.x
    const rail = breaker.oneWireRailId
      ? rails.find((candidate) => candidate.id === breaker.oneWireRailId)
      : rails.reduce((nearest, candidate) =>
          Math.abs(candidate.start.y - breaker.position.y - bottom.y) <
          Math.abs(nearest.start.y - breaker.position.y - bottom.y)
            ? candidate
            : nearest
        )
    if (!rail) continue
    if (
      breakers.some(
        (candidate) =>
          candidate.id !== breaker.id &&
          candidate.sourceLink?.id === family &&
          (!candidate.oneWireRailId || candidate.oneWireRailId === rail.id)
      )
    )
      continue
    const previous = shapes.filter(
      (shape) =>
        Boolean(shape.generationKey) &&
        (!shape.oneWireRailId || shape.oneWireRailId === rail.id) &&
        (shape.sourceLink?.kind === 'board'
          ? shape.sourceLink.id === family && shape.sourceLink.role !== 'description'
          : shape.bindingId?.replace(/\d+$/, '') === family)
    )
    const source = deps.resolveSource?.(breaker, previous)
    if (deps.resolveSource && !source) continue
    const devices = previous.filter(
      (shape): shape is SymbolShape =>
        shape.kind === 'symbol' && (shape.sourceLink?.role === 'switch' || shape.sourceLink?.role === 'load')
    )
    const familyComponents: BuildKamrailCircuitBundleInput['familyComponents'] = source
      ? [...source.familyComponents]
      : devices.flatMap((shape) => {
      const symbolIndex = devices
        .filter((candidate) => candidate.groupId === shape.groupId && candidate.bindingId === shape.bindingId)
        .indexOf(shape)
      const count = previous.find(
        (candidate) =>
          candidate.kind === 'text' &&
          candidate.sourceLink?.role === 'count-label' &&
          candidate.bindingId === shape.bindingId &&
          candidate.groupId === shape.groupId &&
          candidate.generationKey?.endsWith(`:count:${symbolIndex}`)
      )
      const repeats =
        (shape.sourceLink?.role === 'load' || shape.sourceLink?.role === 'switch') &&
        isOneWireCountedComponent(shape.sourceLink.role, shape.path) &&
        count?.kind === 'text'
          ? Math.max(1, Math.min(1000, Number(/^x(\d+)$/.exec(count.text)?.[1] ?? 1)))
          : 1
      return Array.from({ length: repeats }, () => ({
        bindingId: shape.bindingId ?? `${family}1`,
        kind: shape.sourceLink?.role === 'switch' ? ('switch' as const) : ('load' as const),
        sourceShapeId: shape.sourceLink?.kind === 'device' ? shape.sourceLink.id : undefined,
        sourcePath: shape.path,
        sourceName: shape.name,
        socketCount: shape.electrical?.socketCount
      }))
    })
    if (!familyComponents.length) familyComponents.push({ bindingId: `${family}1`, kind: 'empty' })
    const metadata = breaker.electrical
    const cable = previous.find((shape): shape is LineShape => shape.kind === 'line' &&
      shape.sourceLink?.role === 'trunk' && shape.connection?.kind === 'cable')?.connection
    const generated = buildKamrailCircuitBundle({
      ...deps,
      rail,
      anchorX,
      familyComponents,
      options: {
        ...metadata,
        cableConductors: metadata?.cableConductors ?? cable?.conductors,
        cableSectionMm2: metadata?.cableSectionMm2 ?? cable?.sectionMm2,
        cableFireClass: metadata?.cableFireClass ?? cable?.fireClass,
        cableType: metadata?.cableType ?? cable?.cableType,
        hasProtectiveConductor: metadata?.hasProtectiveConductor ?? cable?.hasProtectiveConductor,
        amps: metadata?.breakerCurrentA ?? 20,
        breakingCapacityA: metadata?.breakingCapacityA,
        family,
        autoIncludeFamily: true,
        hideFamilyLabel: !previous.some((shape) => shape.sourceLink?.role === 'label')
      }
    })
    if (!generated) continue
    const previousByKey = new Map(previous.map((shape) => [shape.generationKey, shape]))
    const fresh = generated.shapes.map((shape): Shape => {
      const old = previousByKey.get(shape.generationKey)
      if (shape.kind === 'text' && old?.kind === 'text') {
        if (source && shape.sourceLink?.role === 'count-label') return { ...shape, oneWireRailId: rail.id }
        return {
          ...shape,
          oneWireRailId: rail.id,
          text: old.sourceLink?.role === 'cable-section' ? old.text.split(' · ')[0] : old.text
        }
      }
      if (shape.kind === 'symbol' && old?.kind === 'symbol') {
        if (shape.sourceLink?.role === 'cable-installation') {
          const scale = oneWireSymbolScaleFor(old.path) ?? shape.scale
          const previousNode = oneWireSymbolNodeInfo(shape.path, shape.scale)?.offset
          const nextNode = oneWireSymbolNodeInfo(old.path, scale)?.offset
          const position =
            previousNode && nextNode
              ? { x: shape.position.x + previousNode.x - nextNode.x, y: shape.position.y + previousNode.y - nextNode.y }
              : shape.position
          return {
            ...shape,
            oneWireRailId: rail.id,
            electrical: old.electrical,
            path: old.path,
            name: old.name,
            scale,
            position,
            strokeWidth: oneWireSymbolStrokeWidthFor(old.path, scale),
            hidden: metadata?.showCableInstallation === false
          }
        }
        return {
          ...shape,
          oneWireRailId: rail.id,
          ...(shape.sourceLink?.role === 'breaker'
            ? { oneWireSourceSignature: source?.signature ?? old.oneWireSourceSignature } : {}),
          electrical: old.electrical,
          symbolTextOverrides: old.symbolTextOverrides ?? shape.symbolTextOverrides
        }
      }
      return { ...shape, oneWireRailId: rail.id }
    })
    // Restored captions can be longer than the regenerated defaults. Recheck
    // their clearance after restoring them and the enlarged device geometry.
    const rebuilt = spaceOneWireCircuitAnnotations(reconcileGeneratedOneWire(previous, fresh).shapes, family).shapes
    replacements.set(breaker.id, restoreManualRowConnection(shapes, previous, rebuilt))
    previous.forEach((shape) => removed.add(shape.id))
  }
  return repairOneWireInlineConnections(
    shapes.flatMap((shape) => replacements.get(shape.id) ?? (removed.has(shape.id) ? [] : [shape])), deps.nextShapeId)
}
