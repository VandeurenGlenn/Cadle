import { uiText } from '../../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './validation-report.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }

type ValidationIssue = {
  bindingId: string
  severity: 'error' | 'warn' | string
  message: string
  messageNl?: string
  shapeId?: string
}

type ValidationGroup = {
  bindingId: string
  ready: boolean
  switches: number
  loads: number
  neutral: number
  specification?: {
    breakerCurrentA: number
    cableSectionMm2: number
    poles: number
    phaseConfiguration: 'single-phase' | 'three-phase' | 'L1+N' | 'L2+N' | 'L3+N' | 'L1+L2+L3+N'
    breakerCurve?: string
    rcdSensitivityMa?: number
    rcdType?: string
    boardId?: string
    railId?: string
    notes?: string
    source: 'explicit' | 'suggested'
    sources: {
      breakerCurrentA: 'entered' | 'suggested'
      cableSectionMm2: 'entered' | 'suggested'
      poles: 'entered' | 'project' | 'suggested'
      phaseConfiguration: 'entered' | 'project' | 'suggested'
    }
  }
}

export type ValidationReport = {
  totalGroups: number
  readyGroups: number
  errorCount: number
  warningCount: number
  issues: ValidationIssue[]
  groups: ValidationGroup[]
  valid: boolean
}

const sourceLabel = (source: 'entered' | 'suggested' | 'project') =>
  source === 'entered' ? uiText('entered', 'ingevoerd') : source === 'project'
    ? uiText('project', 'project') : uiText('suggested', 'voorgesteld')
const phaseLabel = (phase: NonNullable<ValidationGroup['specification']>['phaseConfiguration']) =>
  phase === 'three-phase' ? uiText('3-phase', '3-fasig')
    : phase === 'single-phase' ? uiText('1-phase', '1-fasig') : phase

@customElement('validation-report')
export class ValidationReportModal extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ attribute: false }) accessor report: ValidationReport | null = null
  @property({ type: String }) accessor projectName = ''
  static styles = [styles, settingsStyle]

  onChange(property: string) {
    if (property !== 'open') return

    this.toggleAttribute('data-open', this.open)
    this.setAttribute('aria-hidden', String(!this.open))
  }

  #close = () => {
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))
  }

  #focusBinding({ bindingId, shapeId }: ValidationIssue) {
    this.dispatchEvent(new CustomEvent('focus-binding', { bubbles: true, composed: true, detail: { bindingId, shapeId } }))
  }

  #generate = () => {
    this.dispatchEvent(new CustomEvent('generate-one-wire', { bubbles: true, composed: true }))
  }

  render() {
    const report = this.report
    if (!this.open || !report) return html``
    return html`
      <div
        class="panel"
        role="dialog"
        aria-modal="true"
        aria-label=${uiText('Circuit check', 'Kringcontrole')}
        @click=${(event: Event) => event.stopPropagation()}>
        <div class="header">
          <div class="title">
            <h3>${uiText('Circuit check', 'Kringcontrole')}</h3>
            <p>${this.projectName || uiText('Current project', 'Huidig project')} ${uiText('• readiness for the one-wire diagram', '• voorbereiding eendraadschema')}</p>
          </div>
          <button @click=${this.#close}>${uiText('Close', 'Sluiten')}</button>
        </div>
        <div class="content">
          <div class="stats">
            <div class="stat"><strong>${report.totalGroups}</strong><span>${uiText('Circuits', 'Kringen')}</span></div>
            <div class="stat"><strong>${report.readyGroups}</strong><span>${uiText('Ready', 'Klaar')}</span></div>
            <div class="stat"><strong>${report.errorCount}</strong><span>${uiText('Errors', 'Fouten')}</span></div>
            <div class="stat"><strong>${report.warningCount}</strong><span>${uiText('Warnings', 'Waarschuwingen')}</span></div>
          </div>
          <div class="group">
            <strong>${uiText('Technical check', 'Technische controle')}</strong>
            <div>
              ${uiText('Cadle checks missing links and conflicting circuit values before building the diagram. Confirm suggested protection and cable values against the installation before inspection.', 'Cadle controleert ontbrekende koppelingen en tegenstrijdige kringwaarden. Controleer vóór de keuring de voorgestelde beveiligingen en kabelwaarden aan de hand van de installatie.')}
            </div>
          </div>
          <div class="issues">
            <div class="row">
              <strong>${uiText('Needs attention', 'Aandacht nodig')}</strong>
              <span>${report.issues.length} ${report.issues.length === 1 ? uiText('item', 'punt') : uiText('items', 'punten')}</span>
            </div>
            ${report.issues.length === 0
              ? html`<div class="group">
                  <div class="row"><strong>${report.totalGroups ? uiText('No structural issues detected', 'Geen structurele problemen gevonden') : uiText('No labelled circuits yet', 'Nog geen kringen met een label')}</strong><span class="pill ${report.totalGroups ? 'ok' : 'warn'}">${report.totalGroups ? uiText('checked', 'gecontroleerd') : uiText('incomplete', 'onvolledig')}</span></div>
                </div>`
              : [...report.issues].sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error')).map(
                  (issue: ValidationIssue) => html`
                    <div
                      class="issue"
                      data-severity=${issue.severity}>
                      <div class="row">
                        <strong>${issue.bindingId || uiText('No circuit label', 'Zonder kringlabel')}</strong>
                        <div class="issue-actions">
                          <span class="pill ${issue.severity === 'error' ? 'error' : 'warn'}">${issue.severity === 'error' ? uiText('Error', 'Fout') : uiText('Warning', 'Waarschuwing')}</span>
                          <button @click=${() => this.#focusBinding(issue)}>${issue.shapeId ? uiText('Show on plan', 'Toon op plan') : uiText('Review circuit', 'Kring controleren')}</button>
                        </div>
                      </div>
                      <div>${uiText(issue.message, issue.messageNl ?? issue.message)}</div>
                    </div>
                  `
                )}
          </div>
          <div class="groups">
            <div class="row"><strong>${uiText('Circuit details', 'Kringgegevens')}</strong></div>
            ${report.groups.map(
              (group: ValidationGroup) => html`
                <details class="group circuit-detail">
                  <summary class="row">
                    <strong>${group.bindingId}</strong>
                    <span class="pill ${group.ready ? 'ok' : 'warn'}">${group.ready ? uiText('ready', 'klaar') : uiText('incomplete', 'onvolledig')}</span>
                  </summary>
                  <div class="circuit-detail-body">
                    <div>${group.switches} ${uiText('switches •', 'schakelaars •')} ${group.loads} ${uiText('loads/sockets •', 'verbruikers/stopcontacten •')} ${group.neutral} ${uiText('other', 'overige')}</div>
                    ${group.specification
                      ? html`
                          <div>
                            ${group.specification.breakerCurrentA} A (${sourceLabel(group.specification.sources.breakerCurrentA)}) •
                            ${group.specification.cableSectionMm2} mm² (${sourceLabel(group.specification.sources.cableSectionMm2)})
                            • ${group.specification.poles}P (${sourceLabel(group.specification.sources.poles)}) •
                            ${phaseLabel(group.specification.phaseConfiguration)}
                            (${sourceLabel(group.specification.sources.phaseConfiguration)})
                          </div>
                          <div>
                            ${group.specification.breakerCurve
                              ? `Curve ${group.specification.breakerCurve}`
                              : uiText('Curve not set', 'Curve niet ingesteld')}
                            •
                            ${group.specification.rcdSensitivityMa
                              ? `${group.specification.rcdSensitivityMa} mA ${group.specification.rcdType ?? ''}`
                              : uiText('No circuit-specific RCD', 'Geen eigen differentieel voor deze kring')}
                            • ${group.specification.boardId ?? 'main'} / ${group.specification.railId ?? 'rail-1'}
                          </div>
                          ${group.specification.notes ? html`<div>${group.specification.notes}</div>` : ''}
                        `
                      : ''}
                  </div>
                </details>
              `
            )}
          </div>
        </div>
        <div class="footer">
          <div>
            ${report.valid
              ? uiText('Cadle can build the diagram. Verify all suggested electrical values before use.', 'Cadle kan het schema maken. Controleer alle voorgestelde elektrische waarden vóór gebruik.')
              : uiText('Review the errors above before creating the one-wire diagram.', 'Los de bovenstaande fouten op voordat je het eendraadschema maakt.')}
          </div>
          <div class="footer-actions">
            <button @click=${this.#close}>${uiText('Close', 'Sluiten')}</button>
            ${report.valid
              ? html`<button
                  class="primary"
                  @click=${this.#generate}>
                  ${uiText('Create one-wire diagram', 'Eendraadschema maken')}
                </button>`
              : ''}
          </div>
        </div>
      </div>
    `
  }
}
