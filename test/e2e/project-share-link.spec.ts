import { expect, test, type Page } from '@playwright/test'
import Server from '@netpeer/swarm/server'
import { readFile } from 'node:fs/promises'

test.use({ serviceWorkers: 'block' })

const mockPeerNetwork = async (page: Page, receivedProject?: object) => {
  await page.addInitScript((project) => {
    Object.assign(globalThis, {
      setupMockProjectShare: (network: {
        start: () => Promise<void>
        announce: () => Promise<void>
        createLink: (project: unknown) => Promise<{ hash: string; key: string }>
        downloadLink: (link: unknown, progress: (done: number, total: number) => void) => Promise<unknown>
      }) => {
        network.start = async () => {}
        network.announce = async () => {}
        network.createLink = async () => ({ hash: 'HG4AASBH4G2CAYQTD5MWNC72', key: 'A'.repeat(43) })
        network.downloadLink = async (_, progress) => {
          if (!project) throw new Error('Peer unavailable')
          progress(1, 2)
          await new Promise((resolve) => setTimeout(resolve, 100))
          progress(2, 2)
          return project
        }
      }
    })
  }, receivedProject)
  await page.route('**/project-share-dialog-*.js', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const marker = 'const peernetProjectShare = new PeernetProjectShare();'
    if (!source.includes(marker)) throw new Error('Could not install mock peer network')
    await route.fulfill({
      response,
      body: source.replace(marker, `${marker}\nglobalThis.setupMockProjectShare(peernetProjectShare);`)
    })
  })
}

test('creates a link and receives, saves and opens the project', async ({ browser }) => {
  const senderContext = await browser.newContext({ serviceWorkers: 'block' })
  const sender = await senderContext.newPage()
  await mockPeerNetwork(sender)
  await sender.goto('http://127.0.0.1:4333/?fixture=priority-suite#!/projects')
  await sender.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await sender.waitForFunction(() => Boolean(globalThis.cadleShell?.projectKey))
  const original = await sender.evaluate(() => ({
    ...globalThis.cadleShell.project, projectKey: globalThis.cadleShell.projectKey
  }))
  const project = await sender.evaluate(() => {
    const projectKey = crypto.randomUUID()
    return { ...globalThis.cadleShell.project, uuid: projectKey, projectKey }
  })
  await sender.evaluate(() => globalThis.cadleShell.openProjectShareDialog())
  await sender.locator('custom-button[label="Create share link"]').click()
  const link = await sender.getByLabel('Project share link').inputValue()
  expect(link).toContain('#!/share?')
  await expect(sender.getByRole('dialog').getByRole('status')).toContainText('Keep Cadle open')
  await sender.getByRole('dialog').locator('custom-button[label="Close"]').click()
  await sender.evaluate(() => globalThis.cadleShell.openProjectShareDialog())
  await expect(sender.getByLabel('Project share link')).toHaveCount(0)

  const receiverContext = await browser.newContext({ serviceWorkers: 'block' })
  const receiver = await receiverContext.newPage()
  await mockPeerNetwork(receiver, project)
  await receiver.goto(link)
  await expect(receiver.getByRole('progressbar')).toBeVisible()
  await expect(receiver.getByRole('dialog').getByRole('status')).toContainText('was received and opened')
  await expect.poll(() => receiver.evaluate(() => globalThis.cadleShell?.projectKey)).toBe(project.projectKey)
  expect(new URL(receiver.url()).hash).toContain('#!/editor/model?project=')
  await receiver.goto('http://127.0.0.1:4333/#!/projects')
  await expect(receiver.locator(`projects-field custom-list-item[data-id="${project.projectKey}"]`)).toBeVisible()

  const decliningContext = await browser.newContext({ serviceWorkers: 'block' })
  const declining = await decliningContext.newPage()
  await mockPeerNetwork(declining, original)
  declining.on('dialog', (dialog) => void dialog.dismiss())
  await declining.goto(link)
  await expect(declining.getByRole('dialog').getByRole('status')).toHaveText('Import cancelled.')
  await expect.poll(() => declining.evaluate(() => globalThis.cadleShell?.projectKey || '')).toBe('')
  await decliningContext.close()
  await receiverContext.close()
  await senderContext.close()
})

test('keeps the current editor open when receiving a link fails', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()
  await mockPeerNetwork(page)
  await page.goto('http://127.0.0.1:4333/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await page.waitForFunction(() => Boolean(globalThis.cadleShell?.projectKey))
  await expect(page.getByRole('toolbar', { name: 'Drawing toolbar' })).toBeVisible()
  const projectKey = await page.evaluate(() => globalThis.cadleShell.projectKey)
  await page.evaluate(() => {
    location.hash = `!/share?hash=HG4AASBH4G2CAYQTD5MWNC72&key=${'A'.repeat(43)}`
  })
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('could not be received')
  await expect(page.getByRole('dialog').locator('custom-button[label="Try again"]')).toBeVisible()
  await expect.poll(() => page.evaluate(() => globalThis.cadleShell.projectKey)).toBe(projectKey)
  expect(new URL(page.url()).hash).toContain(`#!/editor/model?project=${projectKey}`)
  await context.close()
})

test('does not present a share link as ready when discovery is unavailable', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()
  await page.route('**/project-share-dialog-*.js', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const star = "'wss://star.leofcoin.org'"
    const timeout = 'const START_TIMEOUT_MS = 30_000;'
    if (!source.includes(star) || !source.includes(timeout)) throw new Error('Could not configure offline peer test')
    await route.fulfill({
      response,
      body: source.replace(star, "'ws://127.0.0.1:1'").replace(timeout, 'const START_TIMEOUT_MS = 1000;')
    })
  })
  await page.goto('http://127.0.0.1:4333/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await expect(page.getByRole('toolbar', { name: 'Drawing toolbar' })).toBeVisible()
  await page.evaluate(() => globalThis.cadleShell.openProjectShareDialog())
  await page.locator('custom-button[label="Create share link"]').click()
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('Could not create the link', { timeout: 15_000 })
  await expect(page.getByLabel('Project share link')).toHaveCount(0)
  await context.close()
})

test('transfers a project between two browsers through a local peer network', async ({ browser }) => {
  test.setTimeout(120_000)
  const server = new Server(0, 'peach')
  await server.ready
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Local peer server did not start')
  const senderContext = await browser.newContext({ serviceWorkers: 'block' })
  const receiverContext = await browser.newContext({ serviceWorkers: 'block' })
  try {
    const sender = await senderContext.newPage()
    const receiver = await receiverContext.newPage()
    for (const page of [sender, receiver]) {
      await page.route('**/project-share-dialog-*.js', async (route) => {
        const response = await route.fetch()
        const source = await response.text()
        const star = "'wss://star.leofcoin.org'"
        if (!source.includes(star)) throw new Error('Could not configure local peer server')
        await route.fulfill({ response, body: source.replace(star, `'ws://127.0.0.1:${address.port}'`) })
      })
      await page.route('https://whereis.leofcoin.org/**', (route) =>
        route.fulfill({ json: { lat: 0, lon: 0 }, headers: { 'Access-Control-Allow-Origin': '*' } }))
    }
    await sender.goto('http://127.0.0.1:4333/?fixture=priority-suite#!/projects')
    await sender.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
    await sender.waitForFunction(() => Boolean(globalThis.cadleShell?.projectKey))
    const projectKey = await sender.evaluate(() => globalThis.cadleShell.projectKey)
    await sender.evaluate(() => globalThis.cadleShell.openProjectShareDialog())
    await sender.locator('custom-button[label="Create share link"]').click()
    const linkInput = sender.getByLabel('Project share link')
    await expect(linkInput).toBeVisible({ timeout: 45_000 })
    const link = await linkInput.inputValue()
    receiver.on('dialog', (dialog) => void dialog.accept())
    await receiver.goto(link)
    await expect(receiver.getByRole('dialog').getByRole('status')).toContainText('was received and opened', { timeout: 90_000 })
    await expect.poll(() => receiver.evaluate(() => globalThis.cadleShell?.projectKey)).toBe(projectKey)
  } finally {
    await receiverContext.close()
    await senderContext.close()
    await server.close()
  }
})

test('mobile sharing downloads the complete editable project without advertising a direct plaintext peer transfer', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    const page = await context.newPage()
    await mockPeerNetwork(page)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true })
      Object.defineProperty(navigator, 'share', { value: async () => { throw new Error('must not send a title-only share') }, configurable: true })
    })
    await page.goto('http://127.0.0.1:4333/?fixture=priority-suite#!/projects')
    await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
    await expect(page.getByRole('toolbar', { name: 'Drawing toolbar' })).toBeVisible()
    await page.evaluate(() => globalThis.cadleShell.openProjectShareDialog())
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('dialog').locator('.devices')).toHaveCount(0)
    await expect(page.getByRole('dialog').getByText('JSON files are not encrypted.', { exact: false })).toBeVisible()
    const download = page.waitForEvent('download')
    await page.getByRole('dialog').locator('custom-button[label="Share project file"]').click()
    const file = await download
    const saved = JSON.parse(await readFile((await file.path())!, 'utf8'))
    const expected = await page.evaluate(() => ({ ...globalThis.cadleShell.project, projectKey: globalThis.cadleShell.projectKey }))
    expect(saved.projectKey).toBe(expected.projectKey)
    expect(saved.name).toBe(expected.name)
    expect(saved.pages).toEqual(expected.pages)
    expect(file.suggestedFilename()).toMatch(/\.json$/)
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Saved the editable project file')
  } finally { await context.close() }
})
