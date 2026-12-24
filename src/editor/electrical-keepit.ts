import { circuitBomRows, circuitGroupsByBoard, type CircuitAnalysis } from './circuit-analysis.js'
import type { Item } from '../data/keepit.js'
import type { CircuitCableEstimate } from './cable-estimate.js'
import { uiText as t } from '../preferences/language.js'

// Only verified supplier pairs, not guessed manufacturer prefixes.
const alelek: Record<string,string> = {
  '170-33100':'NIK17033100', '170-33105':'NIK17033105', '171-01205':'NIK17101205', '171-01605':'NIK17101605',
  R9F64216:'SHNR9F64216', R9FEC216:'SHNR9FEC216', R9D32216:'SHNR9D32216'
}

export function electricalMaterials(analysis: CircuitAnalysis, estimates: readonly CircuitCableEstimate[] = []) {
  const result = new Map<string,Item>()
  const review = new Map<string,number>()
  // A1 and A2 share a breaker, but A on two boards does not.
  const groups = circuitGroupsByBoard(analysis.groups).map(entries => ({
    ...entries[0], components: entries.flatMap(entry => entry.components),
    protection: entries.reduce((sum,entry) => sum + entry.protection,0)
  }))
  for (const row of circuitBomRows({...analysis,groups})) {
    const remaining = new Map(Object.entries(row.componentCounts))
    for (const selection of row.productSelections) {
      const ref = selection.references[0]
      const code = selection.status === 'exact' && Object.hasOwn(alelek,ref) ? alelek[ref] : ''
      if (!code) continue
      const key = selection.material + ' · ref. ' + ref
      remaining.set(key,(remaining.get(key) ?? 0) - selection.quantity)
      result.set(code,{ source:'alelek', articleNumber:code, productNumber:code, name:selection.products[0],
        quantity:(result.get(code)?.quantity ?? 0) + selection.quantity })
    }
    for (const [name,n] of remaining) if (n > 0) review.set(name,(review.get(name) ?? 0) + n)
  }
  const checks = [...review].map(([name,n]) => n + ' × ' + name)
  const extras:Item[] = []
  const devices = [...result.values()].filter(item=>item.articleNumber.startsWith('NIK')).reduce((n,i)=>n+i.quantity,0)
  if (devices) {
    for (const [code,name] of [['HEL7502','Helia Q-range 60×60×50'],['NIK10176100','Niko Original White 1×']]) {
      extras.push({source:'alelek',articleNumber:code,productNumber:code,name,quantity:devices,optional:true})
    }
  }
  const lengths=new Map<string,number>()
  for(const estimate of estimates) {
    const {cable,metres,complete,id}=estimate
    const match=/^([35]G[12][.,]5) mm² XVB Cca$/i.exec(cable)
    if (!match || !complete || !metres || !Number.isFinite(metres) || metres < 0) {
      checks.push(id+' · '+cable+' · '+(complete && metres ? metres.toFixed(1)+' m' : t('incomplete estimate','onvolledige raming')))
      continue
    }
    const size=match[1].toUpperCase().replace('.',',')
    lengths.set(size,(lengths.get(size)??0)+metres)
  }
  for(const [size,length] of lengths){
    const code='KABXVB'+size+'-100-NEXANS-CPR'
    extras.push({source:'alelek',articleNumber:code,productNumber:code,name:'Nexans XVB '+size+' Cca',quantity:Math.ceil(length),metres:true,optional:true})
  }
  return {items:[...result.values(),...extras],review:checks}
}
