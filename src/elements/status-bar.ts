import { connectionName } from '../ui/connection-name.js'
import { uiText } from '../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './status-bar.css' with { type: 'css' }
import pubsub from '../pubsub.js'
import { type ConnectionKind } from '../editor/model/electrical-connection.js'
import type { PersistenceState } from '../editor/controllers/persistence-queue.js'
declare global {
  interface HTMLElementTagNameMap {
    'status-bar': StatusBar
  }
}

type CadleShellLite = {
  action?: string
  freeDraw?: boolean
}

const toolLabels = (): Record<string, string> => ({
  '': uiText('Select', 'Selecteren'),
  select: uiText('Select', 'Selecteren'),
  'draw-wall': uiText('Draw wall', 'Muur tekenen'),
  'draw-room': uiText('Draw room', 'Ruimte tekenen'),
  'draw-door': uiText('Draw door', 'Deur tekenen'),
  'draw-sliding-door': uiText('Draw sliding door', 'Schuifdeur tekenen'),
  'draw-sliding-window': uiText('Draw sliding window', 'Schuifraam tekenen'),
  'draw-built-in-cabinet': uiText('Draw built-in cabinet', 'Inbouwkast tekenen'),
  'draw-stairs': uiText('Draw straight stairs', 'Rechte trap tekenen'),
  'draw-stairs-route': uiText('Draw stair route', 'Traptraject tekenen'),
  'draw-driveway': uiText('Draw driveway', 'Oprit tekenen'),
  'draw-stairs-quarter-turn': uiText('Draw quarter-turn stairs', 'Kwartdraaitrap tekenen'),
  'draw-stairs-double-quarter-turn': uiText('Draw double quarter-turn stairs', 'Trap met 2 kwartslagen tekenen'),
  'draw-stairs-spiral': uiText('Draw spiral stairs', 'Wenteltrap tekenen'),
  'draw-access-point': uiText('Place Wi-Fi access point', 'Wifi-toegangspunt plaatsen'),
  'draw-heat-pump': uiText('Place heat pump', 'Warmtepomp plaatsen'),
  'draw-gate': uiText('Draw gate', 'Poort tekenen'),
  'draw-window': uiText('Draw window', 'Raam tekenen'),
  'draw-line': uiText('Draw line', 'Lijn tekenen'),
  'draw-cable': uiText('Draw cable', 'Kabel tekenen'),
  'draw-circle': uiText('Draw circle', 'Cirkel tekenen'),
  'draw-arc': uiText('Draw arc', 'Boog tekenen'),
  'draw-square': uiText('Draw box', 'Rechthoek tekenen'),
  'draw-roof-left': uiText('Roof · left hip', 'Dakvlak · punt links'),
  'draw-roof-straight': uiText('Roof · straight ridge', 'Dakvlak · zonder punt'),
  'draw-roof-right': uiText('Roof · right hip', 'Dakvlak · punt rechts'),
  draw: uiText('Freedraw', 'Vrij tekenen'),
  'draw-text': uiText('Insert text', 'Tekst invoegen')
})
const ZOOM_CYCLE = [0.5, 1, 2]
@customElement('status-bar')
export class StatusBar extends LiteElement {
  static styles = [styles]

  @property({ type: String }) accessor action = ''
  @property({ attribute: false }) accessor connectionKind: ConnectionKind | null = null
  @property({ type: Number }) accessor cursorX = 0
  @property({ type: Number }) accessor cursorY = 0
  @property({ type: Boolean }) accessor hasCursor = false
  @property({ type: Number }) accessor zoom = 1
  @property({ type: Boolean }) accessor snap = true
  @property({ type: Object, attribute: false }) accessor persistenceState: PersistenceState = { status: 'idle' }
  @property({ type: Object, consumes: 'shell.pointer' }) accessor pointer!: { x: number; y: number }

  firstRender(): void {
    const shell = (globalThis as { cadleShell?: CadleShellLite }).cadleShell
    this.action = shell?.action ?? ''
    this.snap = !shell?.freeDraw
    pubsub.subscribe('shell.action', this.#onAction)
    pubsub.subscribe('editor.controls.state', this.#onControlsState)
    pubsub.subscribe('shell.snap', this.#onSnap)
  }

  willChange(propertyKey: string, value) {
    if (propertyKey === 'pointer') {
      const pointerValue = value as { x: number; y: number } | undefined
      this.cursorX = pointerValue?.x ?? 0
      this.cursorY = pointerValue?.y ?? 0
      this.hasCursor = !!pointerValue
    }
    return value
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    pubsub.unsubscribe('shell.action', this.#onAction)
    pubsub.unsubscribe('editor.controls.state', this.#onControlsState)
    pubsub.unsubscribe('shell.snap', this.#onSnap)
  }

  #onAction = (value: string) => {
    this.action = value ?? ''
  }

  #onControlsState = (state: { connectionKind?: ConnectionKind | null; zoom?: number; persistenceState?: PersistenceState }) => {
    this.connectionKind = state.connectionKind ?? null
    if (typeof state.zoom === 'number') this.zoom = state.zoom
    if (state.persistenceState) this.persistenceState = state.persistenceState
  }

  #onSnap = (value: boolean) => {
    this.snap = !!value
  }

  #toggleSnap = () => {
    const shell = (globalThis as { cadleShell?: CadleShellLite }).cadleShell
    if (!shell) return
    shell.freeDraw = !shell.freeDraw
  }

  #cycleZoom = () => {
    const current = Math.round(this.zoom * 100) / 100
    const next = ZOOM_CYCLE.find((z) => z > current + 0.001) ?? ZOOM_CYCLE[0]
    pubsub.publish('editor.controls.command', { zoom: next })
  }

  render() {
    const saveState = this.persistenceState ?? { status: 'idle' }
    const toolLabel = this.action === 'draw-line' && this.connectionKind
      ? connectionName(this.connectionKind) : toolLabels()[this.action] ?? this.action ?? uiText('Select', 'Selecteren')
    return html`
      <span class="item tool">
        <span class="label">${uiText('Tool', 'Gereedschap')}</span>
        <span class="value">${toolLabel}</span>
      </span>
      <span
        class="separator cursor-detail"
        aria-hidden="true"></span>
      <span class="item cursor-detail">
        <span class="label">Cursor</span>
        <span class="value mono">${this.hasCursor ? `x ${Math.round(this.cursorX)}` : 'x —'}</span>
        <span class="value mono">${this.hasCursor ? `y ${Math.round(this.cursorY)}` : 'y —'}</span>
      </span>
      <span class="spacer"></span>
      <button
        type="button"
        title="${uiText('Snap to grid', 'Uitlijnen op het raster')}"
        aria-pressed=${this.snap}
        @click=${this.#toggleSnap}>
        ${uiText('Grid', 'Raster')} ${this.snap ? uiText('on', 'aan') : uiText('off', 'uit')}
      </button>
      <span
        class="separator"
        aria-hidden="true"></span>
      <button
        type="button"
        title="${uiText('Cycle zoom (50% / 100% / 200%)', 'Zoom wisselen (50% / 100% / 200%)')}"
        @click=${this.#cycleZoom}>
        <span class="mono">${Math.round(this.zoom * 100)}%</span>
      </button>
      <span class="status-pill visible ${saveState.status === 'error' ? 'unsaved' : 'saved'}"
        role="status" aria-live="polite" data-save-state=${saveState.status}
        title=${saveState.status === 'error'
          ? String(saveState.error instanceof Error ? saveState.error.message : saveState.error)
          : ''}>
        ${saveState.status === 'error' ? uiText('Save failed', 'Opslaan mislukt')
          : saveState.status === 'saving' ? uiText('Saving', 'Bezig met opslaan')
          : saveState.status === 'saved' ? uiText('Saved', 'Opgeslagen') : uiText('No changes yet', 'Nog geen wijzigingen')}
      </span>
      ${saveState.status === 'error' ? html`
        <button type="button" @click=${() => pubsub.publish('editor.persistence.retry', undefined, true)}>${uiText('Try again', 'Opnieuw proberen')}</button>
        <button type="button" @click=${() => pubsub.publish('editor.persistence.download', undefined, true)}>${uiText('Download recovery file', 'Herstelbestand downloaden')}</button>
      ` : ''}
    `
  }
}
