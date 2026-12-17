import test from 'node:test'
import assert from 'node:assert/strict'
import { generateAutomaticHeatingPlan, type HeatingPlanningSession } from '../src/editor/automatic-heating-plan.ts'
import { HeatingPlanningPaused } from '../src/editor/heating-planning-session.ts'
import type { HeatingPlanningProgress } from '../src/editor/heating-planner-protocol.ts'
import type { Shape } from '../src/editor/model/types.ts'
import { readFileSync } from 'node:fs'
import { sanitizeShapes } from '../src/editor/model/model.ts'
import { HeatingPlanningFailure } from '../src/editor/heating-diagnostics.ts'

test('a paused automatic plan retains its completed fields and resumes to a validated result', () => {
  const wall = (id: string, a: number[], b: number[]): Shape => ({ id, kind: 'wall', start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, strokeWidth: 2 })
  const scene: Shape[] = [wall('top', [0, 0], [400, 0]), wall('right', [400, 0], [400, 240]),
    wall('bottom', [400, 240], [0, 240]), wall('left', [0, 240], [0, 0]),
    wall('partition-a', [80, 0], [80, 100]), wall('partition-b', [80, 160], [80, 240]),
    { id: 'door', kind: 'door', start: { x: 80, y: 100 }, end: { x: 80, y: 160 } }]
  const original = structuredClone(scene), session: HeatingPlanningSession = {}
  let paused = false, resumed = false, repeatedFields = false, id = 0
  const budget = { session, pauseOnDeadline: true, routes: 600, deadline: Date.now() + 180000,
    onProgress: (p: HeatingPlanningProgress) => {
      if (!paused && p.phase === 'connections' && session.work?.connectionRefinement?.state.priority?.rootDone === 1) { paused = true; session.work.deadline = 0 }
      if (resumed && p.phase === 'circuits' && p.roomName) repeatedFields = true
      if (resumed && p.phase === 'checks') session.work!.routes = 0 // Stop comparing further valid layouts.
    } }
  const run = () => generateAutomaticHeatingPlan(scene, { x: 40, y: 120 },
    { connectionMode: 'zone', capacity: 3, diameterMm: 16, spacingMm: 100, heatSourceRoom: false,
      design: { maxCircuitLengthM: 60 } }, 100,
    () => `resume-${++id}`, { x: 0, y: 0, width: 500, height: 500 }, 0, 0, budget)
  assert.throws(run, HeatingPlanningPaused)
  const work = session.work, routing = work!.connectionRefinement!.state, fine = routing.fineGrid
  assert.equal(routing.priority!.rootDone, 1, 'the first completed pair remains available during the pause')
  budget.deadline = Date.now() + 180000; resumed = true
  const result = run()
  assert.equal(session.work, work)
  assert.equal(session.work!.connectionRefinement!.state, routing)
  assert.equal(routing.fineGrid, fine, 'the fine routing lattice is retained too')
  assert.equal(repeatedFields, false, 'the completed fields are reused before resuming connections')
  assert.ok(result.rows.length > 0)
  assert.equal(result.shapes.find((shape) => shape.heating?.kind === 'manifold')!.heating!.audit!.errors, 0)
  assert.deepEqual(scene, original)
})

test('diagnostic failures preserve the original error for troubleshooting', () => {
  const wall = (id: string, a: number[], b: number[]): Shape => ({ id, kind: 'wall', start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] } })
  const scene: Shape[] = [wall('top', [0, 0], [400, 0]), wall('right', [400, 0], [400, 240]),
    wall('bottom', [400, 240], [0, 240]), wall('left', [0, 240], [0, 0]),
    wall('partition-a', [80, 0], [80, 100]), wall('partition-b', [80, 160], [80, 240]),
    { id: 'door', kind: 'door', start: { x: 80, y: 100 }, end: { x: 80, y: 160 } }]
  const original = new Error('test connection failure')
  let id = 0
  assert.throws(() => generateAutomaticHeatingPlan(scene, { x: 40, y: 120 },
    { connectionMode: 'zone', capacity: 3, diameterMm: 16, spacingMm: 100, heatSourceRoom: false,
      design: { maxCircuitLengthM: 60 } }, 100,
    () => `error-${++id}`, { x: 0, y: 0, width: 500, height: 500 }, 0, 0,
    { routes: 600, onProgress: (progress) => { if (progress.phase === 'connections') throw original } }),
  (error) => error instanceof HeatingPlanningFailure && error.cause === original)
})

test('a duplicate layout advances to the next allocation instead of ending the search', () => {
  const wall = (id: string, a: number[], b: number[]): Shape => ({ id, kind: 'wall', start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] } })
  const scene: Shape[] = [wall('top', [0, 0], [400, 0]), wall('right', [400, 0], [400, 240]),
    wall('bottom', [400, 240], [0, 240]), wall('left', [0, 240], [0, 0]),
    wall('partition-a', [80, 0], [80, 100]), wall('partition-b', [80, 160], [80, 240]),
    { id: 'door', kind: 'door', start: { x: 80, y: 100 }, end: { x: 80, y: 160 } }]
  const session: HeatingPlanningSession = {}, nextAllocation = new Error('next allocation reached')
  let first = true, id = 0
  const budget = { session, pauseOnDeadline: true, routes: 600, deadline: Date.now() + 180000,
    onProgress: (progress: HeatingPlanningProgress) => {
      if (first && progress.phase === 'connections' && session.work?.activeLayoutKey) session.work.deadline = 0
      if (!first && session.work?.allocationVariant === 1) throw nextAllocation
    } }
  const run = () => generateAutomaticHeatingPlan(scene, { x: 40, y: 120 },
    { connectionMode: 'zone', capacity: 3, diameterMm: 16, spacingMm: 100, heatSourceRoom: false,
      design: { maxCircuitLengthM: 60 } }, 100,
    () => `duplicate-${++id}`, { x: 0, y: 0, width: 500, height: 500 }, 0, 0, budget)
  assert.throws(run, HeatingPlanningPaused)
  const work = session.work!
  session.search!.layouts.add(work.activeLayoutKey!)
  work.tryAllocatedCounts = false
  work.areaTargetsFixed = true
  work.allocationBaseTargets = new Map(work.roomTargets)
  work.allocationAlternatives = 2
  work.allocationVariant = 0
  first = false
  budget.deadline = Date.now() + 180000
  assert.throws(run, /next allocation reached/)
  assert.equal(work.allocationVariant, 1)
})

test('the supplied floor retains doorway-search progress across field-planning pauses', { timeout: 60_000 }, () => {
  const project = JSON.parse(readFileSync(new URL('./fixtures/heating-cadle-project.json', import.meta.url), 'utf8'))
  const scene = sanitizeShapes(project.shapes), session: HeatingPlanningSession = {}
  let resumes = false, firstCount = 0, resumedCount = 0, id = 0
  const budget = { session, pauseOnDeadline: true, routes: 600, deadline: Date.now() + 55_000,
    onProgress: (progress: HeatingPlanningProgress) => {
      if (progress.phase !== 'circuits' || !progress.routeAttempts) return
      if (!resumes) { firstCount = progress.routeAttempts; session.work!.deadline = 0 }
      else if (progress.routeAttempts > firstCount) { resumedCount = progress.routeAttempts; session.work!.deadline = 0 }
    } }
  const run = () => generateAutomaticHeatingPlan(scene, { x: 744, y: 592 },
    { diameterMm: 16, spacingMm: 100, connectionMode: 'zone', shareSmallRooms: true, heatSourceRoom: false,
      allowExtraCircuit: true, allowLongerCircuits: true, allowWallPassages: true, manifoldSide: 'auto' },
    project.drawingScale, () => `field-progress-${++id}`,
    { x: 80, y: 80, width: project.worldWidth - 160, height: project.worldHeight - 160 }, 0, 0, budget)
  assert.throws(run, HeatingPlanningPaused)
  assert.equal(firstCount, 1)
  resumes = true; budget.deadline = Date.now() + 55_000
  assert.throws(run, HeatingPlanningPaused)
  assert.equal(resumedCount, 2, 'only a new physical search advances the counter after resuming')
})
