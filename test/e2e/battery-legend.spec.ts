import { expect, test } from '@playwright/test'
import type { AppShell } from '../../src/shell/app-shell.ts'
import type { CadleApp } from '../../src/editor/cadle-app.ts'
import { ONE_WIRE_LAYOUT_VERSION } from '../../src/editor/layout/onewire-layout-plan.ts'

test('drag multi-symbol legend, retain location on reopening and export, reset on double click', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  const shell = page.locator('app-shell')
  const app = page.locator('cadle-app:not([read-only])')
  const schematic = '00000000-0000-4000-8000-000000000104'
  const floor = '00000000-0000-4000-8000-000000000102'
  const load = async (key: typeof schematic | typeof floor) => {
    await shell.evaluate((el, id) => (el as AppShell).loadPage(id), key)
    await expect.poll(() => app.evaluate((el, id) => (el as CadleApp).waitForPageReady(id), key)).toBe(true)
  }
  await expect.poll(() => app.evaluate(el => (el as CadleApp).waitForPageReady('00000000-0000-4000-8000-000000000102'))).toBe(true)
  await load(schematic)
  await app.locator('input[type="file"][accept="application/json"]').setInputFiles({
    name: 'battery.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      version: 2, paperLayoutVersion: 1, oneWireLayoutVersion: ONE_WIRE_LAYOUT_VERSION,
      shapes: [{ id: 'bat', kind: 'symbol', name: 'Batterij', position: { x: 200, y: 200 },
        scale: 2, path: 'symbols/Photovoltaic devices (≠AREI)/Battery bank.svg' },
        { id: 'ac', kind: 'symbol', name: 'Airco', position: { x: 400, y: 200 },
          scale: 2, path: 'symbols/Consumption appliances/Heat pump indoor unit air-air.svg' },
        { id: 'video', kind: 'symbol', name: 'Videofoon', position: { x: 600, y: 200 },
          scale: 2, path: 'symbols/Consumption appliances/Videofoon touchscreen.svg' }],
      selectedId: null, paperPreset: 'a4-landscape', printMargin: 10, worldWidth: 2376, worldHeight: 1680
    }))
  })
  const legend = app.locator('svg.stage .battery-legend')
  await expect(legend).toBeVisible()
  await expect(legend.locator('.legend-entry svg')).toHaveCount(3)
  await expect(legend).toContainText('Videofoon')
  await expect(legend).toContainText('Airco (lucht-lucht)')
  const initial = await legend.getAttribute('transform')
  await legend.hover()
  const box = (await legend.boundingBox())!
  await page.mouse.down()
  await page.mouse.move(box.x - 100, box.y - 100, { steps: 6 })
  await page.mouse.up()
  await expect(legend).not.toHaveAttribute('transform', initial!)
  const moved = await legend.getAttribute('transform')
  await app.evaluate(el => (el as CadleApp).flushPendingSave())
  await load(floor)
  await load(schematic)
  await expect(legend).toHaveAttribute('transform', moved!)
  const exported = await app.evaluate(el => (el as CadleApp).toSVG())
  expect(exported).toContain(moved)
  expect(exported.match(/class="legend-entry"/g)).toHaveLength(3)
  await legend.dblclick()
  await expect(legend).toHaveAttribute('transform', initial!)
})
