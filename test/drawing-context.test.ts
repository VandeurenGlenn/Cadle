import test from 'node:test'
import assert from 'node:assert/strict'
import { drawingContextForPage, drawingActionVisible, drawingToolAllowed, moreActionVisible, fileActionVisible, primaryArchitecturalActions } from '../src/editor/drawing-context.ts'

test('drawing contexts distinguish schematic, plan and generated schedules', () => {
  assert.equal(drawingContextForPage({ pageType: 'onewire' }), 'onewire')
  assert.equal(drawingContextForPage({ pageType: 'groundplan', heatingPlanOf: 'base' }), 'heating-plan')
  assert.equal(drawingContextForPage({ pageType: 'groundplan', heatingScheduleOf: 'base' }), 'heating-schedule')
  assert.equal(drawingContextForPage({ pageType: 'circuit-schedule' }), 'circuit-schedule')
  assert.equal(drawingContextForPage({ pageType: 'groundplan' }), 'groundplan')
})

test('tool and menu policy keeps unrelated actions out of every drawing context', () => {
  for (const action of primaryArchitecturalActions) {
    assert.equal(drawingActionVisible('groundplan', action), true)
    assert.equal(drawingActionVisible('onewire', action), false)
  }
  assert.equal(drawingActionVisible('onewire', 'draw-heating-auto'), false)
  assert.equal(drawingToolAllowed('onewire', 'wall'), false)
  assert.equal(drawingToolAllowed('groundplan', 'onewire'), false)
  assert.equal(drawingToolAllowed('heating-plan', 'heating-pipe'), true)
  assert.equal(drawingActionVisible('heating-plan', 'draw-window'), false)
  assert.equal(drawingActionVisible('heating-schedule', 'draw-heating-pipe'), false)
  assert.equal(moreActionVisible('groundplan', 'describe-one-wire'), false)
  assert.equal(moreActionVisible('onewire', 'water-plan'), false)
  assert.equal(moreActionVisible('groundplan', 'create-heating-plan'), false)
  assert.equal(fileActionVisible('onewire', 'import-roomplan'), false)
})
