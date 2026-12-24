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
    ? [['cold',800,584],['hot',800,552],['sink',848,480],['shower',712,680],['basin',776,720],['toilet',744,736],['washer',680,600]] as const
    : [['cold',712,584],['hot',800,584],['sink',712,456],['shower',808,760],['basin',712,720],['toilet',728,680],['washer',648,584]] as const
  for(const [type,x,y] of points) {
    await panel.locator('select').first().selectOption(type)
    const p=await screen(x,y)
    await page.mouse.click(p.x,p.y)
  }
  await expect(app.locator('.water-node')).toHaveCount(7)
  await expect(app.locator('.water-fixture > svg')).toHaveCount(5)
  await panel.locator('select').first().selectOption('passage')
  const mark=await screen(stacked?720:752,624)
  await page.mouse.click(mark.x,mark.y)
  await expect(app.locator('.water-passage')).toHaveCount(1)
  if(stacked) {
    await panel.getByLabel('UNI.COLLECTOR poortafstand').selectOption('50')
    const depth=panel.getByLabel('Warm achter koud (mm)')
    await depth.fill('50')
    await depth.press('Tab')
  }
  await panel.getByText('Autoplan',{exact:true}).click()
  expect(errors).toEqual([])
  const materials=panel.locator('summary').filter({hasText:'8 ×'})
  await expect(materials).toBeVisible()
  await materials.click()
  await expect(panel).toContainText('164104')
  await expect(panel).toContainText('164131')
  await expect(panel).not.toContainText('57159')
  await expect(panel).toContainText(stacked?'178171':'162506')
  await expect(panel).toContainText(stacked?'178172':'162507')
  await expect(panel).toContainText('5 muurhulzen')
  if(stacked) {
    await expect(panel).toContainText('CH30-zeskant')
    await expect(panel).toContainText('Kleinste hartafstand: 50.0 mm')
    await expect(panel).not.toContainText('korter dan de 46,5 mm')
  }
  console.log(await panel.innerText())
  await panel.screenshot({path:info.outputPath('materiaal.png')})
  if(stacked) {
    await materials.click()
    await panel.locator('.water-axon summary').click()
    await expect(panel.locator('.water-axon svg').first()).toBeVisible()
    await expect(panel.locator('.water-axon')).toContainText('50 mm poortafstand')
    await panel.locator('.water-axon').screenshot({path:info.outputPath('3D.png')})
  }
  await panel.getByText('Sluiten',{exact:true}).click()
  await app.evaluate(async(el:any)=>el.flushPendingSave())
  const result=await page.locator('app-shell').evaluate((el:any)=>el.project.pages[el.loadedPage].schema.objects[0].payload)
  expect(result.shapes.filter((s:any)=>s.kind==='wall')).toHaveLength(state.shapes.filter((s:any)=>s.kind==='wall').length)
  if(stacked && process.env.CADLE_FEED_FIXTURE) {
    const heating=JSON.parse(readFileSync(process.env.CADLE_FEED_FIXTURE,'utf8'))
    const manifold=heating.shapes.find((s:any)=>s.heating?.kind==='manifold')
    const feedState={...result,shapes:[...result.shapes,manifold]}
    await app.locator('input[accept="application/json"]').setInputFiles({name:'bronleidingen.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(feedState))})
    await expect(app.locator('.heating-manifold')).toHaveCount(1)
    await page.locator('project-actions [aria-label="Meer"]').click()
    await page.locator('[data-action="water-plan"]').click()
    await panel.locator('.water-feeds summary').click()
    for (const [kind,x,y] of [['cold',704,584],['hot',704,552],['supply',664,600],['return',664,616]] as const) {
      await panel.getByLabel('Ø26-traject').selectOption(kind)
      await panel.getByText('Vertrekpunt kiezen',{exact:true}).click()
      const p=await screen(x,y)
      await page.mouse.click(p.x,p.y)
      await panel.getByText('Naar collector tekenen',{exact:true}).click()
    }
    expect(errors).toEqual([])
    console.log(await panel.locator('.water-feeds').innerText())
    await panel.locator('.water-feeds').screenshot({path:info.outputPath('feeds-materiaal.png')})
    await panel.getByText('Sluiten',{exact:true}).click()
  }
  await app.evaluate(async(el:any)=>el.flushPendingSave())
  const saved=await page.locator('app-shell').evaluate((el:any)=>el.project.pages[el.loadedPage].schema.objects[0].payload)
  await info.attach('Sanitair.json',{body:JSON.stringify(saved),contentType:'application/json'})
  const capture=async (name:string,x:number,y:number,w:number,h:number)=>{
    const p=await screen(x,y),q=await screen(x+w,y+h)
    await page.screenshot({path:info.outputPath(name+'.png'),clip:{...p,width:q.x-p.x,height:q.y-p.y}})
  }
  await capture('grondplan',458,219,1410,805)
  await zoom(688,596,11)
  await capture('detail',590,414,310,510)
})
