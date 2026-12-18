import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeCircuitSchedule, buildCircuitSchedulePages, buildCircuitScheduleSvgs, cabinetLayoutItems, cabinetModulesPerRow, cabinetSymbols, circuitScheduleDescription, circuitScheduleEditorItems, circuitScheduleRows, configuredCabinetItems, moveCabinetGroup, moveCabinetItem, packCircuitCabinetRows, refreshCircuitScheduleItems } from '../src/editor/circuit-schedule-page.ts'
import { addScheduleDifferential, applyCircuitScheduleEdits, assignCircuitScheduleRail, assignScheduleDifferential, assignSchedulePvRail, removeEmptyScheduleRail } from '../src/editor/circuit-schedule-editing.ts'
import { cabinetSymbolOptions } from '../src/editor/cabinet-circuit-symbols.ts'
import { electricalRailOptions, nextElectricalRailId } from '../src/editor/electrical-profile.ts'
import { circuitScheduleProject, mergeCircuitScheduleProject } from '../src/editor/circuit-schedule-scope.ts'
import { buildCabinetLayoutPages } from '../src/editor/export/cabinet-layout-page.ts'
import type { CircuitAnalysis, CircuitGroup } from '../src/editor/circuit-analysis.ts'
import { analyzeCircuits } from '../src/editor/circuit-analysis.ts'
import { buildKamrailCircuitBundle } from '../src/editor/layout/onewire-helpers.ts'
import { oneWireSymbolBounds, oneWireSymbolScaleFor } from '../src/editor/layout/onewire-symbol-nodes.ts'
import type { Shape } from '../src/editor/model/types.ts'
import { sanitizeShapes } from '../src/editor/model/model.ts'
import { normalizeElectricalProfile } from '../src/editor/electrical-profile.ts'
import { buildOneWireTopology } from '../src/editor/layout/onewire-topology.ts'
import { oneWireSymbolConnectionAnchors } from '../src/editor/layout/onewire-connections.ts'
import type { Project } from '../src/types.ts'

const group = (bindingId: string, name: string, boardId = 'main'): CircuitGroup => ({
  bindingId,
  family: bindingId.replace(/\d+$/, ''),
  number: Number(bindingId.match(/\d+$/)?.[0] ?? 0) || null,
  components: [{ shapeId: bindingId, bindingId, family: bindingId.replace(/\d+$/, ''), number: 1, role: 'load', name }],
  switches: 0,
  loads: 1,
  protection: 0,
  junctions: 0,
  neutral: 0,
  ready: true,
  specification: {
    circuitType: 'sockets',
    breakerCurrentA: 20,
    cableSectionMm2: 2.5,
    cableConductors: 3,
    hasProtectiveConductor: true,
    cableType: 'VOB',
    cableInstallation: 'conduit',
    showCableInstallation: true,
    poles: 2,
    phaseConfiguration: 'L1+N',
    showPhaseLabel: true,
    breakerCurve: 'C',
    source: 'suggested',
    boardId,
    sources: {
      breakerCurrentA: 'suggested',
      cableSectionMm2: 'suggested',
      poles: 'suggested',
      phaseConfiguration: 'suggested'
    }
  }
})

const analysis = (groups: CircuitGroup[]): CircuitAnalysis => ({
  groups,
  issues: [],
  families: [...new Set(groups.map((entry) => entry.family))],
  totalGroups: groups.length,
  readyGroups: groups.length,
  errorCount: 0,
  warningCount: 0,
  valid: true
})

const projectFixture = (): Project => ({
  uuid: '00000000-0000-4000-8000-000000000001', name: 'Kasten', creationTime: 1,
  customer: { name: '', lastname: '' }, installer: { name: '', lastname: '' }, company: '',
  address: { street: '', number: '', postalCode: '', city: '' }, pages: {},
  electricalProfile: normalizeElectricalProfile(undefined)
})
const schematicSchema = (shapes: Shape[]) => ({ version: 'native-svg-1', objects: [{
  kind: 'cadle-native-svg-document', payload: { version: 2, shapes, paperPreset: 'a4-landscape', printMargin: 10,
    worldWidth: 2376, worldHeight: 1680 }
}] })

test('removing a rail refuses stored circuit and topology references and keeps one rail', () => {
  const project = projectFixture()
  project.electricalProfile!.boards![0].rails.push({ id: 'rail-2', name: 'Rail 2' })
  const removed = removeEmptyScheduleRail(project, [], 'main', 'rail-2')
  assert.deepEqual(removed.electricalProfile!.boards![0].rails.map((rail) => rail.id), ['rail-1'])
  assert.equal(project.electricalProfile!.boards![0].rails.length, 2)
  assert.throws(() => removeEmptyScheduleRail(removed, [], 'main', 'rail-1'), /minstens één/)
  project.pages['00000000-0000-4000-8000-000000000002'] = {
    name: 'Installatie', creationTime: 1, pageType: 'onewire',
    circuitSpecifications: { A: { boardId: 'main', railId: 'rail-2' } }
  }
  assert.throws(() => removeEmptyScheduleRail(project, [], 'main', 'rail-2'), /gekoppeld/)
  project.pages['00000000-0000-4000-8000-000000000002'].circuitSpecifications = {}
  project.oneWireTopology = { version: 1, consumers: false, solar: true, residualBreaker: false, solarBreakerRailId: 'rail-2' }
  assert.throws(() => removeEmptyScheduleRail(project, [], 'main', 'rail-2'), /gekoppeld/)
})

test('cabinet rail edits remain isolated between installations with identical board IDs', () => {
  const project = projectFixture()
  const profile = normalizeElectricalProfile(project.electricalProfile)
  profile.boards![0].rails.push({ id: 'rail-2', name: 'Rail 2' })
  project.pages.a = { name: 'Installatie A', creationTime: 1, pageType: 'onewire',
    schema: schematicSchema([]), electricalProfile: structuredClone(profile), circuitScheduleLayout: { modulesPerRow: 18 } }
  project.pages.b = { name: 'Installatie B', creationTime: 1, pageType: 'onewire',
    schema: schematicSchema([]), electricalProfile: structuredClone(profile),
    circuitSpecifications: { A: { boardId: 'main', railId: 'rail-2' } } }
  const original = circuitScheduleProject(project, 'a')
  const circuit = group('A', 'Licht')
  circuit.specification.railId = 'rail-2'
  const svg = buildCabinetLayoutPages(original, circuitScheduleEditorItems(original, analysis([circuit])))[0].render()
  assert.match(svg, /Rail 2/)
  assert.match(svg, /18 modules per rij/)
  const updated = removeEmptyScheduleRail(original, [], 'main', 'rail-2')
  const result = mergeCircuitScheduleProject(project, original, updated, 'a')
  assert.deepEqual(result.pages.a.electricalProfile!.boards![0].rails.map((rail) => rail.id), ['rail-1'])
  assert.deepEqual(result.pages.b, project.pages.b)
  assert.deepEqual(result.electricalProfile, project.electricalProfile)
  assert.throws(() => removeEmptyScheduleRail(circuitScheduleProject(project, 'b'), [], 'main', 'rail-2'), /gekoppeld/)
})

test('new rails fill physical gaps without displacing custom-named rails', () => {
  const rail = (id: string) => ({ id, name: id })
  assert.equal(nextElectricalRailId([rail('rail-1'), rail('rail-3')]), 'rail-2')
  assert.equal(nextElectricalRailId([rail('rail-1'), rail('custom'), rail('rail-3')]), 'rail-4')
})

test('dossier omits removed empty rails without renumbering occupied rails', () => {
  const project = projectFixture()
  project.electricalProfile!.boards![0].rails.push({ id: 'rail-3', name: 'Rail 3' })
  const circuit = group('A1', 'A')
  circuit.specification.railId = 'rail-3'
  const svg = buildCabinetLayoutPages(project, circuitScheduleEditorItems(project, analysis([circuit])))[0].render()
  assert.match(svg, />Rail 3<\/text>/)
  assert.doesNotMatch(svg, />(?:Rail|Rij) 2<\/text>/)
  assert.match(svg, />Rail 1<\/text>/)
})

test('links each circuit to the main and matching row differential and includes topology-only diffs without duplicates', () => {
  const project = projectFixture()
  project.electricalProfile!.boards![0] = {
    id: 'main', name: 'Hoofdkast', rails: [{ id: 'rail-1', name: 'Rij 1' }, { id: 'rail-2', name: 'Rij 2' }],
    mainDifferential: { id: 'main', ratedCurrentA: 40, sensitivityMa: 300, poles: 2, type: 'A' },
    additionalDifferentials: [{ id: 'wet', railId: 'rail-2', ratedCurrentA: 40, sensitivityMa: 30, poles: 2, type: 'A' }]
  }
  project.oneWireTopology = { version: 1, consumers: true, solar: false, residualBreaker: false,
    mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 },
    additionalDifferentials: [
      { count: 1, purpose: 'consumers', boardId: 'main', railId: 'rail-2', ratedCurrentA: 40, sensitivityMa: 30 },
      { count: 1, purpose: 'ev', boardId: 'garage', railId: 'rail-1', ratedCurrentA: 63, sensitivityMa: 30, rcdType: 'B' }
    ] }
  const a = group('A1', 'Licht'), b = group('B1', 'Stopcontact'), c = group('C1', 'EV', 'garage')
  b.specification.railId = 'rail-2'
  let sequence = 0
  const topology = buildOneWireTopology(project.oneWireTopology, { start: { x: 200, y: 1200 }, end: { x: 1800, y: 1200 } }, () => `topology-${++sequence}`)
  project.pages['00000000-0000-4000-8000-000000000002'] = { name: 'Eendraads', creationTime: 1, pageType: 'onewire',
    schema: schematicSchema(topology) }
  const items = circuitScheduleEditorItems(project, analysis([a, b, c]))
  const differentials = items.filter((item) => item.kind === 'differential')
  assert.equal(differentials.length, 3)
  assert.deepEqual(items.find((item) => item.id === 'A')!.differentialIds, ['DIFF:main:MAIN'])
  assert.deepEqual(items.find((item) => item.id === 'B')!.differentialIds, ['DIFF:main:MAIN', 'DIFF:main:wet'])
  assert.deepEqual(items.find((item) => item.id === 'DIFF:main:wet')!.circuits, ['B'])
  assert.deepEqual(items.find((item) => item.id === 'DIFF:main:MAIN')!.circuits, ['A', 'B'])
  const ev = differentials.find((item) => item.boardId === 'garage')!
  assert.deepEqual(ev.circuits, ['C'])
  assert.match(ev.subtitle, /63A \/ 30mA/)
  const exported = buildCircuitScheduleSvgs(project, analysis([a, b, c])).join('')
  assert.match(exported, /Voedt: B/)
  assert.doesNotMatch(exported, />DIFF:main:/)
})

test('exports editable differential descriptions alongside their circuit coverage and identifies each module', () => {
  const project = projectFixture()
  project.electricalProfile!.boards![0] = {
    id: 'main', name: 'Hoofdkast', rails: [{ id: 'rail-1', name: 'Rij 1' }],
    mainDifferential: { id: 'main', railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 300, poles: 2, type: 'A' },
    additionalDifferentials: [{ id: 'wet', railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 30, poles: 2, type: 'A' }]
  }
  const circuit = group('A1', 'A')
  circuit.specification.railId = 'rail-1'
  const input = analysis([circuit])
  const items = circuitScheduleEditorItems(project, input)
  const renamed = applyCircuitScheduleEdits(project, items, undefined, [
    { id: 'DIFF:main:MAIN', note: 'Algemene beveiliging' }, { id: 'DIFF:main:wet', note: 'Badkamer & wasplaats' }
  ])
  const { items: reopened, pages } = buildCircuitSchedulePages(renamed, input)
  assert.equal(circuitScheduleDescription(reopened.find(({ id }) => id === 'DIFF:main:MAIN')!), 'Algemene beveiliging')
  assert.equal(circuitScheduleDescription(reopened.find(({ id }) => id === 'DIFF:main:wet')!), 'Badkamer & wasplaats')
  assert.match(pages[0].render(), />Badkamer &amp; wasplaats<\/text>\s*<text[^>]+>Voedt: A<\/text>/)
  const [cabinet] = buildCabinetLayoutPages(renamed, reopened)
  const svg = cabinet.render()
  assert.equal(svg.match(/>DIFF 1<\/text>/g)?.length, 1)
  assert.equal(svg.match(/>DIFF 2<\/text>/g)?.length, 1)
  assert.match(svg, />DIFF 1<\/text>\s*<text[^>]+>2P 40A<\/text><text[^>]+>300mA<\/text>\s*<svg[^>]*>\s*<text[^>]+>Algemene<\/text>\s*<text[^>]+>beveiliging<\/text>/)
  assert.match(svg, />DIFF 2<\/text>\s*<text[^>]+>2P 40A<\/text><text[^>]+>30mA<\/text>\s*<svg[^>]*>\s*<text[^>]+>Badkamer &amp;<\/text>\s*<text[^>]+>wasplaats<\/text>/)
})

test('exports socket and lighting pictograms from circuit types and keeps the breaker curve', () => {
  const project = projectFixture()
  const sockets = group('A1', 'A')
  const lights = group('B1', 'B')
  lights.specification = { ...lights.specification, circuitType: 'lighting', breakerCurve: 'B', breakerCurrentA: 16, poles: 1 }
  const mixed = group('C1', 'C')
  mixed.specification.circuitType = 'mixed'
  mixed.components = [
    { ...mixed.components[0], circuitType: 'sockets' },
    { ...mixed.components[0], shapeId: 'mixed-light', circuitType: 'lighting' }
  ]
  const items = circuitScheduleEditorItems(project, analysis([sockets, lights, mixed]))
  assert.deepEqual(items.map(({ symbols }) => symbols), [['sockets'], ['lighting'], ['sockets', 'lighting']])
  const [page] = buildCabinetLayoutPages(project, items)
  const svg = page.render()
  assert.equal(svg.match(/data-symbol="sockets"/g)?.length, 2)
  assert.equal(svg.match(/data-symbol="lighting"/g)?.length, 2)
  assert.match(svg, />B16A<\/text>/)
  assert.match(svg, />2P C20A<\/text>/)
  assert.match(svg, /viewBox="0 0 210 297" width="2480" height="3508"/)
  assert.match(svg, /<rect x="5" y="37" width="200" height="32"/)
  const customized = applyCircuitScheduleEdits(project, items, undefined, [
    { id: 'A', symbolChoice: 'ev-charger' }, { id: 'B', symbolChoice: 'heat-pump' }, { id: 'C', symbolChoice: 'none' }
  ])
  const afterPlacementSave = applyCircuitScheduleEdits(customized, items, { modulesPerRow: 24 }, [])
  const restored = buildCircuitSchedulePages(afterPlacementSave, analysis([sockets, lights, mixed]))
  const customizedSvg = buildCabinetLayoutPages(afterPlacementSave, restored.items)[0].render()
  assert.match(customizedSvg, /data-symbol="ev-charger"/)
  assert.match(customizedSvg, /data-symbol="heat-pump"/)
  assert.doesNotMatch(customizedSvg, /data-symbol="(?:sockets|lighting)"/)
  const automatic = applyCircuitScheduleEdits(afterPlacementSave, items, undefined, [{ id: 'A', symbolChoice: 'auto' }])
  assert.equal(automatic.circuitScheduleLayout?.circuitSymbols?.A, undefined)
})

test('offers appliance pictograms and exports automatic and saved choices', () => {
  const project = projectFixture()
  const oven = group('A1', 'Aansluitdoos')
  oven.components[0].path = 'symbols/Consumption appliances/Electric oven.svg'
  const microwave = group('B1', 'Stopcontact')
  microwave.specification.notes = '  MICROGOLFOVEN  '
  const input = analysis([oven, microwave, group('C1', 'Stopcontact')])
  const { items } = buildCircuitSchedulePages(project, input)
  assert.deepEqual(items.map(cabinetSymbols), [['oven'], ['microwave'], ['sockets']])

  const appliances = ['oven', 'microwave', 'cooktop', 'dishwasher', 'refrigerator', 'freezer', 'washing-machine', 'dryer'] as const
  for (const symbol of appliances) assert.ok(cabinetSymbolOptions.some(({ value }) => value === symbol))
  const saved = applyCircuitScheduleEdits(project, items, undefined, [
    { id: 'B', symbolChoice: 'none' }, { id: 'C', symbolChoice: 'dishwasher' }
  ])
  const reopened = buildCircuitSchedulePages(saved, input)
  assert.deepEqual(reopened.items.map(cabinetSymbols), [['oven'], [], ['dishwasher']])
  const svg = buildCabinetLayoutPages(saved, reopened.items)[0].render()
  assert.match(svg, /data-symbol="oven"/)
  assert.match(svg, /data-symbol="dishwasher"/)
  assert.doesNotMatch(svg, /data-symbol="microwave"/)
  assert.match(buildCabinetLayoutPages(project, items)[0].render(), /data-symbol="microwave"/)
})

test('recognizes appliances in circuit descriptions without assigning symbols by circuit letter', () => {
  const project = projectFixture()
  const circuits = [
    { bindingId: 'I1', note: 'I – stopcontact oven keuken', symbols: ['oven'] },
    { bindingId: 'K1', note: 'K: voedingspunt microgolf-oven', symbols: ['microwave'] },
    { bindingId: 'L1', note: 'Koelkast / diepvries', symbols: ['refrigerator', 'freezer'] },
    { bindingId: 'M1', note: 'Voeding warmtepomp buitenunit', symbols: ['heat-pump'] },
    { bindingId: 'N1', note: 'Wallbox oprit', symbols: ['ev-charger'] },
    { bindingId: 'P1', note: 'Stopcontacten boven (zonder oven)', symbols: ['sockets'] },
  ]
  const groups = circuits.map(({ bindingId, note }) => {
    const circuit = group(bindingId, 'Stopcontact')
    circuit.specification.notes = note
    return circuit
  })
  const input = analysis(groups)
  const { items } = buildCircuitSchedulePages(project, input)
  assert.deepEqual(items.map(cabinetSymbols), circuits.map(({ symbols }) => symbols))
  assert.deepEqual(cabinetSymbols({ ...items[0], note: 'Bureau' }), ['sockets'])
  assert.deepEqual(cabinetSymbols({ ...items[1], note: 'Laadstation', symbolChoice: 'auto' }), ['ev-charger'])
  const svg = buildCabinetLayoutPages(project, items)[0].render()
  const symbols = [...svg.matchAll(/data-symbol="([^"]+)"/g)].map(([, symbol]) => symbol)
  assert.deepEqual(symbols, circuits.flatMap(({ symbols }) => symbols))
})

test('combines socket and lighting pictograms across numbered circuits in one family', () => {
  const project = projectFixture()
  const sockets = group('A1', 'Stopcontacten')
  const lighting = group('A2', 'Verlichting')
  lighting.specification = { ...lighting.specification, circuitType: 'lighting' }
  const items = circuitScheduleEditorItems(project, analysis([sockets, lighting]))

  assert.equal(items.length, 1)
  assert.deepEqual(items[0].symbols, ['sockets', 'lighting'])
  const [page] = buildCabinetLayoutPages(project, items)
  const svg = page.render()
  assert.equal(svg.match(/data-symbol="sockets"/g)?.length, 1)
  assert.equal(svg.match(/data-symbol="lighting"/g)?.length, 1)
})

test('recovers rail 3 from existing PV and differential symbols and persists rail changes', () => {
  const project = projectFixture()
  project.oneWireTopology = { version: 1, consumers: true, solar: true, solarBreakerRatedCurrentA: 25,
    mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 },
    residualBreaker: false, additionalDifferentials: [{ count: 1, purpose: 'consumers', sensitivityMa: 30, ratedCurrentA: 40 }] }
  let sequence = 0
  const rail = { start: { x: 200, y: 1200 }, end: { x: 1800, y: 1200 } }
  const shapes = buildOneWireTopology(project.oneWireTopology, rail, () => `rail-recovery-${++sequence}`)
  for (const shape of shapes) {
    if (shape.kind === 'symbol' && (shape.sourceLink?.role === 'solar-breaker' || shape.sourceLink?.role?.startsWith('additional-differential-'))) {
      shape.electrical!.railId = 'rail-3'
    }
  }
  project.pages.schematic = { name: 'Eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema(shapes) }
  const circuit = group('A1', 'A')
  circuit.specification.railId = 'rail-3'
  const items = circuitScheduleEditorItems(project, analysis([circuit]))
  const pv = items.find(({ id }) => id.startsWith('PV:'))!
  const differential = items.find(({ kind, mainDifferential }) => kind === 'differential' && !mainDifferential)!
  const main = items.find(({ mainDifferential }) => mainDifferential)!
  assert.equal(pv.railId, 'rail-3')
  assert.equal(differential.railId, 'rail-3')
  assert.deepEqual(differential.circuits, ['A'])
  const board = project.electricalProfile!.boards![0]
  assert.deepEqual(electricalRailOptions(board, [pv.railId, differential.railId]).map(({ name }) => name), ['Rail 1', 'Rail 3'])
  const withMainRail = assignScheduleDifferential(project, items, main.id, 'main', 'rail-1')
  const updatedMain = refreshCircuitScheduleItems(withMainRail, items).find(({ id }) => id === main.id)!
  assert.equal(updatedMain.railId, 'rail-1')
  assert.deepEqual(updatedMain.circuits, ['A'])
  const moved = assignSchedulePvRail(withMainRail, pv, 'main', 'rail-1')
  assert.equal(moved.oneWireTopology?.solarBreakerRailId, 'rail-1')
  assert.equal(refreshCircuitScheduleItems(moved, items).find(({ id }) => id === pv.id)?.railId, 'rail-1')
  const regenerated = buildOneWireTopology(moved.oneWireTopology!, rail, () => `new-rail-${++sequence}`)
  assert.ok(regenerated.some((shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'solar-breaker' && shape.electrical?.railId === 'rail-1'))
  assert.equal(pv.railId, 'rail-3')
})

test('includes manually wired differentials via real rail contacts and reports unconnected devices honestly', () => {
  const project = projectFixture()
  const diff: Shape = { id: 'manual-diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    symbolTextOverrides: { description: 'Badkamer' }, electrical: { role: 'protection', poles: 4, breakerCurrentA: 40, rcdSensitivityMa: 30 } }
  const top = oneWireSymbolConnectionAnchors(diff).find((anchor) => anchor.side === 'top')!.point
  const shapes: Shape[] = [
    { id: 'rail', kind: 'line', groupId: 'onewire-kamrail-main', start: { x: top.x - 200, y: top.y - 80 }, end: { x: top.x + 200, y: top.y - 80 } },
    { id: 'feed', kind: 'line', start: top, end: { x: top.x, y: top.y - 80 } },
    ...schematicCircuit('A').map((shape) => ({ ...shape, oneWireRailId: 'rail' })), diff,
    { ...diff, id: 'loose-diff', position: { x: 1800, y: 1200 } }
  ]
  const secondDiff = { ...diff, id: 'second-diff', position: { x: 1600, y: 1200 } }
  const secondTop = oneWireSymbolConnectionAnchors(secondDiff).find((anchor) => anchor.side === 'top')!.point
  shapes.push(secondDiff,
    { id: 'second-rail', kind: 'line', groupId: 'onewire-kamrail-second',
      start: { x: secondTop.x - 100, y: secondTop.y - 80 }, end: { x: secondTop.x + 100, y: secondTop.y - 80 } },
    { id: 'second-feed', kind: 'line', start: secondTop, end: { x: secondTop.x, y: secondTop.y - 80 } },
    ...schematicCircuit('B').map((shape) => ({ ...shape, oneWireRailId: 'second-rail' })))
  project.pages['00000000-0000-4000-8000-000000000002'] = { name: 'Eendraads', creationTime: 1, pageType: 'onewire',
    schema: schematicSchema(shapes) }
  const items = circuitScheduleEditorItems(project, analysis([group('A1', 'Licht'), group('B1', 'Stopcontact')]))
  const connected = items.find((item) => item.kind === 'differential' && item.boardId === 'main')!
  assert.equal(connected.title, 'Badkamer')
  assert.deepEqual(connected.circuits, ['A'])
  assert.equal(connected.railId, 'rail-1')
  assert.deepEqual(items.find((item) => item.id.endsWith(':second-diff'))!.circuits, ['B'])
  const disconnected = items.find((item) => item.boardId === 'unassigned')!
  assert.deepEqual(disconnected.circuits, [])
  assert.ok(disconnected.assignmentWarning)
  shapes[0].sourceLink = { kind: 'board', id: 'main', role: 'rail:main:rail-1' }
  const explicit = circuitScheduleEditorItems(project, analysis([group('A1', 'Licht')]))
  assert.deepEqual(explicit.find((item) => item.kind === 'differential' && item.boardId === 'main')!.circuits, ['A'])
})

test('does not claim a unique circuit assignment when multiple differentials share a configured row', () => {
  const project = projectFixture()
  project.electricalProfile!.boards![0].additionalDifferentials = ['first', 'second'].map((id) =>
    ({ id, railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 30, poles: 2 }))
  const items = circuitScheduleEditorItems(project, analysis([group('A1', 'Licht')]))
  assert.deepEqual(items.find((item) => item.id === 'A')!.differentialIds, [])
  assert.match(items.find((item) => item.id === 'A')!.assignmentWarning!, /Meerdere/)
})

test('includes the configured residual breaker with its actual cabinet, rating and module width in the schedule and export', () => {
  const project = projectFixture()
  project.electricalProfile!.boards![0].id = 'actual-cabinet'
  project.oneWireTopology = { version: 1, consumers: true, solar: true, residualBreaker: true,
    residualBreakerRatedCurrentA: 63, residualBreakerPoles: 4 }
  const circuit = group('A1', 'A', 'actual-cabinet')
  const items = circuitScheduleEditorItems(project, analysis([circuit]))
  const residual = items.find((item) => item.kind === 'residual-breaker')!
  assert.equal(residual.title, 'Remautomaat')
  assert.equal(residual.boardId, 'actual-cabinet')
  assert.equal(residual.subtitle, '4P · C63A')
  assert.equal(residual.ratedCurrent, 'C63A')
  assert.equal(residual.modules, 4)
  assert.deepEqual(items.find((item) => item.id === 'A')!.differentialIds, [])
  assert.equal(packCircuitCabinetRows(items.map((item) => ({ ...item, gapBefore: 0 })), 18)[0].used, 6)
  const exported = buildCircuitScheduleSvgs(project, analysis([circuit])).join('')
  assert.match(exported, />REM<\/text>/)
  assert.match(exported, />Remautomaat<\/text>/)
  assert.match(exported, /4P · C63A/)
  assert.match(exported, /Voedingsbeveiliging/)
  assert.equal(refreshCircuitScheduleItems(project, items).filter((item) => item.kind === 'residual-breaker').length, 1)
})

test('includes unlabelled one-wire breakers in the schedule and reserves their module width', () => {
  const project = projectFixture()
  const breaker: Shape = {
    id: 'unlabelled-breaker',
    kind: 'symbol',
    name: 'Automaat',
    path: 'symbols/Protection devices/Automaat.svg',
    position: { x: 800, y: 1200 },
    scale: 3,
    electrical: {
      role: 'protection',
      breakerCurrentA: 16,
      breakerCurve: 'B',
      poles: 2,
      cableConductors: 3,
      cableSectionMm2: 2.5,
      cableType: 'VOB',
      hasProtectiveConductor: true
    }
  }
  project.pages.schematic = {
    name: 'Eendraads',
    creationTime: 1,
    pageType: 'onewire',
    schema: schematicSchema([breaker])
  }

  const items = circuitScheduleEditorItems(project, analysis([]))
  const unlabelled = items.find((item) => item.kind === 'breaker')!
  assert.equal(unlabelled.title, 'Automaat zonder kring')
  assert.equal(unlabelled.subtitle, 'Geen kring · 2P · B16A')
  assert.equal(unlabelled.ratedCurrent, 'B16A')
  assert.equal(unlabelled.modules, 2)
  assert.equal(unlabelled.cable, '3G2.5 mm² VOB')
  assert.deepEqual(unlabelled.sourceShapes, [{ pageKey: 'schematic', shapeId: breaker.id }])
  assert.equal(packCircuitCabinetRows(items.map((item) => ({ ...item, gapBefore: 0 })), 18)[0].used, 2)
  assert.match(buildCircuitScheduleSvgs(project, analysis([])).join(''), />AUT<\/text>/)
})

test('excludes the meter breaker from planned cabinet slots and dossier cabinet sheets', () => {
  const project = projectFixture()
  project.oneWireTopology = {
    version: 1,
    consumers: true,
    solar: true,
    solarBreakerRatedCurrentA: 32,
    solarBreakerPoles: 2,
    mainSwitch: { ratedCurrentA: 40 },
    mainSwitchPoles: 2,
    residualBreaker: true,
    residualBreakerRatedCurrentA: 40,
    residualBreakerPoles: 4
  }
  project.circuitScheduleLayout = { items: [{ id: 'SW:main:main-switch', gapBefore: 4, cabinetRow: 3 }] }

  const { items, pages } = buildCircuitSchedulePages(project, analysis([]))
  const meterBreaker = items.find((item) => item.kind === 'meter-breaker')!
  assert.equal(meterBreaker.title, 'Hoofdautomaat')
  assert.equal(items.find((item) => item.kind === 'residual-breaker')?.modules, 4)
  assert.equal(items.find((item) => item.id.startsWith('PV:'))?.modules, 2)
  const configured = configuredCabinetItems(items, project.circuitScheduleLayout)
  assert.deepEqual(configured.map(({ id }) => id), ['REM:main:residual-breaker', 'PV:main:solar-breaker'])
  assert.deepEqual(cabinetLayoutItems(items.map((item) => ({ ...item, gapBefore: 0 }))), cabinetLayoutItems(configured))
  const rows = packCircuitCabinetRows(configured, 18)
  assert.deepEqual(rows.map(({ used }) => used), [6])
  const [cabinet] = buildCabinetLayoutPages(project, items).map((page) => page.render())
  assert.match(cabinet, />REM<\/text>/)
  assert.match(cabinet, />PV<\/text>/)
  assert.doesNotMatch(cabinet, />INT<\/text>/)
  assert.match(pages[0].render(), />kWh-kast · voedt Main<\/text><text[^>]+>distribution board<\/text>/)
  assert.deepEqual(buildCabinetLayoutPages(project, [meterBreaker]), [])
})

test('associates the meter breaker with the first board even for schematic-only legacy metadata', () => {
  const project = projectFixture()
  project.electricalProfile!.boards = [
    { id: 'kast-een', name: 'Kast 1', rails: [{ id: 'rail-1', name: 'Rail 1' }] },
    { id: 'garage', name: 'Garage', rails: [{ id: 'rail-1', name: 'Rail 1' }] }
  ]
  const topology = { version: 1 as const, consumers: true, solar: false, residualBreaker: false }
  let sequence = 0
  const shapes = buildOneWireTopology(topology, { start: { x: 200, y: 1200 }, end: { x: 1800, y: 1200 } },
    () => `main-${++sequence}`)
  project.pages.schematic = { name: 'Eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema(shapes) }
  const { items, pages } = buildCircuitSchedulePages(project, analysis([]))
  const meter = items.filter((item) => item.kind === 'meter-breaker')
  assert.equal(meter.length, 1)
  assert.equal(meter[0].boardId, 'kast-een')
  assert.match(pages[0].render(), />kWh-kast · voedt Kast 1<\/text>/)
  assert.doesNotMatch(pages[1].render(), /kWh-kast/)
  assert.deepEqual(buildCabinetLayoutPages(project, meter), [])
})

test('recognizes schematic-only residual breakers and counts their versioned copies once without including ordinary breakers', () => {
  const project = projectFixture()
  project.oneWireTopology = { version: 1, consumers: true, solar: false, residualBreaker: true,
    residualBreakerRatedCurrentA: 40, residualBreakerPoles: 4 }
  let sequence = 0
  const shapes = buildOneWireTopology(project.oneWireTopology, { start: { x: 200, y: 1200 }, end: { x: 1800, y: 1200 } },
    () => `rem-${++sequence}`)
  const residual = shapes.find((shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'residual-breaker')!
  const meterBreaker = shapes.find((shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'main-switch')!
  delete meterBreaker.sourceLink
  const copy = { ...residual, id: 'old-rem', sourceLink: undefined,
    generationKey: residual.generationKey!.replace(/:v\d+:/, ':v1:') }
  project.pages.schematic = { name: 'Eendraads', creationTime: 1, pageType: 'onewire',
    schema: schematicSchema([...shapes, ...schematicCircuit('A')]) }
  project.pages.old = { name: 'Vervolg', creationTime: 2, pageType: 'onewire', schema: schematicSchema([copy]) }
  const before = structuredClone(project)
  const items = refreshCircuitScheduleItems(project, [])
  assert.equal(items.filter((item) => item.kind === 'meter-breaker').length, 1)
  const packed = packCircuitCabinetRows(items.map((item) => ({ ...item, gapBefore: 0 })), 18)
  assert.ok(packed.every(({ cells }) => cells.every(({ item }) => item.kind !== 'meter-breaker')))
  assert.equal(items.filter((item) => item.kind === 'breaker').length, 0)
  const remautomaat = items.filter((item) => item.kind === 'residual-breaker')
  assert.equal(remautomaat.length, 1)
  assert.equal(remautomaat[0].sourceShapes!.length, 2)
  assert.equal(remautomaat[0].subtitle, '4P · C40A')
  assert.deepEqual(project, before)
  project.oneWireTopology.residualBreaker = false
  const schematicOnly = refreshCircuitScheduleItems(project, []).filter((item) => item.kind === 'residual-breaker')
  assert.equal(schematicOnly.length, 1)
  assert.equal(schematicOnly[0].kind, 'residual-breaker')
  assert.equal(schematicOnly[0].sourceShapes!.length, 2)
  project.pages = {}
  assert.equal(refreshCircuitScheduleItems(project, []).length, 0)
})

test('preserves editable PV and residual breaker descriptions through layout saves and dossier export', () => {
  const project = projectFixture()
  project.oneWireTopology = { version: 1, consumers: true, solar: true, solarBreakerRatedCurrentA: 25, residualBreaker: true }
  let sequence = 0
  const shapes = buildOneWireTopology(project.oneWireTopology, { start: { x: 200, y: 1200 }, end: { x: 1800, y: 1200 } },
    () => `protection-${++sequence}`, { descriptionsByRole: { 'solar-breaker': 'B', 'residual-breaker': 'C' } })
  const solarSymbol = shapes.find((shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'solar-breaker')!
  solarSymbol.electrical!.breakerCurve = 'D'
  const residualSymbol = shapes.find((shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'residual-breaker')!
  delete residualSymbol.electrical!.breakerCurve
  residualSymbol.symbolTextOverrides!['rated-current'] = ' b 40 A '
  project.pages.schematic = { name: 'Eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema(shapes) }
  const input = analysis([group('A1', 'A')])
  const items = circuitScheduleEditorItems(project, input)
  const pv = items.find(({ id }) => id.startsWith('PV:'))!
  const residual = items.find(({ kind }) => kind === 'residual-breaker')!
  assert.equal(circuitScheduleDescription(pv), 'B')
  assert.equal(circuitScheduleDescription(residual), 'C')
  assert.equal(pv.ratedCurrent, 'D25A')
  assert.equal(residual.ratedCurrent, 'B40A')

  const placement = { modulesPerRow: 18 as const, items: [{ id: residual.id, gapBefore: 2 }] }
  const renamed = applyCircuitScheduleEdits(project, items, placement, [
    { id: pv.id, note: ' Omvormer garage ' }, { id: residual.id, note: 'Voeding hoofdkast' }, { id: 'A', note: 'Stopcontacten' }
  ])
  assert.deepEqual(renamed.pages, project.pages)
  assert.deepEqual(renamed.circuitSpecifications, { A: { notes: 'Stopcontacten' } })
  const reopened = applyCircuitScheduleEdits(renamed, items, placement, [])
  const dossier = buildCircuitSchedulePages(reopened, input)
  const [cabinet] = buildCabinetLayoutPages(reopened, dossier.items).map((page) => page.render())
  assert.match(cabinet, />2P D25A<\/text>/)
  assert.match(cabinet, />2P B40A<\/text>/)
  assert.doesNotMatch(cabinet, />\d+M<\/text>/)
  for (const svg of [cabinet, dossier.pages[0].render()]) {
    assert.match(svg, />Omvormer garage<\/text>/)
    assert.match(svg, />Voeding hoofdkast<\/text>/)
  }
  const cleared = applyCircuitScheduleEdits(reopened, dossier.items, undefined, [{ id: pv.id, note: '' }])
  const updated = refreshCircuitScheduleItems(cleared, dossier.items)
  assert.equal(circuitScheduleDescription(updated.find(({ id }) => id === pv.id)!), 'B')
  assert.equal(circuitScheduleDescription(updated.find(({ id }) => id === residual.id)!), 'Voeding hoofdkast')
  assert.deepEqual(cleared.circuitScheduleLayout?.items, placement.items)
})

test('counts versioned schematic copies once and prefers their known cabinet without merging distinct devices', () => {
  const project = projectFixture()
  project.electricalProfile!.boards!.push({ id: 'garage', name: 'Garage', rails: [{ id: 'rail-3', name: 'Rij 3' }] })
  const old: Shape = { id: 'old-diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    generationKey: 'board:main:topology:v31:additional-differential-consumers-1',
    electrical: { role: 'protection', oneWireEligible: true, railId: 'rail-3', poles: 4, breakerCurrentA: 40, rcdSensitivityMa: 30 } }
  const current = { ...old, id: 'current-diff', generationKey: 'board:main:topology:v33:additional-differential-consumers-1',
    sourceLink: { kind: 'board' as const, id: 'main', role: 'additional-differential-consumers-1' },
    electrical: { ...old.electrical, boardId: 'garage' } }
  const other = { ...current, id: 'other-diff', generationKey: 'board:main:topology:v33:additional-differential-consumers-2',
    sourceLink: { ...current.sourceLink, role: 'additional-differential-consumers-2' } }
  const sourceOnly = { ...current, id: 'source-only', generationKey: undefined }
  const manual = { ...old, id: 'manual-diff', generationKey: undefined }
  project.pages.old = { name: 'Oud eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema([manual, old]) }
  project.pages.current = { name: 'Eendraads', creationTime: 2, pageType: 'onewire', schema: schematicSchema([current, sourceOnly, other]) }
  const before = structuredClone(project)
  const items = refreshCircuitScheduleItems(project, [])
  assert.equal(items.length, 3)
  assert.equal(items[0].sourceShapes![0].shapeId, manual.id)
  assert.ok(items.slice(1).every((item) => item.boardId === 'garage'))
  const merged = items.find((item) => item.sourceShapes?.some((source) => source.shapeId === old.id))!
  assert.equal(merged.sourceShapes!.length, 3)
  assert.match(merged.id, /v33:additional-differential-consumers-1$/)
  assert.deepEqual(project, before)
  const assigned = assignScheduleDifferential(project, items, merged.id, 'main', 'rail-1')
  const reassigned = refreshCircuitScheduleItems(assigned, []).find((item) => item.boardId === 'main')!
  assert.equal(reassigned.sourceShapes!.length, 3)
  assert.equal(refreshCircuitScheduleItems(assigned, []).length, 3)
})

test('combines circuit coverage from continuation copies and preserves conflicting cabinet assignments', () => {
  const project = projectFixture()
  const diff: Shape = { id: 'diff-a', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    generationKey: 'board:main:topology:v33:additional-differential-consumers-1',
    sourceLink: { kind: 'board', id: 'main', role: 'additional-differential-consumers-1' },
    electrical: { role: 'protection', oneWireEligible: true, poles: 4, breakerCurrentA: 40, rcdSensitivityMa: 30 } }
  for (const [index, family] of ['A', 'B'].entries()) {
    const copy = { ...diff, id: `diff-${family}` }
    const top = oneWireSymbolConnectionAnchors(copy).find((anchor) => anchor.side === 'top')!.point
    const railId = `rail-${family}`
    project.pages[family] = { name: family, creationTime: index, pageType: 'onewire', schema: schematicSchema([
      copy, { id: railId, kind: 'line', groupId: `onewire-kamrail-${family}`,
        start: { x: top.x - 200, y: top.y - 80 }, end: { x: top.x + 200, y: top.y - 80 } },
      { id: `feed-${family}`, kind: 'line', start: top, end: { x: top.x, y: top.y - 80 } },
      ...schematicCircuit(family).map((shape) => ({ ...shape, oneWireRailId: railId }))
    ]) }
  }
  const items = circuitScheduleEditorItems(project, analysis([group('A1', 'A'), group('B1', 'B')]))
  const differentials = items.filter((item) => item.kind === 'differential')
  assert.equal(differentials.length, 1)
  assert.deepEqual(differentials[0].circuits, ['A', 'B'])
  const garageCopy = { ...diff, id: 'garage-diff', electrical: { ...diff.electrical, boardId: 'garage' } }
  project.pages.garage = { name: 'Garage', creationTime: 3, pageType: 'onewire', schema: schematicSchema([garageCopy]) }
  const conflicting = circuitScheduleEditorItems(project, analysis([group('A1', 'A'), group('B1', 'B')]))
    .filter((item) => item.kind === 'differential')
  assert.equal(conflicting.length, 2)
  assert.deepEqual(conflicting.map((item) => item.boardId).sort(), ['garage', 'main'])
  const railCopy = { ...diff, id: 'other-rail-diff', electrical: { ...diff.electrical, boardId: 'main', railId: 'rail-2' } }
  project.pages.otherRail = { name: 'Andere rij', creationTime: 4, pageType: 'onewire', schema: schematicSchema([railCopy]) }
  const differentRails = circuitScheduleEditorItems(project, analysis([group('A1', 'A'), group('B1', 'B')]))
    .filter((item) => item.kind === 'differential')
  assert.equal(differentRails.length, 3)
  assert.equal(new Set(differentRails.map((item) => item.id)).size, 3)
})

test('resolves old main differential copies to the actual main cabinet rather than the topology root name', () => {
  const project = projectFixture()
  project.electricalProfile!.boards![0].id = 'actual-cabinet'
  project.electricalProfile!.boards![0].mainDifferential = { id: 'main', poles: 4, ratedCurrentA: 63, sensitivityMa: 300 }
  const old: Shape = { id: 'old-main', kind: 'symbol', name: 'Hoofddifferentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    generationKey: 'board:main:topology:v31:main-differential',
    electrical: { role: 'protection', oneWireEligible: true, poles: 4, breakerCurrentA: 63, rcdSensitivityMa: 300 } }
  const current = { ...old, id: 'current-main', generationKey: 'board:main:topology:v33:main-differential',
    electrical: { ...old.electrical, boardId: 'actual-cabinet' } }
  project.pages.schematic = { name: 'Eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema([old, current]) }
  const items = refreshCircuitScheduleItems(project, [])
  assert.equal(items.length, 1)
  assert.equal(items[0].boardId, 'actual-cabinet')
  assert.equal(items[0].mainDifferential, true)
  assert.equal(items[0].sourceShapes!.length, 2)
})

test('packs cabinet modules per board, wraps rows and retains explicitly reserved space', () => {
  const items = circuitScheduleEditorItems(null, analysis([group('A1', 'A'), group('B1', 'B'), group('C1', 'C', 'garage')]))
    .map((item) => ({ ...item, modules: 10, gapBefore: item.id === 'A' ? 2 : 0 }))
  const rows = packCircuitCabinetRows(items, 18)
  assert.deepEqual(rows.map((row) => [row.boardId, row.used]), [['main', 12], ['main', 10], ['garage', 10]])
  assert.equal(rows[0].cells[0].start, 3)
  assert.equal(rows[0].cells[0].span, 10)
  assert.deepEqual(packCircuitCabinetRows([{ ...items[0], gapBefore: 18 }], 18).map((row) => row.used), [18, 10])
})

test('packs 18- and 24-module cabinets independently while retaining the legacy default', () => {
  const items = circuitScheduleEditorItems(null, analysis([group('A1', 'A'), group('B1', 'B'), group('C1', 'C', 'garage'), group('D1', 'D', 'garage')]))
    .map((item) => ({ ...item, modules: 10, gapBefore: 0 }))
  const layout = { modulesPerRow: 18 as const, boardModulesPerRow: { garage: 24 as const } }
  assert.equal(packCircuitCabinetRows(items.filter((item) => item.boardId === 'main'), cabinetModulesPerRow(layout, 'main')).length, 2)
  assert.equal(packCircuitCabinetRows(items.filter((item) => item.boardId === 'garage'), cabinetModulesPerRow(layout, 'garage')).length, 1)
  assert.equal(packCircuitCabinetRows(items, cabinetModulesPerRow({ modulesPerRow: 24 }, 'main')).length, 2)
})

test('persists exact cabinet drops, leaving free slots and shifting occupied modules onto the next row', () => {
  const devices = circuitScheduleEditorItems(null, analysis([group('A1', 'A'), group('B1', 'B'), group('C1', 'C')]))
    .map((item) => ({ ...item, modules: 4 }))
  const initial = configuredCabinetItems(devices, { items: [{ id: 'B', gapBefore: 10 }] })
  const packed = packCircuitCabinetRows(initial, 18)
  const moved = moveCabinetItem(packed, 18, 'A', 0, 12)!
  const layout = { items: cabinetLayoutItems(moved) }
  const reopened = packCircuitCabinetRows(configuredCabinetItems(devices, layout), 18)
  const positions = reopened.map(({ cells }) => cells.map(({ item, start }) => [item.id, start]))
  assert.deepEqual(positions, [[['A', 13]], [['B', 1], ['C', 5]]])
  const movedToNewRow = moveCabinetItem(reopened, 18, 'A', 2, 4)!
  assert.deepEqual(packCircuitCabinetRows(movedToNewRow, 18).map(({ cells }) => cells.map(({ item, start }) => [item.id, start])),
    [[], [['B', 1], ['C', 5]], [['A', 5]]])
})

test('dossier cabinet sheets keep board widths, saved rail positions and escaped device descriptions', () => {
  const project = projectFixture()
  project.electricalProfile!.boards = [
    { id: 'main', name: 'Hoofdkast', rails: [] }, { id: 'garage', name: 'Garage', rails: [] }
  ]
  project.circuitScheduleLayout = {
    modulesPerRow: 18, boardModulesPerRow: { garage: 24 },
    items: [{ id: 'B', gapBefore: 3 }, { id: 'A', cabinetRow: 2, gapBefore: 2 }]
  }
  const a = group('A1', 'A')
  a.specification.notes = 'Verlichting & berging\nVia <relais>'
  const { items, pages } = buildCircuitSchedulePages(project, analysis([a, group('B1', 'B'), group('C1', 'C', 'garage')]))
  assert.deepEqual(pages.map(({ name }) => name), ['Kringenoverzicht · Hoofdkast', 'Kringenoverzicht · Garage'])
  const cabinets = buildCabinetLayoutPages(project, items)
  assert.deepEqual(cabinets.map(({ name }) => name), ['Kastlayout · Hoofdkast', 'Kastlayout · Garage'])
  const [main, garage] = cabinets.map((page) => page.render())
  assert.ok(main.indexOf('>Rij 2</text>') < main.indexOf('>Rij 1</text>'))
  assert.ok(main.includes(`<rect x="${5 + 3 * (200 / 18) + 0.3}"`))
  assert.match(main, />Verlichting &amp;<\/text>\s*<text[^>]+>berging<\/text>/)
  assert.match(main, />Via &lt;relais&gt;<\/text>/)
  assert.match(main, />18 modules per rij<\/text>/)
  assert.match(garage, />24 modules per rij<\/text>/)
  assert.doesNotMatch(garage, /Via &lt;relais&gt;/)
  assert.deepEqual(buildCabinetLayoutPages(project, []), [])
})

test('aligns symbols, labels and descriptions across a rail with different content', () => {
  const circuit = group('A1', 'A')
  circuit.specification.notes = 'Verlichting keuken en eetkamer'
  const heat = group('C1', 'Warmtepomp')
  heat.specification.circuitType = 'other'
  const narrow = group('D1', 'D')
  narrow.specification = { ...narrow.specification, poles: 1, notes: 'Hal' }
  const items = circuitScheduleEditorItems(null, analysis([circuit, group('B1', 'B'), heat, narrow]))
    .map((item) => item.id === 'C' ? { ...item, symbolChoice: 'none' as const } : item)
  const svg = buildCabinetLayoutPages(null, items)[0].render()
  const rail = svg.slice(svg.indexOf('>Rij 1</text>'), svg.lastIndexOf('</g>'))
  assert.match(rail, />A<\/text>\s*<text[^>]+>2P C20A<\/text>\s*<svg[^>]*>\s*<text[^>]+>Verlichting<\/text>\s*<text[^>]+>keuken en<\/text>\s*<text[^>]+>eetkamer<\/text>/)
  assert.match(rail, />Stopcontacten<\/text>/)
  assert.match(rail, />Warmtepomp<\/text>/)
  const icon = /data-symbol="sockets"[^>]+y="([^"]+)" width="([^"]+)"/.exec(rail)
  const label = /<text x="[^"]+" y="([^"]+)"[^>]+>A<\/text>/.exec(rail)
  assert.ok(icon && label)
  assert.ok(Number(icon[1]) + Number(icon[2]) < Number(label[1]) - 3.5)
  const iconTops = [...rail.matchAll(/data-symbol="[^"]+"[^>]+y="([^"]+)"/g)].map(([, y]) => y)
  const labelBaselines = [...rail.matchAll(/<text x="[^"]+" y="([^"]+)"[^>]+>[A-D]<\/text>/g)].map(([, y]) => y)
  const descriptionBaselines = [...rail.matchAll(/<text x="[^"]+" y="([^"]+)"[^>]+>(?:Verlichting|Stopcontacten|Warmtepomp|Hal)<\/text>/g)].map(([, y]) => y)
  assert.equal(iconTops.length, 3)
  assert.deepEqual([...new Set(iconTops)], [icon[1]])
  assert.deepEqual(labelBaselines, Array(4).fill(label[1]))
  assert.equal(descriptionBaselines.length, 4)
  assert.equal(new Set(descriptionBaselines).size, 1)
  assert.doesNotMatch(svg, />Verlichting keuken en eetkamer<\/text>/)
})

test('puts selected PV and differential rails on physical row 3 in the planner and dossier', () => {
  const project = projectFixture()
  project.oneWireTopology = { version: 1, consumers: true, solar: true, solarBreakerRatedCurrentA: 25,
    solarBreakerRailId: 'rail-3', residualBreaker: true, additionalDifferentials: [
      { count: 1, purpose: 'consumers', sensitivityMa: 30, ratedCurrentA: 40, railId: 'rail-3' }
    ] }
  const items = circuitScheduleEditorItems(project, analysis([group('A1', 'A')]))
  const [diff] = items.filter(({ kind }) => kind === 'differential')
  const pv = items.find(({ id }) => id.startsWith('PV:'))!
  const layout = { items: [{ id: pv.id, cabinetRow: 1 }, { id: diff.id, cabinetRow: 2 }] }
  const configured = configuredCabinetItems(items, layout)
  const rows = packCircuitCabinetRows(configured, 24)
  assert.deepEqual(rows.map(({ cells }) => cells.map(({ item }) => item.id)), [['REM:main:residual-breaker', 'A'], [], [pv.id, diff.id]])
  const movedToFirst = moveCabinetItem(rows, 24, pv.id, 0, 0)!
  assert.equal(movedToFirst.find(({ id }) => id === pv.id)?.railId, 'rail-1')
  const moved = moveCabinetItem(rows, 24, pv.id, 2, 6)!
  assert.deepEqual(packCircuitCabinetRows(moved, 24)[2].cells.map(({ item, start }) => [item.id, start]), [[diff.id, 3], [pv.id, 7]])
  project.circuitScheduleLayout = layout
  const [page] = buildCabinetLayoutPages(project, items)
  const svg = page.render()
  const rail3 = svg.slice(svg.indexOf('>Rail 3</text>'), svg.indexOf('>Rail 1</text>'))
  assert.match(rail3, />PV<\/text>/)
  assert.match(rail3, />DIFF<\/text>/)
  assert.doesNotMatch(rail3, />REM<\/text>/)
  const overfull = packCircuitCabinetRows(configured.map((item) => item.railId === 'rail-3' ? { ...item, modules: 14 } : item), 18)
  assert.deepEqual(overfull.filter(({ number }) => number === 3).map(({ overflow, cells }) => [overflow, cells[0].item.id]), [[false, pv.id], [true, diff.id]])
  assert.equal(overfull.some(({ number }) => number === 4), false)
})

test('saves a group of differentials and PV on one new rail, preserving order and descriptions', () => {
  const project = projectFixture()
  project.oneWireTopology = { version: 1, consumers: true, solar: true, solarBreakerRatedCurrentA: 25,
    solarBreakerRailId: 'rail-1', residualBreaker: false, additionalDifferentials: [
      { count: 1, purpose: 'consumers', sensitivityMa: 30, ratedCurrentA: 40, railId: 'rail-1' },
      { count: 1, purpose: 'ev', sensitivityMa: 30, ratedCurrentA: 40, railId: 'rail-2' }
    ] }
  project.electricalProfile!.boards![0].rails.push({ id: 'rail-3', name: 'Technische ruimte' })
  project.circuitScheduleLayout = { modulesPerRow: 24 }
  const input = analysis([group('A1', 'A')])
  const items = circuitScheduleEditorItems(project, input)
  const [diff, evDiff] = items.filter(({ kind }) => kind === 'differential')
  const pv = items.find(({ id }) => id.startsWith('PV:'))!
  const initial = packCircuitCabinetRows(configuredCabinetItems(items, project.circuitScheduleLayout), 24, project.electricalProfile!.boards)
  const selectedIds = [evDiff.id, pv.id, diff.id]
  const moved = moveCabinetGroup(initial, 24, selectedIds, 2, 4)!
  const preview = packCircuitCabinetRows(moved, 24, project.electricalProfile!.boards)
  assert.deepEqual(preview[2].cells.map(({ item, start }) => [item.id, start]), [[pv.id, 5], [diff.id, 7], [evDiff.id, 9]])
  const draft = applyCircuitScheduleEdits(project, items, { ...project.circuitScheduleLayout, items: cabinetLayoutItems(moved) },
    [{ id: diff.id, note: 'Badkamer' }])
  const updatedPv = assignCircuitScheduleRail(draft, items, pv.id, 'main', 'rail-3', true)
  const updatedDiff = assignCircuitScheduleRail(updatedPv.project, updatedPv.items, diff.id, 'main', 'rail-3', true)
  const saved = assignCircuitScheduleRail(updatedDiff.project, updatedDiff.items, evDiff.id, 'main', 'rail-3', true)
  assert.equal(saved.project.oneWireTopology?.solarBreakerRailId, 'rail-3')
  assert.deepEqual(saved.project.oneWireTopology?.additionalDifferentials?.map(({ railId }) => railId), ['rail-3', 'rail-3'])
  assert.equal(saved.items.find(({ id }) => id === diff.id)?.note, 'Badkamer')
  const reopened = buildCircuitSchedulePages(saved.project, input)
  const [page] = buildCabinetLayoutPages(saved.project, reopened.items)
  const svg = page.render()
  const onRail3 = svg.slice(svg.indexOf('>Rij 3 · Technische ruimte</text>'), svg.indexOf('>Rij 2</text>'))
  assert.match(onRail3, />PV<\/text>/)
  assert.match(onRail3, />Badkamer<\/text>/)

  const added = assignCircuitScheduleRail(saved.project, saved.items, pv.id, 'main', 'rail-4', true)
  assert.deepEqual(added.project.electricalProfile!.boards![0].rails.at(-1), { id: 'rail-4', name: 'Rail 4' })
  assert.equal(added.items.find(({ id }) => id === pv.id)?.railId, 'rail-4')
})

test('refuses the whole cabinet selection when the destination lacks module space', () => {
  const layout = { modulesPerRow: 18 as const }
  const items = circuitScheduleEditorItems(null, analysis([group('A1', 'A'), group('B1', 'B'), group('C1', 'C')]))
    .map((item) => ({ ...item, modules: 8, railId: item.id === 'C' ? 'rail-2' : 'rail-1', implicitRail: false }))
  const rows = packCircuitCabinetRows(configuredCabinetItems(items, layout), 18)
  assert.equal(moveCabinetGroup(rows, 18, ['A', 'B'], 1, 0), undefined)
  assert.deepEqual(rows.map(({ cells }) => cells.map(({ item }) => item.id)), [['A', 'B'], ['C']])
})

test('truncates the device description and paginates only by rail count', () => {
  const circuit = group('A1', 'A')
  circuit.specification.notes = Array.from({ length: 70 }, (_, index) => `Testregel ${index + 1}`).join('\n')
  const items = circuitScheduleEditorItems(null, analysis([circuit]))
  const [first] = buildCabinetLayoutPages(null, items).map((page) => page.render())
  assert.match(first, />Rij 1<\/text>/)
  assert.match(first, />Testregel 1<\/text>\s*<text[^>]+>Testregel 2<\/text>\s*<text[^>]+>Testregel 3…<\/text>/)
  assert.equal(first.match(/>Testregel /g)?.length, 3)
  const project = projectFixture()
  project.electricalProfile!.boards![0].rails = Array.from({ length: 7 }, (_, index) =>
    ({ id: `rail-${index + 1}`, name: `Rail ${index + 1}` }))
  const pages = buildCabinetLayoutPages(project, items.map((item) => ({ ...item, railId: 'rail-7', implicitRail: false })))
  assert.equal(pages.length, 2)
  assert.match(pages[0].render(), />Rail 7<\/text>/)
  assert.match(pages[1].render(), />Rail 1<\/text>/)
  assert.doesNotMatch(pages[1].render(), /Testregel/)
})

test('adds configured differentials to a cabinet and rejects a duplicate main protection', () => {
  const project = projectFixture()
  const protection = { id: 'new-diff', poles: 4, ratedCurrentA: 63, sensitivityMa: 30, railId: 'rail-1', type: 'A' as const }
  const next = addScheduleDifferential(project, 'main', protection)
  const items = refreshCircuitScheduleItems(next, circuitScheduleEditorItems(project, analysis([group('A1', 'A')])))
  assert.equal(items.filter((item) => item.kind === 'differential').length, 1)
  assert.deepEqual(items.find((item) => item.id === 'A')!.differentialIds, ['DIFF:main:new-diff'])
  assert.equal(project.electricalProfile!.boards![0].additionalDifferentials, undefined)
  assert.equal(next.pages, project.pages)
  const main = addScheduleDifferential(next, 'main', { ...protection, id: 'main' }, true)
  assert.throws(() => addScheduleDifferential(main, 'main', { ...protection, id: 'another' }, true), /al een hoofddifferentieel/)
})

test('adding a differential never absorbs existing topology or schematic devices with the same ratings', () => {
  const project = projectFixture()
  project.oneWireTopology = { version: 1, consumers: true, solar: false, residualBreaker: false,
    additionalDifferentials: [{ count: 1, purpose: 'consumers', boardId: 'main', railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 30, poles: 2 }] }
  const diff: Shape = { id: 'existing-diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    electrical: { role: 'protection', oneWireEligible: true, boardId: 'main', railId: 'rail-1',
      poles: 2, breakerCurrentA: 40, rcdSensitivityMa: 30 } }
  project.pages.schematic = { name: 'Eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema([diff]) }
  const initial = refreshCircuitScheduleItems(project, [])
  assert.equal(initial.length, 1)
  const next = addScheduleDifferential(project, 'main', { id: 'new', poles: 2, railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 30 })
  const items = refreshCircuitScheduleItems(next, initial)
  assert.equal(items.length, 2)
  assert.equal(items.find((item) => item.protectionId === 'new')!.sourceShapes, undefined)
  assert.deepEqual(items.find((item) => item.topologyIndex === 0)!.sourceShapes, [{ pageKey: 'schematic', shapeId: diff.id }])
})

test('moving protections handles local ID collisions and prevents a second main differential from any source', () => {
  const project = projectFixture()
  const protection = { id: 'same', poles: 2, ratedCurrentA: 40, sensitivityMa: 30 }
  project.electricalProfile!.boards![0].additionalDifferentials = [protection]
  project.electricalProfile!.boards!.push({ id: 'garage', name: 'Garage', rails: [{ id: 'rail-1', name: 'Rail 1' }],
    additionalDifferentials: [{ ...protection }] })
  const items = refreshCircuitScheduleItems(project, [])
  const next = assignScheduleDifferential(project, items, 'DIFF:main:same', 'garage', 'rail-1')
  assert.deepEqual(next.electricalProfile!.boards![1].additionalDifferentials!.map((item) => item.id), ['same', 'same-2'])
  assert.equal(refreshCircuitScheduleItems(next, items).length, 2)
  project.electricalProfile!.boards![1].mainDifferential = { ...protection, id: 'garage-main' }
  project.oneWireTopology = { version: 1, consumers: true, solar: false, residualBreaker: false,
    mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 } }
  assert.throws(() => assignScheduleDifferential(project, refreshCircuitScheduleItems(project, []),
    'DIFF:garage:MAIN', 'main'), /al een hoofddifferentieel/)
  const loose: Shape = { id: 'loose-main', kind: 'symbol', name: 'Hoofddifferentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    sourceLink: { kind: 'board', id: 'legacy', role: 'main-differential' },
    electrical: { role: 'protection', oneWireEligible: true, poles: 2, breakerCurrentA: 40, rcdSensitivityMa: 300 } }
  project.pages.loose = { name: 'Eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema([loose]) }
  const withLoose = refreshCircuitScheduleItems(project, [])
  const schematicMain = withLoose.find((item) => item.sourceShapes?.some((source) => source.shapeId === loose.id))!
  assert.throws(() => assignScheduleDifferential(project, withLoose, schematicMain.id, 'garage'), /al een hoofddifferentieel/)
})

test('assigns every schematic copy of an unassigned differential and carries its saved slot and description', () => {
  const project = projectFixture()
  project.electricalProfile!.boards!.push({ id: 'garage', name: 'Garage', rails: [{ id: 'rail-1', name: 'Rail 1' }] })
  const diff: Shape = { id: 'loose-diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    generationKey: 'board:legacy:loose-diff', strokeWidth: 0.75,
    electrical: { role: 'protection', oneWireEligible: true, poles: 4, breakerCurrentA: 40, rcdSensitivityMa: 30 } }
  const copy = { ...diff, id: 'copy-diff', position: { x: 900, y: 1100 } }
  project.pages.first = { name: 'Eendraads', creationTime: 1, pageType: 'onewire', schema: schematicSchema([diff]) }
  project.pages.second = { name: 'Vervolg', creationTime: 2, pageType: 'onewire', schema: schematicSchema([copy]) }
  const items = circuitScheduleEditorItems(project, analysis([]))
  const item = items[0]
  assert.equal(item.boardId, 'unassigned')
  assert.equal(item.sourceShapes!.length, 2)
  project.circuitScheduleLayout = {
    modulesPerRow: 18, boardModulesPerRow: { garage: 24 }, items: [{ id: item.id, gapBefore: 3 }],
    protectionDescriptions: { [item.id]: 'Buitenkringen garage' }
  }
  const before = structuredClone(project)
  const next = assignScheduleDifferential(project, items, item.id, 'garage', 'rail-1')
  const moved = refreshCircuitScheduleItems(next, items)[0]
  assert.equal(moved.boardId, 'garage')
  assert.equal(circuitScheduleDescription(moved), 'Buitenkringen garage')
  assert.deepEqual(next.circuitScheduleLayout?.protectionDescriptions, { [moved.id]: 'Buitenkringen garage' })
  assert.deepEqual(next.circuitScheduleLayout?.items, [{ id: moved.id, gapBefore: 3 }])
  assert.deepEqual(next.circuitScheduleLayout?.boardModulesPerRow, { garage: 24 })
  for (const [pageKey, original] of [['first', diff], ['second', copy]] as const) {
    const raw = next.pages[pageKey].schema.objects[0] as { payload: { shapes: Shape[] } }
    assert.deepEqual(raw.payload.shapes[0], { ...original, electrical: { ...original.electrical,
      boardId: 'garage', railId: 'rail-1', role: 'protection', oneWireEligible: true } })
  }
  assert.deepEqual(project, before)
  const locked = structuredClone(project)
  const raw = locked.pages.first.schema.objects[0] as { payload: { shapes: Shape[] } }
  raw.payload.shapes[0].locked = true
  assert.throws(() => assignScheduleDifferential(locked, items, item.id, 'garage'), /Ontgrendel/)
})

test('moves a single topology differential out of a counted group without duplicating protections', () => {
  const project = projectFixture()
  project.electricalProfile!.boards!.push({ id: 'garage', name: 'Garage', rails: [{ id: 'rail-1', name: 'Rail 1' }] })
  project.oneWireTopology = { version: 1, consumers: true, solar: false, residualBreaker: false,
    additionalDifferentials: [{ count: 2, purpose: 'consumers', boardId: 'main', railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 30, poles: 2 }] }
  const items = circuitScheduleEditorItems(project, analysis([]))
  const next = assignScheduleDifferential(project, items, items[0].id, 'garage', 'rail-1')
  const moved = refreshCircuitScheduleItems(next, items)
  assert.equal(moved.length, 2)
  assert.deepEqual(moved.map((item) => item.boardId), ['garage', 'main'])
  assert.equal(project.oneWireTopology.additionalDifferentials![0].count, 2)
})

test('groups point bindings into one breaker schedule cell', () => {
  const rows = circuitScheduleRows(analysis([group('A1', 'Socket'), group('A2', 'Socket'), group('B1', 'Lamp')]))
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0], {
    id: 'A',
    boardId: 'main',
    railId: 'rail-1',
    implicitRail: true,
    protection: 'C20A',
    poles: '2P',
    cable: '3G2.5 mm² VOB',
    consumers: ['Socket ×2'],
    rooms: [],
    category: 'Stopcontacten',
    symbols: ['sockets'],
    modules: 2
  })
})

test('uses known circuit rooms as automatic descriptions and keeps manual descriptions', () => {
  const circuit = group('A1', 'Socket')
  circuit.components[0].roomName = 'Keuken'
  circuit.components.push({ ...circuit.components[0], shapeId: 'A2', roomName: 'Berging' })
  const [item] = circuitScheduleEditorItems(null, analysis([circuit]))
  assert.equal(circuitScheduleDescription(item), 'Keuken, Berging')
  assert.match(buildCabinetLayoutPages(null, [item])[0].render(), />Keuken,<\/text><text[^>]+>Berging<\/text>/)
  assert.equal(circuitScheduleDescription({ ...item, note: 'Stopcontacten keuken' }), 'Stopcontacten keuken')

  const withoutRoom = circuitScheduleEditorItems(null, analysis([group('B1', 'Lamp')]))[0]
  assert.equal(circuitScheduleDescription(withoutRoom), 'Stopcontacten')
})

const schematicCircuit = (family: string, empty = false): Shape[] => {
  let id = 0
  return sanitizeShapes(buildKamrailCircuitBundle({
    rail: { id: 'rail', kind: 'line', start: { x: 100, y: 1200 }, end: { x: 2000, y: 1200 } },
    anchorX: 400,
    options: { family, amps: 32, poles: 4, cableConductors: 5, cableSectionMm2: 6, cableType: 'XGB',
      cableFireClass: 'LSOH', autoIncludeFamily: true },
    familyComponents: [{ bindingId: `${family}1`, kind: empty ? 'empty' : 'load',
      sourceShapeId: `${family}-device`, sourceName: 'Lighting',
      sourcePath: 'symbols/Consumption appliances/Lighting.svg' }],
    nextShapeId: () => `${family}-${++id}`,
    oneWireComponentSymbol: () => ({ name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }),
    oneWireSymbolScale: (path) => oneWireSymbolScaleFor(path)!,
    symbolContentBounds: (shape) => oneWireSymbolBounds(shape)!,
    branchStroke: '#000000'
  })!.shapes, 'onewire')
}

test('includes schematic-only A through D without doubling floor-plan families or continuation copies', () => {
  const floorPlan: Shape[] = [{
    id: 'physical-E', kind: 'symbol', position: { x: 100, y: 100 }, name: 'Floor-plan socket',
    path: 'symbols/Socket outlets/Wall outlet with grounding.svg', scale: 1, bindingId: 'E1',
    roomName: 'Keuken', electrical: { role: 'load', oneWireEligible: true, circuitType: 'sockets' }
  }]
  const schematic = ['A', 'B', 'C', 'D', 'E'].flatMap((family) => schematicCircuit(family, family === 'A'))
  const continuation = schematic.map((shape) => ({ ...shape, id: `${shape.id}-continuation` }))
  const result = analyzeCircuitSchedule(floorPlan, [...schematic, ...continuation])
  const rows = circuitScheduleRows(result)
  assert.deepEqual(rows.map((row) => row.id), ['A', 'B', 'C', 'D', 'E'])
  assert.deepEqual(rows[0].consumers, [])
  assert.equal(rows[0].protection, 'C32A')
  assert.equal(rows[0].poles, '4P')
  assert.equal(rows[0].cable, '5G6 mm² XGB LSOH')
  assert.deepEqual(rows[1].consumers, ['Lighting'])
  assert.deepEqual(rows[4].consumers, ['Floor plan socket'])
  assert.deepEqual(rows[4].rooms, ['Keuken'])
  assert.equal(rows[4].protection, 'C32A')
  assert.equal(rows[4].poles, '4P')
  assert.equal(rows[4].cable, '5G6 mm² XGB LSOH')
  assert.deepEqual(analyzeCircuits(floorPlan).families, ['E'])
  const svg = buildCircuitScheduleSvgs(null, result).join('')
  for (const family of ['A', 'B', 'C', 'D', 'E']) assert.match(svg, new RegExp(`>${family}</text>`))
})

test('reports unlabelled visible sockets while ignoring hidden and already labelled assemblies', () => {
  const socket = {
    kind: 'symbol', position: { x: 100, y: 100 }, name: 'Stopcontact', scale: 1,
    path: 'symbols/Socket outlets/Wall outlet with grounding.svg'
  } as const
  const report = analyzeCircuitSchedule([
    { ...socket, id: 'open', bindingId: '  ', roomName: 'Keuken' },
    { ...socket, id: 'hidden', hidden: true },
    { ...socket, id: 'paired-unlabelled', groupId: 'paired' },
    { ...socket, id: 'paired-labelled', groupId: 'paired', bindingId: 'A1' }
  ], [])
  assert.deepEqual(report.issues, [{
    bindingId: '', severity: 'warn', shapeId: 'open', message: 'Stopcontact zonder kringlabel in Keuken.'
  }])
})

test('separates same-letter circuits and preserves independent edits and cabinet positions', () => {
  const project = projectFixture()
  project.electricalProfile!.boards!.push({ id: 'garage-kast', name: 'Garage', rails: [] })
  project.circuitSpecifications = {
    A: { boardId: 'main', breakerCurrentA: 20, notes: 'Living' },
    A2: { boardId: 'garage-kast', breakerCurrentA: 16, notes: 'Werkbank' }
  }
  const socket = {
    kind: 'symbol', position: { x: 100, y: 100 }, name: 'Stopcontact', scale: 1,
    path: 'symbols/Socket outlets/Wall outlet with grounding.svg'
  } as const
  const floor: Shape[] = [
    { ...socket, id: 'main-a1', bindingId: 'A1' },
    { ...socket, id: 'garage-a2', bindingId: 'A2' },
    { ...socket, id: 'garage-a1', bindingId: 'A1', electrical: { role: 'load', oneWireEligible: true, boardId: 'garage-kast' } }
  ]
  const analyze = (drawing: Project) => analyzeCircuitSchedule(floor, [], drawing.electricalProfile, drawing.circuitSpecifications)
  const items = circuitScheduleEditorItems(project, analyze(project))
  const circuits = items.filter(({ kind }) => kind === 'circuit')
  assert.deepEqual(circuits.map(({ id, boardId, ratedCurrent }) => [id, boardId, ratedCurrent]), [
    ['CIRCUIT:main:A', 'main', 'C20A'], ['CIRCUIT:garage-kast:A', 'garage-kast', 'C16A']
  ])
  const edited = applyCircuitScheduleEdits(project, items, { items: [
    { id: circuits[0].id, gapBefore: 1 }, { id: circuits[1].id, gapBefore: 3 }
  ] }, [{ id: circuits[1].id, note: 'Werkbank garage', symbolChoice: 'oven' }])
  const reopened = buildCircuitSchedulePages(edited, analyze(edited))
  assert.match(reopened.pages[0].render(), />Living<\/text>/)
  assert.match(reopened.pages[1].render(), />Werkbank garage<\/text>/)
  const cabinets = buildCabinetLayoutPages(edited, reopened.items)
  assert.doesNotMatch(cabinets[0].render(), /data-symbol="oven"/)
  assert.match(cabinets[1].render(), /data-symbol="oven"/)
  const placed = configuredCabinetItems(reopened.items, edited.circuitScheduleLayout!).filter(({ kind }) => kind === 'circuit')
  assert.deepEqual(placed.map(({ gapBefore }) => gapBefore), [1, 3])
  assert.throws(() => assignCircuitScheduleRail(edited, reopened.items, circuits[0].id, 'garage-kast'), /Kring A bestaat al in Garage/)
})

test('keeps equally labelled schematic-only circuits on different rails of different cabinets', () => {
  const project = projectFixture()
  const schematic = (boardId: string, current: number): Shape[] => [
    { id: `${boardId}-rail`, kind: 'line', start: { x: 100, y: 1200 }, end: { x: 600, y: 1200 },
      sourceLink: { kind: 'board', id: boardId, role: `rail:${boardId}:rail-1` } },
    ...schematicCircuit('A').map((shape): Shape => ({
      ...shape, id: `${boardId}:${shape.id}`, oneWireRailId: `${boardId}-rail`,
      ...(shape.kind === 'symbol' && shape.sourceLink?.role === 'breaker'
        ? { electrical: { ...shape.electrical!, breakerCurrentA: current } } : {})
    }))
  ]
  const items = circuitScheduleEditorItems(project, analyzeCircuitSchedule([], [...schematic('main', 20), ...schematic('garage', 16)]))
  assert.deepEqual(items.map(({ id, boardId, ratedCurrent }) => [id, boardId, ratedCurrent]), [
    ['CIRCUIT:main:A', 'main', 'C20A'], ['CIRCUIT:garage:A', 'garage', 'C16A']
  ])
})

test('preserves explicit circuit settings over schematic values for floor-plan families', () => {
  const floorPlan: Shape[] = [{
    id: 'socket', kind: 'symbol', position: { x: 100, y: 100 }, name: 'Socket',
    path: 'symbols/Socket outlets/Wall outlet with grounding.svg', scale: 1, bindingId: 'A1'
  }]
  const result = analyzeCircuitSchedule(floorPlan, schematicCircuit('A'), undefined, {
    A: { breakerCurrentA: 20, poles: 2, cableSectionMm2: 2.5 }
  })
  const [row] = circuitScheduleRows(result)
  assert.equal(row.protection, 'C20A')
  assert.equal(row.poles, '2P')
  assert.equal(row.cable, '5G2.5 mm² XGB LSOH')
  assert.deepEqual(row.consumers, ['Socket'])
})

test('does not use a differential on the same circuit as its breaker settings', () => {
  const floorPlan: Shape[] = [{
    id: 'socket', kind: 'symbol', position: { x: 100, y: 100 }, name: 'Socket',
    path: 'symbols/Socket outlets/Wall outlet with grounding.svg', scale: 1, bindingId: 'A1'
  }]
  const differential: Shape = {
    id: 'diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg',
    position: { x: 300, y: 300 }, scale: 1, bindingId: 'A1',
    electrical: { role: 'protection', oneWireEligible: true, breakerCurrentA: 40, poles: 2, rcdSensitivityMa: 30 }
  }
  const [row] = circuitScheduleRows(analyzeCircuitSchedule(floorPlan, [...schematicCircuit('A'), differential]))
  assert.equal(row.protection, 'C32A')
  assert.equal(row.poles, '4P')
})

test('stored circuit specifications override schematic metadata without inventing unused circuits', () => {
  const result = analyzeCircuitSchedule([], schematicCircuit('A'), undefined, {
    A: { breakerCurrentA: 40, poles: 2, cableSectionMm2: 10, boardId: 'garage', notes: 'Bestaande kring' },
    Z: { breakerCurrentA: 16 }
  })
  const rows = circuitScheduleRows(result)
  assert.deepEqual(rows.map((row) => row.id), ['A'])
  assert.equal(rows[0].protection, 'C40A')
  assert.equal(rows[0].poles, '2P')
  assert.equal(rows[0].cable, '5G10 mm² XGB LSOH')
  assert.equal(rows[0].boardId, 'garage')
  assert.equal(rows[0].note, 'Bestaande kring')
  assert.equal(circuitScheduleEditorItems(null, result)[0].note, 'Bestaande kring')
  assert.match(buildCircuitScheduleSvgs(null, result).join(''), />Bestaande kring<\/text>/)
})

test('paginates a readable portrait schedule at 30 rows per page', () => {
  const groups = Array.from({ length: 61 }, (_, index) => group(`C${index + 1}X1`, `Load ${index + 1}`))
  const pages = buildCircuitScheduleSvgs(null, analysis(groups))
  assert.equal(pages.length, 3)
  assert.match(pages[0], /HOOFDVERDEELBORD/)
  assert.match(pages[2], />3\/3 · 3\/3<\/text>/)
})

test('keeps the configured module width while using table pagination', () => {
  const groups = Array.from({ length: 31 }, (_, index) => group(`C${index + 1}X1`, `Load ${index + 1}`))
  const pages = buildCircuitScheduleSvgs(
    { name: 'Test', circuitScheduleLayout: { modulesPerRow: 18 } } as never,
    analysis(groups)
  )
  assert.equal(pages.length, 2)
})

test('creates separate schedule pages for multiple distribution boards', () => {
  const pages = buildCircuitScheduleSvgs(
    {
      name: 'Test',
      electricalProfile: {
        boards: [
          { id: 'main', name: 'Hoofdkast', rails: [{ id: 'rail-1', name: 'Rail 1' }] },
          { id: 'garage', name: 'Garagekast', rails: [{ id: 'rail-1', name: 'Rail 1' }] }
        ]
      }
    } as never,
    analysis([group('A1', 'Socket', 'main'), group('B1', 'Lamp', 'garage')])
  )

  assert.equal(pages.length, 2)
  assert.match(pages[0], /HOOFDKAST/)
  assert.match(pages[0], />A<\/text>/)
  assert.doesNotMatch(pages[0], />B<\/text>/)
  assert.match(pages[1], /GARAGEKAST/)
  assert.match(pages[1], />B<\/text>/)
  assert.doesNotMatch(pages[1], />A<\/text>/)
})

test('flags unassigned light points and switches in the dossier', () => {
  const point = { kind: 'symbol', position: { x: 100, y: 100 }, scale: 1 } as const
  const report = analyzeCircuitSchedule([
    { ...point, id: 'spot', name: 'spot', path: 'symbols/Lighting/Spot.svg' },
    { ...point, id: 'button', name: 'push button', path: 'symbols/Switches/Push button.svg',
      electrical: { role: 'switch', oneWireEligible: true } }
  ], [])
  assert.deepEqual(report.issues.map(issue => issue.message), ['Lichtpunt zonder kringlabel.', 'Schakelaar zonder kringlabel.'])
})

test('resolves old board names on circuits and differentials without collapsing equal devices', () => {
  const project = projectFixture()
  project.electricalProfile!.boards = [{ id: 'main', name: 'KAST I', rails: [],
    mainDifferential: { id: 'main', ratedCurrentA: 63, sensitivityMa: 300, poles: 4, type: 'A' } }]
  const diff = (id: string, railId: string, main = false): Shape => ({
    kind: 'symbol', id, name: 'Differentieel', scale: 2, position: { x: 200, y: 200 },
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg',
    electrical: { role: 'protection', oneWireEligible: true, boardId: 'kast-i', railId,
      breakerCurrentA: main ? 63 : 40, poles: 4, rcdSensitivityMa: main ? 300 : 30 }
  })
  const shapes = schematicCircuit('C').map((s): Shape => s.kind === 'symbol' && s.sourceLink?.role === 'breaker'
    ? { ...s, electrical: { ...s.electrical!, boardId: 'kast-i' } } : s)
  project.pages.sheet = { name: 'KAST I', pageType: 'onewire', creationTime: 1,
    schema: schematicSchema([diff('head', 'rail-1', true), diff('second', 'rail-2'), diff('third', 'rail-3'), ...shapes]) }
  const floor: Shape[] = [{ id: 'c', kind: 'symbol', name: 'Socket', path: 'symbols/Socket outlets/Wall outlet.svg',
    position: { x: 50, y: 50 }, scale: 1, bindingId: 'C1' }]
  const report = analyzeCircuitSchedule(floor, shapes, project.electricalProfile, { C: { boardId: 'KAST I', railId: 'rail-2' } })
  const { items, pages } = buildCircuitSchedulePages(project, report)
  assert.equal(pages.length, 1)
  assert.equal(items.length, 4)
  assert.ok(items.every(item => item.boardId === 'main'))
  assert.equal(items.find(item => item.mainDifferential)?.sourceShapes?.length, 1)
  assert.equal(items.find(item => item.kind === 'circuit')?.differentialIds?.length, 2)
})

test('does not show a default cable for a reserve breaker', () => {
  const result = analyzeCircuitSchedule([], schematicCircuit('O', true).filter(s =>
    s.sourceLink?.role === 'breaker'), undefined, { O: { reserve: true } })
  const [row] = circuitScheduleRows(result)
  assert.equal(row.cable, '')
  assert.equal(row.category, 'Reserve')
})

test('keeps a unique floor circuit on its newly assigned board when reopening the old drawing', () => {
  const project = projectFixture()
  project.electricalProfile!.boards!.push({ id: 'garage', name: 'Garage', rails: [] })
  const floor: Shape[] = [{ id: 'socket', kind: 'symbol', name: 'Socket', bindingId: 'A1',
    path: 'symbols/Socket outlets/Wall outlet.svg', position: { x: 100, y: 200 }, scale: 1 }]
  const drawing = schematicCircuit('A').map((s): Shape => s.kind === 'symbol' && s.sourceLink?.role === 'breaker'
    ? { ...s, electrical: { ...s.electrical!, boardId: 'main' } } : s)
  const analyze = (p: Project) => circuitScheduleRows(analyzeCircuitSchedule(floor, drawing, p.electricalProfile, p.circuitSpecifications))
  const items = circuitScheduleEditorItems(project, analyzeCircuitSchedule(floor, drawing, project.electricalProfile))
  const moved = assignCircuitScheduleRail(project, items, 'A', 'garage')
  assert.deepEqual(analyze(moved.project).map(row => row.boardId), ['garage'])
})
