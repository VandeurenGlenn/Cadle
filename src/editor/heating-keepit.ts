import type { HeatingData } from './heating-plan.js'
import { uiText as t } from '../preferences/language.js'
import { alupexFeedPress } from './alupex-feed.js'

// Keepit's Desco cart importer checks both identifiers. Quantities are pieces, not pallets.
const rolls = [
  { m: 120, article: '179992', product: 'DFLOORPERT120' },
  { m: 240, article: '179993', product: 'DFLOORPERT240' },
  { m: 600, article: '179101', product: 'DFLOORPERT600' }
]
const manifolds = ['179103','179104','179105','179106','179107','179108','179109','179140','179141','179142','179143']

/** Shared preflight for both supplier actions and the actual CSV download.
 * Ordinary design reviews remain visible in the concept documents; incomplete,
 * unverified or geometrically invalid plans must not produce a supplier file. */
export function keepitHeatingBlockReason(data: HeatingData): string | undefined {
  const rows = data.rows ?? []
  const ports = data.capacity ?? rows.length
  const issues = data.audit?.issues ?? []
  if (data.connectionMode === 'zone' || issues.some(i => i.code === 'open-connections'))
    return t('Connect the open manifold ends before exporting to Keepit.', 'Sluit de open verdeleruiteinden aan vóór export naar Keepit.')
  if ((data.automatic && !data.coverage?.signature) || data.coverage?.stale || issues.some(i => i.code === 'coverage-stale'))
    return t('Recalculate the heating plan and floor coverage before exporting to Keepit.', 'Herbereken het legplan en de vloerdekking vóór export naar Keepit.')
  if (data.coverage?.rooms.some(r => r.gapM2 > Math.max(.05, r.eligibleM2 * .02)) || issues.some(i => i.code === 'coverage'))
    return t('Resolve incomplete floor coverage before exporting to Keepit.', 'Los de onvolledige vloerdekking op vóór export naar Keepit.')
  if (!data.audit)
    return t('Run the layout check before exporting to Keepit.', 'Voer de legplancontrole uit vóór export naar Keepit.')
  if (data.audit.errors || issues.some(i => i.severity === 'error'))
    return t('Resolve the layout errors before exporting to Keepit.', 'Los de legplanfouten op vóór export naar Keepit.')
  if (data.kind !== 'manifold' || !rows.length || !Number.isInteger(ports) || ports < rows.length || !manifolds[ports - 2] ||
      (data.design?.pipeWallMm ?? 2) !== 2 || rows.some(r => r.diameterMm !== 16) ||
      new Set(rows.map(r => r.id)).size !== rows.length || rows.some(r =>
        !r.id.trim() || [r.loopM, r.supplyM, r.returnM, r.totalM].some(m => !Number.isFinite(m) || m <= 0) ||
        Math.abs(r.loopM + r.supplyM + r.returnM - r.totalM) > .01 ||
        !Number.isFinite(r.cutM ?? r.totalM + (r.allowanceM ?? 0)) ||
        (r.cutM ?? r.totalM + (r.allowanceM ?? 0)) < r.totalM - 1e-6 ||
        Math.ceil((r.cutM ?? r.totalM + (r.allowanceM ?? 0)) * 100) > 60000))
    return t('Recheck circuit lengths, manifold and pipe dimensions.', 'Controleer kringlengtes, collector en buismaten.')
}

export function keepitDFloor(data: HeatingData) {
  if (keepitHeatingBlockReason(data)) return
  const rows = data.rows!, ports = data.capacity ?? rows.length
  const cm = rows.map(r => Math.ceil((r.cutM ?? r.totalM + (r.allowanceM ?? 0)) * 100))

  // Partition whole circuits. Minimise purchased metres, then number of rolls,
  // then favour a balanced cutting margin. Bounded by the 12-port catalogue.
  type Pack = { metres: number; count: number; margin: number; mask: number; roll: typeof rolls[number] }
  const best: Pack[] = [{ metres: 0, count: 0, margin: Infinity, mask: 0, roll: rolls[0] }]
  const sums = [0], full = (1 << rows.length) - 1
  for (let mask = 1; mask <= full; mask++) {
    const first = mask & -mask
    sums[mask] = sums[mask ^ first] + cm[31 - Math.clz32(first)]
    for (let group = mask; group; group = (group - 1) & mask) {
      if (!(group & first)) continue
      const roll = rolls.find(r => r.m * 100 >= sums[group])
      if (!roll) continue
      const rest = best[mask ^ group]
      const metres = rest.metres + roll.m, count = rest.count + 1
      const margin = Math.min(rest.margin, roll.m * 100 - sums[group])
      const old = best[mask]
      if (!old || metres < old.metres || (metres === old.metres &&
          (count < old.count || (count === old.count && margin > old.margin)))) {
        best[mask] = { metres, count, margin, mask: group, roll }
      }
    }
  }
  const cuts = []
  for (let left = full; left; left ^= best[left].mask) {
    const { mask, roll } = best[left]
    cuts.push({ roll, usedM: sums[mask] / 100, circuits: rows.flatMap((r,i) =>
      mask & (1 << i) ? [{ id: r.id, metres: cm[i] / 100 }] : []) })
  }
  const lines = rolls.flatMap(r => {
    const count = cuts.filter(c => c.roll === r).length
    return count ? [[r.article, r.product, 'D-Floor PE-RT 16x2 mm ' + r.m + ' m', count]] : []
  })
  lines.push([manifolds[ports - 2], '90700100' + String(ports).padStart(2, '0') + '034C', 'D-Floor inox ' + ports + ' kringen', 1],
    ['179111', 'SOFTTURN', 'D-Floor geleidingsbocht 16 mm', rows.length * 2])
  const items = lines.map(([article, product, name, count]) => ({
    articleNumber: String(article), productNumber: String(product), name: String(name), quantity: Number(count)
  }))
  const spare=(ports-rows.length)*2
  const review = [
    t('Materials proposal, not installation approval. Review the design checks and verify product compatibility.',
      'Materiaalvoorstel, geen uitvoeringsgoedkeuring. Beoordeel de ontwerpcontroles en controleer productcompatibiliteit.'),
    ...(data.audit?.issues.filter(i => i.severity === 'review').map(i => i.message) ?? []),
    rows.length*2 + t(' × Desco 57159 compression fallback for D-Floor loops only. Listed with the manifold; confirm suitability for the actual PE-RT pipe and check the product reference in Keepit before ordering.',
      ' × Desco 57159 als knelalternatief, alleen voor D-Floor-lussen. Staat bij de verdeler; bevestig de geschiktheid voor de gebruikte PE-RT-buis en controleer de productreferentie in Keepit vóór bestelling.'),
    t('1 × supply + 1 × return: Alupex 26×3 press × 4/4″ male (164122), for valves with a female pipe-side thread. Check the delivered kit; use 164128 instead if the pipe-side valve thread is male.',
      '1 × aanvoer + 1 × retour: Alupex 26×3 pers × 4/4″ M (164122), voor kranen met binnendraad aan de buiskant. Controleer de geleverde set; bij buitendraad aan de buiskant is 164128 de vrouwelijke variant.'),
    t('Check the supplied rail ends and caps. The complete kit includes ball valves and fill/drain valves; do not order them twice.',
      'Controleer de meegeleverde raileinden en stoppen. De complete set bevat bolkranen en vul-/aflaatkranen; niet dubbel bestellen.'),
    spare ? spare + t(' × spare ¾″ EK outlet caps: choose compatible sealing seat.',
      ' × stop voor vrije ¾″ EK-uitgang: passende afdichtzitting te kiezen.') :
      t('No spare circuit outlets to cap.', 'Geen vrije kringuitgangen om af te doppen.')
  ]
  const loopFallback = {articleNumber:'57159', productNumber:'3985M341620P',
    name:'D-Floor · Eurokonus-knelkoppeling 16×2 × ¾″ · alternatief',quantity:rows.length*2, optional:true}
  return { items: [...items,alupexFeedPress(2),loopFallback], cuts, metres: best[full].metres, review,
    get csv() { return [['Artikelnummer','Productnummer','Omschrijving','Aantal'], ...lines].map(row => row.join(';')).join('\r\n') } }
}
