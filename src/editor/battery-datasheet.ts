import type { SolarBattery } from './solar-installation.js'

type ValueKey = 'capacityKWh' | 'chargeKW' | 'dischargeKW' | 'nominalVoltageV'

// Keep columns aligned. Never use a partial row or a voltage range as model values.
const readRow = (line: string, key: ValueKey): number[] => {
  const unit = key === 'capacityKWh' ? /\b(k?wh)\b/i : key === 'nominalVoltageV' ? /\b(v)(?:dc)?\b/i : /\b(k?w)\b/i
  line = line.replace(/(\d)(?=k?wh?\b|v(?:dc)?\b)/gi, '$1 ').replace(/\*\s*\d+|\[\d+\]/g, '')
  const common = line.match(unit)?.[1]
  if (!common || /\d\s*(?:[-–~±]|to\b|tot\b)|(?:^|\s)-\d|\d\s*(?:k?w|v)\s*[-–~]/i.test(line)) return []
  const numbers = [...line.matchAll(/(\d+(?:[.,]\d+)*)\s*(k?wh|k?w|vdc|v)?\b/gi)]
  return numbers.map(([, raw, suffix]) => {
    const u = suffix ?? common
    if (!unit.test(u)) return NaN
    const base = /^(?:w|wh)$/i.test(u)
    const value = base && /^\d{1,3}(?:[.,]\d{3})+$/.test(raw) ? raw.replace(/[.,]/g, '') : raw.replace(',', '.')
    return Number(value) / (base ? 1000 : 1)
  })
}

export const parseBatteryDatasheet = (text: string): { batteries: SolarBattery[]; warnings: string[] } => {
  const lines = text.normalize('NFKC').split(/\r?\n/).map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const warnings: string[] = []
  const manufacturer = lines.map(s => /^(?:manufacturer|brand|fabrikant|merk)\s*[:：]?\s+(.+)/i.exec(s)?.[1]).find(Boolean)
    ?? (/\bHuawei\b/i.test(text) ? 'Huawei' : undefined)
  const header = lines.find(s => /^(?:(?:battery|system|batterij|systeem)\s*)?model(?:s|nummer| type| name| number)?\b/i.test(s) && /\d/.test(s))
  const modelText = header?.replace(/^(?:(?:battery|system|batterij|systeem)\s*)?model(?:s|nummer| type| name| number)?\b[: ]*/i, '')
  const luna = lines.map(s => s.match(/\bLUNA2000-\d+(?:[.,]\d+)?-S\d+\b/gi) ?? []).sort((a,b) => b.length - a.length)[0]
  const codes = modelText?.split(/[\s;|]+/).filter(s => /[a-z]/i.test(s) && /\d/.test(s)) ?? []
  const models = luna?.length ? luna : codes.length > 1 ? codes : modelText ? [modelText] : []
  const rows = new Map<ValueKey, number[][]>()
  const add = (key: ValueKey, line: string) => {
    const values = readRow(line, key)
    if (values.length) rows.set(key, [...(rows.get(key) ?? []), values])
  }
  const energy = lines.filter(s => /(?:energy|capacity|capaciteit|energie)/i.test(s) && !/module|per cell|throughput|lifetime/i.test(s) && /k?wh\b/i.test(s))
  const usable = energy.filter(s => /usable|useable|bruikbaar|nuttig|netto/i.test(s))
  for (const line of usable.length ? usable : energy) add('capacityKWh', line)
  if (usable.length && energy.length > usable.length) warnings.push('De bruikbare capaciteit is gekozen. Controleer die tegenover de nominale capaciteit.')
  for (const line of lines) {
    if (/peak|piek|surge|transient|overload|\d+\s*(?:s|sec|min)\b/i.test(line)) continue
    if (/nominal(?:e)? (?:battery |batterij|dc[- ]?)?(?:voltage|spanning)|rated (?:battery )?voltage/i.test(line) && !/\bAC\b/i.test(line))
      add('nominalVoltageV', line)
    if (!/max(?:imum|imaal|imale)?\.?|continuous|continu\b/i.test(line) || !/power|vermogen/i.test(line)) continue
    const charge = /\bcharg(?:e|ing)|\blaad|\bladen/i.test(line)
    const discharge = /discharg|ontlaad|ontladen/i.test(line)
    if (charge && discharge && /\d\s*(?:k?w)?\s*\/\s*\d/i.test(line)) {
      warnings.push('Gecombineerde vermogensrij met meerdere waarden. Controleer laad- en ontlaadvermogen afzonderlijk.')
      continue
    }
    if (charge) add('chargeKW', line)
    if (discharge) add('dischargeKW', line)
  }
  const count = models.length || rows.get('capacityKWh')?.[0].length || (rows.has('chargeKW') || rows.has('dischargeKW') ? 1 : 0)
  if (!count) return { batteries: [], warnings: ['Geen batterijgegevens herkend. Controleer de tekst of vul de gegevens handmatig in.'] }
  const batteries: SolarBattery[] = Array.from({ length: count }, (_, i) => ({
    ...(manufacturer ? { manufacturer } : {}), ...(models[i] ? { model: models[i] } : {})
  }))
  const labels = { capacityKWh: 'Capaciteit', chargeKW: 'Laadvermogen', dischargeKW: 'Ontlaadvermogen', nominalVoltageV: 'Nominale spanning' }
  for (const key of Object.keys(labels) as ValueKey[]) {
    const candidates = rows.get(key) ?? []
    const values = candidates[0]
    if (!values || candidates.some(row => row.join() !== values.join()) ||
      (values.length !== count && !(key === 'nominalVoltageV' && values.length === 1)) ||
      values.some(n => !Number.isFinite(n) || n <= 0)) {
      warnings.push(`${labels[key]} niet eenduidig herkend. Controleer of vul zelf in.`)
      continue
    }
    batteries.forEach((battery, i) => { battery[key] = values[i] ?? values[0] })
  }
  if (!models.length) warnings.push('Controleer het batterijmodel en de volgorde van de kolommen.')
  if (!models.length && batteries.every(b => Object.keys(b).every(key => key === 'manufacturer')))
    return { batteries: [], warnings }
  return { batteries, warnings }
}
