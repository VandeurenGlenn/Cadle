import type { Shape, Point, RectShape, LineShape } from './model/types.js'
import { buildHeatingGrid, routeHeating, simplifyHeatingPath, heatingPathPoints, segmentDistance } from './heating-routing.js'
import { drawingLengthMetres, drawingUnitsForMetres } from './layout/drawing-scale.js'
import { createHeatingPipe, heatingPipeData } from './heating-pipe.js'
import { heatingPipeGeometry } from './heating-geometry.js'
import { escapeHtml } from './model/model.js'
import type { Item } from '../data/keepit.js'
import { uiText as t } from '../preferences/language.js'

export const waterTypes = ['cold','hot','rain'] as const
type Water = typeof waterTypes[number]
const colours = { cold:'#126bca', hot:'#d93828', rain:'#008460' }
import { fixtures, type Fixture } from './sanitary-fixtures.js'
import { sanitaryIcons } from './sanitary-icons.js'
export const fixtureName = (f:Fixture) => t(fixtures[f][0],fixtures[f][1])
const supplies = (f:Fixture):Water[] => f.startsWith('rain') ? ['rain'] : ['toilet','washer','tap'].includes(f) ? ['cold'] : ['cold','hot']
const manifold = (f:Fixture):f is Water => waterTypes.some(w => w === f)
const center = (s:RectShape) => ({x:(s.start.x+s.end.x)/2,y:(s.start.y+s.end.y)/2})
export function sanitaryClearance(lines: readonly LineShape[], scale: number, hotOffsetMm = 0) {
  let minimum = Infinity
  const cross = (a:Point,b:Point,c:Point)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
  for (let i=0;i<lines.length;i++) {
    const a=lines[i]
    for(let j=i+1;j<lines.length;j++){
      const b=lines[j]
      if(a.groupId===b.groupId) continue
      const crosses=cross(a.start,a.end,b.start)*cross(a.start,a.end,b.end)<-1e-10 &&
        cross(b.start,b.end,a.start)*cross(b.start,b.end,a.end)<-1e-10
      const planMm=crosses?0:drawingLengthMetres(Math.min(segmentDistance(a.start,b.start,b.end),segmentDistance(a.end,b.start,b.end),
        segmentDistance(b.start,a.start,a.end),segmentDistance(b.end,a.start,a.end)),scale)*1000
      const depth = a.waterPipe && b.waterPipe && (a.waterPipe==='hot')!==(b.waterPipe==='hot') ? hotOffsetMm : 0
      minimum=Math.min(minimum,Math.hypot(planMm,depth))
      if(minimum===0) return 0
    }
  }
  return minimum
}
const sanitaryIcon = (f:Fixture) => ({
  basin:'sink', sink:'sink', shower:'shower', bath:'bathtub', toilet:'toilet',
  rainToilet:'toilet', washer:'washing machine', rainWasher:'washing machine'
} as Partial<Record<Fixture,string>>)[f]
export function waterNode(f:Fixture,p:Point,id:string):RectShape {
  const w = manifold(f) ? 32 : 20
  const h = sanitaryIcon(f) ? 19 : 11
  return { kind:'rect', id, sanitary:f, heatingObstacle:false, start:{x:p.x-w,y:p.y-h}, end:{x:p.x+w,y:p.y+h} }
}
export function waterMarkup(s:RectShape, selected:boolean, mono:boolean) {
  const f = s.sanitary!, p = center(s), width = Math.abs(s.end.x-s.start.x)
  if (f==='passage') return `<g class="shape water-passage" data-shape-id="${escapeHtml(s.id)}" data-selected="${selected}"><title>${fixtureName(f)}</title><rect x="${p.x-10}" y="${p.y-6}" width="20" height="12" rx="3" fill="transparent" stroke="${mono?'black':'#bc7900'}" stroke-dasharray="3 2"/></g>`
  const colour = mono ? '#111' : manifold(f) ? colours[f] : colours[supplies(f)[0]]
  const icon = sanitaryIcons[sanitaryIcon(f) ?? '']
  if (icon) return `<g class="shape water-node water-fixture" data-shape-id="${escapeHtml(s.id)}" data-selected="${selected}" transform="translate(${p.x} ${p.y})">
    <title>${escapeHtml(fixtureName(f))}</title><rect x="-20" y="-19" width="40" height="38" rx="4" fill="white" stroke="${colour}" stroke-width="${selected?3:1.2}"/>
    <svg x="-19" y="-18" width="38" height="36" viewBox="0 0 100 100" color="#151515" aria-hidden="true">${icon}</svg></g>`
  return `<g class="shape water-node" data-shape-id="${escapeHtml(s.id)}" data-selected="${selected}" transform="translate(${p.x} ${p.y})">
    <title>${escapeHtml(fixtureName(f))}</title><rect x="${-width/2}" y="-11" width="${width}" height="22" rx="5" stroke="${colour}" stroke-width="${selected?4:2}" fill="white"/>
    <text text-anchor="middle" y="4" fill="${colour}" font-family="Arial" font-size="12" font-weight="bold">${fixtures[f][2]}</text>
    ${!manifold(f) && supplies(f).length===2 ? `<circle cx="12" cy="0" r="3" fill="${mono?'black':colours.hot}"/>` : ''}</g>`
}

export function sanitaryPlan(scene:readonly Shape[], scale:number, extraM:number, nextId:()=>string, hotOffsetMm=0) {
  if (!Number.isFinite(extraM) || extraM < 0 || extraM > 50 || ![50,100].includes(scale)) throw new Error(t('Check scale and allowance.','Controleer schaal en toeslag.'))
  const nodes = scene.filter((s):s is RectShape & {sanitary:Fixture} => s.kind==='rect' && !!s.sanitary && !s.hidden)
  const taps = nodes.filter(n=>!manifold(n.sanitary) && n.sanitary!=='passage')
  if (!taps.length) throw new Error(t('Place outlets first.','Plaats eerst tappunten.'))
  const runs = taps.flatMap(tap=>supplies(tap.sanitary).map((water,i)=>{
    const sources = nodes.filter(n=>n.sanitary===water)
    if (sources.length!==1) throw new Error(t('Place exactly one: ','Plaats precies één: ')+fixtureName(water))
    const source=sources[0], a=center(source), b=center(tap)
    return {water,source,tap,a,b:{...b,x:b.x+(supplies(tap.sanitary).length===2?(i?4:-4):0)},distance:Math.hypot(a.x-b.x,a.y-b.y)}
  })).sort((a,b)=>b.distance-a.distance)
  const grid=buildHeatingGrid(scene.filter(s=>!(s.kind==='rect' && s.sanitary) && !(s.kind==='line' && s.waterPipe)),scale,100,runs[0].a,undefined,{includeClosedRooms:true})
  const slots = new Set<number>()
  const crossings:{p:Point; horizontal:boolean; before:number; after:number}[]=[]
  for (const marker of nodes.filter(n=>n.sanitary==='passage')) {
    const p=center(marker)
    const walls=scene.filter((s):s is LineShape=>s.kind==='wall' && !s.hidden)
    const wall=walls.find(w=>segmentDistance(p,w.start,w.end)<=grid.step*2.1)
    if(!wall) throw new Error(t('Place the pipe crossing on a wall.', 'Plaats de buisdoorvoer op een muur.'))
    const dx=wall.end.x-wall.start.x,dy=wall.end.y-wall.start.y,len=Math.hypot(dx,dy)
    if (!len) throw new Error(fixtureName('passage'))
    const horizontal=Math.abs(dx)>Math.abs(dy)
    const mid=horizontal ? {...p,y:wall.start.y} : {...p,x:wall.start.x}
    const side=(sign:number)=>grid.room[grid.index({x:mid.x+(horizontal?0:sign*grid.step*5),y:mid.y+(horizontal?sign*grid.step*5:0)})]
    if((dx && dy) || !(side(-1)>0 && side(1)>0)) throw new Error(t('Choose a straight interior wall.','Kies een rechte binnenmuur.'))
    crossings.push({p:mid,horizontal,before:side(-1),after:side(1)})
    const half=drawingUnitsForMetres(.20,scale)
    for(let i=0;i<grid.wall.length;i++){
      if(!grid.wall[i] || grid.door[i]) continue
      const q=grid.point(i)
      if(Math.abs((q.x-p.x)*dx+(q.y-p.y)*dy)>half*len ||
        segmentDistance(q,wall.start,wall.end)>(wall.strokeWidth??6)/2+grid.step ||
        walls.some(w=>w!==wall && segmentDistance(q,w.start,w.end)<=(w.strokeWidth??6)/2+grid.step)) continue
      slots.add(i)
      grid.door[i]=1
    }
  }
  const penalty=new Float32Array(grid.room.length).fill(.32)
  for(let i=0;i<grid.room.length;i++) {
    if(grid.room[i]<=0 && !grid.door[i]) grid.obstacle[i]=1
    if(grid.wall[i]) for(const dir of [1,-1,grid.width,-grid.width]) for(let d=1;d<=8;d++) penalty[i+d*dir]=0
  }
  const lines:LineShape[]=[]
  const occupiedByPlane = [new Set<number>(),new Set<number>()]
  const ports=new Set<number>()
  const nodeCells=nodes.filter(n=>n.sanitary!=='passage').map(node=>{
    const mid=center(node), half=Math.abs(node.end.x-node.start.x)/2
    const cells:number[]=[]
    for(let x=-half-grid.step;x<=half+grid.step;x+=grid.step)
      for(let y=-Math.abs(node.end.y-node.start.y)/2-grid.step;y<=Math.abs(node.end.y-node.start.y)/2+grid.step;y+=grid.step) {
        const index=grid.index({x:mid.x+x,y:mid.y+y})
        if(index>=0) cells.push(index)
      }
    return {node,cells}
  })
  const jobs=runs.map(run=>{
    const {water,source,b}=run
    const bank=runs.filter(r=>r.water===water).sort((l,r)=>l.b.x-r.b.x || l.b.y-r.b.y)
    const port=bank.indexOf(run)+1
    const span=Math.min(48,Math.abs(source.end.x-source.start.x)*.85)
    const a={x:run.a.x+span*(port/(bank.length+1)-.5), y:run.a.y}
    const start=grid.index(a),end=grid.index(b)
    const crossing=crossings.find(c=>(c.before===grid.room[start] && c.after===grid.room[end]) || (c.after===grid.room[start] && c.before===grid.room[end]))
    return {...run,a,start,end,crossing,port}
  })
  const paths=[...jobs].sort((a,b)=>Number(!!b.crossing)-Number(!!a.crossing)).map(run=>{
    const {water,port,source,tap,a,b,start,end,crossing}=run
    const occupied=occupiedByPlane[hotOffsetMm && water==='hot'?1:0]
    const error=()=>new Error(fixtureName(water)+' → '+fixtureName(tap.sanitary)+t(': no free path. Check doors, walls and placement.',': geen vrije route. Controleer deuren, muren en plaatsing.'))
    if(start<0 || end<0 || start===end || grid.obstacle[start] || grid.obstacle[end]) throw error()
    if (ports.has(start) || ports.has(end)) throw error()
    ports.add(start)
    ports.add(end)
    const obstacles=grid.obstacle.slice()
    for(const {node,cells} of nodeCells) if(node!==source && node!==tap &&
      !(hotOffsetMm && manifold(node.sanitary) && (node.sanitary==='hot')!==(water==='hot'))) {
      for(const i of cells) obstacles[i]=1
    }
    for (const i of slots) obstacles[i]=1
    const domain={...grid,obstacle:obstacles}
    const direction=Math.abs(a.y-b.y)>Math.abs(a.x-b.x) ? Math.sign(b.y-a.y)*grid.width : Math.sign(b.x-a.x)
    const options={cellPenalty:penalty,radiusCells:8,startDirection:direction || undefined,endDirection:direction || undefined,continuousTurns:true}
    let path:number[]|null
    let guides:Point[]|undefined
    if(crossing) {
      const {p,horizontal,before}=crossing
      const axis=horizontal?'x':'y'
      // Keep each supply bank together on the collector side of the crossing.
      const peers=jobs.filter(j=>j.crossing===crossing)
        .sort((l,r)=>l.source===r.source ? l.b[axis]-r.b[axis] : l.a[axis]-r.a[axis])
      const stride=horizontal?grid.width:1
      const dir=grid.room[start]===before?stride:-stride
      const lane=grid.index(p)+(horizontal?1:grid.width)*Math.round((peers.indexOf(run)-(peers.length-1)/2)*2)
      const bridge=Array.from({length:9},(_,i)=>lane+(i-4)*dir)
      if(!slots.has(lane) || bridge.some(i=>slots.has(i)?grid.obstacle[i]:obstacles[i])) throw error()
      const directionOptions={radiusCells:8,cellPenalty:penalty,startDirection:dir,endDirection:dir,continuousTurns:true}
      const leg=(from:number,to:number,approach:boolean)=>{
        // Stagger the two turns of each lane so that neighbouring pipes
        // do not run on the same centreline as they fan in or out.
        const x=grid.point(from),y=grid.point(to)
        const normal=horizontal?'y':'x'
        const sign=Math.sign(y[normal]-x[normal])
        const side=Math.sign((approach?x:y)[axis]-(approach?y:x)[axis])
        const peersOnSide=peers.filter((j,i)=>{
          const laneOffset=Math.round((i-(peers.length-1)/2)*2)*grid.step
          return Math.sign((approach?j.a:j.b)[axis]-p[axis]-laneOffset)===side
        })
        const rank=peersOnSide.indexOf(run)
        const index=side<0 ? rank : peersOnSide.length-1-rank
        const offset=(4+index*(approach?2:4))*grid.step
        const depth=approach?y[normal]-sign*offset:x[normal]+sign*offset
        if(Math.abs(x[axis]-y[axis])>=grid.step*8 && (depth-x[normal])*sign>=grid.step*4 && (y[normal]-depth)*sign>=grid.step*4){
          const route=[from]
          for(const pt of [{...x,[normal]:depth},{...y,[normal]:depth},y]){
            const target=grid.index(pt)
            const delta=target-route.at(-1)!
            const step=Math.sign(delta)*(Math.abs(delta)>=grid.width?grid.width:1)
            if(target<0 || !step || delta%step) throw error()
            const origin=route.at(-1)!
            for(let n=1;n<=delta/step;n++) route.push(origin+n*step)
          }
          if(route.every(i=>!obstacles[i] && (approach || !occupied.has(i)))) return route
        }
        const clear=routeHeating(domain,from,to,{...directionOptions,occupied})
        const short=routeHeating(domain,from,to,directionOptions)
        if(hotOffsetMm && clear) return clear
        return approach ? clear && (!short || clear.length<=short.length*1.1) ? clear : short : clear ?? short
      }
      const first=leg(start,bridge[0],true),last=leg(bridge.at(-1)!,end,false)
      path=first && last ? [...first,...bridge.slice(1,-1),...last] : null
      if(first && last) guides=[...heatingPathPoints(grid,first),...heatingPathPoints(grid,last)]
    } else {
      const direct=routeHeating(domain,start,end,options)
      const free=routeHeating(domain,start,end,{...options,occupied})
      path=free && (!direct || free.length<=direct.length*1.15) ? free : direct ?? routeHeating(domain,start,end,{radiusCells:8,cellPenalty:penalty})
    }
    if(!path) throw error()
    const shared=path.some(i=>occupied.has(i))
    for(const i of path) {
      occupied.add(i)
      penalty[i]=8
      for(const d of [1,-1,grid.width,-grid.width]) if(!occupied.has(i+d)) penalty[i+d]=0
    }
    const points=simplifyHeatingPath(guides??heatingPathPoints(grid,path))
    const geometry=heatingPipeGeometry(createHeatingPipe('',points,{...heatingPipeData(scale),automatic:true,bendRadiusMm:100}))
    const groupId='water-'+nextId()
    const length=drawingLengthMetres(geometry.length,scale)
    for(const {a:start,b:end} of geometry.pieces){
      lines.push({kind:'line',id:nextId(),groupId,waterPipe:water,start,end,stroke:colours[water],strokeWidth:2})
    }
    const passage=path.some(i=>slots.has(i))
    const minRadius=Math.min(...geometry.bends.map(b=>b.radiusMm))
    if(minRadius<100-1e-6) throw error()
    return {water,port,name:fixtureName(tap.sanitary),length,cut:Math.ceil((length+extraM)*100-1e-8)/100,shared,passage,minRadius,points}
  })
  if(!Number.isFinite(hotOffsetMm) || hotOffsetMm<0 || hotOffsetMm>1000) throw new Error(t('Check the pipe layer depth.','Controleer de afstand tussen de leidingvlakken.'))
  const clearanceMm=sanitaryClearance(lines,scale,hotOffsetMm)
  const items:Item[]=[], review:string[]=[]
  if(hotOffsetMm) review.push(t('Warm behind cold: assumed separate pipe planes · ', 'Warm achter koud: aangenomen aparte leidingvlakken · ')+hotOffsetMm+
    t(' mm axis offset. Verify wall depth and vertical connections.',' mm tussen assen. Controleer beschikbare diepte en aansluitstukken in de hoogte.'))
  if(clearanceMm<32) review.push(t('Less than 32 mm centre-to-centre. Check route separation before installation.',
    'Minder dan 32 mm hart-op-hart. Pas de leidingafstand aan vóór uitvoering.'))
  const passages=paths.filter(p=>p.passage).length
  if(passages) {
    review.push(passages+t(' wall sleeves · budget one per line; confirm length and bore on site',' muurhulzen · raming één per leiding; lengte en binnendiameter opmeten'))
    review.push(t('Seal the sleeve openings as one wall detail. Confirm wall construction and required fire performance before selecting a system.',
      'Werk de afdichting van de hulzen uit als één wanddetail. Controleer wandopbouw en vereiste brandweerstand vóór productkeuze.'))
  }
  for(const water of waterTypes){
    const cuts=paths.filter(p=>p.water===water).map(p=>p.cut).sort((a,b)=>b-a)
    if(!cuts.length) continue
    review.push(fixtureName(water)+' · '+cuts.length+t(' outlets',' uitgangen'))
    if(water==='rain' || cuts[0]>100) {
      review.push(fixtureName(water)+' · '+cuts.reduce((a,b)=>a+b,0).toFixed(2)+' m '+t('pipe to select','buis te kiezen'))
      continue
    }
    const used:number[]=[]
    for(const cut of cuts){
      const index=used.findIndex(n=>n+cut<=50+1e-8)
      if(index<0) used.push(cut)
      else used[index]+=cut
    }
    if(used.some(n=>n>50)) {
      review.push(fixtureName(water)+t(' · verify a longer Desco Alupex roll', ' · langere Desco Alupex-rol te controleren'))
      continue
    }
    const hot=water==='hot'
    items.push({name:'Desco Alupex 16×2 · 50 m · '+fixtureName(water),quantity:used.length,
      articleNumber:hot?'164107':'164104',productNumber:hot?'9CR02162050FR':'9CR02162050FB'})
  }
  // Compose banks separately. A spare port on the cold bank cannot feed another supply.
  let doubles=0, triples=0
  for (const water of waterTypes) {
    const n=paths.filter(p=>p.water===water).length
    if (!n) continue
    if (n===1) review.push(fixtureName(water)+t(' · close spare outlet',' · vrije uitgang afdoppen'))
    const pairs = n===1 ? 1 : n%3===1 ? 2 : n%3===2 ? 1 : 0
    const trios = Math.max(0,(n-2*pairs)/3)
    doubles+=pairs
    triples+=trios
  }
  const proposal=(articleNumber:string,productNumber:string,name:string,quantity:number)=>{
    if(quantity) items.push({articleNumber,productNumber,name,quantity,optional:true})
  }
  review.push(`${doubles} × 2 + ${triples} × 3 `+t('manifold outlets · select compatible modules','collectoruitgangen · passende modules kiezen'))
  proposal('57159','3985M341620P','Alupex Eurokonus 16×2 × ¾″',paths.length)
  proposal('164176','ARL3503100',t('Alupex wall plate','Alupex kulas')+' 16 mm × ½″ F',paths.length)
  review.push(t('Check supply fittings, brackets, caps and valves.','Controleer voeding, beugels, eindstoppen en afsluiters.'))
  return {lines,paths,items,review,clearanceMm}
}
