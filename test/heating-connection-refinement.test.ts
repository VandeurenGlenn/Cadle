import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import type { Point, RectShape } from '../src/editor/model/types.ts'
import { buildHeatingGrid, heatingCurveWallConflict, heatingSourceRoom, type HeatingGrid } from '../src/editor/heating-routing.ts'
import { generateAutomaticHeatingPlan } from '../src/editor/automatic-heating-plan.ts'
import { sanitizeShapes, shapeBounds } from '../src/editor/model/model.ts'
import { heatingObstacleBounds } from '../src/editor/heating-openings.ts'
import { heatingFallbackPassage, heatingPlanningPassages } from '../src/editor/heating-wall-policy.ts'
import { refineHeatingConnectionBundle, type HeatingConnectionRefinementState } from '../src/editor/heating-connection-refinement.ts'
import { routeHeatingBundle } from '../src/editor/heating-bundle.ts'
import { createHeatingPipe, heatingPipeData } from '../src/editor/heating-pipe.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import { heatingPointClearance } from '../src/editor/heating-clearance.ts'
import { heatingDefaults, heatingSchedule, sanitizeHeating } from '../src/editor/heating-plan.ts'
import { alignHeatingFlowLegs, alignHeatingFlowTrunk, openHeatingFlowTerminal, roundHeatingFlowInlet, shiftHeatingSourceElbow, smoothHeatingFlowLanes, straightenHeatingLead } from '../src/editor/heating-flow-lanes.ts'
import { checkHeatingPlan } from '../src/editor/heating-checks.ts'
import { sharedHeatingBridgeLayouts, sharedHeatingSourceElbows, shiftHeatingCorridorPair, spaceHeatingBridgeTail } from '../src/editor/heating-shared-bridge.ts'
import { selectHeatingLanePairs } from '../src/editor/heating-lane-selection.ts'

test('short bridge tails are skipped without interrupting connection refinement', () => {
  for (let length = 0; length < 9; length++) {
    const points = Array.from({ length }, (_, x) => ({ x, y: 0 }))
    assert.deepEqual([...spaceHeatingBridgeTail(points, 1)], [])
  }
})

test('two conflicting circuit pairs can move together while a clear circuit stays put', () => {
  const choices = selectHeatingLanePairs([[[0, 0], [1, 1]], [[0, 0], [1, 1]], [[0, 0], [1, 1]]],
    (i, a, j, b) => i < 2 && j < 2 && (!a[0] || !b[0]))
  assert.deepEqual(choices, [[1, 1], [1, 1], [0, 0]])
})

test('three tight pairs can move together when only the joint change clears the crossing', () => {
  const values: [number, number][] = [[0, 0], [1, 1]]
  const choices = selectHeatingLanePairs([values, values, values], (i, a, j, b) =>
    i < 2 && j < 2 ? !a[0] || !b[0] : a[0] !== b[0])
  assert.deepEqual(choices, [[1, 1], [1, 1], [1, 1]])
})

test('a paired corridor can move along its whole route without changing the coil entries', () => {
  const routes = [
    [[816.72, 558], [816.72, 512.72], [1209.28, 512.72], [1209.28, 608.754], [1211.28, 612.686], [1211.28, 668.72], [1231.28, 668.72], [1231.28, 856.19], [1235.28, 862.45], [1235.28, 870.72], [1609, 870.72], [1609, 855.32]],
    [[818, 558], [818, 514], [1208, 514], [1208, 610.034], [1210, 613.966], [1210, 670], [1230, 670], [1230, 857.47], [1234, 863.73], [1234, 872], [1621, 872], [1621, 855.32]],
    [[818.72, 558], [818.72, 514.72], [1207.28, 514.72], [1207.28, 610.754], [1209.28, 614.686], [1209.28, 670.72], [1229.28, 670.72], [1229.28, 858.19], [1233.28, 864.45], [1233.28, 872.72], [1823, 872.72], [1823, 883.32]],
    [[820, 558], [820, 516], [1206, 516], [1206, 612.034], [1208, 615.966], [1208, 672], [1228, 672], [1228, 859.47], [1232, 865.73], [1232, 874], [1811, 874], [1811, 895.32]]
  ].map((route) => route.map(([x, y]) => ({ x, y })))
  const pipes = (paths: Point[][]) => paths.map((path, i) => createHeatingPipe(`corridor-${i}`, path,
    { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true,
      bendRadiusMm: 80, circuitId: `VV0${(i >> 1) + 1}`, pipeRole: 'supply' }))
  const audit = (paths: Point[][]) => checkHeatingPlan(pipes(paths), [], undefined, [], { strictTubeClearance: true }).errors
  assert.ok(audit(routes) > 0)
  const adjusted = [...shiftHeatingCorridorPair(routes.slice(2), 1.28)].find((pair) => {
    const all = [...routes.slice(0, 2), ...pair]
    return !audit(all) && pipes(pair).every((pipe) => heatingPipeGeometry(pipe).bends.every((bend) => bend.radiusMm >= 79.9))
  })
  assert.ok(adjusted)
  assert.deepEqual(adjusted.map((path) => path.at(-1)), routes.slice(2).map((path) => path.at(-1)))
  assert.deepEqual([...shiftHeatingCorridorPair([routes[2], routes[3].slice(0, 3)], 1.28)], [])

  const coils = [
    [[1609, 855.32], [1609, 820], [1580, 820], [1580, 800], [1650, 800], [1650, 820], [1621, 820], [1621, 855.32]],
    [[1823, 883.32], [1823, 920], [1850, 920], [1850, 940], [1780, 940], [1780, 920], [1811, 920], [1811, 895.32]]
  ].map((route, i) => createHeatingPipe(`corridor-coil-${i}`, route.map(([x, y]) => ({ x, y })),
    { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true,
      bendRadiusMm: 80, circuitId: `VV0${i + 1}`, pipeRole: 'loop' }))
  const width = 1300, height = 600, size = width * height, origin = { x: 700, y: 450 }
  const grid: HeatingGrid = { drawingScale: 100, origin, width, height, step: 1, wall: new Uint8Array(size),
    door: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size),
    room: new Int32Array(size).fill(1), rooms: [],
    point: (cell) => ({ x: origin.x + cell % width, y: origin.y + Math.floor(cell / width) }),
    index: (point) => Math.round(point.y - origin.y) * width + Math.round(point.x - origin.x) }
  const paths = routes.map((route) => route.map(grid.index)), sources = paths.map((_, i) => i)
  const root = { paths, points: routes, sources, bendRadiusMm: sources.map(() => 80), refined: [0, 1], failures: [] }
  const state: HeatingConnectionRefinementState = { ...structuredClone(root), priority: {
    rootDone: 2, rootPolicy: 'paired-corridors-v3', root, bridgeSeed: null, laneSeed: null,
    seedPolicy: 'native-room-local-order-v17', seeded: false,
    seed: { order: [0, 1], next: 1, routes: root, transitOrderChecked: true },
    pendingSeeds: [], triedSeeds: [], queue: [], seen: [], expanded: 0
  } }
  const accepted = new Error('corridor accepted')
  assert.throws(() => refineHeatingConnectionBundle(grid, paths.map((cells, source) => ({ cells, source })),
    paths.map((path) => path.slice(0, 2)), paths.map((path) => [path.at(-1)!]), coils,
    { diameterMm: 16, spacingMm: 150 }, 100, { state, fineGrid: true, sourcePosition: { x: 744, y: 592 },
      sourceRadiusMm: 1500, permittedWallCells: new Set(), checkpoint: () => {},
      onProgress: () => { if (state.refined?.includes(2) && state.refined.includes(3)) throw accepted } }),
  (error) => error === accepted)
  assert.deepEqual(state.points!.slice(2).map((path) => path.at(-1)), routes.slice(2).map((path) => path.at(-1)))
  assert.notDeepEqual(state.points!.slice(2), routes.slice(2))
  assert.equal(checkHeatingPlan([...coils, ...pipes(state.points!)], [], undefined, [], { strictTubeClearance: true }).errors, 0)
})

test('a short terminal can round at R80 by moving its cross-run and door lane', () => {
  const route = [[80, 60], [80, 44], [344, 44], [344, 67], [316, 67], [316, 70]]
    .map(([x, y]) => ({ x, y }))
  const variants = [...openHeatingFlowTerminal(route, 6.4, .8)]
  assert.ok(variants.some((points) => {
    const pipe = createHeatingPipe('terminal', points, { ...heatingPipeData(100), automatic: true })
    const geometry = heatingPipeGeometry(pipe)
    return points[1].y === 40.8 && points[2].y === 40.8 && points.at(-2)?.x === 316 &&
      points.at(-1)?.y === 70 && geometry.bends.every((bend) => bend.radiusMm >= 79.9)
  }))
})

test('a shared bridge keeps three pairs ordered on both sides of the doorway', () => {
  const routes = [0, 1, 2, 3, 4, 5].map((i) => [
    [10 + i, 70], [10 + i, 40 + i], [140 - i, 40 + i], [140 - i, 95 + i],
    [160 - i, 95 + i], [160 - i, 160 + (i === 2 ? 3 : i === 3 ? 2 : i) * 4],
    [182 + i, 190 + i], [182 + i, 210]
  ].map(([x, y]) => ({ x, y })))
  assert.equal([...sharedHeatingBridgeLayouts(routes, 6, .8, 1.28, () => false)].length, 0)
  const [bridge] = sharedHeatingBridgeLayouts(routes, 6, .8, 1.28, (a, b) => a !== b)
  assert.deepEqual(bridge.order, [0, 1, 3, 2, 4, 5])
  const [layout] = bridge.layouts
  for (const [i, points] of layout.entries()) {
    assert.deepEqual(points.slice(-2), routes[bridge.order[i]].slice(-2))
    if (i) {
      assert.ok(points[0].x > layout[i - 1][0].x)
      assert.ok(points[4].x < layout[i - 1][4].x)
      assert.ok(points[4].y > layout[i - 1][4].y)
    }
  }
})

test('a shared bridge resolves two crossing pairs with physical clearance and R80 bends', () => {
  const routes = [0, 1, 2, 3].map((i) => [
    [10 + i, 70], [10 + i, 40 + i], [140 - i, 40 + i], [140 - i, 95 + i],
    [160 - i, 95 + i], [160 - i, 160 + i * 4], [220 - i * 10, 160 + i * 4], [220 - i * 10, 210]
  ].map(([x, y]) => ({ x, y })))
  const pipes = (points: Point[][], order: number[]) => points.map((path, i) => createHeatingPipe(`bridge-${i}`, path,
    { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true, bendRadiusMm: 80,
      circuitId: `VV0${(order[i] >> 1) + 1}`, pipeRole: 'supply' }))
  assert.ok(checkHeatingPlan(pipes(routes, [0, 1, 2, 3]), [], undefined, [], { strictTubeClearance: true }).errors > 0)
  const [bridge] = sharedHeatingBridgeLayouts(routes, 6.4, .8, 1.28, (a, b) => a !== b)
  assert.ok(bridge)
  const valid = [...bridge.layouts].some((layout) => {
    const candidates = pipes(layout, bridge.order)
    return layout.every((points, i) => JSON.stringify(points.slice(-2)) === JSON.stringify(routes[bridge.order[i]].slice(-2))) &&
      candidates.every((pipe) => heatingPipeGeometry(pipe).bends.every((bend) => bend.radiusMm >= 79.9)) &&
      !checkHeatingPlan(candidates, [], undefined, [], { strictTubeClearance: true }).errors
  })
  assert.ok(valid, 'both pairs must fit without reducing the bend radius or crossing')
})

test('a shared bridge can repair only the conflicting pairs when a wider ribbon hits an obstacle', () => {
  const routes = Array.from({ length: 6 }, (_, i) => [
    [10 + i, 70], [10 + i, 40 + i], [140 - i, 40 + i], [140 - i, 95 + i],
    [160 - i, 95 + i], [160 - i, 160 + i * 4], [280 - i * 20, 160 + i * 4], [280 - i * 20, 210]
  ].map(([x, y]) => ({ x, y })))
  const coils = Array.from({ length: 3 }, (_, i) => createHeatingPipe(`subset-coil-${i}`, [
    { x: 280 - i * 40, y: 210 }, { x: 280 - i * 40, y: 245 },
    { x: 260 - i * 40, y: 245 }, { x: 260 - i * 40, y: 210 }
  ], { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true,
    circuitId: `VV0${i + 1}`, pipeRole: 'loop' }))
  const obstacle = { x: 11.8, y: 68, width: 10, height: 4 }
  const valid = (layout: Point[][], order: number[]) => {
    const feeds = layout.map((points, i) => createHeatingPipe(`subset-feed-${order[i]}`, points,
      { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true, bendRadiusMm: 80,
        circuitId: `VV0${(order[i] >> 1) + 1}`, pipeRole: 'supply' }))
    return feeds.every((feed) => heatingPipeGeometry(feed).bends.every((bend) => bend.radiusMm >= 79.9)) &&
      !checkHeatingPlan([...coils, ...feeds], [], undefined, [obstacle], { strictTubeClearance: true }).errors
  }
  const groups = [...sharedHeatingBridgeLayouts(routes, 6.4, .8, 1.28, (a, b) => a < 2 && b < 2)]
  assert.equal(groups.length, 2)
  assert.equal(groups[0].order.length, 6)
  assert.ok(![...groups[0].layouts].some((layout) => valid(layout, groups[0].order)))
  assert.deepEqual(new Set(groups[1].order), new Set([0, 1, 2, 3]))
  assert.ok([...groups[1].layouts].some((layout) => valid(layout, groups[1].order)))

  const width = 400, height = 400, step = .8, size = width * height
  const grid: HeatingGrid = { drawingScale: 100, origin: { x: 0, y: 0 }, width, height, step, wall: new Uint8Array(size),
    door: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size), room: new Int32Array(size).fill(1), rooms: [],
    point: (cell) => ({ x: cell % width * step, y: Math.floor(cell / width) * step }),
    index: (point) => Math.round(point.y / step) * width + Math.round(point.x / step) }
  const paths = routes.map((route) => route.map(grid.index)), sources = paths.map((_, i) => i)
  const root = { paths, points: routes, sources, bendRadiusMm: sources.map(() => 80), refined: [], failures: [] }
  const state: HeatingConnectionRefinementState = { ...structuredClone(root), priority: {
    rootDone: 3, rootPolicy: 'paired-corridors-v3', root, queue: [], seen: [], expanded: 0
  } }
  const pause = new Error('bridge seed examined')
  assert.throws(() => refineHeatingConnectionBundle(grid, paths.map((cells, source) => ({ source, cells })),
    paths.map((path) => path.slice(0, 2)), paths.map((path) => [path.at(-1)!]), coils,
    { diameterMm: 16, spacingMm: 150 }, 100, { state, fineGrid: true, sourcePosition: { x: 10, y: 70 },
      sourceRadiusMm: 1500, obstacles: [obstacle], permittedWallCells: new Set(),
      checkpoint: () => { if (state.priority?.bridgeSeed !== undefined) throw pause } }), (error) => error === pause)
  assert.deepEqual(new Set(state.priority!.bridgeSeed!.order), new Set([0, 1]))
  const seed = state.priority!.bridgeSeed!.routes
  assert.ok(valid([0, 1, 2, 3].map((goal) => seed.points[goal]), [0, 1, 2, 3]))
  assert.ok(!valid(seed.points, sources), 'the seed must not be mistaken for a complete solution')

  const many = Array.from({ length: 12 }, (_, i) => routes[i % routes.length])
  const subset = [...sharedHeatingBridgeLayouts(many, 6.4, .8, 1.28, (a, b) => a === 0 && b === 1)]
  assert.deepEqual(subset.map(({ order }) => new Set(order)), [new Set([0, 1, 2, 3])])
})

test('the physical refiner uses a shared bridge for two complete circuits', () => {
  const routes = [0, 1, 2, 3].map((i) => [
    [10 + i, 70], [10 + i, 40 + i], [140 - i, 40 + i], [140 - i, 95 + i],
    [160 - i, 95 + i], [160 - i, 160 + i * 4], [280 - i * 20, 160 + i * 4], [280 - i * 20, 210]
  ].map(([x, y]) => ({ x, y })))
  const width = 400, height = 400, step = .8, size = width * height
  const grid: HeatingGrid = { drawingScale: 100, origin: { x: 0, y: 0 }, width, height, step, wall: new Uint8Array(size),
    door: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size), room: new Int32Array(size).fill(1), rooms: [],
    point: (cell) => ({ x: cell % width * step, y: Math.floor(cell / width) * step }),
    index: (point) => Math.round(point.y / step) * width + Math.round(point.x / step) }
  const coils = [0, 1].map((i) => createHeatingPipe(`bridge-coil-${i}`, [
    { x: 280 - i * 40, y: 210 }, { x: 280 - i * 40, y: 245 },
    { x: 260 - i * 40, y: 245 }, { x: 260 - i * 40, y: 210 }
  ], { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true, circuitId: `VV0${i + 1}`, pipeRole: 'loop' }))
  const paths = routes.map((route) => route.map(grid.index)), sources = [0, 1, 2, 3]
  const root = { paths, points: routes, sources, bendRadiusMm: [80, 80, 80, 80], refined: [], failures: [] }
  const state: HeatingConnectionRefinementState = { ...root, priority: {
    rootDone: 2, rootPolicy: 'paired-corridors-v3', root, queue: [], seen: [], expanded: 0
  } }
  const feeds = (points: Point[][]) => points.map((path, goal) => createHeatingPipe(`bridge-feed-${goal}`, path,
    { ...heatingPipeData(100), diameterMm: 16, spacingMm: 150, automatic: true,
      circuitId: coils[goal >> 1].heating!.circuitId, pipeRole: 'supply' }))
  assert.ok(checkHeatingPlan([...coils, ...feeds(routes)], [], undefined, [], { strictTubeClearance: true }).errors > 0)
  const deadline = Date.now() + 1500
  const result = refineHeatingConnectionBundle(grid, paths.map((cells, source) => ({ source, cells })),
    paths.map((path) => path.slice(0, 2)), paths.map((path) => [path.at(-1)!]), coils,
    { diameterMm: 16, spacingMm: 150 }, 100, { state, fineGrid: true, sourcePosition: { x: 10, y: 70 },
      sourceRadiusMm: 1500, permittedWallCells: new Set(),
      checkpoint: () => assert.ok(Date.now() < deadline, 'repair must avoid an exhaustive individual route search') })
  assert.equal(result.refined.length, 4)
  assert.equal(checkHeatingPlan([...coils, ...feeds(result.points)], [], undefined, [], { strictTubeClearance: true }).errors, 0)
  result.points.forEach((points, goal) => assert.deepEqual(points.at(-1), routes[goal].at(-1)))
})

test('a source elbow can change lanes without moving the coil approach', () => {
  const route = [[20, 70], [20, 44], [180, 44], [182, 38], [188, 38], [188, 30]]
    .map(([x, y]) => ({ x, y }))
  const variants = [...shiftHeatingSourceElbow(route, 6.4, .8)]
  assert.ok(variants.some((points) => points[0].x < 20 && points[1].y !== 44))
  assert.ok(variants.every((points) => JSON.stringify(points.slice(3)) === JSON.stringify(route.slice(3))))
})

test('four interleaved source elbows are nested together without crossing their trunks', () => {
  const coordinates = [
    [[830.08, 548], [830.08, 535.2, 100], [1110.08, 535.2, 100], [1110.08, 805.6]],
    [[831.68, 548], [831.68, 536.8, 80], [1108.48, 536.8, 80], [1108.48, 804]],
    [[834.72, 550.24], [834.72, 538.24, 80], [1105.92, 538.24, 80], [1105.92, 739.84]],
    [[833.12, 550.24], [833.12, 536.64, 100], [1107.52, 536.64, 100], [1107.52, 741.44]]
  ]
  const routes = coordinates.map((route) => route.map(([x, y, bendRadiusMm]) =>
    ({ x, y, ...(bendRadiusMm ? { bendRadiusMm } : {}) })))
  const pipes = (vertices: Point[][]) => vertices.map((points, goal) => createHeatingPipe(`fan-${goal}`, points,
    { ...heatingPipeData(100), diameterMm: 16, spacingMm: 100, automatic: true, bendRadiusMm: 80,
      circuitId: `VV0${(goal >> 1) + 1}`, pipeRole: 'supply' }))
  const audit = (vertices: Point[][]) => checkHeatingPlan(pipes(vertices), [], undefined, [], { strictTubeClearance: true })
  assert.ok(audit(routes).errors)
  const variants = [...sharedHeatingSourceElbows(routes, [0, 1, 2, 3], 6.4, .8, 1.28, 100)]
  const repaired = variants.find((candidate) => candidate.every((points) =>
    Math.hypot(points[0].x - 744, points[0].y - 592) <= 100) &&
    pipes(candidate).every((pipe) => heatingPipeGeometry(pipe).bends.every((bend) => bend.radiusMm >= 79.9)) &&
    !audit(candidate).errors)
  assert.ok(repaired)
  repaired.forEach((points, goal) => assert.equal(points.at(-1)!.y, routes[goal].at(-1)!.y))
  const reversed = structuredClone(routes)
  reversed[2][2].x = reversed[2][3].x = 1112
  assert.equal([...sharedHeatingSourceElbows(reversed, [0, 1, 2, 3], 6.4, .8, 1.28, 100)].length, 0)
})

test('the supplied lower-left project has a complete circuit with a strict physical audit', () => {
  const project = JSON.parse(readFileSync(new URL('./fixtures/heating-cadle-project.json', import.meta.url), 'utf8'))
  const scene = sanitizeShapes(project.shapes), source = { x: 744, y: 592 }
  const settings = { connectionMode: 'zone' as const, diameterMm: 16, spacingMm: 100, capacity: 4, heatSourceRoom: false,
    excludedRoomKeys: ['region-2', 'region-3', 'region-6', 'region-7'] }
  let id = 0
  const result = generateAutomaticHeatingPlan(scene, source, settings, project.drawingScale, () => `fan-real-${id++}`,
    { x: 80, y: 80, width: project.worldWidth - 160, height: project.worldHeight - 160 }, 0, 0,
    { routes: 600, deadline: Date.now() + 60000 })
  const floor = buildHeatingGrid(scene, project.drawingScale, 100, source, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const sourceRoom = heatingSourceRoom(floor, source)!.id
  const allowed = new Set(heatingPlanningPassages(floor, source, 100, () => {}).flatMap((passage) => [...passage.cells]))
  const pipes = result.shapes.filter((shape) => shape.heating?.kind === 'pipe')
  const audit = checkHeatingPlan(result.shapes, result.rows, undefined, heatingObstacleBounds(scene, shapeBounds, project.drawingScale),
    { strictTubeClearance: true })
  assert.equal(audit.errors, 0, JSON.stringify(audit.issues))
  assert.equal(result.rows.length, 1)
  for (const row of result.rows) {
    assert.ok(row.cutM! <= 100.05)
    assert.deepEqual(pipes.filter((pipe) => pipe.heating!.circuitId === row.id)
      .map((pipe) => pipe.heating!.pipeRole).sort(), ['loop', 'return', 'supply'])
  }
  for (const pipe of pipes) {
    const geometry = heatingPipeGeometry(pipe)
    assert.ok(geometry.bends.every((bend) => bend.radiusMm >= 79.9))
    assert.equal(heatingCurveWallConflict(floor, geometry.pieces, { allowWalls: true, permittedWallCells: allowed }), undefined)
    if (pipe.heating!.pipeRole === 'loop') continue
    const end = pipe.heating!.pipeRole === 'return' ? geometry.points.at(-1)! : geometry.points[0]
    assert.equal(floor.room[floor.index(end)], sourceRoom)
    assert.ok(Math.hypot(end.x - source.x, end.y - source.y) * project.drawingScale / 8 <= 1250)
  }
})

test('a physically valid retained wall passage keeps one marker on repeated reflow', () => {
  const project = JSON.parse(readFileSync(new URL('./fixtures/heating-cadle-project.json', import.meta.url), 'utf8'))
  const scene = sanitizeShapes(project.shapes), source = { x: 744, y: 592 }
  const settings = { connectionMode: 'zone' as const, diameterMm: 16, spacingMm: 100, capacity: 4, heatSourceRoom: false,
    excludedRoomKeys: ['region-2', 'region-3', 'region-6', 'region-7'] }
  const data = { ...heatingPipeData(100), automatic: true, diameterMm: 16, spacingMm: 100, bendRadiusMm: 80,
    circuitId: 'VV01', roomKey: 'region-9', roomName: 'Ruimte 9', pattern: 'spiral' as const }
  const pipes = [
    createHeatingPipe('passage-loop', [{ x: 740, y: 640 }, { x: 740, y: 700 }, { x: 700, y: 700 },
      { x: 700, y: 716 }, { x: 748, y: 716 }, { x: 748, y: 640 }], { ...data, pipeRole: 'loop' }),
    createHeatingPipe('passage-supply', [{ x: 740, y: 600 }, { x: 740, y: 640 }], { ...data, pipeRole: 'supply' }),
    createHeatingPipe('passage-return', [{ x: 748, y: 640 }, { x: 748, y: 600 }], { ...data, pipeRole: 'return' })
  ]
  const owner: RectShape = { id: 'passage-owner', kind: 'rect', start: source, end: { x: 756, y: 604 },
    heating: { ...heatingDefaults('manifold', 100), ...settings, automatic: true, connectionZoneRadiusMm: 1250,
      rows: heatingSchedule(pipes), activeCircuitIds: ['VV01'] } }
  const floor = buildHeatingGrid(scene, 100, 100, source, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const allowed = heatingFallbackPassage(floor, source, { x: 740, y: 640 }, 100, { allowSource: true, sourceOnly: true })!.cells
  const obstacles = heatingObstacleBounds(scene, shapeBounds, 100)
  assert.equal(checkHeatingPlan([owner, ...pipes], owner.heating!.rows!, undefined, obstacles, { strictTubeClearance: true }).errors, 0)
  for (const pipe of pipes) {
    const geometry = heatingPipeGeometry(pipe)
    assert.ok(geometry.bends.every((bend) => bend.radiusMm >= 79.9))
    assert.equal(heatingCurveWallConflict(floor, geometry.pieces, { allowWalls: true, permittedWallCells: allowed }), undefined)
  }
  let id = 0, manifold = owner
  for (let pass = 0; pass < 2; pass++) {
    const result = generateAutomaticHeatingPlan(scene, source, settings, 100, () => `retained-passage-${id++}`,
      { x: 80, y: 80, width: project.worldWidth - 160, height: project.worldHeight - 160 }, 0, 0,
      { routes: 1, preserved: pipes, existingManifold: manifold, deadline: Date.now() + 15000 })
    manifold = result.shapes.find((shape) => shape.heating?.kind === 'manifold')!
    assert.equal(manifold.heating!.audit!.errors, 0)
    assert.ok(manifold.heating!.audit!.issues.some((issue) => issue.code === 'coverage' && issue.severity === 'review'))
    assert.equal(result.wallCrossings, 1)
    assert.equal(result.shapes.filter((shape) => shape.generationKey?.startsWith('heating-penetration:')).length, 1)
  }
})

test('straightening removes a small excursion and aligns a long lead while keeping its ends', () => {
  const asPoints = (xy: number[][]) => xy.map(([x, y]) => ({ x, y }))
  const jog = asPoints([[0, 0], [20, 0], [30, 3], [50, 3], [60, 0], [80, 0], [80, 20]])
  assert.deepEqual([...straightenHeatingLead(jog, 6.4)][0], asPoints([[0, 0], [80, 0], [80, 20]]))
  assert.deepEqual([...straightenHeatingLead(jog, 2)], [])
  const slanted = asPoints([[0, 0], [0, 20], [90, 20.5], [90, 40]])
  const [aligned] = straightenHeatingLead(slanted, 6.4)
  assert.deepEqual(aligned, asPoints([[0, 0], [0, 20], [90, 20], [90, 40]]))
})

test('two short raster jogs become an R80 inlet without changing the terminal tangent', () => {
  const route = [{ x: 0, y: 0 }, { x: 0, y: 60 }, { x: 1.6, y: 60 },
    { x: 1.6, y: 71.2 }, { x: 15.2, y: 71.2 }, { x: 15.2, y: 75 }]
  const variants = [...roundHeatingFlowInlet(smoothHeatingFlowLanes(route, 6.4, 0), 6.4)]
  assert.ok(variants.some((points) => {
    const pipe = createHeatingPipe('inlet', points, { ...heatingPipeData(100), automatic: true, circuitId: 'VV02', bendRadiusMm: 80 })
    const geometry = heatingPipeGeometry(pipe)
    return geometry.bends.length === 2 && geometry.bends.every((bend) => bend.radiusMm >= 79.9) &&
      geometry.points.at(-2)?.x === 15.2 && geometry.points.at(-2)!.y < 75 &&
      geometry.points.at(-1)?.y === 75
  }))
})

test('overlapping loose source lanes are repaired locally without rerouting valid room approaches', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/heating-loose-source-tails.json', import.meta.url), 'utf8')) as {
    source: Point; scale: number; coils: RectShape[]; points: Point[][]; radii: number[] }
  const width = 800, height = 500, step = 1.6, size = width * height
  const grid: HeatingGrid = { drawingScale: 100, origin: { x: 600, y: 200 }, width, height, step,
    wall: new Uint8Array(size), door: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size),
    room: new Int32Array(size).fill(2), rooms: [],
    point: (cell) => ({ x: 600 + cell % width * step, y: 200 + Math.floor(cell / width) * step }),
    index: (p) => Math.round((p.y - 200) / step) * width + Math.round((p.x - 600) / step) }
  for (let cell = 0; cell < size; cell++) {
    const p = grid.point(cell)
    if (p.x >= 624.8 && p.x <= 863.2 && p.y >= 548.8 && p.y <= 619.2) grid.room[cell] = 1
  }
  const feed = (points: Point[], goal: number) => createHeatingPipe(`test-feed-${goal}`, points,
    { ...fixture.coils[goal >> 1].heating!, bendRadiusMm: fixture.radii[goal], pipeRole: 'supply' })
  assert.equal(checkHeatingPlan([...fixture.coils, ...fixture.points.map(feed)], [], { maxCircuitLengthM: 120 }).errors, 1)
  const paths = fixture.points.map((points) => points.map(grid.index)), sources = paths.map((_, i) => i)
  const count = fixture.coils.length, accepted = sources.slice(0, -2)
  const root = { paths, points: fixture.points, sources, bendRadiusMm: fixture.radii, refined: [], failures: [] }
  const state: HeatingConnectionRefinementState = { ...root, points: structuredClone(fixture.points), paths: structuredClone(paths),
    sources: [...sources], bendRadiusMm: [...fixture.radii], refined: [], failures: [],
    warmPairs: fixture.coils.map((coil, index) => ({ coilKey: JSON.stringify(heatingPipeGeometry(coil).points),
      points: fixture.points.slice(index * 2, index * 2 + 2), bendRadiusMm: fixture.radii.slice(index * 2, index * 2 + 2) })),
    priority: { rootDone: 0, root, queue: [], seen: [], expanded: 0,
    seedPolicy: 'native-room-local-order-v17', pendingSeeds: [], triedSeeds: [],
    seed: { order: fixture.coils.map((_, i) => i), next: count - 1, routes: { ...root, refined: accepted } } } }
  const stubs = paths.map((path) => [path[0], path[0] - width]), targetStubs = paths.map((path) => [path.at(-1)!])
  const deadline = Date.now() + 5000
  const result = refineHeatingConnectionBundle(grid, paths.map((cells, source) => ({ cells, source })), stubs, targetStubs,
    fixture.coils, { diameterMm: 16, spacingMm: 100, design: { maxCircuitLengthM: 120 } }, 100,
    { fineGrid: true, state, sourcePosition: fixture.source, permittedWallCells: new Set(),
      checkpoint() { assert.ok(Date.now() < deadline, 'local lane repair must not start an expensive route search') } })
  assert.equal(result.refined.length, count * 2, JSON.stringify(result.failures))
  assert.equal(state.routeAttempts ?? 0, 0)
  assert.equal(state.priority!.rootDone, count, 'unchanged room approaches are audited and reused')
  assert.equal(checkHeatingPlan([...fixture.coils, ...result.points.map(feed)], [], { maxCircuitLengthM: 120 }).errors, 0)
  assert.ok(result.points.some((points, goal) => JSON.stringify(points[0]) !== JSON.stringify(fixture.points[goal][0])))
  for (const goal of sources) {
    assert.deepEqual(result.points[goal].slice(2), fixture.points[goal].slice(2), 'every room approach and later bend stays intact')
    assert.equal(grid.room[grid.index(result.points[goal][0])], 1, 'the free end remains inside the source room')
    assert.ok(heatingPipeGeometry(feed(result.points[goal], goal)).bends.every((bend) => bend.radiusMm >= 79.9))
  }
  const automatic: HeatingConnectionRefinementState = {
    ...root, priority: { rootDone: count, rootPolicy: 'paired-corridors-v3', root, laneSeed: null, bridgeSeed: null,
      queue: [], seen: [], expanded: 0 }
  }
  const pause = new Error('inspect automatic prefix')
  assert.throws(() => refineHeatingConnectionBundle(grid, paths.map((cells, source) => ({ cells, source })), stubs, targetStubs,
    fixture.coils, { diameterMm: 16, spacingMm: 100, design: { maxCircuitLengthM: 120 } }, 100,
    { fineGrid: true, state: automatic, sourcePosition: fixture.source, permittedWallCells: new Set(),
      checkpoint() { if (automatic.priority?.seed) throw pause } }), (error) => error === pause)
  const prefix = automatic.priority!.seed!
  assert.equal(prefix.strategy, 'retained-layout-prefix')
  assert.ok(prefix.next > 0, 'safe independent pairs are retained without manually choosing an order')
  const retained = prefix.order.slice(0, prefix.next).flatMap((circle) => [circle * 2, circle * 2 + 1])
  assert.equal(checkHeatingPlan([...fixture.coils, ...retained.map((goal) => feed(prefix.routes.points[goal], goal))],
    [], { maxCircuitLengthM: 120 }, [], { strictTubeClearance: true }).errors, 0)
})

test('rounded connections meet fractional coil endpoints exactly and keep their physical R80 clearance', () => {
  const width = 200, height = 200, step = 1.6, size = width * height
  const grid: HeatingGrid = { drawingScale: 100, origin: { x: 400, y: 400 }, step, width, height,
    wall: new Uint8Array(size), door: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size),
    room: new Int32Array(size).fill(1), rooms: [], point: (i) => ({ x: 400 + i % width * step, y: 400 + Math.floor(i / width) * step }),
    index: (p) => Math.round((p.y - 400) / step) * width + Math.round((p.x - 400) / step) }
  const settings = { diameterMm: 16, spacingMm: 100 }
  const points = [[600.8, 500.8], [700.8, 500.8], [700.8, 650.8], [600.8, 650.8], [600.8, 630.8], [680.8, 630.8], [680.8, 520.8], [600.8, 520.8]]
    .map(([x, y]) => ({ x, y }))
  const coil = createHeatingPipe('coil', points, { ...heatingPipeData(100), ...settings, automatic: true, circuitId: 'VV01', pipeRole: 'loop' })
  const sourceStubs = [550, 570].map((y) => { const root = grid.index({ x: 440, y }); return Array.from({ length: 5 }, (_, i) => root + i) })
  const targetStubs = [points[0], points.at(-1)!].map((p) => { const cell = grid.index(p); return [cell, cell - 1] })
  const free = heatingPointClearance([coil], 16, 100, { joints: new Map([[coil.id, [points[0], points.at(-1)!]]]) })
  const blocked = Uint8Array.from(grid.wall, (_, cell) => free(grid.point(cell)) ? 0 : 1)
  for (const stub of [...sourceStubs, ...targetStubs]) for (const cell of stub.slice(0, -1)) blocked[cell] = 1
  const flow = routeHeatingBundle(grid, sourceStubs.map((s) => s.at(-1)!), targetStubs.map((s) => s.at(-1)!), blocked, {})!
  assert.ok(flow)
  const refined = refineHeatingConnectionBundle(grid, flow, sourceStubs, targetStubs, [coil], settings, 100, { permittedWallCells: new Set() })
  assert.equal(refined.refined.length, 2, JSON.stringify(refined.failures))
  for (let goal = 0; goal < 2; goal++) {
    const stub = sourceStubs[refined.sources[goal]], port = grid.point(stub[0]), departure = grid.point(stub[1])
    const actual = refined.points[goal][0], next = refined.points[goal][1]
    assert.ok(Math.hypot(actual.x - port.x, actual.y - port.y) < 1e-7, 'a physical connection must start at its assigned port')
    const ux = next.x - actual.x, uy = next.y - actual.y, vx = departure.x - port.x, vy = departure.y - port.y
    assert.ok(Math.hypot(ux, uy) > 1e-7 && ux * vx + uy * vy >= .999 * Math.hypot(ux, uy) * Math.hypot(vx, vy),
      'a physical connection must leave its port in the correct direction')
  }
  const supply = createHeatingPipe('supply', refined.points[0], { ...coil.heating!, pipeRole: 'supply' })
  const returning = createHeatingPipe('return', [...refined.points[1]].reverse(), { ...coil.heating!, pipeRole: 'return' })
  const end = heatingPipeGeometry(supply).points.at(-1)!, start = heatingPipeGeometry(returning).points[0]
  assert.ok(Math.hypot(end.x - points[0].x, end.y - points[0].y) < 1e-7)
  assert.ok(Math.hypot(start.x - points.at(-1)!.x, start.y - points.at(-1)!.y) < 1e-7)
  assert.equal(checkHeatingPlan([coil, supply, returning], []).errors, 0)
  assert.ok([supply, returning].every((pipe) => heatingPipeGeometry(pipe).bends.every((bend) => bend.radiusMm >= 79.9)))
  const interrupted: HeatingConnectionRefinementState = {}, pause = new Error('cooperative pause')
  assert.throws(() => refineHeatingConnectionBundle(grid, flow, sourceStubs, targetStubs, [coil], settings, 100,
    { state: interrupted, permittedWallCells: new Set(), checkpoint: () => { if (interrupted.refined?.length === 1) throw pause } }),
    (error) => error === pause)
  assert.equal(interrupted.refined?.length, 0, 'an interrupted half-pair is rolled back')
  const completedLeg = interrupted.routeWork?.find((work) => work.result)
  assert.ok(completedLeg, 'the successful leg remains cached even though the half-pair is not committed')
  const resumed = refineHeatingConnectionBundle(grid, flow, sourceStubs, targetStubs, [coil], settings, 100,
    { state: interrupted, permittedWallCells: new Set() })
  assert.equal(resumed.refined.length, 2)
  assert.ok(interrupted.routeWork?.includes(completedLeg), 'resuming reuses the exact completed search')
  // Already completed pairs must survive another call without searching again.
  const retained = refineHeatingConnectionBundle(grid, flow, sourceStubs, targetStubs, [coil], settings, 100,
    { state: interrupted, permittedWallCells: new Set(), checkpoint: () => { throw new Error('completed pair was recomputed') } })
  assert.equal(retained.refined.length, 2)
  // An occupied virtual hardware port must not block loose zone ends.
  for (const stub of sourceStubs) grid.obstacle[stub[0]] = 1
  const source = { x: 440, y: 560 }
  const loose = refineHeatingConnectionBundle(grid, flow, sourceStubs, targetStubs, [coil], settings, 100,
    { sourcePosition: source, sourceRadiusMm: 500, permittedWallCells: new Set() })
  assert.equal(loose.refined.length, 2, JSON.stringify(loose.failures))
  const looseFeeds = loose.points.map((p, i) => createHeatingPipe(`loose-${i}`, i ? [...p].reverse() : p,
    { ...coil.heating!, pipeRole: i ? 'return' : 'supply' }))
  assert.equal(checkHeatingPlan([coil, ...looseFeeds], []).errors, 0)
  for (const p of loose.points) {
    assert.ok(Math.hypot(p[0].x - source.x, p[0].y - source.y) <= 40 + 1e-7)
    assert.equal(grid.obstacle[grid.index(p[0])], 0)
  }
  grid.room.fill(-1)
  for (let cell = 0; cell < size; cell++) if (grid.point(cell).x >= 550) grid.room[cell] = 1
  const deadline = Date.now() + 5000
  const exterior = refineHeatingConnectionBundle(grid, flow, sourceStubs, targetStubs, [coil], settings, 100,
    { sourcePosition: source, sourceRadiusMm: 500, permittedWallCells: new Set(),
      checkpoint() { assert.ok(Date.now() < deadline, 'an exterior source must remain reachable') } })
  assert.equal(exterior.refined.length, 2, JSON.stringify(exterior.failures))
  const exteriorFeeds = exterior.points.map((p, i) => createHeatingPipe(`exterior-${i}`, i ? [...p].reverse() : p,
    { ...coil.heating!, pipeRole: i ? 'return' : 'supply' }))
  assert.equal(checkHeatingPlan([coil, ...exteriorFeeds], []).errors, 0)
  assert.ok(exterior.points.every((p) => grid.room[grid.index(p[0])] === -1 &&
    Math.hypot(p[0].x - source.x, p[0].y - source.y) <= 40 + 1e-7))
})


test('larger nested connection bends survive saving without changing the pipe product minimum', () => {
  const data = { ...heatingPipeData(100), automatic: true, bendRadiusMm: 120, design: { minBendRadiusMm: 80 } }
  const pipe = createHeatingPipe('nested-bend', [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }], data)
  const restored = { ...pipe, heating: sanitizeHeating(JSON.parse(JSON.stringify(pipe.heating)))! }
  assert.equal(restored.heating.design!.minBendRadiusMm, 80)
  assert.equal(restored.heating.bendRadiusMm, 120)
  assert.ok(heatingPipeGeometry(restored).bends.every((bend) => Math.abs(bend.radiusMm - 120) < 1e-6))
})

test('individual nested bend radii survive serialization and retain their exact drawn lengths', () => {
  const pipe = createHeatingPipe('individual-bends', [{ x: 0, y: 0 }, { x: 40, y: 0, bendRadiusMm: 80 },
    { x: 40, y: 40, bendRadiusMm: 120 }, { x: 80, y: 40 }],
    { ...heatingPipeData(100), automatic: true, design: { minBendRadiusMm: 80 } })
  const before = heatingPipeGeometry(pipe)
  const restored = { ...pipe, heating: sanitizeHeating(JSON.parse(JSON.stringify(pipe.heating)))! }
  const after = heatingPipeGeometry(restored)
  assert.deepEqual(after.bends.map((bend) => Math.round(bend.radiusMm)), [80, 120])
  assert.ok(Math.abs(after.length - before.length) < 1e-7)
  const resumed = createHeatingPipe('resumed-individual-bends', after.points, restored.heating)
  assert.deepEqual(heatingPipeGeometry(resumed).bends.map((bend) => Math.round(bend.radiusMm)), [80, 120],
    'world-coordinate snapshots must retain the chosen radius at each corner')
})

test('loose connections use the actual source zone when a virtual ordering lane is occupied', () => {
  const width = 250, height = 180, step = 1.6, size = width * height
  const grid: HeatingGrid = { drawingScale: 100, origin: { x: 400, y: 400 }, step, width, height,
    wall: new Uint8Array(size), door: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size),
    room: new Int32Array(size).fill(1), rooms: [],
    point: (cell) => ({ x: 400 + cell % width * step, y: 400 + Math.floor(cell / width) * step }),
    index: (p) => Math.round((p.y - 400) / step) * width + Math.round((p.x - 400) / step) }
  const obstacle = { x: 465, y: 535, width: 13, height: 50 }
  for (let cell = 0; cell < size; cell++) { const p = grid.point(cell); if (p.x >= 464 && p.x <= 480 && p.y >= 534 && p.y <= 586) grid.obstacle[cell] = 1 }
  const vertices = [[600, 480], [700, 480], [700, 640], [600, 640], [600, 624], [684, 624], [684, 488], [600, 488]]
    .map(([x, y]) => ({ x, y }))
  const data = { ...heatingPipeData(100), diameterMm: 16, spacingMm: 100, automatic: true, circuitId: 'source-zone' }
  const coil = createHeatingPipe('zone-coil', vertices, { ...data, pipeRole: 'loop' })
  const stubs = [550, 570].map((y) => { const cell = grid.index({ x: 470, y }); return [cell, cell + 1] })
  const targets = [vertices[0], vertices.at(-1)!].map((p) => { const cell = grid.index(p); return [cell, cell - 1] })
  const flows = targets.map((stub, i) => ({ source: i, cells: [stubs[i].at(-1)!, stub.at(-1)!] }))
  const source = { x: 440, y: 560 }, deadline = Date.now() + 5000
  const result = refineHeatingConnectionBundle(grid, flows, stubs, targets, [coil], data, 100,
    { sourcePosition: source, sourceRadiusMm: 500, permittedWallCells: new Set(), obstacles: [obstacle],
      checkpoint() { assert.ok(Date.now() < deadline, 'an occupied virtual target must not monopolise the search') } })
  assert.equal(result.refined.length, 2, JSON.stringify(result.failures))
  const feeds = result.points.map((points, i) => createHeatingPipe(`zone-feed-${i}`, points, { ...data, pipeRole: 'supply', bendRadiusMm: result.bendRadiusMm[i] }))
  assert.equal(checkHeatingPlan([coil, ...feeds], [], undefined, [obstacle]).errors, 0)
  assert.ok(result.points.every((points) => Math.hypot(points[0].x - source.x, points[0].y - source.y) <= 40 + 1e-6))
})

test('a complete multi-circuit cached solution also places doorway tips inside the native source room', () => {
  const width = 170, height = 180, step = .8, size = width * height
  const grid: HeatingGrid = { drawingScale: 100, origin: { x: 0, y: -100 }, step, width, height,
    wall: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size),
    door: new Uint8Array(size), room: new Int32Array(size), rooms: [],
    point: (cell) => ({ x: cell % width * step, y: -100 + Math.floor(cell / width) * step }),
    index: (p) => Math.round((p.y + 100) / step) * width + Math.round(p.x / step) }
  for (let cell = 0; cell < size; cell++) { const p = grid.point(cell); grid.room[cell] = p.y >= 0 ? 1 : 2; if (Math.abs(p.y) <= 2) grid.door[cell] = 1 }
  const data = { ...heatingPipeData(100), diameterMm: 16, spacingMm: 100, automatic: true }
  const coils = [20, 80].map((x, i) => createHeatingPipe(`interior-coil-${i}`,
    [{ x, y: -40 }, { x, y: -80 }, { x: x + 20, y: -80 }, { x: x + 20, y: -40 }],
    { ...data, circuitId: `I${i}`, pipeRole: 'loop' }))
  const points = [20, 40, 80, 100].map((x) => [{ x, y: -1 }, { x, y: -40 }])
  const paths = points.map((p) => p.map(grid.index)), sources = [0, 1, 2, 3], radii = [80, 80, 80, 80]
  const solution = { paths, points, sources, bendRadiusMm: radii, refined: [...sources], failures: [] }
  const state: HeatingConnectionRefinementState = { priority: { rootDone: 2, queue: [], seen: [], expanded: 0, solution } }
  const result = refineHeatingConnectionBundle(grid, paths.map((cells, source) => ({ cells, source })),
    paths.map((p) => [p[0], p[0] - width]), paths.map((p) => [p.at(-1)!]), coils, data, 100,
    { fineGrid: true, state, sourcePosition: { x: 10, y: 10 }, sourceRadiusMm: 1500, permittedWallCells: new Set() })
  assert.equal(result.refined.length, 4, JSON.stringify(result.failures))
  assert.ok(result.points.every((p) => grid.room[grid.index(p[0])] === 1), 'global solution return uses the same final source validation as one circuit')
  assert.ok(state.priority!.solution!.points.every((p) => grid.room[grid.index(p[0])] === 1), 'the completed checkpoint retains the corrected tips')
  const feeds = result.points.map((p, goal) => createHeatingPipe(`interior-feed-${goal}`, p,
    { ...data, circuitId: `I${goal >> 1}`, pipeRole: 'supply' }))
  assert.equal(checkHeatingPlan([...coils, ...feeds], []).errors, 0)
})

test('improving coil interiors reuses safe unchanged entrances without searching the feeds again', () => {
  const width = 170, height = 180, step = .8, size = width * height
  const grid: HeatingGrid = { drawingScale: 100, origin: { x: 0, y: -100 }, step, width, height,
    wall: new Uint8Array(size), obstacle: new Uint8Array(size), loopObstacle: new Uint8Array(size),
    door: new Uint8Array(size), room: new Int32Array(size), rooms: [],
    point: (cell) => ({ x: cell % width * step, y: -100 + Math.floor(cell / width) * step }),
    index: (p) => Math.round((p.y + 100) / step) * width + Math.round(p.x / step) }
  for (let cell = 0; cell < size; cell++) grid.room[cell] = grid.point(cell).y >= 0 ? 1 : 2
  const data = { ...heatingPipeData(100), diameterMm: 16, spacingMm: 100, automatic: true }
  const makeCoils = (bottom: number) => [20, 80].map((x, i) => createHeatingPipe(`coverage-coil-${i}`,
    [{ x, y: -40 }, { x, y: bottom }, { x: x + 20, y: bottom }, { x: x + 20, y: -40 }],
    { ...data, circuitId: `C${i}`, pipeRole: 'loop' }))
  const before = makeCoils(-70), after = makeCoils(-80)
  const points = [20, 40, 80, 100].map((x) => [{ x, y: 10 }, { x, y: -40 }])
  const paths = points.map((p) => p.map(grid.index))
  const state: HeatingConnectionRefinementState = { warmPairs: before.map((coil, i) => ({
    coilKey: JSON.stringify(heatingPipeGeometry(coil).points), points: points.slice(i * 2, i * 2 + 2), bendRadiusMm: [80, 80] })) }
  const result = refineHeatingConnectionBundle(grid, paths.map((cells, source) => ({ cells, source })),
    paths.map((p) => [p[0], p[0] - width]), paths.map((p) => [p.at(-1)!]), after, data, 100,
    { fineGrid: true, state, sourcePosition: { x: 10, y: 10 }, sourceRadiusMm: 1500, permittedWallCells: new Set(),
      checkpoint() { assert.equal(state.routeAttempts ?? 0, 0, 'unchanged safe entrances do not start a new route search') } })
  assert.equal(result.refined.length, 4, JSON.stringify(result.failures))
  assert.deepEqual(result.points, points)
  const feeds = result.points.map((p, goal) => createHeatingPipe(`coverage-feed-${goal}`, p,
    { ...data, circuitId: `C${goal >> 1}`, pipeRole: 'supply' }))
  assert.equal(checkHeatingPlan([...after, ...feeds], []).errors, 0)
})


test('flow lane suggestions preserve coil tangents and round short jogs at R80', () => {
  const guide = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 3.2 }, { x: 80, y: 3.2 }]
  const rounded = smoothHeatingFlowLanes(guide, 6.4, 0)
  const pipe = createHeatingPipe('lane', rounded, { ...heatingPipeData(100), automatic: true, circuitId: 'lane' })
  const curve = heatingPipeGeometry(pipe)
  assert.deepEqual(curve.points[0], guide[0])
  assert.deepEqual(curve.points.at(-1), guide.at(-1))
  assert.equal(curve.bends.length, 2)
  assert.ok(curve.bends.every((bend) => bend.radiusMm >= 79.9))
  assert.deepEqual(guide[1], { x: 40, y: 0 })

  const route = [{ x: 2, y: 0 }, { x: 2, y: 30 }, { x: 50, y: 30 }, { x: 50, y: 40 }]
  const lanes = [{ x: 4, y: 0 }, { x: 4, y: 32 }, { x: 50, y: 32 }, { x: 50, y: 40 }]
  const candidates = [...alignHeatingFlowLegs(route, lanes, 6.4, 1.6)]
  assert.ok(candidates.some((points) => points[0].x === 4 && points[1].x === 4))
  assert.ok(candidates.every((points) => points.at(-1)!.x === 50 && points.at(-2)!.x === 50))

  const rooted = [{ x: 2, y: 0 }, { x: 2, y: 30 }, { x: 100, y: 30 }, { x: 100, y: 60 }, { x: 120, y: 60 }]
  const assigned = [{ x: 5, y: 0 }, { x: 5, y: 28 }, { x: 100, y: 28 }]
  const trunk = [...alignHeatingFlowTrunk(rooted, assigned, 6.4, 1.6)]
  assert.ok(trunk.some((points) => points[1].x === 5 && points[2].y === 28))
  assert.ok(trunk.every((points) => points.at(-1) === rooted.at(-1) && points.at(-2)!.y === 60))
})
