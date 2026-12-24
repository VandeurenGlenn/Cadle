import { test, expect } from '@playwright/test'

test.use({ serviceWorkers: 'block' })
test('Keepit: choose an active job, confirm only missing materials, avoid duplicates', async ({page}) => {
  const original = { name:'Already installed', articleNumber:'179111',productNumber:'SOFTTURN',quantity:2,unit:'ST',placed:true }
  const job = {name:'Proefwerf',updatedAt:'v1',materials:[original]}
  let writes = 0
  await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({ contentType:'application/javascript', body:
    `window.google={accounts:{id:{initialize(o){this.options=o},renderButton(el){
      const b=document.createElement('button');b.textContent='Test login';b.onclick=()=>this.options.callback({credential:'mock'});el.append(b)
    }}}}` }))
  await page.route('https://keepit.dimac.be/**', async route => {
    const request = route.request(), url = new URL(request.url())
    expect(request.headers().authorization).toBe('mock')
    if(url.pathname === '/api/jobs') return route.fulfill({json:{test:job,old:{name:'Archived',status:'completed'}}})
    if(url.pathname === '/api/shop/products') return route.fulfill({json:{products:[{source:'desco',articleNumber:'179111',productNumber:'SOFTTURN',price:2.1,unit:'ST',name:'D-Floor'}]}})
    expect(url.pathname).toBe('/api/job/test')
    if(request.method()==='PATCH'){
      const payload=request.postDataJSON()
      expect(payload.expectedMaterialsUpdatedAt).toBe('v1')
      expect(payload.materials[0]).toEqual(original)
      expect(payload.materials[1].quantity).toBe(22)
      job.materials=payload.materials
      writes++
    }
    return route.fulfill({json:job})
  })
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await page.locator('project-element custom-drawer-item[data-project="00000000-0000-4000-8000-000000000102"]').click()
  await page.locator('cadle-app:not([read-only])').waitFor()
  const modal=page.locator('keepit-job')
  const open=async(remembered=false)=>{
    await page.evaluate(async () => {
      await customElements.whenDefined('keepit-job')
      const element = document.createElement('keepit-job')
      Object.assign(element,{projectKey:globalThis.cadleShell.projectKey,items:[{articleNumber:'179111',productNumber:'SOFTTURN',name:'D-Floor',quantity:24}]})
      document.body.append(element)
    })
    await modal.getByText('Test login').click()
    await expect(modal.locator('option')).toHaveCount(2)
    if (remembered) await expect(modal.locator('select')).toHaveValue('test')
    else await modal.locator('select').selectOption('test')
  }
  await open()
  await expect(modal.locator('strong')).toHaveText('+22')
  await modal.getByText('Remember job for this project locally').click()
  expect(writes).toBe(0)
  await modal.locator('.save').click()
  await expect(modal.getByRole('status')).toContainText('Materials added')
  await modal.getByText('Close',{exact:true}).click()
  await expect(modal).toHaveCount(0)
  await open(true)
  await expect(modal.getByText('Unlink project')).toBeVisible()
  await expect(modal.getByRole('status')).toContainText('already listed')
  await expect(modal.locator('.save')).toHaveCount(0)
  expect(writes).toBe(1)
})
