import assert from 'node:assert/strict'
import test from 'node:test'
import { energyFlowArrows } from '../src/editor/export/energy-flow-arrows.ts'
import { buildSvgDocument } from '../src/editor/export/svg-export.ts'
import { PAPER_PRESETS } from '../src/editor/constants.ts'
import type { LineShape, SymbolShape } from '../src/editor/model/types.ts'
import { oneWireSymbolConnectionAnchors } from '../src/editor/layout/onewire-connections.ts'
import type { Project } from '../src/types.ts'

const lead: LineShape = { id: 'lead', kind: 'line', start: { x: 300, y: 600 }, end: { x: 300, y: 300 },
  connection: { kind: 'wire', showLabel: false }, sourceLink: { kind: 'board', id: 'C', role: 'trunk' } }

test('PDF shows one fixed consumer arrow for both supply scenarios, only on one-wire pages', () => {
  const options = { shapes: [lead], paper: PAPER_PRESETS['a4-landscape'], selectedShape: null,
    worldWidth: 2376, worldHeight: 1680, pageKey: 'wire',
    project: { pages: { wire: { pageType: 'onewire' }, plan: { pageType: 'groundplan' } } } as Project }
  const svg = buildSvgDocument({ ...options, showEnergyFlow: true })
  assert.equal(svg.match(/data-energy-flow=/g)?.length, 1)
  assert.match(svg, /data-energy-flow="single" transform="translate\(300 450\) rotate\(-90\)"/)
  assert.match(svg, /LEGENDE/)
  assert.match(svg, /Energiestroom in één/)
  assert.doesNotMatch(svg, /beide richtingen/)
  assert.doesNotMatch(buildSvgDocument(options), /data-energy-flow|Energiestroom/)
  assert.doesNotMatch(buildSvgDocument({ ...options, showEnergyFlow: true, pageKey: 'plan' }), /data-energy-flow|Energiestroom/)
})

test('hybrid AC and battery get opposed arrows, PV points to the inverter', () => {
  const inverter: SymbolShape = { id: 'inv', kind: 'symbol', name: 'Hybrid', rotation: 180, scale: 2,
    path: 'symbols/Photovoltaic devices (≠AREI)/Bidirectional inverter.svg', position: { x: 300, y: 300 } }
  const [ac, dc] = oneWireSymbolConnectionAnchors(inverter)
  const cable: LineShape = { ...lead, end: ac.point, energyFlow: 'reverse', energySource: 'generator' }
  const pv: LineShape = { ...cable, id: 'pv', start: dc.point, end: { x: 300, y: 100 }, sourceLink: undefined }
  const battery: LineShape = { ...lead, id: 'battery', start: { x: 275, y: 300 }, end: { x: 100, y: 300 },
    energyFlow: 'bidirectional', energySource: 'mixed', sourceLink: undefined }
  const { markup, legend } = energyFlowArrows([inverter, cable, pv, battery,
    { id: 'label', kind: 'text', position: { x: 336, y: 600 }, text: '5G16 mm² EXVB', rotation: -90, scale: 20 / 18 }])
  assert.deepEqual(legend.map(entry => entry.caption), ['Energiestroom in één richting', 'Energiestroom in beide richtingen'])
  assert.equal(markup.match(/data-energy-flow="both"/g)?.length, 2)
  assert.match(markup, /data-energy-flow="single"[^>]+rotate\(90\)/)
  assert.equal(cable.energyFlow, 'reverse')
})

test('avoids junctions and suppresses short, hidden and unknown leads', () => {
  const tap = { ...lead, id: 'tap', start: { x: 300, y: 450 }, end: { x: 400, y: 450 }, sourceLink: undefined }
  const { markup: arrows } = energyFlowArrows([lead, tap])
  assert.doesNotMatch(arrows, /translate\(300 450\)/)
  assert.match(arrows, /data-energy-flow="single"/)
  assert.equal(energyFlowArrows([tap, { ...lead, hidden: true }, { ...lead, end: { x: 300, y: 590 } }]).legend.length, 0)
})
