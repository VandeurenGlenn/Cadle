export const dossierColors = {
  navy: '#152c43', ink: '#182b3d', muted: '#4b6276', accent: '#12658a',
  light: '#c4dfef', rule: '#c6d3de', band: '#eaf1f6', stripe: '#f6f9fb', highlight: '#d9edf7'
} as const

export const dossierText = (
  x: number,
  y: number,
  value: string,
  options: { size?: number; weight?: number; anchor?: 'start' | 'middle' | 'end'; fill?: string } = {}
): string => {
  const escaped = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  return `<text x="${x}" y="${y}" font-family="Segoe UI,Arial,sans-serif" font-size="${options.size ?? 3}" font-weight="${options.weight ?? 400}" text-anchor="${options.anchor ?? 'start'}" fill="${options.fill ?? dossierColors.ink}">${escaped}</text>`
}

export type DossierSection = 'schedule' | 'cabinet' | 'cable-estimate'
export type DossierCircuitPage = { name: string; type: DossierSection; render: () => string }
