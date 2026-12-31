import settingsStyle from '../elements/modals/settings-style.css' with { type: 'css' }
import { uiText } from '../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './keyboard-shortcuts.css' with { type: 'css' }
import '@vandeurenglenn/lite-elements/divider.js'
import '@vandeurenglenn/flex-elements/container.js'
import '@vandeurenglenn/flex-elements/row.js'
import '@vandeurenglenn/flex-elements/it.js'
import { map } from '@vandeurenglenn/lite/map.js'
import { toolKeyAllowed } from '../editor/keyboard/commands/tool.js'
import type { DrawingContext } from '../editor/drawing-context.js'
import { hotkeyList, type NativeHotkey } from '../editor/keyboard/hotkeys.js'

const dutch = new Map([
  ['undo / redo', 'Ongedaan maken / opnieuw'],
  ['copy', 'Kopiëren'],
  ['cut', 'Knippen'],
  ['paste', 'Plakken'],
  ['group selection', 'Selectie groeperen'],
  ['ungroup selection', 'Groep opheffen'],
  ['scale selection', 'Selectie schalen'],
  ['move selection · 5 px', 'Verplaatsen · 5 px'],
  ['move selection · 1 px', 'Verplaatsen · 1 px'],
  ['move selection · grid step', 'Verplaatsen · rasterstap'],
  ['select all', 'Alles selecteren'],
  ['delete selection', 'Selectie verwijderen'],
  ['cancel current action', 'Actie annuleren'],
  ['rotate selection', 'Selectie draaien'],
  ['flip selection', 'Selectie spiegelen'],
  ['bring forward', 'Naar voren'],
  ['bring to front', 'Naar voorgrond'],
  ['send backwards', 'Naar achteren'],
  ['send to back', 'Naar achtergrond'],
  ['tool shortcuts', 'Gereedschap kiezen'],
  ['insert text', 'Tekst invoegen'],
  ['pan canvas', 'Tekenblad verschuiven'],
  ['end wall chain', 'Muurreeks beëindigen'],
  ['print', 'Afdrukken'],
  ['zoom', 'Zoomen'],
  ['pan viewport', 'Weergave verschuiven'],
  ['general', 'Algemeen'],
  ['transform', 'Transformeren'],
  ['drawing', 'Tekenen'],
  ['export', 'Exporteren'],
  ['navigation', 'Navigatie'],
])
const localLabel = (label: string) => uiText(label, dutch.get(label) ?? label)

@customElement('keyboard-shortcuts')
export class KeyboardShortcuts extends LiteElement {
  @property({ reflect: true, type: Boolean }) accessor open = false
  @property({ type: String }) accessor pageContext: DrawingContext = 'groundplan'
  #close = () => {
    this.open = false
  }

  #renderShortcuts(shortcuts: NativeHotkey[]) {
    shortcuts = shortcuts.filter(shortcut => shortcut.action !== 'end wall chain' || this.pageContext === 'groundplan')
      .map(shortcut => shortcut.action === 'tool shortcuts'
        ? { ...shortcut, keys: shortcut.keys.filter(combo => combo.length === 1 && toolKeyAllowed(this.pageContext, combo[0])) }
        : shortcut)
      .filter(shortcut => shortcut.keys.length > 0)
    return shortcuts.length === 0
      ? html`<p class="no-shortcuts">${uiText('No shortcuts in this category', 'Geen sneltoetsen in deze categorie')}</p>`
      : shortcuts.map(
          ({ keys, action }) =>
            html`<flex-row class="row-item">${this.transformKeys(keys)}<flex-it></flex-it>${localLabel(action)}</flex-row>`
        )
  }

  transformKeys(keys: string[][]) {
    return html`${map(
      keys,
      (combo, comboIndex) => html`
        <span class="combo">
          ${map(combo, (key, keyIndex) => html`${keyIndex ? html`<span class="plus">+</span>` : ''}<kbd>${key}</kbd>`)}
        </span>
        ${comboIndex < keys.length - 1 && keys[comboIndex + 1].length > 0 ? html`<span class="or">/</span>` : ''}
      `
    )}`
  }

  static styles = [styles, settingsStyle]

  render() {
    return html`
      <flex-container @click=${(event: Event) => event.stopPropagation()}>
        <div class="header">
          <div>
            <h3>${uiText('Keyboard Shortcuts', 'Sneltoetsen')}</h3>
            <p>
              ${Object.values(hotkeyList).reduce((count, shortcuts) => count + shortcuts.length, 0)} ${uiText('shortcuts grouped by workflow', 'sneltoetsen per werkwijze')}
            </p>
          </div>
          <button
            class="close"
            @click=${this.#close}>
            ${uiText('Close', 'Sluiten')}
          </button>
        </div>
        <div class="grid">
          ${map(
            Object.entries(hotkeyList),
            ([category, shortcuts]) => html`
              <div class="section">
                <h4>${localLabel(category)}</h4>
                <custom-divider></custom-divider>
                ${this.#renderShortcuts(shortcuts)}
              </div>
            `
          )}
        </div>
      </flex-container>
    `
  }
}
