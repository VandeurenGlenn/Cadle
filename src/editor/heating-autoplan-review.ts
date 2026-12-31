import type { AutomaticHeatingResult } from './automatic-heating-plan.js'
import type { HeatingCheck } from './heating-checks.js'

const PHYSICAL_CODES = new Set(['collision','bend','obstacle','continuity','length','capacity'])
const SAFETY_REVIEW_CODES = new Set(['collision','bend','penetration','tight-clearance'])
const finiteNonnegative = (value: number) => Number.isFinite(value) && value >= 0

/** Review the audited result before applying it to a document. Coverage gaps
 * and hydraulic errors are different from impossible pipe geometry: the former
 * can be useful as an explicitly labelled draft, the latter cannot be saved as
 * an automatic solution. Verify the structural result too: a row or an empty
 * audit alone is not evidence that the actual pipe shapes were returned. */
export const reviewHeatingAutoplan = (result: AutomaticHeatingResult) => {
  const manifolds = result.shapes.filter(shape => shape.kind === 'rect' && shape.heating?.kind === 'manifold')
  const owner = manifolds[0]?.heating
  const issues: HeatingCheck[] = Array.isArray(owner?.audit?.issues) ? owner.audit.issues : []
  const rooms = Array.isArray(owner?.coverage?.rooms) ? owner.coverage.rooms : []
  const ids = new Set(result.rows.map(row => row.id))
  const roles = new Map<string, Set<string>>()
  let pipeIdsValid = true
  for (const shape of result.shapes) {
    if (shape.heating?.kind !== 'pipe') continue
    const id = shape.heating.circuitId, role = shape.heating.pipeRole
    if (!id || !ids.has(id) || !['loop','supply','return'].includes(role)) { pipeIdsValid = false; continue }
    const circuit = roles.get(id) ?? new Set<string>()
    circuit.add(role); roles.set(id, circuit)
  }
  const auditValid = !!owner?.audit && Array.isArray(owner.audit.issues) &&
    owner.audit.errors === issues.filter(issue => issue.severity === 'error').length &&
    owner.audit.reviews === issues.filter(issue => issue.severity === 'review').length
  const coverageValid = rooms.length > 0 && rooms.every(room =>
    [room.eligibleM2, room.coveredM2, room.gapM2].every(finiteNonnegative))
  const activeCircuits = owner?.activeCircuitIds
  const activeValid = !activeCircuits || (activeCircuits.length === ids.size && new Set(activeCircuits).size === ids.size &&
    activeCircuits.every(id => ids.has(id)))
  const shapeIdsValid = new Set(result.shapes.map(shape => shape.id)).size === result.shapes.length
  const valid = manifolds.length === 1 && auditValid && coverageValid && shapeIdsValid && pipeIdsValid && activeValid &&
    ids.size > 0 && ids.size === result.rows.length && result.rows.every(row =>
      typeof row.id === 'string' && !!row.id && roles.get(row.id)?.size === 3 &&
      Number.isFinite(row.totalM) && row.totalM > 0 && [row.loopM, row.supplyM, row.returnM].every(m => Number.isFinite(m) && m > 0) &&
      Math.abs(row.totalM - row.loopM - row.supplyM - row.returnM) <= .05)
  const physicalErrors = issues.filter(issue => issue.severity === 'error' && PHYSICAL_CODES.has(issue.code))
  const designErrors = issues.filter(issue => issue.severity === 'error' && !PHYSICAL_CODES.has(issue.code))
  const safetyReviews = issues.filter(issue => issue.severity === 'review' && SAFETY_REVIEW_CODES.has(issue.code))
  const uncoveredRooms = rooms.filter(room => room.gapM2 > Math.max(.05, room.eligibleM2 * .02))
  const openEnds = owner?.connectionMode === 'zone'
  return { valid: valid && !physicalErrors.length, physicalErrors, designErrors, safetyReviews, uncoveredRooms, openEnds,
    needsReview: !!openEnds || !!designErrors.length || !!uncoveredRooms.length || !!safetyReviews.length }
}
