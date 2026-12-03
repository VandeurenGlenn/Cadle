import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import type { CircuitScheduleLayout, ElectricalBoard, Project } from '../types.js'
import { cabinetLayoutItems, cabinetModulesPerRow, circuitScheduleDescriptionLabel, circuitScheduleItemLabel, configuredScheduleItems, isCabinetDevice, linkCircuitScheduleProtections, type CabinetItem, type CircuitScheduleEditorItem } from '../editor/circuit-schedule-page.js'
import { cableEstimateBoardLocation, estimateCircuitCables, floorPlanBoardLocations, formatCableMetres } from '../editor/cable-estimate.js'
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

  static styles = [styles]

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
        boards.push({ id: item.boardId, name: item.boardId === 'unassigned' ? 'Niet gekoppeld aan een kast' : item.boardId, rails: [] })
      }
    }
    const estimates = this.project ? estimateCircuitCables(this.project, this.rows) : []
    const locations = this.project ? floorPlanBoardLocations(this.project) : []
    return html`
      <header class="toolbar">
        <div>
          <h2>Kringenoverzicht</h2>
          <p>Bekijk per kast en differentieel welke kringen ze voeden.</p>
        </div>
        <div class="toolbar-actions">
          <button type="button" @click=${() => this.dispatchEvent(new CustomEvent('open-cabinet-planner', { bubbles: true, composed: true }))}>Kastlayoutplanner</button>
          <label
            ><span>Breedte</span>
            <select
              @change=${(event: Event) => this.#setModules((event.target as HTMLSelectElement).value)}>
              <option value="18" .selected=${this.modulesPerRow === 18}>18 modules</option>
              <option value="24" .selected=${this.modulesPerRow === 24}>24 modules</option>
            </select>
          </label>
          <label class="new-board"
            ><span>Nieuwe kast</span>
            <div>
              <input
                placeholder="Naam verdeelbord"
                .value=${this.newBoardName}
                @input=${(event: Event) => (this.newBoardName = (event.target as HTMLInputElement).value)}
                @keydown=${(event: KeyboardEvent) => {
                  if (event.key === 'Enter') this.#addBoard()
                }} />
              <button
                type="button"
                ?disabled=${!this.newBoardName.trim()}
                @click=${this.#addBoard}>
                Toevoegen
              </button>
            </div>
          </label>
        </div>
      </header>
      <main>
        <p class="estimate-help">Kabelraming op basis van de tekenschaal en een kort haaks netwerk vanaf de kast
          langs de gelabelde punten. Geen wandroute, stijg- en daallengtes, reserve of voedingskabels tussen kasten.
          VOB toont trajectmeters, niet de som van de afzonderlijke aders. Controleer de schaal en route voor bestelling.</p>
        ${boards.map((board) => {
          const boardRows = this.rows.filter((row) => row.boardId === board.id)
          const rails = electricalRailOptions(board, boardRows.map(({ railId }) => railId))
          const boardEstimates = estimates.filter((estimate) => estimate.boardId === board.id)
          const measured = boardEstimates.filter((estimate) => estimate.metres !== null)
          const partial = boardEstimates.some((estimate) => !estimate.complete)
          const total = measured.reduce((sum, estimate) => sum + estimate.metres!, 0)
          const byCable = new Map<string, number>()
          for (const estimate of measured) byCable.set(estimate.cable, (byCable.get(estimate.cable) ?? 0) + estimate.metres!)
          const location = this.project ? cableEstimateBoardLocation(this.project, board.id, locations) : undefined
          return html`
            <section class="board-section" data-board-id=${board.id}>
              <div class="board-heading">
                <div>
                  <span>Verdeelbord</span>
                  <h3>${board.name}</h3>
                </div>
                <div class="board-actions">
                  ${board.id !== 'unassigned' ? html`
                    <label><span>Modules per rij</span><select aria-label=${`Modules per rij voor ${board.name}`}
                      @change=${(event: Event) => this.#setBoardModules(board.id, (event.target as HTMLSelectElement).value)}>
                      <option value="18" .selected=${this.#width(board.id) === 18}>18 modules</option>
                      <option value="24" .selected=${this.#width(board.id) === 24}>24 modules</option>
                    </select></label>
                    <button type="button" aria-label=${`Rail toevoegen aan ${board.name}`}
                      @click=${() => this.dispatchEvent(new CustomEvent('schedule-rail-added', {
                        bubbles: true, composed: true, detail: { boardId: board.id }
                      }))}>Rail toevoegen</button>
                    <button type="button" aria-label=${`Differentieel toevoegen aan ${board.name}`}
                      @click=${() => this.dispatchEvent(new CustomEvent('schedule-differential-added', {
                        bubbles: true, composed: true, detail: { boardId: board.id }
                      }))}>Differentieel toevoegen</button>` : ''}
                  <strong>${boardRows.filter((row) => row.kind === 'circuit').length} kringen</strong>
                </div>
              </div>
              <div class="cable-summary">
                <label><span>Kastpositie op situatieplan</span>
                  <select
                    aria-label=${`Kastpositie voor ${board.name}`}
                    ?disabled=${board.id === 'unassigned'}
                    @change=${(event: Event) => {
                      const location = locations.find((item) => item.key === (event.target as HTMLSelectElement).value)
                      this.dispatchEvent(new CustomEvent('schedule-board-location-changed', {
                        bubbles: true, composed: true,
                        detail: { boardId: board.id, location: location
                          ? { pageKey: location.pageKey, shapeId: location.shapeId } : undefined }
                      }))
                    }}>
                    <option value="" .selected=${!location}>Kies een verdeelbord op het situatieplan</option>
                    ${locations.map((item) => html`<option value=${item.key} .selected=${item.key === location?.key}>${item.label}</option>`)}
                  </select>
                </label>
                <div class="cable-total" role="status">
                  <strong>${measured.length ? `Geschat totaal: ${formatCableMetres(total)}${partial ? ' (gedeeltelijk)' : ''}` : 'Nog geen kabelraming'}</strong>
                  <span>${measured.length} van ${boardEstimates.length} kringen ${partial ? '(deels) ' : ''}geraamd</span>
                  ${[...byCable].map(([cable, metres]) => html`<span>${cable}: ${formatCableMetres(metres)}</span>`)}
                </div>
                ${!locations.length ? html`<p>Plaats een verdeelbordsymbool op het situatieplan om vanaf de kast te ramen.</p>` : ''}
              </div>
              <div class="circuit-table">
                <div class="table-head">
                  <span>Kring</span><span>Omschrijving</span><span>Beveiliging</span><span>Rij / differentieel / kringen</span><span>Kabelraming</span><span>Kast</span><span>Vrij</span>
                </div>
                ${boardRows.length
                  ? boardRows.map((item) => {
                      const descriptionLabel = circuitScheduleDescriptionLabel(item)
                      const canChooseRail = board.id !== 'unassigned' && (item.kind === 'circuit' ||
                        item.kind === 'differential' || item.id.startsWith('PV:'))
                      return html`
                        <article
                          class="device"
                          data-kind=${item.kind}
                          data-circuit-id=${item.id}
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
                            <button type="button" class="description description-edit" aria-label=${`Omschrijving ${descriptionLabel} bewerken`}
                              @click=${() => this.dispatchEvent(new CustomEvent('schedule-note-edit', {
                                bubbles: true, composed: true, detail: { id: item.id }
                              }))}>
                              <span class="description-copy">
                                <span class="description-text">${item.note || (item.title === item.id ? 'Omschrijving toevoegen' : item.title)}</span>
                                ${item.kind === 'circuit' && item.note && item.title !== item.id ? html`<small>${item.title}</small>` : ''}
                              </span>
                              <custom-icon icon="edit" aria-hidden="true"></custom-icon>
                            </button>` : html`<span class="description">${item.title}</span>`}
                          <span class="protection">${item.subtitle.replace(`${item.id} · `, '')}</span>
                          <span class="protection-assignment">
                            ${canChooseRail ? html`<select aria-label=${`Rail voor ${descriptionLabel ?? item.id}`}
                              @change=${(event: Event) => {
                                const control = event.target as HTMLSelectElement
                                const railId = control.value
                                control.value = item.railId ?? ''
                                this.#assignRail(item.id, board.id, railId)
                              }}>
                              <option value="" ?disabled=${item.kind === 'circuit'} .selected=${!item.railId}>${item.mainDifferential ? 'Hele kast' : 'Rij niet gekoppeld'}</option>
                              ${rails.map((rail) => html`<option value=${rail.id} .selected=${rail.id === item.railId}>${rail.name}</option>`)}
                            </select>` : html`<strong>${item.kind === 'meter-breaker' ? 'Meterbeveiliging' : item.kind === 'residual-breaker' ? 'Voedingsbeveiliging' : item.mainDifferential ? 'Hele kast' : rails.find((rail) => rail.id === item.railId)?.name ?? 'Rij niet gekoppeld'}</strong>`}
                            ${item.kind === 'differential'
                              ? html`<span>${item.circuits?.length ? `Voedt: ${item.circuits.join(', ')}` : ''}</span>`
                              : (item.differentialIds ?? []).map((id) => {
                                const differential = this.rows.find((row) => row.id === id)!
                                return html`<small>${differential.note || differential.title} · ${differential.subtitle.replace(`${id} · `, '')}</small>`
                              })}
                            ${item.assignmentWarning ? html`<small class="assignment-warning">${item.assignmentWarning}</small>` : ''}
                          </span>
                          <span class="cable-estimate">${item.kind === 'circuit' ? (() => {
                            const estimate = estimates.find((estimate) => estimate.id === item.id)
                            return html`<strong>${estimate?.metres != null ? `ca. ${formatCableMetres(estimate.metres)}${estimate.complete ? '' : ' (deel)'}` : 'Niet geraamd'}</strong>
                              <small>${item.cable ?? ''}</small>
                              ${estimate?.notes.map((note) => html`<small>${note}</small>`)}`
                          })() : '-'}</span>
                          ${item.kind === 'circuit' || item.id.startsWith('PV:installation:')
                            ? html`<select
                                aria-label=${`Verdeelbord voor ${descriptionLabel ?? item.id}`}
                                @change=${(event: Event) => {
                                  const control = event.target as HTMLSelectElement
                                  const boardId = control.value
                                  control.value = item.boardId
                                  this.#setBoard(item.id, boardId)
                                }}>
                                ${item.boardId === 'unassigned' ? html`<option value="unassigned" disabled selected>Niet gekoppeld aan een kast</option>` : ''}
                                ${boards.filter((option) => option.id !== 'unassigned').map((option) => html`<option value=${option.id} .selected=${option.id === item.boardId}>${option.name}</option>`)}
                              </select>`
                            : item.kind === 'differential' ? html`<select aria-label=${`Verdeelbord voor differentieel ${item.id}`}
                                @change=${(event: Event) => {
                                  const control = event.target as HTMLSelectElement
                                  const boardId = control.value
                                  control.value = item.boardId
                                  this.dispatchEvent(new CustomEvent('schedule-differential-assigned', {
                                    bubbles: true, composed: true, detail: { id: item.id, boardId }
                                  }))
                                }}>
                                <option value="unassigned" disabled .selected=${item.boardId === 'unassigned'}>Niet gekoppeld aan een kast</option>
                                ${boards.filter((option) => option.id !== 'unassigned').map((option) =>
                                  html`<option value=${option.id} .selected=${option.id === item.boardId}>${option.name}</option>`)}
                              </select>` : html`<span>${isCabinetDevice(item) ? board.name : 'kWh-kast'}</span>`}
                          ${isCabinetDevice(item) ? html`<input
                            class="gap"
                            aria-label=${`Vrije modules voor ${item.id}`}
                            type="number"
                            min="0"
                            .max=${String(this.#width(item.boardId))}
                            .value=${String(item.gapBefore)}
                            @change=${(event: Event) =>
                              this.#setGap(item.id, (event.target as HTMLInputElement).value)} />` : ''}
                        </article>
                      `
                    })
                  : html`<p class="empty">Nog geen kringen aan deze kast toegewezen.</p>`}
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
