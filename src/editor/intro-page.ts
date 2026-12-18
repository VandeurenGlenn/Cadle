import { drawingDate } from './layout/project-title-block.js'
import { dossierColors as colors } from './export/dossier-page-svg.js'
import type { Project } from '../types.js'
import { getCachedSymbolSvg } from './symbol-svg-cache.js'

// ── Helpers ───────────────────────────────────────────────────────────────────

const e = (v: string | null | undefined): string =>
  (v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const ea = (v: string): string =>
  e(v).replaceAll('"', '&quot;').replaceAll("'", '&apos;')

const upper = (v: string | null | undefined): string => e((v ?? '').trim().toUpperCase())

const val = (v: string | null | undefined): string => upper(v) || '—'

const tx = (
  x: number,
  y: number,
  content: string,
  {
    size = 2.8,
    weight = 400,
    fill = colors.ink,
    anchor = 'start'
  }: { size?: number; weight?: number | string; fill?: string; anchor?: string } = {}
): string =>
  `<text x="${x}" y="${y}" font-family="Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${content}</text>`

const section = (y: number, title: string) => `
  <path d="M8 ${y}H289" stroke="${colors.rule}" stroke-width=".3"/>
  <rect x="8" y="${y}" width="1" height="7" fill="${colors.accent}"/>
  ${tx(12, y + 5, title, { size: 2.8, weight: 700, fill: colors.accent })}`

const field = (x: number, y: number, label: string, value: string, size = 3.5) =>
  tx(x, y, label, { size: 2.45, weight: 600, fill: colors.muted }) +
  tx(x, y + 6.4, value, { size, weight: 600 })

const sigBox = (
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  name: string,
  signatureUrl: string,
  role: 'installer' | 'customer' | 'inspector'
): string => {
  const signatureMarkup = signatureUrl
    ? `<image data-project-signature="${role}" href="${ea(signatureUrl)}" x="${x + 12}" y="${y + 10}" width="${w - 24}" height="${h - 23}" preserveAspectRatio="xMidYMid meet"/>`
    : ''
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="white" stroke="${colors.rule}" stroke-width=".3"/>
  ${tx(x + 5, y + 7, title, { size: 2.6, weight: 700, fill: colors.muted })}
  ${signatureMarkup}
  <path d="M${x + 5} ${y + h - 10}h${w - 10}" stroke="${colors.rule}" stroke-width=".3"/>
  ${tx(x + 5, y + h - 4, name, { size: 2.8, weight: 500 })}`
}

// ── Public API ─────────────────────────────────────────────────────────────────

export const buildIntroPageSvg = (project: Project | null): string => {
  const customerName = val([project?.customer?.name, project?.customer?.lastname].filter(Boolean).join(' '))
  const installerName = val([project?.installer?.name, project?.installer?.lastname].filter(Boolean).join(' '))
  const company = val(project?.company)
  const btw = val(project?.installer?.btw)
  const eanCode = val(project?.eanCode)
  const mainFuseA = typeof project?.mainFuseA === 'number' ? `${project.mainFuseA} A` : '—'
  const distributor = val(project?.electricalProfile?.distributor)
  const supplyConfiguration = val(project?.electricalProfile?.supplyConfiguration)
  const earthingSystem =
    project?.electricalProfile?.earthingSystem && project.electricalProfile.earthingSystem !== 'unknown'
      ? upper(project.electricalProfile.earthingSystem)
      : '—'
  const mainDifferential = project?.electricalProfile?.boards?.[0]?.mainDifferential
  const mainDifferentialLabel = mainDifferential
    ? `${mainDifferential.ratedCurrentA} A · ${mainDifferential.sensitivityMa} mA · ${mainDifferential.poles}P${
        mainDifferential.type ? ` · TYPE ${mainDifferential.type}` : ''
      }`
    : '—'
  const logoUrl = project?.logoUrl?.trim() ?? ''
  const installerSignatureUrl = project?.installerSignatureUrl?.trim() ?? ''
  const customerSignatureUrl = project?.customerSignatureUrl?.trim() ?? ''
  const companyBrand = company !== '—' ? company.replace(/\s+BV$/i, '') : 'CADLE'
  const dimacLogo = /^DIMAC(?:\s|$)/i.test(project?.company?.trim() ?? '')
    ? getCachedSymbolSvg('assets/dimac.svg')
    : null
  const brandMarkup = logoUrl
    ? `<rect x="11" y="10" width="48" height="21" rx="1" fill="white"/>
       <image href="${ea(logoUrl)}" x="13" y="11" width="44" height="19" preserveAspectRatio="xMidYMid meet"/>`
    : dimacLogo
      ? `<svg x="12" y="9" width="40" height="23" viewBox="${ea(dimacLogo.viewBox)}" preserveAspectRatio="xMidYMid meet">${dimacLogo.inner}</svg>`
      : tx(14, 22.5, companyBrand, { size: Math.min(5, 116 / companyBrand.length), weight: 700, fill: 'white' })

  const street = val(project?.address?.street)
  const num = e(project?.address?.number?.trim() ?? '')
  const streetLine = num ? `${street} ${num}` : street
  const postalCode = val(project?.address?.postalCode)
  const city = val(project?.address?.city)
  const cityLine = postalCode !== '—' || city !== '—' ? `${postalCode} ${city}` : '—'

  const today = drawingDate(project)
  const dateLabel = project?.drawingRevision ? 'VERSIE ' + upper(project.drawingRevision) : 'DATUM'

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210" width="3508" height="2480">
  <rect width="297" height="210" fill="white"/>
  <rect x="8" y="7" width="281" height="27" fill="${colors.navy}"/>
  ${brandMarkup}
  ${tx(148.5, 22.5, 'Elektrisch dossier', { size: 6.4, weight: 700, fill: 'white', anchor: 'middle' })}
  ${tx(282, 18, dateLabel, { size: 2.4, weight: 600, fill: colors.light, anchor: 'end' })}
  ${tx(282, 25, today, { size: 3.6, weight: 600, fill: 'white', anchor: 'end' })}

  ${field(12, 44, 'KLANT / EIGENAAR', customerName, 4.2)}
  ${field(152, 44, 'INSTALLATIEADRES', streetLine, 4.2)}
  ${tx(152, 57, cityLine, { size: 3.4 })}
  <path d="M147 41v17" stroke="${colors.rule}" stroke-width=".3"/>

  ${section(64, 'UITVOERDER · ' + val(project?.installer?.capacity || 'Installateur'))}
  ${field(12, 78, 'NAAM', installerName)}
  ${field(105, 78, 'BEDRIJF', company)}
  ${field(204, 78, 'BTW / KBO', btw)}

  ${section(92, 'TECHNISCHE GEGEVENS')}
  <rect x="8" y="103" width="281" height="34" fill="${colors.stripe}"/>
  ${field(12, 109, 'EAN-CODE (18 CIJFERS)', eanCode)}
  ${field(105, 109, 'NETBEHEERDER', distributor)}
  ${field(204, 109, 'NETAANSLUITING', supplyConfiguration)}
  ${field(12, 125, 'HOOFDZEKERING', mainFuseA)}
  ${field(105, 125, 'HOOFDDIFFERENTIEEL', mainDifferentialLabel)}
  ${field(204, 125, 'AARDING', earthingSystem)}

  ${sigBox(8, 144, 137, 48, 'HANDTEKENING INSTALLATEUR', installerName, installerSignatureUrl, 'installer')}
  ${customerSignatureUrl
    ? sigBox(152, 144, 137, 48, 'HANDTEKENING EIGENAAR', customerName, customerSignatureUrl, 'customer')
    : sigBox(152, 144, 137, 48, 'ERKEND ORGANISME', 'DATUM EN HANDTEKENING', '', 'inspector')}
  ${tx(8, 201, 'Gegenereerd door Cadle', { size: 2.5, fill: colors.muted })}
  ${tx(289, 201, e(project?.name), { size: 2.5, weight: 600, fill: colors.muted, anchor: 'end' })}
</svg>`
}
