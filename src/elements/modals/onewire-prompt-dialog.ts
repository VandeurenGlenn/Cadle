import { uiText } from '../../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/button.js'
import styles from './onewire-prompt-dialog.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }
import { interpretOneWirePrompt, oneWireTopologyPrompt, parseOneWirePrompt } from '../../editor/onewire-prompt.js'
import { defaultPvCableForBreaker } from '../../editor/solar-installation.js'
import { cableLabelText } from '../../editor/model/cable-designation.js'
import { validateOneWireTopology } from '../../editor/onewire-topology-schema.js'
import type { OneWireTopologyPlan } from '../../types.js'

const EXAMPLE =
  'Inkomende kabel is 4x10 mm² EXVB. Hoofdschakelaar 40 A. Hoofddifferentieel 40 A 300 mA. Daarna een remautomaat naar de verbruikers. Er zijn zonnepanelen; plaats deze parallel aan de kant van de hoofddifferentieel.'

@customElement('onewire-prompt-dialog')
export class OneWirePromptDialog extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ type: String }) accessor prompt = ''
  @property({ type: String }) accessor draft = ''
  @property({ attribute: false }) accessor topology: OneWireTopologyPlan | undefined = undefined
  @property({ type: String }) accessor topologyJson = ''
  @property({ type: String }) accessor topologyJsonError = ''
  @property({ type: String }) accessor modelStatus = 'Regelparser'
  @property({ attribute: false }) accessor interpretedPlan: OneWireTopologyPlan | null = null
  @property({ type: Array }) accessor interpretationWarnings: string[] = []

  static styles = [styles, settingsStyle]
  #interpretationSequence = 0
  #jsonManuallyEdited = false

  onChange(property: string) {
    if (property === 'open') {
      this.toggleAttribute('data-open', this.open)
      this.setAttribute('aria-hidden', String(!this.open))
    }
    if (property === 'open' && this.open) {
      this.draft = this.prompt.trim() ? this.prompt : this.topology ? oneWireTopologyPrompt(this.topology) : EXAMPLE
      this.#syncJsonFromPrompt(this.topology)
    }
  }

  #syncJsonFromPrompt(savedPlan?: OneWireTopologyPlan) {
    const prompt = this.draft.trim()
    if (!prompt) {
      this.#interpretationSequence += 1
      this.interpretedPlan = null
      this.interpretationWarnings = []
      this.topologyJson = ''
      this.topologyJsonError = ''
      this.#jsonManuallyEdited = false
      this.modelStatus = 'Regelparser'
      return
    }
    const parsed = parseOneWirePrompt(prompt)
    const missingSavedDifferentials = Boolean(
      savedPlan && parsed.plan.additionalDifferentials?.length && !savedPlan.additionalDifferentials?.length
    )
    const plan = savedPlan
      ? missingSavedDifferentials
        ? { ...savedPlan, additionalDifferentials: parsed.plan.additionalDifferentials }
        : savedPlan
      : parsed.plan
    this.interpretedPlan = plan
    this.interpretationWarnings = parsed.warnings
    this.topologyJson = JSON.stringify(plan, null, 2)
    this.topologyJsonError = ''
    this.#jsonManuallyEdited = false
    const sequence = ++this.#interpretationSequence
    if (savedPlan) {
      this.modelStatus = missingSavedDifferentials ? 'Beschrijving bijgewerkt' : 'Opgeslagen structuur'
      return
    }
    this.modelStatus = 'Lokaal model laden…'
    void import('../../editor/onewire-local-model.js')
      .then(({ loadOneWireLocalModel }) => loadOneWireLocalModel())
      .then(async (model) => {
        const interpreted = await interpretOneWirePrompt(prompt, model)
        if (!this.open || sequence !== this.#interpretationSequence || this.#jsonManuallyEdited) return
        this.interpretedPlan = interpreted.plan
        this.interpretationWarnings = interpreted.warnings
        this.topologyJson = JSON.stringify(interpreted.plan, null, 2)
        this.modelStatus = 'Lokaal model actief'
      })
      .catch(() => {
        if (sequence === this.#interpretationSequence) this.modelStatus = 'Regelparser (model niet beschikbaar)'
      })
  }

  #close = () => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))

  #onInput = (event: Event) => {
    this.draft = (event.target as HTMLTextAreaElement).value
    this.#syncJsonFromPrompt()
  }

  #onTopologyJsonInput = (event: Event) => {
    this.#jsonManuallyEdited = true
    this.topologyJson = (event.target as HTMLTextAreaElement).value
    try {
      const validation = validateOneWireTopology(JSON.parse(this.topologyJson))
      this.topologyJsonError = validation.valid ? '' : validation.errors.join(' ')
      if (validation.valid && validation.value) {
        this.interpretedPlan = validation.value
        this.modelStatus = 'Handmatig gecorrigeerd'
      }
    } catch {
      this.topologyJsonError = uiText('Invalid JSON.', 'JSON is niet geldig.')
    }
  }

  #apply = () => {
    const prompt = this.draft.trim()
    if (!prompt) return
    const parsed = parseOneWirePrompt(prompt)
    let accepted: unknown
    try {
      accepted = JSON.parse(this.topologyJson || JSON.stringify(parsed.plan))
    } catch {
      this.topologyJsonError = uiText('Invalid JSON.', 'JSON is niet geldig.')
      return
    }
    const validation = validateOneWireTopology(accepted)
    if (!validation.valid || !validation.value) {
      this.topologyJsonError = validation.errors.join(' ')
      return
    }
    if (!validation.value.mainDifferential) {
      this.topologyJsonError = uiText('Enter the main RCD current rating in A and sensitivity in mA.', 'Vul de hoofddifferentieel volledig in, met de nominale stroom in A en de gevoeligheid in mA.')
      return
    }
    this.dispatchEvent(
      new CustomEvent('apply-topology', {
        detail: { prompt, topology: validation.value, parserTopology: parsed.plan },
        bubbles: true,
        composed: true
      })
    )
  }

  #topologyPreview(plan: OneWireTopologyPlan) {
    const differentials = plan.additionalDifferentials ?? []
    const solarCable = plan.solarCable ?? defaultPvCableForBreaker(plan.solarBreakerRatedCurrentA)
    const hasConsumerBranch = plan.residualBreaker || plan.consumers || differentials.length > 0
    const step = (label: string, detail = '') => html`
      <li class="flow-step"><strong>${label}</strong>${detail ? html`<span>${detail}</span>` : ''}</li>
    `
    return html`
      <ol class="supply-flow" aria-label="${uiText('Supply in connection order', 'Voeding in aansluitvolgorde')}">
        ${step(uiText('Incoming cable', 'Inkomende kabel'), plan.incomingCable ? cableLabelText(plan.incomingCable, 'x') : uiText('Unspecified', 'Niet opgegeven'))}
        ${step(uiText('Main switch', 'Hoofdschakelaar'), plan.mainSwitch ? `${plan.mainSwitch.ratedCurrentA} A` : uiText('Unspecified', 'Niet opgegeven'))}
        ${step(uiText('kWh meter', 'kWh-meter'))}
        ${step(uiText('Meter-to-board cable', 'Kabel meter → kast'), plan.meterCable ? cableLabelText(plan.meterCable, 'x') : uiText('Not yet specified', 'Nog op te geven'))}
        ${step(uiText('Main RCD', 'Hoofddifferentieel'), plan.mainDifferential
          ? `${plan.mainDifferential.ratedCurrentA} A / ${plan.mainDifferential.sensitivityMa} mA`
          : uiText('Incomplete', 'Nog niet volledig opgegeven'))}
      </ol>
      ${plan.solar || hasConsumerBranch ? html`
        <div class="branch-caption">
          <strong>${uiText('Branches after the main RCD', 'Aftakkingen na de hoofddifferentieel')}</strong>
          ${plan.solar && hasConsumerBranch ? html`<p>${uiText('These two branches are connected in parallel', 'Deze twee takken zijn parallel aangesloten')}${plan.residualBreaker ? uiText(' · solar panels upstream of the limiting breaker', ': de zonnepanelen zitten vóór de remautomaat') : ''}.</p>` : ''}
        </div>
        <div class="topology-branches">
          ${plan.solar ? html`
            <section class="topology-branch solar-branch" aria-label="${uiText('Solar branch', 'Aftakking zonnepanelen')}">
              <h4>${uiText('Solar panels', 'Zonnepanelen')}</h4>
              <ol class="branch-flow" aria-label="${uiText('Solar connection', 'Aansluiting zonnepanelen')}">
                ${step(uiText('PV breaker', 'PV-automaat'), [
                  plan.solarBreakerPoles ? `${plan.solarBreakerPoles}P` : '',
                  plan.solarBreakerRatedCurrentA ? `${plan.solarBreakerRatedCurrentA} A` : ''
                ].filter(Boolean).join(' '))}
                ${step(uiText('PV cable', 'PV-kabel'), solarCable ? cableLabelText(solarCable) : uiText('Not yet specified', 'Nog op te geven'))}
                ${step(uiText('Inverter / solar panels', 'Omvormer / zonnepanelen'))}
              </ol>
            </section>
          ` : ''}
          ${hasConsumerBranch ? html`
            <section class="topology-branch consumer-branch" aria-label="${uiText('Load branch', 'Aftakking verbruikers')}">
              <h4>${uiText('Loads', 'Verbruikers')}</h4>
              <ol class="branch-flow" aria-label="${uiText('Load busbar supply', 'Voeding verbruikersrail')}">
                ${plan.residualBreaker ? step(uiText('Limiting breaker', 'Remautomaat'), `${plan.residualBreakerRatedCurrentA ?? 40} A`) : ''}
                ${step(uiText('Load busbar', 'Verbruikersrail'), plan.residualBreaker
                  ? uiText(`Limited to ${plan.residualBreakerRatedCurrentA ?? 40} A`, `Begrensd op ${plan.residualBreakerRatedCurrentA ?? 40} A`)
                  : uiText('No limiting breaker', 'Zonder remautomaat'))}
              </ol>
              ${differentials.length ? html`
                <p class="rail-caption">${uiText('Additional RCDs from this busbar', 'Bijkomende differentiëlen vanaf deze rail:')}</p>
                <div class="differential-branches">
                  ${differentials.map((item) => {
                    const destination = [
                      item.boardId?.trim() ? uiText(`board ${item.boardId.trim()}`, `kast ${item.boardId.trim()}`) : '',
                      item.railId?.trim() ? uiText(`row ${item.railId.trim()}`, `rij ${item.railId.trim()}`) : '',
                      item.purpose === 'ev' ? 'EV' : item.purpose === 'consumers' ? uiText('loads', 'verbruikers') : uiText('other', 'overig')
                    ].filter(Boolean).join(' · ')
                    return html`
                      <section class="differential-group">
                        <strong>${item.count}${uiText('× RCD', '× differentieel')}</strong>
                        <span>${item.ratedCurrentA ? `${item.ratedCurrentA} A / ` : ''}${item.sensitivityMa} mA${item.rcdType ? ` · type ${item.rcdType}` : ''}</span>
                        <p>${uiText('To', 'Naar')} ${destination}</p>
                      </section>
                    `
                  })}
                </div>
              ` : plan.consumers ? html`<p class="rail-caption">${uiText('From this busbar to the loads / circuits.', 'Vanaf deze rail naar de verbruikers / kringen.')}</p>` : ''}
            </section>
          ` : ''}
        </div>
      ` : ''}
    `
  }

  render() {
    if (!this.open) return html``

    const value = this.draft
    const parsed = value.trim() ? parseOneWirePrompt(value) : null
    const interpreted = this.interpretedPlan ?? parsed?.plan ?? null
    const warnings = this.interpretedPlan ? this.interpretationWarnings : (parsed?.warnings ?? [])
    const missingSavedDifferentials = this.modelStatus === 'Opgeslagen structuur' &&
      Boolean(parsed?.plan.additionalDifferentials?.length) && !interpreted?.additionalDifferentials?.length
    return html`
      <section
        class="panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="onewire-prompt-title"
        @keydown=${(event: KeyboardEvent) => {
          event.stopPropagation()
          if (event.key === 'Escape') { event.preventDefault(); this.#close() }
        }}
        @paste=${(event: ClipboardEvent) => event.stopPropagation()}>
        <header>
          <div>
            <h3 id="onewire-prompt-title">${uiText('Describe the diagram layout', 'Beschrijf de schema-opbouw')}</h3>
            <p>${uiText('Describe how the supply, protection and branches are connected.', 'Schrijf in gewone taal hoe voeding, beveiligingen en aftakkingen verbonden zijn.')}</p>
          </div>
          <custom-button
            type="text"
            label="${uiText('Close', 'Sluiten')}"
            @click=${this.#close}></custom-button>
        </header>
        <main>
          <label>
            <span>${uiText('Description', 'Beschrijving')}</span>
            <textarea
              aria-label="${uiText('Description', 'Beschrijving')}"
              rows="7"
              .value=${value}
              @input=${this.#onInput}
              placeholder="${uiText('Describe your supply and protection devices.', 'Beschrijf de voeding en beveiligingen van jouw installatie.')}"></textarea>
            ${!this.prompt.trim() && !this.topology ? html`<small>${uiText('This editable example has not been saved as an installation. Adjust all values and components to match your installation.', 'Dit is een bewerkbaar voorbeeld, nog geen opgeslagen installatie. Pas alle waarden en onderdelen aan jouw installatie aan.')}</small>` : ''}
            <small
              >${uiText('Include the incoming cable, main switch (A), main RCD (A and mA), limiting breaker, loads and any PV. Specify quantity, mA and destination for additional RCDs, e.g. “2 RCDs 30 mA for loads and 1 for EV”.', 'Vermeld de inkomende kabel, hoofdschakelaar (A), hoofddifferentieel (A en mA), remautomaat, verbruikers en eventuele PV. Voor extra differentiëlen: vermeld aantal, mA en bestemming, bijvoorbeeld “2 diffs 30 mA voor verbruikers en 1 voor EV”.')}</small
            >
            <small>${uiText('Specify the meter-to-board cable separately, e.g. “Cable from kWh meter to board 4x10 mm² XVB”.', 'Vermeld de meter-kastkabel apart, bijvoorbeeld “Kabel van kWh-meter naar kast: 4x10 mm² XVB”.')}</small>
          </label>
          <section class="preview">
            <div class="preview-header">
              <strong>${uiText('Cadle interprets this as', 'Cadle begrijpt dit als')}</strong>
              <span class="model-status">${new Map([
                ['Regelparser', uiText('Rule parser', 'Regelparser')],
                ['Beschrijving bijgewerkt', uiText('Description updated', 'Beschrijving bijgewerkt')],
                ['Opgeslagen structuur', uiText('Saved layout', 'Opgeslagen structuur')],
                ['Lokaal model laden…', uiText('Loading local model…', 'Lokaal model laden…')],
                ['Lokaal model actief', uiText('Local model active', 'Lokaal model actief')],
                ['Regelparser (model niet beschikbaar)', uiText('Rule parser (model unavailable)', 'Regelparser (model niet beschikbaar)')],
                ['Handmatig gecorrigeerd', uiText('Edited manually', 'Handmatig gecorrigeerd')],
              ]).get(this.modelStatus) ?? this.modelStatus}</span>
            </div>
            ${missingSavedDifferentials ? html`
              <p role="status">${uiText('The saved layout is missing an additional RCD in your description. Select', 'De opgeslagen structuur mist de bijkomende differentieel uit je beschrijving. Kies hieronder')} <strong>${uiText('Analyse description again', 'Beschrijving opnieuw analyseren')}</strong> ${uiText('to update the layout.', 'om de structuur bij te werken.')}</p>
            ` : ''}
            ${interpreted ? this.#topologyPreview(interpreted) : html`<p>${uiText('Describe the installation first.', 'Beschrijf eerst de installatie.')}</p>`}
            ${this.#jsonManuallyEdited ? html`<div class="preview-actions">
              <custom-button
                type="text"
                label="${uiText('Analyse description again', 'Beschrijving opnieuw analyseren')}"
                title="${uiText('Replaces local JSON corrections with a new interpretation of the description.', 'Vervangt de lokale JSON-correcties door een nieuwe interpretatie van de beschrijving.')}"
                ?disabled=${!value.trim()}
                @click=${() => this.#syncJsonFromPrompt()}></custom-button>
            </div>` : ''}
          </section>
          <details class="json-review">
            <summary>${uiText('Review or correct the structured JSON', 'Gestructureerde JSON controleren of corrigeren')}</summary>
            <p>${uiText('Corrections stay local and can be used as training data later.', 'Correcties blijven lokaal en kunnen later als trainingsdata gebruikt worden.')}</p>
            <textarea
              aria-label="${uiText('Structured diagram layout', 'Gestructureerde schema-opbouw')}"
              class="json-editor"
              rows="14"
              spellcheck="false"
              .value=${this.topologyJson || (parsed ? JSON.stringify(parsed.plan, null, 2) : '')}
              @input=${this.#onTopologyJsonInput}></textarea>
          </details>
          ${this.topologyJsonError ? html`<p class="json-error" role="alert">${this.topologyJsonError}</p>` : ''}
          ${warnings.length
            ? html`<ul class="warnings">
                ${warnings.map((warning) => html`<li>${warning}</li>`)}
              </ul>`
            : ''}
        </main>
        <footer>
          <span>${uiText('Check this layout before generating.', 'Controleer deze structuur vóór het genereren.')}</span>
          <custom-button
            type="filled"
            label="${uiText('Apply layout', 'Structuur toepassen')}"
            ?disabled=${!value.trim() || Boolean(this.topologyJsonError)}
            @click=${this.#apply}></custom-button>
        </footer>
      </section>
    `
  }
}
