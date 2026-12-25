import assert from 'node:assert/strict'
import test from 'node:test'
import { checkHeatingPlan, sanitizeHeatingAudit } from '../src/editor/heating-checks.ts'
import { createHeatingPipe, fitHeatingSchedulePage, heatingDefaults, heatingSchedule, heatingScheduleCSV, heatingMarkup, presentHeatingTables, heatingTableSize, createHeatingScheduleTables } from '../src/editor/heating-plan.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import { generateAutomaticHeatingPlan, openHeatingTurns, softenHeatingJogs } from '../src/editor/automatic-heating-plan.ts'
import { updateSelectionProperties } from '../src/editor/interaction/selection-properties.ts'
import { sanitizeShapes } from '../src/editor/model/model.ts'
import type { Point, RectShape, Shape } from '../src/editor/model/types.ts'

const pipe = (id: string, points: Point[], role: 'loop' | 'supply' | 'return' = 'loop') => createHeatingPipe(id, points,
  { ...heatingDefaults('pipe', 100), automatic: true, circuitId: id, pipeRole: role, roomName: 'Living', servedAreaM2: 10 })

test('curve length, minimum bend radius and transformed endpoints share the rendered geometry', () => {
  const shape = pipe('VV01', [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 80 }])
  shape.heating!.design = { minBendRadiusMm: 100 }
  const geometry = heatingPipeGeometry(shape), r = 8
  assert.ok(Math.abs(geometry.length - (160 - 2 * r + Math.PI * r / 2)) < 1e-8)
  assert.ok(Math.abs(geometry.bends[0].radiusMm - 100) < 1e-8)
  shape.rotation = 90
  const rotated = heatingPipeGeometry(shape)
  assert.ok(Math.abs(rotated.points[0].x - 80) < 1e-8)
  assert.ok(Math.abs(rotated.points[0].y) < 1e-8)
  assert.equal(rotated.path, geometry.path)
})

test('opens a tight 150 mm meander end to fit an 80 mm product bend', () => {
  const points = openHeatingTurns([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 12 }, { x: 0, y: 12 }], 6.4)
  const shape = pipe('VV01', points), geometry = heatingPipeGeometry(shape)
  assert.ok(points.length > 4)
  assert.ok(geometry.bends.every((b) => b.radiusMm >= 79.9))
  assert.deepEqual(geometry.points[0], { x: 0, y: 0 })
  assert.deepEqual(geometry.points.at(-1), { x: 0, y: 12 })
})

test('16 mm pipe at 100 mm pitch retains R80 bends and clearance between adjacent widened turns', () => {
  // Four adjacent pairs exercise both ends of the meander, not just an isolated U.
  const original = Array.from({ length: 8 }, (_, i) => [{ x: i * 8, y: i % 2 ? 200 : 0 }, { x: i * 8, y: i % 2 ? 0 : 200 }]).flat()
  for (const mirrored of [false, true]) {
    const points = original.map(({ x, y }) => ({ x: mirrored && x !== 0 ? -x : x, y }))
    const opened = openHeatingTurns(points, 6.4, 1.28)
    const shape = pipe('VV01', opened)
    shape.heating!.spacingMm = 100
    const geometry = heatingPipeGeometry(shape)
    assert.ok(opened.length > original.length, '100 mm turns must be widened instead of left at R50')
    assert.ok(geometry.bends.every((bend) => bend.radiusMm >= 79.9))
    assert.equal(checkHeatingPlan([shape], []).errors, 0)
    assert.deepEqual(geometry.points[0], points[0])
    assert.deepEqual(geometry.points.at(-1), points.at(-1))
    for (let i = 0; i < 8; i++) assert.ok(geometry.pieces.some((piece) => Math.abs(piece.a.x - points[i * 2].x) < 1e-6 &&
      Math.abs(piece.b.x - points[i * 2].x) < 1e-6 && Math.abs(piece.b.y - piece.a.y) > 100), 'the long runs retain their 100 mm pitch')
  }
  const tooTight = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 8 }, { x: 0, y: 8 }]
  assert.deepEqual(openHeatingTurns(tooTight, 8, 1.6), tooTight, 'do not widen neighbouring bulbs into touching 20 mm pipes')
})

test('detects actual crossings, pipe footprint collisions and bends below the design minimum', () => {
  const a = pipe('VV01', [{ x: 0, y: 30 }, { x: 80, y: 30 }])
  const b = pipe('VV02', [{ x: 40, y: 0 }, { x: 40, y: 60 }])
  const tight = pipe('VV03', [{ x: 100, y: 0 }, { x: 102, y: 0 }, { x: 102, y: 20 }])
  const shapes = [a, b, tight], audit = checkHeatingPlan(shapes, heatingSchedule(shapes), undefined, [{ x: 65, y: 29.5, width: 4, height: 1 }])
  assert.ok(audit.issues.some((i) => i.code === 'collision' && i.circuits.includes('VV01') && i.circuits.includes('VV02')))
  assert.ok(audit.issues.some((i) => i.code === 'obstacle'))
  assert.ok(audit.issues.some((i) => i.code === 'bend' && i.circuits.includes('VV03')))
  assert.ok(audit.errors > 0)
})

test('reports the smallest clear gap without calling it a crossing', () => {
  const horizontal = (id: string, y: number) => pipe(id, [{ x: 0, y }, { x: 80, y }], 'supply')
  const a = horizontal('VV01', 0), b = horizontal('VV02', 1.6)
  const options = { strictTubeClearance: true, reportTightClearanceMm: 5 }
  const audit = checkHeatingPlan([a, b], [], undefined, [], options)
  assert.equal(audit.errors, 0)
  const warning = audit.issues.find((issue) => issue.code === 'tight-clearance')!
  assert.match(warning.message, /4\.0 mm/)
  assert.ok(Math.abs(warning.clearanceMm! - 4) < 1e-9)
  assert.ok(!checkHeatingPlan([a, horizontal('VV03', 1.76)], [], undefined, [], options).issues.some((issue) => issue.code === 'tight-clearance'))
  assert.ok(checkHeatingPlan([a, horizontal('VV04', 1.2)], [], undefined, [], options).issues.some((issue) => issue.code === 'collision'))
})

test('allows a close supply and return pair inside the manifold connection zone', () => {
  const manifold: RectShape = { id: 'm', kind: 'rect', start: { x: 0, y: 0 }, end: { x: 120, y: 64 },
    heating: { ...heatingDefaults('manifold', 100), points: [{ x: .25, y: .1 }, { x: .2583, y: .1 }] } }
  const supply = pipe('supply', [{ x: 30, y: 6.4 }, { x: 30, y: 50 }], 'supply')
  const returning = pipe('return', [{ x: 31, y: 50 }, { x: 31, y: 6.4 }], 'return')
  supply.heating!.circuitId = returning.heating!.circuitId = 'VV01'
  const audit = checkHeatingPlan([manifold, supply, returning], [], undefined, [], { stopOnConflict: true })
  assert.equal(audit.errors, 0)
  assert.ok(audit.issues.some((issue) => issue.code === 'collision' && issue.severity === 'review' && issue.circuits.includes('VV01')))
})

test('reports an allowed circuit exceeding the preferred length without hiding the hard limit', () => {
  const manifold: RectShape = { id: 'm', kind: 'rect', start: { x: 0, y: 0 }, end: { x: 120, y: 64 },
    heating: { ...heatingDefaults('manifold', 100), preferredCircuitLengthM: 100 } }
  const loop = pipe('VV01', [{ x: 0, y: 100 }, { x: 80, y: 100 }])
  const row = heatingSchedule([loop])[0], design = { maxCircuitLengthM: 120 }
  const audit = (cutM: number) => checkHeatingPlan([manifold, loop], [{ ...row, cutM }], design)
  assert.ok(!audit(100.05).issues.some((issue) => issue.code === 'length-fallback'))
  assert.ok(audit(118).issues.some((issue) => issue.code === 'length-fallback' &&
    issue.severity === 'review' && issue.circuits.includes('VV01') && issue.message.includes('100')))
  assert.ok(audit(121).issues.some((issue) => issue.code === 'length' && issue.severity === 'error'))
  assert.ok(!audit(121).issues.some((issue) => issue.code === 'length-fallback'))
})

test('reports moved manifold, missing circuit parts and cut lengths beyond the configured maximum', () => {
  const shapes: Shape[] = [{ id: 'wall-0', kind: 'wall', start: { x: 400, y: 400 }, end: { x: 800, y: 400 } },
    { id: 'wall-1', kind: 'wall', start: { x: 800, y: 400 }, end: { x: 800, y: 720 } },
    { id: 'wall-2', kind: 'wall', start: { x: 800, y: 720 }, end: { x: 400, y: 720 } },
    { id: 'wall-3', kind: 'wall', start: { x: 400, y: 720 }, end: { x: 400, y: 400 } },
    { id: 'entrance', kind: 'door', start: { x: 560, y: 400 }, end: { x: 640, y: 400 } }]
  let id = 0
  const result = generateAutomaticHeatingPlan(shapes, { x: 180, y: 280 }, { connectionMode: 'ports', diameterMm: 16, spacingMm: 150, design: { maxCircuitLengthM: 70, allowanceM: 3 } }, 100,
    () => String(id++), { x: 80, y: 80, width: 2216, height: 1384 })
  assert.ok(result.rows.length > 1)
  const manifold = result.shapes.find((s) => s.heating?.kind === 'manifold')!
  const saved = sanitizeShapes(JSON.parse(JSON.stringify(result.shapes)))
  assert.equal(saved.find((s) => s.kind === 'rect' && s.heating?.kind === 'manifold')?.heating?.connectionMode, 'ports')
  assert.ok(!checkHeatingPlan(saved, result.rows).issues.some((i) => i.code === 'continuity' || i.code === 'open-connections'))
  assert.ok(!manifold.heating!.audit!.issues.some((i) => i.code === 'continuity'))
  for (const row of result.rows) assert.ok(row.cutM! <= 70.05 || manifold.heating!.audit!.issues.some((i) => i.code === 'length' && i.circuits.includes(row.id)))
  manifold.start.x += 50; manifold.end.x += 50
  const audit = checkHeatingPlan(result.shapes, result.rows, { maxCircuitLengthM: 20 })
  assert.ok(audit.issues.some((i) => i.code === 'continuity' && i.message.includes('verdeler')))
  assert.ok(audit.issues.some((i) => i.code === 'length'))
  const incomplete = result.shapes.filter((s) => !(s.heating?.circuitId === 'VV01' && s.heating?.pipeRole === 'return'))
  assert.ok(checkHeatingPlan(incomplete, result.rows).issues.some((i) => i.message.includes('ontbreekt')))
})

test('audits complete 70m circuits independently of the planner search', () => {
  const manifold: RectShape = { id: 'm', kind: 'rect', start: { x: 0, y: 0 }, end: { x: 20, y: 120 },
    heating: { ...heatingDefaults('manifold', 100), automatic: true, circuits: 2,
      design: { maxCircuitLengthM: 70, allowanceM: 3 }, points: [] } }
  const pipes = [40, 90].flatMap((y, index) => {
    const id = `VV0${index + 1}`, endY = y + 24
    manifold.heating!.points!.push({ x: 0, y: y / 120 }, { x: .1, y: endY / 120 })
    const loop = pipe(id, [{ x: 160, y }, { x: 2660, y }, { x: 2660, y: endY }, { x: 160, y: endY }])
    const supply = pipe(`${id}-supply`, [{ x: 0, y }, { x: 160, y }], 'supply')
    const returning = pipe(`${id}-return`, [{ x: 160, y: endY }, { x: 2, y: endY }], 'return')
    supply.heating!.circuitId = returning.heating!.circuitId = id
    return [loop, supply, returning]
  })
  const shapes = [manifold, ...pipes], rows = heatingSchedule(shapes)
  assert.equal(rows.length, 2)
  assert.ok(rows.every((row) => row.allowanceM === 3 && row.cutM === row.totalM + 3 && row.cutM <= 70.05))
  assert.equal(checkHeatingPlan(shapes, rows).errors, 0)
  const duplicate = structuredClone(manifold)
  duplicate.heating!.points![2] = duplicate.heating!.points![0]
  assert.ok(checkHeatingPlan([duplicate, ...pipes], rows).issues.some((issue) =>
    issue.code === 'continuity' && issue.severity === 'error' && issue.circuits.includes('VV01') && issue.circuits.includes('VV02')))
  assert.ok(checkHeatingPlan(shapes, [{ ...rows[0], cutM: 70.06 }]).issues.some((issue) =>
    issue.code === 'length' && issue.severity === 'error' && issue.circuits.includes('VV01')))
  manifold.start.x += 50; manifold.end.x += 50
  const moved = checkHeatingPlan(shapes, rows, { maxCircuitLengthM: 20 })
  assert.ok(moved.issues.some((issue) => issue.code === 'continuity' && issue.message.includes('verdeler')))
  assert.ok(moved.issues.some((issue) => issue.code === 'length'))
  const incomplete = shapes.filter((shape) => !(shape.heating?.circuitId === 'VV01' && shape.heating?.pipeRole === 'return'))
  assert.ok(checkHeatingPlan(incomplete, rows).issues.some((issue) =>
    issue.code === 'continuity' && issue.circuits.includes('VV01') && issue.message.includes('ontbreekt')))
})

test('uses stored design limits and reserve when a schedule row has no cut length', () => {
  const loop = pipe('VV01', [{ x: 0, y: 100 }, { x: 80, y: 100 }])
  loop.heating!.design = { maxCircuitLengthM: 70, allowanceM: 3 }
  const row = { ...heatingSchedule([loop])[0], totalM: 68, cutM: undefined, allowanceM: undefined }
  const lengthIssues = (shapes: RectShape[], scheduleRow = row, design?: { maxCircuitLengthM: number; allowanceM?: number }) =>
    checkHeatingPlan(shapes, [scheduleRow], design).issues.filter((issue) => issue.code === 'length')
  assert.equal(lengthIssues([loop]).length, 1, 'pipe design supplies the hard limit and reserve')
  const manifold: RectShape = { id: 'm', kind: 'rect', start: { x: 0, y: 0 }, end: { x: 120, y: 64 },
    heating: { ...heatingDefaults('manifold', 100), design: { maxCircuitLengthM: 80, allowanceM: 3 } } }
  assert.equal(lengthIssues([manifold, loop]).length, 0, 'manifold design takes precedence over pipe design')
  assert.equal(lengthIssues([manifold, loop], row, { maxCircuitLengthM: 70, allowanceM: 3 }).length, 1)
  assert.equal(lengthIssues([loop], { ...row, allowanceM: 0 }).length, 0, 'an explicit zero reserve remains zero')
  assert.equal(lengthIssues([loop], { ...row, cutM: 70.05 }).length, 0, 'an existing cut length already includes reserve')
})

test('keeps each circuit and pipe design independent without a global design', () => {
  const first = pipe('VV01', [{ x: 0, y: 100 }, { x: 7, y: 100 }, { x: 7, y: 180 }])
  const second = pipe('VV02', [{ x: 200, y: 100 }, { x: 207, y: 100 }, { x: 207, y: 180 }])
  first.heating!.design = { maxCircuitLengthM: 70, allowanceM: 3, minBendRadiusMm: 80 }
  second.heating!.design = { maxCircuitLengthM: 80, allowanceM: 1, minBendRadiusMm: 100 }
  first.heating!.bendRadiusMm = second.heating!.bendRadiusMm = 80
  const rows = heatingSchedule([first, second]).map((row) => ({ ...row, totalM: 68, cutM: undefined, allowanceM: undefined }))
  for (const shapes of [[first, second], [second, first]]) {
    const issues = checkHeatingPlan(shapes, rows).issues
    assert.deepEqual(issues.filter((issue) => issue.code === 'length').map((issue) => issue.circuits), [['VV01']])
    assert.deepEqual(issues.filter((issue) => issue.code === 'bend').map((issue) => issue.circuits), [['VV02']])
  }
  const global = checkHeatingPlan([first, second], rows, { maxCircuitLengthM: 80, allowanceM: 0, minBendRadiusMm: 80 })
  assert.ok(!global.issues.some((issue) => issue.code === 'length' || issue.code === 'bend'))
  const interrupted = new Error('stop row audit')
  assert.throws(() => checkHeatingPlan([], rows, undefined, [], { checkpoint: () => { throw interrupted } }),
    (error) => error === interrupted)
})

test('calculates schedule reserve separately for each circuit without a manifold design', () => {
  const first = pipe('VV01', [{ x: 0, y: 100 }, { x: 5440, y: 100 }])
  const second = pipe('VV02', [{ x: 0, y: 200 }, { x: 5440, y: 200 }])
  first.heating!.design = { maxCircuitLengthM: 70, allowanceM: 3 }
  second.heating!.design = { maxCircuitLengthM: 80, allowanceM: 1 }
  for (const shapes of [[first, second], [second, first]]) {
    const rows = heatingSchedule(shapes)
    assert.deepEqual(rows.map((row) => row.allowanceM), [3, 1])
    assert.deepEqual(rows.map((row) => row.cutM), rows.map((row) => row.totalM + row.allowanceM!))
    assert.deepEqual(checkHeatingPlan(shapes, rows).issues.filter((issue) => issue.code === 'length').map((issue) => issue.circuits), [['VV01']])
  }
  const manifold: RectShape = { id: 'm', kind: 'rect', start: { x: 0, y: 0 }, end: { x: 120, y: 64 },
    heating: { ...heatingDefaults('manifold', 100), design: { allowanceM: 2 } } }
  assert.deepEqual(heatingSchedule([manifold, first, second]).map((row) => row.allowanceM), [2, 2])
})

test('uses supplied room loads, explicit reserve and delta T and keeps assumptions in export', () => {
  const loop = pipe('VV01', [{ x: 0, y: 0 }, { x: 80, y: 0 }])
  const manifold: RectShape = { id: 'm', kind: 'rect', start: { x: 0, y: 100 }, end: { x: 120, y: 164 }, heating: { ...heatingDefaults('manifold'), automatic: true } }
  const estimated = heatingSchedule([loop, manifold])[0]
  assert.equal(estimated.flowEstimated, true)
  const special = { ...loop, heating: { ...loop.heating!, roomName: 'constructor', design: { roomHeatLoadsW: {} } } }
  assert.ok(Number.isFinite(heatingSchedule([special])[0].flowLmin))
  manifold.heating!.design = { roomHeatLoadsW: { Living: 1000 }, deltaTK: 10, allowanceM: 3 }
  const row = heatingSchedule([loop, manifold])[0]
  assert.equal(row.flowEstimated, false)
  assert.ok(Math.abs(row.flowLmin - estimated.flowLmin) < 1e-8)
  assert.equal(row.cutM, row.totalM + 3)
  const live = presentHeatingTables([loop, manifold]).find((s) => s.id === 'm')!
  const audit = live.heating!.audit!
  assert.ok(!audit.issues.some((i) => i.code === 'hydraulics'))
  assert.ok(audit.issues.some((i) => i.code === 'system'))
  const csv = heatingScheduleCSV([{ ...row, room: '=SUM(1;2)' }], audit)
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes('"\'=SUM(1;2)"'))
  assert.ok(csv.includes('Kniplengte'))
  const size = heatingTableSize(1), table: RectShape = { id: 't', kind: 'rect', start: { x: 0, y: 0 }, end: { x: size.width, y: size.height },
    heating: { ...heatingDefaults('table'), automatic: true, rows: [row], audit, design: manifold.heating!.design } }
  const markup = heatingMarkup(table)
  assert.ok(markup.includes('CONCEPT'))
  assert.ok(markup.includes('snijreserve'))
  assert.ok(markup.includes('Drukverlies'))
  assert.deepEqual(sanitizeHeatingAudit({ issues: [{ ...audit.issues[0], severity: 'bad' }] })?.issues, [])
})


test('softens short sideways jogs only across free floor', () => {
  const points = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 2 }, { x: 160, y: 2 }]
  const softened = softenHeatingJogs(points, 6.4, () => true, 2)
  assert.notDeepEqual(softened, points)
  assert.ok(heatingPipeGeometry(pipe('VV01', softened)).bends.every((bend) => bend.radiusMm >= 79.9))
  assert.deepEqual(softenHeatingJogs(points, 6.4, () => false, 2), points)
})


test('keeps product data when a single design field changes and after save/reopen', () => {
  const shape = pipe('VV01', [{ x: 0, y: 0 }, { x: 100, y: 0 }])
  shape.heating!.design = { product: 'Buis 16×2', minBendRadiusMm: 80, allowanceM: 3 }
  shape.heating!.manualRoute = true
  const changed = updateSelectionProperties([shape], { heating: { design: { deltaTK: 7 } } },
    { selectedIds: new Set([shape.id]), selectedId: shape.id, groupedSelection: false })[0]
  assert.deepEqual(changed.heating!.design, { product: 'Buis 16×2', minBendRadiusMm: 80, allowanceM: 3, deltaTK: 7 })
  const restored = sanitizeShapes(JSON.parse(JSON.stringify([changed])))[0]
  assert.deepEqual(restored.heating!.design, changed.heating!.design)
  assert.equal(restored.heating!.manualRoute, true)
  assert.ok(checkHeatingPlan([restored], heatingSchedule([restored as RectShape])).issues.some((i) => i.code === 'manual'))
})

test('paginates 24 existing circuits over readable A4 tables without losing rows', () => {
  const pipes = Array.from({ length: 24 }, (_, i) => pipe(`VV${String(i + 1).padStart(2, '0')}`, [{ x: 400, y: 400 + i * 20 }, { x: 800, y: 400 + i * 20 }]))
  const rows = heatingSchedule(pipes)
  let id = 0
  const tables = createHeatingScheduleTables(rows, { ...heatingDefaults('table'), name: 'Kringentabel' }, () => `table-${id++}`, { x: 80, y: 80 })
  assert.equal(tables.length, 2)
  assert.deepEqual(tables.flatMap((t) => t.heating!.rows!.map((r) => r.id)), rows.map((r) => r.id))
  for (const table of tables) {
    assert.ok(table.end.y - table.start.y <= 1384)
    table.heating!.sourcePageKey = 'plan'
    const live = presentHeatingTables([table], () => pipes)[0]
    assert.deepEqual(live.heating!.rows!.map((r) => r.id), table.heating!.rows!.map((r) => r.id))
    assert.equal(live.end.y, table.end.y)
  }
})

test('fits a standalone schedule to the page without stretching its rows or changing the source', () => {
  const pipes = Array.from({ length: 12 }, (_, i) => pipe(`VV${String(i + 1).padStart(2, '0')}`,
    [{ x: 400, y: 400 + i * 20 }, { x: 800, y: 400 + i * 20 }]))
  const [table] = createHeatingScheduleTables(heatingSchedule(pipes), heatingDefaults('table'), () => 'table', { x: 80, y: 80 })
  const before = structuredClone(table)
  const fitted = fitHeatingSchedulePage(table, { x: 80, y: 80, width: 2216, height: 1384 })
  assert.deepEqual(table, before)
  assert.equal(fitted.end.x - fitted.start.x, 2216)
  assert.equal(fitted.end.y - fitted.start.y, heatingTableSize(12).height)
  fitted.heating!.sourcePageKey = 'plan'
  const live = presentHeatingTables([fitted], () => pipes)[0] as RectShape
  assert.equal(live.end.y, fitted.end.y)
  assert.equal(live.heating!.rows!.length, 12)
  const markup = heatingMarkup(live)
  assert.match(markup, /width="2216"/)
  assert.match(markup, /Kniplengte/)
  assert.match(markup, /Richtdebiet/)
  assert.equal(fitHeatingSchedulePage(table, { x: 0, y: 0, width: 1000, height: 1000 }), table)
})

test('does not report a missing automatic circuit as an empty successful design', () => {
  const manifold: RectShape = { id: 'm', kind: 'rect', start: { x: 0, y: 0 }, end: { x: 120, y: 64 }, heating: { ...heatingDefaults('manifold'), automatic: true, circuits: 2 } }
  const audit = checkHeatingPlan([manifold], [])
  assert.equal(audit.errors, 2)
  assert.ok(audit.issues.every((i) => i.severity !== 'error' || i.code === 'continuity'))
})

test('a smooth short fillet is continuous, while a distant self-crossing remains an error', () => {
  const smooth = pipe('VV01', softenHeatingJogs([{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 2 }, { x: 160, y: 2 }], 6.4, () => true, 2))
  assert.ok(!checkHeatingPlan([smooth], []).issues.some((i) => i.code === 'collision'))
  const crossed = pipe('VV02', [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 100, y: 0 }])
  assert.ok(checkHeatingPlan([crossed], []).issues.some((i) => i.code === 'collision'))
})

test('focused geometry checks compare new pipes with existing ones without repeating unrelated checks', () => {
  const first = pipe('VV01', [{ x: 0, y: 40 }, { x: 120, y: 40 }])
  const second = pipe('VV02', [{ x: 40, y: 0 }, { x: 40, y: 120 }])
  const distant = pipe('VV03', [{ x: 600, y: 600 }, { x: 700, y: 600 }])
  const shapes = [first, second, distant]
  const full = checkHeatingPlan(shapes, [])
  assert.equal(full.issues.filter((issue) => issue.code === 'collision').length, 1, 'multi-bucket crossing must be reported once')
  const focused = checkHeatingPlan(shapes, [], undefined, [], { focusPipeIds: new Set([first.id]) })
  assert.deepEqual(focused.issues, full.issues)
  const later = checkHeatingPlan(shapes, [], undefined, [], { focusPipeIds: new Set([second.id, distant.id]) })
  assert.deepEqual(later.issues, full.issues, 'a focused pipe must also be compared with earlier unfocused pipes')
  const unchanged = checkHeatingPlan(shapes, [], undefined, [], { focusPipeIds: new Set([distant.id]) })
  assert.ok(!unchanged.issues.some((issue) => issue.code === 'collision'))
  const interrupted = new Error('stop geometry work')
  assert.throws(() => checkHeatingPlan(shapes, [], undefined, [], { checkpoint: () => { throw interrupted } }),
    (error) => error === interrupted)
})

test('candidate validation stops at the first conflict while the final audit still reports every conflict', () => {
  const shapes = [
    pipe('VV01', [{ x: 0, y: 40 }, { x: 120, y: 40 }]),
    pipe('VV02', [{ x: 40, y: 0 }, { x: 40, y: 120 }]),
    pipe('VV03', [{ x: 80, y: 0 }, { x: 80, y: 120 }])
  ]
  const full = checkHeatingPlan(shapes, [])
  assert.equal(full.issues.filter((issue) => issue.code === 'collision').length, 2)
  const early = checkHeatingPlan(shapes, [], undefined, [], { stopOnConflict: true })
  assert.equal(early.issues.length, 1)
  assert.deepEqual(early.issues[0], full.issues[0])
  assert.equal(early.errors, 1)
  assert.equal(early.reviews, 0)
})
