import { test, expect } from '@playwright/test'

test('recover an unindexed drawing and warn if the drawing disappears', async ({page}) => {
  await page.goto('/#!/projects')
  const demo = page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]')
  await expect(demo).toBeVisible()
  const key = await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project-data')
    const uuid = crypto.randomUUID()
    const stream = await (await dir.getFileHandle(uuid,{create:true})).createWritable()
    await stream.write(JSON.stringify({uuid,name:'Saved drawing',pages:{a:{name:'A'}}}))
    await stream.close()
    return uuid
  })
  await page.reload()
  await expect(page.locator('projects-field custom-list-item[data-name="Saved drawing"]')).toBeVisible()
  await page.evaluate(async uuid => {
    const root = await navigator.storage.getDirectory()
    await (await root.getDirectoryHandle('project-data')).removeEntry(uuid)
  },key)
  await page.reload()
  await expect(page.getByText('Er ontbreken lokale projecten.',{exact:false}).first()).toBeVisible()
  await expect(demo).toBeVisible()
})

test('Drive rejects a sample-only backup before contacting Google', async ({page}) => {
  await page.addInitScript(()=>localStorage.setItem('cadle.backup.google-drive-connected','true'))
  await page.goto('/#!/settings')
  await page.locator('settings-field .setting-row').first().getByRole('button',{name:'Nu back-uppen'}).click()
  await expect(page.locator('settings-field .message')).toContainText('Drive-back-up gestopt')
})

test('automatic backup waits for Drive authorization and saves pending changes while open', async ({page}) => {
  await page.clock.install()
  await page.addInitScript(() => {
    localStorage.setItem('cadle.backup.google-drive-connected','true')
    localStorage.setItem('cadle.drive.pending','revision-1')
    window.cadleConfig = {googleDriveClientId:'test'}
    window.google = {accounts:{oauth2:{
      initTokenClient: ({callback})=>({requestAccessToken:()=>callback({access_token:'test',expires_in:3600})}),
      revoke:()=>{}
    }}}
  })
  let uploads = 0
  await page.route('https://www.googleapis.com/**', async route=>{
    if(route.request().method()==='POST') {
      expect(route.request().postData()).toContain('Test drawing')
      uploads++
    }
    await route.fulfill({json:{files:[{id:'test'}]},headers:{'access-control-allow-origin':'*'}})
  })
  await page.goto('/#!/settings')
  await page.evaluate(async () => {
    const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('project-data',{create:true})
    const uuid=crypto.randomUUID()
    const stream=await (await dir.getFileHandle(uuid,{create:true})).createWritable()
    await stream.write(JSON.stringify({uuid,name:'Test drawing',pages:{a:{name:'A'}}}))
    await stream.close()
  })
  const login=page.getByRole('button',{name:'Opnieuw aanmelden'})
  await expect(login).toBeVisible()
  await page.clock.fastForward(61000)
  expect(uploads).toBe(0)
  await login.click()
  await expect(login).toBeHidden()
  await page.clock.fastForward(61000)
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('cadle.drive.pending'))).toBeNull()
  expect(uploads).toBe(1)
})
