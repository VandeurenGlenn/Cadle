import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import { sanitaryClearance, sanitaryMaterialPreview, sanitaryPlan, waterMarkup, waterNode } from '../src/editor/sanitary.ts'
import { sanitizeShapes } from '../src/editor/model/model.ts'
import { drawingUnitsForMetres, rescaleGroundPlan } from '../src/editor/layout/drawing-scale.ts'
import { createNativeSelectionChangedPayload } from '../src/editor/interaction/selection-payload.ts'
import { updateSelectionProperties } from '../src/editor/interaction/selection-properties.ts'
import { analyzeCircuits } from '../src/editor/circuit-analysis.ts'
import { electricalMaterials } from '../src/editor/electrical-keepit.ts'
import { keepitSession } from '../src/data/keepit.ts'
import type { Shape } from '../src/editor/model/types.ts'

const corners=[{x:0,y:0},{x:640,y:0},{x:640,y:400},{x:0,y:400}]
const scene:Shape[]=corners.map((start,i)=>({kind:'wall',id:'w'+i,start,end:corners[(i+1)%4]}))
scene.push({kind:'wall',id:'divider',start:{x:320,y:0},end:{x:320,y:400}},
  waterNode('cold',{x:80,y:80},'c'),waterNode('hot',{x:180,y:80},'h'),waterNode('shower',{x:560,y:80},'s'))
const door:Shape={kind:'door',id:'d',start:{x:320,y:220},end:{x:320,y:300},wallId:'divider'}
const id=()=>crypto.randomUUID()

test('shower is 90 × 120 cm at either plan scale and resizes independently around its outlet', () => {
  for (const scale of [50, 100] as const) {
    const units = (m:number) => drawingUnitsForMetres(m, scale)
    const shower = waterNode('shower', {x:400,y:400}, 'shower', scale)
    const selection = {selectedIds:new Set([shower.id]),selectedId:shower.id,groupedSelection:false}
    const describe = (shape:Shape, drawingScale:number=scale) => createNativeSelectionChangedPayload(shape, 1, {drawingScale}).shape!
    assert.equal(describe(shower).kind, 'shower')
    assert.ok(Math.abs(describe(shower).dimensions!.width!-units(.9))<1e-9)
    assert.ok(Math.abs(describe(shower).dimensions!.height!-units(1.2))<1e-9)
    const [wider] = updateSelectionProperties([shower], {width:units(1)}, selection)!
    const [resized] = updateSelectionProperties([wider], {height:units(1.4)}, selection)!
    const [reopened] = sanitizeShapes(JSON.parse(JSON.stringify([resized])))
    assert.ok(reopened.kind==='rect' && reopened.sanitary==='shower')
    assert.deepEqual({x:(reopened.start.x+reopened.end.x)/2,y:(reopened.start.y+reopened.end.y)/2},{x:400,y:400})
    assert.ok(Math.abs(describe(reopened).dimensions!.width!-units(1))<1e-9)
    assert.ok(Math.abs(describe(reopened).dimensions!.height!-units(1.4))<1e-9)
    assert.ok(waterMarkup(reopened, false, false).includes(`width="${reopened.end.x-reopened.start.x}" height="${reopened.end.y-reopened.start.y}"`))
    const otherScale = scale===50 ? 100 : 50
    const [rescaled] = rescaleGroundPlan([reopened], scale, otherScale)
    assert.ok(Math.abs(describe(rescaled, otherScale).dimensions!.height!-drawingUnitsForMetres(1.4,otherScale))<1e-9)
  }
})

test('sanitary clearance catches touching and crossing centre-lines',()=>{
  const line=(groupId:string,x:number,y:number,ex:number,ey:number)=>({
    kind:'line' as const,id:groupId,groupId,start:{x,y},end:{x:ex,y:ey}
  })

  const base=line('a',0,0,20,0)
  assert.equal(sanitaryClearance([base,line('b',0,4,20,4)],100),50)
  assert.equal(sanitaryClearance([base,line('b',10,0,30,0)],100),0)
  assert.equal(sanitaryClearance([base,line('b',10,-2,10,2)],100),0)
})

test('preliminary materials count visible fixtures by supply without needing routes',()=>{
  const nodes:Shape[] = [
    waterNode('cold',{x:0,y:0},'cold'), waterNode('hot',{x:0,y:0},'hot'),
    waterNode('basin',{x:0,y:0},'basin'), waterNode('toilet',{x:0,y:0},'toilet'),
    waterNode('rainWasher',{x:0,y:0},'rain'), waterNode('passage',{x:0,y:0},'passage'),
    {...waterNode('shower',{x:0,y:0},'hidden'),hidden:true}
  ]
  assert.deepEqual(sanitaryMaterialPreview(nodes), {cold:2, hot:1, rain:1})
})

test('Cadle house: five parallel bathroom pipes use the marked wall, with R100 bends',()=>{
  const {shapes}=JSON.parse(readFileSync(new URL('./fixtures/heating-cadle-project.json',import.meta.url),'utf8')) as {shapes:Shape[]}
  const points=[['cold',712,584],['hot',800,584],['sink',712,456],['shower',728,680],['basin',688,800],
    ['toilet',816,872],['washer',648,584],['passage',744,624]] as const
  const plan=sanitaryPlan([...shapes,...points.map(([f,x,y])=>waterNode(f,{x,y},id()))],100,0,id)
  assert.equal(plan.paths.length,8)
  assert.equal(plan.paths.filter(p=>p.passage).length,5)
  assert.ok(plan.paths.every(p=>p.minRadius>=100-1e-6))
  const through=plan.lines.filter(s=>Math.min(s.start.y,s.end.y)<=624 && Math.max(s.start.y,s.end.y)>624 &&
    s.start.x>=728 && s.start.x<=760)
  assert.equal(through.length,5)
  assert.ok(through.every(s=>s.start.x===s.end.x))
  const lanes=through.map(s=>s.start.x).sort((a,b)=>a-b)
  assert.ok(lanes.slice(1).every((x,i)=>x-lanes[i]===4))
  const approach = plan.lines.filter(s=>[s.start,s.end].every(p=>p.x>=620 && p.x<=868 && p.y>=545 && p.y<=624))
  const turn = (a:{x:number;y:number},b:typeof a,c:typeof a)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
  for (const [i,a] of approach.entries()) for(const b of approach.slice(i+1)) {
    if(a.groupId===b.groupId) continue
    const intersects=turn(a.start,a.end,b.start)*turn(a.start,a.end,b.end)<-1e-8 &&
      turn(b.start,b.end,a.start)*turn(b.start,b.end,a.end)<-1e-8
    assert.ok(!intersects,'collector approaches must not cross')
  }
})

test('no wall shortcut, no substitution of cold water for a missing hot manifold',()=>{
  assert.throws(()=>sanitaryPlan(scene,100,0,id),/no free path/)
  assert.throws(()=>sanitaryPlan([...scene.filter(s=>s.id!=='h'),door],100,0,id),/Hot manifold/)
})
test('paired routes cross through the door, survive saving, and count individual rolls and extra length',()=>{
  const plan=sanitaryPlan([...scene,door],100,1,id)
  assert.deepEqual(plan.items.filter(p=>!p.optional).map(p=>p.articleNumber),['164104','164107'])
  assert.deepEqual(plan.items.filter(p=>p.optional).map(p=>[p.articleNumber,p.quantity]),[['162734',2],['162737',1],['162738',1],['162506',2],['164131',2],['164176',2]])
  assert.ok(plan.review.some(line=>line.includes('164131') && line.includes('press jaw clearance')))
  assert.ok(!plan.items.some(p=>p.articleNumber==='57159'))
  assert.equal(plan.paths.length,2)
  assert.ok(plan.paths.every(p=>p.cut>=p.length+1 && p.cut<p.length+1.011))
  const crossings=plan.lines.filter(s=>Math.min(s.start.x,s.end.x)<320 && Math.max(s.start.x,s.end.x)>=320)
  assert.equal(crossings.length,2)
  assert.ok(crossings.every(s=>s.start.y>220 && s.start.y<300))
  const saved=sanitizeShapes([...scene,...plan.lines])
  assert.equal(saved.filter(s=>s.kind==='line' && s.waterPipe).length,plan.lines.length)
  assert.equal(saved.filter(s=>s.kind==='rect' && s.sanitary).length,3)
})
test('rainwater stays separate and is not sold as cold drinking water pipe',()=>{
  const plan=sanitaryPlan([...scene.slice(0,4),waterNode('rain',{x:80,y:80},'r'),waterNode('rainTap',{x:560,y:80},'t')],100,0,id)
  assert.equal(plan.items.filter(p=>!p.optional).length,0)
  assert.ok(plan.paths[0].water==='rain')
})
test('Alelek counts two outlets but only one shared breaker; ambiguous products stay out',()=>{
  const sockets:Shape[]=['B1','B2','B3'].map((bindingId,i)=>({
    id:bindingId,kind:'symbol',name:'Wall outlet',path:'symbols/Socket outlets/Electrical wall outlet.svg',
    position:{x:i*100,y:50},scale:1,bindingId,electrical:{role:'load',oneWireEligible:true,circuitType:'sockets',
      manufacturer:'Niko',productReference:i===2?undefined:'170-33105'}
  }))
  const result=electricalMaterials(analyzeCircuits(sockets,undefined,{B:{manufacturer:'Schneider Electric',productSeries:'Resi9',
    productReference:'R9F64216',breakerCurrentA:16,breakerCurve:'C',poles:2,phaseConfiguration:'single-phase'}}))
  assert.deepEqual(result.items.filter(i=>!i.optional).map(i=>[i.articleNumber,i.quantity]),[['NIK17033105',2],['SHNR9F64216',1]])
  assert.deepEqual(result.items.filter(i=>i.optional).map(i=>[i.articleNumber,i.quantity]),[['HEL7502',2],['NIK10176100',2]])
  assert.equal(result.review.length,1)
})

test('only complete XVB Cca estimates are mapped, per metre and rounded once',()=>{
  const base={boardId:'main',id:'A',cable:'3G2.5 mm² XVB Cca',metres:4.25,verticalMetres:0,complete:true,notes:[]}
  const result=electricalMaterials(analyzeCircuits([]),[base,{...base,id:'B'},{...base,id:'C',complete:false},
    {...base,id:'D',cable:'3G2.5 mm² XVB Eca'}])
  assert.equal(result.items.length,1)
  assert.equal(result.items[0].articleNumber,'KABXVB3G2,5-100-NEXANS-CPR')
  assert.equal(result.items[0].quantity,9)
  assert.equal(result.items[0].metres,true)
  assert.equal(result.review.length,2)
})

test('Keepit handles fractional existing metres and skips unchecked accessories',async ctx=>{
  const cable={articleNumber:'c',productNumber:'c',name:'XVB',metres:true,quantity:9,optional:true,source:'alelek' as const}
  const box={articleNumber:'b',productNumber:'b',name:'Box',quantity:1,optional:true,source:'alelek' as const}
  const job={name:'Demo',updatedAt:'test',materials:[{articleNumber:'c',quantity:2.5,unit:'m'}]}
  let written:any
  let unit='Meter'
  ctx.mock.method(globalThis,'fetch',async (url:string,options:RequestInit)=>{
    if(options.method==='PATCH'){
      written=JSON.parse(String(options.body))
      return Response.json({...job,materials:written.materials})
    }
    if(url.endsWith('/job/test')) return Response.json(job)
    const item=url.endsWith('search=c')?cable:box
    return Response.json({products:[{...item,price:1,unit:item===box?'Stuk(s)':unit}]})
  })
  const session=keepitSession('mock')
  const preview=await session.preview('test',[cable,box])
  await preview.save(new Set(['c']))
  assert.equal(written.materials.length,2)
  assert.equal(written.materials[1].quantity,6.5)
  unit='Stuk(s)'
  await assert.rejects(session.preview('test',[cable]),/unit/)
})
