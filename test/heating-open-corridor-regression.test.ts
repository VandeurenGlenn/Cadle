import assert from 'node:assert/strict'
import test from 'node:test'
import { generateAutomaticHeatingPlan } from '../src/editor/automatic-heating-plan.ts'
import { heatingPipeGeometry } from '../src/editor/heating-geometry.ts'
import type { Shape } from '../src/editor/model/types.ts'

test('two unobstructed labelled rooms with centred narrow inlets and 200 mm pitch get complete collision-free spirals', () => {
  const scene: Shape[] = [400,720].flatMap((x,room)=>{
    const corners=[{x,y:400},{x:x+320,y:400},{x:x+320,y:720},{x,y:720}]
    return corners.map((start,i)=>({kind:'wall' as const,id:`wall-${room}-${i}`,start,end:corners[(i+1)%4]}))
  })
  scene.unshift({id:'opening',kind:'door',start:{x:720,y:520},end:{x:720,y:600},wallId:'wall-0-1'})
  scene.push({id:'living',kind:'text',text:'R01\nZitruimte',position:{x:500,y:500},roomLabel:{id:'R01',name:'Zitruimte'}},
    {id:'kitchen',kind:'text',text:'R02\nKeuken',position:{x:850,y:500},roomLabel:{id:'R02',name:'Keuken'}})
  const original=structuredClone(scene);let id=0
  const result=generateAutomaticHeatingPlan(scene,{x:180,y:280},{diameterMm:16,spacingMm:200,edgeMm:120,capacity:12,
    connectionMode:'ports',manifoldSide:'auto',allowWallPassages:true,autoHeatHall:true,heatSourceRoom:false},100,
    ()=>`shelf-${++id}`,{x:80,y:80,width:2216,height:1384},0,0,{routes:600,deadline:Date.now()+10000})
  const owner=result.shapes.find(s=>s.heating?.kind==='manifold')!.heating!
  assert.equal(result.rows.length,2)
  assert.deepEqual(new Set(result.rows.map(row=>row.room)),new Set(['R01 – Zitruimte','R02 – Keuken']))
  assert.equal(owner.audit!.errors,0)
  assert.ok(owner.coverage!.rooms.every(room=>room.gapM2<=Math.max(.05,.02*room.eligibleM2)))
  assert.ok(result.rows.every(row=>row.cutM!<=100.05))
  assert.equal(result.wallCrossings,2)
  for(const row of result.rows){
    const pipes=result.shapes.filter(shape=>shape.heating?.circuitId===row.id)
    assert.deepEqual(pipes.map(p=>p.heating!.pipeRole).sort(),['loop','return','supply'])
    assert.ok(pipes.every(p=>heatingPipeGeometry(p).bends.every(b=>b.radiusMm>=79.9)))
  }
  assert.deepEqual(scene,original)
})
