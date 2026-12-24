import assert from 'node:assert/strict'
import test from 'node:test'
import { generateAutomaticHeatingPlan, heatingPlanScore, heatingPlanningSettings, type AutomaticHeatingResult, type HeatingPlanningSession } from '../src/editor/automatic-heating-plan.ts'
import { heatingDefaults, sanitizeHeating } from '../src/editor/heating-plan.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import type { Shape } from '../src/editor/model/types.ts'

test('one extra circuit is available before permitting longer circuits and survives reloading without growing again', () => {
  const input = { diameterMm: 16, spacingMm: 100, capacity: 12, allowExtraCircuit: true, allowLongerCircuits: true }
  const settings = heatingPlanningSettings(input)
  assert.equal(settings.capacity, 13)
  assert.equal(settings.preferredCircuitLengthM, 100)
  assert.equal(settings.design?.maxCircuitLengthM, 120)
  const saved = sanitizeHeating(JSON.parse(JSON.stringify({ ...heatingDefaults('manifold'), ...settings })))!
  assert.equal(heatingPlanningSettings(saved).capacity, 13)
  assert.equal(saved.preferredCapacity, 12)
  assert.equal(input.capacity, 12)
  assert.equal(heatingPlanningSettings(input, false).capacity, 12, 'locked circuits keep their ports')
  assert.equal(heatingPlanningSettings({ ...input, allowExtraCircuit: false }).capacity, 12)
  assert.equal(heatingPlanningSettings({ ...input, capacity: 24 }).capacity, 24)
  assert.throws(() => heatingPlanningSettings({ ...input, capacity: 0 }), /capaciteit/)
})

test('a selected pipe product keeps its declared length limit', () => {
  const settings = heatingPlanningSettings({ diameterMm: 16, spacingMm: 100, capacity: 12, allowExtraCircuit: true,
    allowLongerCircuits: true, design: { product: 'Selected pipe', maxCircuitLengthM: 90 } })
  assert.equal(settings.capacity, 13)
  assert.equal(settings.design?.maxCircuitLengthM, 90)
})

const proposal = (count: number, totalM: number, leadsM: number): AutomaticHeatingResult => ({
  shapes: [], wallCrossings: 0, tableOnSeparatePage: true,
  rows: Array.from({ length: count }, (_, i) => ({ id: `VV${i + 1}`, room: 'Test', diameterMm: 16, spacingMm: 100,
    areaM2: 8, loopM: totalM - leadsM, supplyM: leadsM / 2, returnM: leadsM / 2, totalM, cutM: totalM, flowLmin: 1 }))
})
const earlier = (a: number[], b: number[]) => {
  const difference = a.map((value, i) => value - b[i]).find((value) => Math.abs(value) > 1e-6)
  return difference !== undefined && difference < 0
}
test('thirteen shorter complete circuits beat twelve longer ones despite extra lead metres', () => {
  for (const longer of [98, 115]) {
    assert.ok(earlier(heatingPlanScore(proposal(13, 90, 12)), heatingPlanScore(proposal(12, longer, 6))))
  }
  assert.ok(earlier(heatingPlanScore(proposal(12, 90, 10)), heatingPlanScore(proposal(13, 90, 10))), 'equal quality does not add an unnecessary circuit')
})

test('prefers shorter complete connections before the allowed longer-circuit fallback', () => {
  const corners = [[400, 400], [800, 400], [800, 720], [400, 720]]
  const scene: Shape[] = corners.map(([x, y], i) => ({ kind: 'wall', id: `wall-${i}`, start: { x, y },
    end: { x: corners[(i + 1) % 4][0], y: corners[(i + 1) % 4][1] } }))
  scene.push({ kind: 'door', id: 'door', start: { x: 560, y: 400 }, end: { x: 640, y: 400 } })
  let id = 0
  const result = generateAutomaticHeatingPlan(scene, { x: 180, y: 280 }, {
    diameterMm: 16, spacingMm: 100, connectionMode: 'zone', shareSmallRooms: true, heatSourceRoom: false,
    allowExtraCircuit: true, allowLongerCircuits: true, allowWallPassages: true, manifoldSide: 'auto'
  }, 100, () => `preferred-${id++}`, { x: 80, y: 80, width: 2216, height: 1384 })
  const manifold = result.shapes.find((shape) => shape.heating?.kind === 'manifold')!.heating!
  assert.equal(manifold.audit!.errors, 0)
  assert.equal(manifold.design!.maxCircuitLengthM, 120)
  assert.ok(result.rows.length > 1)
  assert.ok(result.rows.every((row) => row.cutM! <= 100.05))

  const session: HeatingPlanningSession = {}
  const budget: NonNullable<Parameters<typeof generateAutomaticHeatingPlan>[8]> = { routes: 600, session }
  budget.onBundleGrid = ({ coils }) => {
    session.work!.connectionRefinement ??= { key: JSON.stringify(coils.map((coil) => heatingPipeGeometry(coil).points)),
      state: {}, preferredDeadline: 0 }
  }
  const fallback = generateAutomaticHeatingPlan(scene, { x: 180, y: 280 }, {
    diameterMm: 16, spacingMm: 100, connectionMode: 'zone', shareSmallRooms: true, heatSourceRoom: false,
    allowExtraCircuit: true, allowLongerCircuits: true, allowWallPassages: true, manifoldSide: 'auto'
  }, 100, () => `fallback-${id++}`, { x: 80, y: 80, width: 2216, height: 1384 }, 0, 0, budget)
  const fallbackManifold = fallback.shapes.find((shape) => shape.heating?.kind === 'manifold')!.heating!
  assert.equal(fallbackManifold.audit!.errors, 0)
  assert.ok(fallback.rows.every((row) => row.cutM! <= 120.05))
  const usedFallback = fallback.rows.some((row) => row.cutM! > 100.05)
  assert.equal(fallbackManifold.audit!.issues.some((issue) => issue.code === 'length-fallback'), usedFallback)
})
