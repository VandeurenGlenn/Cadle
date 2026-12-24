import { expect, test } from '@playwright/test'

test('paints the Projects entry point without JavaScript', async ({ page }) => {
  await page.route('**/bootstrap.js', (route) => route.abort())
  await page.goto('/')

  await expect(page.locator('projects-field:not(:defined)')).toBeAttached()
})

test('first load without an open project shows Projects instead of an empty editor', async ({ page }) => {
  await page.goto('/#!/editor/model')

  await expect(page).toHaveURL(/#!\/projects$/)
  await expect(page.locator('projects-field .header h1')).toBeVisible()
  await expect(page.locator('projects-field')).toContainText('Projects')
  await expect(page.locator('projects-field custom-icon-button[icon="more_vert"] svg').first()).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('cadle-google-drive-auth-required')))
  await expect(page.locator('.drive-auth-notice custom-icon[icon="cloud_off"] svg')).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click()
  await expect.poll(() => page.evaluate(() => customElements.get('cadle-app') === undefined)).toBe(true)
  const startupResources = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((entry) => entry.name)
  )
  expect(startupResources.some((url) => /\/(?:app\.js|jspdf[^/]*\.js|pdf-importer[^/]*\.js)$/.test(url))).toBe(false)

  await expect(page.locator('projects-field md-dialog.welcome-dialog')).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  const projectsField = page.locator('projects-field')
  await expect(projectsField.locator('.mobile-brand')).toBeVisible()
  await expect(projectsField.locator('.hero-copy')).toBeHidden()
  await expect(projectsField.locator('.groundplan-scene')).toBeHidden()
  const welcomeSpark = projectsField.locator('.welcome-spark')
  const projectsCard = projectsField.locator('flex-container')
  await expect(welcomeSpark).toContainText('A little spark')
  await expect(welcomeSpark.locator('p')).not.toBeEmpty()
  await expect(projectsCard).toBeVisible()
  const projectsCardBounds = await projectsCard.boundingBox()
  expect(projectsCardBounds?.y).toBeLessThan(430)

  await page.reload()
  await expect(page.locator('projects-field md-dialog.welcome-dialog')).toHaveCount(0)
})
