import type { Shape } from '../../editor/model/types.js'
import { oneWireBoardIdForShape } from './onewire-source-sync.js'

const preserveGeneratedIdentity = (fresh: Shape, previous: Shape): Shape => {
  if (fresh.kind !== previous.kind) return fresh
  if (previous.bindingLabelOffset) {
    fresh = { ...fresh, bindingLabelOffset: { ...previous.bindingLabelOffset } }
    if (fresh.kind === 'text' && fresh.sourceLink?.role === 'label') {
      fresh.position = { x: fresh.position.x + previous.bindingLabelOffset.x,
        y: fresh.position.y + previous.bindingLabelOffset.y }
    }
  }
  if (fresh.kind === 'line' && previous.kind === 'line' && fresh.connection && previous.connection) {
    if (fresh.connection.labelOwner === 'meter' && previous.connection.labelOwner !== 'meter') {
      return { ...fresh, id: previous.id }
    }
    const { via: _oldVia, ...previousConnection } = previous.connection
    // The topology description has no DC cable fields. Keep edits from Object Settings.
    const dcCable = fresh.connection.solarDc
      ? Object.fromEntries(['cableType', 'customCableType', 'sectionMm2', 'conductors', 'installation',
        'hasProtectiveConductor', 'fireClass'].flatMap(key => key in previousConnection
        ? [[key, previousConnection[key as keyof typeof previousConnection]]] : []))
      : {}
    return { ...fresh, id: previous.id, connection: {
      ...previousConnection, ...fresh.connection, ...dcCable, kind: previous.connection.kind,
      ...Object.fromEntries(['name', 'showLabel', 'offsetMm', 'labelOwner'].flatMap((key) =>
        key in previous.connection! ? [[key, previous.connection![key as keyof typeof previous.connection]]] : []))
    } }
  }
  return { ...fresh, id: previous.id } as Shape
}

export type OneWireRegenerationResult = {
  shapes: Shape[]
  preserved: number
  added: number
  removed: number
}

export const isOneWireRailShape = (shape: Shape | null): boolean =>
  Boolean(
    shape &&
    shape.kind === 'line' &&
    (shape.groupId?.startsWith('onewire-kamrail-') ||
      /^board:[^:]+:rail:/.test(shape.generationKey ?? '') ||
      (shape.sourceLink?.kind === 'board' && shape.sourceLink.role.startsWith('rail:')))
  )

export const partitionOneWireRegenerationShapes = (
  shapes: readonly Shape[]
): { generated: Shape[]; retained: Shape[] } => ({
  generated: shapes.filter((shape) => Boolean(shape.generationKey)),
  retained: shapes.filter((shape) => !shape.generationKey)
})

export const reconcileGeneratedOneWire = (
  previous: readonly Shape[],
  fresh: readonly Shape[]
): OneWireRegenerationResult => {
  const previousByKey = new Map<string, Shape[]>()
  for (const shape of previous) {
    if (!shape.generationKey) continue
    const matches = previousByKey.get(shape.generationKey)
    if (matches) matches.push(shape)
    else previousByKey.set(shape.generationKey, [shape])
  }
  let preserved = 0
  const reconciledIds = new Map<string, string>()
  const reconciledShapes = fresh.map((shape) => {
    if (!shape.generationKey) return shape
    const candidates = previousByKey.get(shape.generationKey) ?? []
    if (!candidates.length) return shape
    const board = oneWireBoardIdForShape(shape, fresh)
    const matching = [...candidates].reverse().find((old) => oneWireBoardIdForShape(old, previous) === board) ??
      (candidates.length === 1 && (!board || !oneWireBoardIdForShape(candidates[0], previous)) ? candidates[0] : undefined)
    if (!matching) return shape
    preserved += 1
    const reconciled = preserveGeneratedIdentity(shape, matching)
    reconciledIds.set(shape.id, reconciled.id)
    return reconciled
  })
  const shapes = reconciledShapes.map((shape) => {
    if (!shape.oneWireRailId) return shape
    const reconciledRailId = reconciledIds.get(shape.oneWireRailId)
    if (!reconciledRailId || reconciledRailId === shape.oneWireRailId) return shape
    return { ...shape, oneWireRailId: reconciledRailId } as Shape
  })
  const freshKeys = new Set(fresh.map((shape) => shape.generationKey).filter(Boolean))
  return {
    shapes,
    preserved,
    added: fresh.filter((shape) => !shape.generationKey || !previousByKey.has(shape.generationKey)).length,
    removed: previous.filter((shape) => shape.generationKey && !freshKeys.has(shape.generationKey)).length
  }
}
