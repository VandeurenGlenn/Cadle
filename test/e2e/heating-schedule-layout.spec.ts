import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createHeatingPipe, createHeatingScheduleTables, fitHeatingSchedulePage, heatingDefaults, heatingMarkup, heatingSchedule, type HeatingScheduleRow } from '../../src/editor/heating-plan.js'
import type { CadleApp } from '../../src/editor/cadle-app.js'
import type { AppShell } from '../../src/shell/app-shell.js'
import type { Project } from '../../src/types.js'

test.use({ serviceWorkers: 'block' })

test('standalone schedule uses the page width without overlapping columns or notes', async ({ page }) => {
  const rows: HeatingScheduleRow[] = Array.from({ length: 12 }, (_, i) => ({
    id: `VV${String(i + 1).padStart(2, '0')}`,
    room: i === 0 ? 'Een erg lange naam voor een ruimte' : `Ruimte ${i + 1}`,
    diameterMm: 16, spacingMm: 100, spacingMinMm: 100, spacingMaxMm: 113.5,
    areaM2: 10, loopM: 60.6, supplyM: 16.7, returnM: 17, totalM: 94.3, cutM: 97.3, flowLmin: 1.22
  }))
  const [table] = createHeatingScheduleTables(rows, heatingDefaults('table'), () => 'table', { x: 80, y: 80 })
  const fitted = fitHeatingSchedulePage(table, { x: 80, y: 80, width: 2216, height: 1384 })
  await page.setContent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2376 1680" width="1188" height="840">${heatingMarkup(fitted)}</svg>`)
  await expect(page.locator('.heating-schedule-row')).toHaveCount(12)
  const errors = await page.locator('.heating-table').evaluate((table) => {
    const problems: string[] = []
    const rows = [...table.querySelectorAll<SVGGElement>('.heating-schedule-row')]
    for (const row of rows) {
      const cells = [...row.querySelectorAll<SVGTextElement>(':scope > text')].slice(0, 8)
      for (let i = 1; i < cells.length; i++) {
        const left = cells[i - 1].getBBox(), right = cells[i].getBBox()
        if (left.x + left.width > right.x + .5) problems.push(`${row.dataset.circuitId}: overlappende kolommen`)
      }
    }
    const frame = table.querySelector<SVGRectElement>(':scope > rect')!.getBBox()
    for (const text of table.querySelectorAll<SVGTextElement>('text')) {
      const box = text.getBBox()
      if (box.x < -1 || box.x + box.width > frame.width + 1 || box.y + box.height > frame.height + 1)
        problems.push(`Buiten kader: ${text.textContent}`)
    }
    return problems
  })
  expect(errors).toEqual([])
})

test('existing generated schedule pages become full-width when opened', async ({ page }) => {
  const source = '00000000-0000-4000-8000-000000000032'
  const schedule = '00000000-0000-4000-8000-000000000033'
  const custom = '00000000-0000-4000-8000-000000000034'
  const pipes = Array.from({ length: 12 }, (_, i) => createHeatingPipe(`pipe-${i}`,
    [{ x: 100, y: 100 + i * 20 }, { x: 400, y: 100 + i * 20 }],
    { ...heatingDefaults('pipe'), automatic: true, circuitId: `VV${String(i + 1).padStart(2, '0')}`,
      pipeRole: 'loop', roomName: `Ruimte ${i + 1}`, servedAreaM2: 10 }))
  const [table] = createHeatingScheduleTables(heatingSchedule(pipes), heatingDefaults('table'), () => 'table', { x: 80, y: 80 })
  const state = (shapes: object[]) => ({ version: 2, paperLayoutVersion: 1, drawingScale: 100,
    paperPreset: 'a4-landscape', worldWidth: 2376, worldHeight: 1680, printMargin: 10, selectedId: null, shapes })
  const project: Project = {
    uuid: randomUUID(), creationTime: 1, name: 'Kringentabel opmaak',
    customer: { name: '', lastname: '' }, installer: { name: '', lastname: '' }, company: '',
    address: { street: '', number: '', postalCode: '', city: '' },
    pages: {
      [source]: { name: 'Verwarmingsplan', creationTime: 1, pageType: 'groundplan',
        schema: { version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document', payload: state(pipes) }] } },
      [schedule]: { name: 'Kringentabel', creationTime: 2, pageType: 'groundplan', heatingScheduleOf: source,
        schema: { version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document',
          payload: state([{ ...table, heating: { ...table.heating, sourcePageKey: source } }]) }] } },
      [custom]: { name: 'Aangepaste tabel', creationTime: 3, pageType: 'groundplan', heatingScheduleOf: source,
        schema: { version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document',
          payload: state([{ ...table, start: { ...table.start, x: 100 }, end: { ...table.end, x: 1420 },
            heating: { ...table.heating, sourcePageKey: source } }]) }] } }
    }
  }
  await page.goto('/#!/projects')
  await page.evaluate(async (project) => {
    const root = await navigator.storage.getDirectory()
    for (const [directory, value] of [['projects', project.name], ['project-data', JSON.stringify(project)]]) {
      const store = await root.getDirectoryHandle(directory, { create: true })
      const writer = await (await store.getFileHandle(project.uuid, { create: true })).createWritable()
      await writer.write(value)
      await writer.close()
    }
  }, project)
  await page.reload()
  await page.locator(`projects-field custom-list-item[data-name="${project.name}"]`).click()
  const shell = page.locator('app-shell')
  const app = page.locator('cadle-app:not([read-only])')
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), source)).toBe(true)
  const download = page.waitForEvent('download')
  await app.evaluate(async (element) => { await (element as CadleApp).exportProjectPdf('kringentabel.pdf') })
  expect((await readFile(await (await download).path())).subarray(0, 5).toString()).toBe('%PDF-')
  await shell.evaluate(async (element, key) => { await (element as AppShell).loadPage(key) }, schedule)
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), schedule)).toBe(true)
  const rendered = app.locator('.heating-table')
  await expect(rendered.locator('.heating-schedule-row')).toHaveCount(12)
  await expect(rendered.locator(':scope > rect').first()).toHaveAttribute('width', '2216')
  expect(await app.evaluate((element) => (element as CadleApp).toSVG())).toContain('width="2216"')
  await shell.evaluate(async (element) => { await (element as AppShell).savePage() })
  const savedWidth = await page.evaluate(async ({ projectKey, schedule }) => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getDirectoryHandle('project-data')).getFileHandle(projectKey)
    const saved = JSON.parse(await (await file.getFile()).text())
    const shape = saved.pages[schedule].schema.objects[0].payload.shapes[0]
    return shape.end.x - shape.start.x
  }, { projectKey: project.uuid, schedule })
  expect(savedWidth).toBe(2216)
  await page.reload()
  await page.locator(`projects-field custom-list-item[data-name="${project.name}"]`).click()
  await expect.poll(() => app.evaluate((element, key) => (element as CadleApp).waitForPageReady(key), source)).toBe(true)
  await shell.evaluate(async (element, key) => { await (element as AppShell).loadPage(key) }, schedule)
  await expect(rendered.locator('.heating-schedule-row')).toHaveCount(12)
  await expect(rendered.locator(':scope > rect').first()).toHaveAttribute('width', '2216')
  await shell.evaluate(async (element, key) => { await (element as AppShell).loadPage(key) }, custom)
  await expect(rendered.locator(':scope > rect').first()).toHaveAttribute('width', '1320')
  await expect(rendered).toHaveAttribute('transform', 'translate(100 80) scale(1)')
})
