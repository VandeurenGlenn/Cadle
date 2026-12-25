import {expect,test} from '@playwright/test'
test.use({serviceWorkers:'block',viewport:{width:1500,height:1050}})

test('a failed Autoplan save cannot commit new pipe geometry without its schedule; retry is atomic',async({page})=>{
  const corners=[{x:400,y:400},{x:800,y:400},{x:800,y:720},{x:400,y:720}]
  const shapes=[...corners.map((start,i)=>({kind:'wall',id:`w${i}`,start,end:corners[(i+1)%4]})),{kind:'door',id:'door',start:{x:560,y:400},end:{x:640,y:400}}]
  const state={version:2,paperLayoutVersion:1,drawingScale:100,paperPreset:'a4-landscape',worldWidth:2376,worldHeight:1680,printMargin:10,selectedId:null,shapes}
  await page.goto('/?fixture=priority-suite#!/projects')
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  const app=page.locator('cadle-app:not([read-only])'),shell=page.locator('app-shell')
  const pageKey='00000000-0000-4000-8000-000000000102'
  await shell.evaluate(async(el:any,key)=>el.loadPage(key),pageKey)
  await app.locator('input[accept="application/json"]').setInputFiles({name:'atomic-plan.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(state))})
  await expect(app.locator('[data-shape-id="w0"]')).toBeAttached()
  const start=async()=>{
    await app.evaluate((el:any)=>el.startAutomaticHeatingPlan({diameterMm:16,spacingMm:100,capacity:4,allowWallPassages:false}))
    const p=await app.locator('.world').evaluate((world:SVGGElement)=>{const s=new DOMPoint(180,280).matrixTransform(world.getScreenCTM()!);return{x:s.x,y:s.y}})
    await page.mouse.click(p.x,p.y)
  }
  await start();await expect(app.locator('.heating-manifold')).toHaveCount(1,{timeout:30000})
  await app.evaluate(async(el:any)=>el.flushPendingSave())
  const original=await shell.evaluate((el:any)=>({project:el.project,key:el.projectKey}))
  const active=original.project.pages[pageKey].schema.objects[0].payload.shapes
  const tablePages=Object.entries(original.project.pages).filter(([,p]:any)=>p.heatingScheduleOf===pageKey).flatMap(([,p]:any)=>p.schema.objects[0].payload.shapes)
  const candidate=structuredClone([...active.filter((s:any)=>s.heating?.automatic||s.heating?.kind==='table'||s.generationKey?.startsWith('heating-penetration:')),...tablePages])
  const manifold=candidate.find((s:any)=>s.heating?.kind==='manifold'),table=candidate.find((s:any)=>s.heating?.kind==='table')
  expect(manifold).toBeTruthy();expect(table).toBeTruthy()
  manifold.heating.name='ATOMIC_NEW_MANIFOLD';table.heating.name='ATOMIC_NEW_SCHEDULE'
  const result={shapes:candidate,rows:manifold.heating.rows,wallCrossings:0,tableOnSeparatePage:true}
  await page.route('**/heating-planner-worker.js',route=>route.fulfill({contentType:'text/javascript',body:`onmessage = () => postMessage({type:'result',result:${JSON.stringify(result)}})`}))
  // Reject the exact full-project write with both new markers, after leaving
  // recovery-point writes and any intermediate write untouched.
  await page.evaluate(()=>{
    const proto=FileSystemWritableFileStream.prototype, write=proto.write
    ;(window as any).__restoreAtomicWrite=()=>{proto.write=write}
    proto.write=async function(data:any){
      const text=typeof data==='string'?data:ArrayBuffer.isView(data)||data instanceof ArrayBuffer?new TextDecoder().decode(data):''
      if(text.includes('ATOMIC_NEW_MANIFOLD')&&text.includes('ATOMIC_NEW_SCHEDULE')){
        await this.abort();throw new Error('injected final Autoplan write failure')
      }
      return write.call(this,data)
    }
  })
  await start()
  const status=page.locator('[data-save-state]')
  await expect(status).toHaveAttribute('data-save-state','error')
  const stored=()=>page.evaluate(async key=>{
    const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('project-data')
    return JSON.parse(await(await(await dir.getFileHandle(key)).getFile()).text())
  },original.key)
  const failed=await stored()
  expect(JSON.stringify(failed.pages[pageKey]).includes('ATOMIC_NEW_MANIFOLD')).toBe(false)
  expect(JSON.stringify(failed.pages).includes('ATOMIC_NEW_SCHEDULE')).toBe(false)
  expect(failed.recovery?.length).toBeGreaterThan(original.project.recovery?.length??0)
  await page.evaluate(()=>{(window as any).__restoreAtomicWrite()})
  await page.locator('status-bar').getByRole('button',{name:'Try again',exact:true}).click()
  await expect(status).toHaveAttribute('data-save-state','saved')
  const saved=await stored()
  expect(JSON.stringify(saved.pages[pageKey])).toContain('ATOMIC_NEW_MANIFOLD')
  expect(JSON.stringify(Object.values(saved.pages).filter((p:any)=>p.heatingScheduleOf===pageKey))).toContain('ATOMIC_NEW_SCHEDULE')
  expect(JSON.stringify(saved.recovery[0].project.pages[pageKey])).not.toContain('ATOMIC_NEW_MANIFOLD')
  await app.evaluate((element:any)=>element.undo())
  await app.evaluate((element:any)=>element.flushPendingSave())
  const undone=await stored()
  expect(JSON.stringify(undone.pages).includes('ATOMIC_NEW_MANIFOLD')).toBe(false)
  expect(JSON.stringify(undone.pages).includes('ATOMIC_NEW_SCHEDULE')).toBe(false)
  await app.evaluate((element:any)=>element.redo())
  await app.evaluate((element:any)=>element.flushPendingSave())
  const redone=await stored()
  expect(JSON.stringify(redone.pages[pageKey])).toContain('ATOMIC_NEW_MANIFOLD')
  expect(JSON.stringify(Object.values(redone.pages).filter((p:any)=>p.heatingScheduleOf===pageKey))).toContain('ATOMIC_NEW_SCHEDULE')
  await page.reload()
  await page.locator('projects-field custom-list-item[data-name="Cadle Visual Test"]').click()
  await shell.evaluate(async(el:any,key)=>el.loadPage(key),pageKey)
  await expect(app.locator('.heating-manifold')).toHaveCount(1)
  await expect(app.locator('.heating-manifold')).toContainText('ATOMIC_NEW_MANIFOLD')
})
