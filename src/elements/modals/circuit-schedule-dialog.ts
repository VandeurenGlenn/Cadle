import { language, uiText } from '../../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import type { CircuitScheduleLayout, ElectricalBoard } from '../../types.js'
import {
  cabinetBoardName, cabinetDeviceRating, cabinetLayoutItems, cabinetModulesPerRow, cabinetRowLabels, cabinetRowTitle, cabinetSymbols, circuitScheduleDescription, circuitScheduleDescriptionLabel,
  canAssignCabinetRail, circuitScheduleItemLabel, configuredCabinetItems, moveCabinetGroup, moveCabinetItem,
  packCircuitCabinetRows, type CabinetItem, type CabinetRow, type CircuitScheduleEditorItem, type CircuitScheduleNoteEdit, type CircuitScheduleRailEdit
} from '../../editor/circuit-schedule-page.js'
import { cabinetCircuitSymbols } from '../../editor/cabinet-circuit-symbols.js'
import { dossierColors as colors } from '../../editor/export/dossier-page-svg.js'
import styles from './circuit-schedule-dialog.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }

type CabinetTarget = { boardId: string; row: number; column: number; span: number }
type CabinetPointer = { id: number; item: CabinetItem; x: number; y: number; grab: number; moving: boolean; toggle: boolean }

const applyDescriptionDraft = (item: CabinetItem, edit: CircuitScheduleNoteEdit | undefined): CabinetItem => edit
  ? { ...item, ...(edit.note !== undefined ? { note: edit.note || undefined } : {}),
      ...(edit.symbolChoice !== undefined ? { symbolChoice: edit.symbolChoice } : {}) } : item

@customElement('circuit-schedule-dialog')
export class CircuitScheduleDialog extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ attribute: false }) accessor items: CircuitScheduleEditorItem[] = []
  @property({ attribute: false }) accessor layout: CircuitScheduleLayout = {}
  @property({ attribute: false }) accessor boards: ElectricalBoard[] = []
  @property({ attribute: false }) accessor requestNoteEdit: ((item: CircuitScheduleEditorItem) => Promise<CircuitScheduleNoteEdit | null>) | undefined
  @property() accessor projectName = ''
  @property({ attribute: false }) private accessor rows: CabinetItem[] = []
  @property({ type: Number }) private accessor modulesPerRow: 18 | 24 = 24
  @property({ attribute: false }) private accessor boardModulesPerRow: Record<string, 18 | 24> = {}
  @property({ attribute: false }) private accessor selectedIds: string[] = []
  @property({ type: Boolean, attribute: false }) private accessor multiSelect = false
  @property({ attribute: false }) private accessor target: CabinetTarget | null = null
  @property() private accessor announcement = ''
  #pointer: CabinetPointer | null = null
  #noteEdits = new Map<string, CircuitScheduleNoteEdit>()
  #railEdits = new Map<string, CircuitScheduleRailEdit>()

  static styles = [styles, settingsStyle]

  onChange(property: string) {
    if (property === 'open') {
      this.toggleAttribute('data-open', this.open)
      this.setAttribute('aria-hidden', String(!this.open))
      if (this.isConnected) {
        this.#pointer = null
        this.#noteEdits = new Map()
        this.#railEdits = new Map()
        this.selectedIds = []
        this.multiSelect = false
        this.target = null
        this.announcement = ''
      }
    }
    if ((property === 'open' || property === 'items' || property === 'layout') && this.open) this.#sync()
  }

  #sync() {
    this.modulesPerRow = this.layout?.modulesPerRow === 18 ? 18 : 24
    this.boardModulesPerRow = { ...this.layout?.boardModulesPerRow }
    this.rows = configuredCabinetItems(this.items, this.layout ?? {}).map((item) => {
      const rail = this.#railEdits.get(item.id)
      return applyDescriptionDraft(rail ? { ...item, railId: rail.railId, implicitRail: false } : item, this.#noteEdits.get(item.id))
    })
  }

  #close = () => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))

  #width(boardId: string) {
    return cabinetModulesPerRow({ modulesPerRow: this.modulesPerRow, boardModulesPerRow: this.boardModulesPerRow }, boardId)
  }

  #boardRows(boardId: string) {
    return packCircuitCabinetRows(this.rows.filter((row) => row.boardId === boardId), this.#width(boardId),
      this.boards.filter((board) => board.id === boardId), true)
  }

  #selectedGroup(item: CabinetItem) {
    const ids = this.selectedIds.includes(item.id) ? new Set(this.selectedIds) : new Set([item.id])
    return this.#boardRows(item.boardId).flatMap(({ cells }) => cells.filter(({ item }) => ids.has(item.id)))
  }

  #selectedItem() {
    return this.rows.find(({ id }) => id === this.selectedIds[0])
  }

  #setWidth(value: string, boardId?: string) {
    const width = value === '18' ? 18 : 24
    if (boardId) this.boardModulesPerRow = { ...this.boardModulesPerRow, [boardId]: width }
    else this.modulesPerRow = width
    this.rows = this.rows.map((item) => {
      const gapBefore = Math.min(item.gapBefore, this.#width(item.boardId))
      return gapBefore === item.gapBefore ? item : { ...item, gapBefore }
    })
  }

  #applyMove(item: CabinetItem, target: CabinetTarget) {
    if (item.boardId !== target.boardId) return false
    const width = this.#width(item.boardId)
    const currentRows = this.#boardRows(item.boardId)
    const ids = this.selectedIds.includes(item.id) ? this.selectedIds : [item.id]
    const boardRows = ids.length > 1 ? moveCabinetGroup(currentRows, width, ids, target.row, target.column)
      : moveCabinetItem(currentRows, width, item.id, target.row, target.column)
    if (!boardRows) {
      const destination = currentRows[target.row]
      if (ids.length > 1 || (destination && !destination.cells.some(({ item: device }) => device.id === item.id))) {
        this.announcement = destination ? uiText(`Not enough free modules on ${cabinetRowTitle(destination, target.row, language)}.`, `Onvoldoende vrije modules op ${cabinetRowTitle(destination, target.row, language)}.`)
          : uiText('Not enough free modules for this selection.', 'Onvoldoende vrije modules voor deze selectie.')
      }
      return false
    }
    for (const id of ids) {
      const updated = boardRows.find((row) => row.id === id)
      const previous = this.rows.find((row) => row.id === id)
      if (!updated?.railId || (updated.railId === previous?.railId && updated.implicitRail === previous?.implicitRail)) continue
      const original = this.items.find((row) => row.id === id)
      if (original?.railId === updated.railId && !original.implicitRail) this.#railEdits.delete(id)
      else this.#railEdits.set(id, { id, boardId: item.boardId, railId: updated.railId })
    }
    let index = 0
    this.rows = this.rows.map((row) => row.boardId === item.boardId ? boardRows[index++] : row)
    for (const [index, row] of this.#boardRows(item.boardId).entries()) {
      const moved = row.cells.find((cell) => cell.item.id === item.id)
      if (moved) this.announcement = ids.length > 1 ? uiText(`${ids.length} devices moved to ${cabinetRowTitle(row, index, language)}.`, `${ids.length} toestellen verplaatst naar ${cabinetRowTitle(row, index, language)}.`)
        : `${circuitScheduleItemLabel(item.id)} · ${cabinetRowTitle(row, index, language)} · module ${moved.start}.`
    }
    return true
  }

  #targetAt(event: MouseEvent, item: CabinetItem, grab = 0): CabinetTarget | null {
    const hit = this.shadowRoot?.elementFromPoint(event.clientX, event.clientY)
    const rail = hit?.closest<HTMLElement>('[data-row]')
    if (!rail || rail.closest<HTMLElement>('.cabinet-board')?.dataset.boardId !== item.boardId) return null
    const width = this.#width(item.boardId)
    const selection = this.selectedIds.includes(item.id) ? this.rows.filter((row) => this.selectedIds.includes(row.id)) : [item]
    const span = selection.reduce((total, device) => total + Math.max(1, Math.ceil(device.modules)), 0)
    if (!span || span > width) return null
    const rect = rail.getBoundingClientRect()
    const slot = Math.floor(((event.clientX - rect.left - rail.clientLeft) / rail.clientWidth) * width)
    const column = Math.max(0, Math.min(slot - grab, width - span))
    return { boardId: item.boardId, row: Number(rail.dataset.row), column, span }
  }

  #pick(item: CabinetItem, toggle = this.multiSelect) {
    if (!toggle) {
      this.selectedIds = this.selectedIds.length === 1 && this.selectedIds[0] === item.id ? [] : [item.id]
      return
    }
    if (this.selectedIds.includes(item.id)) {
      this.selectedIds = this.selectedIds.filter((id) => id !== item.id)
      return
    }
    const selected = this.#selectedItem()
    if (selected?.boardId === item.boardId && (!canAssignCabinetRail(item) || !canAssignCabinetRail(selected) || item.boardId === 'unassigned')) {
      this.announcement = uiText('Select circuits, RCDs or PV breakers on the same board to move them together.', 'Selecteer kringen, differentiëlen of PV-automaten in dezelfde kast om ze samen te verplaatsen.')
      return
    }
    this.selectedIds = selected?.boardId === item.boardId ? [...this.selectedIds, item.id] : [item.id]
    this.announcement = `${this.selectedIds.length} ${this.selectedIds.length === 1 ? uiText('device selected', 'toestel geselecteerd') : uiText('devices selected', 'toestellen geselecteerd')}.`
  }

  #pointerDown(event: PointerEvent, item: CabinetItem, span: number) {
    if (event.button !== 0 || !event.isPrimary || item.modules > this.#width(item.boardId)) return
    const device = event.currentTarget as HTMLButtonElement
    const bounds = device.getBoundingClientRect()
    const grab = Math.min(span - 1, Math.floor((event.clientX - bounds.left) * span / bounds.width))
    device.closest('.cabinet-preview')!.setPointerCapture(event.pointerId)
    this.#pointer = { id: event.pointerId, item, x: event.clientX, y: event.clientY, grab, moving: false,
      toggle: this.multiSelect || event.ctrlKey || event.metaKey }
  }

  #pointerMove = (event: PointerEvent) => {
    const pointer = this.#pointer
    if (!pointer || pointer.id !== event.pointerId) return
    if (!pointer.moving) {
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 4) return
      pointer.moving = true
      if (!this.selectedIds.includes(pointer.item.id)) this.selectedIds = [pointer.item.id]
      for (const cell of this.#selectedGroup(pointer.item)) {
        if (cell.item.id === pointer.item.id) break
        pointer.grab += cell.span
      }
    }
    const target = this.#targetAt(event, pointer.item, pointer.grab)
    if (target?.row !== this.target?.row || target?.column !== this.target?.column) this.target = target
  }

  #pointerEnd = (event: PointerEvent) => {
    const pointer = this.#pointer
    if (!pointer || pointer.id !== event.pointerId) return
    this.#pointer = null
    this.target = null
    if (pointer.moving) {
      const target = event.type === 'pointerup' && this.#targetAt(event, pointer.item, pointer.grab)
      if (target && this.#applyMove(pointer.item, target)) this.selectedIds = []
    } else if (event.type === 'pointerup') {
      const selected = this.#selectedItem()
      const target = !pointer.toggle && selected && !this.selectedIds.includes(pointer.item.id) && this.#targetAt(event, selected)
      if (selected && target) {
        if (this.#applyMove(selected, target)) this.selectedIds = []
      } else this.#pick(pointer.item, pointer.toggle)
    }
  }

  #placeSelected = (event: MouseEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-row]') || event.target.closest('button')) return
    const selected = this.#selectedItem()
    const target = selected && this.#targetAt(event, selected)
    if (selected && target && this.#applyMove(selected, target)) this.selectedIds = []
  }

  async #editNote(item: CabinetItem) {
    this.selectedIds = []
    const edits = this.#noteEdits
    const edit = await this.requestNoteEdit?.(item)
    if (!edit || !this.open || this.#noteEdits !== edits) return
    const draft = { ...edits.get(item.id), id: item.id }
    if (edit.note !== undefined) draft.note = edit.note
    if (edit.symbolChoice !== undefined) draft.symbolChoice = edit.symbolChoice
    edits.set(item.id, draft)
    this.rows = this.rows.map((row) => row.id === item.id ? applyDescriptionDraft(row, edit) : row)
  }

  async #moveByKey(event: KeyboardEvent, item: CabinetItem, row: number, column: number) {
    if (!this.selectedIds.includes(item.id)) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      this.selectedIds = []
      return
    }
    const steps: Record<string, [number, number]> = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    const step = steps[event.key]
    if (!step) return
    event.preventDefault()
    event.stopPropagation()
    const width = this.#width(item.boardId)
    const group = this.#selectedGroup(item)
    const span = group.reduce((total, cell) => total + cell.span, 0)
    const reference = group.length > 1 ? group[0].start - 1 : column
    let targetRow = row + step[0]
    const rows = this.#boardRows(item.boardId)
    while (step[0] && rows[targetRow] && !rows[targetRow].railId && !rows[targetRow].cells.length) targetRow += step[0]
    const target = { boardId: item.boardId, row: targetRow, column: reference + step[1], span }
    if (target.row < 0 || target.column < 0 || target.column + span > width || !this.#applyMove(item, target)) return
    await this.rendered
    this.shadowRoot?.querySelector<HTMLButtonElement>(`[data-item-id="${CSS.escape(item.id)}"]`)?.focus()
  }

  #save = () => {
    const layout: CircuitScheduleLayout = {
      ...this.layout,
      modulesPerRow: this.modulesPerRow,
      boardModulesPerRow: this.boardModulesPerRow,
      items: cabinetLayoutItems(this.rows)
    }
    const notes = [...this.#noteEdits.values()]
    const rails = [...this.#railEdits.values()]
    this.dispatchEvent(new CustomEvent('saved', { bubbles: true, composed: true, detail: { layout, notes, rails } }))
  }

  #print = () => {
    const preview = this.shadowRoot?.querySelector('.cabinet-preview')?.cloneNode(true) as HTMLElement | undefined
    if (!preview) return
    const printWindow = window.open('', '_blank')
    if (!printWindow) {
      this.announcement = uiText('Allow the print window to print the board layout.', 'Sta het afdrukvenster toe om de kastlayout af te drukken.')
      return
    }
    printWindow.opener = null
    const document = printWindow.document
    document.documentElement.lang = 'nl'
    document.title = this.projectName ? `Kastlayout · ${this.projectName}` : uiText('Board layout', 'Kastlayout')
    const heading = document.createElement('h1')
    heading.textContent = document.title
    const style = document.createElement('style')
    style.textContent = `
      @page { size: A4 portrait; margin: 8mm 5mm; }
      body { margin: 0; color: ${colors.ink}; background: white; font: 11pt system-ui, sans-serif; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
      h1 { padding-bottom: 3mm; border-bottom: 1.5mm solid ${colors.accent}; color: ${colors.navy}; font-size: 19pt; }
      h4 { margin: 0; padding: 2mm 3mm; border-left: 1.5mm solid ${colors.accent}; background: ${colors.band}; color: ${colors.navy}; font-size: 13pt; break-after: avoid; }
      .cabinet-board { margin: 0 0 7mm; }
      .cabinet-rail { break-inside: avoid; }
      .cabinet-row-heading { display: flex; justify-content: space-between; margin: 3mm 0 1mm; color: ${colors.accent}; font-size: 9pt; font-weight: 600; }
      .cabinet-row { display: grid; grid-template-columns: repeat(var(--modules), minmax(0, 1fr)); grid-template-rows: auto auto auto 1fr; row-gap: 0.5mm; position: relative; min-height: 27mm; border: 1px solid ${colors.rule}; background: ${colors.stripe}; }
      .cabinet-slot { grid-row: 1 / -1; border-right: 1px solid ${colors.rule}; }
      .cabinet-device { grid-row: 1 / -1; z-index: 1; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: subgrid; align-items: start; justify-items: center; margin: 1mm 0.3mm; padding: 1mm 0.5mm; min-width: 0; overflow: hidden; border: 1px solid ${colors.muted}; border-radius: 1mm; background: ${colors.band}; color: ${colors.ink}; font-size: 9pt; }
      .cabinet-device[data-kind='differential'] { border-color: ${colors.accent}; background: ${colors.highlight}; }
      .cabinet-device[data-kind='breaker'] { border-color: #b67817; background: #fff3dc; }
      .cabinet-device[data-kind='residual-breaker'] { border-color: #7856a6; background: #f1eafb; }
      .cabinet-device[data-kind='meter-breaker'] { border-color: #3c7950; background: #e7f2e9; }
      .cabinet-device small, .overflow-warning { font-size: 8pt; }
      .device-rating { grid-row: 3; max-width: 100%; text-align: center; overflow-wrap: anywhere; }
      .device-label { grid-row: 2; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .device-symbols { grid-row: 1; display: flex; flex-wrap: wrap; justify-content: center; min-height: 3mm; column-gap: 0.6mm; }
      .device-symbol { width: 3mm; height: 3mm; }
      .device-note { grid-row: 4; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; max-width: 100%; margin-top: 2mm; text-align: center; font-size: 8pt; line-height: 1.15; white-space: pre-line; }
      @media screen { body { box-sizing: border-box; max-width: 210mm; margin: 8mm auto; padding: 0 5mm; } }
    `
    preview.querySelectorAll('label, .cabinet-new-row, .drop-target, .edit-description, .remove-rail').forEach((element) => element.remove())
    for (const device of preview.querySelectorAll<HTMLButtonElement>('.cabinet-device')) {
      const block = document.createElement('div')
      block.className = device.className
      block.dataset.kind = device.dataset.kind
      block.dataset.itemId = device.dataset.itemId
      block.style.gridColumn = device.style.gridColumn
      block.append(...device.childNodes)
      device.replaceWith(block)
    }
    for (const rail of preview.querySelectorAll<HTMLElement>('.cabinet-row')) {
      const width = Number(rail.style.getPropertyValue('--modules'))
      for (let column = 1; column < width; column++) {
        const slot = document.createElement('span')
        slot.className = 'cabinet-slot'
        slot.style.gridColumn = String(column)
        rail.append(slot)
      }
    }
    document.head.append(style)
    document.body.replaceChildren(heading, preview)
    printWindow.focus()
    printWindow.print()
  }

  #dropIndicator(boardId: string, row: number) {
    if (this.target?.boardId !== boardId || this.target.row !== row || !this.#pointer) return ''
    return html`<span aria-hidden="true" class="drop-target" style=${`grid-column:${this.target.column + 1} / span ${this.target.span}`}></span>`
  }

  #renderRow(boardId: string, width: number, row: CabinetRow, index: number, canRemove: boolean) {
    const labels = cabinetRowLabels(row)
    return html`
      <div class="cabinet-rail">
        <div class="cabinet-row-heading">
          <span>${cabinetRowTitle(row, index, language)}</span>
          <span>${row.used}/${width} modules
            ${canRemove ? html`<button type="button" class="remove-rail" aria-label=${uiText(`Remove ${cabinetRowTitle(row, index, language)}`, `${cabinetRowTitle(row, index, language)} verwijderen`)}
              @click=${(event: Event) => {
                event.stopPropagation()
                if (row.cells.length) {
                  this.announcement = uiText('This rail is occupied. Move the devices and save the layout first.', 'Deze rail is bezet. Verplaats de toestellen eerst en sla de indeling op.')
                  return
                }
                this.dispatchEvent(new CustomEvent('schedule-rail-removed', {
                  bubbles: true, composed: true, detail: { boardId, railId: row.railId }
                }))
              }}>${uiText('Delete', 'Verwijderen')}</button>` : ''}
          </span>
        </div>
        <div class="cabinet-row" data-row=${index} data-cabinet-row=${row.number ?? index + 1} style=${`--modules:${width}`}>
          ${row.cells.map(({ item, start, span }, cellIndex) => {
            const label = circuitScheduleDescriptionLabel(item, language)
            const note = circuitScheduleDescription(item)
            const symbols = cabinetSymbols(item)
            const symbolLabels = symbols.map((symbol) => cabinetCircuitSymbols[symbol].label).filter((label) => label !== item.title)
            const description = [note || item.title, ...symbolLabels, item.subtitle].join(' · ')
            const gridColumn = `grid-column:${start} / span ${span}`
            return html`
              <button type="button" class="cabinet-device" data-kind=${item.kind} data-item-id=${item.id}
                style=${gridColumn}
                title=${description} aria-label=${`${description} · ${cabinetRowTitle(row, index, language)}, module ${start}`}
                aria-pressed=${String(this.selectedIds.includes(item.id))}
                @pointerdown=${(event: PointerEvent) => this.#pointerDown(event, item, span)}
                @click=${(event: MouseEvent) => { if (!event.detail) this.#pick(item, this.multiSelect || event.ctrlKey || event.metaKey) }}
                @keydown=${(event: KeyboardEvent) => this.#moveByKey(event, item, index, start - 1)}>
                <span class="device-symbols" aria-hidden="true">
                  ${symbols.map((symbol) => html`<svg class="device-symbol" data-symbol=${symbol} viewBox="0 0 24 24"
                    fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d=${cabinetCircuitSymbols[symbol].path}></path></svg>`)}
                </span>
                <strong class="device-label">${labels[cellIndex]}</strong>
                <small class="device-rating">${cabinetDeviceRating(item)}</small>
                ${note ? html`<span class="device-note">${note}</span>` : ''}
              </button>
              ${label ? html`
                <button type="button" class="edit-description" style=${gridColumn}
                  title="${uiText('Edit description', 'Omschrijving bewerken')}" aria-label=${uiText(`Edit description for ${label}`, `Omschrijving ${label} bewerken`)}
                  @click=${() => this.#editNote(item)}><custom-icon icon="edit" aria-hidden="true"></custom-icon></button>` : ''}`
          })}
          ${this.#dropIndicator(boardId, index)}
        </div>
        ${row.used > width ? html`<p class="overflow-warning">${uiText('A device exceeds the selected row width. Check the board width.', 'Een toestel is breder dan de gekozen rij. Controleer de kastbreedte.')}</p>` : ''}
      </div>`
  }

  render() {
    if (!this.open) return html``

    return html`
      <div class="panel" role="dialog" aria-modal="true" aria-label="${uiText('Board layout planner', 'Kastlayoutplanner')}">
        <header>
          <div><h3>${uiText('Board layout planner', 'Kastlayoutplanner')}</h3><p>${uiText('Ctrl/Cmd-click or enable multiple selection. Drag a selected device to move the entire selection.', 'Selecteer met Ctrl/Cmd-klik of zet meervoudig selecteren aan. Sleep daarna een geselecteerd toestel om de hele selectie te verplaatsen.')}</p></div>
          <button type="button" @click=${this.#close}>${uiText('Close', 'Sluiten')}</button>
        </header>
        <div class="settings">
          <label>
            <span>${uiText('Board width', 'Kastbreedte')}</span>
            <select @change=${(event: Event) => this.#setWidth((event.target as HTMLSelectElement).value)}>
              <option value="18" .selected=${this.modulesPerRow === 18}>18 modules</option>
              <option value="24" .selected=${this.modulesPerRow === 24}>24 modules</option>
            </select>
          </label>
          <p>${uiText('Row 1 is at the bottom. Only empty rails can be removed. Use Enter and the arrow keys to move devices with the keyboard.', 'Rij 1 staat onderaan. Alleen lege rails kunnen worden verwijderd. Gebruik Enter en de pijltjestoetsen om toestellen met het toetsenbord te verplaatsen.')}</p>
          <button type="button" class="selection-mode" aria-pressed=${String(this.multiSelect)} @click=${() => {
            this.multiSelect = !this.multiSelect
            if (!this.multiSelect) this.selectedIds = []
          }}>${uiText('Multiple selection', 'Meervoudig selecteren')}</button>
        </div>
        <div class="layout">
          <div class="cabinet-preview" aria-label="${uiText('Module layout by board', 'Module-indeling per kast')}"
            @pointermove=${this.#pointerMove} @pointerup=${this.#pointerEnd} @pointercancel=${this.#pointerEnd}
            @lostpointercapture=${this.#pointerEnd} @click=${this.#placeSelected}>
            ${[...new Set([...this.rows.map((row) => row.boardId), ...this.boards.map((board) => board.id)])].map((boardId) => {
              const name = cabinetBoardName(this.boards, boardId)
              const width = this.#width(boardId)
              const rows = this.#boardRows(boardId)
              const vacantRow = rows.findIndex((row) => !row.railId && !row.cells.length && !row.overflow)
              const nextRow = vacantRow >= 0 ? (rows[vacantRow].number ?? vacantRow + 1)
                : Math.max(0, ...rows.map((row, index) => row.number ?? index + 1)) + 1
              const targetRow = vacantRow >= 0 ? vacantRow : rows.length
              const board = this.boards.find((entry) => entry.id === boardId)
              return html`
                <section class="cabinet-board" data-board-id=${boardId}>
                  <h4>${name}</h4>
                  ${boardId !== 'unassigned' ? html`<label><span>${uiText('Modules per row', 'Modules per rij')}</span>
                    <select aria-label=${uiText(`Modules per row for ${name}`, `Modules per rij voor ${name}`)}
                      @change=${(event: Event) => this.#setWidth((event.target as HTMLSelectElement).value, boardId)}>
                      <option value="18" .selected=${width === 18}>18 modules</option>
                      <option value="24" .selected=${width === 24}>24 modules</option>
                    </select></label>` : ''}
                  ${boardId !== 'unassigned' ? html`
                    <button type="button" class="cabinet-new-row" data-row=${targetRow}
                      aria-label=${uiText(`Add row ${nextRow} to ${name}`, `Rij ${nextRow} toevoegen aan ${name}`)} style=${`--modules:${width}`}
                      @click=${() => this.dispatchEvent(new CustomEvent('schedule-rail-added', {
                        bubbles: true, composed: true, detail: { boardId }
                      }))}>
                      <span>${uiText('Row', 'Rij')} ${nextRow} ${uiText('add', 'toevoegen')}</span>
                      ${this.#dropIndicator(boardId, targetRow)}
                    </button>` : html`
                    <div class="cabinet-new-row" data-row=${targetRow} style=${`--modules:${width}`}>
                      <span>${uiText('Row', 'Rij')} ${nextRow} ${uiText('add', 'toevoegen')}</span>
                      ${this.#dropIndicator(boardId, targetRow)}
                    </div>`}
                  ${rows.map((row, index) => ({ row, index })).reverse()
                    .filter(({ row }) => row.railId || row.cells.length)
                    .map(({ row, index }) => this.#renderRow(boardId, width, row, index,
                      Boolean(board && board.rails.length > 1 && row.railId && !row.overflow &&
                        board.rails.some((rail) => rail.id === row.railId) &&
                        !rows.some((entry) => entry.overflow && entry.railId === row.railId))))}
                </section>`
            })}
          </div>
          ${!this.rows.length ? html`<p>${uiText('No devices to arrange yet.', 'Er zijn nog geen toestellen om in te delen.')}</p>` : ''}
        </div>
        <footer>
          <span class="announcement" role="status">${this.announcement}</span>
          <button type="button" ?disabled=${!this.rows.length} @click=${this.#print}>${uiText('Print board layout', 'Kastlayout afdrukken')}</button>
          <button type="button" @click=${this.#close}>${uiText('Cancel', 'Annuleren')}</button>
          <button class="primary" type="button" @click=${this.#save}>${uiText('Save layout', 'Indeling opslaan')}</button>
        </footer>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'circuit-schedule-dialog': CircuitScheduleDialog
  }
}
