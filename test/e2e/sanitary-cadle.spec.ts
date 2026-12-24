import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'

test.use({serviceWorkers:'block',viewport:{width:1900,height:1200},deviceScaleFactor:1.5})
for (const stacked of [false,true]) test(`Sanitair on the original Cadle floor · ${stacked?'stacked':'side by side'}`, async ({page},info)=>{
  await page.addInitScript(()=>localStorage.setItem('cadle.language','nl'))
  const errors:string[]=[]
  page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()})
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await page.locator('project-element custom-drawer-item[data-project="00000000-0000-4000-8000-000000000102"]').click()
  const app=page.locator('cadle-app:not([read-only])')
  const file='test/fixtures/heating-cadle-project.json'
  const state=JSON.parse(readFileSync(file,'utf8'))
  await app.locator('input[accept="application/json"]').setInputFiles(file)
  await expect(app.getByText('Slaapkamer 2',{exact:true}).first()).toBeAttached()
  await page.locator('project-actions [aria-label="Meer"]').click()
  await page.locator('[data-action="water-plan"]').click()
  const panel=app.locator('.water-plan')
  const screen=(x:number,y:number)=>app.locator('.world').evaluate((world:SVGGElement,[x,y])=>{
    const p=new DOMPoint(x,y).matrixTransform(world.getScreenCTM()!)
    return {x:p.x,y:p.y}
  },[x,y])
  const zoom=async(x:number,y:number,n:number)=>{
    const point=await screen(x,y)
    await app.locator('svg.stage').evaluate(async(el,{point,n})=>{
      for(let i=0;i<n;i++) {
        el.dispatchEvent(new WheelEvent('wheel',{clientX:point.x,clientY:point.y,ctrlKey:true,deltaY:-100,bubbles:true,cancelable:true}))
        await new Promise(requestAnimationFrame)
      }
    },{point,n})
  }
  await zoom(1228,435,6)
  const points=stacked
    ? [['cold',736,600],['hot',736,560],['sink',784,480],['shower',776,800],['basin',712,840],['toilet',728,736],['washer',844,560]] as const
    : [['cold',712,584],['hot',800,584],['sink',712,456],['shower',808,760],['basin',712,720],['toilet',728,680],['washer',648,584]] as const
  for(const [type,x,y] of points) {
    await panel.locator('select').selectOption(type)
    const p=await screen(x,y)
    await page.mouse.click(p.x,p.y)
  }
  await expect(app.locator('.water-node')).toHaveCount(7)
  await expect(app.locator('.water-fixture > svg')).toHaveCount(5)
  await panel.locator('select').selectOption('passage')
  const mark=await screen(stacked?728:752,624)
  await page.mouse.click(mark.x,mark.y)
  await expect(app.locator('.water-passage')).toHaveCount(1)
  if(stacked) {
    const depth=panel.getByLabel('Warm achter koud (mm)')
    await depth.fill('50')
    await depth.press('Tab')
  }
  await panel.getByText('Autoplan',{exact:true}).click()
  expect(errors).toEqual([])
  await expect(panel.locator('summary')).toContainText('8 ×')
  await panel.locator('summary').click()
  await expect(panel).toContainText('164104')
  await expect(panel).toContainText('57159')
  await expect(panel).toContainText('5 muurhulzen')
  if(stacked) {
    await expect(panel).toContainText('Kleinste hartafstand: 50.0 mm')
    await expect(panel).not.toContainText('Minder dan 32')
  }
  console.log(await panel.innerText())
  await panel.screenshot({path:info.outputPath('materiaal.png')})
  await panel.getByText('Sluiten',{exact:true}).click()
  await app.evaluate(async(el:any)=>el.flushPendingSave())
  const result=await page.locator('app-shell').evaluate((el:any)=>el.project.pages[el.loadedPage].schema.objects[0].payload)
  expect(result.shapes.filter((s:any)=>s.kind==='wall')).toHaveLength(state.shapes.filter((s:any)=>s.kind==='wall').length)
  await info.attach('Sanitair.json',{body:JSON.stringify(result),contentType:'application/json'})
  const capture=async (name:string,x:number,y:number,w:number,h:number)=>{
    const p=await screen(x,y),q=await screen(x+w,y+h)
    await page.screenshot({path:info.outputPath(name+'.png'),clip:{...p,width:q.x-p.x,height:q.y-p.y}})
  }
  await capture('grondplan',458,219,1410,805)
  await zoom(688,596,11)
  await capture('detail',590,414,310,510)
})
