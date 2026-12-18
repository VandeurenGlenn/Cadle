import assert from 'node:assert/strict'
import test from 'node:test'
import { energyFlowArrows } from '../src/editor/export/energy-flow-arrows.ts'
import { presentHybridFlows, oneWireEnergyFlowSegments } from '../src/editor/onewire-energy-flow.ts'
import { buildOneWireTopology } from '../src/editor/layout/onewire-topology.ts'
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

test('legacy grid and meter follow a connected hybrid rail without changing stored directions', () => {
  const meter: SymbolShape = { id: 'm', kind: 'symbol', name: 'Meter', scale: 2,
    path: 'symbols/Consumption appliances/kWh meter.svg', position: { x: 600, y: 800 } }
  const inverter: SymbolShape = { ...meter, id: 'inv', path: 'symbols/Photovoltaic devices (≠AREI)/Bidirectional inverter.svg',
    position: { x: 300, y: 300 }, rotation: 180 }
  const [top, bottom] = oneWireSymbolConnectionAnchors(meter)
  const rail: LineShape = { id: 'rail', kind: 'line', groupId: 'onewire-kamrail-a',
    start: { x: 100, y: 600 }, end: { x: 900, y: 600 } }
  const ac = { ...lead, end: oneWireSymbolConnectionAnchors(inverter)[0].point }
  const incoming = { ...lead, id: 'meter-wire', start: { x: top.point.x, y: 600 }, end: top.point, sourceLink: undefined }
  const grid: LineShape = { ...lead, id: 'grid', start: bottom.point, end: { x: 100, y: bottom.point.y },
    sourceLink: { kind: 'board', id: 'main', role: 'grid-incoming' } }
  const scene = [grid, incoming, meter, rail, inverter, ac]
  const [supply, wire] = presentHybridFlows(scene) as LineShape[]
  for (const line of [supply, wire]) assert.equal(line.energyFlow, 'bidirectional')
  assert.deepEqual(oneWireEnergyFlowSegments(supply).find(f => f.source === 'default')?.from, grid.end)
  assert.deepEqual(oneWireEnergyFlowSegments(wire).find(f => f.source === 'default')?.from, top.point)
  assert.equal(grid.energyFlow, undefined)
  assert.equal(presentHybridFlows(scene.slice(0, -1))[0], grid)
  assert.equal(presentHybridFlows(scene.filter(s => s !== meter))[0], grid)
  const limited = { ...grid, energyFlow: 'reverse' as const }
  assert.equal(presentHybridFlows([limited, ...scene.slice(1)])[0], limited)
})

test('short incoming cables leave room for both a cable marker and an arrow', () => {
  for (const solar of [true, false]) {
    let n = 0
    const shapes = buildOneWireTopology({ version: 1, solar, consumers: true, residualBreaker: false,
      incomingCable: { conductors: 4, sectionMm2: 25, cableType: 'EXVB' } },
      { start: { x: 80, y: 700 }, end: { x: 920, y: 700 } }, () => String(++n))
    const grid = shapes.find(s => s.sourceLink?.role === 'grid-incoming')!
    const markup = energyFlowArrows([grid, ...shapes.filter(s => s.kind !== 'line')]).markup
    assert.ok(markup.includes(`data-energy-flow="${solar ? 'both' : 'single'}"`))
  }
})

test('feeds a second board from its labelled endpoint, including a branch at a bend', () => {
  const rcd: SymbolShape = { id: 'diff', kind: 'symbol', name: 'Diff', scale: 4, position: { x: 400, y: 800 },
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg' }
  const [top, bottom] = oneWireSymbolConnectionAnchors(rcd)
  const source = { x: 100, y: bottom.point.y }
  const main: LineShape = { ...lead, sourceLink: undefined, start: { x: 950, y: source.y }, end: source,
    connection: { kind: 'wire', via: [bottom.point] } }
  const output: LineShape = { ...main, id: 'out', start: top.point, end: { x: top.point.x, y: 400 }, connection: { kind: 'wire' } }
  const scene = presentHybridFlows([main, output, rcd, { kind: 'text', id: 'note', text: 'VAN BLAD 14',
    position: { x: source.x, y: source.y + 28 } }])
  assert.equal((scene[0] as LineShape).energyFlow, 'reverse')
  assert.equal((scene[1] as LineShape).energyFlow, 'forward')
  assert.equal(presentHybridFlows([main, output, rcd])[1], output)
})

test('an unused reserve breaker has no flow and meter taps follow the trunk', () => {
  const breaker: SymbolShape = { id: 'breaker', kind: 'symbol', name: 'Automaat', scale: 4, position: { x: 700, y: 700 },
    path: 'symbols/Protection devices/Automaat.svg' }
  const [top, bottom] = oneWireSymbolConnectionAnchors(breaker)
  const feed: LineShape = { ...lead, id: 'feed', end: bottom.point, sourceLink: { kind: 'board', id: 'O', role: 'breaker-feed' } }
  const tap: LineShape = { ...lead, id: 'meter', sourceLink: undefined, start: lead.end, end: { x: 450, y: 300 } }
  const scene = presentHybridFlows([feed, tap, lead, breaker, { kind: 'text', id: 'note', text: 'Reserve',
    position: { x: top.point.x, y: top.point.y - 20 } }])
  assert.deepEqual(oneWireEnergyFlowSegments(scene[0] as LineShape), [])
  assert.equal((scene[1] as LineShape).energyFlow, 'forward')
  assert.equal(feed.sourceLink?.role, 'breaker-feed')
})
