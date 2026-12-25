import { expect, test } from '@playwright/test'
import { drawingUnitsForMetres } from '../../src/editor/layout/drawing-scale.js'

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } })

test('place a 90 × 120 cm shower and edit both dimensions in the object inspector', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('cadle.language', 'nl'))
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await page.locator('project-element custom-drawer-item[data-project="00000000-0000-4000-8000-000000000102"]').click()
  const app = page.locator('cadle-app:not([read-only])')
  const state = { version: 2, paperLayoutVersion: 1, drawingScale: 100, paperPreset: 'a4-landscape', printMargin: 10,
    worldWidth: 2376, worldHeight: 1680, selectedId: null, shapes: [] }
  await app.locator('input[accept="application/json"]').setInputFiles({
    name: 'shower.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(state))
  })
  await page.locator('project-actions [aria-label="Meer"]').click()
  await page.locator('[data-action="water-plan"]').click()
  const tool = app.locator('.water-plan select').first()
  await tool.selectOption('shower')
  const point = await app.locator('.world').evaluate((world: SVGGElement) => {
    const p = new DOMPoint(1000, 800).matrixTransform(world.getScreenCTM()!)
    return { x: p.x, y: p.y }
  })
  await page.mouse.click(point.x, point.y)
  const tray = app.locator('.water-shower > rect')
  const atScale = (metres: number) => String(drawingUnitsForMetres(metres, 100))
  await expect(tray).toHaveAttribute('width', atScale(.9))
  await expect(tray).toHaveAttribute('height', atScale(1.2))
  await tool.selectOption('edit')
  await app.locator('.water-shower').click()
  const width = page.locator('object-pane [data-shower-dimension="width"]')
  const length = page.locator('object-pane [data-shower-dimension="length"]')
  await expect(width).toHaveValue('90')
  await expect(length).toHaveValue('120')
  await width.fill('100')
  await width.press('Tab')
  await expect(tray).toHaveAttribute('width', atScale(1))
  await expect(tray).toHaveAttribute('height', atScale(1.2))
  await length.fill('140')
  await length.press('Tab')
  await expect(tray).toHaveAttribute('height', atScale(1.4))
  await expect(tray).toHaveAttribute('width', atScale(1))
})
