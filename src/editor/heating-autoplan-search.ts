import { generateAutomaticHeatingPlan, heatingPlanScore, type AutomaticHeatingResult, type HeatingPlanningSession } from './automatic-heating-plan.js'
import { HeatingPlanningFailure } from './heating-diagnostics.js'
import { HeatingPlanningPaused } from './heating-planning-session.js'
import type { HeatingPlannerInput, HeatingPlanningProgress } from './heating-planner-protocol.js'

export type HeatingAutoplanSession = {
  solver: HeatingPlanningSession
  alternateSide?: 'top' | 'bottom'
  firstResult?: AutomaticHeatingResult
  firstFailure?: HeatingPlanningFailure
}

const hasCoverageGap = (result: AutomaticHeatingResult) => heatingPlanScore(result)[1] > 1e-6
const better = (candidate: AutomaticHeatingResult, previous: AutomaticHeatingResult) => {
  const a = heatingPlanScore(candidate), b = heatingPlanScore(previous)
  const index = a.findIndex((value, i) => Math.abs(value - b[i]) > 1e-6)
  return index !== -1 && a[index] < b[index]
}

/** A failed automatic collector orientation need not mean the floor is impossible.
 * Try the opposite orientation in fresh routing state, preserving any audited
 * first proposal and all explicit design constraints. Do not move an existing
 * collector or change manually selected orientations, room counts or spacing. */
export const runHeatingAutoplanSearch = (input: HeatingPlannerInput, session: HeatingAutoplanSession,
  nextId: () => string, deadline: number, onProgress?: (p: HeatingPlanningProgress) => void,
  solve = generateAutomaticHeatingPlan): AutomaticHeatingResult => {
  const canRetry = input.settings.manifoldSide === 'auto' && !input.preserved?.length && !input.existingManifold &&
    !input.onlyRoom && !input.reflowCircuit?.length && input.settings.connectionMode !== 'zone'
  const attempt = () => solve(input.scene, input.position,
    session.alternateSide ? { ...input.settings, manifoldSide: session.alternateSide } : input.settings,
    input.scale, nextId, input.pageArea, 0, 0,
    { session: session.solver, preserved: input.preserved, existingManifold: input.existingManifold,
      onlyRoom: input.onlyRoom, reflowCircuit: input.reflowCircuit, routes: 600, pauseOnDeadline: true, deadline,
      onProgress: (progress) => onProgress?.({ ...progress, ...(session.alternateSide ? { alternateSide: session.alternateSide } : {}) }) })
  if (!session.alternateSide) {
    try {
      const result = attempt()
      if (!canRetry || !hasCoverageGap(result) || !session.solver.work?.resolvedManifoldSide) return result
      session.firstResult = result
    } catch (error) {
      if (!canRetry || !(error instanceof HeatingPlanningFailure) || !['connection', 'coverage'].includes(error.diagnostics.code) || !session.solver.work?.resolvedManifoldSide) throw error
      session.firstFailure = error
    }
    session.alternateSide = session.solver.work!.resolvedManifoldSide === 'top' ? 'bottom' : 'top'
    session.solver = {}
    onProgress?.({ phase: 'rooms', alternateSide: session.alternateSide })
  }
  if (Date.now() >= deadline) throw new HeatingPlanningPaused()
  try {
    const result = attempt()
    return session.firstResult && !better(result, session.firstResult) ? session.firstResult : result
  } catch (error) {
    if (error instanceof HeatingPlanningPaused) throw error
    if (error instanceof HeatingPlanningFailure) {
      if (session.firstResult) return session.firstResult
      if (session.firstFailure) throw new HeatingPlanningFailure(
        'Geen geldig legplan gevonden aan beide aansluitzijden. ' + error.message,
        { ...error.diagnostics, issues: [...error.diagnostics.issues, { message: 'Eerste aansluitzijde: ' + session.firstFailure.message, point: session.firstFailure.diagnostics.point }] }, { cause: error })
    }
    throw error
  }
}
