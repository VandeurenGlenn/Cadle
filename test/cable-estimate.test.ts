import assert from 'node:assert/strict'
import test from 'node:test'
import { estimateCircuitCables, floorPlanBoardLocations } from '../src/editor/cable-estimate.ts'
import { buildCableEstimatePages } from '../src/editor/export/cable-estimate-page.ts'
import { normalizeElectricalProfile } from '../src/editor/electrical-profile.ts'
import type { CircuitScheduleEditorItem } from '../src/editor/circuit-schedule-page.ts'
import type { Shape } from '../src/editor/model/types.ts'
import type { Project } from '../src/types.ts'

const board: Shape = {
  id: 'cabinet', kind: 'symbol', name: 'Distribution board', path: 'symbols/Electrical devices/Distribution board.svg',
  position: { x: 0, y: 0 }, scale: 1
}
const device = (id: string, x: number, y: number, bindingId = 'A1'): Shape => ({
  id, kind: 'symbol', name: 'Wall outlet with grounding', path: 'symbols/Socket outlets/Wall outlet with grounding.svg',
  bindingId, position: { x, y }, scale: 1
})
const plan = (shapes: Shape[], drawingScale?: 50 | 100): Project['pages'][string] => ({
  name: 'Gelijkvloers', pageType: 'groundplan', creationTime: 1,
  schema: { version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document', payload: {
    version: 2, shapes, drawingScale, selectedId: null, paperPreset: 'a3-landscape',
    worldWidth: 3360, worldHeight: 2376, printMargin: 8
  } }] }
})
const project = (scale: 50 | 100 = 100): Project => ({
  uuid: '00000000-0000-4000-8000-000000000001', creationTime: 1, name: 'Cable estimate',
  customer: { name: '', lastname: '' }, installer: { name: '', lastname: '' },
  company: '', address: { street: '', number: '', postalCode: '', city: '' },
  pages: { ground: plan([board, device('a', 80, 0), device('b', 80, 80), device('c', 160, 80, 'A2')], scale) }
})
const items: CircuitScheduleEditorItem[] = [
  { id: 'DIFF:main', kind: 'differential', boardId: 'main', title: '', subtitle: '', poles: '2P', ratedCurrent: '40A', modules: 2 },
  { id: 'A', kind: 'circuit', boardId: 'main', title: '', subtitle: '', poles: '2P', ratedCurrent: 'C20A', modules: 2, cable: '3G2.5 mm² VOB' }
]

test('estimates a shared orthogonal network at the physical page scale, including repeated point IDs', () => {
  const drawing = project()
  assert.equal(estimateCircuitCables(drawing, items)[0].metres, 3)
  assert.equal(estimateCircuitCables(project(50), items)[0].metres, 1.5)
  drawing.pages.schematic = { ...plan([device('schematic-copy', 80000, 80000)]), pageType: 'onewire' }
  drawing.pages.heating = { ...drawing.pages.ground, heatingPlanOf: 'ground' }
  assert.deepEqual(estimateCircuitCables(drawing, items), [{
    id: 'A', boardId: 'main', cable: '3G2.5 mm² VOB', metres: 3, verticalMetres: 0, complete: true, notes: []
  }])
  drawing.pages.ground = plan([{ ...board, position: { x: 0, y: -80 } },
    device('a', 80, 0), device('b', 80, 80), device('c', 160, 80, 'A2')], 100)
  assert.equal(estimateCircuitCables(drawing, items)[0].metres, 4)
})

test('uses explicit board locations and recalculates on circuit reassignment without guessing between boards', () => {
  const drawing = project()
  drawing.pages.garage = { ...plan([{ ...board, id: 'garage-cabinet', position: { x: 800, y: 0 } },
    device('garage-a', 880, 0)], 100), name: 'Garage' }
  drawing.electricalProfile = normalizeElectricalProfile(undefined)
  drawing.electricalProfile.boards!.push({ id: 'garage', name: 'Garage', rails: [] })
  assert.equal(floorPlanBoardLocations(drawing).length, 2)
  assert.equal(estimateCircuitCables(drawing, items)[0].metres, null)
  drawing.electricalProfile.boards![0].floorPlanLocation = { pageKey: 'ground', shapeId: 'cabinet' }
  drawing.electricalProfile.boards![1].floorPlanLocation = { pageKey: 'garage', shapeId: 'garage-cabinet' }
  const main = estimateCircuitCables(drawing, items)[0]
  assert.equal(main.metres, 3)
  assert.equal(main.complete, false)
  assert.match(main.notes.join(), /Niet geraamd op andere bladen: 1 punt/)
  const garage = estimateCircuitCables(drawing, [{ ...items[1], boardId: 'garage' }])[0]
  assert.equal(garage.metres, 1)
  assert.match(garage.notes.join(), /Niet geraamd op andere bladen: 3 punten/)
  drawing.electricalProfile.boards![0].floorPlanLocation.shapeId = 'deleted'
  assert.equal(estimateCircuitCables(drawing, items)[0].metres, null)
})

test('links the nearest circuit points between floors, with a shared vertical allowance and each floor scale', () => {
  const drawing = project()
  drawing.pages.upstairs = { ...plan([device('upstairs-a', 480, 160), device('upstairs-b', 640, 160)], 50), name: '1ste verdiep' }
  const upstairs = estimateCircuitCables(drawing, items)[0]
  assert.equal(upstairs.metres, 8)
  assert.equal(upstairs.verticalMetres, 3)
  assert.equal(upstairs.complete, true)
  assert.match(upstairs.notes.join(), /3,0 m stijg-\/daaltraject/)

  drawing.pages.attic = { ...plan([device('attic-a', 240, 80)], 100), name: 'Zolder' }
  assert.equal(estimateCircuitCables(drawing, items)[0].metres, 11)
  delete drawing.pages.upstairs
  drawing.pages.attic.name = 'Tweede verdieping'
  assert.equal(estimateCircuitCables(drawing, items)[0].metres, 10)
  assert.match(estimateCircuitCables(drawing, items)[0].notes.join(), /6,0 m stijg-\/daaltraject/)
})

test('starts at the cabinet for a circuit entirely on another floor and aligns separate drawings by their walls', () => {
  const wall = (x: number, y: number): Shape => ({ id: 'wall', kind: 'wall', start: { x, y }, end: { x: x + 80, y } })
  const drawing = project()
  drawing.pages.ground = { ...plan([{ ...board, position: { x: 400, y: 400 } }, wall(400, 400)], 100), name: 'Situatieplan' }
  drawing.pages.cellar = { ...plan([wall(800, 800), device('cellar-a', 960, 800)], 50), name: 'Kelder' }
  const estimate = estimateCircuitCables(drawing, items)[0]
  assert.equal(estimate.metres, 4)
  assert.equal(estimate.complete, true)

  drawing.pages.unknown = { ...plan([device('unknown-scale', 0, 0)]), name: 'Verdieping 1' }
  const partial = estimateCircuitCables(drawing, items)[0]
  assert.equal(partial.metres, 4)
  assert.equal(partial.complete, false)
  assert.match(partial.notes.join(), /Niet geraamd op andere bladen: 1 punt/)
})

test('reports absent devices, missing scale and missing cabinet positions rather than inventing zero-length totals', () => {
  const drawing = project()
  drawing.pages.ground = plan([board, device('a', 80, 0)])
  assert.match(estimateCircuitCables(drawing, items)[0].notes.join(), /Tekenschaal ontbreekt/)
  assert.equal(estimateCircuitCables(drawing, items)[0].metres, null)
  drawing.pages.ground = plan([device('a', 80, 0)], 100)
  assert.match(estimateCircuitCables(drawing, items)[0].notes.join(), /Koppel een unieke kastpositie/)
  drawing.pages.ground = plan([board], 100)
  const empty = estimateCircuitCables(drawing, items)[0]
  assert.equal(empty.metres, null)
  assert.match(empty.notes.join(), /Geen gelabelde/)
})

test('exports cable lengths by board, cable type and circuit, marking partial estimates', () => {
  const drawing = project()
  drawing.electricalProfile = normalizeElectricalProfile(undefined)
  Object.assign(drawing.electricalProfile.boards![0], {
    name: 'Hoofdkast', floorPlanLocation: { pageKey: 'ground', shapeId: board.id }
  })
  drawing.electricalProfile.boards!.push({
    id: 'garage', name: 'Garage', rails: [], floorPlanLocation: { pageKey: 'garage', shapeId: 'garage-board' }
  })
  drawing.pages.ground = plan([board, device('main-a', 80, 0), device('main-b', 80, 0, 'B1'), device('main-c', 160, 0, 'C1')], 100)
  drawing.pages.upstairs = { ...plan([device('upstairs-a', 160, 0, 'A2')], 100), name: 'Verdieping 1' }
  drawing.pages.unknown = { ...plan([device('unknown-b', 0, 0, 'B2')], 100), name: 'Bijgebouw' }
  drawing.pages.garage = { ...plan([{ ...board, id: 'garage-board' }, device('garage-a', 80, 0, 'D1')], 100), name: 'Garage' }
  const circuits = [{ ...items[1], note: 'Living & boven' },
    { ...items[1], id: 'B', title: 'Stopcontacten', cable: '5G6 mm² XVB' }, { ...items[1], id: 'C' },
    { ...items[1], id: 'D', title: 'D', boardId: 'garage', defaultDescription: 'Poort' }, { ...items[1], id: 'E', boardId: 'garage' }]
  const pages = buildCableEstimatePages(drawing, estimateCircuitCables(drawing, circuits), circuits)
  assert.deepEqual(pages.map(({ name }) => name), ['Kabelraming · Hoofdkast', 'Kabelraming · Garage'])
  const [main, garage] = pages.map((page) => page.render())
  const cells = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(([, value]) => value).join('|')
  assert.match(main, /viewBox="0 0 210 297"/)
  assert.ok(cells(main).includes('Deeltotaal per kast|8,0 m|Waarvan stijg-/daaltraject|3,0 m|Volledig geraamd|2 van 3 kringen'))
  assert.ok(cells(main).includes('3G2.5 mm² VOB|3,0 m|7,0 m|2/2 volledig|5G6 mm² XVB|0,0 m|1,0 m|0/1 volledig'))
  assert.ok(cells(main).includes('Kring|Omschrijving|Kabeltype en sectie|Stijg/daal|Totaal|Dekking'))
  assert.ok(cells(main).includes('A|Living &amp; boven|3G2.5 mm² VOB|3,0 m|5,0 m|Volledig|B|Stopcontacten|5G6 mm² XVB|0,0 m|1,0 m|Deelraming'))
  assert.ok(cells(garage).includes('D|Poort|3G2.5 mm² VOB|0,0 m|1,0 m|Volledig|E|-|3G2.5 mm² VOB|-|-|Niet geraamd'))
  assert.doesNotMatch(garage, /5G6 mm² XVB/)
  assert.deepEqual(buildCableEstimatePages(drawing, [], circuits), [])
})

test('keeps duplicate circuit letters and their cable totals separate per cabinet', () => {
  const drawing = project()
  drawing.electricalProfile = normalizeElectricalProfile(undefined)
  Object.assign(drawing.electricalProfile.boards![0], {
    name: 'Hoofdkast', floorPlanLocation: { pageKey: 'ground', shapeId: board.id }
  })
  drawing.electricalProfile.boards!.push({
    id: 'garage', name: 'Garage', rails: [], floorPlanLocation: { pageKey: 'ground', shapeId: 'garage-board' }
  })
  drawing.circuitSpecifications = { A: { boardId: 'main' }, A2: { boardId: 'garage' } }
  drawing.pages.ground = plan([
    board, { ...board, id: 'garage-board', position: { x: 800, y: 0 } },
    device('main-a', 80, 0), device('garage-a', 960, 0, 'A2')
  ], 100)
  drawing.pages.upstairs = { ...plan([device('upstairs-a', 160, 0, 'A3')], 100), name: 'Verdieping 1' }
  const circuits = [
    { ...items[1], id: 'CIRCUIT:main:A', note: 'Living' },
    { ...items[1], id: 'CIRCUIT:garage:A', boardId: 'garage', note: 'Werkbank', cable: '5G6 mm² XVB' }
  ]
  const estimates = estimateCircuitCables(drawing, circuits)
  assert.deepEqual(estimates.map(({ metres, verticalMetres }) => [metres, verticalMetres]), [[5, 3], [2, 0]])
  const [main, garage] = buildCableEstimatePages(drawing, estimates, circuits).map((page) => page.render())
  assert.match(main, />A<\/text>\s*<text[^>]+>Living<\/text>/)
  assert.match(garage, />A<\/text>\s*<text[^>]+>Werkbank<\/text>/)
  assert.doesNotMatch(main, /Werkbank|5G6/)
  assert.doesNotMatch(garage, /Living|3G2.5/)
})

test('paginates both cable types and circuit rows with their column labels', () => {
  const estimates = Array.from({ length: 38 }, (_, index) => ({
    id: `A${index + 1}`, boardId: 'main', cable: `Type ${index + 1}`, metres: 4, verticalMetres: 3, complete: true, notes: []
  }))
  const circuit = { ...items[1], id: 'A38', note: 'Eerste regel\nTweede regel\nDerde regel\nVierde regel' }
  const pages = buildCableEstimatePages(project(), estimates, [circuit])
  assert.equal(pages.length, 3)
  const [first, second, third] = pages.map((page) => page.render())
  assert.match(first, />Totalen per kabeltype<\/text>/)
  assert.match(second, />Totalen per kabeltype<\/text>/)
  assert.match(second, />Raming per kring<\/text>/)
  assert.match(third, />Raming per kring<\/text>/)
  assert.match(third, />A38<\/text>/)
  assert.match(third, />Eerste regel<\/text><text[^>]+>Tweede regel<\/text><text[^>]+>Derde regel<\/text><text[^>]+>Vierde regel<\/text>/)
})
