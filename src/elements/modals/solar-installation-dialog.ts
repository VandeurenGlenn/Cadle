import { uiText } from '../../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import baseStyles from './input-form-dialog.css' with { type: 'css' }
import styles from './solar-installation-dialog.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }
import { distributeSolarPanels, parseInverterDatasheet, parseSolarDatasheet, solarCableDetails, solarStringPanelCounts, solarPanelFields, validateSolarInstallation,
  type SolarCableDetails,
  type SolarInstallation, type SolarInverter, type SolarPanel, type SolarPanelArray } from '../../editor/solar-installation.js'
import { readSolarDatasheet } from '../../editor/solar-datasheet-import.js'
import { parseBatteryDatasheet } from '../../editor/battery-datasheet.js'
import type { SolarBattery } from '../../editor/solar-installation.js'
import { CABLE_INSTALLATION_LABELS, CABLE_TYPES, missingCableFields } from '../../editor/model/cable-designation.js'

const cableInputs = (prefix: string, cable?: SolarCableDetails) => Object.fromEntries(
  Object.entries(cable ?? {}).map(([key, value]) => [`${prefix}-${key}`, String(value)])
)

export type SolarInstallationRequest = {
  rails: { id: string; label: string }[]
  railId?: string
  installation?: SolarInstallation
}
export type SolarInstallationResult = { railId: string; installation: SolarInstallation; newEquipment: boolean }
type DatasheetKind = 'panels' | 'inverter' | 'battery'

@customElement('solar-installation-dialog')
export class SolarInstallationDialog extends LiteElement {
  static styles = [baseStyles, styles, settingsStyle]
  @property({ attribute: false }) accessor values: Record<string, string> = {}
  @property({ attribute: false }) accessor stringPanels: string[] = ['1']
  @property({ attribute: false }) accessor panels: Partial<SolarPanel>[] = []
  @property({ attribute: false }) accessor inverters: Partial<SolarInverter>[] = []
  @property({ attribute: false }) accessor batteries: SolarBattery[] = []
  @property({ attribute: false }) accessor warnings: Record<DatasheetKind, string[]> = { panels: [], inverter: [], battery: [] }
  @property({ attribute: false }) accessor datasheetTexts: Record<DatasheetKind, string> = { panels: '', inverter: '', battery: '' }
  @property({ type: String }) accessor error = ''
  @property({ type: String }) accessor status = ''
  @property({ type: Boolean }) accessor busy = false
  @property({ type: Boolean }) accessor open = false
  #request: SolarInstallationRequest = { rails: [] }
  #resolve: ((result: SolarInstallationResult | null) => void) | null = null
  #sequence = 0

  show(request: SolarInstallationRequest): Promise<SolarInstallationResult | null> {
    this.#resolve?.(null)
    this.#sequence++
    this.#request = request
    const previous = request.installation
    this.values = { railId: request.rails.some((rail) => rail.id === request.railId) ? request.railId! : request.rails[0]?.id ?? '',
      panelCount: '1', stringCount: '1', phases: '1', kind: previous?.kind ?? 'installation',
      ...(previous ? Object.fromEntries(Object.entries(previous).filter(([key]) => !['panel', 'kind', 'panelsPerString', 'battery', 'pvCableDetails', 'acCableDetails'].includes(key)).map(([key, value]) => [key, String(value)])) : {}),
      ...(previous && previous.kind !== 'panels' ? cableInputs('ac', previous.acCableDetails) : {}),
      ...(previous && previous.kind !== 'panels' && previous.battery ? {
        batteryEnabled: 'true', batteryManufacturer: previous.battery.manufacturer ?? '',
        batteryModel: previous.battery.model ?? '',
        batteryCable: previous.battery.dcCable ?? '', batteryDisconnect: previous.battery.disconnect ?? '',
        ...cableInputs('battery', previous.battery.dcCableDetails),
        chargeKW: String(previous.battery.chargeKW ?? ''), dischargeKW: String(previous.battery.dischargeKW ?? ''),
        nominalVoltageV: String(previous.battery.nominalVoltageV ?? ''),
        batteryCapacityKWh: previous.battery.capacityKWh === undefined ? '' : String(previous.battery.capacityKWh)
      } : {}),
      ...(previous && previous.kind !== 'inverter' ? {
        ...Object.fromEntries(Object.entries(previous.panel).map(([key, value]) => [key, String(value)])),
        ...cableInputs('pv', previous.pvCableDetails)
      } : {}) }
    this.stringPanels = previous && previous.kind !== 'inverter' ? solarStringPanelCounts(previous).map(String) : ['1']
    this.panels = []
    this.inverters = []
    this.batteries = []
    this.warnings = { panels: [], inverter: [], battery: [] }
    this.datasheetTexts = { panels: '', inverter: '', battery: '' }
    this.error = ''
    this.status = ''
    this.busy = false
    this.open = true
    this.setAttribute('data-open', '')
    this.setAttribute('aria-hidden', 'false')
    requestAnimationFrame(() => this.shadowRoot?.querySelector<HTMLInputElement>('input')?.focus())
    return new Promise((resolve) => { this.#resolve = resolve })
  }

  #close = (result: SolarInstallationResult | null = null) => {
    this.#sequence++
    this.open = false
    this.removeAttribute('data-open')
    this.setAttribute('aria-hidden', 'true')
    this.#resolve?.(result)
    this.#resolve = null
  }

  #startNew = () => {
    const kind = this.#request.installation?.kind === 'panels' ? 'inverter' : 'panels'
    this.#request = { ...this.#request, installation: undefined }
    this.values = { kind, railId: this.#request.railId ?? this.#request.rails[0]?.id ?? '',
      panelCount: '1', stringCount: '1', phases: '1' }
    this.stringPanels = ['1']
    this.panels = []
    this.inverters = []
    this.batteries = []
    this.warnings = { panels: [], inverter: [], battery: [] }
    this.datasheetTexts = { panels: '', inverter: '', battery: '' }
    this.error = ''
    this.status = ''
  }

  #parse(text: string, kind: DatasheetKind) {
    this.datasheetTexts = { ...this.datasheetTexts, [kind]: text }
    if (kind === 'battery') {
      const parsed = parseBatteryDatasheet(text)
      this.batteries = parsed.batteries
      this.warnings = { ...this.warnings, battery: parsed.warnings }
      this.values = { ...this.values, batteryVariant: '' }
      if (this.batteries.length === 1) this.#chooseBattery(this.batteries[0])
    } else if (kind === 'panels') {
      const parsed = parseSolarDatasheet(text)
      this.panels = parsed.panels
      this.warnings = { ...this.warnings, panels: parsed.warnings }
      this.values = { ...this.values, variant: '' }
      if (parsed.panels.length === 1) this.#choosePanel(parsed.panels[0])
    } else {
      const parsed = parseInverterDatasheet(text)
      this.inverters = parsed.inverters
      this.warnings = { ...this.warnings, inverter: parsed.warnings }
      this.values = { ...this.values, inverterVariant: '' }
      if (parsed.inverters.length === 1) this.#chooseInverter(parsed.inverters[0])
    }
    this.error = ''
  }

  #chooseBattery(battery: SolarBattery) {
    const current = this.values
    const sameModel = !battery.model || current.batteryModel === battery.model
    const field = (key: string, value?: number) => value === undefined
      ? sameModel ? current[key] ?? '' : '' : String(value)
    this.values = { ...current, batteryManufacturer: battery.manufacturer ?? (sameModel ? current.batteryManufacturer : '') ?? '',
      batteryModel: battery.model ?? current.batteryModel ?? '', batteryCapacityKWh: field('batteryCapacityKWh', battery.capacityKWh),
      chargeKW: field('chargeKW', battery.chargeKW), dischargeKW: field('dischargeKW', battery.dischargeKW),
      nominalVoltageV: field('nominalVoltageV', battery.nominalVoltageV) }
  }

  #choosePanel(panel: Partial<SolarPanel>) {
    this.values = { ...this.values, model: panel.model ?? '',
      ...Object.fromEntries(solarPanelFields.map(({ key }) => [key, panel[key] === undefined ? '' : String(panel[key])])) }
  }

  #chooseInverter(inverter: Partial<SolarInverter>) {
    this.values = { ...this.values, inverterModel: inverter.inverterModel ?? '',
      inverterPowerW: inverter.inverterPowerW === undefined ? '' : String(inverter.inverterPowerW),
      maxDcVoltageV: inverter.maxDcVoltageV === undefined ? '' : String(inverter.maxDcVoltageV),
      mpptCount: inverter.mpptCount === undefined ? '' : String(inverter.mpptCount),
      ...(inverter.inverterManufacturer ? { inverterManufacturer: inverter.inverterManufacturer } : {}),
      ...(inverter.phases ? { phases: String(inverter.phases) } : {}) }
  }

  #readFile(event: Event, kind: DatasheetKind) {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (file) void this.#recognizeDatasheet(file, kind)
  }

  async #recognizeDatasheet(file: File, kind: DatasheetKind) {
    if (this.busy) return
    const sequence = ++this.#sequence
    this.busy = true
    this.error = ''
    this.status = uiText('Reading datasheet locally…', 'Datasheet lokaal lezen…')
    try {
      const text = await readSolarDatasheet(file, (status) => {
        if (sequence === this.#sequence) this.status = status
      }, () => sequence === this.#sequence, kind)
      if (sequence !== this.#sequence) return
      this.#parse(text, kind)
      this.status = uiText('Recognition complete. Check the variant and all values.', 'Herkenning klaar. Controleer de variant en alle waarden.')
    } catch (error) {
      if (sequence === this.#sequence) this.error = `Lezen mislukt: ${error instanceof Error ? error.message : String(error)}. Je kunt de gegevens handmatig invullen.`
    } finally {
      if (sequence === this.#sequence) this.busy = false
    }
  }

  #submit = (event: SubmitEvent) => {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    if (this.busy || !form.reportValidity()) return
    const values = this.values
    const kind = values.kind
    if (kind !== 'installation' && kind !== 'panels' && kind !== 'inverter') {
      this.error = uiText('Select a component to add.', 'Kies welk onderdeel je wilt toevoegen.')
      return
    }
    const disconnect = (value: string) => value === 'integrated' || value === 'external' ? value : undefined
    const panels: SolarPanelArray = {
      ...(values.pvCable?.trim() ? { pvCable: values.pvCable.trim() } : {}),
      pvCableDetails: this.#cable('pv'),
      ...(kind === 'installation' && values.pvDisconnect ? { pvDisconnect: disconnect(values.pvDisconnect) } : {}),
      panel: { manufacturer: values.manufacturer?.trim() ?? '', model: values.model?.trim() ?? '', powerWp: Number(values.powerWp),
        ...Object.fromEntries(solarPanelFields.slice(1).filter(({ key }) => values[key]?.trim())
          .map(({ key }) => [key, Number(values[key].replace(',', '.'))])) },
      panelCount: Number(values.panelCount), stringCount: Number(values.stringCount),
      panelsPerString: this.stringPanels.map(Number)
    }
    const inverter: SolarInverter = {
      acCableDetails: this.#cable('ac'),
      ...(values.inverterSerial?.trim() ? { inverterSerial: values.inverterSerial.trim() } : {}),
      ...(values.maxAcKva ? { maxAcKva: Number(values.maxAcKva) } : {}),
      ...(values.acVoltageV ? { acVoltageV: Number(values.acVoltageV) } : {}),
      inverterManufacturer: values.inverterManufacturer?.trim() ?? '', inverterModel: values.inverterModel?.trim() ?? '',
      inverterPowerW: Number(values.inverterPowerW), phases: values.phases === '3' ? 3 : 1,
      breakerCurrentA: Number(values.breakerCurrentA),
      ...(values.maxDcVoltageV?.trim() ? { maxDcVoltageV: Number(values.maxDcVoltageV) } : {}),
      ...(values.mpptCount?.trim() ? { mpptCount: Number(values.mpptCount) } : {}),
      ...(values.batteryEnabled === 'true' ? { battery: {
        ...(values.batteryCable?.trim() ? { dcCable: values.batteryCable.trim() } : {}),
        dcCableDetails: this.#cable('battery'),
        ...(values.batteryDisconnect ? { disconnect: disconnect(values.batteryDisconnect) } : {}),
        ...(values.chargeKW ? { chargeKW: Number(values.chargeKW) } : {}),
        ...(values.dischargeKW ? { dischargeKW: Number(values.dischargeKW) } : {}),
        ...(values.nominalVoltageV ? { nominalVoltageV: Number(values.nominalVoltageV) } : {}),
        ...(values.batteryManufacturer?.trim() ? { manufacturer: values.batteryManufacturer.trim() } : {}),
        ...(values.batteryModel?.trim() ? { model: values.batteryModel.trim() } : {}),
        ...(values.batteryCapacityKWh?.trim() ? { capacityKWh: Number(values.batteryCapacityKWh.replace(',', '.')) } : {})
      } } : {})
    }
    const installation: SolarInstallation = kind === 'panels' ? { ...panels, kind }
      : kind === 'inverter' ? { ...inverter, kind } : { ...panels, ...inverter }
    this.error = validateSolarInstallation(installation) ?? ''
    if (!this.error) this.#close({ railId: values.railId, installation, newEquipment: !this.#request.installation })
  }

  #cable(prefix: string) {
    return solarCableDetails({
      cableType: this.values[`${prefix}-cableType`],
      customCableType: this.values[`${prefix}-cableType`] === 'other' ? this.values[`${prefix}-customCableType`] : undefined,
      sectionMm2: Number(this.values[`${prefix}-sectionMm2`]),
      conductors: Number(this.values[`${prefix}-conductors`]),
      installation: this.values[`${prefix}-installation`],
      hasProtectiveConductor: this.values[`${prefix}-hasProtectiveConductor`] === 'true'
    })
  }

  #cableFields(prefix: string, title: string) {
    const select = (field: string, label: string, options: [string, string][]) => {
      const key = `${prefix}-${field}`
      return html`<label><span>${label}</span><select aria-label=${`${title} – ${label}`}
        @change=${(event: Event) => { this.values = { ...this.values, [key]: (event.target as HTMLSelectElement).value } }}>
        <option value="" .selected=${!this.values[key]}>${uiText('Not specified', 'Niet opgegeven')}</option>
        ${options.map(([value, name]) => html`<option value=${value} .selected=${this.values[key] === value}>${name}</option>`)}
      </select></label>`
    }
    const missing = missingCableFields(this.#cable(prefix))
    const legacy = prefix === 'ac' ? undefined : this.values[prefix === 'pv' ? 'pvCable' : 'batteryCable']
    return html`<p>${title}</p><div class="fields">
      ${select('cableType', uiText('Cable type', 'Kabeltype'), CABLE_TYPES.map(type =>
        [type, type === 'other' ? uiText('Other', 'Ander') : type]))}
      ${this.values[`${prefix}-cableType`] === 'other'
        ? this.#field(`${prefix}-customCableType`, `${title} – ${uiText('Custom cable type', 'Eigen kabeltype')}`) : ''}
      ${this.#field(`${prefix}-sectionMm2`, `${title} – ${uiText('Cross-section (mm²)', 'Sectie (mm²)')}`, true)}
      ${this.#field(`${prefix}-conductors`, `${title} – ${uiText('Number of conductors', 'Aantal aders')}`, true, false, true)}
      ${select('installation', uiText('Installation method', 'Plaatsingswijze'), Object.entries(CABLE_INSTALLATION_LABELS))}
      <label class="battery-option"><input type="checkbox" .checked=${this.values[`${prefix}-hasProtectiveConductor`] === 'true'}
        @change=${(event: Event) => { this.values = { ...this.values,
          [`${prefix}-hasProtectiveConductor`]: String((event.target as HTMLInputElement).checked) } }}>
        ${uiText('Includes protective conductor', 'Met beschermingsgeleider')}</label>
    </div>
    ${legacy ? html`<small>${uiText('Previous designation', 'Vorige aanduiding')}: ${legacy}</small>` : ''}
    ${missing.length ? html`<p role="status">AREI: ${uiText('Incomplete cable details', 'Ontbrekende kabelgegevens')}: ${missing.join(', ')}.</p>` : ''}`
  }

  #field(key: string, label: string, numeric = false, required = false, integer = false) {
    return html`<label><span>${label}</span><input name=${key} aria-label=${label}
      type=${numeric ? 'number' : 'text'} step=${integer ? '1' : 'any'} min=${numeric ? integer ? '1' : '0.001' : ''}
      ?required=${required} .value=${this.values[key] ?? ''}
      @input=${(event: Event) => {
        this.values = { ...this.values, [key]: (event.target as HTMLInputElement).value }
        if (key === 'panelCount' || key === 'stringCount') {
          this.stringPanels = distributeSolarPanels(Number(this.values.panelCount), Number(this.values.stringCount)).map(String)
          this.error = ''
        }
      }} /></label>`
  }

  #disconnect(key: string, label: string) {
    return html`<label><span>${label}</span><select aria-label=${label}
      @change=${(event: Event) => { this.values = { ...this.values, [key]: (event.target as HTMLSelectElement).value } }}>
      <option value="" .selected=${!this.values[key]}>${uiText('Unspecified', 'Niet opgegeven')}</option>
      <option value="integrated" .selected=${this.values[key] === 'integrated'}>${uiText('Integrated', 'Geïntegreerd')}</option>
      <option value="external" .selected=${this.values[key] === 'external'}>${uiText('External', 'Extern')}</option>
    </select></label>`
  }

  #datasheet(kind: DatasheetKind) {
    const panel = kind === 'panels'
    const label = panel ? uiText('panel datasheet', 'paneelfiche') : kind === 'battery' ? uiText('battery datasheet', 'batterijfiche') : uiText('inverter datasheet', 'omvormerfiche')
    return html`
      <label><span>${uiText('PDF or image of', 'PDF of afbeelding van')} ${label}</span>
        <input aria-label=${`${uiText('PDF or image of', 'PDF of afbeelding van')} ${label}`} type="file" accept="application/pdf,.pdf,image/*"
          @change=${(event: Event) => this.#readFile(event, kind)} /></label>
      <small>${uiText('Recognition runs locally without uploading.', 'Herkenning gebeurt lokaal, zonder upload.')} ${panel
        ? uiText('Only STC values are imported.', 'Alleen STC-waarden worden overgenomen.') : kind === 'battery'
          ? uiText('Check capacity, power ratings and voltage. Cable and isolator settings remain manual.', 'Controleer capaciteit, vermogens en spanning. Kabel en scheider blijven handmatig ingesteld.')
          : uiText('Rated AC output differs from recommended DC panel power.', 'Nominaal AC-uitgangsvermogen is niet hetzelfde als aanbevolen DC-paneelvermogen.')}
        ${uiText('Text is extracted directly from PDFs. Scans use OCR. For multi-column sheets, always select your own variant.', 'PDF-tekst wordt rechtstreeks gelezen; scans via tekstherkenning. Kies bij meerdere kolommen altijd je eigen variant.')}</small>
      <details><summary>${uiText('Review recognised text or paste text', 'Herkende tekst controleren of tekst plakken')}</summary>
        <textarea data-datasheet=${kind} aria-label=${`${uiText('Text from', 'Tekst van')} ${label}`} rows="5" .value=${this.datasheetTexts[kind]}
          @input=${(event: Event) => { this.datasheetTexts = { ...this.datasheetTexts, [kind]: (event.target as HTMLTextAreaElement).value } }}></textarea>
        <button type="button" @click=${() => this.#parse(
          this.shadowRoot!.querySelector<HTMLTextAreaElement>(`textarea[data-datasheet="${kind}"]`)!.value, kind)}>
          ${panel ? uiText('Process panel text', 'Paneeltekst verwerken') : kind === 'battery' ? uiText('Process battery text', 'Batterijtekst verwerken') : uiText('Process inverter text', 'Omvormertekst verwerken')}</button>
      </details>
      ${this.warnings[kind].length ? html`<ul class="warnings">${this.warnings[kind].map((warning) => html`<li>${warning}</li>`)}</ul>` : ''}`
  }

  render() {
    if (!this.open) return html``
    const watts = Number(this.values.powerWp) * Number(this.values.panelCount)
    return html`<form role="dialog" aria-modal="true" aria-labelledby="pv-title" @submit=${this.#submit}
      @paste=${(event: ClipboardEvent) => {
        event.stopPropagation()
        const file = [...(event.clipboardData?.files ?? [])].find((file) => file.type.startsWith('image/') || file.type === 'application/pdf')
        const target = event.target instanceof Element ? event.target.closest('[data-equipment]')?.getAttribute('data-equipment') : undefined
        if (file) { event.preventDefault(); void this.#recognizeDatasheet(file,
          target === 'battery' ? 'battery' : target === 'inverter' || (!target && this.values.kind === 'inverter') ? 'inverter' : 'panels') }
      }}
      @keydown=${(event: KeyboardEvent) => {
        event.stopPropagation()
        if (event.key === 'Escape') { event.preventDefault(); this.#close() }
      }}>
      <header><h2 id="pv-title">${uiText('Inverter and solar panels', 'Omvormer en zonnepanelen')}</h2><p>${uiText('Add components individually or together. Each has its own manufacturer and datasheet. Open a PDF or image, or paste a photo into the relevant section. Click the diagram to place the components.', 'Voeg onderdelen apart of samen toe. Elk onderdeel heeft een eigen fabrikant en datasheet. Open een PDF of afbeelding, of plak een foto in het juiste onderdeel. Daarna klik je op het schema om de plaats te kiezen.')}</p></header>
      <label><span>${uiText('Component', 'Onderdeel')}</span><select aria-label="${uiText('Component', 'Onderdeel')}" ?disabled=${this.busy || Boolean(this.#request.installation)}
        @change=${(event: Event) => { this.values = { ...this.values, kind: (event.target as HTMLSelectElement).value }; this.error = '' }}>
        <option value="installation" .selected=${this.values.kind === 'installation'}>${uiText('Inverter and solar panels', 'Omvormer en zonnepanelen')}</option>
        <option value="inverter" .selected=${this.values.kind === 'inverter'}>${uiText('Inverter only', 'Alleen omvormer')}</option>
        <option value="panels" .selected=${this.values.kind === 'panels'}>${uiText('Solar panels only', 'Alleen zonnepanelen')}</option>
      </select></label>
      ${this.values.kind !== 'inverter' ? html`<fieldset data-equipment="panels" ?disabled=${this.busy}>
        <legend>${uiText('Solar panels', 'Zonnepanelen')}</legend>
        ${this.#datasheet('panels')}
        ${this.panels.length > 1 ? html`<label><span>${uiText('Panel variant', 'Paneelvariant')}</span>
          <select aria-label="${uiText('Panel variant', 'Paneelvariant')}" required .value=${this.values.variant ?? ''} @change=${(event: Event) => {
            const index = (event.target as HTMLSelectElement).value
            this.values = { ...this.values, variant: index }
            if (index !== '') this.#choosePanel(this.panels[Number(index)])
          }}><option value="">${uiText('Select the correct column', 'Kies de juiste kolom')}</option>${this.panels.map((panel, index) =>
            html`<option value=${String(index)}>${panel.model || `Variant ${index + 1}`} · ${panel.powerWp ?? '?'} Wp</option>`)}</select></label>` : ''}
      <div class="fields">
        ${this.#field('manufacturer', uiText('Panel manufacturer', 'Merk panelen'))}
        ${this.#field('model', uiText('Panel model', 'Paneelmodel'), false, true)}
        ${solarPanelFields.map(({ key, label }) => this.#field(key, key === 'powerWp' ? uiText('Panel power at STC (Wp)', label) : label, true, key === 'powerWp'))}
        ${this.#field('panelCount', uiText('Panel count', 'Aantal panelen'), true, true, true)}
        ${this.#field('stringCount', uiText('String count', 'Aantal strings'), true, true, true)}
        ${this.values.kind === 'installation' ? this.#disconnect('pvDisconnect', uiText('DC isolator per string', 'DC-scheider per string')) : ''}
      </div>
      ${this.#cableFields('pv', uiText('DC cable per string', 'DC-kabel per string'))}
      <div class="fields">${this.stringPanels.map((count, index) => html`
        <label><span>String ${index + 1} ${uiText('– panel count', '– aantal panelen')}</span>
          <input aria-label=${`String ${index + 1} – ${uiText('panel count', 'aantal panelen')}`} type="number" min="1" step="1" required
            .value=${count} @input=${(event: Event) => {
              this.stringPanels = this.stringPanels.map((value, item) => item === index ? (event.target as HTMLInputElement).value : value)
              this.error = ''
            }} /></label>`)}</div>
      <small>${uiText('Changing the total or number of strings suggests a new distribution. Then adjust the panel count for each string.', 'Bij wijzigen van het totaal of het aantal strings wordt een nieuwe verdeling voorgesteld. Pas daarna elk stringaantal aan.')}</small>
      ${this.values.kind === 'installation' ? html`<small>${uiText('Strings are drawn separately. Verify available DC inputs and MPPT connections.', 'Strings worden afzonderlijk schematisch aangesloten. Controleer zelf de beschikbare DC-ingangen en de aansluiting op de MPPT-trackers.')}</small>` : ''}
      <p>${uiText('Assigned', 'Verdeeld:')} ${this.stringPanels.reduce((sum, count) => sum + Number(count), 0)} / ${this.values.panelCount || '0'} ${uiText('panels. Total DC power', 'panelen. Totaal DC:')} ${Number.isFinite(watts) && watts > 0 ? `${Number((watts / 1000).toFixed(3))} kWp` : '—'}</p>
        ${this.values.kind === 'panels' ? html`<small>${uiText('Panels are placed independently of the AC busbar. Use Connection to link the DC terminal to the inverter.', 'Panelen worden los geplaatst, niet op een AC-kamrail. Verbind de DC-aansluiting met de gewenste omvormer via Verbinding.')}</small>` : ''}
      </fieldset>` : ''}
      ${this.values.kind !== 'panels' ? html`<fieldset data-equipment="inverter" ?disabled=${this.busy}>
        <legend>${uiText('Inverter and connection', 'Omvormer en aansluiting')}</legend>${this.#datasheet('inverter')}
        ${this.inverters.length > 1 ? html`<label><span>${uiText('Inverter variant', 'Omvormervariant')}</span>
          <select aria-label="${uiText('Inverter variant', 'Omvormervariant')}" required @change=${(event: Event) => {
            const index = (event.target as HTMLSelectElement).value
            this.values = { ...this.values, inverterVariant: index }
            if (index !== '') this.#chooseInverter(this.inverters[Number(index)])
          }}><option value="" .selected=${!this.values.inverterVariant}>${uiText('Select the correct column', 'Kies de juiste kolom')}</option>
            ${this.inverters.map((inverter, index) => html`<option value=${String(index)}
              .selected=${this.values.inverterVariant === String(index)}>${inverter.inverterModel || `Variant ${index + 1}`} · ${inverter.inverterPowerW ?? '?'} W AC</option>`)}
          </select></label>` : ''}
        <div class="fields">
        ${this.#field('inverterManufacturer', uiText('Inverter manufacturer', 'Merk omvormer'))}
        ${this.#field('inverterModel', uiText('Inverter model', 'Omvormermodel'), false, true)}
        ${this.#field('inverterSerial', uiText('Inverter serial number', 'Serienummer omvormer'))}
        ${this.#field('maxAcKva', uiText('Maximum AC power (kVA)', 'Maximaal AC-vermogen (kVA)'), true)}
        ${this.#field('acVoltageV', uiText('AC voltage (V)', 'AC-spanning (V)'), true)}
        ${this.#field('inverterPowerW', uiText('Rated inverter AC power (W)', 'Nominaal AC-vermogen omvormer (W)'), true, true)}
        ${this.#field('maxDcVoltageV', uiText('Maximum DC voltage (V)', 'Maximale DC-spanning (V)'), true)}
        ${this.#field('mpptCount', uiText('MPPT tracker count', 'Aantal MPPT-trackers'), true, false, true)}
        <label><span>${uiText('Inverter phases', 'Fasen omvormer')}</span><select aria-label="${uiText('Inverter phases', 'Fasen omvormer')}" .value=${this.values.phases}
          @change=${(event: Event) => { this.values = { ...this.values, phases: (event.target as HTMLSelectElement).value } }}>
          <option value="1" .selected=${this.values.phases === '1'}>${uiText('Single phase (L+N)', '1 fase (L+N)')}</option>
          <option value="3" .selected=${this.values.phases === '3'}>${uiText('Three phases (3L+N)', '3 fasen (3L+N)')}</option></select></label>
        ${this.#field('breakerCurrentA', uiText('PV breaker (A)', 'PV-automaat (A)'), true, true)}
        <label><span>${uiText('Connect to', 'Aansluiten op')}</span><select aria-label="${uiText('Connect to', 'Aansluiten op')}" .value=${this.values.railId}
          @change=${(event: Event) => { this.values = { ...this.values, railId: (event.target as HTMLSelectElement).value } }}>
          ${this.#request.rails.length ? this.#request.rails.map((rail) => html`<option value=${rail.id} .selected=${this.values.railId === rail.id}>${rail.label}</option>`)
            : html`<option value="">${uiText('New busbar', 'Nieuwe kamrail')}</option>`}</select></label>
      </div>
      ${this.#cableFields('ac', uiText('AC cable from breaker to inverter', 'AC-kabel van automaat naar omvormer'))}
      ${(!this.values.inverterSerial?.trim() || !this.values.maxAcKva) ? html`<p role="status">${uiText(
        'PV inspection report: add the inverter serial number and maximum AC power (kVA) if missing.',
        'PV-keuringsverslag: vul het serienummer en het maximale AC-vermogen (kVA) van de omvormer aan als die ontbreken.'
      )}</p>` : ''}
      <label class="battery-option"><input type="checkbox" aria-label="${uiText('Add battery', 'Batterij toevoegen')}" .checked=${this.values.batteryEnabled === 'true'}
        @change=${(event: Event) => { this.values = { ...this.values, batteryEnabled: (event.target as HTMLInputElement).checked ? 'true' : 'false' } }}> ${uiText('Add battery', 'Batterij toevoegen')}</label>
      ${this.values.batteryEnabled === 'true' ? html`<div data-equipment="battery">
        ${this.#datasheet('battery')}
        ${this.batteries.length > 1 ? html`<label><span>${uiText('Battery variant', 'Batterijvariant')}</span>
          <select aria-label="${uiText('Battery variant', 'Batterijvariant')}" required @change=${(event: Event) => {
            const index = (event.target as HTMLSelectElement).value
            this.values = { ...this.values, batteryVariant: index }
            if (index !== '') this.#chooseBattery(this.batteries[Number(index)])
          }}><option value="" .selected=${!this.values.batteryVariant}>${uiText('Select the correct column', 'Kies de juiste kolom')}</option>
          ${this.batteries.map((battery, i) => html`<option value=${String(i)}
            .selected=${this.values.batteryVariant === String(i)}>${battery.model || `Variant ${i+1}`} · ${battery.capacityKWh ?? '?'} kWh</option>`)}
          </select></label>` : ''}
        <div class="fields">
        ${this.#field('batteryManufacturer', uiText('Battery manufacturer', 'Merk batterij'))}
        ${this.#field('batteryModel', uiText('Battery model', 'Batterijmodel'))}
        ${this.#field('batteryCapacityKWh', uiText('Battery capacity (kWh)', 'Batterijcapaciteit (kWh)'), true)}
        ${this.#field('chargeKW', uiText('Maximum charge power (kW)', 'Maximaal laadvermogen (kW)'), true)}
        ${this.#field('dischargeKW', uiText('Maximum discharge power (kW)', 'Maximaal ontlaadvermogen (kW)'), true)}
        ${this.#field('nominalVoltageV', uiText('Rated battery voltage (V DC)', 'Nominale batterijspanning (V DC)'), true)}
        ${this.#disconnect('batteryDisconnect', uiText('Battery DC isolator', 'DC-scheider batterij'))}
        </div>
        ${this.#cableFields('battery', uiText('Battery DC cable', 'DC-kabel batterij'))}
      </div><small>${uiText('The diagram uses a dedicated battery DC input on the inverter, separate from the panels. Check compatibility, protection and wiring requirements.', 'De batterij wordt schematisch op een afzonderlijke DC-batterijaansluiting van de omvormer getekend, niet in serie met de panelen. Controleer of de omvormer en batterij compatibel zijn en welke beveiliging en bedrading nodig zijn.')}</small>` : ''}
      <small>${uiText('Verify protection, cables, DC switching and inverter compatibility. Cadle does not check sizing.', 'Controleer de beveiliging, kabels, DC-schakeling en omvormercompatibiliteit zelf; dit is geen dimensioneringscontrole.')}</small></fieldset>` : ''}
      ${this.status ? html`<p role="status">${this.status}</p>` : ''}
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
      <footer class="actions">
        ${this.#request.installation ? html`<button type="button" ?disabled=${this.busy} @click=${this.#startNew}>${uiText('Add component', 'Nieuw onderdeel toevoegen')}</button>` : ''}
        <button type="button" @click=${() => this.#close()}>${uiText('Cancel', 'Annuleren')}</button>
        <button type="submit" class="primary" ?disabled=${this.busy}>${this.#request.installation ? uiText('Update installation', 'Installatie bijwerken') : uiText('Place PV installation', 'Plaats PV-installatie')}</button></footer>
    </form>`
  }
}
