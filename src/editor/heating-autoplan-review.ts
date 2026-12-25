import type { AutomaticHeatingResult } from './automatic-heating-plan.js'

/** Review the audited result before applying it to a document. Coverage gaps
 * and hydraulic errors are different from impossible pipe geometry: the former
 * can be useful as an explicitly labelled draft, the latter cannot be saved as
 * an automatic solution. */
export const reviewHeatingAutoplan = (result: AutomaticHeatingResult) => {
  const owner = result.shapes.find(shape => shape.heating?.kind === 'manifold')?.heating
  const valid = !!owner?.audit && !!owner.coverage && result.rows.length > 0 && result.rows.every(row =>
    Number.isFinite(row.totalM) && row.totalM > 0 && [row.loopM, row.supplyM, row.returnM].every(m => Number.isFinite(m) && m > 0))
  const physicalErrors = owner?.audit?.issues.filter(issue => issue.severity === 'error' &&
    ['collision','bend','obstacle','continuity','length','capacity'].includes(issue.code)) ?? []
  const designErrors = owner?.audit?.issues.filter(issue => issue.severity === 'error' && !physicalErrors.includes(issue)) ?? []
  const uncoveredRooms = owner?.coverage?.rooms.filter(room => room.gapM2 > Math.max(.05, room.eligibleM2 * .02)) ?? []
  const openEnds = owner?.connectionMode === 'zone'
  return { valid: valid && !physicalErrors.length, physicalErrors, designErrors, uncoveredRooms, openEnds,
    needsReview: !!openEnds || !!designErrors.length || !!uncoveredRooms.length }
}
