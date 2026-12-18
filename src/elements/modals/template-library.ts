import { uiText } from '../../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './template-library.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }
const dutch = new Map([
  ['Core', 'Basis'],
  ['Simple Switch Load', 'Schakelaar en verbruiker'],
  ['Single switch and single load with a shared A1 binding to start a correct one-wire pattern.', 'Een schakelaar en verbruiker met gedeeld kringlabel A1.'],
  ['Motor Starter', 'Motorstarter'],
  ['Contactor, overload, and motor blocks laid out as a starter skeleton with B1 bindings.', 'Contactor, overbelastingsbeveiliging en motor met kringlabel B1.'],
  ['3-Phase Distribution', 'Driefasige verdeling'],
  ['A starter distribution layout with three outgoing circuits and labeled phases for page setup.', 'Een verdeelbord met drie uitgaande kringen en faseaanduidingen.'],
  ['Photovoltaic', 'Zonne-energie'],
  ['Solar Installation', 'PV-installatie'],
  ['Starter PV one-line with panel string, DC combiner, inverter, battery bank, disconnect, and AC handoff.', 'Eendraadschema met panelen, DC-verzamelkast, omvormer, batterij, scheider en AC-aansluiting.'],
  ['A1 binding seed', 'Kringlabel A1'],
  ['Switch to load handoff', 'Schakelaar naar verbruiker'],
  ['Starter circuit skeleton', 'Startkring'],
  ['B1 control binding', 'Sturing B1'],
  ['Distribution board shell', 'Verdeelbord'],
  ['Three outgoing circuits', 'Drie uitgaande kringen'],
  ['PV1 string link', 'String PV1'],
  ['B1 battery link', 'Batterij B1'],
  ['A1 AC export link', 'AC-uitgang A1'],
])
const localLabel = (label: string) => uiText(label, dutch.get(label) ?? label)

@customElement('template-library')
export class TemplateLibrary extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ type: Array }) accessor templates: Array<{
    id: string
    name: string
    description: string
    category?: string
    highlights?: string[]
  }> = []

  static styles = [styles, settingsStyle]

  onChange(property: string) {
    if (property !== 'open') return

    this.toggleAttribute('data-open', this.open)
    this.setAttribute('aria-hidden', String(!this.open))
  }

  #close = () => {
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))
  }

  #selectTemplate(id: string) {
    this.dispatchEvent(new CustomEvent('select-template', { bubbles: true, composed: true, detail: { id } }))
  }

  render() {
    if (!this.open) return html``

    return html`
      <div
        class="panel"
        @click=${(event: Event) => event.stopPropagation()}>
        <div class="header">
          <div>
            <h3>${uiText('Template Library', 'Sjablonen')}</h3>
            <p>${uiText('Start a new page from a preconfigured electrical circuit layout.', 'Start een nieuw blad met een vooraf ingestelde kringindeling.')}</p>
          </div>
          <button @click=${this.#close}>${uiText('Close', 'Sluiten')}</button>
        </div>
        <div class="grid">
          ${this.templates.map(
            (template) => html`
              <div class="card">
                ${template.category ? html`<div class="eyebrow">${localLabel(template.category)}</div>` : null}
                <h4>${localLabel(template.name)}</h4>
                <p>${localLabel(template.description)}</p>
                ${template.highlights?.length
                  ? html`
                      <div class="highlights">
                        ${template.highlights.map((highlight) => html`<span class="chip">${localLabel(highlight)}</span>`)}
                      </div>
                    `
                  : null}
                <button
                  class="primary"
                  @click=${() => this.#selectTemplate(template.id)}>
                  ${uiText('Use template', 'Sjabloon gebruiken')}
                </button>
              </div>
            `
          )}
        </div>
      </div>
    `
  }
}
