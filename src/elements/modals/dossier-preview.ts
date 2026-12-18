import { uiText } from '../../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import styles from './dossier-preview.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }

import type { DossierSection } from '../../editor/export/dossier-page-svg.js'

const sections = (): { type: DossierSection; label: string }[] => [
  { type: 'schedule', label: uiText('Circuit overview', 'Kringenoverzicht') },
  { type: 'cabinet', label: uiText('Board layout', 'Kastlayout') },
  { type: 'cable-estimate', label: uiText('Cable estimate', 'Kabelraming') }
]

export type DossierPreviewPage = {
  name: string
  type: string
}

export type DossierPreviewMaterial = {
  name: string
  quantity: number
}

@customElement('dossier-preview')
export class DossierPreview extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ type: String }) accessor projectName = ''
  @property({ attribute: false }) accessor pages: DossierPreviewPage[] = []
  @property({ attribute: false }) accessor warnings: string[] = []
  @property({ attribute: false }) accessor materials: DossierPreviewMaterial[] = []

  @property({ attribute: false }) accessor excluded: DossierSection[] = []

  static styles = [styles, settingsStyle]

  onChange(property: string) {
    if (property !== 'open') return
    if (!this.open) this.excluded = []
    this.toggleAttribute('data-open', this.open)
    this.setAttribute('aria-hidden', String(!this.open))
  }

  #close = () => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))
  #export = () => this.dispatchEvent(new CustomEvent('export-pdf', { detail: this.excluded, bubbles: true, composed: true }))

  render() {
    if (!this.open) return html``
    const pages = this.pages.filter(page => !this.excluded.some(type => type === page.type))
    const available = sections().filter(section => this.pages.some(page => page.type === section.type))
    return html`
      <div
        class="panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dossier-preview-title">
        <header>
          <div>
            <h2 id="dossier-preview-title">${uiText('Review dossier', 'Dossier controleren')}</h2>
            <p>${this.projectName || uiText('Current project', 'Huidig project')} · ${pages.length} ${uiText('document pages', 'documentpagina’s')}</p>
          </div>
        </header>
        <div class="content">
          <section>
            ${available.length ? html`<fieldset>
              <legend>${uiText('Include in PDF', 'Opnemen in pdf')}</legend>
              ${available.map(({ type, label }) => html`
                <label>
                  <input type="checkbox" .checked=${!this.excluded.includes(type)}
                    @change=${(event: Event) => {
                      this.excluded = (event.target as HTMLInputElement).checked
                        ? this.excluded.filter(item => item !== type)
                        : [...this.excluded, type]
                    }}>
                  ${label}
                </label>`)}
            </fieldset>` : ''}
            <h3>${uiText('Pages', 'Bladen')}</h3>
            <ol>
              ${pages.map(
                (page, index) => html`
                  <li>
                    <span class="page-number">${index + 1}</span>
                    <span class="page-name">${page.name}</span>
                    <span class="page-type">${page.type}</span>
                  </li>
                `
              )}
            </ol>
          </section>
          <section>
            <h3>${uiText('Checks', 'Controles')}</h3>
            ${this.warnings.length
              ? html`<ul class="warnings">
                  ${this.warnings.map((warning) => html`<li>${warning}</li>`)}
                </ul>`
              : html`<div class="ready">${uiText('No blocking circuit issues found.', 'Geen blokkerende kringproblemen gevonden.')}</div>`}
            <h3>${uiText('Material list', 'Materiaallijst')}</h3>
            ${this.materials.length
              ? html`<ul>
                  ${this.materials.map(
                    (material) => html`
                      <li>
                        <span class="material-name">${material.name}</span>
                        <span class="quantity">${material.quantity}×</span>
                      </li>
                    `
                  )}
                </ul>`
              : html`<p class="muted">${uiText('No circuit materials are available yet.', 'Nog geen kringmateriaal beschikbaar.')}</p>`}
          </section>
        </div>
        <footer>
          <span class="muted">${uiText('The PDF is created only after this review.', 'De PDF wordt pas na deze controle gemaakt.')}</span>
          <div class="actions">
            <button
              type="button"
              @click=${this.#close}>
              ${uiText('Cancel', 'Annuleren')}
            </button>
            <button
              class="primary"
              type="button"
              @click=${this.#export}>
              ${uiText('Export PDF', 'PDF exporteren')}
            </button>
          </div>
        </footer>
      </div>
    `
  }
}
