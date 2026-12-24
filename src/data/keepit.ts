import { uiText as t } from '../preferences/language.js'

export type Item = { articleNumber: string; productNumber: string; name: string; quantity: number; source?: 'alelek' | 'desco'; metres?: boolean; optional?: boolean }
const unitMatches = (item:Item, unit?:string) => item.metres ? ['M','METER'].includes(unit?.toUpperCase() ?? '') : pieces(unit)
export const pieces = (unit?: string) => ['ST','STUK','STUK(S)'].includes(unit?.toUpperCase() ?? '')
type Material = Partial<Item> & { quantity: number; unit?: string; unitPrice?: number }
type Job = { name: string; place?: { formattedAddress?: string }; updatedAt?: string; materials?: Material[]; status?: string; archivedAt?: string }
type Product = Item & { unit: string; price: number; source: string; packagingQuantity?: number; description?: string; image?: string; technicalData?: Record<string,string> }
const active = (job: Job) => job.name && !job.archivedAt && (!job.status || job.status === 'active')
const label = (job: Job) => [job.name, job.place?.formattedAddress].filter(Boolean).join(' · ')
const changed = () => new Error(t('Job changed. Reopen and check the quantities.', 'Werf gewijzigd. Open opnieuw en controleer de aantallen.'))
const mismatch = (id: string) => new Error(t('Check Keepit product or unit: ', 'Controleer Keepit-artikel of eenheid: ') + id)
const existing = (job: Job, item: Item) => (job.materials ?? []).reduce((sum, line) => {
  if (line.articleNumber !== item.articleNumber && line.productNumber !== item.productNumber) return sum
  if ((line.productNumber && line.productNumber !== item.productNumber) ||
      (line.articleNumber && line.articleNumber !== item.articleNumber) ||
      !unitMatches(item,line.unit) || !(item.metres ? Number.isFinite(line.quantity) : Number.isSafeInteger(line.quantity)) || line.quantity < 0) throw mismatch(item.articleNumber)
  return sum + line.quantity
}, 0)

export function keepitSession(credential: string) {
  async function request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch('https://keepit.dimac.be/api/' + path, {
      method: body ? 'PATCH' : 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.timeout(20000), headers: { Authorization: credential, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    })
    if (response.status === 409) throw changed()
    if ([401,403].includes(response.status)) throw new Error(t('Sign in with an authorised Keepit account.', 'Meld aan met een toegelaten Keepit-account.'))
    if (!response.ok) throw new Error('Keepit: HTTP ' + response.status)
    return await response.json() as T
  }
  return {
    async jobs() {
      const jobs = await request<Record<string, Job>>('jobs')
      return Object.entries(jobs).filter(([,job]) => active(job)).map(([id,job]) => ({ id, label: label(job) }))
        .sort((a,b) => a.label.localeCompare(b.label))
    },
    async preview(id: string, items: Item[]) {
      if (!/^[\w-]+$/.test(id)) throw changed()
      const path = 'job/' + id
      const job = await request<Job>(path)
      if (!active(job) || (job.materials !== undefined && !Array.isArray(job.materials))) throw changed()
      const rows = await Promise.all(items.map(async item => {
        const source = item.source ?? 'desco'
        const { products } = await request<{ products: Product[] }>('shop/products?source=' + source + '&limit=50&search=' + encodeURIComponent(item.articleNumber))
        const matches = products.filter(p => p.source === source && p.articleNumber === item.articleNumber && p.productNumber === item.productNumber)
        const p = matches[0]
        if (matches.length !== 1 || !unitMatches(item,p.unit) || !Number.isFinite(p.price) || p.price < 0) throw mismatch(item.articleNumber)
        const have = existing(job, item)
        const line = { articleNumber: item.articleNumber, productNumber: item.productNumber, name: p.name, quantity: Math.max(0, item.quantity - have), unit: p.unit, unitPrice: p.price,
          description: p.description, packagingQuantity: p.packagingQuantity, image: p.image, technicalData: p.technicalData }
        return { line, have, required: item.quantity, optional: item.optional, metres: item.metres }
      }))
      let submitted = false
      return { label: label(job), rows, async save(selected = new Set<string>()) {
        const additions = rows.filter(r=>!r.optional || selected.has(r.line.articleNumber)).map(r => r.line).filter(m => m.quantity > 0)
        if (submitted || !additions.length) throw changed()
        submitted = true
        // Append separate lines: preserve existing prices, placement, notes and discounts.
        const saved = await request<Job>(path, { expectedMaterialsUpdatedAt: job.updatedAt ?? '', materials: [...(job.materials ?? []), ...additions] })
        if (items.some(item => (!item.optional || selected.has(item.articleNumber)) && existing(saved,item) + 1e-8 < item.quantity)) throw changed()
      } }
    }
  }
}
