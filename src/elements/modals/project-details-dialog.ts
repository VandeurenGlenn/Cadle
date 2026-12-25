import { uiText } from '../../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './project-details-dialog.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }
import './signature-pad-dialog.js'
import type { SignatureRole, SignatureSavedDetail } from './signature-pad-dialog.js'
import type { Project, Projects, UUID } from '../../types.js'
import { getProjectData, getProjects, set, setProjectData } from '../../api/project.js'
import { normalizeElectricalProfile, phaseConfigurationForSupply } from '../../editor/electrical-profile.js'
import { saveInstallerProfile } from '../../api/installer-profile.js'

type ProjectDetailsSavedDetail = {
  project: Project
  projects: Projects
}

@customElement('project-details-dialog')
export class ProjectDetailsDialog extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ attribute: false }) accessor project: Project | null = null
  @property({ type: String }) accessor projectKey: UUID = '' as UUID

  @property({ type: String }) accessor drawingRevision = ''
  @property({ type: String }) accessor drawingRevisionDate = ''
  @property({ type: String }) accessor projectName = ''
  @property({ type: String }) accessor customer = ''
  @property({ type: String }) accessor installer = ''
  @property({ type: String }) accessor company = ''
  @property({ type: String }) accessor street = ''
  @property({ type: String }) accessor houseNumber = ''
  @property({ type: String }) accessor postalCode = ''
  @property({ type: String }) accessor city = ''
  @property({ type: String }) accessor installerCapacity = ''
  @property({ type: String }) accessor installerBtw = ''
  @property({ type: String }) accessor eanCode = ''
  @property({ type: Number }) accessor mainFuseA = 0
  @property({ type: String }) accessor logoUrl = ''
  @property({ type: String }) accessor logoColor = ''
  @property({ type: Number }) accessor logoScale = 1
  @property({ type: Boolean }) accessor showInstallerSignatureOnPlans = false
  @property({ type: String }) accessor installerSignatureUrl = ''
  @property({ type: String }) accessor customerSignatureUrl = ''
  @property({ type: Boolean }) accessor signaturePadOpen = false
  @property({ type: String }) accessor signaturePadRole: SignatureRole = 'installer'
  @property({ type: String }) accessor electricalEdition = ''
  @property({ type: String }) accessor distributor = ''
  @property({ type: String }) accessor supplyConfiguration: '' | '1x230V+N' | '3x230V' | '3x400V+N' | 'other' = ''
  @property({ type: Number }) accessor supplyVoltageV = 230
  @property({ type: String }) accessor phaseConfiguration:
    | 'single-phase'
    | 'three-phase'
    | 'L1+N'
    | 'L2+N'
    | 'L3+N'
    | 'L1+L2+L3+N' = 'L1+N'
  @property({ type: String }) accessor earthingSystem: 'TT' | 'TN' | 'IT' | 'unknown' = 'unknown'
  @property({ type: Number }) accessor defaultPoles = 2
  @property({ type: String }) accessor boardName = 'Main distribution board'
  @property({ type: Number }) accessor mainRcdCurrentA = 0
  @property({ type: Number }) accessor mainRcdSensitivityMa = 0
  @property({ type: Number }) accessor mainRcdPoles = 0
  @property({ type: String }) accessor mainRcdType: '' | 'AC' | 'A' | 'F' | 'B' | 'other' = ''

  static styles = [styles, settingsStyle]

  onChange(property: string) {
    if (property === 'open') {
      this.toggleAttribute('data-open', this.open)
      this.setAttribute('aria-hidden', String(!this.open))
    }
    if (property === 'project' || property === 'open') {
      this.#syncFormFromProject()
    }
  }

  #syncFormFromProject() {
    if (!this.open) return
    this.drawingRevision = this.project?.drawingRevision ?? ''
    this.drawingRevisionDate = this.project?.drawingRevisionDate ?? ''
    this.projectName = this.project?.name ?? ''
    this.logoUrl = this.project?.logoUrl?.trim() ?? ''
    this.logoColor = this.project?.logoColor?.trim() ?? ''
    this.logoScale =
      typeof this.project?.logoScale === 'number' && Number.isFinite(this.project.logoScale)
        ? Math.max(0.4, Math.min(2.5, this.project.logoScale))
        : 1
    this.showInstallerSignatureOnPlans = this.project?.showInstallerSignatureOnPlans === true
    this.installerSignatureUrl = this.project?.installerSignatureUrl?.trim() ?? ''
    this.customerSignatureUrl = this.project?.customerSignatureUrl?.trim() ?? ''
    this.customer = [this.project?.customer?.name ?? '', this.project?.customer?.lastname ?? '']
      .map((value) => value.trim())
      .filter(Boolean)
      .join(' ')
    this.installer = [this.project?.installer?.name ?? '', this.project?.installer?.lastname ?? '']
      .map((value) => value.trim())
      .filter(Boolean)
      .join(' ')
    this.company = this.project?.company ?? ''
    this.street = this.project?.address?.street ?? ''
    this.houseNumber = this.project?.address?.number ?? ''
    this.postalCode = this.project?.address?.postalCode ?? ''
    this.city = this.project?.address?.city ?? ''
    this.installerCapacity = this.project?.installer?.capacity || 'Installateur'
    this.installerBtw = this.project?.installer?.btw ?? ''
    this.eanCode = this.project?.eanCode ?? ''
    this.mainFuseA = this.project?.mainFuseA ?? 0
    const profile = normalizeElectricalProfile(this.project?.electricalProfile)
    this.electricalEdition = profile.edition
    this.distributor = profile.distributor
    this.supplyConfiguration = this.project?.electricalProfile ? profile.supplyConfiguration : ''
    this.supplyVoltageV = profile.supplyVoltageV
    this.phaseConfiguration = profile.phaseConfiguration
    this.earthingSystem = profile.earthingSystem
    this.defaultPoles = profile.defaultPoles
    const board = profile.boards?.[0]
    this.boardName = this.project?.electricalProfile ? board?.name ?? uiText('Main distribution board', 'Hoofdverdeelbord') : uiText('Main distribution board', 'Hoofdverdeelbord')
    this.mainRcdCurrentA = board?.mainDifferential?.ratedCurrentA ?? 0
    this.mainRcdSensitivityMa = board?.mainDifferential?.sensitivityMa ?? 0
    this.mainRcdPoles = board?.mainDifferential?.poles ?? 0
    this.mainRcdType = board?.mainDifferential?.type ?? ''
  }

  #close = () => {
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))
  }

  #onMetaInput = (event: Event) => {
    const target = event.currentTarget as HTMLInputElement | null
    const field = target?.dataset.field ?? ''
    const value = target?.value ?? ''
    switch (field) {
      case 'drawingRevision':
        this.drawingRevision = value
        break
      case 'drawingRevisionDate':
        this.drawingRevisionDate = value
        break
      case 'projectName':
        this.projectName = value
        break
      case 'customer':
        this.customer = value
        break
      case 'installer':
        this.installer = value
        break
      case 'company':
        this.company = value
        break
      case 'street':
        this.street = value
        break
      case 'houseNumber':
        this.houseNumber = value
        break
      case 'postalCode':
        this.postalCode = value
        break
      case 'city':
        this.city = value
        break
      case 'installerCapacity':
        this.installerCapacity = value
        break
      case 'installerBtw':
        this.installerBtw = value
        break
      case 'eanCode':
        this.eanCode = value
        break
      case 'mainFuseA':
        this.mainFuseA = Math.max(0, Number(value) || 0)
        break
      case 'logoUrl':
        this.logoUrl = value
        break
      case 'logoColor':
        this.logoColor = value
        break
      case 'logoScale':
        this.logoScale = Math.max(0.4, Math.min(2.5, Number(value) || 1))
        break
      case 'electricalEdition':
        this.electricalEdition = value
        break
      case 'distributor':
        this.distributor = value
        break
      case 'supplyConfiguration': {
        const configuration = value === '1x230V+N' || value === '3x230V' || value === '3x400V+N' || value === 'other' ? value : ''
        this.supplyConfiguration = configuration
        if (configuration && configuration !== 'other') {
          this.supplyVoltageV = configuration === '3x400V+N' ? 400 : 230
          this.phaseConfiguration = phaseConfigurationForSupply(configuration)
          this.defaultPoles = configuration === '3x400V+N' ? 4 : configuration === '3x230V' ? 3 : 2
        }
        break
      }
      case 'supplyVoltageV':
        this.supplyVoltageV = Math.max(1, Number(value) || 230)
        break
      case 'phaseConfiguration':
        if (
          value === 'single-phase' ||
          value === 'three-phase' ||
          value === 'L1+N' ||
          value === 'L2+N' ||
          value === 'L3+N' ||
          value === 'L1+L2+L3+N'
        ) {
          this.phaseConfiguration = value
        }
        break
      case 'earthingSystem':
        this.earthingSystem = value === 'TT' || value === 'TN' || value === 'IT' ? value : 'unknown'
        break
      case 'defaultPoles':
        this.defaultPoles = Math.max(1, Number(value) || 2)
        break
      case 'boardName':
        this.boardName = value
        break
      case 'mainRcdCurrentA':
        this.mainRcdCurrentA = Number(value)
        break
      case 'mainRcdSensitivityMa':
        this.mainRcdSensitivityMa = Number(value)
        break
      case 'mainRcdPoles':
        this.mainRcdPoles = Number(value)
        break
      case 'mainRcdType':
        this.mainRcdType = value === 'A' || value === 'AC' || value === 'F' || value === 'B' || value === 'other' ? value : ''
        break
      default:
        break
    }
  }

  #logoPickerValue() {
    const value = this.logoColor.trim()
    return /^#[0-9a-f]{6}$/i.test(value) ? value : '#2d231c'
  }

  #onLogoFilePicked = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement | null
    const file = input?.files?.[0]
    if (!file) return

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error(uiText('Unable to read logo file', 'Logobestand lezen mislukt')))
      reader.onload = () => {
        const result = reader.result
        if (typeof result === 'string') resolve(result)
        else reject(new Error(uiText('Unsupported logo file payload', 'Onbekend logoformaat')))
      }
      reader.readAsDataURL(file)
    })

    this.logoUrl = dataUrl
    if (input) input.value = ''
  }

  #clearLogo = () => {
    this.logoUrl = ''
  }

  #blobToDataUrl = (blob: Blob): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error(uiText('Unable to encode signature image', 'Handtekening coderen mislukt')))
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result)
        else reject(new Error(uiText('Unsupported signature image payload', 'Onbekend afbeeldingsformaat voor handtekening')))
      }
      reader.readAsDataURL(blob)
    })

  #optimizedSignatureDataUrl = async (file: File): Promise<string> => {
    const acceptedTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])
    if (!acceptedTypes.has(file.type)) throw new Error(uiText('Use a PNG, JPEG or WebP image.', 'Gebruik een PNG-, JPEG- of WebP-afbeelding.'))
    if (file.size > 12 * 1024 * 1024) throw new Error(uiText('The signature image must be smaller than 12 MB.', 'De handtekening moet kleiner zijn dan 12 MB.'))

    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    image.decoding = 'async'
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error(uiText('Unable to decode signature image', 'Handtekening inlezen mislukt')))
        image.src = objectUrl
      })

      const sourceWidth = image.naturalWidth
      const sourceHeight = image.naturalHeight
      if (sourceWidth <= 0 || sourceHeight <= 0) throw new Error(uiText('The signature image has no visible dimensions.', 'De afbeelding heeft geen zichtbare afmetingen.'))
      const scale = Math.min(1, 1600 / sourceWidth, 600 / sourceHeight)
      const width = Math.max(1, Math.round(sourceWidth * scale))
      const height = Math.max(1, Math.round(sourceHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error(uiText('Canvas is unavailable.', 'Het tekenvlak is niet beschikbaar.'))
      context.drawImage(image, 0, 0, width, height)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error(uiText('Unable to optimize signature image', 'Handtekening optimaliseren mislukt')))),
          'image/png'
        )
      })
      canvas.width = 1
      canvas.height = 1
      return await this.#blobToDataUrl(blob)
    } finally {
      image.src = ''
      URL.revokeObjectURL(objectUrl)
    }
  }

  #onSignatureFilePicked = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement | null
    const file = input?.files?.[0]
    const role = input?.dataset.signature
    if (!file || (role !== 'installer' && role !== 'customer')) return
    try {
      const dataUrl = await this.#optimizedSignatureDataUrl(file)
      if (role === 'installer') this.installerSignatureUrl = dataUrl
      else this.customerSignatureUrl = dataUrl
    } catch (error) {
      globalThis.alert(error instanceof Error ? error.message : uiText('Unable to add signature image.', 'Handtekening toevoegen mislukt.'))
    } finally {
      if (input) input.value = ''
    }
  }

  #clearSignature = (role: 'installer' | 'customer') => {
    if (role === 'installer') this.installerSignatureUrl = ''
    else this.customerSignatureUrl = ''
  }

  #openSignaturePad = (role: SignatureRole) => {
    this.signaturePadRole = role
    this.signaturePadOpen = true
  }

  #closeSignaturePad = () => {
    this.signaturePadOpen = false
  }

  #useDrawnSignature = (event: CustomEvent<SignatureSavedDetail>) => {
    const { role, dataUrl } = event.detail
    if (role === 'installer') this.installerSignatureUrl = dataUrl
    else this.customerSignatureUrl = dataUrl
    this.signaturePadOpen = false
  }

  #openSignatureFilePicker = (role: SignatureRole) => {
    this.shadowRoot?.querySelector<HTMLInputElement>(`input[data-signature="${role}"]`)?.click()
  }

  #onLogoColorPick = (event: Event) => {
    const target = event.currentTarget as HTMLInputElement | null
    this.logoColor = target?.value?.trim() ?? ''
  }

  #save = async () => {
    if (!this.project || !this.projectKey) return

    const splitPersonName = (value: string): { first: string; last: string } => {
      const parts = value.trim().split(/\s+/).filter(Boolean)
      if (parts.length === 0) return { first: '', last: '' }
      if (parts.length === 1) return { first: parts[0], last: '' }
      return {
        first: parts.slice(0, -1).join(' '),
        last: parts[parts.length - 1]
      }
    }

    const nextProject = structuredClone(this.project)
    const customerParts = this.customer.trim().split(/\s+/).filter(Boolean)
    const customerName = customerParts.length > 0 ? customerParts.slice(0, -1).join(' ') || customerParts[0] : ''
    const customerLastName = customerParts.length > 1 ? customerParts[customerParts.length - 1] : ''
    const installer = splitPersonName(this.installer)

    if (!nextProject.customer) {
      nextProject.customer = { name: '', lastname: '' }
    }
    if (!nextProject.installer) {
      nextProject.installer = { name: '', lastname: '' }
    }
    if (!nextProject.address) {
      nextProject.address = { street: '', number: '', postalCode: '', city: '' }
    }

    nextProject.drawingRevision = this.drawingRevision.trim() || undefined
    nextProject.drawingRevisionDate = this.drawingRevisionDate || undefined
    nextProject.name = this.projectName.trim()
    const logo = this.logoUrl.trim()
    const logoColor = this.logoColor.trim()
    nextProject.logoUrl = logo.length > 0 ? logo : undefined
    nextProject.logoColor = logoColor.length > 0 ? logoColor : undefined
    nextProject.logoScale = Math.max(0.4, Math.min(2.5, this.logoScale))
    nextProject.installerSignatureUrl = this.installerSignatureUrl.trim() || undefined
    nextProject.showInstallerSignatureOnPlans = Boolean(nextProject.installerSignatureUrl && this.showInstallerSignatureOnPlans)
    nextProject.customerSignatureUrl = this.customerSignatureUrl.trim() || undefined
    nextProject.customer.name = customerName
    nextProject.customer.lastname = customerLastName
    nextProject.installer.name = installer.first
    nextProject.installer.lastname = installer.last
    nextProject.company = this.company.trim()
    nextProject.address.street = this.street.trim()
    nextProject.address.number = this.houseNumber.trim()
    nextProject.address.postalCode = this.postalCode.trim()
    nextProject.address.city = this.city.trim()
    nextProject.installer.capacity = this.installerCapacity.trim() || undefined
    nextProject.installer.btw = this.installerBtw.trim() || undefined
    nextProject.eanCode = this.eanCode.trim() || undefined
    nextProject.mainFuseA = this.mainFuseA > 0 ? this.mainFuseA : undefined
    if (this.supplyConfiguration) {
      const hasMainRcd = !!(this.mainRcdCurrentA || this.mainRcdSensitivityMa || this.mainRcdPoles || this.mainRcdType)
      if (hasMainRcd && !(Number.isFinite(this.mainRcdCurrentA) && this.mainRcdCurrentA > 0 &&
        Number.isFinite(this.mainRcdSensitivityMa) && this.mainRcdSensitivityMa > 0 &&
        Number.isInteger(this.mainRcdPoles) && this.mainRcdPoles >= 2 && this.mainRcdPoles <= 4 && this.mainRcdType)) {
        globalThis.alert(uiText('Enter all RCD specifications or leave them blank until confirmed.', 'Vul alle gegevens van de hoofddifferentieel in of laat ze leeg tot ze bevestigd zijn.'))
        return
      }
      const existingProfile = normalizeElectricalProfile(nextProject.electricalProfile)
      const existingMainBoard = existingProfile.boards[0]
      nextProject.electricalProfile = normalizeElectricalProfile({
        standard: 'AREI',
        edition: this.electricalEdition,
        distributor: this.distributor,
        supplyConfiguration: this.supplyConfiguration,
        supplyVoltageV: this.supplyVoltageV,
        phaseConfiguration: this.phaseConfiguration,
        earthingSystem: this.earthingSystem,
        defaultPoles: this.defaultPoles,
        boards: [
          {
            ...existingMainBoard,
            id: existingMainBoard?.id ?? 'main',
            name: this.boardName.trim() || uiText('Main distribution board', 'Hoofdverdeelbord'),
            rails: existingMainBoard?.rails?.length ? existingMainBoard.rails : [{ id: 'rail-1', name: 'Rail 1' }],
            mainDifferential: hasMainRcd && this.mainRcdType ? {
              ...existingMainBoard?.mainDifferential,
              id: existingMainBoard?.mainDifferential?.id ?? 'main-rcd',
              ratedCurrentA: this.mainRcdCurrentA,
              sensitivityMa: this.mainRcdSensitivityMa,
              poles: this.mainRcdPoles,
              type: this.mainRcdType
            } : undefined
          },
          ...existingProfile.boards.slice(1)
        ]
      })
    }

    await setProjectData(this.projectKey, nextProject)
    await set(this.projectKey, nextProject.name)
    try {
      await saveInstallerProfile({
        name: installer.first,
        lastname: installer.last,
        company: nextProject.company,
        capacity: nextProject.installer.capacity,
        btw: nextProject.installer.btw ?? ''
      })
    } catch (error) {
      console.warn(uiText('Project was saved, but the reusable installer profile could not be updated.', 'Project opgeslagen. Het installateursprofiel kon niet worden bijgewerkt.'), error)
    }

    const savedProject = await getProjectData(this.projectKey)
    const projects = await getProjects()

    this.dispatchEvent(
      new CustomEvent<ProjectDetailsSavedDetail>('saved', {
        bubbles: true,
        composed: true,
        detail: {
          project: savedProject,
          projects
        }
      })
    )

    this.#close()
  }

  render() {
    if (!this.open) return html``

    return html`
      <div
        class="panel"
        @click=${(event: Event) => event.stopPropagation()}>
        <div class="header">
          <div>
            <h3>${uiText('Project details', 'Projectgegevens')}</h3>
            <p>${uiText('Edit the information used in title blocks and exports.', 'Bewerk de gegevens die gebruikt worden in het titelblok en exports.')}</p>
          </div>
          <button
            type="button"
            @click=${this.#close}>
            ${uiText('Close', 'Sluiten')}
          </button>
        </div>
        <div class="form-grid">
          <label>
            <span>Project</span>
            <input
              .value=${this.projectName}
              data-field="projectName"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Drawing revision', 'Versie plannen')}</span>
            <input .value=${this.drawingRevision} data-field="drawingRevision" @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Revision date', 'Versiedatum')}</span>
            <input type="date" .value=${this.drawingRevisionDate} data-field="drawingRevisionDate" @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Logo URL', 'Logo-URL')}</span>
            <input
              .value=${this.logoUrl}
              data-field="logoUrl"
              @input=${this.#onMetaInput}
              placeholder="${uiText('https://... or data:image/...', 'https://... of data:image/...')}" />
          </label>
          <div class="logo-controls">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              @change=${this.#onLogoFilePicked} />
            <button
              type="button"
              class="clear-logo"
              @click=${this.#clearLogo}>
              ${uiText('Remove logo', 'Logo verwijderen')}
            </button>
          </div>
          <div class="logo-style-controls">
            <label>
              <span>${uiText('Logo color', 'Logokleur')}</span>
              <input
                type="color"
                .value=${this.#logoPickerValue()}
                @input=${this.#onLogoColorPick} />
            </label>
            <label>
              <span>${uiText('Logo scale', 'Logogrootte')}</span>
              <input
                type="number"
                min="0.4"
                max="2.5"
                step="0.1"
                .value=${String(this.logoScale)}
                data-field="logoScale"
                @input=${this.#onMetaInput} />
            </label>
          </div>
          <label>
            <span>${uiText('Customer', 'Klant')}</span>
            <input
              .value=${this.customer}
              data-field="customer"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Installer', 'Installateur')}</span>
            <input
              .value=${this.installer}
              data-field="installer"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Company', 'Bedrijf')}</span>
            <input
              .value=${this.company}
              data-field="company"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Street', 'Straat')}</span>
            <input
              .value=${this.street}
              data-field="street"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Number', 'Nummer')}</span>
            <input
              .value=${this.houseNumber}
              data-field="houseNumber"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Postal code', 'Postcode')}</span>
            <input
              .value=${this.postalCode}
              data-field="postalCode"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('City', 'Gemeente')}</span>
            <input
              .value=${this.city}
              data-field="city"
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Installer role', 'Hoedanigheid uitvoerder')}</span>
            <input .value=${this.installerCapacity} data-field="installerCapacity" @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Installer VAT / company number', 'BTW / KBO installateur')}</span>
            <input
              .value=${this.installerBtw}
              data-field="installerBtw"
              @input=${this.#onMetaInput}
              placeholder="BE 0xxx.xxx.xxx" />
          </label>
          <label>
            <span>${uiText('EAN code (18 digits)', 'EAN-code (18 cijfers)')}</span>
            <input
              .value=${this.eanCode}
              data-field="eanCode"
              @input=${this.#onMetaInput}
              placeholder="541448860000000000" />
          </label>
          <label>
            <span>${uiText('Main fuse (A)', 'Hoofdzekering (A)')}</span>
            <input
              type="number"
              min="0"
              step="1"
              .value=${this.mainFuseA > 0 ? String(this.mainFuseA) : ''}
              data-field="mainFuseA"
              @input=${this.#onMetaInput}
              placeholder="40" />
          </label>
          <div class="form-section">
            <strong>${uiText('Signatures', 'Handtekeningen')}</strong>
            <span>${uiText('Draw here or upload an image. Signatures appear automatically on the introduction page.', 'Teken ze hier of upload een afbeelding. Ze worden automatisch op de inleiding geplaatst.')}</span>
          </div>
          <div class="signature-grid">
            <div class="signature-card">
              <strong>${uiText('Installer', 'Installateur')}</strong>
              <div class="signature-preview">
                ${this.installerSignatureUrl
                  ? html`<img
                      src=${this.installerSignatureUrl}
                      alt="${uiText('Installer signature', 'Handtekening installateur')}" />`
                  : html`<span>${uiText('No signature added', 'Geen handtekening toegevoegd')}</span>`}
              </div>
              <input
                class="signature-file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                data-signature="installer"
                @change=${this.#onSignatureFilePicked} />
              <div class="signature-card-actions">
                <button
                  type="button"
                  class="primary"
                  @click=${() => this.#openSignaturePad('installer')}>
                  ${this.installerSignatureUrl ? uiText('Draw again', 'Opnieuw tekenen') : uiText('Draw', 'Tekenen')}
                </button>
                <button
                  type="button"
                  @click=${() => this.#openSignatureFilePicker('installer')}>
                  ${uiText('Upload', 'Uploaden')}
                </button>
                <button
                  type="button"
                  ?disabled=${!this.installerSignatureUrl}
                  @click=${() => this.#clearSignature('installer')}>
                  ${uiText('Delete', 'Verwijderen')}
                </button>
              </div>
              <label>
                <input type="checkbox" .checked=${this.showInstallerSignatureOnPlans}
                  ?disabled=${!this.installerSignatureUrl}
                  @change=${(event: Event) => { this.showInstallerSignatureOnPlans = (event.target as HTMLInputElement).checked }} />
                ${uiText('Also include in the installer box on all drawings in this project', 'Ook in het vak Uitvoerder op alle plannen van dit project')}
              </label>
            </div>
            <div class="signature-card">
              <strong>${uiText('Owner', 'Eigenaar')}</strong>
              <div class="signature-preview">
                ${this.customerSignatureUrl
                  ? html`<img
                      src=${this.customerSignatureUrl}
                      alt="${uiText('Owner signature', 'Handtekening eigenaar')}" />`
                  : html`<span>${uiText('No signature added', 'Geen handtekening toegevoegd')}</span>`}
              </div>
              <input
                class="signature-file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                data-signature="customer"
                @change=${this.#onSignatureFilePicked} />
              <div class="signature-card-actions">
                <button
                  type="button"
                  class="primary"
                  @click=${() => this.#openSignaturePad('customer')}>
                  ${this.customerSignatureUrl ? uiText('Draw again', 'Opnieuw tekenen') : uiText('Draw', 'Tekenen')}
                </button>
                <button
                  type="button"
                  @click=${() => this.#openSignatureFilePicker('customer')}>
                  ${uiText('Upload', 'Uploaden')}
                </button>
                <button
                  type="button"
                  ?disabled=${!this.customerSignatureUrl}
                  @click=${() => this.#clearSignature('customer')}>
                  ${uiText('Delete', 'Verwijderen')}
                </button>
              </div>
            </div>
          </div>
          <div class="form-section">
            <strong>${uiText('Electrical profile', 'Elektrisch profiel')}</strong>
            <span>${uiText('Choose the known grid connection to enable electrical details. Leave unconfirmed device ratings blank.', 'Kies de gekende netaansluiting om de elektrische gegevens in te vullen. Laat onbevestigde toestelwaarden leeg.')}</span>
          </div>
          <label
            ><span>${uiText('Standard', 'Norm')}</span
            ><input
              value="AREI"
              disabled
          /></label>
          <label>
            <span>${uiText('Distribution system operator', 'Distributienetbeheerder')}</span>
            <input
              .value=${this.distributor}
              data-field="distributor"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput}
              placeholder="${uiText('e.g. Fluvius', 'bv. Fluvius')}" />
          </label>
          <label>
            <span>${uiText('Grid connection', 'Netaansluiting')}</span>
            <select
              .value=${this.supplyConfiguration}
              data-field="supplyConfiguration"
              @change=${this.#onMetaInput}>
              <option value="" ?disabled=${Boolean(this.project?.electricalProfile)}>${uiText('To be confirmed', 'Nog te bevestigen')}</option>
              <option value="1x230V+N">1 × 230 V (L + N)</option>
              <option value="3x230V">3 × 230 V (L1 + L2 + L3)</option>
              <option value="3x400V+N">3 × 400 V + N (L1 + L2 + L3 + N)</option>
              <option value="other">${uiText('Other / manual', 'Andere / handmatig')}</option>
            </select>
          </label>
          <label>
            <span>${uiText('Edition / reference', 'Uitgave / referentie')}</span>
            <input
              .value=${this.electricalEdition}
              data-field="electricalEdition"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Supply voltage (V)', 'Netspanning (V)')}</span>
            <input
              type="number"
              min="1"
              .value=${String(this.supplyVoltageV)}
              data-field="supplyVoltageV"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput} />
          </label>
          <label>
            <span>${uiText('Phases', 'Fasen')}</span>
            <select
              .value=${this.phaseConfiguration}
              data-field="phaseConfiguration"
              ?disabled=${!this.supplyConfiguration}
              @change=${this.#onMetaInput}>
              <option value="single-phase">${uiText('1-phase', '1-fasig')}</option>
              <option value="L1+N">L1 + N</option>
              <option value="L2+N">L2 + N</option>
              <option value="L3+N">L3 + N</option>
              <option value="three-phase">3F (L1 + L2 + L3)</option>
              <option value="L1+L2+L3+N">3F + N (L1 + L2 + L3 + N)</option>
            </select>
          </label>
          <label>
            <span>${uiText('Earthing system', 'Aardingsstelsel')}</span>
            <select
              .value=${this.earthingSystem}
              data-field="earthingSystem"
              ?disabled=${!this.supplyConfiguration}
              @change=${this.#onMetaInput}>
              <option value="unknown">${uiText('To be confirmed', 'Nog te bevestigen')}</option>
              <option value="TT">TT</option>
              <option value="TN">TN</option>
              <option value="IT">IT</option>
            </select>
          </label>
          <label>
            <span>${uiText('Default board pole count', 'Standaard pooltal verdeelbord')}</span>
            <input
              type="number"
              min="1"
              step="1"
              .value=${String(this.defaultPoles)}
              data-field="defaultPoles"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput} />
          </label>
          <div class="form-section"><strong>${uiText('Board and main RCD', 'Verdeelbord en hoofddifferentieel')}</strong></div>
          <label
            ><span>${uiText('Board name', 'Naam bord')}</span
            ><input
              .value=${this.boardName}
              data-field="boardName"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput}
          /></label>
          <label
            ><span>${uiText('Rated current (A)', 'Nominale stroom (A)')}</span
            ><input
              type="number"
              min="1"
              .value=${this.mainRcdCurrentA ? String(this.mainRcdCurrentA) : ''}
              data-field="mainRcdCurrentA"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput}
          /></label>
          <label
            ><span>${uiText('Sensitivity (mA)', 'Gevoeligheid (mA)')}</span
            ><input
              type="number"
              min="1"
              .value=${this.mainRcdSensitivityMa ? String(this.mainRcdSensitivityMa) : ''}
              data-field="mainRcdSensitivityMa"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput}
          /></label>
          <label
            ><span>${uiText('Poles', 'Polen')}</span
            ><input
              type="number"
              min="1"
              .value=${this.mainRcdPoles ? String(this.mainRcdPoles) : ''}
              data-field="mainRcdPoles"
              ?disabled=${!this.supplyConfiguration}
              @input=${this.#onMetaInput}
          /></label>
          <label
            ><span>Type</span
            ><select
              .value=${this.mainRcdType}
              data-field="mainRcdType"
              ?disabled=${!this.supplyConfiguration}
              @change=${this.#onMetaInput}>
              <option value="">${uiText('To be confirmed', 'Nog te bevestigen')}</option>
              <option value="AC">AC</option>
              <option value="A">A</option>
              <option value="F">F</option>
              <option value="B">B</option>
              <option value="other">${uiText('Other', 'Andere')}</option>
            </select></label
          >
        </div>
        <div class="footer">
          <button
            type="button"
            @click=${this.#close}>
            ${uiText('Cancel', 'Annuleren')}
          </button>
          <button
            type="button"
            class="primary"
            @click=${this.#save}>
            ${uiText('Save', 'Opslaan')}
          </button>
        </div>
      </div>
      <signature-pad-dialog
        ?open=${this.signaturePadOpen}
        .signatureRole=${this.signaturePadRole}
        @close=${this.#closeSignaturePad}
        @signature-saved=${this.#useDrawnSignature}></signature-pad-dialog>
    `
  }
}
