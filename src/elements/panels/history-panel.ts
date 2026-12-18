import settingsStyle from '../modals/settings-style.css' with { type: 'css' }
import { uiText } from '../../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './history-panel.css' with { type: 'css' }
@customElement('history-panel')
export class HistoryPanel extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ type: Array }) accessor entries: Array<{ id: string; label: string; timestamp: number }> = []
  static styles = [styles, settingsStyle]

  onChange(property: string) {
    if (property !== 'open') return

    this.toggleAttribute('data-open', this.open)
    this.setAttribute('aria-hidden', String(!this.open))
  }

  #close = () => {
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))
  }

  #restore(id: string) {
    this.dispatchEvent(new CustomEvent('restore-history', { bubbles: true, composed: true, detail: { id } }))
  }

  render() {
    if (!this.open) return html``

    return html`
      <div class="panel">
        <div class="header">
          <div>
            <h3>${uiText('Restore project', 'Project herstellen')}</h3>
            <p>${this.entries.length} ${uiText('restore points · last 10 · all pages and circuit data', 'herstelpunten · laatste 10 · alle pagina’s en kringgegevens')}</p>
          </div>
          <button @click=${this.#close}>${uiText('Close', 'Sluiten')}</button>
        </div>
        <div class="content">
          <button @click=${() => this.dispatchEvent(new CustomEvent('create-history', { bubbles: true, composed: true }))}>
            ${uiText('Create restore point', 'Herstelpunt maken')}
          </button>
          ${this.entries.length === 0
            ? html`<div class="empty">${uiText('No restore points yet. Create one or update the single-line diagram. Restore points remain available when you reopen the project.', 'Nog geen herstelpunten. Maak er zelf een, of werk het eendraads bij. Herstelpunten blijven na heropenen beschikbaar.')}</div>`
            : this.entries.map(
                (entry) => html`
                  <div class="entry">
                    <div class="entry-title">
                      <strong>${entry.label}</strong>
                      <span class="timestamp">${new Date(entry.timestamp).toLocaleString(uiText('en-GB', 'nl-BE'))}</span>
                    </div>
                    <button @click=${() => this.#restore(entry.id)}>${uiText('Restore this project', 'Dit project herstellen')}</button>
                  </div>
                `
              )}
        </div>
      </div>
    `
  }
}
