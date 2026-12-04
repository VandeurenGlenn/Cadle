import type { CabinetCircuitSymbol, CabinetSymbolChoice } from '../types.js'

// Monochrome pictograms shared by the planner, its print view and the dossier.
export const cabinetCircuitSymbols: Record<CabinetCircuitSymbol, { label: string; path: string; applianceNames?: string[] }> = {
  sockets: {
    label: 'Stopcontacten',
    path: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20z M8 10v3m8-3v3m-6 4h4'
  },
  lighting: {
    label: 'Verlichting',
    path: 'M9 18v-2.5a6.5 6.5 0 1 1 6 0V18z M9 21h6m-4 2h2'
  },
  'ev-charger': {
    label: 'Laadpaal', applianceNames: ['laadpunt', 'laadstation', 'wallbox', 'ev charger', 'elektrische wagen ev'],
    path: 'M4 22h12M6 22V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v18M9 5h2m0 4-2 4h3l-2 4m4-5h2a2 2 0 0 1 2 2v3a2 2 0 0 0 4 0v-6l-2-2'
  },
  'heat-pump': {
    label: 'Warmtepomp', applianceNames: ['warmte pomp', 'heat pump'],
    path: 'M3 4h18v15H3z M6 19v3m12-3v3 M12 7a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9z M12 7v4.5l4 2m-4-2-4 2'
  },
  oven: {
    label: 'Oven', applianceNames: ['electric oven', 'elektrische oven', 'ovenkring', 'heteluchtoven', 'stoomoven'],
    path: 'M3 3h18v18H3z M3 8h18 M7 5.5h1m3.5 0h1m3.5 0h1 M6 11h12v7H6z M8 14h8'
  },
  microwave: {
    label: 'Microgolf', applianceNames: ['microgolfoven', 'microgolf oven', 'microgolfkring', 'magnetron', 'microwave', 'microwave oven'],
    path: 'M2 5h20v14H2z M5 8h11v8H5z M19 9v1m0 4v1 M7 12q1.5-2 3 0t3 0'
  },
  cooktop: {
    label: 'Kookplaat', applianceNames: ['fornuis', 'electric stove', 'elektrisch fornuis', 'inductiekookplaat', 'inductie kookplaat', 'cooktop'],
    path: 'M2 3h20v18H2z M10 8a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0z M19 8a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0z M10 16a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0z M19 16a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0z'
  },
  dishwasher: {
    label: 'Vaatwasser', applianceNames: ['afwasmachine', 'vaatwasmachine', 'dishwasher'],
    path: 'M3 3h18v18H3z M3 8h18 M6 5.5h4 M6 15h12 M7 12l2 3m2-3 2 3m2-3 2 3 M8 18h8'
  },
  refrigerator: {
    label: 'Koelkast', applianceNames: ['frigo', 'refrigerator', 'fridge'],
    path: 'M5 2h14v19H5z M5 9h14 M8 5v1m0 6v3m-1 6v1m10-1v1'
  },
  freezer: {
    label: 'Diepvries', applianceNames: ['diepvriezer', 'vriezer', 'freezer'],
    path: 'M4 3h16v18H4z M7 6h3 M12 9v9m-4-7 8 5m0-5-8 5'
  },
  'washing-machine': {
    label: 'Wasmachine', applianceNames: ['wasautomaat', 'washing machine'],
    path: 'M3 3h18v18H3z M3 8h18 M6 5.5h4 M17 5.5h1 M17 14a5 5 0 1 0-10 0 5 5 0 1 0 10 0z M7 14q2.5-2 5 0t5 0'
  },
  dryer: {
    label: 'Droogkast', applianceNames: ['droger', 'wasdroger', 'droogautomaat', 'dryer', 'tumble dryer'],
    path: 'M3 3h18v18H3z M3 8h18 M6 5.5h4 M17 5.5h1 M17 14a5 5 0 1 0-10 0 5 5 0 1 0 10 0z M10 16q-1-1 0-2t0-2m4 4q-1-1 0-2t0-2'
  }
}

const normalizeApplianceText = (value: string): string =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const applianceSymbolsByName = new Map<string, CabinetCircuitSymbol>()
for (const [symbol, { label, applianceNames }] of Object.entries(cabinetCircuitSymbols)) {
  if (!applianceNames) continue
  for (const name of [label, ...applianceNames]) {
    applianceSymbolsByName.set(normalizeApplianceText(name), symbol as CabinetCircuitSymbol)
  }
}

// Whole words avoid matching “boven”, and longer names such as “microgolf oven” take precedence.
const applianceNames = [...applianceSymbolsByName.keys()].sort((first, second) => second.length - first.length).join('|')
const applianceMention = new RegExp(`(?:^| )(?:(geen|zonder|no|without) )?(${applianceNames})(?= |$)`, 'gu')

export const cabinetApplianceSymbols = (text = ''): CabinetCircuitSymbol[] => {
  const symbols = new Set<CabinetCircuitSymbol>()
  for (const [, excluded, name] of normalizeApplianceText(text).matchAll(applianceMention)) {
    if (!excluded) symbols.add(applianceSymbolsByName.get(name)!)
  }
  return [...symbols]
}

export const cabinetSymbolOptions: { value: CabinetSymbolChoice; label: string }[] = [
  { value: 'auto', label: 'Automatisch' }, { value: 'none', label: 'Geen symbool' },
  ...Object.entries(cabinetCircuitSymbols).map(([value, { label }]) => ({ value: value as CabinetCircuitSymbol, label }))
]

export const isCabinetSymbolChoice = (value: string): value is CabinetSymbolChoice =>
  cabinetSymbolOptions.some((option) => option.value === value)
