import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Point, RectShape, Shape } from '../src/editor/model/types.ts'
import type { HeatingSpiralField } from '../src/editor/heating-spiral.ts'
import { sanitizeShapes, shapeBounds } from '../src/editor/model/model.ts'
import { buildHeatingGrid, heatingCurveWallConflict } from '../src/editor/heating-routing.ts'
import { routeHeatingBundle } from '../src/editor/heating-bundle.ts'
import { refineHeatingConnectionBundle } from '../src/editor/heating-connection-refinement.ts'
import { heatingObstacleBounds } from '../src/editor/heating-openings.ts'
import { createHeatingPipe, heatingPipeData } from '../src/editor/heating-pipe.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import { heatingFieldEntryGuards, type HeatingFieldEntryGuardWork } from '../src/editor/heating-field-entry-guards.ts'
import { joinHeatingFieldPatch } from '../src/editor/heating-field-patch.ts'
import { checkHeatingPlan } from '../src/editor/heating-checks.ts'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/heating-shared-doorway.json', import.meta.url), 'utf8'))
const scene = sanitizeShapes(fixture.scene) as Shape[], scale = 100, source = fixture.source
const settings = fixture.settings
const native = buildHeatingGrid(scene, scale, 100, source, { pipeDiameterMm: 16, minBendRadiusMm: 80 })
const obstacles = heatingObstacleBounds(scene, shapeBounds)
const pipe = (id: string, points: Point[]) => createHeatingPipe(id, points,
  { ...heatingPipeData(scale), ...settings, automatic: true, pipeRole: 'loop', circuitId: id })
const raster = (points: readonly Point[]) => {
  const cells: number[] = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (native.step / 2)))
    for (let n = i === 1 ? 0 : 1; n <= count; n++) {
      const cell = native.index({ x: a.x + (b.x - a.x) * n / count, y: a.y + (b.y - a.y) * n / count })
      if (cell >= 0 && cells.at(-1) !== cell) cells.push(cell)
    }
  }
  return cells
}

test('a guarded doorway can resume its stricter source-room fallback', () => {
  const host = pipe('host', fixture.host.points), patch = pipe('patch', fixture.patch.points)
  const pause = new Error('pause strict source-room search'), work: HeatingFieldEntryGuardWork = {}
  let paused = false
  const options = { obstacles, work, searchKey: 'strict-doorway',
    onSearch: (attempt: string) => {
      if (!paused && attempt.includes(':strict:')) { paused = true; throw pause }
    } }
  assert.throws(() => heatingFieldEntryGuards(native, scene, host, [host, patch], new Set([6]), source, settings, scale,
    { ...options, checkpoint: () => {} }), (error) => error === pause)
  const guards = heatingFieldEntryGuards(native, scene, host, [host, patch], new Set([6]), source, settings, scale,
    { ...options, checkpoint: () => {} })
  assert.ok(guards?.length === 2)
  assert.equal(checkHeatingPlan([host, ...guards], [], settings.design, obstacles).errors, 0)
})

test('a paused physical splice retains its completed bridges', { timeout: 120_000 }, (t) => {
  const stackLimit = Error.stackTraceLimit
  Error.stackTraceLimit = 50
  t.after(() => { Error.stackTraceLimit = stackLimit })
  const host: HeatingSpiralField = { ...structuredClone(fixture.host), cells: raster(fixture.host.points) }
  const patch: HeatingSpiralField = { ...structuredClone(fixture.patch), cells: raster(fixture.patch.points) }
  const completeM = (job: HeatingSpiralField) => heatingPipeGeometry(pipe('length', job.points!)).length * scale / 8000
  const freshGrid = () => ({ ...native, wall: native.wall.slice() })
  const uninterrupted = [structuredClone(host)]
  assert.equal(joinHeatingFieldPatch(uninterrupted, patch, freshGrid(), scene, settings, scale,
    { source, feedPipes: [], checkpoint() {}, obstacles, raster, completeM }), true)

  const grid = freshGrid(), resumed = [structuredClone(host)], pause = new Error('pause final splice audit')
  let paused = false, inResume = false, bridgeChecks = 0, accessChecks = 0, reachedAudit = false
  const checkpoint = () => {
    const stack = new Error().stack ?? ''
    if (stack.includes('heatingFieldEntryGuards')) return
    if (inResume && !reachedAudit && stack.includes('routeHeating')) bridgeChecks++
    if (inResume && !reachedAudit && stack.includes('heatingAccessDistances')) accessChecks++
    if (stack.includes('checkHeatingPlan')) {
      if (!paused) { paused = true; throw pause }
      if (inResume) reachedAudit = true
    }
  }
  const options = { source, feedPipes: [], checkpoint, obstacles, raster, completeM }
  assert.throws(() => joinHeatingFieldPatch(resumed, patch, grid, scene, settings, scale, options), (error) => error === pause)
  assert.deepEqual(resumed, [host], 'an interrupted audit cannot publish a partially checked coil')
  inResume = true
  assert.equal(joinHeatingFieldPatch(resumed, patch, grid, scene, settings, scale, options), true)
  assert.ok(reachedAudit)
  assert.equal(bridgeChecks, 0, 'resuming the audit does not reroute completed bridges')
  assert.equal(accessChecks, 0, 'completed access-distance searches are retained')
  assert.deepEqual(resumed, uninterrupted)
  const coil = pipe('resumed', resumed[0].points!)
  assert.equal(checkHeatingPlan([coil], [], settings.design, obstacles).errors, 0)
  assert.equal(heatingCurveWallConflict(grid, heatingPipeGeometry(coil).pieces, { permittedWallCells: new Set() }), undefined)
})

test('a bridge interrupted during arc routing resumes its search frontier', { timeout: 120_000 }, (t) => {
  const stackLimit = Error.stackTraceLimit
  Error.stackTraceLimit = 50
  t.after(() => { Error.stackTraceLimit = stackLimit })
  const host: HeatingSpiralField = { ...structuredClone(fixture.host), cells: raster(fixture.host.points) }
  const patch: HeatingSpiralField = { ...structuredClone(fixture.patch), cells: raster(fixture.patch.points) }
  const grid = { ...native, wall: native.wall.slice() }, jobs = [structuredClone(host)]
  const completeM = (job: HeatingSpiralField) => heatingPipeGeometry(pipe('length', job.points!)).length * scale / 8000
  const pause = new Error('pause bridge search')
  let phase = 0
  const checkpoint = () => {
    if (phase === 2) return
    const stack = new Error().stack ?? ''
    if (stack.includes('heatingFieldEntryGuards') || !stack.includes('routeWithArcs')) return
    if (phase === 0 && stack.includes('search (')) { phase = 1; throw pause }
    if (phase === 1 && stack.includes('Object.search (')) { phase = 2; throw pause }
    if (phase === 1 && stack.includes('search (')) assert.fail('the interrupted bridge search restarted')
  }
  const noProbe = { ...settings, edgeMm: 0 }
  const options = { source, feedPipes: [], checkpoint, obstacles, raster, completeM }
  assert.throws(() => joinHeatingFieldPatch(jobs, patch, grid, scene, noProbe, scale, options), (error) => error === pause)
  assert.throws(() => joinHeatingFieldPatch(jobs, patch, grid, scene, noProbe, scale, options), (error) => error === pause)
  assert.equal(phase, 2)
  assert.equal(joinHeatingFieldPatch(jobs, patch, grid, scene, noProbe, scale, options), true)
  const coil = pipe('resumed-bridge', jobs[0].points!)
  assert.equal(checkHeatingPlan([coil], [], settings.design, obstacles).errors, 0)
  assert.equal(heatingCurveWallConflict(grid, heatingPipeGeometry(coil).pieces, { permittedWallCells: new Set() }), undefined)
})

test('an actual small-room splice keeps both R80 feeds reachable through its doorway', { timeout: 120_000 }, () => {
  const deadline = Date.now() + 110_000
  const checkpoint = () => assert.ok(Date.now() < deadline, 'the fixture must complete within its bounded routing budget')
  const host: HeatingSpiralField = { ...structuredClone(fixture.host), cells: raster(fixture.host.points) }
  const patch: HeatingSpiralField = { ...structuredClone(fixture.patch), cells: raster(fixture.patch.points) }
  const original = JSON.stringify([host, patch]), hostPipe = pipe('host', host.points!)
  const guards = heatingFieldEntryGuards(native, scene, hostPipe, [hostPipe, pipe('patch', patch.points!)], new Set([6]),
    source, settings, scale, { obstacles, checkpoint })
  assert.ok(guards?.length === 2)
  assert.equal(checkHeatingPlan([hostPipe, ...guards], [], settings.design, obstacles).errors, 0)
  const trapped = pipe('host', fixture.trapped)
  assert.equal(checkHeatingPlan([trapped], [], settings.design, obstacles).errors, 0, 'body geometry alone misses the closed mouth')
  assert.ok(checkHeatingPlan([trapped, ...guards], [], settings.design, obstacles).errors > 0,
    'the old connector crosses the actual reserved return escape')
  const jobs = [structuredClone(host)]
  const joined = joinHeatingFieldPatch(jobs, patch, native, scene, settings, scale, { source, feedPipes: [], checkpoint,
    obstacles, raster, completeM: (job) => heatingPipeGeometry(pipe('length', job.points!)).length * scale / 8000 })
  assert.equal(joined, true)
  let hitChecks = 0
  const hitOptions = { source, feedPipes: [], checkpoint: () => { hitChecks++ }, obstacles, raster,
    completeM: (job: HeatingSpiralField) => heatingPipeGeometry(pipe('length', job.points!)).length * scale / 8000 }
  const replay = [structuredClone(host)]
  assert.equal(joinHeatingFieldPatch(replay, patch, native, scene, settings, scale, hitOptions), true)
  assert.equal(hitChecks, 1, 'a completed join prefix resumes without repeating its route search')
  assert.deepEqual(replay, jobs)
  replay[0].points![0].x += 1
  const another = [structuredClone(host)]
  assert.equal(joinHeatingFieldPatch(another, patch, native, scene, settings, scale, hitOptions), true)
  assert.deepEqual(another, jobs, 'callers never mutate a cached result through returned arrays')
  const paused = new Error('cooperative pause')
  assert.throws(() => joinHeatingFieldPatch([structuredClone(host)], patch, native, scene, settings, scale,
    { ...hitOptions, checkpoint: () => { throw paused } }), (error) => error === paused)
  assert.equal(JSON.stringify([host, patch]), original, 'source fields are immutable')
  assert.equal(jobs.length, 1)
  const coil = pipe('host', jobs[0].points!), geometry = heatingPipeGeometry(coil)
  assert.deepEqual([geometry.points[0], geometry.points.at(-1)], [host.points![0], host.points!.at(-1)])
  assert.equal(checkHeatingPlan([coil, ...guards], [], settings.design, obstacles).errors, 0)
  assert.equal(heatingCurveWallConflict(native, geometry.pieces, { permittedWallCells: new Set() }), undefined)
  assert.ok(geometry.bends.every((bend) => bend.radiusMm >= 79.9))
  const paired = [geometry.points[0], geometry.points.at(-1)!].map((head, i) => {
    const next = i ? geometry.points.at(-2)! : geometry.points[1], length = Math.hypot(head.x - next.x, head.y - next.y)
    return [native.index(head), native.index({ x: head.x + (head.x - next.x) / length * native.step,
      y: head.y + (head.y - next.y) / length * native.step })]
  })
  const roots = fixture.sourceStubs as number[][]
  const permittedWallCells = new Set<number>(fixture.permittedWallCells)
  const flows = routeHeatingBundle(native, roots.map((stub) => stub[0]), paired.map((stub) => stub.at(-1)!), native.obstacle, { checkpoint, allowWalls: true, permittedWallCells })
  assert.ok(flows)
  const physical = refineHeatingConnectionBundle(native, flows, roots, paired, [coil], settings, scale, {
    sourcePosition: source, sourceRadiusMm: 1500, permittedWallCells, preserved: fixture.others as RectShape[],
    obstacles, checkpoint })
  assert.deepEqual(physical.refined, [0, 1], 'both actual feeds remain possible with every neighbouring coil present')
  assert.deepEqual(physical.failures, [])
})
