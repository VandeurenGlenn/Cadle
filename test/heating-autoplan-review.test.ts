import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewHeatingAutoplan } from '../src/editor/heating-autoplan-review.ts'
import { heatingDefaults } from '../src/editor/heating-plan.ts'
import type { AutomaticHeatingResult } from '../src/editor/automatic-heating-plan.ts'
import type { HeatingCheck } from '../src/editor/heating-checks.ts'
const proposal = (gapM2 = 0, issues: HeatingCheck[] = [], connectionMode: 'zone' | 'ports' = 'ports'): AutomaticHeatingResult => ({
  shapes: [{ kind:'rect', id:'m', start:{x:1,y:1}, end:{x:2,y:2}, heating:{ ...heatingDefaults('manifold'), connectionMode,
    audit: { issues, errors: issues.filter(i=>i.severity==='error').length, reviews: issues.filter(i=>i.severity==='review').length },
    coverage:{ step:1, gaps:[], rooms:[{ name:'Room', key:'room', eligibleM2:10, coveredM2:10-gapM2, gapM2, sampledMaxDistanceMm:120 }] } } },
    ...(['loop','supply','return'] as const).map(pipeRole => ({ kind:'rect' as const,id:pipeRole,start:{x:1,y:1},end:{x:2,y:2},
      heating:{...heatingDefaults('pipe'), circuitId:'VV01', pipeRole} }))],
  rows:[{id:'VV01',room:'Room',diameterMm:16,spacingMm:100,areaM2:10,loopM:50,supplyM:5,returnM:5,totalM:60,flowLmin:1}], tableOnSeparatePage:false, wallCrossings:0 })
const issue = (code:string): HeatingCheck => ({code,severity:'error',circuits:['VV01'],message:'test'})
test('complete audited geometry can be applied without a draft warning', () => {
  const review = reviewHeatingAutoplan(proposal(.1)); assert.equal(review.valid,true); assert.equal(review.needsReview,false)
})
test('gaps, open ends and hydraulic design errors are reviewable drafts, not quiet successes', () => {
  const review = reviewHeatingAutoplan(proposal(1,[issue('pump-head')],'zone'))
  assert.ok(review.valid && review.needsReview && review.openEnds);assert.equal(review.uncoveredRooms[0].name,'Room');assert.equal(review.designErrors[0].code,'pump-head')
})
test('invalid geometry or missing circuit audit cannot be automatically applied', () => {
  assert.equal(reviewHeatingAutoplan(proposal(0,[issue('continuity')])).valid,false)
  assert.equal(reviewHeatingAutoplan({...proposal(),rows:[]}).valid,false)
  const invalid = proposal(); invalid.rows[0].returnM = 0
  assert.equal(reviewHeatingAutoplan(invalid).valid,false)
})

test('a valid-looking schedule or stale audit cannot replace the actual circuits', () => {
  const missing = proposal(); missing.shapes = missing.shapes.filter(shape => shape.id !== 'return')
  assert.equal(reviewHeatingAutoplan(missing).valid, false)
  const duplicate = proposal(); duplicate.rows.push({...duplicate.rows[0]})
  assert.equal(reviewHeatingAutoplan(duplicate).valid, false)
  const wrongCircuit = proposal(); wrongCircuit.shapes[1].heating!.circuitId = 'VV02'
  assert.equal(reviewHeatingAutoplan(wrongCircuit).valid, false)
  const wrongLength = proposal(); wrongLength.rows[0].totalM = 120
  assert.equal(reviewHeatingAutoplan(wrongLength).valid, false)
  const emptyAudit = proposal(); emptyAudit.shapes[0].heating!.audit!.errors = 1
  assert.equal(reviewHeatingAutoplan(emptyAudit).valid, false)
  const wrongManifold = proposal(); wrongManifold.shapes[0].heating!.activeCircuitIds = ['VV02']
  assert.equal(reviewHeatingAutoplan(wrongManifold).valid, false)
})
test('safety-relevant review issues are not silently treated as a finished installation', () => {
  const review = reviewHeatingAutoplan(proposal(0,[{...issue('penetration'), severity:'review'}]))
  assert.ok(review.valid && review.needsReview)
  assert.equal(review.safetyReviews[0].code,'penetration')
})
