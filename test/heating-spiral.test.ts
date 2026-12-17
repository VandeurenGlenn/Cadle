import assert from 'node:assert/strict'
import test from 'node:test'
import { rectangularHeatingField, rectangularHeatingSpiral, openHeatingTurns } from '../src/editor/heating-spiral.ts'
import { createHeatingPipe, heatingDefaults } from '../src/editor/heating-plan.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import { checkHeatingPlan } from '../src/editor/heating-checks.ts'
import { heatingEntryTangentConflict } from '../src/editor/heating-clearance.ts'
import { segmentDistance } from '../src/editor/heating-distance.ts'

test('double spirals wind inward and outward with R80 throughout, including the 100 mm centre return', () => {
  for (const scale of [50, 100] as const) for (const [width, height] of [[240, 240], [400, 320], [56, 56], [32, 80]]) {
    const factor = 100 / scale, settings = { diameterMm: 16, spacingMm: 100 }
    const raw = rectangularHeatingSpiral(width * factor, height * factor, settings, scale)!
    assert.ok(raw, `${width} × ${height} must have a valid spiral`)
    const turns = raw.slice(1, -1).map((p, i) => (p.x - raw[i].x) * (raw[i + 2].y - p.y) - (p.y - raw[i].y) * (raw[i + 2].x - p.x)).filter((turn) => Math.abs(turn) > 1e-6)
    assert.ok(turns.some((turn) => turn > 0))
    assert.ok(turns.some((turn) => turn < 0), 'the second arm must wind back out, not form a meander')
    assert.ok(turns.filter((turn, i) => i && turn * turns[i - 1] < 0).length <= 2)
    const shape = createHeatingPipe('spiral', openHeatingTurns(raw, 6.4 * factor, 1.28 * factor), {
      ...heatingDefaults('pipe', scale), ...settings, automatic: true, pattern: 'spiral', circuitId: 'VV01', pipeRole: 'loop'
    })
    const geometry = heatingPipeGeometry(shape)
    assert.ok(geometry.bends.every((bend) => bend.radiusMm >= 79.9))
    assert.equal(checkHeatingPlan([shape], []).errors, 0)
    assert.equal(Math.hypot(raw[0].x - raw.at(-1)!.x, raw[0].y - raw.at(-1)!.y), 8 * factor)
  }
})

test('a narrow double spiral shifts its return inward without leaving its field', () => {
  for (const scale of [50, 100] as const) for (const axis of ['x', 'y'] as const) {
    const factor = 100 / scale, width = (axis === 'x' ? 32 : 80) * factor, height = (axis === 'x' ? 80 : 32) * factor
    const settings = { diameterMm: 16, spacingMm: 100 }
    const field = rectangularHeatingField(width, height, settings, scale, undefined, axis)!
    assert.equal(field.pattern, 'spiral')
    const pipe = createHeatingPipe('narrow', openHeatingTurns(field.points, 6.4 * factor, 1.28 * factor),
      { ...heatingDefaults('pipe', scale), ...settings, automatic: true, circuitId: 'narrow', pipeRole: 'loop' })
    const geometry = heatingPipeGeometry(pipe)
    assert.ok(geometry.bends.every((bend) => bend.radiusMm >= 79.9))
    assert.ok(geometry.pieces.every(({ a, b }) => [a, b].every((p) =>
      p.x >= -1e-6 && p.y >= -1e-6 && p.x <= width + 1e-6 && p.y <= height + 1e-6)))
    assert.equal(checkHeatingPlan([pipe], [], undefined, [], { strictTubeClearance: true }).errors, 0)
    assert.equal(heatingEntryTangentConflict(pipe), undefined)
    let maxDistance = 0
    for (let x = 0; x <= width; x += factor) for (let y = 0; y <= height; y += factor)
      maxDistance = Math.max(maxDistance, Math.min(...geometry.pieces.map((piece) => segmentDistance({ x, y }, piece.a, piece.b))))
    assert.ok(maxDistance * scale / 8 < 80, 'sample the entire field, including the widened centre turn')
  }
  assert.equal(rectangularHeatingSpiral(32, 80,
    { diameterMm: 16, spacingMm: 100, design: { minBendRadiusMm: 100 } }, 100, undefined, 'x'), null)
})

test('rejects space that cannot contain a spiral and honours interruption inside contour construction', () => {
  assert.equal(rectangularHeatingSpiral(4, 4, { diameterMm: 16, spacingMm: 100 }, 100), null)
  const cancelled = new Error('stop spiral')
  let calls = 0
  assert.throws(() => rectangularHeatingSpiral(401, 321, { diameterMm: 16, spacingMm: 100 }, 100,
    () => { if (++calls === 3) throw cancelled }), (error) => error === cancelled)
})
