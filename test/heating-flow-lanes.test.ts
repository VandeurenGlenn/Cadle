import assert from 'node:assert/strict'
import test from 'node:test'
import type { Point } from '../src/editor/model/types.ts'
import { heatingRoundedFlowCandidates, offsetHeatingFlowGuide, openHeatingFlowTerminal, roundHeatingFlowInlet,
  shiftHeatingInletLane, smoothHeatingFlowLanes } from '../src/editor/heating-flow-lanes.ts'

test('rounded inlet candidates retain their eager ordering and defer unused partner work', () => {
  const guide = [[0, 0], [0, 60], [1.6, 60], [1.6, 71.2], [15.2, 71.2], [15.2, 75]]
    .map(([x, y]) => ({ x, y }))
  const partner = [[-4, 0], [-4, 60], [-2.4, 60], [-2.4, 71.2], [11.2, 71.2], [11.2, 75]]
    .map(([x, y]) => ({ x, y }))
  const radius = 6.4, diameter = 1.28, step = .8, nativeStep = 1.6
  const end = guide.at(-1)!
  const exactEnd = (path: Point[]) => {
    const result = path.map((p) => ({ ...p })), last = result.at(-1)!, previous = result.at(-2)
    if (previous) {
      if (Math.abs(previous.x - last.x) < 1e-7) previous.x = end.x
      else if (Math.abs(previous.y - last.y) < 1e-7) previous.y = end.y
    }
    result[result.length - 1] = { ...end }
    return result
  }
  const offsets = [0, -radius / 2, radius / 2, -radius, radius]
  const rounded = offsets.map((offset) => smoothHeatingFlowLanes(guide, radius, offset))
  const eager = [guide, ...rounded, ...openHeatingFlowTerminal(guide, radius, step)]
  for (const width of [diameter, nativeStep, nativeStep * 1.5, nativeStep * 2]) for (const sign of [1, -1]) {
    const adjacent = offsetHeatingFlowGuide(partner, width * sign)
    if (!adjacent) continue
    const path = exactEnd(adjacent)
    eager.push(...offsets.map((offset) => smoothHeatingFlowLanes(path, radius, offset)),
      ...openHeatingFlowTerminal(path, radius, step))
  }
  for (const path of rounded) for (const inlet of roundHeatingFlowInlet(path, radius))
    eager.push(inlet, ...[...shiftHeatingInletLane(inlet, radius, nativeStep)].slice(0, 16))
  assert.ok(eager.length > 6)
  assert.deepEqual([...heatingRoundedFlowCandidates(guide, partner, radius, diameter, step, nativeStep, exactEnd)], eager)

  const unusedPartner = new Proxy(partner, { get: () => { throw new Error('partner was evaluated') } })
  const candidates = heatingRoundedFlowCandidates(guide, unusedPartner, radius, diameter, step, nativeStep, exactEnd)
  assert.deepEqual(Array.from({ length: 6 }, () => candidates.next().value), eager.slice(0, 6))
  candidates.return(undefined)
})
