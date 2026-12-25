import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { CadleApp } from '../../src/editor/cadle-app.ts'
import type { AppShell } from '../../src/shell/app-shell.ts'
import type { Project, UUID } from '../../src/types.ts'
import type { LineShape, Shape, SymbolShape } from '../../src/editor/model/types.ts'
import { normalizeElectricalProfile } from '../../src/editor/electrical-profile.ts'
import { nativeStateForProjectPage } from '../../src/editor/model/document-state.ts'
import { buildKamrailCircuitBundle } from '../../src/editor/layout/onewire-helpers.ts'
import { oneWireSymbolBounds, oneWireSymbolNodeInfo, oneWireSymbolScaleFor, oneWireSymbolTerminalInfo } from '../../src/editor/layout/onewire-symbol-nodes.ts'
import { oneWireLayoutBounds, oneWireSymbolConnectionAnchors } from '../../src/editor/layout/onewire-connections.ts'
import { ONE_WIRE_LAYOUT_VERSION } from '../../src/editor/layout/onewire-layout-plan.ts'
import { applyOneWireCircuitPresentation } from '../../src/editor/layout/onewire-circuit-presentation.ts'
import { translateShape } from '../../src/editor/interaction/shape-transforms.ts'
import { protectionAnnotationLayout } from '../../src/editor/layout/protection-label-layout.ts'
import { buildOneWireTopology } from '../../src/editor/layout/onewire-topology.ts'

const ground = '00000000-0000-4000-8000-000000000102' as UUID
const schematic = '00000000-0000-4000-8000-000000000104' as UUID
const schema = (shapes: Shape[]) => ({
  version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document', payload: {
    version: 2, paperLayoutVersion: 1, oneWireLayoutVersion: ONE_WIRE_LAYOUT_VERSION,
    drawingScale: 100, shapes, selectedId: null, paperPreset: 'a3-landscape', printMargin: 10,
    worldWidth: 3360, worldHeight: 2376
  } }]
})
const device = (id: string, x: number, y: number, bindingId?: string, name = 'Wall outlet with grounding'): SymbolShape => ({
  id, kind: 'symbol', name, path: `symbols/${name === 'Distribution board' ? 'Electrical devices' : 'Socket outlets'}/${name}.svg`,
  position: { x, y }, scale: 1, bindingId
})
const fixture = (): Project => ({
  uuid: randomUUID(), creationTime: 1, name: 'Kabelraming',
  customer: { name: '', lastname: '' }, installer: { name: '', lastname: '' }, company: '',
  address: { street: '', number: '', postalCode: '', city: '' },
  electricalProfile: { ...normalizeElectricalProfile(undefined), boards: [
    { id: 'main', name: 'Hoofdkast', rails: [{ id: 'rail-1', name: 'Rail 1' }] },
    { id: 'garage', name: 'Garage', rails: [{ id: 'rail-1', name: 'Rail 1' }] }
  ] },
  circuitSpecifications: {
    A: { cableType: 'VOB', cableSectionMm2: 2.5, cableConductors: 3, boardId: 'main' },
    B: { cableType: 'XVB', cableSectionMm2: 6, cableConductors: 5, boardId: 'garage' }
  },
  pages: {
    [ground]: { creationTime: 1, name: 'Situatieplan', pageType: 'groundplan', order: 0, schema: schema([
      device('main-board', 400, 400, undefined, 'Distribution board'),
      device('garage-board', 1200, 400, undefined, 'Distribution board'),
      device('a1', 480, 400, 'A1'), device('a2', 480, 480, 'A2'), device('b1', 1280, 400, 'B1')
    ]) },
    [schematic]: { creationTime: 2, name: 'Eendraads', pageType: 'onewire', order: 1, schema: schema([]) }
  }
})
const seed = async (page: Page, project: Project) => {
  await page.goto('/#!/projects')
  await expect(page.locator('projects-field')).toBeVisible()
  await page.evaluate(async (project) => {
    const root = await navigator.storage.getDirectory()
    for (const [directory, value] of [['projects', project.name], ['project-data', JSON.stringify(project)]]) {
      const store = await root.getDirectoryHandle(directory, { create: true })
      const file = await store.getFileHandle(project.uuid, { create: true })
      const writer = await file.createWritable()
      await writer.write(value)
      await writer.close()
    }
  }, project)
  await page.reload()
  await page.locator(`projects-field custom-list-item[data-name="${project.name}"]`).click({ position: { x: 12, y: 18 } })
  const app = page.locator('cadle-app:not([read-only])')
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), ground)).toBe(true)
  return app
}

const cabinetSlot = async (rail: Locator, column: number) => {
  await rail.scrollIntoViewIfNeeded()
  return rail.evaluate((element: HTMLElement, column) => {
    const rect = element.getBoundingClientRect()
    const width = Number(element.style.getPropertyValue('--modules'))
    return { x: rect.left + element.clientLeft + (column - 0.5) * element.clientWidth / width, y: rect.top + rect.height / 2 }
  }, column)
}

const dragCabinetDevice = async (page: Page, device: Locator, rail: Locator, column: number) => {
  await device.scrollIntoViewIfNeeded()
  const source = (await device.boundingBox())!
  await page.mouse.move(source.x + 3, source.y + source.height / 2)
  await page.mouse.down()
  const destination = await cabinetSlot(rail, column)
  await page.mouse.move(destination.x, destination.y, { steps: 6 })
  await page.mouse.up()
}

test('removes empty rails and preserves occupied rails', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.electricalProfile!.boards!.push({ id: 'empty', name: 'Lege kast', rails: [
    { id: 'rail-1', name: 'Rail 1' }, { id: 'rail-2', name: 'Rail 2' }
  ] })
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  const board = planner.locator('.cabinet-board[data-board-id="main"]')
  const emptyBoard = planner.locator('.cabinet-board[data-board-id="empty"]')
  await emptyBoard.getByRole('button', { name: /Remove (?:Rail|Row) 2/ }).click()
  await expect.poll(() => shell.evaluate((element) =>
    (element as AppShell).project!.electricalProfile!.boards!.find((item) => item.id === 'empty')!.rails.length)).toBe(1)
  const rails = () => shell.evaluate((element) => (element as AppShell).project!.electricalProfile!.boards![0].rails)
  await board.getByRole('button', { name: 'Add row 2 to Hoofdkast' }).click()
  await expect.poll(async () => (await rails()).length).toBe(2)
  await board.getByRole('button', { name: /Remove (?:Row|Rail) 2/ }).click()
  await expect.poll(async () => (await rails()).length).toBe(1)
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  expect(await rails()).toHaveLength(1)
  await board.getByRole('button', { name: 'Add row 2 to Hoofdkast' }).click()
  await expect.poll(async () => (await rails()).length).toBe(2)
  const railTwo = board.locator('.cabinet-row[data-cabinet-row="2"]')
  await dragCabinetDevice(page, board.locator('.cabinet-device[data-item-id="A"]'), railTwo, 1)
  await board.getByRole('button', { name: /Remove (?:Row|Rail) 2/ }).click()
  await expect(planner.locator('.announcement')).toContainText('This rail is occupied')
  expect(await rails()).toHaveLength(2)
  await planner.getByRole('button', { name: 'Save layout' }).click()
  await expect(planner).not.toBeVisible()
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  await expect(railTwo.locator('[data-item-id="A"]')).toBeVisible()
  await board.getByRole('button', { name: /Remove (?:Row|Rail) 2/ }).click()
  await expect(planner.locator('.announcement')).toContainText('This rail is occupied')
  expect(await rails()).toHaveLength(2)
})

test('removes and restores an empty middle rail without moving the rail above it', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.electricalProfile!.boards![0].rails.push(
    { id: 'rail-2', name: 'Rail 2' }, { id: 'rail-3', name: 'Rail 3' })
  project.circuitSpecifications!.A.railId = 'rail-3'
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  const board = planner.locator('.cabinet-board[data-board-id="main"]')
  const circuit = board.locator('[data-item-id="A"]')
  const row = (number: number) => board.locator(`.cabinet-row[data-cabinet-row="${number}"]`)
  const railIds = () => shell.evaluate((element) =>
    (element as AppShell).project!.electricalProfile!.boards![0].rails.map((rail) => rail.id))
  await expect(row(3).locator('[data-item-id="A"]')).toBeVisible()
  await board.getByRole('button', { name: /Remove (?:Rail|Row) 2/ }).click()
  await expect.poll(railIds).toEqual(['rail-1', 'rail-3'])
  await expect(row(2)).toHaveCount(0)
  await expect(row(3).locator('[data-item-id="A"]')).toBeVisible()
  await circuit.focus()
  await circuit.press('Enter')
  await circuit.press('ArrowDown')
  await expect(row(1).locator('[data-item-id="A"]')).toBeVisible()
  await circuit.press('ArrowUp')
  await expect(row(3).locator('[data-item-id="A"]')).toBeVisible()
  await board.getByRole('button', { name: 'Add row 2 to Hoofdkast' }).click()
  await expect.poll(railIds).toContain('rail-2')
  await expect(row(3).locator('[data-item-id="A"]')).toBeVisible()
  await board.getByRole('button', { name: /Remove (?:Rail|Row) 2/ }).click()
  await expect.poll(railIds).toEqual(['rail-1', 'rail-3'])
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  await expect(row(2)).toHaveCount(0)
  await expect(row(3).locator('[data-item-id="A"]')).toBeVisible()
})

test('shows wider devices in the planner and uses the width of a portrait A4 sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  const module = planner.locator('.cabinet-device[data-item-id="A"]')
  await planner.getByRole('button', { name: 'Add row 2 to Hoofdkast' }).click()
  await expect(planner.getByRole('button', { name: /Remove (?:Rail|Row) 2/ })).toBeVisible()
  const assertWideDevice = async (device: Locator) => {
    const size = await device.boundingBox()
    expect(size).not.toBeNull()
    expect(size!.width).toBeGreaterThan(95)
    expect(size!.height / size!.width).toBeLessThan(2)
  }

  await page.evaluate(() => {
    const open = window.open.bind(window)
    window.open = (...args) => {
      const popup = open(...args)
      if (popup) popup.print = () => { popup.document.documentElement.dataset.printRequested = 'true' }
      return popup
    }
  })
  for (const width of ['18', '24']) {
    await planner.getByRole('combobox', { name: 'Modules per row for Hoofdkast' }).selectOption(width)
    await assertWideDevice(module)
    const [print] = await Promise.all([
      page.context().waitForEvent('page'), planner.getByRole('button', { name: 'Print board layout' }).click()
    ])
    await expect(print.locator('html')).toHaveAttribute('data-print-requested', 'true')
    await print.setViewportSize({ width: 1280, height: 900 })
    expect(await print.locator('style').textContent()).toContain('@page { size: A4 portrait; margin: 8mm 5mm; }')
    await expect(print.locator('.remove-rail')).toHaveCount(0)
    const printedRail = (await print.locator('.cabinet-row').first().boundingBox())!
    expect(printedRail.width).toBeCloseTo(200 * 96 / 25.4, 0)
    await print.close()
  }
})

test('shares circuit descriptions and symbols between the overview and cabinet layout', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.name = 'Kringomschrijvingen'
  project.circuitSpecifications!.A.notes = 'Bestaande omschrijving'
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  const overviewEdit = overview.getByRole('button', { name: 'Edit description for circuit A' })
  const plannerEdit = planner.getByRole('button', { name: 'Edit description for circuit A' })
  const input = page.locator('input-form-dialog')
  const edit = async (button: Locator, current: string, value: string, symbol?: string) => {
    await button.click()
    await expect(input.getByLabel('Description', { exact: true })).toHaveValue(current)
    await input.getByLabel('Description', { exact: true }).fill(value)
    if (symbol) await input.getByLabel('Symbol on board layout').selectOption(symbol)
    await input.getByRole('button', { name: 'Apply description' }).click()
  }

  const overviewText = overviewEdit.locator('.description-text')
  await expect(overviewText).toHaveText('Bestaande omschrijving')
  await edit(overviewEdit, 'Bestaande omschrijving', 'Stopcontacten keuken', 'oven')
  await expect(overviewText).toHaveText('Stopcontacten keuken')
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  const module = planner.locator('.cabinet-device[data-item-id="A"]')
  await expect(module).toContainText('Stopcontacten keuken')
  await expect(module.locator('[data-symbol="oven"]')).toBeVisible()
  await edit(plannerEdit, 'Stopcontacten keuken', 'Stopcontacten keukeneiland', 'microwave')
  await expect(module).toContainText('Stopcontacten keukeneiland')
  const rail = planner.locator('.cabinet-board[data-board-id="main"] [data-row="0"]')
  await dragCabinetDevice(page, module, rail, 5)
  await planner.getByRole('button', { name: 'Save layout' }).click()
  await expect(overviewText).toHaveText('Stopcontacten keukeneiland')
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect(overviewText).toHaveText('Stopcontacten keukeneiland')
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  await expect(module).toHaveCSS('grid-column', '5 / span 2')
  await expect(module.locator('[data-symbol="microwave"]')).toBeVisible()
  await edit(plannerEdit, 'Stopcontacten keukeneiland', 'Tijdelijke tekst')
  await planner.getByRole('button', { name: 'Cancel' }).click()
  await expect(overviewText).toHaveText('Stopcontacten keukeneiland')

  await shell.evaluate((element) => { void (element as AppShell).exportProjectPdf('dossier-met-kastlayout.pdf') })
  const dossier = page.getByRole('dialog', { name: 'Review dossier' })
  const dossierPages = dossier.locator('.page-name')
  await expect(dossierPages).toHaveText([
    'Dossier cover', 'Kringenoverzicht · Hoofdkast', 'Kringenoverzicht · Garage',
    'Kastlayout · Hoofdkast', 'Kastlayout · Garage', 'Kabelraming · Hoofdkast', 'Kabelraming · Garage', 'Situatieplan', 'Eendraads'
  ])
  const [download] = await Promise.all([
    page.waitForEvent('download'), dossier.getByRole('button', { name: 'Export PDF' }).click()
  ])
  expect(download.suggestedFilename()).toBe('dossier-met-kastlayout.pdf')
  const pdf = await readFile(await download.path())
  expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(9)
  const pageBoxes = [...pdf.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)]
  expect(pageBoxes.slice(1, 7).map(([, width, height]) => Number(width) < Number(height))).toEqual(Array(6).fill(true))

  await edit(overviewEdit, 'Stopcontacten keukeneiland', '')
  await expect(overviewEdit).not.toContainText('Stopcontacten keukeneiland')
  const saved = await shell.evaluate((element) => (element as AppShell).project.circuitSpecifications?.A)
  expect(saved).toEqual({ cableType: 'VOB', cableSectionMm2: 2.5, cableConductors: 3, boardId: 'main' })
})

test('downloads the complete dossier with independent same-letter circuits @dossier-pdf', async ({ page }, testInfo) => {
  const project = fixture()
  project.name = 'Dossier met twee kasten'
  project.company = 'Dimac BV'
  project.pages[ground].name = 'Gelijkvloers'
  project.pages[ground].schema = schema([
    device('main-board', 400, 400, undefined, 'Distribution board'),
    device('garage-board', 1200, 400, undefined, 'Distribution board'),
    device('living', 480, 400, 'A1'), device('garage', 1360, 400, 'A2'),
    device('unlabelled', 500, 500)
  ])
  project.pages[randomUUID()] = {
    creationTime: 3, name: 'Verdieping 1', pageType: 'groundplan', order: 2,
    schema: schema([device('living-upstairs', 560, 400, 'A3')])
  }
  project.pages[schematic].schema = schema([
    { id: 'notice', kind: 'text', position: { x: 400, y: 120 }, text: 'Schema verdeelborden' },
    { id: 'garagerail', kind: 'line', start: { x: 400, y: 520 }, end: { x: 600, y: 520 },
      sourceLink: { kind: 'board', id: 'garage', role: 'rail:garage:rail-1' } },
    { ...device('garage-breaker', 460, 450, 'A'), name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg',
      oneWireRailId: 'garagerail', electrical: { role: 'protection', oneWireEligible: true, breakerCurrentA: 16, poles: 2 } }
  ])
  project.circuitSpecifications = {
    A: { boardId: 'main', notes: 'Living en boven', cableType: 'VOB', cableSectionMm2: 2.5, cableConductors: 3, breakerCurrentA: 20 },
    A2: { boardId: 'garage', notes: 'Stopcontact werkbank', cableType: 'XVB', cableSectionMm2: 6, cableConductors: 5, breakerCurrentA: 16 }
  }
  project.electricalProfile!.boards![0].floorPlanLocation = { pageKey: ground, shapeId: 'main-board' }
  project.electricalProfile!.boards![1].floorPlanLocation = { pageKey: ground, shapeId: 'garage-board' }
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const main = overview.locator('[data-board-id="main"] [data-circuit-id="A"]')
  const garage = overview.locator('[data-board-id="garage"] [data-circuit-id="A"]')
  await expect(main).toContainText('Living en boven')
  await expect(main).toContainText('ca. 5,0 m')
  await expect(garage).toContainText('Stopcontact werkbank')
  await expect(garage).toContainText('ca. 2,0 m')

  await page.evaluate(() => {
    const sources: string[] = []
    Object.assign(window, { dossierSvgSources: sources })
    const property = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
    const setSrc = property.set!
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...property,
      set(value: string) {
        const prefix = 'data:image/svg+xml;charset=utf-8,'
        if (value.startsWith(prefix)) sources.push(decodeURIComponent(value.slice(prefix.length)))
        setSrc.call(this, value)
      }
    })
  })
  await shell.evaluate((element) => { void (element as AppShell).exportProjectPdf('dossier-twee-kasten.pdf') })
  const dossier = page.getByRole('dialog', { name: 'Review dossier' })
  await expect(dossier.getByText('Stopcontact zonder kringlabel.')).toBeVisible()
  const names = [
    'Dossier cover', 'Kringenoverzicht · Hoofdkast', 'Kringenoverzicht · Garage',
    'Kastlayout · Hoofdkast', 'Kastlayout · Garage', 'Kabelraming · Hoofdkast',
    'Kabelraming · Garage', 'Gelijkvloers', 'Eendraads', 'Verdieping 1'
  ]
  await expect(dossier.locator('.page-name')).toHaveText(names)
  const [download] = await Promise.all([
    page.waitForEvent('download'), dossier.getByRole('button', { name: 'Export PDF' }).click()
  ])
  const path = testInfo.outputPath('dossier-twee-kasten.pdf')
  await download.saveAs(path)
  await testInfo.attach('Dossier PDF', { path, contentType: 'application/pdf' })
  const pdf = (await readFile(path)).toString('latin1')
  expect(pdf).toMatch(/^%PDF-/)
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(names.length)
  const pageBoxes = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)]
  expect(pageBoxes.map(([, width, height]) => Number(width) < Number(height)))
    .toEqual([false, true, true, true, true, true, true, false, false, false])
  const sources = await page.evaluate(() => (window as Window & { dossierSvgSources: string[] }).dossierSvgSources)
  const cover = sources.find(svg => svg.includes('Elektrisch dossier'))
  expect(cover).toContain('fill:#d7641d')
  expect(cover).toContain('fill:#fff')
  expect(cover).not.toContain('var(--symbol-fill')
  const estimates = sources.filter((svg) => svg.includes('Raming per kring'))
  expect(estimates).toHaveLength(2)
  expect(estimates[0]).toContain('Living en boven')
  expect(estimates[0]).toContain('>3,0 m</text>')
  expect(estimates[0]).toContain('>5,0 m</text>')
  expect(estimates[1]).toContain('Stopcontact werkbank')
  expect(estimates[1]).toContain('>2,0 m</text>')
  expect(sources.some((svg) => svg.includes('Schema verdeelborden'))).toBe(true)
})

test('shows schematic breaker and cable values for a circuit also present on the floor plan', async ({ page }) => {
  const project = fixture()
  project.name = 'Kringenoverzicht eendraadsgegevens'
  project.circuitSpecifications!.A = { boardId: 'main' }
  let nextId = 0
  const bundle = buildKamrailCircuitBundle({
    rail: { id: 'rail', kind: 'line', start: { x: 100, y: 1200 }, end: { x: 2000, y: 1200 } },
    anchorX: 400,
    options: { family: 'A', amps: 32, poles: 4, cableConductors: 5, cableSectionMm2: 6, cableType: 'XVB',
      autoIncludeFamily: true },
    familyComponents: [{ bindingId: 'A1', kind: 'load', sourceShapeId: 'a1',
      sourceName: 'Wall outlet with grounding',
      sourcePath: 'symbols/Socket outlets/Wall outlet with grounding.svg' }],
    nextShapeId: () => `generated-${++nextId}`,
    oneWireComponentSymbol: () => ({ name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }),
    oneWireSymbolScale: (path) => oneWireSymbolScaleFor(path)!,
    symbolContentBounds: (shape) => oneWireSymbolBounds(shape)!,
    branchStroke: '#000000'
  })!
  project.pages[schematic].schema = schema(bundle.shapes)
  await seed(page, project)
  await page.locator('app-shell').evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const circuit = overview.locator('.device[data-circuit-id="A"]')
  await expect(circuit.locator('.protection')).toHaveText('4P · C32A')
  await expect(circuit.locator('.cable-estimate')).toContainText('5G6 mm² XVB')
  await overview.getByRole('button', { name: 'Board layout planner' }).click()
  await expect(page.getByRole('dialog', { name: 'Board layout planner' })
    .locator('.cabinet-device[data-item-id="A"] .device-rating')).toHaveText('4P C32A')
})

test('shows cable totals per board and cable type, updates assignments and remembers physical cabinet positions', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1100 })
  const app = await seed(page, fixture())
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const main = overview.locator('.board-section').filter({ has: page.getByRole('heading', { name: 'Hoofdkast', exact: true }) })
  const garage = overview.locator('.board-section').filter({ has: page.getByRole('heading', { name: 'Garage', exact: true }) })
  await expect(main).toContainText('No cable estimate yet')
  await overview.getByLabel('Board location for Hoofdkast').selectOption(`${ground}/main-board`)
  await overview.getByLabel('Board location for Garage').selectOption(`${ground}/garage-board`)
  await expect(main.locator('.cable-total')).toContainText('Estimated total: 2,0 m')
  await expect(main.locator('.cable-total')).toContainText('3G2.5 mm² VOB: 2,0 m')
  await expect(garage.locator('.cable-total')).toContainText('5G6 mm² XVB: 1,0 m')
  await overview.getByLabel('Board for circuit B', { exact: true }).selectOption('main')
  await expect(main.locator('.cable-total')).toContainText('Estimated total: 13,0 m')
  await expect(main.locator('.cable-total')).toContainText('5G6 mm² XVB: 11,0 m')
  await expect(garage.locator('.cable-total')).toContainText('No cable estimate yet')
  await overview.getByLabel('Board for circuit B', { exact: true }).selectOption('garage')
  await shell.evaluate((element, key) => (element as AppShell).loadPage(key), ground)
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), ground)).toBe(true)
  const point = await app.locator('g.shape-symbol[data-shape-id="a2"] path').first().evaluate((path: SVGPathElement) => {
    const point = path.getPointAtLength(2).matrixTransform(path.getScreenCTM()!)
    return { x: point.x, y: point.y }
  })
  await page.mouse.click(point.x, point.y)
  await expect.poll(() => shell.evaluate((element) => (element as AppShell).selectedObjectCount)).toBe(1)
  for (let index = 0; index < 8; index++) await page.keyboard.press('ArrowRight')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  await expect(main.locator('.cable-total')).toContainText('Estimated total: 2,5 m')
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect.poll(() => shell.evaluate((element) => (element as AppShell).project.electricalProfile?.boards
    ?.find((board) => board.id === 'main')?.floorPlanLocation?.shapeId)).toBe('main-board')
  await expect(overview.getByLabel('Board location for Hoofdkast')).toHaveValue(`${ground}/main-board`)
  await expect(garage.locator('.cable-total')).toContainText('Estimated total: 1,0 m')
  await expect(main.locator('.cable-total')).toContainText('Estimated total: 2,5 m')
})

test('includes upper-floor points in the per-circuit and per-board cable totals', async ({ page }) => {
  const project = fixture()
  project.pages[ground].name = 'Gelijkvloers'
  project.pages[randomUUID()] = {
    creationTime: 3, name: 'Verdieping 1', pageType: 'groundplan', order: 2,
    schema: schema([device('a3', 480, 560, 'A3'), device('a4', 560, 560, 'A4')])
  }
  project.electricalProfile!.boards![0].floorPlanLocation = { pageKey: ground, shapeId: 'main-board' }
  await seed(page, project)
  await page.locator('app-shell').evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const cabinet = overview.locator('.board-section[data-board-id="main"]')
  const estimate = cabinet.locator('[data-circuit-id="A"] .cable-estimate')
  await expect(estimate.locator('strong')).toHaveText('ca. 7,0 m')
  await expect(estimate).toContainText('3,0 m stijg-/daaltraject')
  await expect(cabinet.locator('.cable-total')).toContainText('Estimated total: 7,0 m')
})

test('shows differential coverage per row and opens a persistent cabinet module planner', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.name = 'Differentielen en kastlayout'
  const main = project.electricalProfile!.boards![0]
  main.rails.push({ id: 'rail-2', name: 'Badkamer' })
  main.mainDifferential = { id: 'main', poles: 2, ratedCurrentA: 40, sensitivityMa: 300, type: 'A' }
  project.electricalProfile!.boards![1].mainDifferential = { id: 'garage-main', poles: 2, ratedCurrentA: 40, sensitivityMa: 300, type: 'A' }
  project.circuitSpecifications!.B = { ...project.circuitSpecifications!.B, boardId: 'main', railId: 'rail-2', notes: 'Stopcontacten badkamer' }
  project.oneWireTopology = { version: 1, consumers: true, solar: false, residualBreaker: false,
    additionalDifferentials: [{ count: 1, purpose: 'consumers', boardId: 'main', railId: 'rail-2', poles: 2, sensitivityMa: 30, ratedCurrentA: 40 }] }
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const circuitA = overview.locator('.device[data-circuit-id="A"]')
  const circuitB = overview.locator('.device[data-circuit-id="B"]')
  await expect(circuitA.locator('.protection-assignment')).toContainText('300mA')
  await expect(circuitA.locator('.protection-assignment')).not.toContainText('30mA')
  await expect(circuitB.locator('.protection-assignment')).toContainText('Badkamer')
  await expect(circuitB.locator('.protection-assignment')).toContainText('30mA')
  const additional = overview.locator('.device[data-kind="differential"]').filter({ hasText: 'Supplies: B' })
  await expect(additional).toHaveCount(1)
  await expect(additional).toContainText('Badkamer')
  const input = page.locator('input-form-dialog')
  await additional.getByRole('button', { name: 'Edit description for RCD', exact: true }).click()
  await input.getByLabel('Description', { exact: true }).fill('Badkamerbeveiliging')
  await input.getByRole('button', { name: 'Apply description', exact: true }).click()
  await expect(additional.locator('.description-text')).toHaveText('Badkamerbeveiliging')
  await expect(circuitB.locator('.protection-assignment')).toContainText('Badkamerbeveiliging')
  const before = await shell.evaluate((element) => (element as AppShell).project)
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  await expect(planner.locator('.cabinet-device[data-kind="differential"]')).toHaveCount(3)
  const rowDiffId = 'DIFF:main:additional-differential-consumers-1'
  await planner.getByLabel('Board width').selectOption('18')
  await expect(planner.locator(`[data-item-id="${rowDiffId}"]`)).toContainText('Badkamerbeveiliging')
  await planner.locator('.cabinet-board[data-board-id="main"]')
    .getByRole('button', { name: 'Edit description for main RCD', exact: true }).click()
  await input.getByLabel('Description', { exact: true }).fill('Algemene beveiliging')
  await input.getByRole('button', { name: 'Apply description', exact: true }).click()
  const firstRail = planner.locator('.cabinet-board[data-board-id="main"] .cabinet-row[data-row="0"]')
  await dragCabinetDevice(page, planner.locator(`[data-item-id="${rowDiffId}"]`), firstRail, 1)
  await expect(firstRail.locator(`[data-item-id="${rowDiffId}"]`)).toBeVisible()
  const secondRail = planner.locator('.cabinet-board[data-board-id="main"] .cabinet-row[data-cabinet-row="2"]')
  await dragCabinetDevice(page, planner.locator(`[data-item-id="${rowDiffId}"]`), secondRail, 1)
  await expect(secondRail.locator('.cabinet-device').first()).toHaveAttribute('data-item-id', rowDiffId)
  await dragCabinetDevice(page, planner.locator('[data-item-id="B"]'), secondRail, 9)
  await expect(planner.locator('.cabinet-device[data-item-id="B"]')).toHaveAttribute('style', /grid-column:9 \/ span 2/)
  const assertAligned = async (container: Locator) => {
    const circuit = container.locator('[data-item-id="B"]')
    const differential = container.locator(`[data-item-id="${rowDiffId}"]`)
    for (const selector of ['.device-label', '.device-rating', '.device-note']) {
      const first = (await circuit.locator(selector).boundingBox())!
      const second = (await differential.locator(selector).boundingBox())!
      expect(first.y).toBeCloseTo(second.y)
    }
  }
  await assertAligned(planner)
  await page.evaluate(() => {
    const open = window.open.bind(window)
    window.open = (...args) => {
      const popup = open(...args)
      if (popup) popup.print = () => { popup.document.documentElement.dataset.printRequested = 'true' }
      return popup
    }
  })
  const [print] = await Promise.all([
    page.context().waitForEvent('page'), planner.getByRole('button', { name: 'Print board layout' }).click()
  ])
  await expect(print.locator('html')).toHaveAttribute('data-print-requested', 'true')
  await expect(print.getByRole('heading', { name: `Kastlayout · ${project.name}` })).toBeVisible()
  await expect(print.getByRole('heading', { name: 'Garage', exact: true })).toBeVisible()
  await expect(print.locator('[data-item-id="B"]')).toHaveCSS('grid-column', '9 / span 2')
  await expect(print.locator(`.cabinet-row[data-cabinet-row="2"] [data-item-id="${rowDiffId}"]`)).toBeVisible()
  await expect(print.locator(`[data-item-id="${rowDiffId}"] .device-rating`)).toHaveText('2P 40A 30mA')
  await expect(print.locator('[data-item-id="B"] [data-symbol="sockets"]')).toBeVisible()
  await expect(print.locator('[data-item-id="B"] .device-note')).toHaveText('Stopcontacten badkamer')
  await expect(print.locator('[data-item-id="B"] .device-note')).toBeVisible()
  const iconBox = (await print.locator('[data-item-id="B"] .device-symbol').boundingBox())!
  const labelBox = (await print.locator('[data-item-id="B"] .device-label').boundingBox())!
  expect(iconBox.y + iconBox.height).toBeLessThan(labelBox.y)
  await assertAligned(print.locator('.cabinet-preview'))
  await expect(print.locator('[data-item-id="A"] .device-note')).toHaveText('Stopcontacten')
  await expect(print.locator(`[data-item-id="${rowDiffId}"] .device-note`)).toHaveText('Badkamerbeveiliging')
  await expect(print.locator('.cabinet-rail').getByText('Stopcontacten badkamer', { exact: true })).toHaveCount(1)
  await expect(print.locator('.cabinet-rail').getByText('Badkamerbeveiliging', { exact: true })).toHaveCount(1)
  await expect(print.locator('.cabinet-rail').getByText('Algemene beveiliging', { exact: true })).toHaveCount(1)
  await expect(print.getByRole('button')).toHaveCount(0)
  await expect(print.locator('.cabinet-new-row')).toHaveCount(0)
  await print.close()
  await planner.getByRole('button', { name: 'Save layout', exact: true }).click()
  await expect(planner).not.toBeVisible()
  const saved = await shell.evaluate((element) => (element as AppShell).project)
  expect(saved.circuitScheduleLayout?.modulesPerRow).toBe(18)
  expect(saved.pages[schematic].schema).toEqual(before.pages[schematic].schema)
  expect(saved.circuitSpecifications).toEqual(before.circuitSpecifications)
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect(overview.getByRole('combobox', { name: 'Width', exact: true })).toHaveValue('18')
  await expect(additional.locator('.description-text')).toHaveText('Badkamerbeveiliging')
  await expect(overview.locator('.device[data-circuit-id="B"] .protection-assignment')).toContainText('Badkamer')
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  await expect(planner.getByLabel('Board width')).toHaveValue('18')
  await expect(planner.locator('[data-item-id="DIFF:main:MAIN"]')).toContainText('Algemene beveiliging')
  await expect(planner.locator('.cabinet-device[data-item-id="B"]')).toHaveAttribute('style', /grid-column:9 \/ span 2/)
})

test('edits cabinet widths and adds or assigns differentials persistently without moving schematic shapes', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.name = 'Kastbreedtes en differentielen bewerken'
  project.pages[schematic].schema = schema([{
    id: 'loose-diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    generationKey: 'board:legacy:loose-diff', strokeWidth: 0.75,
    electrical: { role: 'protection', oneWireEligible: true, poles: 4, breakerCurrentA: 40, rcdSensitivityMa: 30 }
  }])
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const main = overview.locator('.board-section[data-board-id="main"]')
  const garage = overview.locator('.board-section[data-board-id="garage"]')
  const before = await shell.evaluate((element) => (element as AppShell).project.pages)
  await expect(main.getByLabel('Modules per row for Hoofdkast')).toHaveValue('24')
  await garage.getByLabel('Modules per row for Garage').selectOption('18')
  await main.getByLabel('Modules per row for Hoofdkast').selectOption('18')
  await main.getByLabel('Modules per row for Hoofdkast').selectOption('24')
  await expect(garage.getByLabel('Modules per row for Garage')).toHaveValue('18')
  const loose = overview.locator('.board-section[data-board-id="unassigned"] .device[data-kind="differential"]')
  const looseId = (await loose.getByRole('combobox', { name: /^Board for RCD / }).getAttribute('aria-label'))!
    .replace('Board for RCD ', '')
  await expect(loose.getByRole('combobox')).toHaveValue('unassigned')
  await loose.getByLabel(`Spare modules for ${looseId}`, { exact: true }).fill('3')
  await loose.getByLabel(`Spare modules for ${looseId}`, { exact: true }).press('Tab')
  await loose.getByRole('combobox').selectOption('garage')
  const input = page.locator('input-form-dialog')
  await input.getByRole('combobox', { name: /^Electrical row/ }).selectOption('rail-1')
  await input.getByRole('button', { name: 'Save board assignment', exact: true }).click()
  const assigned = garage.locator('.device[data-kind="differential"]')
  await expect(assigned).toHaveCount(1)
  const assignedId = (await assigned.getByRole('combobox', { name: /^Board for RCD / }).getAttribute('aria-label'))!
    .replace('Board for RCD ', '')
  await expect(assigned.getByRole('combobox', { name: `Board for RCD ${assignedId}` })).toHaveValue('garage')
  await expect(assigned.getByLabel(`Spare modules for ${assignedId}`, { exact: true })).toHaveValue('3')
  await main.getByRole('button', { name: 'Add RCD to Hoofdkast', exact: true }).click()
  await input.getByRole('combobox', { name: 'Pole count', exact: true }).selectOption('4')
  await input.getByRole('combobox', { name: /^Electrical row/ }).selectOption('rail-1')
  await input.getByRole('button', { name: 'Add RCD', exact: true }).click()
  const added = main.locator('.device[data-kind="differential"]')
  await expect(added).toHaveCount(1)
  await expect(added).toContainText('4P')
  await expect(added).toContainText('40A / 30mA')
  await expect(main.locator('.device[data-circuit-id="A"] .protection-assignment')).toContainText('30mA')
  const addedId = (await added.getByRole('combobox', { name: /^Board for RCD / }).getAttribute('aria-label'))!
    .replace('Board for RCD ', '')
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  await expect(planner.getByLabel('Modules per row for Hoofdkast')).toHaveValue('24')
  await expect(planner.getByLabel('Modules per row for Garage')).toHaveValue('18')
  await planner.getByRole('combobox', { name: 'Board width', exact: true }).selectOption('18')
  await expect(planner.locator('.cabinet-board[data-board-id="main"] .cabinet-row')).toHaveAttribute('style', '--modules:24')
  await expect(planner.locator(`.cabinet-device[data-item-id="${addedId}"] .device-rating`)).toHaveText('4P 40A 30mA')
  await expect(planner.locator(`.cabinet-device[data-item-id="${assignedId}"]`)).toHaveAttribute('style', /grid-column:4 \/ span 4/)
  const firstRail = planner.locator('.cabinet-board[data-board-id="main"] .cabinet-row[data-row="0"]')
  await dragCabinetDevice(page, planner.locator(`[data-item-id="${addedId}"]`), firstRail, 3)
  await expect(planner.locator(`.cabinet-device[data-item-id="${addedId}"]`)).toHaveAttribute('style', /grid-column:3 \/ span 4/)
  await planner.getByRole('button', { name: 'Save layout', exact: true }).click()
  await expect(planner).not.toBeVisible()
  const after = await shell.evaluate((element) => (element as AppShell).project.pages)
  const expected = structuredClone(before)
  const wrapper = expected[schematic].schema.objects[0] as { payload: { shapes: SymbolShape[] } }
  wrapper.payload.shapes[0].electrical = { ...wrapper.payload.shapes[0].electrical, boardId: 'garage', railId: 'rail-1' }
  expect(after).toEqual(expected)
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect(main.getByLabel('Modules per row for Hoofdkast')).toHaveValue('24')
  await expect(garage.getByLabel('Modules per row for Garage')).toHaveValue('18')
  await expect(main.locator('.device[data-kind="differential"]')).toHaveCount(1)
  await expect(assigned.getByRole('combobox', { name: `Board for RCD ${assignedId}` })).toHaveValue('garage')
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  await expect(planner.getByRole('combobox', { name: 'Board width', exact: true })).toHaveValue('18')
  await expect(planner.locator(`.cabinet-device[data-item-id="${addedId}"]`)).toHaveAttribute('style', /grid-column:3 \/ span 4/)
  await expect(planner.locator(`.cabinet-device[data-item-id="${assignedId}"]`)).toHaveAttribute('style', /grid-column:4 \/ span 4/)
})

test('counts versioned differential copies once in the overview and planner and reassigns all copies', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.name = 'Differentielen zonder dubbeltelling'
  const continuation = randomUUID()
  const old: SymbolShape = { id: 'old-diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', position: { x: 800, y: 1200 }, scale: 3,
    generationKey: 'board:main:topology:v31:additional-differential-consumers-1',
    electrical: { role: 'protection', oneWireEligible: true, poles: 4, breakerCurrentA: 40, rcdSensitivityMa: 30, railId: 'rail-1' } }
  const current: SymbolShape = { ...old, id: 'current-diff', position: { x: 1000, y: 1200 },
    generationKey: 'board:main:topology:v33:additional-differential-consumers-1',
    sourceLink: { kind: 'board', id: 'main', role: 'additional-differential-consumers-1' },
    electrical: { ...old.electrical, boardId: 'garage' } }
  const other: SymbolShape = { ...current, id: 'other-diff', position: { x: 1400, y: 1200 },
    generationKey: 'board:main:topology:v33:additional-differential-consumers-2',
    sourceLink: { kind: 'board', id: 'main', role: 'additional-differential-consumers-2' } }
  project.pages[schematic].schema = schema([old])
  project.pages[continuation] = { creationTime: 3, name: 'Vervolg', pageType: 'onewire', schema: schema([current, other]) }
  const id = `DIFF:garage:${current.generationKey}`
  project.circuitScheduleLayout = { modulesPerRow: 24, items: [{ id, gapBefore: 3 }] }
  await seed(page, project)
  const shell = page.locator('app-shell')
  const drawings = () => shell.evaluate((element) => Object.fromEntries(Object.entries((element as AppShell).project.pages)
    .filter(([, page]) => page.pageType !== 'circuit-schedule')))
  const before = await drawings()
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const main = overview.locator('.board-section[data-board-id="main"]')
  const garage = overview.locator('.board-section[data-board-id="garage"]')
  await expect(overview.locator('.device[data-kind="differential"]')).toHaveCount(2)
  await expect(garage.locator('.device[data-kind="differential"]')).toHaveCount(2)
  await expect(overview.getByRole('heading', { name: 'Niet gekoppeld aan een kast', exact: true })).toHaveCount(0)
  expect(await drawings()).toEqual(before)
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  await expect(planner.locator('.cabinet-device[data-kind="differential"]')).toHaveCount(2)
  await expect(planner.locator(`.cabinet-device[data-item-id="${id}"]`)).toHaveAttribute('style', /grid-column:4 \/ span 4/)
  await planner.getByRole('button', { name: 'Close', exact: true }).click()
  await overview.getByRole('combobox', { name: `Board for RCD ${id}`, exact: true }).selectOption('main')
  const input = page.locator('input-form-dialog')
  await input.getByRole('combobox', { name: /^Electrical row/ }).selectOption('rail-1')
  await input.getByRole('button', { name: 'Save board assignment', exact: true }).click()
  await expect(main.locator('.device[data-kind="differential"]')).toHaveCount(1)
  await expect(garage.locator('.device[data-kind="differential"]')).toHaveCount(1)
  const expected = structuredClone(before)
  for (const [key, index] of [[schematic, 0], [continuation, 0]] as const) {
    const raw = expected[key].schema.objects[0] as { payload: { shapes: SymbolShape[] } }
    raw.payload.shapes[index].electrical = { ...raw.payload.shapes[index].electrical, boardId: 'main', railId: 'rail-1' }
  }
  expect(await drawings()).toEqual(expected)
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect(overview.locator('.device[data-kind="differential"]')).toHaveCount(2)
  await expect(main.locator('.device[data-kind="differential"]')).toHaveCount(1)
  await expect(garage.locator('.device[data-kind="differential"]')).toHaveCount(1)
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  const assignedId = `DIFF:main:${old.generationKey}`
  await expect(planner.locator(`.cabinet-device[data-item-id="${assignedId}"]`)).toHaveAttribute('style', /grid-column:4 \/ span 4/)
})

test('moves a selected PV breaker and differential together and saves their rail without moving the schematic', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.name = 'Remautomaat in kastoverzicht'
  project.oneWireTopology = { version: 1, consumers: true, solar: true, residualBreaker: true,
    residualBreakerRatedCurrentA: 63, residualBreakerPoles: 4,
    additionalDifferentials: [{ count: 1, purpose: 'consumers', sensitivityMa: 30, ratedCurrentA: 40 }] }
  let sequence = 0
  project.pages[schematic].schema = schema(buildOneWireTopology(project.oneWireTopology,
    { start: { x: 200, y: 1200 }, end: { x: 1800, y: 1200 } }, () => `rem-${++sequence}`))
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  const residual = overview.locator('.device[data-kind="residual-breaker"]')
  await expect(residual).toHaveCount(1)
  await expect(residual.locator('.circuit-id')).toHaveText('REM')
  await expect(residual.locator('.description-text')).toHaveText(/^remautomaat$/i)
  await expect(residual.locator('.protection')).toHaveText('4P · C63A')
  await expect(residual).toContainText('Hoofdkast')
  await expect(residual.getByRole('combobox')).toHaveCount(0)
  const meterBreaker = overview.locator('.device[data-kind="meter-breaker"]')
  await expect(meterBreaker).toContainText('Meter cabinet')
  await expect(meterBreaker).toContainText('Supplies: Hoofdkast')
  await expect(meterBreaker.locator('.gap')).toHaveCount(0)
  const before = await shell.evaluate((element) => (element as AppShell).project.pages)
  const pvEdit = overview.getByRole('button', { name: 'Edit description for PV breaker', exact: true })
  await overview.getByRole('button', { name: 'Add rail to Hoofdkast' }).click()
  await overview.getByRole('button', { name: 'Add rail to Hoofdkast' }).click()
  await overview.getByRole('combobox', { name: 'Rail for PV breaker' }).selectOption('rail-3')
  await expect(overview.getByRole('combobox', { name: 'Rail for PV breaker' })).toHaveValue('rail-3')
  const input = page.locator('input-form-dialog')
  const description = input.getByLabel('Description', { exact: true })
  const apply = input.getByRole('button', { name: 'Apply description', exact: true })
  await pvEdit.click()
  await description.fill('Omvormer garage')
  await apply.click()
  await expect(pvEdit.locator('.description-text')).toHaveText('Omvormer garage')

  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  await expect(planner.locator('.cabinet-device[data-kind="meter-breaker"]')).toHaveCount(0)
  const module = planner.locator('.cabinet-device[data-kind="residual-breaker"]')
  await expect(module).toHaveCount(1)
  await expect(module).toContainText('REM')
  await expect(module.locator('.device-rating')).toHaveText('4P C63A')
  await expect(planner.locator('.cabinet-row[data-cabinet-row="3"] .cabinet-device[data-item-id^="PV:"]')).toContainText('Omvormer garage')
  await planner.getByRole('button', { name: 'Add row 4 to Hoofdkast' }).click()
  await expect(planner.locator('.cabinet-row[data-cabinet-row="4"]')).toBeVisible()
  await planner.getByRole('button', { name: 'Edit description for limiting breaker', exact: true }).click()
  await expect(description).toHaveValue(/^remautomaat$/i)
  await description.fill('Voeding hoofdkast')
  await apply.click()
  await expect(module).toContainText('Voeding hoofdkast')
  const firstRail = planner.locator('.cabinet-board[data-board-id="main"] .cabinet-row[data-row="0"]')
  await module.click()
  await expect(module).toHaveAttribute('aria-pressed', 'true')
  await dragCabinetDevice(page, module, firstRail, 3)
  await expect(module).toHaveAttribute('style', /grid-column:3 \/ span 4/)
  const railTwo = planner.locator('.cabinet-board[data-board-id="main"] .cabinet-row[data-cabinet-row="2"]')
  const pvModule = planner.locator('.cabinet-device[data-item-id^="PV:"]')
  const differential = planner.locator('.cabinet-device[data-item-id$=":additional-differential-consumers-1"]')
  await planner.getByRole('button', { name: 'Multiple selection' }).click()
  await pvModule.click()
  await differential.click()
  await expect(pvModule).toHaveAttribute('aria-pressed', 'true')
  await expect(differential).toHaveAttribute('aria-pressed', 'true')
  await dragCabinetDevice(page, differential, railTwo, 7)
  await expect(railTwo.locator('.cabinet-device[data-item-id^="PV:"]')).toBeVisible()
  await expect(railTwo.locator('.cabinet-device[data-item-id$=":additional-differential-consumers-1"]')).toBeVisible()
  await planner.getByRole('button', { name: 'Save layout', exact: true }).click()
  await expect(planner).not.toBeVisible()
  expect(await shell.evaluate((element) => (element as AppShell).project.electricalProfile?.boards?.[0].rails))
    .toContainEqual({ id: 'rail-4', name: 'Rail 4' })
  await expect(overview.getByRole('combobox', { name: 'Rail for PV breaker' })).toHaveValue('rail-2')
  await expect(overview.getByRole('combobox', { name: 'Rail for RCD', exact: true })).toHaveValue('rail-2')
  const expected = structuredClone(before)
  const storedSchema = expected[schematic].schema.objects[0] as { payload: { shapes: Shape[] } }
  const pvSymbol = storedSchema.payload.shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.sourceLink?.role === 'solar-breaker')!
  pvSymbol.electrical = { ...pvSymbol.electrical, role: 'protection', oneWireEligible: true, boardId: 'main', railId: 'rail-2' }
  const diffSymbol = storedSchema.payload.shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.sourceLink?.role === 'additional-differential-consumers-1')!
  diffSymbol.electrical = { ...diffSymbol.electrical, role: 'protection', oneWireEligible: true, boardId: 'main', railId: 'rail-2' }
  expect(await shell.evaluate((element) => (element as AppShell).project.pages)).toEqual(expected)
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect(residual).toHaveCount(1)
  await expect(residual.locator('.protection')).toHaveText('4P · C63A')
  await expect(residual.locator('.description-text')).toHaveText('Voeding hoofdkast')
  await expect(pvEdit.locator('.description-text')).toHaveText('Omvormer garage')
  await expect(overview.getByRole('combobox', { name: 'Rail for PV breaker' })).toHaveValue('rail-2')
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  await expect(module).toHaveAttribute('style', /grid-column:3 \/ span 4/)
  await expect(railTwo.locator('.cabinet-device[data-item-id^="PV:"]')).toBeVisible()
  await expect(railTwo.locator('.cabinet-device[data-item-id$=":additional-differential-consumers-1"]')).toBeVisible()
})

test('numbers physical cabinet rows from bottom to top for each board and preserves saved positions', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1100 })
  const project = fixture()
  project.name = 'Kastrijen van onder naar boven'
  const shapes = nativeStateForProjectPage(project, ground)!.shapes
  for (const id of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    project.circuitSpecifications![id] = { ...project.circuitSpecifications!.A, boardId: 'main' }
    shapes.push(device(`row-${id}`, 500, 500, `${id}1`))
  }
  for (const id of 'ABCDEFGHIJKLMNO') {
    project.circuitSpecifications![`G${id}`] = { ...project.circuitSpecifications!.B, boardId: 'garage' }
    shapes.push(device(`row-G${id}`, 1300, 500, `G${id}1`))
  }
  project.pages[ground].schema = schema(shapes)
  await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element) => (element as AppShell).openCircuitScheduleDialog())
  const overview = page.locator('circuit-schedule-field')
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  const planner = page.getByRole('dialog', { name: 'Board layout planner', exact: true })
  const expectBottomUp = async () => {
    const boards = await planner.locator('.cabinet-board').evaluateAll((boards) => boards.map((board) => ({
      id: board.getAttribute('data-board-id'),
      labels: [...board.querySelectorAll('.cabinet-row-heading > span:first-child')].map((label) => label.textContent),
      rows: [...board.querySelectorAll('.cabinet-row')].map((row) => ({
        y: row.getBoundingClientRect().top,
        items: [...row.querySelectorAll('.cabinet-device')].map((item) => item.getAttribute('data-item-id'))
      }))
    })))
    expect(boards).toHaveLength(2)
    for (const board of boards) {
      expect(board.rows.length).toBeGreaterThan(1)
      expect(board.labels.map((label) => Number(label?.match(/^(?:Row|Rij|Rail) (\d+)/)?.[1])))
        .toEqual(board.rows.map((_, index) => board.rows.length - index))
      for (let index = 1; index < board.rows.length; index++) {
        expect(board.rows[index].y).toBeGreaterThan(board.rows[index - 1].y)
      }
      expect(board.rows.at(-1)!.items[0]).toBe(board.id === 'main' ? 'A' : 'B')
    }
    return boards.map(({ id, labels, rows }) => ({ id, labels, items: rows.map((row) => row.items) }))
  }
  for (const width of ['24', '18']) {
    await planner.getByLabel('Board width').selectOption(width)
    await expectBottomUp()
  }
  const main = planner.locator('.cabinet-board[data-board-id="main"]')
  await dragCabinetDevice(page, main.locator('[data-item-id="A"]'), main.locator('.cabinet-row[data-row="0"]'), 4)
  await expect(planner.locator('.cabinet-device[data-item-id="A"]')).toHaveAttribute('style', /grid-column:4 \/ span 2/)
  const c = main.locator('[data-item-id="C"]')
  await dragCabinetDevice(page, c, main.locator('.cabinet-new-row'), 5)
  await expect(main.locator('.cabinet-row').first().locator('[data-item-id="C"]')).toHaveCSS('grid-column', '5 / span 2')
  await c.press('Enter')
  await c.press('ArrowRight')
  await expect(c).toHaveCSS('grid-column', '6 / span 2')
  const before = await expectBottomUp()
  const schemas = await shell.evaluate((element) => (element as AppShell).project.pages)
  await planner.getByRole('button', { name: 'Save layout', exact: true }).click()
  await expect(planner).not.toBeVisible()
  expect(await shell.evaluate((element) => (element as AppShell).project.pages)).toEqual(schemas)
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await overview.getByRole('button', { name: 'Board layout planner', exact: true }).click()
  await expect(planner.getByLabel('Board width')).toHaveValue('18')
  expect(await expectBottomUp()).toEqual(before)
  await expect(planner.locator('.cabinet-device[data-item-id="A"]')).toHaveAttribute('style', /grid-column:4 \/ span 2/)
})

test('hiding a cable caption preserves every device, wire and text position through undo and reopening', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1100 })
  const project = fixture()
  project.name = 'Aanduiding zonder verspringen'
  const rail: LineShape = { id: 'visibility-rail', kind: 'line', start: { x: 300, y: 1300 }, end: { x: 2200, y: 1300 },
    groupId: 'onewire-kamrail-visibility', strokeWidth: 4 }
  let sequence = 0
  const bundle = buildKamrailCircuitBundle({
    rail, anchorX: 700, familyComponents: [{ bindingId: 'A1', kind: 'load', sourceShapeId: 'a1',
      sourcePath: 'symbols/Socket outlets/Wall outlet with grounding.svg', sourceName: 'Wall outlet with grounding' }],
    options: { family: 'A', amps: 20, autoIncludeFamily: true },
    nextShapeId: () => `visibility-${++sequence}`, oneWireComponentSymbol: () => ({ name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }),
    oneWireSymbolScale: (path) => oneWireSymbolScaleFor(path)!, symbolContentBounds: (shape) => oneWireSymbolBounds(shape)!,
    branchStroke: '#000000'
  })!
  const cable = bundle.shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.connection?.kind === 'cable')!
  cable.connection!.name = 'Voeding voor de volledige technische installatie en de toestellen in de achterliggende berging'
  const caption = bundle.shapes.find((shape) => shape.sourceLink?.role === 'cable-section')!
  project.pages[schematic].schema = schema([rail, ...bundle.shapes])
  const app = await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element, key) => (element as AppShell).loadPage(key), schematic)
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  const geometry = async () => {
    await app.evaluate((element) => (element as CadleApp).flushPendingSave())
    const saved = await shell.evaluate((element) => (element as AppShell).project)
    return nativeStateForProjectPage(saved, schematic)!.shapes.map((shape) =>
      'position' in shape ? { id: shape.id, position: shape.position, rotation: shape.rotation, scale: 'scale' in shape ? shape.scale : undefined }
        : { id: shape.id, start: shape.start, end: shape.end, rotation: shape.rotation, via: shape.kind === 'line' ? shape.connection?.via : undefined })
  }
  const original = await geometry()
  const point = await app.locator(`.connection-conductor[data-shape-id="${cable.id}"]`).evaluate((node: SVGGeometryElement) => {
    const point = node.getPointAtLength(node.getTotalLength() / 2).matrixTransform(node.getScreenCTM()!)
    return { x: point.x, y: point.y }
  })
  await page.mouse.click(point.x, point.y)
  const checkbox = page.locator('object-pane').getByLabel('Show marking', { exact: true })
  await expect(checkbox).toBeChecked()
  await checkbox.uncheck()
  await expect(app.locator(`text[data-shape-id="${caption.id}"]`)).toHaveCount(0)
  expect(await geometry()).toEqual(original)
  await app.evaluate((element) => (element as CadleApp).undo())
  await expect(app.locator(`text[data-shape-id="${caption.id}"]`)).toHaveCount(1)
  expect(await geometry()).toEqual(original)
  await app.evaluate((element) => (element as CadleApp).redo())
  await expect(app.locator(`text[data-shape-id="${caption.id}"]`)).toHaveCount(0)
  expect(await geometry()).toEqual(original)
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  await expect(app.locator(`text[data-shape-id="${caption.id}"]`)).toHaveCount(0)
  expect(await geometry()).toEqual(original)
})

test('repairs empty circuit cable clearance on opening without shifting breakers or populated neighbours', async ({ page }) => {
  const project = fixture()
  project.name = 'Lege kringen met kabelruimte'
  const rail: LineShape = { id: 'empty-rail', kind: 'line', start: { x: 300, y: 1300 }, end: { x: 2200, y: 1300 },
    groupId: 'onewire-kamrail-empty', strokeWidth: 4 }
  const other: LineShape = { ...rail, id: 'other-empty-rail', start: { x: 2300, y: 1500 }, end: { x: 3000, y: 1500 } }
  let sequence = 0
  const bundle = (family: string, anchorX: number, empty: boolean, poles: number) => buildKamrailCircuitBundle({
    rail, anchorX, familyComponents: empty ? [{ bindingId: family, kind: 'empty' }] : [
      { bindingId: `${family}1`, kind: 'load', sourcePath: 'symbols/Socket outlets/Wall outlet with grounding.svg' }
    ],
    options: { family, amps: 16, autoIncludeFamily: true, poles, cableConductors: poles === 4 ? 5 : 3,
      cableSectionMm2: 2.5, cableType: 'XVB', cableFireClass: 'Cca' },
    nextShapeId: () => `empty-${++sequence}`, oneWireComponentSymbol: () => ({ name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }),
    oneWireSymbolScale: (path) => oneWireSymbolScaleFor(path)!, symbolContentBounds: (shape) => oneWireSymbolBounds(shape)!,
    branchStroke: '#000000'
  })!.shapes.map((shape) => ({ ...shape, oneWireRailId: rail.id }))
  const empty = [...bundle('BI', 600, true, 2), ...bundle('BJ', 1100, true, 4)]
    .filter((shape) => shape.sourceLink?.role !== 'trunk')
    .map((shape) => shape.kind === 'text' && shape.sourceLink?.role === 'cable-section'
      ? { ...shape, textAnchor: 'start' as const, position: { ...shape.position, y: 1000 } } : shape)
  const populated = bundle('C', 1800, false, 2)
  for (const [family, poles] of [['BI', 2], ['BJ', 4]] as const) {
    project.circuitSpecifications![family] = { poles, cableConductors: poles === 4 ? 5 : 3,
      cableSectionMm2: 2.5, cableType: 'XVB', cableFireClass: 'Cca', breakerCurrentA: 16 }
  }
  project.pages[schematic].schema = schema([rail, other, ...empty, ...populated])
  const app = await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element, key) => (element as AppShell).loadPage(key), schematic)
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  await app.evaluate((element) => (element as CadleApp).flushPendingSave())
  const saved = await shell.evaluate((element) => (element as AppShell).project)
  const repaired = nativeStateForProjectPage(saved, schematic)!.shapes
  const geometry = (shape: Shape) => 'position' in shape
    ? { id: shape.id, position: shape.position, rotation: shape.rotation }
    : { id: shape.id, start: shape.start, end: shape.end }
  for (const fixed of [rail, other, ...populated, ...empty.filter((shape) =>
    shape.sourceLink?.role === 'breaker' || shape.sourceLink?.role === 'breaker-feed')]) {
    expect(geometry(repaired.find((shape) => shape.id === fixed.id)!)).toEqual(geometry(fixed))
  }
  for (const family of ['BI', 'BJ']) {
    const owned = repaired.filter((shape) => shape.sourceLink?.kind === 'board' && shape.sourceLink.id === family)
    const breaker = owned.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.sourceLink?.role === 'breaker')!
    const trunk = owned.find((shape): shape is LineShape => shape.kind === 'line' && shape.sourceLink?.role === 'trunk')!
    const caption = owned.find((shape) => shape.sourceLink?.role === 'cable-section')!
    const top = oneWireSymbolTerminalInfo(breaker.path, breaker.scale)!.top!
    expect(trunk.start).toEqual({ x: breaker.position.x + top.x, y: breaker.position.y + top.y })
    const box = oneWireLayoutBounds(caption)
    expect(box.y).toBeGreaterThanOrEqual(trunk.end.y + 24 - 1e-8)
    expect(box.y + box.height).toBeLessThan(protectionAnnotationLayout(breaker)!.capacity!.y)
    expect(trunk.connection?.cableType).toBe('XVB')
    expect(trunk.connection?.sectionMm2).toBe(2.5)
    await expect(app.locator(`text[data-shape-id="${caption.id}"]`)).toContainText('XVB Cca')
  }
  expect(saved.recovery?.[0].label).toBe('Vóór synchronisatie eendraads')
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  const reopened = await shell.evaluate((element) => (element as AppShell).project)
  expect(nativeStateForProjectPage(reopened, schematic)!.shapes.map(geometry)).toEqual(repaired.map(geometry))
})

test('keeps existing geometry fixed when changing manual and circuit cable sections or inserting breakers', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1100 })
  const project = fixture()
  project.name = 'Vaste kringen bij kabelwijzigingen'
  const rail: LineShape = { id: 'stable-rail', kind: 'line', start: { x: 300, y: 1300 }, end: { x: 1400, y: 1300 },
    groupId: 'onewire-kamrail-stable', strokeWidth: 4 }
  const lower: LineShape = { ...rail, id: 'stable-lower-rail', start: { x: 300, y: 1800 }, end: { x: 2300, y: 1800 },
    groupId: 'onewire-kamrail-stable-lower' }
  let sequence = 0
  const bundle = (family: string, anchorX: number) => buildKamrailCircuitBundle({
    rail, anchorX, familyComponents: [{ bindingId: family, kind: 'empty' }],
    options: { family, amps: 16, autoIncludeFamily: true, cableConductors: 3, cableSectionMm2: 2.5, cableType: 'VOB' },
    nextShapeId: () => `stable-${++sequence}`, oneWireComponentSymbol: () => ({ name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }),
    oneWireSymbolScale: (path) => oneWireSymbolScaleFor(path)!, symbolContentBounds: (shape) => oneWireSymbolBounds(shape)!,
    branchStroke: '#000000'
  })!.shapes.map((shape) => ({ ...shape, oneWireRailId: rail.id }))
  const shapes = [...bundle('BI', 600), ...bundle('BJ', 1000)]
  const named = shapes.find((shape): shape is LineShape =>
    shape.kind === 'line' && shape.bindingId === 'BJ' && shape.sourceLink?.role === 'trunk')!
  named.connection!.name = 'Voeding voor de volledige technische installatie en de toestellen in de achterliggende berging'
  const spaced = applyOneWireCircuitPresentation({ shapes, circuitKey: 'BJ' }).shapes
  const breaker = spaced.find((shape): shape is SymbolShape =>
    shape.kind === 'symbol' && shape.sourceLink?.role === 'breaker' && shape.bindingId === 'BI')!
  const bottom = oneWireSymbolConnectionAnchors(breaker).find((anchor) => anchor.side === 'bottom')!.point
  const differential: SymbolShape = { id: 'stable-diff', kind: 'symbol', name: 'Differentieel',
    path: 'symbols/Protection devices/Residual-current circuit breaker.svg', scale: 3, position: { x: 1700, y: 1600 } }
  const top = oneWireSymbolConnectionAnchors(differential).find((anchor) => anchor.side === 'top')!.point
  const manual: LineShape = { id: 'stable-manual-feed', kind: 'line', start: bottom, end: top,
    connection: { kind: 'wire', sectionMm2: 2.5, conductors: 1, cableType: 'VOB', showLabel: true,
      routing: 'orthogonal', via: [{ x: 1450, y: bottom.y }, { x: 1450, y: top.y }] } }
  project.pages[schematic].schema = schema([rail, lower, ...spaced, differential, manual])
  const app = await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element, key) => (element as AppShell).loadPage(key), schematic)
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  const savedShapes = async () => {
    await app.evaluate((element) => (element as CadleApp).flushPendingSave())
    return nativeStateForProjectPage(await shell.evaluate((element) => (element as AppShell).project), schematic)!.shapes
  }
  const geometry = (shape: Shape) => 'position' in shape
    ? { id: shape.id, position: shape.position, rotation: shape.rotation }
    : { id: shape.id, start: shape.start, end: shape.end, via: shape.kind === 'line' ? shape.connection?.via : undefined }
  const original = await savedShapes()
  const expectUnmoved = async (before: Shape[], allowRailGrowth = false) => {
    const current = await savedShapes()
    for (const shape of before) {
      const actual = current.find((candidate) => candidate.id === shape.id)!
      if (allowRailGrowth && shape.id === rail.id && actual.kind === 'line' && shape.kind === 'line') {
        expect(actual.start).toEqual(shape.start)
        expect(actual.end.y).toBe(shape.end.y)
        expect(actual.end.x).toBeGreaterThanOrEqual(shape.end.x)
      } else expect(geometry(actual), shape.id).toEqual(geometry(shape))
    }
  }
  const selectConductor = async (id: string) => {
    await page.getByRole('button', { name: 'Select', exact: true }).first().click()
    const point = await app.locator(`.connection-conductor[data-shape-id="${id}"]`).evaluate((node: SVGGeometryElement) => {
      const point = node.getPointAtLength(node.getTotalLength() - 40).matrixTransform(node.getScreenCTM()!)
      return { x: point.x, y: point.y }
    })
    await page.mouse.click(point.x, point.y)
  }
  await selectConductor(manual.id)
  await page.locator('object-pane').getByLabel('Cross-section (mm²)', { exact: true }).selectOption('6')
  expect((await savedShapes()).find((shape): shape is LineShape => shape.id === manual.id && shape.kind === 'line')?.connection?.sectionMm2).toBe(6)
  await expectUnmoved(original)
  const circuitCable = spaced.find((shape) => shape.kind === 'line' && shape.bindingId === 'BI' && shape.sourceLink?.role === 'trunk')!
  await selectConductor(circuitCable.id)
  await page.locator('object-pane').getByLabel('Cross-section (mm²)', { exact: true }).selectOption('6')
  await expectUnmoved(original)
  for (const family of ['BK', 'BL']) {
    const before = await savedShapes()
    const inspector = shell.locator('#object-inspector')
    if (await inspector.getAttribute('data-open') === 'true') await inspector.getByRole('button', { name: 'Close properties' }).click()
    await page.getByRole('button', { name: 'Add breaker', exact: true }).first().click()
    const point = await app.locator(`line[data-shape-id="${rail.id}"]`).evaluate((node: SVGLineElement, offset) => {
      const point = new DOMPoint(node.x2.baseVal.value - offset, node.y1.baseVal.value).matrixTransform(node.getScreenCTM()!)
      return { x: point.x, y: point.y }
    }, family === 'BK' ? 20 : 60)
    await page.mouse.click(point.x, point.y)
    await page.getByRole('textbox', { name: 'Circuit family' }).fill(family)
    await page.locator('input-form-dialog').getByRole('button', { name: 'Add breaker' }).click()
    await expect(app.locator('text.shape-text').filter({ hasText: new RegExp(`^${family}$`) })).toHaveCount(1)
    await expectUnmoved(before, true)
  }
  const inserted = await savedShapes()
  await app.evaluate((element) => (element as CadleApp).undo())
  await expectUnmoved(original, true)
  await app.evaluate((element) => (element as CadleApp).redo())
  expect((await savedShapes()).map(geometry)).toEqual(inserted.map(geometry))
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  expect((await savedShapes()).map(geometry)).toEqual(inserted.map(geometry))
})

test('places toolbar and catalog symbols below the first lamp row, making room only above the insertion', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1100 })
  const project = fixture()
  project.name = 'Symbool onder de eerste lampenrij'
  const rail: LineShape = { id: 'inline-rail', kind: 'line', start: { x: 300, y: 1450 }, end: { x: 2100, y: 1450 },
    groupId: 'onewire-kamrail-inline', strokeWidth: 4 }
  let sequence = 0
  const bundle = buildKamrailCircuitBundle({
    rail, anchorX: 900, familyComponents: [1, 2].map((number) => ({
      bindingId: `C${number}`, kind: 'load', sourcePath: 'symbols/Consumption appliances/Lighting.svg'
    })),
    options: { family: 'C', amps: 16, autoIncludeFamily: true, cableConductors: 3, cableSectionMm2: 2.5, cableType: 'VOB' },
    nextShapeId: () => `inline-${++sequence}`, oneWireComponentSymbol: () => ({ name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }),
    oneWireSymbolScale: (path) => oneWireSymbolScaleFor(path)!, symbolContentBounds: (shape) => oneWireSymbolBounds(shape)!,
    branchStroke: '#000000'
  })!
  const trunk = bundle.shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.sourceLink?.role === 'trunk')!
  const firstRowY = Math.max(...bundle.shapes.flatMap((shape) =>
    shape.kind === 'line' && shape.sourceLink?.role === 'row-wire' ? [shape.start.y] : []))
  const firstRow = bundle.shapes.find((shape): shape is LineShape =>
    shape.kind === 'line' && shape.sourceLink?.role === 'row-wire' && shape.start.y === firstRowY)!
  const target = { x: trunk.start.x, y: firstRowY + 4 }
  const neighbor: LineShape = { id: 'neighbor-wire', kind: 'line', bindingId: 'D',
    start: { x: 1900, y: 1400 }, end: { x: 1900, y: 900 }, connection: { kind: 'wire', showLabel: false } }
  project.pages[schematic].schema = schema([rail, ...bundle.shapes, neighbor])
  const app = await seed(page, project)
  const shell = page.locator('app-shell')
  await shell.evaluate((element, key) => (element as AppShell).loadPage(key), schematic)
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  const savedShapes = async () => {
    await app.evaluate((element) => (element as CadleApp).flushPendingSave())
    return nativeStateForProjectPage(await shell.evaluate((element) => (element as AppShell).project), schematic)!.shapes
  }
  const geometry = (shape: Shape) => 'position' in shape
    ? { id: shape.id, position: shape.position, rotation: shape.rotation }
    : { id: shape.id, start: shape.start, end: shape.end, via: shape.kind === 'line' ? shape.connection?.via : undefined }
  const original = await savedShapes()
  const screenPoint = () => app.locator(`.connection-conductor[data-shape-id="${trunk.id}"]`).evaluate((node, target) => {
    const point = new DOMPoint(target.x, target.y).matrixTransform((node as SVGGraphicsElement).getScreenCTM()!)
    return { x: point.x, y: point.y }
  }, target)
  await page.getByRole('button', { name: 'Add switch', exact: true }).first().click()
  let click = await screenPoint()
  await page.mouse.click(click.x, click.y)
  const checkInsertion = async () => {
    const shapes = await savedShapes()
    const inserted = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.sourceLink?.role === 'inline')!
    expect(inserted).toBeDefined()
    const node = oneWireSymbolNodeInfo(inserted.path, inserted.scale, inserted.rotation)!
    expect(inserted.position.x + node.offset.x).toBeCloseTo(target.x, 6)
    const scale = await app.locator(`.connection-conductor[data-shape-id="${trunk.id}"]`)
      .evaluate((node) => Math.abs((node as SVGGraphicsElement).getScreenCTM()!.d))
    expect(Math.abs(inserted.position.y + node.offset.y - target.y) * scale).toBeLessThanOrEqual(1.1)
    const movedRow = shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.id === firstRow.id)!
    const delta = movedRow.start.y - firstRow.start.y
    expect(delta).toBeLessThan(0)
    const rows = original.filter((shape) => /^C\d+$/.test(shape.bindingId ?? ''))
    for (const shape of original.filter((shape) => shape.id !== trunk.id)) {
      expect(geometry(shapes.find((candidate) => candidate.id === shape.id)!), shape.id)
        .toEqual(geometry(rows.includes(shape) ? translateShape(shape, 0, delta) : shape))
    }
    const rowBottom = Math.max(...rows.map((shape) => {
      const bounds = oneWireLayoutBounds(shapes.find((candidate) => candidate.id === shape.id)!)
      return bounds.y + bounds.height
    }))
    expect(oneWireLayoutBounds(inserted).y - rowBottom).toBeCloseTo(24, 6)
    const before = shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.id === trunk.id)!
    const after = shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.sourceLink?.role === `inline-wire:${inserted.id}`)!
    expect(before.start).toEqual(trunk.start)
    expect(after.end).toEqual({ ...trunk.end, y: trunk.end.y + delta })
    for (const point of [before.end, after.start]) {
      expect(oneWireSymbolConnectionAnchors(inserted).some((anchor) => Math.hypot(anchor.point.x - point.x, anchor.point.y - point.y) < 1e-6)).toBe(true)
    }
    return shapes
  }
  await checkInsertion()
  await app.evaluate((element) => (element as CadleApp).undo())
  expect((await savedShapes()).map(geometry)).toEqual(original.map(geometry))
  await page.getByRole('tab', { name: 'Symbols catalog', exact: true }).click()
  await page.locator('input[name="search_catalog"]').fill('Impulse relay')
  await page.locator('catalog-item').filter({ hasText: 'Impulse relay' }).first().click()
  click = await screenPoint()
  await page.mouse.move(click.x, click.y)
  await expect(app.locator('g.shape-symbol[data-shape-id="__symbol-preview__"]')).toHaveCount(1)
  await page.mouse.click(click.x, click.y)
  await expect(app.locator('g.shape-symbol[data-shape-id="__symbol-preview__"]')).toHaveCount(0)
  const inserted = await checkInsertion()
  await app.evaluate((element) => (element as CadleApp).undo())
  expect((await savedShapes()).map(geometry)).toEqual(original.map(geometry))
  await app.evaluate((element) => (element as CadleApp).redo())
  expect((await savedShapes()).map(geometry)).toEqual(inserted.map(geometry))
  await page.getByRole('button', { name: 'Select', exact: true }).first().click()
  const cablePoint = await app.locator(`.connection-conductor[data-shape-id="${trunk.id}"]`).evaluate((node: SVGGeometryElement) => {
    const point = node.getPointAtLength(node.getTotalLength() / 2).matrixTransform(node.getScreenCTM()!)
    return { x: point.x, y: point.y }
  })
  await page.mouse.click(cablePoint.x, cablePoint.y)
  await page.locator('object-pane').getByLabel('Cross-section (mm²)', { exact: true }).selectOption('6')
  expect((await savedShapes()).map(geometry)).toEqual(inserted.map(geometry))
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  expect((await savedShapes()).map(geometry)).toEqual(inserted.map(geometry))
})

test('repairs saved appliance feeds and orphaned busbar tails on opening without reflowing the drawing', async ({ page }) => {
  const project = fixture()
  project.name = 'Oude aansluitingen'
  const rail: LineShape = { id: 'rail', kind: 'line', start: { x: 300, y: 1300 }, end: { x: 1400, y: 1300 },
    groupId: 'onewire-kamrail-main', strokeWidth: 4 }
  const other: LineShape = { ...rail, id: 'other-rail', start: { x: 1600, y: 1500 }, end: { x: 2300, y: 1500 } }
  const manual: LineShape = { id: 'manual-bends', kind: 'line', start: { x: 1700, y: 1500 }, end: { x: 2200, y: 1500 },
    connection: { kind: 'wire', routing: 'orthogonal', via: [{ x: 1700, y: 1100 }, { x: 2200, y: 1100 }] } }
  let sequence = 0
  const bundle = (family: string, names: string[], x: number) => buildKamrailCircuitBundle({
    rail, anchorX: x, familyComponents: names.map((name, index) => ({
      bindingId: `${family}${index + 1}`, kind: 'load' as const, sourceShapeId: `${family}-device-${index}`,
      sourcePath: `symbols/Consumption appliances/${name}.svg`, sourceName: name
    })), options: { family, amps: 20, autoIncludeFamily: true },
    nextShapeId: () => `generated-${++sequence}`, oneWireComponentSymbol: () => ({ name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }),
    oneWireSymbolScale: (path) => oneWireSymbolScaleFor(path)!, symbolContentBounds: (shape) => oneWireSymbolBounds(shape)!,
    branchStroke: '#000000'
  })!.shapes.map((shape) => ({ ...shape, oneWireRailId: rail.id }))
  const shapes = [...bundle('R', ['Heat pump'], 600), ...bundle('T', ['Lighting', 'Dryer'], 1100)]
  const pump = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Heat pump')!
  const dryer = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Dryer')!
  const node = oneWireSymbolNodeInfo(pump.path, pump.scale)!
  const trunk = shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.sourceLink?.role === 'trunk' && shape.bindingId === 'R')!
  trunk.end = { x: pump.position.x + node.offset.x, y: pump.position.y + node.offset.y }
  const feed = shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.sourceLink?.role === 'row-wire' && shape.bindingId === 'T2')!
  feed.end = { x: oneWireSymbolBounds(dryer)!.x, y: feed.end.y }
  const tail: LineShape = { id: 'rail-attachment-orphan', kind: 'line', start: { x: 1420, y: 1300 }, end: { x: 1460, y: 1300 },
    connection: { kind: 'wire' }, oneWireRailId: rail.id }
  project.pages[schematic].schema = schema([rail, other, manual, ...shapes, tail])
  const app = await seed(page, project)
  await page.locator('app-shell').evaluate((element, key) => (element as AppShell).loadPage(key), schematic)
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schematic)).toBe(true)
  const saved = await page.locator('app-shell').evaluate((element) => (element as AppShell).project)
  const repaired = nativeStateForProjectPage(saved, schematic)!.shapes
  for (const fixed of [rail, other, manual, pump, dryer]) expect(repaired.find((shape) => shape.id === fixed.id)).toEqual(fixed)
  expect(repaired.find((shape) => shape.id === tail.id)).toBeUndefined()
  for (const [wire, symbol, side] of [[trunk, pump, 'bottom'], [feed, dryer, 'left']] as const) {
    const expected = oneWireSymbolConnectionAnchors(symbol).find((anchor) => anchor.side === side)!.point
    expect((repaired.find((shape) => shape.id === wire.id) as LineShape).end).toEqual(expected)
  }
  expect(saved.recovery?.[0].label).toBe('Vóór synchronisatie eendraads')
  await expect(app.locator('.onewire-connection-issues')).toHaveAttribute('data-issue-count', '0')
  await page.reload()
  await page.locator('custom-button[label="Open"]').click()
  await expect(app.locator('.onewire-connection-issues')).toHaveAttribute('data-issue-count', '0')
})

test('omits optional dossier sections independently from preview and PDF @dossier-pdf', async ({ page }) => {
  await seed(page, fixture())
  const shell = page.locator('app-shell')
  const open = () => shell.evaluate(element => { void (element as AppShell).exportProjectPdf() })
  const dialog = page.getByRole('dialog', { name: 'Review dossier' })
  const names = dialog.locator('.page-name')
  await open()
  await expect(names).toHaveCount(9)
  for (const { label, pageName } of [
    { label: /Cable estimate|Kabelraming/, pageName: 'Kabelraming' },
    { label: /Circuit overview|Kringenoverzicht/, pageName: 'Kringenoverzicht' },
    { label: /Board layout|Kastlayout/, pageName: 'Kastlayout' }
  ]) {
    const checkbox = dialog.getByRole('checkbox', { name: label })
    await checkbox.uncheck()
    await expect(names.filter({ hasText: pageName })).toHaveCount(0)
    await expect(names).toHaveCount(7)
    await checkbox.check()
    await expect(names).toHaveCount(9)
  }
  for (const checkbox of await dialog.getByRole('checkbox').all()) await checkbox.uncheck()
  await expect(names).toHaveText(['Dossier cover', 'Situatieplan', 'Eendraads'])
  await expect(dialog.locator('.page-number')).toHaveText(['1', '2', '3'])
  const [download] = await Promise.all([
    page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export PDF' }).click()
  ])
  const pdf = (await readFile(await download.path())).toString('latin1')
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(3)
  await open()
  await expect(names).toHaveCount(9)
})


test('keeps circuit overviews separate for explicitly linked installations with inherited settings', async ({ page }) => {
  const project = fixture()
  project.name = 'Twee gescheiden installaties'
  const otherGround = randomUUID()
  const otherWire = randomUUID()
  project.pages[ground].linkedOneWirePageKey = schematic
  project.pages[otherGround] = {
    creationTime: 3, name: 'Andere situatie', pageType: 'groundplan',
    order: 2, linkedOneWirePageKey: otherWire, schema: schema([device('other-z1', 500, 500, 'Z1')])
  }
  project.pages[otherWire] = {
    creationTime: 4, name: 'Andere eendraad', pageType: 'onewire', order: 3, schema: schema([])
  }
  const app = await seed(page, project)
  const shell = page.locator('app-shell')
  const overview = page.locator('circuit-schedule-field')
  const families = () => overview.locator('.device[data-kind="circuit"] .circuit-id').allTextContents()
  const scope = () => shell.evaluate(el => {
    const view = el as AppShell
    return view.project.pages[view.currentPageKey].circuitScheduleOf
  })
  await shell.evaluate(el => (el as AppShell).openCircuitScheduleDialog())
  await expect(overview).toBeVisible()
  expect(await scope()).toBe(schematic)
  await expect.poll(families).toEqual(['A', 'B'])
  await shell.evaluate((el, key) => (el as AppShell).loadPage(key), otherGround)
  await expect.poll(() => app.evaluate((el, key) => (el as CadleApp).waitForPageReady(key), otherGround)).toBe(true)
  await shell.evaluate(el => (el as AppShell).openCircuitScheduleDialog())
  await expect(overview).toBeVisible()
  expect(await scope()).toBe(otherWire)
  await expect.poll(families).toEqual(['Z'])
  const scopes = await shell.evaluate(el => Object.values((el as AppShell).project.pages)
    .filter(p => p.pageType === 'circuit-schedule').map(p => p.circuitScheduleOf).sort())
  expect(scopes).toEqual([schematic, otherWire].sort())
})
