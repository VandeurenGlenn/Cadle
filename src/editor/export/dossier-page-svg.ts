export const dossierText = (
  x: number,
  y: number,
  value: string,
  options: { size?: number; weight?: number; anchor?: 'start' | 'middle' | 'end'; fill?: string } = {}
): string => {
  const escaped = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  return `<text x="${x}" y="${y}" font-family="Segoe UI,Arial,sans-serif" font-size="${options.size ?? 3}" font-weight="${options.weight ?? 400}" text-anchor="${options.anchor ?? 'start'}" fill="${options.fill ?? '#201a17'}">${escaped}</text>`
}

export type DossierCircuitPage = { name: string; type: 'schedule' | 'cabinet' | 'cable-estimate'; render: () => string }
