import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { generateAutomaticHeatingPlan, planHeatingCircuits, type HeatingPlanningSession } from '../src/editor/automatic-heating-plan.ts'
import { buildHeatingGrid, routeHeating } from '../src/editor/heating-routing.ts'
import { heatingBounds, heatingFlowLmin, heatingLayout, heatingSchedule, presentHeatingTables } from '../src/editor/heating-plan.ts'
import { sanitizeShapes, shapeBounds } from '../src/editor/model/model.ts'
import type { RectShape, Shape } from '../src/editor/model/types.ts'
import { rescaleGroundPlan } from '../src/editor/layout/drawing-scale.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import { heatingPairedEntries } from '../src/editor/heating-spiral.ts'
import { heatingRoomKey } from '../src/editor/heating-coverage.ts'
import { HeatingPlanningPaused } from '../src/editor/heating-planning-session.ts'

const scene = (): Shape[] => {
  const corners = [{ x: 400, y: 400 }, { x: 800, y: 400 }, { x: 800, y: 720 }, { x: 400, y: 720 }]
  return [...corners.map((start, i): Shape => ({ id: `wall-${i}`, kind: 'wall', start,
    end: corners[(i + 1) % 4], groupId: 'room-test', roomName: 'Living' })),
  { id: 'door-room-test', kind: 'door', start: { x: 560, y: 400 }, end: { x: 640, y: 400 } }]
}
const area = { x: 80, y: 80, width: 2216, height: 1384 }
const build = (shapes = scene()) => {
  let id = 0
  return generateAutomaticHeatingPlan(shapes, { x: 180, y: 280 }, { diameterMm: 16, spacingMm: 150 }, 100, () => `auto-${id++}`, area)
}

test('combines more than 24 provisional leg fields into twelve complete circuits', () => {
  const shapes: Shape[] = []
  for (let room = 0; room < 12; room++) {
    const x = 400 + room % 4 * 280, y = 400 + Math.floor(room / 4) * 280
    const corners = [{ x, y }, { x: x + 240, y }, { x: x + 240, y: y + 240 }, { x, y: y + 240 }]
    shapes.push(...corners.map((start, i): Shape => ({ id: `wall-${room}-${i}`, kind: 'wall', start,
      end: corners[(i + 1) % 4], groupId: `room-${room}`, roomName: `Room ${room + 1}` })))
    shapes.push({ id: `door-${room}`, kind: 'door', start: { x: x + 80, y }, end: { x: x + 160, y } })
    shapes.push({ id: `fridge-${room}`, kind: 'symbol', name: 'Refrigerator',
      path: 'symbols/Consumption appliances/Refrigerator.svg', position: { x: x + 120, y: y + 120 }, scale: 2 })
  }
  const position = { x: 180, y: 280 }, settings = { diameterMm: 16, spacingMm: 300 }
  const grid = buildHeatingGrid(shapes, 100, settings.spacingMm, position, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const progress: number[] = [], rooms: string[] = []
  const budget = { routes: 1, onProgress: (value: { completedRooms?: number; roomName?: string }) => {
    progress.push(value.completedRooms ?? 0)
    if (value.roomName) rooms.push(value.roomName)
  } }
  const result = planHeatingCircuits(grid, settings, 100, position, { budget })
  assert.equal(budget.routes, 1, 'room merging must not consume the manifold routing budget')
  assert.equal(progress.at(-1), 12)
  assert.equal(rooms[0], 'Room 12', 'start merging the farthest room')
  assert.equal(rooms.at(-1), 'Room 1', 'finish with the nearest room')
  assert.equal(result.initialFieldCount, 48)
  assert.equal(result.jobs.length, 12)
  assert.equal(result.combiningFinished, true)
  assert.equal(new Set(result.jobs.map((job) => job.roomName)).size, 12)
  const boundedProgress: { completedRooms?: number; roomName?: string }[] = []
  const bounded = planHeatingCircuits(grid, settings, 100, position, { budget: {
    routes: 1, roomTimeMs: 0, onProgress: (value) => boundedProgress.push(value)
  } })
  assert.equal(bounded.combiningFinished, false)
  assert.equal(bounded.jobs.length, 48, 'an expired room keeps its unmerged leg fields')
  assert.equal(boundedProgress.at(-1)?.completedRooms, 12, 'one difficult room cannot prevent later rooms being processed')
  assert.equal(boundedProgress.find((p) => p.roomName)?.completedRooms, 0, 'announce the active room before its merge starts')
  assert.ok(Math.abs(bounded.jobs.reduce((sum, job) => sum + job.areaM2, 0) - result.jobs.reduce((sum, job) => sum + job.areaM2, 0)) < 1e-6)
  // An unfinished search must not be presented as a calculated demand for >24 circuits.
  assert.throws(() => generateAutomaticHeatingPlan(shapes, position, settings, 100, () => 'unused', area, 0, 0, { routes: 0 }),
    /deelvlakken nog niet volledig tot kringen samenvoegen/)
})

test('rounds fixed-port feeds clear of the door jambs within a 70 m cut length', () => {
  let id = 0
  const result = generateAutomaticHeatingPlan(scene(), { x: 180, y: 280 }, { diameterMm: 16, spacingMm: 150, design: { maxCircuitLengthM: 70, allowanceM: 3 } },
    100, () => `auto-${id++}`, area)
  const audit = result.shapes.find((shape) => shape.heating?.kind === 'manifold')!.heating!.audit!
  assert.ok(result.rows.length > 1)
  assert.ok(result.rows.every((row) => row.cutM! <= 70.05))
  assert.equal(audit.errors, 0)
  for (const row of result.rows) assert.deepEqual(result.shapes.filter((shape) => shape.heating?.circuitId === row.id)
    .map((shape) => shape.heating!.pipeRole ?? 'loop').sort(), ['loop', 'return', 'supply'])
  for (const pipe of result.shapes.filter((shape) => shape.heating?.kind === 'pipe')) {
    if (pipe.heating!.pipeRole === 'loop') assert.equal(pipe.heating!.pattern, 'spiral')
    assert.ok(heatingPipeGeometry(pipe).bends.every((bend) => bend.radiusMm >= 79.9))
  }
})

test('automatically detects rooms and connects full circuits to the manifold', () => {
  let id = 0
  const progress: { phase: string; circuits?: number; completedCircuits?: number }[] = []
  const initialReservations: string[] = []
  let routing = false
  const result = generateAutomaticHeatingPlan(scene(), { x: 180, y: 280 }, { diameterMm: 16, spacingMm: 150 }, 100,
    () => `auto-${id++}`, area, 0, 0, { routes: 600,
      onFeedReservations: (_grid, _floor, targets) => { if (!routing) initialReservations.push(JSON.stringify([...targets])) },
      onProgress: (value) => { if (value.phase === 'connections') routing = true; progress.push(value) } })
  const firstField = progress.findIndex((value) => value.phase === 'circuits')
  assert.ok(firstField > 0)
  assert.ok(progress.slice(0, firstField).some((value) => value.phase === 'feeds' && value.circuits! > 0 && value.completedCircuits === value.circuits),
    'every planned supply/return pair is reserved before the first leg field')
  assert.equal(new Set(initialReservations).size, 1, 'try the reserved allocation before replacing it with another')
  assert.ok(result.rows.length > 0)
  assert.equal(result.shapes.filter((s) => s.heating?.kind === 'manifold').length, 1)
  assert.equal(result.shapes.filter((s) => s.heating?.kind === 'table').length, 1)
  for (const row of result.rows) {
    assert.deepEqual(result.shapes.filter((shape) => shape.heating?.kind === 'pipe' && shape.heating.circuitId === row.id)
      .map((shape) => shape.heating!.pipeRole).sort(), ['loop', 'return', 'supply'])
    assert.ok(row.loopM > 0 && row.supplyM > 0 && row.returnM > 0)
    assert.ok(Math.abs(row.totalM - row.loopM - row.supplyM - row.returnM) < 1e-8)
    assert.ok(row.flowLmin > 0)
  }
  assert.deepEqual(heatingSchedule(sanitizeShapes(result.shapes) as RectShape[]), result.rows.map(({ checkMessages, ...row }) => row))
  const loops = result.rows.map((row) => row.loopM)
  assert.ok(Math.max(...loops) / Math.min(...loops) < 2)
  const restored = rescaleGroundPlan(rescaleGroundPlan([...scene(), ...result.shapes], 100, 50), 50, 100)
  for (const [index, shape] of [...scene(), ...result.shapes].entries()) {
    const original = shapeBounds(shape), actual = shapeBounds(restored[index])
    for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(original[key] - actual[key]) < 1e-8)
  }
  assert.ok(Math.abs(heatingFlowLmin(10) - 1.43485) < .001)
})

test('uses only rooms with a door or a staircase', () => {
  const shapes: Shape[] = []
  for (let room = 0; room < 3; room++) {
    const x = 400 + room * 320, corners = [{ x, y: 400 }, { x: x + 240, y: 400 },
      { x: x + 240, y: 640 }, { x, y: 640 }]
    shapes.push(...corners.map((start, i): Shape => ({ id: `access-wall-${room}-${i}`, kind: 'wall',
      start, end: corners[(i + 1) % corners.length] })))
  }
  shapes.push({ id: 'access-door', kind: 'door', start: { x: 480, y: 400 }, end: { x: 560, y: 400 } })
  shapes.push({ id: 'access-stairs', kind: 'symbol', name: 'Stairs', path: 'symbols/Floor plan/stairs-u-shaped.svg',
    position: { x: 920, y: 520 }, scale: 1 })
  const grid = buildHeatingGrid(shapes, 100, 150, { x: 180, y: 280 })
  assert.equal(grid.rooms.length, 2)
  const eligible = (point: { x: number; y: number }) => grid.rooms.some(({ id }) => grid.room[grid.index(point)] === id)
  assert.ok(eligible({ x: 520, y: 520 }), 'a room with a door remains eligible')
  assert.ok(eligible({ x: 920, y: 520 }), 'a room with stairs remains eligible')
  assert.ok(!eligible({ x: 1240, y: 520 }), 'a room with neither a door nor stairs is excluded')
})

test('reserves another pair before accepting an extra field beyond the initial room allocation', () => {
  const position = { x: 180, y: 280 }, settings = { diameterMm: 16, spacingMm: 150 }
  const grid = buildHeatingGrid(scene(), 100, settings.spacingMm, position, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const reservations: number[] = []
  let id = 0
  const result = generateAutomaticHeatingPlan(scene(), position, settings, 100, () => `extra-feed-${id++}`, area, 0, 0, {
    routes: 600, roomTargets: new Map([[heatingRoomKey(grid.rooms[0]), 1]]),
    onProgress: (progress) => {
      if (progress.phase === 'feeds' && progress.circuits === progress.completedCircuits) reservations.push(progress.circuits!)
    }
  })

  assert.equal(reservations[0], 1)
  assert.ok(result.rows.length > 1)
  assert.ok(reservations.at(-1)! >= result.rows.length, 'an additional field cannot skip its supply/return reservation')
})

test('does not reserve a previously rejected allocation again when alternatives wrap', () => {
  const position = { x: 180, y: 280 }, settings = { diameterMm: 16, spacingMm: 150, capacity: 4 }
  const grid = buildHeatingGrid(scene(), 100, settings.spacingMm, position, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const room = heatingRoomKey(grid.rooms[0]), session: HeatingPlanningSession = {}, reservations: number[] = [], feedUpdates: number[] = []
  let updates = 0
  let seeded = false
  assert.throws(() => generateAutomaticHeatingPlan(scene(), position, settings, 100, () => 'unused', area, 0, 0, {
    session, routes: 600, roomTargets: new Map([[room, 1]]),
    onProgress: (progress) => { if (progress.phase === 'feeds') updates++ },
    onFeedReservations: (_grid, _floor, targets) => {
      reservations.push(targets.get(room)!)
      feedUpdates.push(updates); updates = 0
      if (seeded) return
      seeded = true
      const work = session.work!
      work.rejectedAllocations = new Map([2, 3, 4].map((count) => [
        JSON.stringify([[[room, count]], [], [], null, null, null, true]), new Error('eerder afgewezen') as never
      ]))
    }
  }), /eerder afgewezen|Geen verdere verschillende kringindelingen/)
  assert.ok(reservations.length > 1, 'the allocator advances through alternatives')
  assert.ok(reservations.every((count) => count === 1), 'no rejected distribution is reserved a second time')
  assert.ok(feedUpdates[0] > 1 && feedUpdates.slice(1).every((count) => count === 1),
    'revisiting the base allocation reuses its complete pair reservation')
})

test('a rejected allocation may be reconsidered with a different inlet context', () => {
  const position = { x: 180, y: 280 }, settings = { diameterMm: 16, spacingMm: 150, capacity: 4 }
  const grid = buildHeatingGrid(scene(), 100, settings.spacingMm, position, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const room = heatingRoomKey(grid.rooms[0]), session: HeatingPlanningSession = {}, reservations: number[] = []
  let id = 0
  const result = generateAutomaticHeatingPlan(scene(), position, settings, 100, () => `new-inlet-${id++}`, area, 0, 0, {
    session, routes: 600, roomTargets: new Map([[room, 1]]),
    onFeedReservations: (_grid, _floor, targets) => {
      reservations.push(targets.get(room)!)
      session.work!.rejectedAllocations ??= new Map([2, 3, 4].map((count) => [
        JSON.stringify([[[room, count]], [[room, 1]], [], null, null, null, true]), new Error('ander toegangspunt') as never
      ]))
    }
  })
  assert.ok(result.rows.length > 1)
  assert.ok(reservations.some((count) => count > 1), 'the same distribution with a new inlet context is not blacklisted')
})

test('a failed room allocation can receive a previously tried count after its inlet changes', () => {
  const other = [{ x: 900, y: 400 }, { x: 1100, y: 400 }, { x: 1100, y: 600 }, { x: 900, y: 600 }]
  const shapes: Shape[] = [...scene(), ...other.map((start, i): Shape => ({ id: `other-wall-${i}`, kind: 'wall',
    start, end: other[(i + 1) % other.length], groupId: 'other-room', roomName: 'Other' })),
  { id: 'door-other', kind: 'door', start: { x: 960, y: 400 }, end: { x: 1040, y: 400 } }]
  const position = { x: 180, y: 280 }, settings = { diameterMm: 16, spacingMm: 150, capacity: 4, design: { maxCircuitLengthM: 20 } }
  const grid = buildHeatingGrid(shapes, 100, settings.spacingMm, position)
  const room = heatingRoomKey(grid.rooms.find((value) => value.cells.includes(grid.index({ x: 600, y: 550 })))!)
  const donor = heatingRoomKey(grid.rooms.find((value) => value.cells.includes(grid.index({ x: 1000, y: 500 })))!)
  const session: HeatingPlanningSession = {}, stop = new Error('new inlet reservation'), initial = new Map([[room, 2], [donor, 1]])
  let first = true, retryRoom: string | undefined
  const run = () => generateAutomaticHeatingPlan(shapes, position, settings, 100, () => 'unused', area, 0, 0, {
    session, routes: 600, roomTargets: initial, deadline: Date.now() + 20000,
    onFeedReservations: (_grid, _floor, targets) => {
      if (first) { first = false; session.work!.areaTargetsFixed = true }
      if (retryRoom && targets.get(retryRoom) === 2 && session.work!.entryVariants?.get(retryRoom) === 1) throw stop
    }
  })
  // The farther room can fail first and borrow a circuit. Reuse the actual
  // rejected distribution, independent of room names and visitation order.
  assert.throws(run, error => error === session.work?.lastRejectedAllocation?.error)
  const rejected = session.work!.lastRejectedAllocation!
  retryRoom = rejected.error.roomKey
  assert.ok(retryRoom && (retryRoom === room || retryRoom === donor))
  assert.equal(rejected.targets.get(retryRoom), 2)
  assert.ok(session.work!.triedRoomAllocations!.has(rejected.key))
  session.work!.roomTargets = new Map([[retryRoom, 1], [retryRoom === room ? donor : room, 2]])
  session.work!.areaTargetsFixed = true
  session.work!.entryVariants = new Map([[retryRoom, 1]])
  assert.throws(run, (error) => error instanceof Error && (error === stop || error.cause === stop))
})

test('a resumed allocation reuses its reserved pairs after another distribution', () => {
  const position = { x: 180, y: 280 }, settings = { diameterMm: 16, spacingMm: 150, capacity: 4 }
  const grid = buildHeatingGrid(scene(), 100, settings.spacingMm, position, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const room = heatingRoomKey(grid.rooms[0]), session: HeatingPlanningSession = {}, stop = new Error('reservation inspected')
  let firstPaths: number[][] | undefined, resumed = false, updates = 0, id = 0
  const budget = { session, pauseOnDeadline: true, routes: 600, deadline: Date.now() + 20000,
    roomTargets: new Map([[room, 1]]),
    onProgress: (progress: { phase: string }) => { if (progress.phase === 'feeds') updates++ },
    onFeedReservations: (reserved: typeof grid, _floor: typeof grid, targets: ReadonlyMap<string, number>) => {
      if (resumed) {
        assert.equal(targets.get(room), 1)
        assert.equal(updates, 1, 'a completed cached pair needs no new reservation search')
        assert.equal(reserved.feedPaths, firstPaths)
        throw stop
      }
      if (!firstPaths) firstPaths = reserved.feedPaths
      else if (targets.get(room)! > 1) session.work!.deadline = 0
      updates = 0
    } }
  const run = () => generateAutomaticHeatingPlan(scene(), position, settings, 100, () => `cache-${id++}`, area, 0, 0, budget)
  assert.throws(run, HeatingPlanningPaused)
  assert.ok(firstPaths?.length)
  session.work!.roomTargets = new Map([[room, 1]])
  session.work!.areaTargetsFixed = false
  resumed = true; updates = 0; budget.deadline = Date.now() + 20000
  assert.throws(run, (error) => error instanceof Error && (error === stop || error.cause === stop))
})

test('changing access targets rebuilds reserved pairs after a pause', () => {
  const position = { x: 180, y: 280 }, settings = { diameterMm: 16, spacingMm: 150, capacity: 4 }
  const grid = buildHeatingGrid(scene(), 100, settings.spacingMm, position, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
  const room = heatingRoomKey(grid.rooms[0]), session: HeatingPlanningSession = {}, stop = new Error('new reservation inspected')
  let firstPaths: number[][] | undefined, resumed = false, updates = 0, id = 0
  const budget = { session, pauseOnDeadline: true, routes: 600, deadline: Date.now() + 20000,
    roomTargets: new Map([[room, 1]]),
    onProgress: (progress: { phase: string }) => { if (progress.phase === 'feeds') updates++ },
    onFeedReservations: (reserved: typeof grid) => {
      if (resumed) {
        assert.ok(updates > 1, 'changed access targets require a new reservation search')
        assert.notEqual(reserved.feedPaths, firstPaths)
        throw stop
      }
      firstPaths = reserved.feedPaths
      session.work!.deadline = 0
    } }
  const run = () => generateAutomaticHeatingPlan(scene(), position, settings, 100, () => `new-access-${id++}`, area, 0, 0, budget)
  assert.throws(run, HeatingPlanningPaused)
  assert.ok(firstPaths?.length)
  session.work!.accessTargets = [{ x: 600, y: 500 }]
  resumed = true; updates = 0; budget.deadline = Date.now() + 20000
  assert.throws(run, (error) => error instanceof Error && (error === stop || error.cause === stop))
})

test('generates a complete 16 mm / 100 mm plan rather than repeatedly rejecting its own bends', () => {
  let id = 0
  const result = generateAutomaticHeatingPlan(scene(), { x: 180, y: 280 }, { diameterMm: 16, spacingMm: 100 },
    100, () => `pitch100-${id++}`, area, 0, 0, { routes: 600, deadline: Date.now() + 10000 })
  assert.ok(result.rows.length > 0)
  assert.equal(result.shapes.find((shape) => shape.heating?.kind === 'manifold')!.heating!.audit!.errors, 0)
  for (const row of result.rows) {
    assert.equal(row.spacingMm, 100)
    assert.ok(row.supplyM > 0 && row.loopM > 0 && row.returnM > 0)
    assert.ok(row.cutM! <= 100.05)
  }
  for (const pipe of result.shapes.filter((shape) => shape.heating?.kind === 'pipe')) {
    assert.equal(pipe.heating!.pattern, 'spiral')
    assert.ok(heatingPipeGeometry(pipe).bends.every((bend) => bend.radiusMm >= 79.9), `${pipe.heating!.pipeRole} also requires R80`)
    if (pipe.heating!.pipeRole === 'loop') assert.ok(heatingPairedEntries(heatingPipeGeometry(pipe).points, 100, 100, 1.6))
  }
})

test('completes seven rooms at 16/100 with a bounded number of distinct layouts and no tight connection bends', () => {
  const shapes: Shape[] = []
  for (let room = 0; room < 7; room++) {
    const x = 400 + room % 4 * 280, y = 400 + Math.floor(room / 4) * 280
    const corners = [{ x, y }, { x: x + 240, y }, { x: x + 240, y: y + 240 }, { x, y: y + 240 }]
    shapes.push(...corners.map((start, i): Shape => ({ id: `seven-${room}-${i}`, kind: 'wall', start, end: corners[(i + 1) % 4] })))
    shapes.push({ id: `door-${room}`, kind: 'door', start: { x: x + 80, y }, end: { x: x + 160, y } })
  }
  let id = 0
  const attempts = new Set<number>()
  const result = generateAutomaticHeatingPlan(shapes, { x: 180, y: 280 }, { diameterMm: 16, spacingMm: 100 },
    100, () => `seven-${id++}`, area, 0, 0, { routes: 600, deadline: Date.now() + 30000,
      onProgress: (p) => { if (p.phase === 'connections') attempts.add(p.attempt!) } })
  assert.equal(new Set(result.rows.map((row) => row.room)).size, 7)
  assert.ok(attempts.size <= 8)
  assert.ok(Math.max(...attempts) <= 8)
  assert.equal(result.shapes.find((shape) => shape.heating?.kind === 'manifold')!.heating!.audit!.errors, 0)
  for (const shape of result.shapes.filter((shape) => shape.heating?.kind === 'pipe')) {
    assert.ok(heatingPipeGeometry(shape).bends.every((bend) => bend.radiusMm >= 79.9))
  }
})

test('never runs a heating loop or its tails through a symbol footprint', () => {
  const obstacle: Shape = { id: 'cabinet', kind: 'symbol', name: 'Cabinet', path: 'custom.svg', position: { x: 600, y: 550 }, scale: 4 }
  const result = build([...scene(), obstacle]), box = shapeBounds(obstacle)
  for (const shape of result.shapes) {
    if (shape.heating?.kind !== 'pipe') continue
    const b = heatingBounds(shape), points = shape.heating.points!.map((p) => ({ x: b.x + p.x * b.width, y: b.y + p.y * b.height }))
    for (let i = 1; i < points.length; i++) for (let j = 0; j <= 100; j++) {
      const x = points[i - 1].x + (points[i].x - points[i - 1].x) * j / 100
      const y = points[i - 1].y + (points[i].y - points[i - 1].y) * j / 100
      assert.ok(!(x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height))
    }
  }
})

test('prefers a nearby door but permits a substantially shorter wall route', () => {
  const shapes = scene()
  shapes.push({ id: 'partition', kind: 'wall', start: { x: 600, y: 400 }, end: { x: 600, y: 720 } })
  shapes.push({ id: 'door', kind: 'door', start: { x: 600, y: 510 }, end: { x: 600, y: 570 }, wallId: 'partition' })
  const grid = buildHeatingGrid(shapes, 100, 150, { x: 180, y: 280 })
  const nearby = routeHeating(grid, grid.index({ x: 560, y: 540 }), grid.index({ x: 640, y: 540 }), { allowWalls: true })!
  assert.ok(nearby.some((i) => grid.door[i]))
  const shorter = routeHeating(grid, grid.index({ x: 560, y: 670 }), grid.index({ x: 640, y: 670 }), { allowWalls: true })!
  assert.ok(shorter.some((i) => grid.wall[i] && !grid.door[i]))
  assert.ok(!shorter.some((i) => grid.door[i]))
})

test('plans several rooms with doors and obstacles without manual zone drawing', () => {
  const shapes: Shape[] = []
  for (const [index, name] of ['Living', 'Kitchen'].entries()) {
    const x = 400 + index * 320, points = [{ x, y: 400 }, { x: x + 320, y: 400 }, { x: x + 320, y: 720 }, { x, y: 720 }]
    shapes.push(...points.map((start, i): Shape => ({ id: `${index}-${i}`, kind: 'wall', start, end: points[(i + 1) % 4], groupId: `room-${index}`, roomName: name })))
    shapes.push({ id: `obstacle-${index}`, kind: 'symbol', name: 'Refrigerator', path: 'symbols/Consumption appliances/Refrigerator.svg', position: { x: x + 160, y: 550 }, scale: 3 })
  }
  shapes.push({ id: 'door', kind: 'door', start: { x: 720, y: 520 }, end: { x: 720, y: 600 } })
  const result = build(shapes)
  assert.ok(result.rows.some((row) => row.room === 'Living'))
  assert.ok(result.rows.some((row) => row.room === 'Kitchen'))
  assert.ok(result.rows.length <= 24)
  assert.equal(result.shapes.find((s) => s.heating?.kind === 'manifold')!.heating!.audit!.errors, 0)
  assert.ok(result.rows.every((row) => row.cutM! <= 100.05))
})

test('puts the table on its own sheet when needed and recalculates totals from the source circuits', () => {
  const result = build([...scene(), { id: 'reserved', kind: 'rect', start: { x: 1000, y: 80 }, end: { x: 2100, y: 1400 } }])
  assert.equal(result.tableOnSeparatePage, true)
  const table = result.shapes.find((shape) => shape.heating?.kind === 'table')!
  table.heating!.sourcePageKey = 'source'
  const changed = result.shapes.filter((shape) => shape !== table).map((shape): RectShape => shape.heating?.pipeRole === 'supply'
    ? { ...shape, end: { ...shape.end, x: shape.end.x + 16 } } : shape)
  const live = presentHeatingTables([table], () => changed)[0] as RectShape
  assert.deepEqual(live.heating!.rows!.map(({ checkMessages, ...row }) => row), heatingSchedule(changed))
  assert.ok(live.heating!.audit!.issues.some((issue) => issue.code === 'continuity'))
  assert.notEqual(live.heating!.rows![0].totalM, result.rows[0].totalM)
  const withoutPipes = changed.filter((shape) => shape.heating?.kind !== 'pipe')
  const emptyTable = presentHeatingTables([table], () => withoutPipes)[0] as RectShape
  const emptyManifold = presentHeatingTables(withoutPipes).find((shape) => shape.heating?.kind === 'manifold')!
  assert.deepEqual(emptyTable.heating!.rows, [])
  assert.deepEqual(emptyManifold.heating!.rows, [])
})

test('keeps coils inside an L-shaped room rather than its rectangular bounding box', () => {
  const corners = [{ x: 400, y: 400 }, { x: 800, y: 400 }, { x: 800, y: 560 }, { x: 640, y: 560 }, { x: 640, y: 720 }, { x: 400, y: 720 }]
  const walls: Shape[] = corners.map((start, i) => ({ id: `l-${i}`, kind: 'wall', start, end: corners[(i + 1) % corners.length] }))
  walls.push({ id: 'l-door', kind: 'door', start: { x: 560, y: 400 }, end: { x: 640, y: 400 } })
  const result = build(walls)
  assert.equal(result.rows.length, 2)
  assert.ok(Math.abs(result.rows[0].cutM! - result.rows[1].cutM!) < 10)
  for (const shape of result.shapes.filter((s) => s.heating?.pipeRole === 'loop')) {
    const b = heatingBounds(shape)
    for (const p of shape.heating!.points!) {
      const x = b.x + p.x * b.width, y = b.y + p.y * b.height
      assert.ok(x > 400 && x < 800 && y > 400 && y < 720 && (x < 640 || y < 560))
    }
  }
})


test('feeds opposing rooms from either end with automatic hall heating or transit only', () => {
  const walls: Shape[] = []
  const add = (kind: 'wall' | 'door', x: number, y: number, X: number, Y: number) =>
    walls.push({ kind, start: { x, y }, end: { x: X, y: Y }, id: String(walls.length) })
  for (const x of [400, 1240]) add('wall', x, 600, x, 760)
  for (const [y, sign, rooms] of [[600, -1, [280, 240, 320]], [760, 1, [320, 240, 280]]] as const) {
    add('wall', 400, y, 1240, y)
    let x = 400
    const far = y + sign * 240
    add('wall', x, y, x, far)
    for (const width of rooms) {
      add('wall', x, far, x + width, far)
      add('door', x + width / 2 - 40, y, x + width / 2 + 40, y)
      x += width
      add('wall', x, far, x, y)
    }
  }
  for (const [x, autoHeatHall] of [[416, false], [1144, false], [416, true], [1144, true]] as const) {
    let id = 0
    const { shapes, rows } = generateAutomaticHeatingPlan(walls, { x, y: 656 }, {
      diameterMm: 16, spacingMm: 150, edgeMm: 100, capacity: 12, heatSourceRoom: false, autoHeatHall, manifoldSide: 'auto',
      design: { maxCircuitLengthM: 101, allowanceM: 2 }, connectionMode: 'ports', requireSpiral: true
    }, 100, () => 'hall-' + id++, area)
    const manifold = shapes.find(s => s.heating?.kind === 'manifold')!.heating!
    const expected = autoHeatHall ? 7 : 6
    const saved = sanitizeShapes(JSON.parse(JSON.stringify(shapes))).find(s => s.heating?.kind === 'manifold')!.heating!
    assert.equal(saved.autoHeatHall, autoHeatHall)
    assert.equal(saved.heatSourceRoom, autoHeatHall)
    assert.equal(rows.length, expected)
    const hall = manifold.coverage!.rooms.find(r => r.key === manifold.sourceRoomKey)
    if (autoHeatHall) assert.ok(hall && hall.coveredM2 >= hall.eligibleM2 * .98)
    else assert.equal(hall, undefined)
    assert.ok(rows.every(r => r.cutM! <= 101))
    assert.equal(manifold.wallPassages, 0)
    assert.equal(manifold.audit!.errors, 0)
    assert.equal(shapes.filter(s => s.heating?.pipeRole === 'loop' && s.heating.pattern === 'spiral').length, expected)
  }
})

test('the reported two-room plan has no geometry conflicts at 200 mm and a 90 m cut-length limit', () => {
  const shapes: Shape[] = []
  for (const room of [0, 1]) {
    const x = 400 + room * 320, corners = [{ x, y: 400 }, { x: x + 320, y: 400 }, { x: x + 320, y: 720 }, { x, y: 720 }]
    shapes.push(...corners.map((start, i): Shape => ({ id: `w-${room}-${i}`, kind: 'wall', start, end: corners[(i + 1) % 4], groupId: `room-${room}`, roomName: `Room ${room}` })))
    shapes.push({ id: `fridge-${room}`, kind: 'symbol', name: 'Refrigerator', path: 'symbols/Consumption appliances/Refrigerator.svg', position: { x: x + 160, y: 550 }, scale: 3 })
  }
  shapes.push({ id: 'door', kind: 'door', start: { x: 720, y: 520 }, end: { x: 720, y: 600 } })
  let id = 0
  const result = generateAutomaticHeatingPlan(shapes, { x: 180, y: 280 }, { diameterMm: 16, spacingMm: 200, design: { minBendRadiusMm: 80, maxCircuitLengthM: 90, allowanceM: 3 } }, 100, () => `checked-${id++}`, area)
  const audit = result.shapes.find((s) => s.heating?.kind === 'manifold')!.heating!.audit!
  assert.equal(audit.errors, 0)
  assert.ok(result.rows.every((row) => row.cutM! <= 90.05))
  assert.ok(result.wallCrossings > 0, 'a manifold outside these rooms needs a wall passage')
  const owner = result.shapes.find((s) => s.heating?.kind === 'manifold')!
  const fixed = generateAutomaticHeatingPlan(shapes, owner.start, owner.heating!, 100, () => `fixed-${id++}`, area, 0, 0, {
    routes: 1, preserved: result.shapes.filter((s) => s.heating?.kind === 'pipe'), existingManifold: owner
  })
  assert.ok(fixed.wallCrossings > 0, 'retaining every circuit must retain its wall passage annotations')
  assert.equal(fixed.shapes.find((s) => s.heating?.kind === 'manifold')!.heating!.audit!.errors, 0)
})

test('stops an expired calculation before searching', () => {
  assert.throws(() => generateAutomaticHeatingPlan(scene(), { x: 180, y: 280 }, { diameterMm: 16, spacingMm: 150 },
    100, () => 'unused', area, 0, 0, { routes: 600, deadline: Date.now() - 1 }), /rekentijd/)
})

test('does not replace a failed calculation on the supplied drawing with fictitious pipes', () => {
  const project = JSON.parse(readFileSync(new URL('./fixtures/heating-cadle-project.json', import.meta.url), 'utf8'))
  const shapes = sanitizeShapes(project.shapes)
  assert.throws(() => generateAutomaticHeatingPlan(shapes, { x: 744, y: 592 },
    { connectionMode: 'zone', diameterMm: 16, spacingMm: 150, capacity: 12, shareSmallRooms: true },
    project.drawingScale, () => 'unused', area, 0, 0, {
      routes: 600, onProgress: (progress) => {
        if (progress.phase === 'feeds') throw new Error('test: feed reservation interrupted')
      }
    }), /feed reservation interrupted/)
})
