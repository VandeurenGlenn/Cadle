import type { CabinetCircuitSymbol } from './circuit-schedule-page.js'

// Monochrome pictograms shared by the planner, its print view and the dossier.
export const cabinetCircuitSymbols: Record<CabinetCircuitSymbol, { label: string; path: string }> = {
  sockets: {
    label: 'Stopcontacten',
    path: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20z M8 10v3m8-3v3m-6 4h4'
  },
  lighting: {
    label: 'Verlichting',
    path: 'M9 18v-2.5a6.5 6.5 0 1 1 6 0V18z M9 21h6m-4 2h2'
  }
}
