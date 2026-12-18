import type { Project } from '../../types.js'
import { formatCableMetres, METRES_PER_FLOOR, summarizeCircuitCables, type CircuitCableEstimate } from '../cable-estimate.js'
import { cabinetBoardName, circuitScheduleDescription, circuitScheduleItemLabel, type CircuitScheduleEditorItem } from '../circuit-schedule-page.js'
import { dossierColors as colors, dossierText as text, type DossierCircuitPage } from './dossier-page-svg.js'
import { pagePixelSize } from './rasterize-svg.js'

const TABLE_TOP = 49
const TABLE_BOTTOM = 278
const HEADER_HEIGHT = 12
const MIN_ROW_HEIGHT = 6.5
const LINE_HEIGHT = 3.4
const MAX_CELL_LINES = 1 + Math.floor((TABLE_BOTTOM - TABLE_TOP - HEADER_HEIGHT - MIN_ROW_HEIGHT) / LINE_HEIGHT)
const CELL_FONT_SIZE = 2.9
const TABLE_GAP = 6
const DESCRIPTION_X = 29
const DETAIL_CABLE_X = 93
const SUMMARY_CABLE_X = 12

type TableRow = {
  circuit?: string
  descriptionLines: string[]
  cableLines: string[]
  verticalMetres: number | null
  metres: number | null
  status: string
}
type Table = { title: string; details: boolean; rows: TableRow[] }
type BoardTotals = ReturnType<typeof summarizeCircuitCables>

const shortText = (value: string, limit: number): string => {
  const chars = Array.from(value)
  return chars.length <= limit ? value : `${chars.slice(0, limit - 1).join('')}…`
}

const lengthText = (metres: number | null): string => metres === null ? '-' : formatCableMetres(metres)

const cellTextWidth = (value: string): number => {
  let emWidth = 0
  for (const character of value) {
    emWidth += /[ ilI.,:;!'’|]/u.test(character) ? 0.3
      : /[MWmw@%…]|[^\u0000-\u024f]/u.test(character) ? 1
        : /\p{Lu}/u.test(character) ? 0.72 : 0.55
  }
  return emWidth * CELL_FONT_SIZE
}

const cellLines = (value: string, width: number): string[] => {
  const lines: string[] = []
  for (const paragraph of value.trim().split(/\r?\n/u)) {
    let line = ''
    for (const word of paragraph.match(/\S+/gu) ?? []) {
      const extended = line ? `${line} ${word}` : word
      if (cellTextWidth(extended) <= width) {
        line = extended
        continue
      }
      if (line) lines.push(line)
      line = ''
      for (const character of word) {
        if (cellTextWidth(line + character) > width) {
          lines.push(line)
          line = ''
        }
        line += character
      }
    }
    if (line) lines.push(line)
  }
  const visible = lines.slice(0, MAX_CELL_LINES)
  if (lines.length > visible.length) {
    const last = visible.length - 1
    const tail = Array.from(visible[last])
    while (tail.length && cellTextWidth(`${tail.join('')}…`) > width) tail.pop()
    visible[last] = `${tail.join('').trimEnd()}…`
  }
  return visible
}

const rowHeight = (row: TableRow): number =>
  MIN_ROW_HEIGHT + (Math.max(1, row.descriptionLines.length, row.cableLines.length) - 1) * LINE_HEIGHT

const paginate = (tables: readonly Table[]): Table[][] => {
  const pages: Table[][] = [[]]
  let y = TABLE_TOP
  for (const table of tables) {
    let section: Table | undefined
    for (const row of table.rows) {
      const height = rowHeight(row)
      if (y + height + (section ? 0 : HEADER_HEIGHT) > TABLE_BOTTOM) {
        pages.push([])
        y = TABLE_TOP
        section = undefined
      }
      if (!section) {
        section = { ...table, rows: [] }
        pages.at(-1)!.push(section)
        y += HEADER_HEIGHT
      }
      section.rows.push(row)
      y += height
    }
    y += TABLE_GAP
  }
  return pages
}

const renderTable = ({ title, details, rows }: Table, y: number): string => {
  const cableX = details ? DETAIL_CABLE_X : SUMMARY_CABLE_X
  const header = { size: 2.7, fill: colors.muted, weight: 650 }
  const number = { size: 2.9, anchor: 'end' as const }
  let rowY = y + HEADER_HEIGHT
  return `<g>
    ${text(8, y + 3, title, { size: 3.4, weight: 700 })}
    <rect x="8" y="${y + 5.5}" width="194" height="6.5" rx="0.6" fill="${colors.band}"/>
    ${details ? text(12, y + 9.9, 'Kring', header) + text(DESCRIPTION_X, y + 9.9, 'Omschrijving', header) : ''}
    ${text(cableX, y + 9.9, 'Kabeltype en sectie', header)}
    ${text(137, y + 9.9, 'Stijg/daal', { ...header, anchor: 'end' })}
    ${text(165, y + 9.9, 'Totaal', { ...header, anchor: 'end' })}
    ${text(173, y + 9.9, 'Dekking', header)}
    ${rows.map((row, index) => {
      const height = rowHeight(row)
      const baseline = rowY + 4.45
      const markup = `<g>
        <rect x="8" y="${rowY}" width="194" height="${height}" fill="${index % 2 ? colors.stripe : '#ffffff'}"/>
        ${row.circuit ? text(12, baseline, row.circuit, { size: 3, weight: 700, fill: colors.accent }) : ''}
        ${row.descriptionLines.map((line, index) => text(DESCRIPTION_X, baseline + index * LINE_HEIGHT, line, { size: CELL_FONT_SIZE })).join('')}
        ${row.cableLines.map((line, index) => text(cableX, baseline + index * LINE_HEIGHT, line, { size: CELL_FONT_SIZE })).join('')}
        ${text(137, baseline, lengthText(row.verticalMetres), number)}
        ${text(165, baseline, lengthText(row.metres), { ...number, weight: 700 })}
        ${text(173, baseline, row.status, { size: 2.55, fill: colors.muted })}
      </g>`
      rowY += height
      return markup
    }).join('')}
  </g>`
}

const pageSvg = (board: string, project: string, totals: BoardTotals, tables: readonly Table[], page: number, count: number): string => {
  let y = TABLE_TOP
  const body = tables.map((table) => {
    const markup = renderTable(table, y)
    y += HEADER_HEIGHT + table.rows.reduce((height, row) => height + rowHeight(row), 0) + TABLE_GAP
    return markup
  }).join('')
  const { widthPx, heightPx } = pagePixelSize('portrait')
  const total = totals.measured ? formatCableMetres(totals.metres) : 'Niet geraamd'
  const vertical = lengthText(totals.measured ? totals.verticalMetres : null)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="${widthPx}" height="${heightPx}">
    <rect width="210" height="297" fill="#ffffff"/>
    <rect x="8" y="7" width="194" height="15" rx="1.5" fill="${colors.navy}"/>
    ${text(13, 13.5, 'KABELRAMING', { size: 2.5, weight: 700, fill: colors.light })}
    ${text(13, 18.5, shortText(board, 57), { size: 4, weight: 700, fill: '#ffffff' })}
    ${text(197, 13.5, shortText(project, 50), { size: 2.5, anchor: 'end', fill: colors.light })}
    ${text(197, 18.5, `${page}/${count}`, { size: 2.5, anchor: 'end', fill: '#ffffff' })}
    <rect x="8" y="27" width="194" height="16" rx="1.1" fill="${colors.band}"/>
    ${text(13, 32, totals.measured && totals.complete < totals.count ? 'Deeltotaal per kast' : 'Totaal per kast', { size: 2.6, fill: colors.muted })}
    ${text(13, 38.8, total, { size: 3.6, weight: 700 })}
    ${text(79, 32, 'Waarvan stijg-/daaltraject', { size: 2.6, fill: colors.muted })}
    ${text(79, 38.8, vertical, { size: 3.6, weight: 700 })}
    ${text(149, 32, 'Volledig geraamd', { size: 2.6, fill: colors.muted })}
    ${text(149, 38.8, `${totals.complete} van ${totals.count} kringen`, { size: 3.6, weight: 700 })}
    ${body}
    <path d="M8 282h194" stroke="${colors.rule}" stroke-width="0.3"/>
    ${text(8, 287, `Trajectmeters, inclusief ca. ${METRES_PER_FLOOR} m stijgen of dalen per verdieping.`, { size: 2.45, fill: colors.muted })}
    ${text(8, 291, 'Bij een deelraming bevat het totaal alleen de geraamde trajecten.', { size: 2.45, fill: colors.muted })}
  </svg>`
}

export const buildCableEstimatePages = (
  project: Project, estimates: readonly CircuitCableEstimate[], items: readonly CircuitScheduleEditorItem[]
): DossierCircuitPage[] => {
  const boards = project.electricalProfile?.boards ?? []
  const descriptions = new Map(items.filter(({ kind }) => kind === 'circuit')
    .map((item) => [item.id, circuitScheduleDescription(item)]))
  const byBoard = new Map<string, CircuitCableEstimate[]>(boards.map(({ id }) => [id, []]))
  for (const estimate of estimates) {
    const entries = byBoard.get(estimate.boardId)
    if (entries) entries.push(estimate)
    else byBoard.set(estimate.boardId, [estimate])
  }
  return [...byBoard].flatMap(([boardId, entries]) => {
    if (!entries.length) return []
    const board = cabinetBoardName(boards, boardId)
    const totals = summarizeCircuitCables(entries)
    const tables: Table[] = [
      { title: 'Totalen per kabeltype', details: false, rows: totals.byCable.map((cable) => ({
        descriptionLines: [],
        cableLines: cellLines(cable.cable, 120 - SUMMARY_CABLE_X),
        verticalMetres: cable.measured ? cable.verticalMetres : null,
        metres: cable.measured ? cable.metres : null,
        status: `${cable.complete}/${cable.count} volledig`
      })) },
      { title: 'Raming per kring', details: true, rows: entries.map((estimate) => ({
        circuit: circuitScheduleItemLabel(estimate.id),
        descriptionLines: cellLines(descriptions.get(estimate.id) || '-', DETAIL_CABLE_X - DESCRIPTION_X - 4),
        cableLines: cellLines(estimate.cable, 120 - DETAIL_CABLE_X),
        metres: estimate.metres, verticalMetres: estimate.verticalMetres,
        status: estimate.complete ? 'Volledig' : estimate.metres === null ? 'Niet geraamd' : 'Deelraming'
      })) }
    ]
    const pages = paginate(tables)
    return pages.map((sections, index) => ({
      name: `Kabelraming · ${board}${pages.length > 1 ? ` (${index + 1}/${pages.length})` : ''}`,
      type: 'cable-estimate',
      render: () => pageSvg(board, project.name?.trim() || 'Cadle project', totals, sections, index + 1, pages.length)
    }))
  })
}
