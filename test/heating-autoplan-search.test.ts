import test from 'node:test'
import assert from 'node:assert/strict'
import { generateAutomaticHeatingPlan, type AutomaticHeatingResult } from '../src/editor/automatic-heating-plan.ts'
import { runHeatingAutoplanSearch, type HeatingAutoplanSession } from '../src/editor/heating-autoplan-search.ts'
import { HeatingPlanningFailure, type HeatingPlanningDiagnostic } from '../src/editor/heating-diagnostics.ts'
import { HeatingPlanningPaused } from '../src/editor/heating-planning-session.ts'
import { heatingProgressText, type HeatingPlannerInput } from '../src/editor/heating-planner-protocol.ts'
import { heatingDefaults } from '../src/editor/heating-plan.ts'
import type { RectShape, Shape } from '../src/editor/model/types.ts'

const corners = [{ x: 400, y: 400 }, { x: 800, y: 400 }, { x: 800, y: 720 }, { x: 400, y: 720 }]
const scene: Shape[] = [...corners.map((start, i): Shape => ({ id: `wall-${i}`, kind: 'wall', start, end: corners[(i+1)%4] })),
  { id: 'door', kind: 'door', start: { x: 560, y: 400 }, end: { x: 640, y: 400 } }]
const input: HeatingPlannerInput = { scene, position: { x: 180, y: 280 }, scale: 100,
  pageArea: { x: 80, y: 80, width: 2216, height: 1384 }, settings: { diameterMm: 16, spacingMm: 100,
    connectionMode: 'ports', manifoldSide: 'auto', capacity: 4, allowWallPassages: false, design: { maxCircuitLengthM: 100 } } }
const diagnostic: HeatingPlanningDiagnostic = { code: 'connection', scale: 100, diameterMm: 16, spacingMm: 100, capacity: 4,
  maxCircuitLengthM: 100, candidateCircuits: 2, areaM2: 20, estimatedFloorPipeM: 200, point: input.position, rooms: [], issues: [] }
const failure = () => new HeatingPlanningFailure('No route at this side', diagnostic)
const idGenerator = () => { let n = 0; return () => 'autoplan-' + ++n }
const opts = () => Date.now() + 20000
const proposal = (gapM2: number): AutomaticHeatingResult => ({ rows: [], wallCrossings: 0, tableOnSeparatePage: false, shapes: [{
  id: 'm', kind: 'rect', start: { x: 1, y: 1 }, end: { x: 2, y: 2 }, heating: { ...heatingDefaults('manifold'),
    coverage: { step: 1, gaps: [], rooms: [{ key: 'r', name: 'Room', eligibleM2: 10, coveredM2: 10-gapM2, gapM2, sampledMaxDistanceMm: 150 }] } }
}] })

test('automatic orientation retries a connection failure and validates actual opposite-side pipes', () => {
  const session: HeatingAutoplanSession = { solver: {} }, sides: string[] = [], original = structuredClone(input)
  const solve: typeof generateAutomaticHeatingPlan = (...args) => {
    sides.push(args[2].manifoldSide!)
    if (args[2].manifoldSide === 'auto') { args[8]!.session!.work = { routes: 500, resolvedManifoldSide: 'top' }; throw failure() }
    assert.deepEqual(args[2], { ...input.settings, manifoldSide: 'bottom' })
    return generateAutomaticHeatingPlan(...args)
  }
  const progress: string[] = []
  const result = runHeatingAutoplanSearch(input, session, idGenerator(), opts(), p => progress.push(heatingProgressText(p)), solve)
  const owner = result.shapes.find(s => s.heating?.kind === 'manifold')!.heating!
  assert.deepEqual(sides, ['auto', 'bottom']); assert.equal(owner.audit!.errors, 0)
  assert.ok(result.rows.length > 0 && result.rows.every(r => r.cutM! <= 100.05 && r.spacingMm === 100))
  assert.ok(result.rows.every(row => result.shapes.filter(s => s.heating?.circuitId === row.id).map(s => s.heating!.pipeRole).sort().join() === 'loop,return,supply'))
  assert.ok(progress.some(p => p.includes('aansluitzijde')))
  assert.deepEqual(input, original)
})

test('a paused opposite-side search resumes with its own solver state, not the failed side', () => {
  const session: HeatingAutoplanSession = { solver: {} }, sides: string[] = [], expected = proposal(0)
  let paused = false
  const solve: typeof generateAutomaticHeatingPlan = (...args) => {
    sides.push(args[2].manifoldSide!)
    if (args[2].manifoldSide === 'auto') { args[8]!.session!.work = { routes: 500, resolvedManifoldSide: 'bottom' }; throw failure() }
    assert.equal(args[8]!.session, session.solver)
    if (!paused) { paused = true; args[8]!.session!.lengthPass = 2; throw new HeatingPlanningPaused() }
    assert.equal(args[8]!.session!.lengthPass, 2)
    return expected
  }
  assert.throws(() => runHeatingAutoplanSearch(input, session, idGenerator(), opts(), undefined, solve), HeatingPlanningPaused)
  assert.equal(runHeatingAutoplanSearch(input, session, idGenerator(), opts(), undefined, solve), expected)
  assert.deepEqual(sides, ['auto','top','top'])
})

test('preserves a better audited candidate if alternate side is worse or fails', () => {
  const better = proposal(1), worse = proposal(2)
  for (const fail of [true, false]) {
    const session: HeatingAutoplanSession = { solver: {} }
    const solve: typeof generateAutomaticHeatingPlan = (...args) => {
      if (args[2].manifoldSide === 'auto') { args[8]!.session!.work = { routes: 500, resolvedManifoldSide: 'bottom' }; return better }
      if (fail) throw failure()
      return worse
    }
    assert.equal(runHeatingAutoplanSearch(input, session, idGenerator(), opts(), undefined, solve), better)
  }
})

test('does not change selected orientation, retained circuits, or fixed manifold', () => {
  const manifold = { id: 'm', kind: 'rect', start: { x: 0, y: 0 }, end: { x: 5, y: 10 }, heating: heatingDefaults('manifold') } as RectShape
  for (const request of [{ ...input, settings: { ...input.settings, manifoldSide: 'top' as const } }, { ...input, existingManifold: manifold }, { ...input, preserved: [manifold] }, { ...input, onlyRoom: 'R1' }]) {
    let calls = 0
    const solve: typeof generateAutomaticHeatingPlan = (...args) => { calls++; args[8]!.session!.work = { routes: 600, resolvedManifoldSide: 'top' }; throw failure() }
    assert.throws(() => runHeatingAutoplanSearch(request, { solver: {} }, idGenerator(), opts(), undefined, solve), HeatingPlanningFailure)
    assert.equal(calls, 1)
  }
})

test('two failed orientations return actionable diagnostic without inventing a plan', () => {
  const solve: typeof generateAutomaticHeatingPlan = (...args) => { args[8]!.session!.work = { routes: 600, resolvedManifoldSide: 'top' }; throw failure() }
  assert.throws(() => runHeatingAutoplanSearch(input, { solver: {} }, idGenerator(), opts(), undefined, solve),
    (e: unknown) => e instanceof HeatingPlanningFailure && e.message.includes('beide aansluitzijden') && e.diagnostics.issues.some(i => i.message.includes('Eerste aansluitzijde')))
})

test('an exterior manifold below a floor starts towards the nearest door above it', () => {
  const bottomDoor: Shape = { id: 'door', kind: 'door', start: { x: 560, y: 720 }, end: { x: 640, y: 720 } }
  const below: HeatingPlannerInput = { ...input, scene: [...scene.slice(0,-1), bottomDoor], position: { x: 360, y: 800 },
    settings: { ...input.settings, spacingMm: 150 } }
  const session: HeatingAutoplanSession = { solver: {} }
  const result = runHeatingAutoplanSearch(below, session, idGenerator(), opts())
  assert.equal(session.solver.work?.resolvedManifoldSide, 'top')
  const owner = result.shapes.find(s => s.heating?.kind === 'manifold')!.heating!
  assert.equal(owner.manifoldSide, 'top'); assert.equal(owner.audit!.errors, 0)
  assert.ok(result.rows.length > 0)
})

test('a snapped open-tail draft retries a nearby free position without relaxing design limits', () => {
  const corners = [{ x: 400, y: 400 }, { x: 640, y: 400 }, { x: 640, y: 640 }, { x: 400, y: 640 }]
  const scene: Shape[] = [...corners.map((start, i): Shape => ({ id: `wall-${i}`, kind: 'wall', start, end: corners[(i+1)%4] })),
    { id: 'door', kind: 'door', start: { x: 480, y: 400 }, end: { x: 560, y: 400 }, wallId: 'wall-0' }]
  const request: HeatingPlannerInput = { ...input, scene, position: { x: 184, y: 280 }, settings: {
    connectionMode: 'zone', diameterMm: 16, spacingMm: 100, capacity: 12, manifoldSide: 'auto', heatSourceRoom: false,
    allowWallPassages: true, allowExtraCircuit: false, allowLongerCircuits: false, shareSmallRooms: false } }
  const session: HeatingAutoplanSession = { solver: {} }, original = structuredClone(request), positions: number[] = []
  const solve: typeof generateAutomaticHeatingPlan = (...args) => {
    positions.push(args[1].x)
    assert.deepEqual(args[2], request.settings)
    return generateAutomaticHeatingPlan(...args)
  }
  const result = runHeatingAutoplanSearch(request, session, idGenerator(), opts(), undefined, solve)
  assert.deepEqual(positions, [184, 180])
  assert.equal(result.manifoldShiftMm, 50)
  const manifold = result.shapes.find(s => s.heating?.kind === 'manifold')!
  assert.equal(manifold.start.x, 180)
  assert.equal(manifold.heating!.connectionMode, 'zone')
  assert.equal(manifold.heating!.audit!.errors, 0)
  assert.ok(manifold.heating!.audit!.issues.some(i => i.code === 'open-connections'))
  assert.ok(result.rows.every(row => row.cutM! <= 100.05))
  assert.deepEqual(request, original)
  // Never relocate an existing draft or retained circuits.
  assert.throws(() => runHeatingAutoplanSearch({ ...request, existingManifold: manifold }, { solver: {} }, idGenerator(), opts()),
    HeatingPlanningFailure)
})
