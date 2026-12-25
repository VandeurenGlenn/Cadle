import settingsStyle from '../elements/modals/settings-style.css' with { type: 'css' }
import { uiText } from '../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './create-project.css' with { type: 'css' }
import '@vandeurenglenn/lite-elements/button.js'
import { create } from '../api/project.js'
import { ProjectInput } from '../types.js'
import { createInitialElectricalProfile, InitialProfileError } from './initial-electrical-profile.js'
import { getInstallerProfile, saveInstallerProfile } from '../api/installer-profile.js'
@customElement('create-project-field')
export class CreateProjectField extends LiteElement {
  @property({ type: String }) accessor installerName = ''
  @property({ type: String }) accessor installerLastName = ''
  @property({ type: String }) accessor installerCompany = ''
  @property({ type: String }) accessor installerCapacity = ''
  @property({ type: String }) accessor installerBtw = ''
  @property({ type: String }) accessor formError = ''
  @property({ type: Boolean }) accessor creating = false
  #installerEdited = false

  static styles = [styles, settingsStyle]

  async connectedCallback(): Promise<void> {
    super.connectedCallback()
    const profile = await getInstallerProfile()
    this.installerName ||= profile.name
    this.installerLastName ||= profile.lastname
    this.installerCompany ||= profile.company
    this.installerCapacity ||= profile.capacity || uiText('Installer', 'Installateur')
    this.installerBtw ||= profile.btw
  }

  #fieldValue(label: string): string {
    const field = [...(this.shadowRoot?.querySelectorAll<HTMLInputElement>('input[data-field]') ?? [])].find(
      (input) => input.dataset.field === label
    )
    return (field?.value ?? '').trim()
  }

  #textField(key: string, label: string, value = '', type: 'text' | 'number' = 'text', required = false) {
    return html`
      <label class="input-field">
        <span>${label}${required ? ' *' : ''}</span>
        <input
          data-field=${key}
          type=${type}
          .value=${value}
          ?required=${required}
          @input=${() => { if (['Name', 'Last name', 'Role', 'Company', 'VAT / company number'].includes(key)) this.#installerEdited = true }} />
      </label>
    `
  }

  #selectValue(name: string): string {
    return (this.shadowRoot?.querySelector<HTMLSelectElement>(`select[name="${name}"]`)?.value ?? '').trim()
  }

  #createProject = async () => {
    if (this.creating) return
    this.formError = ''
    const projectName = this.#fieldValue('Project name')
    const pageName = this.#fieldValue('Page name')
    const customerName = this.#fieldValue('Customer name')
    const customerLastName = this.#fieldValue('Customer last name')
    const installerName = this.#fieldValue('Name')
    const installerLastName = this.#fieldValue('Last name')
    const installerCompany = this.#fieldValue('Company')
    const installerCapacity = this.#fieldValue('Role')
    const installerBtw = this.#fieldValue('VAT / company number')
    const street = this.#fieldValue('Street')
    const houseNumber = this.#fieldValue('House number')
    const postalCode = this.#fieldValue('Postal code')
    const city = this.#fieldValue('City')
    const eanCode = this.#fieldValue('EAN code')
    const mainFuseA = Number(this.#fieldValue('Main fuse (A)')) || 0
    const distributor = this.#fieldValue('Distributor')
    const boardName = this.#fieldValue('Distribution board')
    const mainRcdCurrentA = Number(this.#fieldValue('Main RCD current (A)'))
    const mainRcdSensitivityMa = Number(this.#fieldValue('Main RCD sensitivity (mA)'))
    const mainRcdPoles = Number(this.#fieldValue('Main RCD poles'))
    const supplyConfiguration = this.#selectValue('supplyConfiguration')
    const earthingSystem = this.#selectValue('earthingSystem')
    const mainRcdType = this.#selectValue('mainRcdType')
    if (!projectName) {
      this.formError = uiText('Enter a project name.', 'Vul een projectnaam in.')
      return
    }
    const normalizedEan = eanCode.replace(/\s+/g, '')
    if (normalizedEan && !/^\d{18}$/.test(normalizedEan)) {
      this.formError = uiText('The EAN code must contain exactly 18 digits.', 'De EAN-code moet precies 18 cijfers bevatten.')
      return
    }
    let electricalProfile: ProjectInput['electricalProfile']
    try {
      electricalProfile = createInitialElectricalProfile({
        supplyConfiguration, earthingSystem, distributor, boardName,
        defaultBoardName: uiText('Main distribution board', 'Hoofdverdeelbord'),
        mainRcdCurrentA, mainRcdSensitivityMa, mainRcdPoles, mainRcdType
      })
    } catch (error) {
      this.formError = error instanceof InitialProfileError && error.code === 'supply-required'
        ? uiText('Choose the known grid connection before entering electrical details, or leave these details blank.', 'Kies de bekende netaansluiting voordat je elektrische gegevens invult, of laat deze gegevens leeg.')
        : uiText('Enter all RCD specifications or leave them blank until confirmed.', 'Vul alle gegevens van de hoofddifferentieel in of laat ze leeg tot ze bevestigd zijn.')
      return
    }
    const project: ProjectInput = {
      name: projectName,
      customer: {
        name: customerName,
        lastname: customerLastName
      },
      installer: {
        name: installerName,
        lastname: installerLastName,
        capacity: installerCapacity || undefined,
        btw: installerBtw || undefined
      },
      company: installerCompany,
      address: {
        street,
        number: houseNumber,
        postalCode,
        city
      },
      eanCode: normalizedEan || undefined,
      mainFuseA: mainFuseA > 0 ? mainFuseA : undefined,
      electricalProfile
    }
    this.creating = true
    try {
      try {
        if (this.#installerEdited) await saveInstallerProfile({
          name: installerName,
          lastname: installerLastName,
          company: installerCompany,
          capacity: installerCapacity,
          btw: installerBtw
        })
      } catch (error) {
        console.warn('Project will be created without updating the reusable installer profile.', error)
      }
      await create(project, pageName || uiText('Situation plan', 'Situatieplan'))
    } catch (error) {
      console.error(uiText('Unable to create project', 'Project aanmaken mislukt'), error)
      this.formError = uiText('The project could not be created. Please try again.', 'Het project kon niet worden aangemaakt. Probeer opnieuw.')
    } finally {
      this.creating = false
    }
  }

  render() {
    return html`
      <flex-container>
        <div class="project-form">
          <h1 class="title">${uiText('Create project', 'Project aanmaken')}</h1>
          <p class="subtitle">${uiText('Start drawing right away. You can add project and installation details later.', 'Begin meteen te tekenen. Je kunt project- en installatiegegevens later aanvullen.')}</p>
          <div class="sections">
            <section class="block block-wide">
              <h4>Project</h4>
              ${this.#textField('Project name', uiText('Project name', 'Projectnaam'), '', 'text', true)} ${this.#textField('Page name', uiText('First page name', 'Naam eerste blad'), uiText('Situation plan', 'Situatieplan'))}
            </section>
          </div>
          <details class="optional-details">
            <summary>${uiText('Add project and installation details (optional)', 'Project- en installatiegegevens toevoegen (optioneel)')}</summary>
            <p class="optional-note">${uiText('Only enter technical values you know. Unconfirmed details can be added later in Project details.', 'Vul alleen gekende technische waarden in. Onbevestigde gegevens kun je later toevoegen via Projectgegevens.')}</p>
            <div class="sections">
            <section class="block">
              <h4>${uiText('Customer', 'Klant')}</h4>
              ${this.#textField('Customer name', uiText('Customer name', 'Voornaam klant'))} ${this.#textField('Customer last name', uiText('Customer last name', 'Achternaam klant'))}
            </section>
            <section class="block">
              <h4>${uiText('Installer', 'Installateur')}</h4>
              ${this.#textField('Name', uiText('Name', 'Voornaam'), this.installerName)} ${this.#textField('Last name', uiText('Last name', 'Achternaam'), this.installerLastName)}
              ${this.#textField('Role', uiText('Role', 'Hoedanigheid'), this.installerCapacity)}
              ${this.#textField('Company', uiText('Company', 'Bedrijf'), this.installerCompany)}
              ${this.#textField('VAT / company number', uiText('VAT / company number', 'Btw- of ondernemingsnummer'), this.installerBtw)}
            </section>
            <section class="block">
              <h4>${uiText('Address', 'Adres')}</h4>
              ${this.#textField('Street', uiText('Street', 'Straat'))}
              <div class="address-row">${this.#textField('House number', uiText('House number', 'Huisnummer'))} ${this.#textField('Postal code', uiText('Postal code', 'Postcode'))}</div>
              ${this.#textField('City', uiText('City', 'Gemeente'))}
            </section>
            <section class="block block-wide">
              <h4>${uiText('Technical installation details', 'Technische installatiegegevens')}</h4>
              <div class="field-grid">
                ${this.#textField('EAN code', uiText('EAN code', 'EAN-code'))} ${this.#textField('Main fuse (A)', uiText('Main fuse (A)', 'Hoofdzekering (A)'), '', 'number')}
                ${this.#textField('Distributor', uiText('Distribution system operator', 'Distributienetbeheerder'))}
                <label class="select-field"
                  ><span>${uiText('Grid connection', 'Netaansluiting')}</span
                  ><select name="supplyConfiguration">
                    <option value="" selected>${uiText('To be confirmed', 'Nog te bevestigen')}</option>
                    <option value="1x230V+N">1 × 230 V (L + N)</option>
                    <option value="3x230V">3 × 230 V</option>
                    <option value="3x400V+N">3 × 400 V + N</option>
                  </select></label
                >
                <label class="select-field"
                  ><span>${uiText('Earthing system', 'Aardingsstelsel')}</span
                  ><select name="earthingSystem">
                    <option value="unknown" selected>${uiText('To be confirmed', 'Nog te bevestigen')}</option>
                    <option value="TT">TT</option>
                    <option value="TN">TN</option>
                    <option value="IT">IT</option>
                  </select></label
                >
              </div>
            </section>
            <section class="block block-wide">
              <h4>${uiText('Main board and differential protection', 'Hoofdverdeelbord en differentieelbeveiliging')}</h4>
              <div class="field-grid">
                ${this.#textField('Distribution board', uiText('Distribution board', 'Verdeelbord'))}
                ${this.#textField('Main RCD current (A)', uiText('Main RCD current (A)', 'Hoofddifferentieel (A)'), '', 'number')}
                ${this.#textField('Main RCD sensitivity (mA)', uiText('Main RCD sensitivity (mA)', 'Gevoeligheid hoofddifferentieel (mA)'), '', 'number')}
                ${this.#textField('Main RCD poles', uiText('Main RCD poles', 'Polen hoofddifferentieel'), '', 'number')}
                <label class="select-field"
                  ><span>${uiText('RCD type', 'Type differentieel')}</span
                  ><select name="mainRcdType">
                    <option value="" selected>${uiText('To be confirmed', 'Nog te bevestigen')}</option>
                    <option value="AC">AC</option>
                    <option value="A">A</option>
                    <option value="F">F</option>
                    <option value="B">B</option>
                    <option value="other">${uiText('Other', 'Andere')}</option>
                  </select></label
                >
              </div>
            </section>
            </div>
          </details>
          ${this.formError
            ? html`<p
                class="form-error"
                role="alert">
                ${this.formError}
              </p>`
            : ''}
          <div class="actions">
            <span class="required-note">${uiText('* Required fields', '* Verplichte velden')}</span>
            <custom-button
              type="filled"
              .label=${this.creating ? uiText('Creating…', 'Aanmaken…') : uiText('Create project', 'Project aanmaken')}
              aria-disabled=${String(this.creating)}
              @click=${() => {
                if (!this.creating) void this.#createProject()
              }}></custom-button>
          </div>
        </div>
      </flex-container>
    `
  }
}
