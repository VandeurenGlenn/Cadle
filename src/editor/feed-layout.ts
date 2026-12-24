import type { LineShape, Point, RectShape, Shape } from './model/types.js'
import { createHeatingPipe, heatingPipeData } from './heating-pipe.js'
import { heatingPipeGeometry } from './heating-geometry.js'
import { drawingLengthMetres } from './layout/drawing-scale.js'
import type { Item } from '../data/keepit.js'

export const feedKinds = ['cold','hot','supply','return'] as const
export type FeedKind = typeof feedKinds[number]
export const feedLabels = {cold:'Watermeter → KW',hot:'Boiler → WW',supply:'Warmtepomp → VV aanvoer',return:'VV retour → warmtepomp'}
const colours = {cold:'#064286',hot:'#97162e',supply:'#ad5100',return:'#006c60'}

export function feedTarget(shapes: readonly Shape[], kind:FeedKind):Point | undefined {
  const targets=shapes.filter((s):s is RectShape => s.kind==='rect' && !s.hidden &&
    (kind==='cold'||kind==='hot'?s.sanitary===kind:s.heating?.kind==='manifold'))
  if(targets.length!==1) return
  const [s]=targets
  const y=(s.start.y+s.end.y)/2
  const offset=kind==='supply'?-6:kind==='return'?10:0
  return {x:Math.min(s.start.x,s.end.x),y:y+offset}
}

export function makeFeed(kind:FeedKind, points:Point[], riseM:number, scale:number, id:string) {
  if(points.length<2 || !Number.isFinite(riseM) || riseM<0 || riseM>100) throw new Error('Controleer route en hoogteverschil.')
  if(points.some((p,i)=>i>0 && (p.x===points[i-1].x)===(p.y===points[i-1].y))) throw new Error('Gebruik horizontale en verticale rechte stukken.')
  // R130 is a layout allowance for Ø26, not a product-specific bending approval.
  const geo=heatingPipeGeometry(createHeatingPipe(id,points,{...heatingPipeData(scale),automatic:true,bendRadiusMm:130}))
  if(geo.bends.some(b=>b.radiusMm<130-1e-6)) throw new Error('Onvoldoende rechte lengte voor R130.')
  const horizontal=drawingLengthMetres(geo.length,scale)
  const lines:LineShape[]=geo.pieces.map(({a,b},i)=>({id:id+'-'+i,kind:'line',groupId:id,feedKind:kind,feedRiseM:riseM,
    start:a,end:b,stroke:colours[kind],strokeWidth:3.4}))
  return {lines,horizontal,riseM,total:horizontal+riseM}
}

export function feedSchedule(shapes:readonly Shape[],scale:number) {
  const entries = feedKinds.flatMap(kind=>{
    const lines=shapes.filter((s):s is LineShape=>s.kind==='line' && s.feedKind===kind)
    if(!lines.length)return []
    const horizontal=lines.reduce((n,l)=>n+drawingLengthMetres(Math.hypot(l.end.x-l.start.x,l.end.y-l.start.y),scale),0)
    const riseM=lines[0].feedRiseM??0
    return [{kind,horizontal,riseM,total:horizontal+riseM}]
  })
  const rolls:Item[]=[]
  for(const warm of [false,true]) {
    const used:number[]=[]
    for (const e of entries.filter(e=>(e.kind==='hot'||e.kind==='supply')===warm)) {
      if(e.total>50) continue // do not assume hidden couplings for a run longer than the roll
      const i=used.findIndex(n=>n+e.total<=50)
      if(i<0) used.push(e.total)
      else used[i]+=e.total
    }
    if(used.length) rolls.push({articleNumber:warm?'164116':'164112',productNumber:warm?'9MR04263050FR':'9MR04263050FB',
      quantity:used.length,name:'Desco Alupex 26×3 · 10 mm isolatie · 50 m · '+(warm?'rood':'blauw')})
  }
  return {entries,rolls}
}
