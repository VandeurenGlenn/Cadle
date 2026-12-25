import { expect, test } from '@playwright/test'
import type { AppShell } from '../../src/shell/app-shell.js'

test('a project can start from just a name; unconfirmed electrical data stays absent', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#!/create-project')
  const form = page.locator('create-project-field')
  await expect(form.locator('input[data-field="Project name"]')).toBeVisible()
  await expect(form.locator('input[data-field="Page name"]')).toHaveValue('Situation plan')
  await expect(form.locator('input[data-field="Main RCD current (A)"]')).toBeHidden()
  const create = form.locator('.actions custom-button')
  const bounds = await create.boundingBox()
  expect(bounds?.y).toBeLessThan(800)
  await form.locator('input[data-field="Project name"]').fill('Quick onboarding')
  await create.click()
  await expect(page).toHaveURL(/#!\/editor\/model/)
  const shell = page.locator('app-shell')
  await expect.poll(() => shell.evaluate(element => (element as AppShell).project?.name)).toBe('Quick onboarding')
  const snapshot = () => shell.evaluate(element => {
    const project = (element as AppShell).project!
    return { profile: project.electricalProfile ?? null, pageName: Object.values(project.pages)[0].name }
  })
  expect(await snapshot()).toEqual({ profile: null, pageName: 'Situation plan' })

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.locator('project-actions button[data-action=file]').click()
  await page.locator('project-actions custom-list-item[data-action=edit-project-details]').click()
  const details = page.locator('project-details-dialog')
  await expect(details.locator('select[data-field=supplyConfiguration]')).toHaveValue('')
  await expect(details.locator('input[data-field=mainRcdCurrentA]')).toHaveValue('')
  await details.locator('input[data-field=projectName]').fill('Quick onboarding renamed')
  await details.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => shell.evaluate(element => (element as AppShell).project?.name)).toBe('Quick onboarding renamed')
  expect(await snapshot()).toEqual({ profile: null, pageName: 'Situation plan' })
})

test('optional electrical details only store explicitly entered values', async ({ page }) => {
  await page.goto('/#!/create-project')
  const form = page.locator('create-project-field')
  await form.locator('input[data-field="Project name"]').fill('Confirmed supply')
  await form.locator('details summary').click()
  await expect(form.locator('input[data-field="Main RCD current (A)"]')).toHaveValue('')
  await form.locator('select[name=supplyConfiguration]').selectOption('3x400V+N')
  await form.locator('input[data-field="Distributor"]').fill('Fluvius')
  await form.locator('.actions custom-button').click()
  await expect(page).toHaveURL(/#!\/editor\/model/)
  const shell = page.locator('app-shell')
  await expect.poll(() => shell.evaluate(element => (element as AppShell).project?.electricalProfile?.supplyConfiguration)).toBe('3x400V+N')
  expect(await shell.evaluate(element => {
    const profile = (element as AppShell).project!.electricalProfile!
    return { distributor: profile.distributor, earthing: profile.earthingSystem, rcd: profile.boards?.[0].mainDifferential ?? null }
  })).toEqual({ distributor: 'Fluvius', earthing: 'unknown', rcd: null })
})
