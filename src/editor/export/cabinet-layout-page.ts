import type { Project } from '../../types.js'
import { cabinetCircuitSymbols } from '../cabinet-circuit-symbols.js'
import {
  cabinetBoardName, cabinetDeviceRating, cabinetModulesPerRow, cabinetRowLabels, cabinetRowTitle, cabinetSymbols, circuitScheduleDescription, configuredCabinetItems, packCircuitCabinetRows,
  type CabinetRow, type CircuitScheduleEditorItem
} from '../circuit-schedule-page.js'
import { dossierText as text, type DossierCircuitPage } from './dossier-page-svg.js'

const LEFT = 8
const RAIL_WIDTH = 194
const BODY_TOP = 31
const BODY_HEIGHT = 251
const RAIL_HEIGHT = 43
const MODULE_HEIGHT = 34
const NOTE_GAP = 1.5
const NOTE_LINE_HEIGHT = 3.8
const NOTE_LINE_CHARS = 30

type Note = { id: string; lines: string[] }
type NotePair = { notes: Note[]; lineCount: number }
type RailFragment = { row: CabinetRow; number: number; continued: boolean; pairs: NotePair[] }

const noteLines = (note: string, lineChars = NOTE_LINE_CHARS): string[] => note.split(/\r\n?|\n/).flatMap((paragraph) => {
  const words = paragraph.match(new RegExp(`\\S{1,${lineChars}}`, 'gu')) ?? []
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    if (line && Array.from(line).length + Array.from(word).length + 1 > lineChars) {
      lines.push(line)
      line = ''
    }
    line = line ? `${line} ${word}` : word
  }
  return [...lines, line]
})

const notePairs = (row: CabinetRow): NotePair[] => {
  const labels = cabinetRowLabels(row)
  const notes = row.cells.flatMap(({ item }, index) => {
    const note = circuitScheduleDescription(item)
    return note ? [{ id: labels[index], lines: noteLines(note) }] : []
  })
  const pairs: NotePair[] = []
  for (let index = 0; index < notes.length; index += 2) {
    const pair = notes.slice(index, index + 2)
    pairs.push({ notes: pair, lineCount: Math.max(...pair.map(({ lines }) => lines.length)) })
  }
  return pairs
}

const pairHeight = (lineCount: number) => NOTE_GAP + lineCount * NOTE_LINE_HEIGHT

const paginateRails = (rows: readonly CabinetRow[]): RailFragment[][] => {
  const pages: RailFragment[][] = [[]]
  let remaining = BODY_HEIGHT
  const newPage = () => {
    pages.push([])
    remaining = BODY_HEIGHT
  }
  const addRail = (row: CabinetRow, number: number, continued: boolean) => {
    const fragment: RailFragment = { row, number, continued, pairs: [] }
    pages.at(-1)!.push(fragment)
    remaining -= RAIL_HEIGHT
    return fragment
  }

  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]
    const pairs = notePairs(row)
    const height = RAIL_HEIGHT + pairs.reduce((sum, pair) => sum + pairHeight(pair.lineCount), 0)
    if (remaining < Math.min(height, BODY_HEIGHT)) newPage()
    let fragment = addRail(row, index + 1, false)

    for (const pair of pairs) {
      let offset = 0
      while (offset < pair.lineCount) {
        let capacity = Math.floor((remaining - NOTE_GAP) / NOTE_LINE_HEIGHT)
        if (capacity < 1) {
          newPage()
          fragment = addRail(row, index + 1, true)
          capacity = Math.floor((remaining - NOTE_GAP) / NOTE_LINE_HEIGHT)
        }
        const lineCount = Math.min(capacity, pair.lineCount - offset)
        fragment.pairs.push({
          notes: pair.notes.map(({ id, lines }) => ({ id, lines: lines.slice(offset, offset + lineCount) })),
          lineCount
        })
        remaining -= pairHeight(lineCount)
        offset += lineCount
      }
    }
  }
  return pages
}

const railSvg = (fragment: RailFragment, width: 18 | 24, y: number): string => {
  const railY = y + 6
  const slot = RAIL_WIDTH / width
  const labels = cabinetRowLabels(fragment.row)
  return `<g>
    ${text(LEFT, y + 3, `${cabinetRowTitle(fragment.row, fragment.number - 1)}${fragment.continued ? ' · vervolg' : ''}`, { size: 3.4, weight: 700 })}
    ${text(LEFT + RAIL_WIDTH, y + 3, `${fragment.row.used}/${width} modules`, { size: 2.7, fill: '#625850', anchor: 'end' })}
    <rect x="${LEFT}" y="${railY}" width="${RAIL_WIDTH}" height="${MODULE_HEIGHT}" rx="0.6" fill="#ffffff" stroke="#958780" stroke-width="0.3"/>
    ${Array.from({ length: width - 1 }, (_, index) => {
      const x = LEFT + (index + 1) * slot
      return `<path d="M${x} ${railY}v${MODULE_HEIGHT}" stroke="#cfc5bf" stroke-width="0.22"/>`
    }).join('')}
    ${fragment.row.cells.map(({ item, start, span }, index) => {
      const x = LEFT + (start - 1) * slot
      const cellWidth = Math.min(span, width - start + 1) * slot
      const middle = x + cellWidth / 2
      const differential = item.kind === 'differential'
      const singleModule = cellWidth < 14
      const symbols = cabinetSymbols(item)
      const iconSize = 3.2
      const iconsWidth = symbols.length * (iconSize + 0.6)
      const labelWidth = labels[index].length * 1.8
      const stackIcons = iconsWidth > 0 && iconsWidth + labelWidth > cellWidth - 1.6
      const iconsX = middle - (stackIcons ? (iconsWidth - 0.6) / 2 : (iconsWidth + labelWidth) / 2)
      const labelX = stackIcons ? middle : middle + iconsWidth / 2
      const ratingLines = singleModule ? [item.poles, item.ratedCurrent, item.sensitivity].filter(Boolean)
        : item.sensitivity && cellWidth < 23 ? [`${item.poles} ${item.ratedCurrent}`, item.sensitivity]
          : [cabinetDeviceRating(item)]
      const labelY = railY + (stackIcons ? 12 : ratingLines.length > 1 ? 10 : 14)
      const icons = symbols.map((symbol, symbolIndex) => `<svg data-symbol="${symbol}" x="${iconsX + (iconSize + 0.6) * symbolIndex}"
        y="${stackIcons ? railY + 3.5 : labelY - iconSize + 0.5}" width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24"
        fill="none" stroke="#201a17" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${cabinetCircuitSymbols[symbol].path}"/></svg>`).join('')
      const rating = ratingLines.map((line, lineIndex) => text(middle, labelY + (ratingLines.length === 1 ? 5 : 4) + lineIndex * 3.2,
        line, { size: ratingLines.length === 1 ? 2.8 : 2.5, anchor: 'middle' })).join('')
      const description = circuitScheduleDescription(item)
      const lineChars = Math.max(2, Math.floor((cellWidth - 1.6) / 1.4))
      const descriptionLines = description ? noteLines(description, lineChars) : []
      const preview = descriptionLines.slice(0, 2)
      if (descriptionLines.length > preview.length) preview[preview.length - 1] = `${Array.from(preview.at(-1)!).slice(0, lineChars - 1).join('')}…`
      const descriptionSvg = preview.map((line, lineIndex) => text(middle, railY + 25 + lineIndex * 2.8,
        line, { size: 2.3, anchor: 'middle' })).join('')
      return `
        <rect x="${x + 0.3}" y="${railY + 1}" width="${cellWidth - 0.6}" height="${MODULE_HEIGHT - 2}" rx="0.7"
          fill="${differential ? '#f5e1d5' : '#f1ebe7'}" stroke="${differential ? '#9a4c26' : '#786961'}" stroke-width="0.35"/>
        ${icons}${text(labelX, labelY, labels[index], { size: 3.5, weight: 700, anchor: 'middle' })}
        ${rating}${descriptionSvg}`
    }).join('')}
  </g>`
}

const notesSvg = (pair: NotePair, y: number): string => pair.notes.map(({ id, lines }, column) => {
  if (!lines.length) return ''
  const x = LEFT + column * 100
  return `<g>
    ${text(x, y + 3, id, { size: 2.85, weight: 700, fill: '#8b4525' })}
    ${lines.map((line, index) => text(x + 12, y + 3 + index * NOTE_LINE_HEIGHT, line, { size: 2.75 })).join('')}
  </g>`
}).join('')

const shortTitle = (value: string, limit: number): string => {
  const chars = Array.from(value)
  return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : value
}

const pageSvg = (name: string, project: string, width: 18 | 24, rails: readonly RailFragment[], pageNumber: number, pageCount: number): string => {
  let y = BODY_TOP
  const body = rails.map((rail) => {
    const graphic = railSvg(rail, width, y)
    y += RAIL_HEIGHT
    const notes = rail.pairs.map((pair) => {
      const markup = notesSvg(pair, y)
      y += pairHeight(pair.lineCount)
      return markup
    }).join('')
    return graphic + notes
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="2480" height="3508">
    <rect width="210" height="297" fill="#ffffff"/>
    <rect x="8" y="7" width="194" height="16" rx="1.5" fill="#2d231c"/>
    ${text(13, 13.5, 'KASTLAYOUT', { size: 2.5, weight: 700, fill: '#dacbc1' })}
    ${text(13, 19, shortTitle(name, 39), { size: 4.1, weight: 700, fill: '#ffffff' })}
    ${text(197, 13.5, shortTitle(project, 40), { size: 2.5, anchor: 'end', fill: '#dacbc1' })}
    ${text(197, 19, `${pageNumber}/${pageCount}`, { size: 2.5, anchor: 'end', fill: '#ffffff' })}
    ${body}
    <path d="M8 286h194" stroke="#dbd0c8" stroke-width="0.3"/>
    ${text(8, 291, 'Rij 1 staat onderaan. Modulebreedtes zijn gebaseerd op het pooltal.', { size: 2.4, fill: '#625850' })}
    ${text(202, 291, `${width} modules per rij`, { size: 2.4, anchor: 'end', fill: '#625850' })}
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
    const pages = paginateRails(rows)
    return pages.map((rails, index) => ({
      name: `Kastlayout · ${name}${pages.length > 1 ? ` (${index + 1}/${pages.length})` : ''}`,
      type: 'cabinet',
      render: () => pageSvg(name, projectName, width, rails, index + 1, pages.length)
    }))
  })
}
