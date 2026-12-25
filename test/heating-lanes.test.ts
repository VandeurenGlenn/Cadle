import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { generateAutomaticHeatingPlan } from '../src/editor/automatic-heating-plan.ts'
import { checkHeatingPlan } from '../src/editor/heating-checks.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import { heatingObstacleBounds } from '../src/editor/heating-openings.ts'
import { heatingPairedEntries } from '../src/editor/heating-pattern-geometry.ts'
import { heatingSchedule } from '../src/editor/heating-plan.ts'
import { buildHeatingGrid, heatingCurveWallConflict } from '../src/editor/heating-routing.ts'
import { heatingPlanningPassages } from '../src/editor/heating-wall-policy.ts'
import { translateShape } from '../src/editor/interaction/shape-transforms.ts'
import { sanitizeShapes, shapeBounds } from '../src/editor/model/model.ts'
import type { Point } from '../src/editor/model/types.ts'

const turn = (a: Point, b: Point, c: Point) => {
  const x = b.x - a.x, y = b.y - a.y, u = c.x - b.x, v = c.y - b.y
  return Math.atan2(x * v - y * u, x * u + y * v)
}

test('Cadle: twelve connected counterflow spirals with R80 wall lanes, independent of the drawing origin', () => {
  const project = JSON.parse(readFileSync(new URL('./fixtures/heating-cadle-project.json', import.meta.url), 'utf8'))
  const design = { maxCircuitLengthM: 101, allowanceM: 2, minBendRadiusMm: 80 }
  let originalRight = 0
  const cases = [{}, { dx: 73.25, dy: -31.5 }, { shift: 8 }, { widen: 8 }, { defaults: true }, { defaults: true, tighter: true }]
  for (const { dx = 0, dy = 0, shift = 0, widen = 0, defaults = false, tighter = false } of cases) {
    const scene = sanitizeShapes(project.shapes).map(s => translateShape(s, dx, dy))
    // Move just the left face of the cupboard partition and its adjoining
    // wall end. Both near spirals must expand, not merely translate.
    if (widen) for (const wall of scene) if (wall.kind === 'wall') {
      for (const p of [wall.start, wall.end]) if (Math.abs(p.x - 1539.6) < .01) p.x += widen
    }
    assert.ok(!scene.some(s => s.heating?.kind === 'pipe' || s.heating?.kind === 'manifold'))
    const source = { x: 744 + dx + shift, y: 592 + dy }
    const requested = tighter ? { ...source, y: source.y - 8 } : source
    let id = 0
    const { shapes, manifoldShiftMm } = generateAutomaticHeatingPlan(scene, requested, {
      diameterMm: 16, spacingMm: 100, edgeMm: 120, capacity: 12, design: defaults ? undefined : design, connectionMode: 'ports',
      manifoldSide: 'auto', shareSmallRooms: false, heatSourceRoom: false, autoHeatHall: true, allowWallPassages: true,
      allowExtraCircuit: false, allowLongerCircuits: false, requireSpiral: true
    }, 100, () => `lane-${id++}`, { x: 80, y: 80, width: 2216, height: 1384 }, 0, 0, { routes: 600, deadline: Date.now() + 10000 })
    const rows = heatingSchedule(shapes), pipes = shapes.filter(s => s.heating?.kind === 'pipe')
    assert.equal(rows.length, 12)
    assert.equal(pipes.length, 36)
    assert.equal(pipes.filter(p => p.heating!.pipeRole === 'loop' && p.start.x > 1220 + dx && p.start.y > 584 + dy).length, 3)
    const loops = pipes.filter(p => p.heating!.pipeRole === 'loop')
    assert.equal(loops[0].heating!.circuitId, 'VV02', 'the far side of the partition is laid first')
    for (const id of ['VV01', 'VV03']) {
      const right = loops.find(p => p.heating!.circuitId === id)!.end.x
      originalRight ||= right
      assert.ok(Math.abs(right - originalRight - dx - widen) < 1e-6)
    }
    const manifold = shapes.find(s => s.heating?.kind === 'manifold')!
    assert.deepEqual(manifold.start, source)
    assert.equal(manifoldShiftMm, tighter ? 100 : undefined)
    assert.equal(manifold.heating!.wallPassages, 1)
    assert.equal(manifold.heating!.connectionMode, 'ports')
    assert.equal(new Set(manifold.heating!.points!.map(p => `${p.x},${p.y}`)).size, 24)
    const audit = checkHeatingPlan(shapes, rows, defaults ? undefined : design, heatingObstacleBounds(scene, shapeBounds, 100), { strictTubeClearance: true })
    assert.deepEqual(audit.issues.filter(a => a.severity === 'error' || ['collision', 'continuity', 'bend'].includes(a.code)), [])
    const grid = buildHeatingGrid(scene, 100, 100, source, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
    const permittedWallCells = new Set(heatingPlanningPassages(grid, source, 100, () => {}).flatMap(p => [...p.cells]))
    for (const row of rows) {
      assert.equal(row.allowanceM, defaults ? 0 : 2)
      assert.ok(row.cutM! <= (defaults ? 100 : 101) && row.totalM <= (defaults ? 100 : 99), row.id)
      const [supply, loop, back] = ['supply', 'loop', 'return'].map(role => {
        const pipe = pipes.find(p => p.heating!.circuitId === row.id && p.heating!.pipeRole === role)!
        if (role === 'loop') assert.equal(pipe.heating!.pattern, 'spiral')
        const { bends, pieces, points } = heatingPipeGeometry(pipe)
        assert.ok(bends.every(b => b.radiusMm >= 80 - 1e-6), row.id)
        assert.equal(heatingCurveWallConflict(grid, pieces, { allowWalls: true, permittedWallCells }), undefined, row.id)
        return points
      })
      for (const [a, b] of [[supply, loop], [loop, back]]) {
        assert.ok(Math.hypot(a.at(-1)!.x - b[0].x, a.at(-1)!.y - b[0].y) < 1e-6, row.id)
        assert.ok(Math.abs(turn(a.at(-2)!, a.at(-1)!, b[1])) < 1e-6, row.id)
      }
      // A meander can have paired ends, but never winds a full turn into the centre.
      assert.ok(heatingPairedEntries(loop, 100, 100), row.id)
      let angle = 0, peak = 0
      for (let i = 1; i < loop.length - 1; i++) {
        angle += turn(loop[i - 1], loop[i], loop[i + 1])
        peak = Math.max(peak, Math.abs(angle))
      }
      assert.ok(peak >= 2 * Math.PI - 1e-6 && Math.abs(Math.abs(angle) - Math.PI) < 1e-6, row.id)
    }
  }
})
