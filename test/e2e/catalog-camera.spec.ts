import { expect, test } from '@playwright/test'
import type { AppShell } from '../../src/shell/app-shell.ts'
import type { CadleApp } from '../../src/editor/cadle-app.ts'

test('places a camera from the catalog and retains its geometry and legend after saving', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  const app = page.locator('cadle-app:not([read-only])')
  const shell = page.locator('app-shell')
  const floor = '00000000-0000-4000-8000-000000000102'
  await expect.poll(() => app.evaluate((el, key) => (el as CadleApp).waitForPageReady(key), floor)).toBe(true)
  await page.getByRole('tab', { name: 'Symbols catalog' }).click()
  await page.locator('catalog-element search-element input').fill('Camera')
  const category = page.locator('catalog-category').filter({ has: page.getByRole('button', { name: /^Data and communication/ }) })
  const item = category.getByRole('button', { name: /^Place camera$/i })
  await expect(item.locator('.preview svg path')).toHaveCount(3)
  await item.click()
  const point = await app.locator('.world').evaluate((world: SVGGElement) => {
    const screen = new DOMPoint(1000, 280).matrixTransform(world.getScreenCTM()!)
    return { x: screen.x, y: screen.y }
  })
  await page.mouse.move(point.x, point.y)
  await expect(app.locator('g.symbol-preview > svg path')).toHaveCount(3)
  await page.mouse.click(point.x, point.y)
  const placed = app.locator('g.shape-symbol[data-selected="true"]:not(.symbol-preview)')
  await expect(placed.locator('svg path')).toHaveCount(3)
  const id = (await placed.getAttribute('data-shape-id'))!
  await expect(app.locator('.battery-legend')).toContainText('Bewakingscamera')
  await app.evaluate(el => (el as CadleApp).flushPendingSave())
  await shell.evaluate(el => (el as AppShell).loadPage('00000000-0000-4000-8000-000000000104'))
  await shell.evaluate((el, key) => (el as AppShell).loadPage(key), floor)
  await expect(app.locator(`g.shape-symbol[data-shape-id="${id}"] > svg path`)).toHaveCount(3)
  const exported = await app.evaluate((el, id) => {
    const svg = new DOMParser().parseFromString((el as CadleApp).toSVG(), 'image/svg+xml')
    return { paths: svg.querySelectorAll(`g[data-shape-id="${id}"] > svg path`).length,
      legend: svg.querySelector('.battery-legend')?.textContent }
  }, id)
  expect(exported.paths).toBe(3)
  expect(exported.legend).toContain('Bewakingscamera')
  expect(errors).toEqual([])
})
