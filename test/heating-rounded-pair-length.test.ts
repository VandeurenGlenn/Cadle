import assert from 'node:assert/strict'
import test from 'node:test'
import type { Point } from '../src/editor/model/types.ts'
import { refineHeatingConnectionBundle, type HeatingConnectionRefinementState } from '../src/editor/heating-connection-refinement.ts'
import { checkHeatingPlan } from '../src/editor/heating-checks.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import { heatingFeedPairCoherent } from '../src/editor/heating-paired-route.ts'
import { openHeatingTurns } from '../src/editor/heating-pattern-geometry.ts'
import { createHeatingPipe, heatingPipeData } from '../src/editor/heating-pipe.ts'
import { heatingCurveWallConflict, type HeatingGrid } from '../src/editor/heating-routing.ts'

test('rounded pair prefers the first physically safe alternative within the cut limit and retains the overlong fallback', () => {
  const width = 700, height = 500, size = width * height
  const grid: HeatingGrid = { origin: { x: 0, y: 0 }, width, height, step: 1, drawingScale: 100,
    wall: new Uint8Array(size), door: new Uint8Array(size), obstacle: new Uint8Array(size),
    loopObstacle: new Uint8Array(size), room: new Int32Array(size).fill(1), rooms: [],
    index: (p) => p.x < 0 || p.y < 0 || p.x >= width || p.y >= height ? -1 : Math.round(p.y) * width + Math.round(p.x),
    point: (cell) => ({ x: cell % width, y: Math.floor(cell / width) }) }
  const coil = (id: string, coordinates: number[][]) => createHeatingPipe(id, coordinates.map(([x, y]) => ({ x, y })),
    { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true, circuitId: id, pipeRole: 'loop' })
  const coils = [
    coil('VV01', [[200, 100], [300, 100], [300, 250], [250, 250], [250, 120], [200, 120]]),
    coil('VV02', [[500, 300], [600, 300], [600, 400], [550, 400], [550, 320], [500, 320]])
  ]
  const paths = [
    [[20, 40], [20, 100], [200, 100]], [[25, 40], [25, 120], [200, 120]],
    [[20, 50], [400, 50], [400, 300], [500, 300]], [[20, 55], [390, 55], [390, 320], [500, 320]]
  ].map((route) => route.map(([x, y]) => grid.index({ x, y })))
  const flows = paths.map((cells, source) => ({ cells, source }))
  const sourceStubs = paths.map((path) => [path[0]]), targetStubs = paths.map((path) => [path.at(-1)!])
  const feed = (points: Point[], leg: number) => createHeatingPipe(`test-feed-${leg}`, openHeatingTurns(points, 6.4, 1.28),
    { ...coils[0].heating!, pipeRole: 'supply' })
  const length = (pipes: readonly ReturnType<typeof createHeatingPipe>[]) =>
    (heatingPipeGeometry(coils[0]).length + pipes.reduce((sum, pipe) => sum + heatingPipeGeometry(pipe).length, 0)) / 80 + 10
  const pause = new Error('pause after first prepared pair')
  const run = (state: HeatingConnectionRefinementState, maxCircuitLengthM: number,
    onPreparedPair: (circuit: number, feeds: readonly ReturnType<typeof createHeatingPipe>[]) => boolean) =>
    refineHeatingConnectionBundle(grid, flows, sourceStubs, targetStubs, coils,
      { diameterMm: 16, spacingMm: 150, design: { maxCircuitLengthM, allowanceM: 10 } }, 100,
      { state, fineGrid: true, sourcePosition: { x: 20, y: 42 }, sourceRadiusMm: 1500,
        permittedWallCells: new Set(), checkpoint: () => {}, onPreparedPair })

  const baseline: HeatingConnectionRefinementState = {}
  assert.throws(() => run(baseline, 300, () => { throw pause }), (error) => error === pause)
  const alternatives = baseline.priority!.feedAlternatives![0]
  assert.ok(alternatives.length > 1)
  const lengths = alternatives.map((pair) => length(pair.map(feed)))
  const firstShorter = lengths.findIndex((value) => value < lengths[0] - .01)
  assert.ok(firstShorter > 0, JSON.stringify(lengths))
  const limit = (lengths[0] + lengths[firstShorter]) / 2 - .05
  const shorter = alternatives[firstShorter].map(feed)
  assert.ok(length(shorter) <= limit + .05)
  assert.ok(heatingFeedPairCoherent(shorter, 150, 100, { x: 20, y: 42 }, 1500))
  assert.equal(checkHeatingPlan([...coils, ...shorter], [], undefined, [], { strictTubeClearance: true }).errors, 0)
  const entries = heatingPipeGeometry(coils[0]).points
  assert.ok(shorter.every((pipe, leg) => {
    const geometry = heatingPipeGeometry(pipe)
    return geometry.bends.every((bend) => bend.radiusMm >= 79.9) &&
      Math.hypot(geometry.points.at(-1)!.x - (leg ? entries.at(-1)! : entries[0]).x,
        geometry.points.at(-1)!.y - (leg ? entries.at(-1)! : entries[0]).y) < 1e-7 &&
      !heatingCurveWallConflict(grid, geometry.pieces, { allowWalls: true, permittedWallCells: new Set() })
  }))

  const state: HeatingConnectionRefinementState = {}
  let preparedLength = 0
  assert.throws(() => run(state, limit, (_, feeds) => {
    preparedLength = length(feeds)
    if (preparedLength > limit + .05) return false
    throw pause
  }), (error) => error === pause, 'a later fitting pair must be prepared instead of rejecting an overlong first pair')
  assert.ok(preparedLength <= limit + .05)
  assert.deepEqual(state.priority!.feedAlternatives![0][0], alternatives[firstShorter])
  assert.equal(state.priority!.rootDone, 0, 'a paused callback does not commit the root')
  assert.throws(() => run(state, limit, (_, feeds) => {
    assert.ok(length(feeds) <= limit + .05)
    throw pause
  }), (error) => error === pause, 'resume reports the prepared safe pair again')

  const fallback: HeatingConnectionRefinementState = {}
  let rejectedLength = 0
  const rejected = run(fallback, 20, (_, feeds) => { rejectedLength = length(feeds); return false })
  assert.ok(rejectedLength > 20.05)
  assert.equal(rejected.failures[0]?.reason, 'measured-length')
  assert.deepEqual(fallback.priority!.feedAlternatives![0][0], alternatives[0])
})
