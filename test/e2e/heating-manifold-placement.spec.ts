import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block', viewport: { width: 1680, height: 1100 } })

test('Autoplan makes room for the manifold bends on the original floor plan', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('cadle.language', 'nl'))
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await page.locator('project-element custom-drawer-item[data-project="00000000-0000-4000-8000-000000000102"]').click()
  const app = page.locator('cadle-app:not([read-only])')
  await app.locator('input[accept="application/json"]').setInputFiles('test/fixtures/heating-cadle-project.json')
  await expect(app.getByText('Slaapkamer 2', { exact: true }).first()).toBeAttached()
  await app.evaluate((element: any) => element.startAutomaticHeatingPlan({
    diameterMm: 16, spacingMm: 100, edgeMm: 120, capacity: 12, autoHeatHall: true
  }))
  const point = await app.locator('.world').evaluate((world: SVGGElement) => {
    const p = new DOMPoint(744, 584).matrixTransform(world.getScreenCTM()!)
    return { x: p.x, y: p.y }
  })
  await page.mouse.click(point.x, point.y)
  await expect(app.locator('.heating-planner-notice')).toContainText('De verdeler is 10 cm verschoven')
  await expect(app.locator('.heating-manifold')).toHaveCount(1)
  await expect(app.locator('.heating-planner-error')).toHaveCount(0)
  await app.evaluate((element: any) => element.flushPendingSave())
  const { rows, rightBedroom } = await page.locator('app-shell').evaluate((shell: any) => {
    const shapes = shell.project.pages[shell.loadedPage].schema.objects[0].payload.shapes
    return {
      rows: shapes.find((s: any) => s.heating?.kind === 'manifold').heating.rows,
      rightBedroom: shapes.filter((s: any) => s.heating?.pipeRole === 'loop' && s.start.x > 1220 && s.start.y > 584).length
    }
  })
  expect(rows).toHaveLength(12)
  expect(rightBedroom).toBe(3)
  expect(Math.max(...rows.map((row: any) => row.cutM))).toBeLessThanOrEqual(100)
  await app.screenshot({ path: info.outputPath('autoplan.png') })
})
