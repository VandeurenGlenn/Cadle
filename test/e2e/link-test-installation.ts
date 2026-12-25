import { expect, type Page } from '@playwright/test'
import type { AppShell } from '../../src/shell/app-shell.ts'
import type { CadleApp } from '../../src/editor/cadle-app.ts'

/** These fixtures have independent sheets by default. Link only when a test
 * exercises a shared installation, using the same selector as a user. */
export async function linkTestInstallation(page: Page, root: string) {
  const ground = '00000000-0000-4000-8000-000000000102'
  const app = page.locator('cadle-app:not([read-only])')
  const shell = page.locator('app-shell')
  await expect.poll(() => app.evaluate((el, key) => (el as CadleApp).waitForPageReady(key), ground)).toBe(true)
  await page.getByRole('combobox', { name: 'Installation for this page' }).selectOption(root)
  await expect.poll(() => shell.evaluate((el, key) => (el as AppShell).project?.pages[key]?.linkedOneWirePageKey, ground)).toBe(root)
}
