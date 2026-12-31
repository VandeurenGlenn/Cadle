import menuStyle from '../../ui/menu.css' with { type: 'css' }
import { uiText } from '../../preferences/language.js'
import { LiteElement, html, property, customElement, listen } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/icon.js'
import '@vandeurenglenn/lite-elements/icon-button.js'
import '@vandeurenglenn/flex-elements/it.js'
import pubsub from '../../pubsub.js'
import styles from './actions.css' with { type: 'css' }
import { drawingActionVisible, primaryArchitecturalActions, type DrawingContext } from '../../editor/drawing-context.js'

declare global {
  interface HTMLElementTagNameMap {
    'cadle-actions': CadleActions
  }
}
type DrawTool = { action: string; icon: string; title: string; hint?: string; nativeOnly?: boolean; classicOnly?: boolean }
const drawingTools = (): DrawTool[] => [
  { action: 'draw-heating-auto', icon: 'grid_on', title: uiText('Generate pipe layout', 'Legplan automatisch maken'), hint: uiText('Enter pipe diameter and spacing, then click the manifold location. Cadle creates the layout and circuit table.', 'Vul de buisdiameter en legafstand in en klik de positie van de verdeler aan. Het legplan en de kringentabel worden automatisch gemaakt.'), nativeOnly: true },
  { action: 'draw-heating-exclusion', icon: 'crop_square', title: uiText('Draw heating exclusion zone', 'Verboden verwarmingszone tekenen'), hint: uiText('Drag a rectangle to exclude pipes and connections.', 'Sleep een rechthoek waar geen verwarmingsbuis of aansluiting mag lopen.'), nativeOnly: true },
  { action: 'draw-heating-zone', icon: 'grid_on', title: uiText('Draw heating zone', 'Verwarmingszone tekenen'), hint: uiText('Drag a rectangle for automatic heating loops. Adjust spacing and loop count in Object properties.', 'Sleep een rechthoek voor automatische verwarmingslussen. Pas buisafstand en aantal lussen aan in Object properties.'), nativeOnly: true },
  { action: 'draw-heating-pipe', icon: 'polyline', title: uiText('Draw heating pipe', 'Verwarmingsbuis tekenen'), hint: uiText('Click route points. Press Enter or double-click to finish. Escape cancels.', 'Klik de punten van het buistraject. Enter of dubbelklik om af te werken; Escape om te annuleren.'), nativeOnly: true },
  { action: 'draw-heating-manifold', icon: 'view_week', title: uiText('Place manifold', 'Verdeler plaatsen'), nativeOnly: true },
  { action: 'select', icon: 'arrow_selector_tool', title: uiText('Select', 'Selecteren') },
  { action: 'draw-wall', icon: 'polyline', title: uiText('Draw wall', 'Muur tekenen') },
  { action: 'draw-room', icon: 'pentagon', title: uiText('Draw room', 'Ruimte tekenen') },
  { action: 'draw-room-label', icon: 'label', title: uiText('Room ID and name', 'Ruimte-ID en naam'), hint: uiText('Click inside an enclosed room to add or edit its ID and name.', 'Klik in een gesloten ruimte om een ID en naam toe te voegen of te wijzigen.'), nativeOnly: true },
  { action: 'draw-roof-left', icon: 'pentagon', title: uiText('Roof · left hip', 'Dakvlak · punt links'), hint: uiText('Drag the roof over the room. Slopes start on the left and the ridge runs right.', 'Sleep het dakvlak over de ruimte. De schuine daklijnen komen links en de nok loopt naar rechts.'), nativeOnly: true },
  { action: 'draw-roof-straight', icon: 'square', title: uiText('Roof · straight ridge', 'Dakvlak · zonder punt'), hint: uiText('Drag a rectangular roof with a straight ridge and no sloping ends.', 'Sleep een rechthoekig dakvlak met een rechte noklijn, zonder schuine eindlijnen.'), nativeOnly: true },
  { action: 'draw-roof-right', icon: 'pentagon', title: uiText('Roof · right hip', 'Dakvlak · punt rechts'), hint: uiText('Drag the roof over the room. Slopes start on the right and the ridge runs left.', 'Sleep het dakvlak over de ruimte. De schuine daklijnen komen rechts en de nok loopt naar links.'), nativeOnly: true },
  { action: 'draw-door', icon: 'door_front', title: uiText('Draw door', 'Deur tekenen') },
  { action: 'draw-sliding-door', icon: 'door_sliding', title: uiText('Draw sliding door', 'Schuifdeur tekenen') },
  { action: 'draw-sliding-window', icon: 'window', title: uiText('Draw sliding window', 'Schuifraam tekenen') },
  { action: 'draw-built-in-cabinet', icon: 'shelves', title: uiText('Draw built-in cabinet', 'Inbouwkast tekenen'), hint: uiText('Drag to draw the cabinet footprint.', 'Sleep om de omtrek van de kast te tekenen.') },
  { action: 'draw-stairs-route', icon: 'stairs', title: uiText('Draw stair route', 'Traptraject tekenen'), hint: uiText('Click segments and turns starting at the bottom step. Stairs stop at crossing walls. Press Enter or double-click to save.', 'Klik vanaf de onderste trede de lijnstukken en bochten. Cadle tekent de treden en stopt bij een gekruiste muur. Enter of dubbelklik om te bewaren.'), nativeOnly: true },
  { action: 'draw-driveway', icon: 'polyline', title: uiText('Draw driveway', 'Oprit tekenen'), hint: uiText('Click the driveway route. Choose width, paving and bends. Enter or double-click saves.', 'Klik het traject van de oprit. Kies de breedte, verharding en bochten; Enter of dubbelklik bewaart.'), nativeOnly: true },
  { action: 'draw-stairs', icon: 'stairs', title: uiText('Draw straight stairs', 'Rechte trap tekenen'), hint: uiText('Drag to set width and length. The preview follows the pointer.', 'Sleep om de breedte en lengte te bepalen. Het voorbeeld volgt de muis.'), nativeOnly: true },
  { action: 'draw-stairs-quarter-turn', icon: 'stairs', title: uiText('Draw quarter-turn stairs', 'Kwartdraaitrap tekenen'), hint: uiText('Drag to size. Mirror or rotate in Object properties.', 'Sleep om de afmetingen te bepalen. Spiegel of roteer de trap via Object properties.'), nativeOnly: true },
  { action: 'draw-stairs-double-quarter-turn', icon: 'stairs', title: uiText('Draw double quarter-turn stairs', 'Trap met 2 kwartslagen tekenen'), hint: uiText('Drag a U-shaped stair with two turns. Mirror or rotate in Object properties.', 'Sleep een U-vormige trap met twee kwartslagen. Spiegel of roteer de trap via Object properties.'), nativeOnly: true },
  { action: 'draw-stairs-spiral', icon: 'stairs', title: uiText('Draw spiral stairs', 'Wenteltrap tekenen'), hint: uiText('Drag to size. Hold Shift for round stairs.', 'Sleep om de afmetingen te bepalen. Houd Shift ingedrukt voor een ronde trap.'), nativeOnly: true },
  { action: 'draw-access-point', icon: 'wifi', title: uiText('Place Wi-Fi access point', 'Wifi-toegangspunt plaatsen'), hint: uiText('Move the cursor to preview the access point, then click to place.', 'Beweeg de muis voor een voorbeeld en klik om het toegangspunt te plaatsen.') },
  { action: 'draw-heat-pump', icon: 'heat_pump', title: uiText('Place heat pump', 'Warmtepomp plaatsen'), hint: uiText('Move the pointer to preview the heat pump and click to place it.', 'Beweeg de muis voor een voorbeeld en klik om de warmtepomp te plaatsen.'), nativeOnly: true },
  { action: 'draw-differential', icon: 'shield', title: uiText('Place RCD', 'Differentieel plaatsen'), nativeOnly: true },
  { action: 'draw-gate', icon: 'fence', title: uiText('Draw gate', 'Poort tekenen') },
  { action: 'draw-window', icon: 'window', title: uiText('Draw window', 'Raam tekenen') },
  { action: 'draw-line', icon: 'horizontal_rule', title: uiText('Draw line', 'Lijn tekenen') },
  { action: 'draw-square', icon: 'square', title: uiText('Draw box', 'Rechthoek tekenen') },
  { action: 'draw-circle', icon: 'radio_button_unchecked', title: uiText('Draw circle', 'Cirkel tekenen') },
  { action: 'draw-arc', icon: 'line_curve', title: uiText('Draw arc', 'Boog tekenen') },
  { action: 'draw-text', icon: 'insert_text', title: uiText('Insert text', 'Tekst invoegen') },
  { action: 'draw-symbol', icon: 'category', title: uiText('Place symbol', 'Symbool plaatsen') }
]
@customElement('cadle-actions')
export class CadleActions extends LiteElement {
  @property({ type: String, attribute: 'page-type' }) accessor pageType = 'groundplan'
  @property({ type: String, attribute: 'page-context' }) accessor pageContext: DrawingContext = 'groundplan'
  @property({ type: Boolean }) accessor toolsOpen = false
  @property({ type: Boolean }) accessor canUndo = false
  @property({ type: Boolean }) accessor canRedo = false
  @property({ type: Boolean }) accessor snap = true
  @property({ type: Boolean }) accessor measurements = false
  @property({ type: String }) accessor currentAction = ''
  @property({ type: Boolean }) accessor isNativeRoute = false
  static styles = [styles, menuStyle]

  onChange(property: string) {
    if (property === 'pageContext') this.shadowRoot?.querySelector<HTMLElement>('#drawing-tools')?.hidePopover()
  }

  firstRender(): void {
    const sh = window.cadleShell
    this.snap = !sh?.freeDraw
    this.measurements = !!sh?.showMeasurements
    this.currentAction = sh?.action ?? ''
    this.isNativeRoute = location.hash.includes('#!/editor/model')
    pubsub.subscribe('shell.snap', this.#onSnap)
    pubsub.subscribe('shell.measurements', this.#onMeasurements)
    pubsub.subscribe('shell.action', this.#onAction)
    pubsub.subscribe('editor.controls.state', this.#onControlsState)
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    pubsub.unsubscribe('shell.snap', this.#onSnap)
    pubsub.unsubscribe('shell.measurements', this.#onMeasurements)
    pubsub.unsubscribe('shell.action', this.#onAction)
    pubsub.unsubscribe('editor.controls.state', this.#onControlsState)
  }

  #onControlsState = (state: { canUndo?: boolean; canRedo?: boolean }) => {
    this.canUndo = Boolean(state.canUndo)
    this.canRedo = Boolean(state.canRedo)
  }

  #onSnap = (value: boolean) => {
    this.snap = !!value
  }

  #onMeasurements = (value: boolean) => {
    this.measurements = !!value
  }

  #onAction = (value: string) => {
    this.currentAction = value ?? ''
  }

  @listen('hashchange', { target: 'window' })
  onHashChange() {
    this.isNativeRoute = location.hash.includes('#!/editor/model')
  }

  drawText = () => {
    const sh = window.cadleShell
    if (!sh) return
    sh.action = 'draw-text'
  }

  #undo = () => window.cadleShell?.undo?.()
  #redo = () => window.cadleShell?.redo?.()
  #toggleMeasurements = () => {
    const sh = window.cadleShell
    if (sh) sh.showMeasurements = !sh.showMeasurements
  }

  #pickTool = (tool: DrawTool) => {
    const sh = window.cadleShell
    if (!sh) return
    if (!drawingActionVisible(this.pageContext, tool.action)) return
    if (tool.action === 'draw-heating-auto') { void sh.createUnderfloorHeatingPlan(); return }
    sh.action = tool.action
    this.shadowRoot?.querySelector<HTMLElement>('#drawing-tools')?.hidePopover()
  }

  #isToolActive(tool: DrawTool) {
    if (tool.action === 'select') return !this.currentAction || this.currentAction === 'select'
    return this.currentAction === tool.action
  }

  #visibleTools(): DrawTool[] {
    return drawingTools().filter((t) => {
      if (!drawingActionVisible(this.pageContext, t.action)) return false
      if (this.isNativeRoute && t.classicOnly) return false
      if (!this.isNativeRoute && t.nativeOnly) return false
      return true
    }).map(tool => this.pageContext === 'onewire' && tool.action === 'draw-line'
      ? { ...tool, title: uiText('Draw annotation line', 'Annotatielijn tekenen') } : tool)
  }

  #toolButton(tool: DrawTool, menu = false) {
    return html`<button type="button" class=${menu ? 'tool menu-tool' : tool.action === 'draw-heating-auto' ? 'tool heating-auto' : tool.action === 'draw-differential' ? 'tool differential-placement' : 'tool'}
      title=${tool.hint ?? tool.title} aria-label=${tool.title}
      aria-pressed=${this.#isToolActive(tool) ? 'true' : 'false'}
      ?active=${this.#isToolActive(tool)} @click=${() => this.#pickTool(tool)}>
      <custom-icon icon=${tool.icon}></custom-icon>
      ${menu ? html`<span>${tool.title}</span>${this.#isToolActive(tool) ? html`<custom-icon class="tool-check" icon="check"></custom-icon>` : ''}` : ''}
      ${!menu && tool.action === 'draw-heating-auto' ? html`<span>${uiText('Pipe layout', 'Legplan')}</span>` : ''}
      ${!menu && tool.action === 'draw-differential' ? html`<span>${uiText('RCD', 'Diff')}</span>` : ''}
    </button>`
  }

  #openTools = (event: MouseEvent) => {
    const trigger = event.currentTarget as HTMLElement
    const menu = this.shadowRoot?.querySelector<HTMLElement>('#drawing-tools')
    if (!menu) return
    if (menu.matches(':popover-open')) { menu.hidePopover(); return }
    const rect = trigger.getBoundingClientRect()
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 256))}px`
    menu.style.top = `${rect.bottom + 8}px`
    menu.style.maxHeight = `${Math.max(120, window.innerHeight - rect.bottom - 24)}px`
    menu.showPopover({ source: trigger })
    if (!event.detail) menu.querySelector<HTMLButtonElement>('button')?.focus()
  }

  @listen('resize', { target: 'window' })
  closeToolsOnResize() {
    this.shadowRoot?.querySelector<HTMLElement>('#drawing-tools')?.hidePopover()
  }

  render() {
    const tools = this.#visibleTools()
    const context = this.pageContext
    const heatingTools = tools.filter((tool) => tool.action === 'draw-heating-auto')
    const planTools = tools.filter(tool => (primaryArchitecturalActions as readonly string[]).includes(tool.action))
    const extraTools = tools.filter((tool) => tool.action !== 'select' && !['draw-text', 'draw-symbol'].includes(tool.action) &&
      !heatingTools.includes(tool) && tool.action !== 'draw-differential' && !planTools.includes(tool))
    const extraActive = extraTools.find((tool) => this.#isToolActive(tool))
    return html`
      <div class="tool-group history-tools" role="group" aria-label="${uiText('Undo and redo', 'Ongedaan maken en opnieuw uitvoeren')}">
        <button type="button" class="tool" title="${uiText('Undo (⌘/Ctrl Z)', 'Ongedaan maken (⌘/Ctrl Z)')}" aria-label="${uiText('Undo', 'Ongedaan maken')}" ?disabled=${this.isNativeRoute && !this.canUndo} @click=${this.#undo}>
          <custom-icon icon="undo"></custom-icon>
        </button>
        <button type="button" class="tool" title="${uiText('Redo (⌘/Ctrl Shift Z)', 'Opnieuw (⌘/Ctrl Shift Z)')}" aria-label="${uiText('Redo', 'Opnieuw')}" ?disabled=${this.isNativeRoute && !this.canRedo} @click=${this.#redo}>
          <custom-icon icon="redo"></custom-icon>
        </button>
      </div>
      <div class="tool-group selection-tools" role="group" aria-label="${uiText('Selection', 'Selectie')}">
        ${this.#toolButton(tools.find((tool) => tool.action === 'select')!)}
      </div>
      <slot></slot>
      ${planTools.length ? html`<div class="tool-group" role="group" aria-label="${context === 'heating-plan' ? uiText('Room data', 'Ruimtegegevens') : uiText('Floor plan tools', 'Grondplangereedschap')}">
        ${planTools.map((tool) => this.#toolButton(tool))}
        ${tools.filter((tool) => tool.action === 'draw-differential').map((tool) => this.#toolButton(tool))}
      </div>` : ''}
      <div class="tool-group drawing-tools" role="group" aria-label="${uiText('Drawing and annotations', 'Tekenen en annoteren')}">
        ${tools.filter((tool) => ['draw-text', 'draw-symbol'].includes(tool.action)).map((tool) => this.#toolButton(tool))}
        ${extraTools.length ? html`<button type="button" class="tool more-tools" title=${extraActive ? `${uiText('Drawing tools', 'Tekengereedschap')} · ${extraActive.title}` : uiText('More drawing tools', 'Meer tekengereedschap')}
          aria-label="${uiText('More drawing tools', 'Meer tekengereedschap')}" aria-expanded=${this.toolsOpen ? 'true' : 'false'} aria-controls="drawing-tools"
          ?active=${Boolean(extraActive)} @click=${this.#openTools}>
          <custom-icon icon=${extraActive?.icon ?? 'more_vert'}></custom-icon>
          <custom-icon class="menu-chevron" icon="keyboard_arrow_down"></custom-icon>
        </button>` : ''}
      </div>
      ${heatingTools.length ? html`<div class="tool-group drawing-tools" role="group" aria-label="${uiText('Underfloor heating', 'Vloerverwarming')}">
        ${heatingTools.map((tool) => this.#toolButton(tool))}
      </div>` : ''}
      ${context !== 'heating-schedule' ? html`<div class="tool-group view-tools" role="group" aria-label="${uiText('Drawing aids', 'Tekenhulpen')}">
        <button type="button" class="tool" title="${uiText('Toggle measurements', 'Maten tonen of verbergen')}" aria-label="${uiText('Toggle measurements', 'Maten tonen of verbergen')}"
          aria-pressed=${this.measurements ? 'true' : 'false'} ?active=${this.measurements} @click=${this.#toggleMeasurements}>
          <custom-icon icon="measuring_tape"></custom-icon>
        </button>
      </div>` : ''}
      ${extraTools.length ? html`<div id="drawing-tools" class="tool-popover" popover="auto" aria-label="${uiText('Drawing tools', 'Tekengereedschap')}"
        @keydown=${(event: KeyboardEvent) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          this.shadowRoot?.querySelector<HTMLElement>('#drawing-tools')?.hidePopover()
          requestAnimationFrame(() => this.shadowRoot?.querySelector<HTMLButtonElement>('.more-tools')?.focus())
        }}
        @toggle=${(event: ToggleEvent) => { this.toolsOpen = event.newState === 'open' }}>
        <div class="popover-heading">${uiText('Drawing tools', 'Tekengereedschap')}</div>
        ${extraTools.map((tool) => this.#toolButton(tool, true))}
      </div>` : ''}
    `
  }
}
