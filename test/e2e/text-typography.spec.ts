import { expect,test } from '@playwright/test'
test.use({serviceWorkers:'block'})

test('imported custom text style survives editing, undo, SVG export and reopening', async ({page}) => {
  await page.setViewportSize({width:1400,height:1000})
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  const shell=page.locator('app-shell'),app=page.locator('cadle-app:not([read-only])')
  const key='00000000-0000-4000-8000-000000000102'
  await shell.evaluate(async (el:any,k)=>el.loadPage(k),key)
  const state={version:2,paperLayoutVersion:1,drawingScale:100,paperPreset:'a4-landscape',worldWidth:2376,worldHeight:1680,printMargin:10,selectedId:null,
    shapes:[{id:'type-label',kind:'text',text:'Special label',scale:2,position:{x:500,y:500},fontFamily:'Georgia',letterSpacing:2,fontWeight:700}]}
  await app.locator('input[accept="application/json"]').setInputFiles({name:'styled-label.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(state))})
  const label=app.locator('text.shape-text[data-shape-id="type-label"]')
  await expect(label).toBeVisible()
  const verify=async()=>{await expect(label).toHaveAttribute('style',/font-family: Georgia/);await expect(label).toHaveAttribute('style',/letter-spacing: 2px/)}
  await verify()
  await label.click()
  await page.keyboard.press('ArrowRight')
  await verify()
  await app.evaluate((element:any)=>element.undo())
  await verify()
  expect(await app.evaluate((element:any)=>element.toSVG())).toContain('font-family: Georgia')
  await app.evaluate((element:any)=>element.flushPendingSave())
  await shell.evaluate(async(el:any)=>el.loadPage('00000000-0000-4000-8000-000000000101'))
  await shell.evaluate(async(el:any,k)=>el.loadPage(k),key)
  await verify()
})
