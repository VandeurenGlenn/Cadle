import type { CabinetCircuitSymbol, CabinetSymbolChoice } from '../types.js'

// Monochrome pictograms shared by the planner, its print view and the dossier.
export const cabinetCircuitSymbols: Record<CabinetCircuitSymbol, { label: string; path: string }> = {
  sockets: {
    label: 'Stopcontacten',
    path: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20z M8 10v3m8-3v3m-6 4h4'
  },
  lighting: {
    label: 'Verlichting',
    path: 'M9 18v-2.5a6.5 6.5 0 1 1 6 0V18z M9 21h6m-4 2h2'
  },
  'ev-charger': { label: 'Laadpaal', path: 'M4 22h12M6 22V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v18M9 5h2m0 4-2 4h3l-2 4m4-5h2a2 2 0 0 1 2 2v3a2 2 0 0 0 4 0v-6l-2-2' },
  'heat-pump': { label: 'Warmtepomp', path: 'M3 4h18v15H3z M6 19v3m12-3v3 M12 7a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9z M12 7v4.5l4 2m-4-2-4 2' }
}

export const cabinetSymbolOptions: { value: CabinetSymbolChoice; label: string }[] = [
  { value: 'auto', label: 'Automatisch' }, { value: 'none', label: 'Geen symbool' },
  ...Object.entries(cabinetCircuitSymbols).map(([value, { label }]) => ({ value: value as CabinetCircuitSymbol, label }))
]

export const isCabinetSymbolChoice = (value: string): value is CabinetSymbolChoice =>
  cabinetSymbolOptions.some((option) => option.value === value)
