import { test, expect } from '@playwright/test'

test.use({serviceWorkers:'block'})
test('place hot and cold plumbing and review Desco rolls without touching live data',async ({page},info)=>{
  await page.setViewportSize({width:1500,height:1050})
  const errors:string[]=[]
  page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()})
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await page.locator('project-element custom-drawer-item[data-project="00000000-0000-4000-8000-000000000102"]').click()
  const app=page.locator('cadle-app:not([read-only])')
  const corners=[{x:340,y:410},{x:1600,y:410},{x:1600,y:1070},{x:340,y:1070}]
  const shapes:object[]=corners.map((start,i)=>({kind:'wall',id:'w'+i,start,end:corners[(i+1)%4]}))
  shapes.push({kind:'wall',id:'split',start:{x:940,y:410},end:{x:940,y:1070}},
    {kind:'door',id:'d',wallId:'split',start:{x:940,y:700},end:{x:940,y:780}})
  const state={version:2,paperLayoutVersion:1,drawingScale:100,paperPreset:'a4-landscape',worldWidth:2376,worldHeight:1680,printMargin:10,selectedId:null,shapes}
  await app.locator('input[accept="application/json"]').setInputFiles({name:'water.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(state))})
  await expect(app.locator('[data-shape-id="split"]')).toBeAttached()
  await page.locator('project-actions [aria-label="More"]').click()
  await page.locator('[data-action="water-plan"]').click()
  const panel=app.locator('.water-plan')
  for(const [type,x,y] of [['cold',420,540],['hot',540,540],['basin',1480,520],['shower',1470,975],['toilet',440,940]] as const) {
    await panel.locator('select').first().selectOption(type)
    const p=await app.locator('.world').evaluate((world:SVGGElement,[x,y])=>{
      const p=new DOMPoint(x,y).matrixTransform(world.getScreenCTM()!)
      return {x:p.x,y:p.y}
    },[x,y])
    await page.mouse.click(p.x,p.y)
  }
  await expect(app.locator('.water-node')).toHaveCount(5)
  await panel.getByText('Autoplan',{exact:true}).click()
  expect(errors).toEqual([])
  const materials=panel.locator('summary').filter({hasText:'5 ×'})
  await expect(materials).toBeVisible()
  await page.screenshot({path:info.outputPath('sanitair.png')})
  await materials.click()
  await expect(panel).toContainText('Desco Alupex')
  await expect(panel).toContainText('Keepit')
  const svg=await app.evaluate((el:any)=>el.toSVG())
  expect(svg).toContain('water-node')
  expect(svg).toContain('#126bca')
  await app.evaluate((el:any)=>el.undo())
  await expect(panel.locator('summary')).toHaveCount(0)
})
