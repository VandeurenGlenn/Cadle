import { generateAutomaticHeatingPlan, heatingPlanScore, type AutomaticHeatingResult, type HeatingPlanningSession } from './automatic-heating-plan.js'
import { HeatingPlanningFailure } from './heating-diagnostics.js'
import { drawingUnitsForMetres } from './layout/drawing-scale.js'
import { heatingSourceRoom } from './heating-routing.js'
import type { Point } from './model/types.js'
import { HeatingPlanningPaused } from './heating-planning-session.js'
import type { HeatingPlannerInput, HeatingPlanningProgress } from './heating-planner-protocol.js'

export type HeatingAutoplanSession = {
  solver: HeatingPlanningSession
  alternateSide?: 'top' | 'bottom'
  firstResult?: AutomaticHeatingResult
  firstFailure?: HeatingPlanningFailure
  draftCandidates?: Point[]
  draftCandidateIndex?: number
}

const hasCoverageGap = (result: AutomaticHeatingResult) => heatingPlanScore(result)[1] > 1e-6
const better = (candidate: AutomaticHeatingResult, previous: AutomaticHeatingResult) => {
  const a = heatingPlanScore(candidate), b = heatingPlanScore(previous)
  const index = a.findIndex((value, i) => Math.abs(value - b[i]) > 1e-6)
  return index !== -1 && a[index] < b[index]
}

/** A raster-snapped open-tail fan can fail at one phase and succeed five
 * centimetres away. On first draft placement only, sample a bounded free
 * segment in the original room; never cross a wall or move an installed unit. */
const nearbyDraftPositions = (input: HeatingPlannerInput, session: HeatingAutoplanSession): Point[] => {
  const grid = session.solver.work?.grid
  if (!grid) return []
  const start = grid.index(input.position)
  if (start < 0 || grid.obstacle[start] || grid.wall[start]) return []
  const sourceRoom = heatingSourceRoom(grid, input.position)?.id
  const room = grid.room[start], offset = drawingUnitsForMetres(.05, input.scale)
  const { x, y } = input.position
  return [{ x: x - offset, y }, { x: x + offset, y }, { x, y: y - offset }, { x, y: y + offset }].filter(point => {
    const area = input.pageArea
    if (point.x < area.x || point.y < area.y || point.x > area.x + area.width || point.y > area.y + area.height ||
      heatingSourceRoom(grid, point)?.id !== sourceRoom || grid.index(point) === start) return false
    const steps = Math.max(1, Math.ceil(offset / (grid.step / 2)))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, cell = grid.index({ x: x + (point.x - x) * t, y: y + (point.y - y) * t })
      if (cell < 0 || grid.wall[cell] || grid.obstacle[cell] || grid.room[cell] !== room) return false
    }
    return true
  })
}

/** A failed automatic collector orientation need not mean the floor is impossible.
 * Try the opposite orientation in fresh routing state, preserving any audited
 * first proposal and all explicit design constraints. Do not move an existing
 * collector or change manually selected orientations, room counts or spacing. */
export const runHeatingAutoplanSearch = (input: HeatingPlannerInput, session: HeatingAutoplanSession,
  nextId: () => string, deadline: number, onProgress?: (p: HeatingPlanningProgress) => void,
  solve = generateAutomaticHeatingPlan): AutomaticHeatingResult => {
  const freshAutomaticPlacement = input.settings.manifoldSide === 'auto' && !input.preserved?.length && !input.existingManifold &&
    !input.onlyRoom && !input.reflowCircuit?.length
  const canRetry = freshAutomaticPlacement && input.settings.connectionMode !== 'zone'
  const canRetryDraft = freshAutomaticPlacement && input.settings.connectionMode === 'zone'
  const draftPosition = () => session.draftCandidates?.[session.draftCandidateIndex ?? 0]
  const attempt = () => solve(input.scene, draftPosition() ?? input.position,
    session.alternateSide ? { ...input.settings, manifoldSide: session.alternateSide } : input.settings,
    input.scale, nextId, input.pageArea, 0, 0,
    { session: session.solver, preserved: input.preserved, existingManifold: input.existingManifold,
      onlyRoom: input.onlyRoom, reflowCircuit: input.reflowCircuit, routes: 600, pauseOnDeadline: true, deadline,
      onProgress: (progress) => onProgress?.({ ...progress, ...(session.alternateSide ? { alternateSide: session.alternateSide } : {}),
        ...(draftPosition() ? { nearbyDraftPosition: (session.draftCandidateIndex ?? 0) + 1 } : {}) }) })
  if (canRetryDraft) {
    if (!session.draftCandidates) {
      try {
        const result = attempt()
        if (!hasCoverageGap(result)) return result
        // A physically valid draft can still leave part of the floor cold.
        // Keep it while searching the same bounded nearby placements.
        session.firstResult = result
      } catch (error) {
        if (!(error instanceof HeatingPlanningFailure) || !['connection', 'coverage', 'placement'].includes(error.diagnostics.code)) throw error
        session.firstFailure = error
      }
      session.draftCandidates = nearbyDraftPositions(input, session)
      session.draftCandidateIndex = 0
      session.solver = {}
    }
    while (draftPosition()) {
      if (Date.now() >= deadline) throw new HeatingPlanningPaused()
      const index = session.draftCandidateIndex ?? 0
      onProgress?.({ phase: 'rooms', nearbyDraftPosition: index + 1 })
      try {
        const candidate = { ...attempt(), manifoldShiftMm: 50 }
        if (!session.firstResult || better(candidate, session.firstResult)) session.firstResult = candidate
        if (!hasCoverageGap(session.firstResult)) return session.firstResult
      } catch (error) {
        if (!(error instanceof HeatingPlanningFailure) || !['connection', 'coverage', 'placement'].includes(error.diagnostics.code)) throw error
      }
      // A failure or an incomplete candidate advances rather than stopping at
      // the first connected geometry. Paused attempts keep their own state.
      session.draftCandidateIndex = index + 1
      session.solver = {}
    }
    // Only return a real audited candidate; otherwise preserve the original
    // point and actionable diagnostic.
    if (session.firstResult) return session.firstResult
    throw session.firstFailure!
  }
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
