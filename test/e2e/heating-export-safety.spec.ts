import { randomUUID } from 'node:crypto'
import { generateAutomaticHeatingPlan } from '../../src/editor/automatic-heating-plan.js'
import { sanitizeShapes } from '../../src/editor/model/model.js'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block', viewport: { width: 1500, height: 1050 } })

for (const scenario of ['zone', 'ports', 'stale'] as const) test(`saved ${scenario} plan: supplier and concept exports remain distinct`, async ({ page }) => {
  const mode = scenario === 'zone' ? 'zone' : 'ports'
  const blocked = scenario !== 'ports'
  const reason = scenario === 'zone' ? /open.*manifold|open.*ends/i : /recalculate.*floor coverage/i
  const review = scenario === 'zone' ? /open.*verdeler|verdeler.*open/i : /vloerdekking opnieuw/i
  // Synthetic only: never contact suppliers or create a Keepit job.
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort())
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const dialogs: string[] = []
  page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.accept() })
  const downloads: string[] = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  const corners = [{ x: 400, y: 400 }, { x: 640, y: 400 }, { x: 640, y: 640 }, { x: 400, y: 640 }]
  const shapes = [...corners.map((start, i) => ({ id: `wall-${i}`, kind: 'wall', start, end: corners[(i + 1) % 4] })),
    { id: 'door', kind: 'door', start: { x: 480, y: 400 }, end: { x: 560, y: 400 } }]
  const scene = sanitizeShapes(shapes, 'groundplan')
  let id = 0
  const result = generateAutomaticHeatingPlan(scene, { x: 180, y: 280 }, { connectionMode: mode, diameterMm: 16, spacingMm: 100, capacity: 12 },
    100, () => `synthetic-${mode}-${id++}`, { x: 80, y: 80, width: 2216, height: 1384 })
  const sourceKey = randomUUID(), scheduleKey = randomUUID(), projectKey = randomUUID()
  const owner = result.shapes.find(s => s.heating?.kind === 'manifold')!.heating!
  expect(owner.connectionMode).toBe(mode)
  expect(owner.audit!.errors).toBe(0)
  expect(owner.audit!.issues.some(i => i.code === 'open-connections')).toBe(mode === 'zone')
  const schema = (shapes: object[]) => ({ version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document',
    payload: { version: 2, paperLayoutVersion: 1, drawingScale: 100, paperPreset: 'a4-landscape', worldWidth: 2376, worldHeight: 1680, printMargin: 10, selectedId: null, shapes } }] })
  // A later drawing edit changes the real coverage signature, not the cached audit.
  const sourceShapes = [...scene, ...result.shapes.filter(s => s.heating?.kind !== 'table')]
  if (scenario === 'stale') sourceShapes.push({ id: 'later-wall', kind: 'wall', start: { x: 900, y: 900 }, end: { x: 1000, y: 900 } })
  const data = { uuid: projectKey, name: `Synthetic export ${scenario}`, creationTime: 1, customer: { name: '', lastname: '' },
    installer: { name: '', lastname: '' }, company: '', address: { street: '', number: '', postalCode: '', city: '' },
    pages: { [sourceKey]: { name: 'Heating', pageType: 'groundplan', creationTime: 1, schema: schema(sourceShapes) },
      [scheduleKey]: { name: 'Schedule', pageType: 'groundplan', creationTime: 2, heatingScheduleOf: sourceKey,
        schema: schema(result.shapes.filter(s => s.heating?.kind === 'table').map(s => ({ ...s, heating: { ...s.heating, sourcePageKey: sourceKey } }))) } } }
  await page.goto('/#!/projects')
  await page.evaluate(async data => {
    const root = await navigator.storage.getDirectory()
    for (const [directory, value] of [['projects', data.name], ['project-data', JSON.stringify(data)]]) {
      const store = await root.getDirectoryHandle(directory, { create: true })
      const writer = await (await store.getFileHandle(data.uuid, { create: true })).createWritable()
      await writer.write(value); await writer.close()
    }
  }, data)
  await page.reload()
  const project = page.locator(`projects-field custom-list-item[data-name="${data.name}"]`)
  await project.click()
  const shell = page.locator('app-shell'), app = page.locator('cadle-app:not([read-only])')
  await shell.evaluate(async (el: any, key) => el.loadPage(key), sourceKey)
  await expect(app.locator('.heating-manifold')).toHaveCount(1)
  await shell.evaluate(async (el: any) => el.savePage())
  await page.reload()
  await project.click()
  await shell.evaluate(async (el: any, key) => el.loadPage(key), sourceKey)
  await app.locator('.heating-quality-status').click()
  const pane = page.locator('#object-inspector')
  const section = pane.locator('[data-property-section="heating-materials"]')
  await expect(section).toBeAttached()
  const header = section.locator('summary, button').first()
  if (!(await section.getByRole('button', { name: 'Materials as CSV' }).isVisible())) await header.click()
  const supplier = section.getByRole('button', { name: 'Keepit · Desco D-Floor CSV', exact: true })
  const job = section.getByRole('button', { name: 'Keepit · Add to job', exact: true })
  if (blocked) {
    await expect(supplier).toBeDisabled()
    await expect(job).toBeDisabled()
    await expect(section).toContainText(reason)
  } else {
    await expect(supplier).toBeEnabled()
    await expect(job).toBeEnabled()
    const download = page.waitForEvent('download')
    await supplier.click()
    const csv = await readFile(await (await download).path(), 'utf8')
    expect(csv).toMatch(/^Artikelnummer;Productnummer;Omschrijving;Aantal/)
    expect(csv).toMatch(/SOFTTURN/)
  }
  const exportCsv = async (button: any) => {
    const download = page.waitForEvent('download')
    await button.click()
    return readFile(await (await download).path(), 'utf8')
  }
  const materials = await exportCsv(section.getByRole('button', { name: 'Materials as CSV', exact: true }))
  expect(materials).toContain('CONCEPT')
  if (blocked) expect(materials).toMatch(review)
  await shell.evaluate(async (el: any, key) => el.loadPage(key), scheduleKey)
  await app.locator('.heating-table').click({ position: { x: 20, y: 15 } })
  const schedule = await exportCsv(pane.getByRole('button', { name: 'Circuit table as CSV', exact: true }))
  expect(schedule).toContain('CONCEPT')
  if (blocked) {
    expect(schedule).toMatch(review)
    // Even if a stale UI sends the command, the live source must be checked.
    const count = downloads.length
    for (const action of ['export-heating-keepit', 'add-heating-keepit']) {
      const previous = dialogs.length
      await page.evaluate(action => (globalThis as any).pubsub.publish('editor.controls.command', { action }), action)
      await expect.poll(() => dialogs.length).toBe(previous + 1)
      expect(dialogs.at(-1)).toMatch(reason)
      expect(downloads).toHaveLength(count)
    }
  }
  expect(errors).toEqual([])
})

test('real Autoplan recovers a snapped draft placement and reports the nearby shift', async ({ page }) => {
  const corners = [{ x: 400, y: 400 }, { x: 640, y: 400 }, { x: 640, y: 640 }, { x: 400, y: 640 }]
  const shapes = [...corners.map((start, i) => ({ kind: 'wall', id: `wall-${i}`, start, end: corners[(i+1)%4] })),
    { kind: 'door', id: 'door', start: { x: 480, y: 400 }, end: { x: 560, y: 400 } }]
  const state = { version: 2, paperLayoutVersion: 1, drawingScale: 100, paperPreset: 'a4-landscape', worldWidth: 2376, worldHeight: 1680, printMargin: 10, selectedId: null, shapes }
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  const app = page.locator('cadle-app:not([read-only])'), shell = page.locator('app-shell')
  await shell.evaluate(async (el: any) => el.loadPage('00000000-0000-4000-8000-000000000102'))
  await app.locator('input[accept="application/json"]').setInputFiles({ name: 'zone.json', mimeType:'application/json', buffer: Buffer.from(JSON.stringify(state)) })
  await expect(app.locator('[data-shape-id="wall-0"]')).toBeAttached()
  await app.evaluate((el: any) => el.startAutomaticHeatingPlan({ diameterMm: 16, spacingMm: 100, capacity: 12, connectionMode: 'zone' }))
  const p = await app.locator('.world').evaluate((world: SVGGElement) => {
    const s = new DOMPoint(180, 280).matrixTransform(world.getScreenCTM()!)
    return { x: s.x, y: s.y }
  })
  // The actual editor snaps this click to x=184; that exact anchor failed.
  await page.mouse.click(p.x, p.y)
  await expect(app.locator('.heating-manifold')).toHaveCount(1, { timeout: 30000 })
  await expect(app).toContainText('open draft position was moved 5 cm')
  await app.evaluate(async (el: any) => el.flushPendingSave())
  const owner = await shell.evaluate((el: any) => el.project.pages[el.loadedPage].schema.objects[0].payload.shapes.find((s: any) => s.heating?.kind === 'manifold'))
  expect(Math.hypot(owner.start.x - 184, owner.start.y - 280)).toBeCloseTo(4, 6)
  expect(owner.heating.connectionMode).toBe('zone')
  expect(owner.heating.audit.errors).toBe(0)
  expect(owner.heating.audit.issues.some((i: any) => i.code === 'open-connections')).toBe(true)
  expect(owner.heating.rows.every((row: any) => row.cutM <= 100.05)).toBe(true)
})
