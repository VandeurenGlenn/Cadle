import assert from 'node:assert/strict'
import test from 'node:test'
import { connectionDefaults, connectionLabel, connectionPoints, connectionSegments, sanitizeConnection } from '../src/editor/model/electrical-connection.ts'
import { cloneShape, sanitizeShapes, scaleShape, shapeBounds } from '../src/editor/model/model.ts'
import { updateSelectionProperties } from '../src/editor/interaction/selection-properties.ts'
import { electricalConnectionMarkup } from '../src/editor/electrical-connection-markup.ts'
import { shapeMarkup } from '../src/editor/export/svg-export.ts'
import { reconcileGeneratedOneWire } from '../src/editor/layout/onewire-regeneration.ts'
import { alignDifferentialCableLabels, presentConnectionLabels } from '../src/editor/layout/connection-label-presentation.ts'
import type { LineShape, Shape, TextShape } from '../src/editor/model/types.ts'
import { buildOneWireTopology } from '../src/editor/layout/onewire-topology.ts'

test('meter-cable captions remain independent of grid EXVB captions through edits and regeneration', () => {
  let id = 0
  const plan = { version: 1 as const, residualBreaker: false, solar: false, consumers: true,
    incomingCable: { conductors: 4, sectionMm2: 10, cableType: 'EXVB' as const },
    meterCable: { conductors: 4, sectionMm2: 16, cableType: 'XVB' as const } }
  const build = () => buildOneWireTopology(plan, { start: { x: 100, y: 500 }, end: { x: 900, y: 500 } }, () => `${++id}`)
  const shapes = build()
  const meter = shapes.find((shape) => shape.sourceLink?.role === 'incoming') as LineShape
  const grid = shapes.find((shape) => shape.sourceLink?.role === 'grid-incoming') as LineShape
  meter.connection = { ...meter.connection!, name: 'Voeding kast', showLabel: false }
  grid.connection = { ...grid.connection!, name: 'Netkabel', showLabel: true }
  const label = (shapes: Shape[], role: string) => shapes.find((shape) => shape.sourceLink?.role === role) as TextShape
  const regenerated = presentConnectionLabels(sanitizeShapes(reconcileGeneratedOneWire(shapes, build()).shapes))
  assert.equal(label(regenerated, 'meter-cable-label').text, 'Voeding kast')
  assert.equal(label(regenerated, 'meter-cable-label').hidden, true)
  assert.equal(label(regenerated, 'incoming-cable-label').text, 'Netkabel')
  assert.equal(label(regenerated, 'incoming-cable-label').hidden, false)
  assert.equal((regenerated.find((shape) => shape.id === meter.id) as LineShape).connection?.labelOwner, 'meter')
  const legacy = build()
  const oldMeter = legacy.find((shape) => shape.sourceLink?.role === 'incoming') as LineShape
  oldMeter.connection = { kind: 'wire', showLabel: false }
  const upgraded = presentConnectionLabels(reconcileGeneratedOneWire(legacy, build()).shapes)
  assert.equal((upgraded.find((shape) => shape.id === oldMeter.id) as LineShape).connection?.kind, 'cable')
  assert.equal(label(upgraded, 'meter-cable-label').text, '4x16 mm² XVB')
  assert.equal(Boolean(label(upgraded, 'meter-cable-label').hidden), false)
})

test('PV cable captions follow the connection and survive topology regeneration', () => {
  let id = 0
  const plan = { version: 1 as const, residualBreaker: false, solar: true, consumers: false,
    solarCable: { conductors: 3, sectionMm2: 4, cableType: 'XVB' as const } }
  const build = () => buildOneWireTopology(plan,
    { start: { x: 100, y: 500 }, end: { x: 900, y: 500 } }, () => `pv-${++id}`)
  const shapes = build()
  const connection = shapes.find((shape) => shape.sourceLink?.role === 'solar-breaker-to-inverter') as LineShape
  connection.connection = { ...connection.connection!, sectionMm2: 6, installation: 'conduit' }
  const dc = shapes.find((shape) => shape.sourceLink?.role === 'solar-inverter-to-panels') as LineShape
  dc.connection = { ...dc.connection!, cableType: 'H1Z2Z2-K', conductors: 2, sectionMm2: 6, installation: 'on-wall' }
  plan.solarCable.sectionMm2 = 6
  const regenerated = presentConnectionLabels(sanitizeShapes(reconcileGeneratedOneWire(shapes, build()).shapes))
  const label = regenerated.find((shape) => shape.sourceLink?.role === 'solar-cable-label')
  assert.equal(label?.kind === 'text' ? label.text : undefined, 'PV-kabel AC:\n3G6 mm² XVB\nIn buis')
  assert.equal((regenerated.find((shape) => shape.id === dc.id) as LineShape).connection?.installation, 'on-wall')
  assert.equal((regenerated.find((shape) => shape.id === connection.id) as LineShape).connection?.labelOwner, 'solar')
})

const cable = (): LineShape => ({ id: 'cable', kind: 'line', start: { x: 100, y: 200 }, end: { x: 500, y: 200 },
  stroke: '#000000', strokeWidth: 2, connection: connectionDefaults('cable') })

test('upward differential labels start level with the breaker on their rail without moving the cable marker', () => {
  const feed: LineShape = { ...cable(), end: { x: 100, y: 20 }, oneWireRailId: 'rail',
    sourceLink: { kind: 'circuit', id: 'diff', role: 'differential-wire' } }
  const caption: TextShape = { id: 'caption', kind: 'text', text: '3G2.5 mm² VOB', rotation: -90,
    textAnchor: 'start', position: { x: 320, y: 198 }, oneWireRailId: 'rail',
    sourceLink: { kind: 'board', id: 'B', role: 'cable-section' } }
  const other = { ...caption, id: 'other', oneWireRailId: 'other', position: { x: 150, y: 215 } }
  const [aligned] = alignDifferentialCableLabels([feed, other, caption])
  assert.ok(aligned.kind === 'line')
  const markup = electricalConnectionMarkup(aligned, false)
  assert.match(markup, /connection-label" x="136" y="198" transform="rotate\(-90 136 198\)" text-anchor="start"/)
  assert.match(markup, /translate\(100 110\)/)
  assert.equal(shapeMarkup(aligned, false), markup)
  assert.equal(feed.cableLabelPosition, undefined)
  const down = { ...feed, end: { x: 100, y: 380 } }
  assert.equal(alignDifferentialCableLabels([down, caption])[0], down)
})

test('connections retain their properties through editing, cloning, resizing and persistence', () => {
  const source = cable()
  const updated = updateSelectionProperties([source], { connection: { sectionMm2: 6, conductors: 5 } },
    { selectedId: source.id, selectedIds: new Set([source.id]), groupedSelection: false })![0] as LineShape
  assert.equal(connectionLabel(updated.connection!), '5G6 mm² XVB')
  assert.equal(source.connection!.sectionMm2, 2.5)
  assert.deepEqual((sanitizeShapes([updated])[0] as LineShape).connection, updated.connection)
  const clone = cloneShape(updated) as LineShape
  clone.connection!.sectionMm2 = 10
  assert.equal(updated.connection!.sectionMm2, 6)
  assert.deepEqual((scaleShape(updated, 2, 2) as LineShape).connection, updated.connection)
  assert.equal(sanitizeConnection({ kind: 'invalid' }), undefined)
  assert.deepEqual(sanitizeConnection({ kind: 'cable', sectionMm2: -4, conductors: 1.5 }), { kind: 'cable' })
})

test('bridge geometry follows its real terminals and its raised route is included in the bounds', () => {
  const bridge = { ...cable(), connection: connectionDefaults('bridge') }
  assert.deepEqual(connectionPoints(bridge), [{ x: 100, y: 200 }, { x: 100, y: 176 }, { x: 500, y: 176 }, { x: 500, y: 200 }])
  assert.equal(connectionSegments(bridge).length, 3)
  assert.equal(shapeBounds(bridge).y, 176)
  assert.equal(shapeBounds(bridge).height, 24)
  const branch = { ...cable(), connection: connectionDefaults('branch') }
  assert.match(electricalConnectionMarkup(branch, false), /class="connection-junction" cx="100" cy="200"/)
})

test('connection exports use the same markup and safely escape editable names', () => {
  const source = cable()
  source.connection!.name = '<Kabel & keuken>'
  const markup = electricalConnectionMarkup(source, false)
  assert.equal(shapeMarkup(source, false), markup)
  assert.match(markup, /&lt;Kabel &amp; keuken&gt;/)
  assert.match(markup, /data-connection-kind="cable"/)
  assert.match(markup, /stroke-width:2px/)
  assert.ok(shapeBounds(source).y < source.start.y - 20)
})

test('regeneration updates circuit sizes and preserves custom connection presentation', () => {
  const previous = { ...cable(), generationKey: 'board:A:trunk' }
  previous.connection = { ...previous.connection!, name: 'Keuken', showLabel: false }
  const fresh = { ...cable(), id: 'fresh', generationKey: previous.generationKey,
    connection: { ...connectionDefaults('cable'), sectionMm2: 6 } }
  const result = reconcileGeneratedOneWire([previous], [fresh]).shapes[0] as LineShape
  assert.equal(result.id, previous.id)
  assert.equal(result.connection!.sectionMm2, 6)
  assert.equal(result.connection!.name, 'Keuken')
  assert.equal(result.connection!.showLabel, false)
})

test('a generated cable owns its existing caption without producing a second label', () => {
  const owner = { ...cable(), sourceLink: { kind: 'board' as const, id: 'A', role: 'trunk' },
    connection: { ...connectionDefaults('cable'), labelOwner: 'circuit' as const, name: 'Voeding keuken', showLabel: false } }
  const caption = { id: 'caption', kind: 'text' as const, position: { x: 0, y: 0 }, text: 'old',
    sourceLink: { kind: 'board' as const, id: 'A', role: 'cable-section' } }
  const result = presentConnectionLabels([owner, caption])
  assert.equal(result[1].kind === 'text' && result[1].text, 'Voeding keuken')
  assert.equal(result[1].hidden, true)
  assert.doesNotMatch(electricalConnectionMarkup(owner, false), /class="connection-label"/)
  assert.doesNotMatch(electricalConnectionMarkup(owner, false), /connection-cable-marker/)
  assert.equal(caption.text, 'old')
})

test('keeps battery wire captions clear of the inverter in the editor and export', () => {
  const wire: LineShape = { id: 'battery', kind: 'line', start: { x: 219, y: 521 }, end: { x: 162, y: 521 },
    energyFlow: 'bidirectional', energySource: 'mixed',
    connection: { kind: 'wire', sectionMm2: 6, conductors: 1, fireClass: 'Cca', showLabel: true } }
  for (const shape of [wire, { ...wire, start: wire.end, end: wire.start,
    sourceLink: { kind: 'device' as const, id: 'inv', role: 'solar-battery-connection' } }]) {
    const svg = electricalConnectionMarkup(shape, false)
    assert.match(svg, /class="connection-label" x="211" y="569"[^>]+text-anchor="end"/)
    assert.match(svg, />6 mm² Cca</)
    const bounds = shapeBounds(shape)
    assert.equal(bounds.x + bounds.width, 219)
    assert.ok(bounds.y + bounds.height >= 569)
  }
  assert.match(electricalConnectionMarkup({ ...wire, energyFlow: 'forward' }, false), /text-anchor="middle"/)
})

test('keeps H1Z2Z2-K intact for both wire and cable labels after saving', () => {
  for (const kind of ['wire', 'cable']) {
    const saved = sanitizeConnection({ kind, conductors: 2, sectionMm2: 6, cableType: 'H1Z2Z2-K' })!
    assert.equal(connectionLabel(saved), '2 × 1 × 6 mm² H1Z2Z2-K')
    assert.equal(connectionLabel({ ...saved, sectionMm2: 4, fireClass: 'Cca' }), '2 × 1 × 4 mm² H1Z2Z2-K Cca')
  }
})
