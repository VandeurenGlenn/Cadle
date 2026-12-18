import type { Project } from '../../types.js'
import { cabinetCircuitSymbols } from '../cabinet-circuit-symbols.js'
import {
  cabinetBoardName, cabinetDeviceRating, cabinetModulesPerRow, cabinetRowLabels, cabinetRowTitle, cabinetSymbols, circuitScheduleDescription, configuredCabinetItems, packCircuitCabinetRows,
  type CabinetRow, type CircuitScheduleEditorItem
} from '../circuit-schedule-page.js'
import { dossierColors as colors, dossierText as text, type DossierCircuitPage } from './dossier-page-svg.js'
import { pagePixelSize } from './rasterize-svg.js'

const PAGE_WIDTH = 210
const PAGE_HEIGHT = 297
const LEFT = 5
const RIGHT = PAGE_WIDTH - LEFT
const RAIL_WIDTH = RIGHT - LEFT
const BODY_TOP = 31
const FOOTER_Y = PAGE_HEIGHT - 12
const BODY_HEIGHT = FOOTER_Y - BODY_TOP - 4
const RAIL_HEIGHT = 40
const MODULE_HEIGHT = 32
const RAILS_PER_PAGE = Math.floor(BODY_HEIGHT / RAIL_HEIGHT)
const DESCRIPTION_SIZE = 2.2
const DESCRIPTION_INSET = 0.65

type NumberedRail = { row: CabinetRow; index: number }

// Estimate the widths of narrow, regular and wide glyphs before rendering the SVG.
const descriptionWidth = (value: string): number => {
  let emWidth = 0
  for (const character of value) {
    emWidth += /[ ilI.,:;!'’|]/u.test(character) ? 0.28
      : /[MWmw@%…]|[^\u0000-\u024f]/u.test(character) ? 0.95
        : /\p{Lu}/u.test(character) ? 0.7 : 0.52
  }
  return emWidth * DESCRIPTION_SIZE
}

const descriptionLines = (description: string, width: number): string[] => description.split(/\r\n?|\n/).flatMap((paragraph) => {
  const lines: string[] = []
  let line = ''
  for (const word of paragraph.match(/\S+/gu) ?? []) {
    const extended = line ? `${line} ${word}` : word
    if (descriptionWidth(extended) <= width) {
      line = extended
      continue
    }
    if (line) {
      lines.push(line)
      line = ''
    }
    for (const character of word) {
      if (line && descriptionWidth(line + character) > width) {
        lines.push(line)
        line = ''
      }
      line += character
    }
  }
  return [...lines, line]
})

const paginateRails = (rows: readonly CabinetRow[]): NumberedRail[][] => {
  const ordered = rows.map((row, index) => ({ row, index })).reverse()
  const pages: NumberedRail[][] = []
  for (let start = 0; start < ordered.length; start += RAILS_PER_PAGE) pages.push(ordered.slice(start, start + RAILS_PER_PAGE))
  return pages
}

const railSvg = ({ row, index: railIndex }: NumberedRail, width: 18 | 24, y: number): string => {
  const railY = y + 6
  const slot = RAIL_WIDTH / width
  const labels = cabinetRowLabels(row)
  const devices = row.cells.map(({ item, start, span }) => {
    const cellWidth = Math.min(span, width - start + 1) * slot
    const singleModule = cellWidth < 14
    const ratingLines = singleModule ? [item.poles, item.ratedCurrent, item.sensitivity].filter(Boolean)
      : item.sensitivity && cellWidth < 22 ? [`${item.poles} ${item.ratedCurrent}`, item.sensitivity]
        : [cabinetDeviceRating(item)]
    return { item, start, cellWidth, singleModule, ratingLines }
  })
  const ratingRows = Math.max(1, ...devices.map(({ ratingLines }) => ratingLines.length))
  const ratingStep = ratingRows === 3 ? 2.8 : 3.25
  const descriptionStep = 3
  const descriptionGap = 3
  const iconRow = 5
  const blockHeight = iconRow + 4.2 + ratingRows * ratingStep + descriptionGap + 3 * descriptionStep
  const top = railY + (MODULE_HEIGHT - blockHeight) / 2
  const labelY = top + iconRow + 3.5
  const descriptionY = labelY + ratingRows * ratingStep + descriptionGap + descriptionStep
  const iconSize = width === 24 ? 3.4 : 3.6
  const iconGap = 0.65
  return `<g>
    ${text(LEFT, y + 3, cabinetRowTitle(row, railIndex), { size: 3.4, weight: 700 })}
    ${text(RIGHT, y + 3, `${row.used}/${width} modules`, { size: 2.7, fill: colors.muted, anchor: 'end' })}
    <rect x="${LEFT}" y="${railY}" width="${RAIL_WIDTH}" height="${MODULE_HEIGHT}" rx="0.6" fill="#ffffff" stroke="${colors.muted}" stroke-width="0.3"/>
    ${Array.from({ length: width - 1 }, (_, index) => {
      const x = LEFT + (index + 1) * slot
      return `<path d="M${x} ${railY}v${MODULE_HEIGHT}" stroke="${colors.rule}" stroke-width="0.22"/>`
    }).join('')}
    ${devices.map(({ item, start, cellWidth, singleModule, ratingLines }, index) => {
      const x = LEFT + (start - 1) * slot
      const middle = x + cellWidth / 2
      const differential = item.kind === 'differential'
      const symbols = cabinetSymbols(item)
      const iconsX = middle - (symbols.length * (iconSize + iconGap) - iconGap) / 2
      const description = circuitScheduleDescription(item)
      const descriptionArea = cellWidth - 2 * DESCRIPTION_INSET
      const lines = description ? descriptionLines(description, descriptionArea) : []
      const preview = lines.slice(0, 3)
      if (lines.length > preview.length) {
        const lastLine = Array.from(preview.at(-1)!)
        while (lastLine.length && descriptionWidth(`${lastLine.join('')}…`) > descriptionArea) lastLine.pop()
        preview[preview.length - 1] = `${lastLine.join('')}…`
      }
      const icons = symbols.map((symbol, symbolIndex) => `<svg data-symbol="${symbol}" x="${iconsX + (iconSize + iconGap) * symbolIndex}"
        y="${top}" width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24"
        fill="none" stroke="${colors.ink}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${cabinetCircuitSymbols[symbol].path}"/></svg>`).join('')
      const rating = ratingLines.map((line, lineIndex) => text(middle, labelY + (lineIndex + 1) * ratingStep,
        line, { size: ratingLines.length === 1 ? 2.8 : 2.5, anchor: 'middle' })).join('')
      const descriptionSvg = preview.length ? `<svg x="${x + DESCRIPTION_INSET}" y="${railY + 1}" width="${descriptionArea}" height="${MODULE_HEIGHT - 2}" overflow="hidden">
        ${preview.map((line, lineIndex) => text(descriptionArea / 2,
          descriptionY - railY - 1 + lineIndex * descriptionStep,
          line, { size: DESCRIPTION_SIZE, anchor: 'middle' })).join('')}
      </svg>` : ''
      return `
        <rect x="${x + 0.3}" y="${railY + 1}" width="${cellWidth - 0.6}" height="${MODULE_HEIGHT - 2}" rx="0.7"
          fill="${differential ? colors.highlight : colors.band}" stroke="${differential ? colors.accent : colors.muted}" stroke-width="0.35"/>
        ${icons}${text(middle, labelY, labels[index], { size: singleModule ? 2.8 : 3.5, weight: 700, anchor: 'middle' })}
        ${rating}${descriptionSvg}`
    }).join('')}
  </g>`
}

const shortTitle = (value: string, limit: number): string => {
  const chars = Array.from(value)
  return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : value
}

const pageSvg = (name: string, project: string, width: 18 | 24, rails: readonly NumberedRail[], pageNumber: number, pageCount: number): string => {
  const body = rails.map((rail, index) => railSvg(rail, width, BODY_TOP + index * RAIL_HEIGHT)).join('')
  const { widthPx, heightPx } = pagePixelSize('portrait')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}" width="${widthPx}" height="${heightPx}">
    <rect width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" fill="#ffffff"/>
    <rect x="${LEFT}" y="7" width="${RAIL_WIDTH}" height="16" rx="1.5" fill="${colors.navy}"/>
    ${text(LEFT + 5, 13.5, 'KASTLAYOUT', { size: 2.5, weight: 700, fill: colors.light })}
    ${text(LEFT + 5, 19, shortTitle(name, 39), { size: 4.1, weight: 700, fill: '#ffffff' })}
    ${text(RIGHT - 5, 13.5, shortTitle(project, 40), { size: 2.5, anchor: 'end', fill: colors.light })}
    ${text(RIGHT - 5, 19, `${pageNumber}/${pageCount}`, { size: 2.5, anchor: 'end', fill: '#ffffff' })}
    ${body}
    <path d="M${LEFT} ${FOOTER_Y}h${RAIL_WIDTH}" stroke="${colors.rule}" stroke-width="0.3"/>
    ${text(LEFT, FOOTER_Y + 5, 'Rij 1 staat onderaan. Modulebreedtes zijn gebaseerd op het pooltal.', { size: 2.4, fill: colors.muted })}
    ${text(RIGHT, FOOTER_Y + 5, `${width} modules per rij`, { size: 2.4, anchor: 'end', fill: colors.muted })}
  </svg>`
}

export const buildCabinetLayoutPages = (project: Project | null, items: readonly CircuitScheduleEditorItem[]): DossierCircuitPage[] => {
  const layout = project?.circuitScheduleLayout ?? {}
  const boards = project?.electricalProfile?.boards ?? []
  const projectName = project?.name?.trim() || 'Cadle project'
  const configured = configuredCabinetItems(items, layout)
  return [...new Set(configured.map(({ boardId }) => boardId))].flatMap((boardId) => {
    const name = cabinetBoardName(boards, boardId)
    const width = cabinetModulesPerRow(layout, boardId)
    const rows = packCircuitCabinetRows(configured.filter((item) => item.boardId === boardId), width, boards)
      .map((row, index) => ({ ...row, number: row.number ?? index + 1 }))
      .filter((row) => row.railId || row.cells.length)
    const pages = paginateRails(rows)
    return pages.map((rails, index) => ({
      name: `Kastlayout · ${name}${pages.length > 1 ? ` (${index + 1}/${pages.length})` : ''}`,
      type: 'cabinet',
      render: () => pageSvg(name, projectName, width, rails, index + 1, pages.length)
    }))
  })
}
