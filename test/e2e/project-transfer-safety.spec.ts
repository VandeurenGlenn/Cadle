import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test.use({ serviceWorkers: 'block' })

test('download the editable project separately from PDF and handle a failed dossier export', async ({ page }) => {
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await expect(page.getByRole('toolbar', { name: 'Drawing toolbar' })).toBeVisible()
  await page.locator('project-actions [aria-label="File"]').click()
  await page.getByRole('menuitem', { name: 'Export & share' }).click()
  const command = page.locator('project-actions [data-action="download"]')
  await expect(command).toBeVisible()
  const pending = page.waitForEvent('download')
  await command.click()
  const download = await pending
  expect(download.suggestedFilename()).toMatch(/\.json$/)
  const project = JSON.parse(await readFile((await download.path())!, 'utf8'))
  expect(project.projectKey).toBe(project.uuid)
  expect(Object.keys(project.pages).length).toBeGreaterThan(0)
  await expect(page.getByRole('heading', { name: 'Review dossier' })).toHaveCount(0)

  await page.locator('project-actions [aria-label="File"]').click()
  await page.getByRole('menuitem', { name: 'Import', exact: true }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.locator('project-actions [data-action="upload"]').click()
  const invalidProject = page.waitForEvent('dialog').then(async dialog => {
    const message = dialog.message()
    await dialog.dismiss()
    return message
  })
  await (await chooser).setFiles({
    name: 'invalid-project.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...project, pages: [] }))
  })
  expect(await invalidProject).toContain('not a valid Cadle project')
  await expect(page.getByRole('toolbar', { name: 'Drawing toolbar' })).toBeVisible()

  const app = page.locator('cadle-app:not([read-only])')
  await app.evaluate((element: any) => { element.exportProjectPdf = async () => { throw new Error('test export failure') } })
  await page.evaluate(() => {
    const state = globalThis as any
    state.pendingDossier = state.cadleShell.exportProjectPdf()
  })
  const heading = page.getByRole('heading', { name: 'Review dossier' })
  await expect(heading).toBeVisible()
  const alert = page.waitForEvent('dialog').then(async dialog => {
    const message = dialog.message()
    await dialog.dismiss()
    return message
  })
  await heading.evaluate(element => element.closest('div[role="dialog"]')!.dispatchEvent(
    new CustomEvent('export-pdf', { detail: [], bubbles: true, composed: true })
  ))
  expect(await alert).toContain('Could not export the dossier')
  expect(await page.evaluate(() => (globalThis as any).pendingDossier)).toBe(false)
  await expect(heading).toHaveCount(0)
})
