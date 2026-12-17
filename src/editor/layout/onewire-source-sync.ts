import type { Shape, SymbolShape } from '../model/types.js'
import type { BuildKamrailCircuitBundleInput } from './onewire-helpers.js'
import { boardCircuitKey, circuitFamilyFromKey } from '../circuit-analysis.js'

type Components = BuildKamrailCircuitBundleInput['familyComponents']
type SourcePage = { key: string; shapes: readonly Shape[] }

export const oneWireBoardIdForShape = (shape: Shape, shapes: readonly Shape[]): string | undefined => {
  const rail = shape.oneWireRailId && shapes.find((candidate) => candidate.id === shape.oneWireRailId)
  const link = rail ? rail.sourceLink : undefined
  if (link?.kind === 'board' && /^(?:rail|board):/.test(link.role)) return link.id
  return shape.kind === 'symbol' ? shape.electrical?.boardId : undefined
}

/** Older drawings may identify the board only on the breaker or only in the circuit schedule. */
export const oneWireCircuitBoardShapes = (shapes: Shape[], family: string, board: string, unique: boolean) => {
  const rails = new Set(shapes.flatMap((shape) =>
    shape.sourceLink?.role === 'breaker' && shape.sourceLink.id === family &&
    oneWireBoardIdForShape(shape, shapes) === board ? [shape.oneWireRailId] : []))
  return shapes.filter((shape) => {
    const owner = oneWireBoardIdForShape(shape, shapes)
    return owner ? owner === board : unique || (Boolean(shape.oneWireRailId) && rails.has(shape.oneWireRailId))
  })
}

export const oneWireSourceSignature = (components: Components): string => JSON.stringify(
  [...components].sort((a, b) => a.bindingId.localeCompare(b.bindingId, undefined, { numeric: true }) ||
    (a.sourceShapeId ?? '').localeCompare(b.sourceShapeId ?? ''))
)

export const createOneWireSourceResolver = (
  families: ReadonlyMap<string, Components>,
  pages: readonly SourcePage[],
  pageKey: string
) => {
  const scopedFamilies = new Set([...families.keys()].filter((key) => key.startsWith('CIRCUIT:')).map(circuitFamilyFromKey))
  const sourceKey = (breaker: SymbolShape, shapes: readonly Shape[]) => {
    const family = breaker.sourceLink?.id ?? ''
    const boardId = oneWireBoardIdForShape(breaker, shapes)
    const key = boardId && boardCircuitKey(boardId, family)
    if (key && families.has(key)) return key
    if (scopedFamilies.has(family) && (boardId || !families.has(family))) return undefined
    return family
  }
  const isLinked = (breaker: SymbolShape, shapes: readonly Shape[], key: string) =>
    breaker.oneWireSourceSignature !== undefined || shapes.some((shape) =>
      shape.sourceLink?.kind === 'device' && shape.bindingId?.replace(/\d+$/, '') === breaker.sourceLink?.id &&
      (!shape.oneWireRailId || shape.oneWireRailId === breaker.oneWireRailId) &&
      families.get(key)?.some((component) => component.sourceShapeId === shape.sourceLink?.id))
  const primaryOwners = new Map<string, string>()
  const bindingOwners = new Map<string, string>()
  for (const page of pages) {
    for (const breaker of page.shapes) {
      if (breaker.kind !== 'symbol' || breaker.sourceLink?.role !== 'breaker' || !breaker.generationKey) continue
      const key = sourceKey(breaker, page.shapes)
      if (!key || !isLinked(breaker, page.shapes, key)) continue
      const family = breaker.sourceLink.id
      const owner = `${page.key}:${breaker.id}`
      if (!primaryOwners.has(key)) primaryOwners.set(key, owner)
      for (const shape of page.shapes) {
        if (!shape.generationKey || !shape.bindingId?.match(/\d+$/) ||
          shape.bindingId.replace(/\d+$/, '') !== family ||
          (shape.oneWireRailId && shape.oneWireRailId !== breaker.oneWireRailId)) continue
        const bindingKey = JSON.stringify([key, shape.bindingId])
        if (!bindingOwners.has(bindingKey)) bindingOwners.set(bindingKey, owner)
      }
    }
  }
  return (breaker: SymbolShape) => {
    const shapes = pages.find((page) => page.key === pageKey)?.shapes ?? []
    const key = sourceKey(breaker, shapes)
    if (!key) return undefined
    const source = families.get(key)
    if (!isLinked(breaker, shapes, key)) return undefined
    const owner = `${pageKey}:${breaker.id}`
    const familyComponents = (source ?? []).filter((component) =>
      (bindingOwners.get(JSON.stringify([key, component.bindingId])) ?? primaryOwners.get(key)) === owner)
    const signature = oneWireSourceSignature(familyComponents)
    return signature === breaker.oneWireSourceSignature ? undefined : { familyComponents, signature }
  }
}
