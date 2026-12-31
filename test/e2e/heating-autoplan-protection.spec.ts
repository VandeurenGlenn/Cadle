import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block', viewport: { width: 1500, height: 1050 } })

test('a rejected partial recalculation keeps the original pipes and any schedule sheets', async ({ page }) => {
  const corners = [{ x: 400, y: 400 }, { x: 800, y: 400 }, { x: 800, y: 720 }, { x: 400, y: 720 }]
  const shapes = [...corners.map((start, i) => ({ kind: 'wall', id: `wall-${i}`, start, end: corners[(i+1)%4] })),
    { kind: 'door', id: 'door', start: { x: 560, y: 400 }, end: { x: 640, y: 400 } }]
  const state = { version: 2, paperLayoutVersion: 1, drawingScale: 100, paperPreset: 'a4-landscape', worldWidth: 2376, worldHeight: 1680, printMargin: 10, selectedId: null, shapes }
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  const shell = page.locator('app-shell'), app = page.locator('cadle-app:not([read-only])')
  await shell.evaluate(async (element: any) => { await element.loadPage('00000000-0000-4000-8000-000000000102') })
  await app.locator('input[accept="application/json"]').setInputFiles({ name: 'autoplan-regression.json', mimeType:'application/json',buffer:Buffer.from(JSON.stringify(state)) })
  await expect(app.locator('[data-shape-id="wall-0"]')).toBeAttached()
  const start = async () => {
    await app.evaluate((element: any) => element.startAutomaticHeatingPlan({ diameterMm:16,spacingMm:100,capacity:4,allowWallPassages:false }))
    const point = await app.locator('.world').evaluate((world:SVGGElement)=>{const p=new DOMPoint(180,280).matrixTransform(world.getScreenCTM()!);return {x:p.x,y:p.y}})
    await page.mouse.click(point.x,point.y)
  }
  await start()
  await expect(app.locator('.heating-manifold')).toHaveCount(1, {timeout:30000})
  await app.evaluate(async (element:any)=>{await element.flushPendingSave()})
  const snapshot = () => shell.evaluate((el:any)=>{
    const page=el.project.pages[el.loadedPage], shapes=page.schema.objects[0].payload.shapes
    return {heating:shapes.filter((s:any)=>s.heating?.automatic),tablePages:Object.entries(el.project.pages).filter(([,p]:any)=>p.heatingScheduleOf===el.loadedPage), recovery:el.project.recovery?.length??0}
  })
  const original=await snapshot()
  const manifold=original.heating.find((s:any)=>s.heating.kind==='manifold')
  expect(manifold.heating.audit.errors).toBe(0)
  // Use a real previously validated proposal and mark its coverage incomplete,
  // isolating the document-commit protection from the geometry solver.
  const candidate=structuredClone(original.heating)
  const owner=candidate.find((s:any)=>s.heating.kind==='manifold')
  owner.heating.coverage.rooms[0].gapM2=5
  owner.heating.coverage.rooms[0].coveredM2=owner.heating.coverage.rooms[0].eligibleM2-5
  const scheduleShapes=original.tablePages.flatMap(([,p]:any)=>p.schema.objects[0].payload.shapes)
  const result={shapes:[...candidate,...scheduleShapes],rows:manifold.heating.rows,wallCrossings:0,tableOnSeparatePage:scheduleShapes.length>0}
  const incomplete={...result,shapes:result.shapes.filter((shape:any)=>shape.heating?.pipeRole!=='return')}
  await page.route('**/heating-planner-worker.js', route => route.fulfill({ contentType:'text/javascript',body:`onmessage = () => postMessage({type:'result',result:${JSON.stringify(incomplete)}})` }))
  await start()
  await expect(app.locator('.heating-planner-error')).toContainText('did not return a complete, verified circuit layout')
  await app.evaluate(async (element:any)=>{await element.flushPendingSave()})
  expect(await snapshot()).toEqual(original)
  await page.unroute('**/heating-planner-worker.js')
  await page.route('**/heating-planner-worker.js', route => route.fulfill({ contentType:'text/javascript',body:`onmessage = () => postMessage({type:'result',result:${JSON.stringify(result)}})` }))
  await start()
  const dialog=page.locator('input-form-dialog')
  await expect(dialog.getByText('Replace existing heating plan with a draft?',{exact:true})).toBeVisible()
  await expect(dialog).toContainText('5.00 m²')
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(app.locator('.heating-planner-error')).toContainText('existing heating plan was kept')
  await app.evaluate(async (element:any)=>{await element.flushPendingSave()})
  expect(await snapshot()).toEqual(original)

  // Opting in is different: snapshot the complete previous project first.
  await app.getByRole('button',{name:'Try again',exact:true}).click()
  await expect(dialog.getByText('Replace existing heating plan with a draft?',{exact:true})).toBeVisible()
  await dialog.getByRole('button',{name:'Apply draft',exact:true}).click()
  await expect(app.locator('.heating-planner-notice')).toContainText('Incomplete floor coverage:')
  await app.evaluate(async (element:any)=>{await element.flushPendingSave()})
  const updated=await snapshot()
  expect(updated.recovery).toBeGreaterThan(original.recovery)
  const savedPrevious=await shell.evaluate((el:any)=>el.project.recovery[0].project.pages[el.loadedPage].schema.objects[0].payload.shapes.filter((s:any)=>s.heating?.automatic))
  expect(savedPrevious).toEqual(original.heating)
})
