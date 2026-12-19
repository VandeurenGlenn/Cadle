import settingsStyle from '../elements/modals/settings-style.css' with { type: 'css' }
import { language, uiText } from '../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import type { CircuitScheduleLayout, ElectricalBoard, Project } from '../types.js'
import { cabinetLayoutItems, cabinetModulesPerRow, circuitScheduleDescription, circuitScheduleDescriptionLabel, circuitScheduleItemLabel, configuredScheduleItems, isCabinetDevice, linkCircuitScheduleProtections, type CabinetItem, type CircuitScheduleEditorItem } from '../editor/circuit-schedule-page.js'
import { cableEstimateBoardLocation, estimateCircuitCables, floorPlanBoardLocations, formatCableMetres, summarizeCircuitCables } from '../editor/cable-estimate.js'
import styles from './circuit-schedule.css' with { type: 'css' }
import { electricalRailOptions } from '../editor/electrical-profile.js'

@customElement('circuit-schedule-field')
export class CircuitScheduleField extends LiteElement {
  @property({ attribute: false }) accessor items: CircuitScheduleEditorItem[] = []
  @property({ attribute: false }) accessor boards: ElectricalBoard[] = []
  @property({ attribute: false }) accessor layout: CircuitScheduleLayout = {}
  @property({ attribute: false }) accessor project: Project | null = null
  @property({ attribute: false }) private accessor rows: CabinetItem[] = []
  @property({ type: Number }) private accessor modulesPerRow: 18 | 24 = 24
  @property({ attribute: false }) private accessor boardModulesPerRow: Record<string, 18 | 24> = {}
  @property() private accessor newBoardName = ''
  private draggedId = ''

  static styles = [styles, settingsStyle]

  onChange(property: string) {
    if (property === 'items' || property === 'layout') this.#sync()
  }

  #sync() {
    this.modulesPerRow = this.layout?.modulesPerRow === 18 ? 18 : 24
    this.boardModulesPerRow = { ...this.layout?.boardModulesPerRow }
    this.rows = linkCircuitScheduleProtections(configuredScheduleItems(this.items, this.layout ?? {}))
  }

  #save() {
    const layout: CircuitScheduleLayout = {
      ...this.layout,
      modulesPerRow: this.modulesPerRow,
      boardModulesPerRow: this.boardModulesPerRow,
      items: cabinetLayoutItems(this.rows)
    }
    this.dispatchEvent(
      new CustomEvent('schedule-layout-changed', {
        bubbles: true,
        composed: true,
        detail: { layout }
      })
    )
  }

  #setModules(value: string) {
    this.modulesPerRow = value === '18' ? 18 : 24
    this.rows = this.rows.map((row) => ({ ...row, gapBefore: Math.min(row.gapBefore, this.#width(row.boardId)) }))
    this.#save()
  }

  #width(boardId: string) {
    return cabinetModulesPerRow({ modulesPerRow: this.modulesPerRow, boardModulesPerRow: this.boardModulesPerRow }, boardId)
  }

  #setBoardModules(boardId: string, value: string) {
    this.boardModulesPerRow = { ...this.boardModulesPerRow, [boardId]: value === '18' ? 18 : 24 }
    this.rows = this.rows.map((row) => row.boardId === boardId
      ? { ...row, gapBefore: Math.min(row.gapBefore, this.#width(boardId)) } : row)
    this.#save()
  }

  #setGap(id: string, value: string) {
    this.rows = this.rows.map((row) =>
      row.id === id ? { ...row, gapBefore: Math.max(0, Math.min(this.#width(row.boardId), Number(value) || 0)) } : row
    )
    this.#save()
  }

  #setBoard(id: string, boardId: string) {
    this.#assignRail(id, boardId)
  }

  #assignRail(id: string, boardId: string, railId?: string) {
    this.dispatchEvent(
      new CustomEvent('schedule-rail-changed', {
        bubbles: true,
        composed: true,
        detail: { id, boardId, railId }
      })
    )
  }

  #addBoard() {
    const name = this.newBoardName.trim()
    if (!name) return
    this.dispatchEvent(
      new CustomEvent('schedule-board-added', {
        bubbles: true,
        composed: true,
        detail: { name }
      })
    )
    this.newBoardName = ''
  }

  #drop(targetId: string) {
    if (!this.draggedId || this.draggedId === targetId) return
    const sourceIndex = this.rows.findIndex((row) => row.id === this.draggedId)
    const targetIndex = this.rows.findIndex((row) => row.id === targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const next = [...this.rows]
    const [source] = next.splice(sourceIndex, 1)
    next.splice(targetIndex, 0, { ...source, cabinetRow: undefined })
    this.rows = next
    this.draggedId = ''
    this.#save()
  }

  render() {
    const boards = this.boards.length
      ? [...this.boards]
      : [{ id: 'main', name: 'Hoofdverdeelbord', rails: [{ id: 'rail-1', name: 'Rail 1' }] }]
    for (const item of this.rows) {
      if (!boards.some((board) => board.id === item.boardId)) {
        boards.push({ id: item.boardId, name: item.boardId === 'unassigned' ? uiText('No board assigned', 'Niet gekoppeld aan een kast') : item.boardId, rails: [] })
      }
    }
    const estimates = this.project ? estimateCircuitCables(this.project, this.rows) : []
    const locations = this.project ? floorPlanBoardLocations(this.project) : []
    return html`
      <header class="toolbar">
        <div>
          <h2>${uiText('Circuit overview', 'Kringenoverzicht')}</h2>
          <p>${uiText('See which circuits each board and RCD supplies.', 'Bekijk per kast en differentieel welke kringen ze voeden.')}</p>
        </div>
        <div class="toolbar-actions">
          <button type="button" @click=${() => this.dispatchEvent(new CustomEvent('open-cabinet-planner', { bubbles: true, composed: true }))}>${uiText('Board layout planner', 'Kastlayoutplanner')}</button>
          <label
            ><span>${uiText('Width', 'Breedte')}</span>
            <select
              @change=${(event: Event) => this.#setModules((event.target as HTMLSelectElement).value)}>
              <option value="18" .selected=${this.modulesPerRow === 18}>18 modules</option>
              <option value="24" .selected=${this.modulesPerRow === 24}>24 modules</option>
            </select>
          </label>
          <label class="new-board"
            ><span>${uiText('New board', 'Nieuwe kast')}</span>
            <div>
              <input
                placeholder="${uiText('Board name', 'Naam verdeelbord')}"
                .value=${this.newBoardName}
                @input=${(event: Event) => (this.newBoardName = (event.target as HTMLInputElement).value)}
                @keydown=${(event: KeyboardEvent) => {
                  if (event.key === 'Enter') this.#addBoard()
                }} />
              <button
                type="button"
                ?disabled=${!this.newBoardName.trim()}
                @click=${this.#addBoard}>
                ${uiText('Add', 'Toevoegen')}
              </button>
            </div>
          </label>
        </div>
      </header>
      <main>
        <p class="estimate-help">${uiText('Estimates follow a short right-angled path via the board and labelled points on the same circuit. Allow about 3 m vertically per detected floor. VOB lengths refer to route metres. Check actual routes and spare lengths before ordering.', 'De raming volgt een kort haaks traject via de kast en gelabelde punten van dezelfde kring. Tussen herkenbare verdiepingen rekent ze met ongeveer 3 m stijgen of dalen per verdieping. VOB staat in trajectmeters. Controleer de werkelijke route en nodige reserve voor bestelling.')}</p>
        ${boards.map((board) => {
          const boardRows = this.rows.filter((row) => row.boardId === board.id)
          const rails = electricalRailOptions(board, boardRows.map(({ railId }) => railId))
          const boardEstimates = estimates.filter((estimate) => estimate.boardId === board.id)
          const totals = summarizeCircuitCables(boardEstimates)
          const partial = totals.complete < totals.count
          const location = this.project ? cableEstimateBoardLocation(this.project, board.id, locations) : undefined
          return html`
            <section class="board-section" data-board-id=${board.id}>
              <div class="board-heading">
                <div>
                  <span>${uiText('Distribution board', 'Verdeelbord')}</span>
                  <h3>${board.name}</h3>
                </div>
                <div class="board-actions">
                  ${board.id !== 'unassigned' ? html`
                    <label><span>${uiText('Modules per row', 'Modules per rij')}</span><select aria-label=${uiText(`Modules per row for ${board.name}`, `Modules per rij voor ${board.name}`)}
                      @change=${(event: Event) => this.#setBoardModules(board.id, (event.target as HTMLSelectElement).value)}>
                      <option value="18" .selected=${this.#width(board.id) === 18}>18 modules</option>
                      <option value="24" .selected=${this.#width(board.id) === 24}>24 modules</option>
                    </select></label>
                    <button type="button" aria-label=${uiText(`Add rail to ${board.name}`, `Rail toevoegen aan ${board.name}`)}
                      @click=${() => this.dispatchEvent(new CustomEvent('schedule-rail-added', {
                        bubbles: true, composed: true, detail: { boardId: board.id }
                      }))}>${uiText('Add rail', 'Rail toevoegen')}</button>
                    <button type="button" aria-label=${uiText(`Add RCD to ${board.name}`, `Differentieel toevoegen aan ${board.name}`)}
                      @click=${() => this.dispatchEvent(new CustomEvent('schedule-differential-added', {
                        bubbles: true, composed: true, detail: { boardId: board.id }
                      }))}>${uiText('Add RCD', 'Differentieel toevoegen')}</button>` : ''}
                  <strong>${boardRows.filter((row) => row.kind === 'circuit').length} ${uiText('circuits', 'kringen')}</strong>
                </div>
              </div>
              <div class="cable-summary">
                <label><span>${uiText('Board location on the floor plan', 'Kastpositie op situatieplan')}</span>
                  <select
                    aria-label=${uiText(`Board location for ${board.name}`, `Kastpositie voor ${board.name}`)}
                    ?disabled=${board.id === 'unassigned'}
                    @change=${(event: Event) => {
                      const location = locations.find((item) => item.key === (event.target as HTMLSelectElement).value)
                      this.dispatchEvent(new CustomEvent('schedule-board-location-changed', {
                        bubbles: true, composed: true,
                        detail: { boardId: board.id, location: location
                          ? { pageKey: location.pageKey, shapeId: location.shapeId } : undefined }
                      }))
                    }}>
                    <option value="" .selected=${!location}>${uiText('Select a board on the floor plan', 'Kies een verdeelbord op het situatieplan')}</option>
                    ${locations.map((item) => html`<option value=${item.key} .selected=${item.key === location?.key}>${item.label}</option>`)}
                  </select>
                </label>
                <div class="cable-total" role="status">
                  <strong>${totals.measured ? `${uiText('Estimated total', 'Geschat totaal')}: ${formatCableMetres(totals.metres)}${partial ? uiText(' (partial)', ' (gedeeltelijk)') : ''}` : uiText('No cable estimate yet', 'Nog geen kabelraming')}</strong>
                  <span>${totals.measured} ${uiText('of', 'van')} ${totals.count} ${uiText('circuits', 'kringen')} ${partial ? uiText('(partial) ', '(deels) ') : ''}${uiText('estimated', 'geraamd')}</span>
                  ${totals.byCable.filter(({ measured }) => measured > 0).map(({ cable, metres }) => html`<span>${cable}: ${formatCableMetres(metres)}</span>`)}
                </div>
                ${!locations.length ? html`<p>${uiText('Place a board symbol on the floor plan to estimate lengths from it.', 'Plaats een verdeelbordsymbool op het situatieplan om vanaf de kast te ramen.')}</p>` : ''}
              </div>
              <div class="circuit-table">
                <div class="table-head">
                  <span>${uiText('Circuit', 'Kring')}</span><span>${uiText('Description', 'Omschrijving')}</span><span>${uiText('Protection', 'Beveiliging')}</span><span>${uiText('Row / RCD / circuits', 'Rij / differentieel / kringen')}</span><span>${uiText('Cable estimate', 'Kabelraming')}</span><span>${uiText('Board', 'Kast')}</span><span>${uiText('Free', 'Vrij')}</span>
                </div>
                ${boardRows.length
                  ? boardRows.map((item) => {
                      const descriptionLabel = circuitScheduleDescriptionLabel(item, language)
                      const description = circuitScheduleDescription(item)
                      const canChooseRail = board.id !== 'unassigned' && (item.kind === 'circuit' ||
                        item.kind === 'differential' || item.id.startsWith('PV:'))
                      return html`
                        <article
                          class="device"
                          data-kind=${item.kind}
                          data-circuit-id=${circuitScheduleItemLabel(item.id)}
                          draggable=${String(isCabinetDevice(item))}
                          @dragstart=${() => (this.draggedId = item.id)}
                          @dragover=${(event: DragEvent) => { if (isCabinetDevice(item)) event.preventDefault() }}
                          @drop=${(event: DragEvent) => {
                            if (!isCabinetDevice(item)) return
                            event.preventDefault()
                            this.#drop(item.id)
                          }}>
                          <strong class="circuit-id">${circuitScheduleItemLabel(item.id)}</strong>
                          ${descriptionLabel ? html`
                            <button type="button" class="description description-edit" aria-label=${uiText(`Edit description for ${descriptionLabel}`, `Omschrijving ${descriptionLabel} bewerken`)}
                              @click=${() => this.dispatchEvent(new CustomEvent('schedule-note-edit', {
                                bubbles: true, composed: true, detail: { id: item.id }
                              }))}>
                              <span class="description-copy">
                                <span class="description-text">${description || uiText('Add description', 'Omschrijving toevoegen')}</span>
                                ${item.kind === 'circuit' && description && item.title !== description ? html`<small>${item.title}</small>` : ''}
                              </span>
                              <custom-icon icon="edit" aria-hidden="true"></custom-icon>
                            </button>` : html`<span class="description">${item.title}</span>`}
                          <span class="protection">${item.subtitle.replace(`${circuitScheduleItemLabel(item.id)} · `, '')}</span>
                          <span class="protection-assignment">
                            ${canChooseRail ? html`<select aria-label=${uiText(`Rail for ${descriptionLabel ?? item.id}`, `Rail voor ${descriptionLabel ?? item.id}`)}
                              @change=${(event: Event) => {
                                const control = event.target as HTMLSelectElement
                                const railId = control.value
                                control.value = item.railId ?? ''
                                this.#assignRail(item.id, board.id, railId)
                              }}>
                              <option value="" ?disabled=${item.kind === 'circuit'} .selected=${!item.railId}>${item.mainDifferential ? uiText('Entire board', 'Hele kast') : uiText('Row unassigned', 'Rij niet gekoppeld')}</option>
                              ${rails.map((rail) => html`<option value=${rail.id} .selected=${rail.id === item.railId}>${rail.name}</option>`)}
                            </select>` : html`<strong>${item.kind === 'meter-breaker' ? uiText('Meter protection', 'Meterbeveiliging') : item.kind === 'residual-breaker' ? uiText('Supply protection', 'Voedingsbeveiliging') : item.mainDifferential ? uiText('Entire board', 'Hele kast') : rails.find((rail) => rail.id === item.railId)?.name ?? uiText('Row unassigned', 'Rij niet gekoppeld')}</strong>`}
                            ${item.kind === 'differential'
                              ? html`<span>${item.circuits?.length ? uiText(`Supplies: ${item.circuits.join(', ')}`, `Voedt: ${item.circuits.join(', ')}`) : ''}</span>`
                              : item.kind === 'meter-breaker' ? html`<span>${uiText('Supplies:', 'Voedt:')} ${board.name}</span>`
                              : (item.differentialIds ?? []).map((id) => {
                                const differential = this.rows.find((row) => row.id === id)!
                                return html`<small>${differential.note || differential.title} · ${differential.subtitle.replace(`${id} · `, '')}</small>`
                              })}
                            ${item.assignmentWarning ? html`<small class="assignment-warning">${item.assignmentWarning}</small>` : ''}
                          </span>
                          <span class="cable-estimate">${item.kind === 'circuit' ? (() => {
                            const estimate = estimates.find((estimate) => estimate.id === item.id)
                            return html`<strong>${estimate?.metres != null ? `ca. ${formatCableMetres(estimate.metres)}${estimate.complete ? '' : uiText(' (partial)', ' (deel)')}` : uiText('No estimate', 'Niet geraamd')}</strong>
                              <small>${item.cable ?? ''}</small>
                              ${estimate?.notes.map((note) => html`<small>${note}</small>`)}`
                          })() : '-'}</span>
                          ${item.kind === 'circuit' || item.id.startsWith('PV:installation:')
                            ? html`<select
                                aria-label=${uiText(`Board for ${descriptionLabel ?? item.id}`, `Verdeelbord voor ${descriptionLabel ?? item.id}`)}
                                @change=${(event: Event) => {
                                  const control = event.target as HTMLSelectElement
                                  const boardId = control.value
                                  control.value = item.boardId
                                  this.#setBoard(item.id, boardId)
                                }}>
                                ${item.boardId === 'unassigned' ? html`<option value="unassigned" disabled selected>${uiText('No board assigned', 'Niet gekoppeld aan een kast')}</option>` : ''}
                                ${boards.filter((option) => option.id !== 'unassigned').map((option) => html`<option value=${option.id} .selected=${option.id === item.boardId}>${option.name}</option>`)}
                              </select>`
                            : item.kind === 'differential' ? html`<select aria-label=${uiText(`Board for RCD ${item.id}`, `Verdeelbord voor differentieel ${item.id}`)}
                                @change=${(event: Event) => {
                                  const control = event.target as HTMLSelectElement
                                  const boardId = control.value
                                  control.value = item.boardId
                                  this.dispatchEvent(new CustomEvent('schedule-differential-assigned', {
                                    bubbles: true, composed: true, detail: { id: item.id, boardId }
                                  }))
                                }}>
                                <option value="unassigned" disabled .selected=${item.boardId === 'unassigned'}>${uiText('No board assigned', 'Niet gekoppeld aan een kast')}</option>
                                ${boards.filter((option) => option.id !== 'unassigned').map((option) =>
                                  html`<option value=${option.id} .selected=${option.id === item.boardId}>${option.name}</option>`)}
                              </select>` : html`<span>${isCabinetDevice(item) ? board.name : uiText('Meter cabinet', 'kWh-kast')}</span>`}
                          ${isCabinetDevice(item) ? html`<input
                            class="gap"
                            aria-label=${uiText(`Spare modules for ${item.id}`, `Vrije modules voor ${item.id}`)}
                            type="number"
                            min="0"
                            .max=${String(this.#width(item.boardId))}
                            .value=${String(item.gapBefore)}
                            @change=${(event: Event) =>
                              this.#setGap(item.id, (event.target as HTMLInputElement).value)} />` : ''}
                        </article>
                      `
                    })
                  : html`<p class="empty">${uiText('No circuits assigned to this board yet.', 'Nog geen kringen aan deze kast toegewezen.')}</p>`}
              </div>
            </section>
          `
        })}
      </main>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'circuit-schedule-field': CircuitScheduleField
  }
}
