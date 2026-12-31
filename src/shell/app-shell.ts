import { drawingContextForPage } from '../editor/drawing-context.js'
import { language, uiText } from '../preferences/language.js'
import { LiteElement, html, property, customElement, query, listen } from '@vandeurenglenn/lite'
import { shellStyles } from './styles.js'
import { ref } from 'lit/directives/ref.js'
import { parseHash } from './routing.js'
import { generatedOneWireContinuationKey } from '../editor/layout/page-numbering.js'
import { PresenceController } from '../sharing/presence.js'
import { parseProjectShareHash } from '../sharing/project-share-link.js'
import { iconSetTemplate } from '../ui/icon-set.js'
import {
  ensureCustomCatalogLoaded,
  getStoredCustomSymbols,
  setStoredCustomSymbols,
  getCustomCatalogSections
} from '../catalog/custom-symbols.js'
import '@vandeurenglenn/lite-elements/pages.js'
import '@vandeurenglenn/lite-elements/button.js'
import '../elements/header.js'
import pubsub from '../pubsub.js'
import type { ValidationReport } from '../elements/modals/validation-report.js'
import '../elements/modals/page-operation-dialog.js'
import type { PageOperationSubmitDetail } from '../elements/modals/page-operation-dialog.js'
import '../elements/modals/color-picker-dialog.js'
import '../elements/modals/dossier-preview.js'
import type { DossierSection } from '../editor/export/dossier-page-svg.js'
import type { DossierPreviewMaterial, DossierPreviewPage } from '../elements/modals/dossier-preview.js'
import '../elements/modals/input-form-dialog.js'
import type { InputFormDialog, InputFormRequest } from '../elements/modals/input-form-dialog.js'
import type { SolarInstallationDialog, SolarInstallationRequest } from '../elements/modals/solar-installation-dialog.js'
import '../elements/modals/symbol-picker-dialog.js'
import '@vandeurenglenn/lite-elements/icon-set.js'
import '@vandeurenglenn/lite-elements/icon.js'
import state from '../state.js'
import { Color } from '../symbols/default-options.js'
import {
  Project,
  type Projects,
  type UUID,
  type Catalog,
  type JsonValue,
  type OneWireTopologyPlan,
  type ElectricalBoard,
  type CircuitScheduleLayout
} from '../types.js'
import { addPage, getProjectData, getProjects, projectStore, setProjectData } from '../api/project.js'
import { circuitTemplates } from '../templates/circuit-templates.js'
import { type BomRow, type CircuitAnalysis } from '../editor/circuit-analysis.js'
import {
  ensureOneWirePage,
  electricalSettingsPageKey,
  explicitLinkedPageKey,
  installationOneWirePageKeys,
  linkGroundPlanToOneWirePage,
  linkOneWirePageToInstallation,
  linkedGroundplanPageKeys,
  oneWireInstallationRootKey,
  oneWireGenerationPageKeys,
  redundantOneWirePageKeys
} from '../data/page-operations.js'
import type { Shape } from '../editor/model/types.js'
import { clonePageSchema } from '../data/page-schema.js'
import { downloadBom, downloadDataUrl } from '../editor/export/export-commands.js'
import { evaluateOneWirePreflight } from '../editor/onewire-preflight.js'
import { validateOneWireTopology } from '../editor/onewire-topology-schema.js'
import { storeOneWireTrainingExample } from '../editor/onewire-training-data.js'
import { cabinetModulesPerRow, configuredCabinetItems, packCircuitCabinetRows, circuitScheduleDescription, circuitScheduleDescriptionLabel, refreshCircuitScheduleItems, type CircuitScheduleEditorItem, type CircuitScheduleNoteEdit, type CircuitScheduleRailEdit } from '../editor/circuit-schedule-page.js'
import { circuitScheduleProject, mergeCircuitScheduleProject } from '../editor/circuit-schedule-scope.js'
import { addScheduleDifferential, applyCircuitScheduleEdits, assignCircuitScheduleRail, removeEmptyScheduleRail } from '../editor/circuit-schedule-editing.js'
import { cabinetSymbolOptions, isCabinetSymbolChoice } from '../editor/cabinet-circuit-symbols.js'
import { isRcdType } from '../editor/model/electrical.js'
import { addElectricalBoard, addElectricalRail, electricalRailName, electricalRailOptions, nextElectricalRailId, normalizeElectricalProfile } from '../editor/electrical-profile.js'
import { nativeStateForProjectPage } from '../data/project-document.js'
import { connectGoogleDrive, installGoogleDriveExitBackup } from '../data/google-drive-backup.js'

type A4Orientation = 'portrait' | 'landscape'
type A4ExportResult = {
  dataUrl: string
  orientation: A4Orientation
  widthPx: number
  heightPx: number
}

type ShellActionsElement = HTMLElement & {
  hide: () => void
  show: () => void
  fill?: string
}

type ShellProjectPaneElement = HTMLElement & {
  select?: (view: 'project' | 'symbols') => void
}

type ShellPagesElement = HTMLElement & {
  select?: (route: string) => Promise<void> | void
}

type NativeAppElement = HTMLElement & {
  getAutomaticHeatingSettings?: () => import('../editor/automatic-heating-plan.js').AutomaticHeatingSettings | undefined
  startAutomaticHeatingPlan?: (settings: import('../editor/automatic-heating-plan.js').AutomaticHeatingSettings) => void
  undo?: () => void
  redo?: () => void
  exportA4PNG?: (orientation?: A4Orientation | 'auto') => Promise<A4ExportResult>
  exportProjectPdf?: (filename?: string, excluded?: DossierSection[]) => Promise<void>
  analyzeBindings?: (sourcePageKey?: string) => CircuitAnalysis
  getBOMRows?: () => BomRow[]
  getCircuitScheduleEditorItems?: () => CircuitScheduleEditorItem[]
  getDossierCircuitPageList?: () => DossierPreviewPage[]
  getDossierCircuitIssues?: () => CircuitAnalysis['issues']
  autoNameElectrical?: (lightingCircuitCount: number) => { labeled: number; circuitCount: number; message: string }
  generateAutoOneWire?: (
    pageIndex?: number,
    regenerationSources?: readonly Shape[]
  ) => {
    generated: boolean
    circuitCount: number
    pageCount?: number
    message?: string
  }
  waitForPageReady?: (pageKey: string) => Promise<boolean>
  flushPendingSave?: () => Promise<void>
  flushPendingCircuitUpdates?: () => Promise<void>
  createRecoveryPoint?: (label?: string) => Promise<void>
  restoreRecoveryPoint?: (id: string) => Promise<UUID>
  focusBinding?: (bindingId: string) => boolean
  focusElectricalShape?: (shapeId: string) => boolean
  loadReadOnlyPage?: (projectKey: string, pageKey: string) => Promise<void>
  refreshProjectContext?: (project: Project) => void
}

type KeyboardShortcutsElement = HTMLElement & {
  pageContext?: import('../editor/drawing-context.js').DrawingContext
  open?: boolean
}

type LooseElement = HTMLElement & Record<string, string | undefined>

// All decorators and base class now from @vandeurenglenn/lite
declare global {
  interface HTMLElementTagNameMap {
    'app-shell': AppShell
  }
  var cadleShell: AppShell
}
@customElement('app-shell')
export class AppShell extends LiteElement {
  static readonly LAST_OPEN_PROJECT_KEY_STORAGE = 'cadle.lastOpenProjectKey'
  static readonly LAST_OPEN_PAGE_KEY_STORAGE = 'cadle.lastOpenPageKey'
  static readonly DRAWER_WIDTH_STORAGE = 'cadle.projectDrawerWidth'

  #drawerWidth?: number
  #drawerDrag?: { pointerId: number; startX: number; startWidth: number; previousWidth?: number }

  projectStore = projectStore
  symbol: string = ''
  @property({ attribute: false, provides: 'projectName' })
  accessor projectName: string = ''

  @property({ attribute: false, provides: 'loadedPage' })
  accessor loadedPage: string = ''

  @property({ type: String, attribute: false })
  accessor activeRoute = 'projects'

  @property({ type: Boolean, attribute: false })
  accessor mobileDrawerOpen = false

  @property({ type: Boolean, attribute: false })
  accessor symbolPickerOpen = false

  @property({ type: Boolean, attribute: false })
  accessor objectInspectorOpen = false

  @property({ type: Number, attribute: false })
  accessor selectedObjectCount = 0

  @property({ type: Boolean, attribute: false })
  accessor splitViewOpen = false

  @property({ type: String })
  accessor comparisonPageKey = ''

  @property({ type: Boolean, attribute: false })
  accessor googleDriveAuthRequired = false

  @property({ type: Boolean, attribute: false })
  private accessor _serviceWorkerUpdateReady = false

  @property({ type: Boolean, attribute: false })
  private accessor _reloadingForUpdate = false

  @property({ type: String, attribute: false })
  private accessor _serviceWorkerReloadError = ''

  #serviceWorkerRegistration?: ServiceWorkerRegistration
  #serviceWorkerController: ServiceWorker | null = null

  _currentColor: string = ''

  get projectLoaded(): boolean {
    return Boolean(this.projectKey && this.project?.uuid)
  }

  get currentProjectName(): string {
    return this.project?.name ?? this.projectName
  }

  get currentPageKey(): string {
    return this.loadedPage
  }

  get currentPage() {
    return this.loadedPage ? this.project?.pages?.[this.loadedPage] : undefined
  }

  get currentPageName(): string {
    return this.currentPage?.name ?? ''
  }

  get currentPageSchema() {
    return this.currentPage?.schema
  }

  get projectPages() {
    return this.project?.pages ?? {}
  }

  get projectPageEntries() {
    return Object.entries(this.projectPages)
  }

  get linkedPageKey(): string {
    if (!this.project) return ''
    const candidates = this.currentPage?.pageType === 'groundplan'
      ? installationOneWirePageKeys(this.project, this.currentPageKey)
      : this.currentPage?.pageType === 'onewire'
        ? linkedGroundplanPageKeys(this.project, this.currentPageKey) : []
    const explicit = explicitLinkedPageKey(this.project, this.currentPageKey)
    if (candidates.includes(this.comparisonPageKey)) return this.comparisonPageKey
    return explicit && candidates.includes(explicit) ? explicit : candidates[0] ?? ''
  }

  #buildingSettingsPageKey(): string | undefined {
    if (!this.project || !this.currentPageKey) return undefined
    return electricalSettingsPageKey(this.project, this.currentPageKey)
  }

  #buildingSourcePageKey(): string | undefined {
    if (!this.project || !this.currentPageKey) return undefined
    const page = this.project.pages[this.currentPageKey]
    if (page?.pageType === 'groundplan' && !page.heatingPlanOf && !page.heatingScheduleOf) {
      return this.currentPageKey
    }
    if (page?.pageType === 'onewire') return explicitLinkedPageKey(this.project, this.currentPageKey) || undefined
    return undefined
  }

  #buildingSettingsPage() {
    const key = this.#buildingSettingsPageKey()
    return key ? this.project?.pages[key] : undefined
  }

  #legacyBuildingSettingsPage() {
    if (!this.project) return undefined
    const settingsPage = this.#buildingSettingsPage()
    if (settingsPage?.pageType === 'groundplan') return settingsPage
    if (settingsPage?.pageType !== 'onewire') return undefined
    return linkedGroundplanPageKeys(this.project, settingsPage.oneWireOverflowOf ?? this.#buildingSettingsPageKey() ?? '')
      .map((key) => this.project?.pages[key])
      .find((page) => page && (
        page.electricalProfile || page.circuitSpecifications || page.mainFuseA !== undefined ||
        page.oneWirePrompt || page.oneWireTopology
      ))
  }

  get projectPageCount(): number {
    return Object.keys(this.projectPages).length
  }

  @query('cadle-actions')
  accessor actions!: ShellActionsElement

  @query('project-pane')
  accessor projectPane!: ShellProjectPaneElement

  @query('custom-pages')
  accessor pages!: ShellPagesElement

  @property({ type: Object })
  accessor manifest: Record<string, JsonValue> = {}

  @property({ type: Boolean })
  accessor validationReportOpen = false

  @property({ type: Boolean })
  accessor dossierPreviewOpen = false

  @property({ attribute: false })
  accessor dossierPreviewPages: DossierPreviewPage[] = []

  @property({ attribute: false })
  accessor dossierPreviewWarnings: string[] = []

  @property({ attribute: false })
  accessor dossierPreviewMaterials: DossierPreviewMaterial[] = []

  #dossierFilename = ''
  #dossierExportResolver: ((exported: boolean) => void) | null = null

  @property({ attribute: false })
  accessor validationReportData: ValidationReport | null = null

  @property({ type: Boolean })
  accessor historyPanelOpen = false

  @property({ type: Array })
  accessor historyEntries: Array<{ id: string; label: string; timestamp: number }> = []

  @property({ type: Boolean })
  accessor projectDirty = false

  @property({ type: Boolean })
  accessor templateLibraryOpen = false

  @property({ type: Boolean })
  accessor projectDetailsDialogOpen = false

  @property({ type: Boolean })
  accessor circuitScheduleDialogOpen = false

  @property({ attribute: false })
  accessor circuitScheduleItems: CircuitScheduleEditorItem[] = []

  @property({ type: Boolean })
  accessor oneWirePromptDialogOpen = false

  @property({ type: Boolean })
  accessor oneWireTrainingPanelOpen = false

  @property({ type: Boolean })
  accessor projectShareDialogOpen = false

  _freeDraw: boolean = false
  set freeDraw(value: boolean) {
    const next = !!value
    if (this._freeDraw === next) return
    this._freeDraw = next
    state.freeDraw = next
    pubsub.publish('shell.snap', !next)
  }

  get freeDraw(): boolean {
    return this._freeDraw
  }

  onChange(property: string) {
    if (property === 'project') {
      if (this.project) {
        this.railView = 'project'
      }
    }
  }

  _showMeasurements = false
  @property({ type: String })
  accessor railView: 'project' | 'symbols' = 'symbols'

  #selectRailView = (view: 'project' | 'symbols') => {
    this.railView = view
    this.projectPane?.select?.(view)
  }

  openCatalogEditor = async () => {
    this.#selectRailView('symbols')
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    pubsub.publish('catalog.open-editor', undefined, true)
  }

  set showMeasurements(value) {
    this._showMeasurements = value
    pubsub.publish('shell.measurements', !!value)
  }

  get showMeasurements() {
    return this._showMeasurements
  }

  _action: string = ''
  @property({ attribute: false, provides: 'projectKey' })
  accessor projectKey: UUID = '' as UUID

  set action(value) {
    this._action = value
    pubsub.publish('shell.action', value ?? '')
  }

  get action(): string {
    return this._action
  }

  @property({ attribute: false, provides: 'projects' })
  accessor projects: Projects = []

  @property({ attribute: false, provides: 'project' })
  accessor project: Project = {} as Project

  @property({ attribute: false, provides: 'catalog' })
  accessor catalog: Catalog = []

  @property({ type: Boolean })
  accessor showReopenPreviousProjectPrompt = false

  @property({ type: String })
  accessor previousProjectName = ''

  @property({ type: String })
  accessor previousProjectKey = ''

  @property({ type: String })
  accessor previousPageKey = ''

  _baseCatalog: Catalog = []
  private readonly _presenceName =
    localStorage.getItem('cadle.presenceName') ?? `User ${Math.random().toString(36).slice(2, 6)}`

  private readonly _presenceColor =
    localStorage.getItem('cadle.presenceColor') ??
    ['#a85427', '#1f6a38', '#6d4d8a', '#c44d56', '#0077b6'][Math.floor(Math.random() * 5)]

  private _presence = new PresenceController(this._presenceName, this._presenceColor, () => this.#syncRemotePresence())
  #nativeEditorModules: Promise<unknown> | null = null
  #editorHeaderObserver?: ResizeObserver
  #editorHeaderElement?: Element
  #observeEditorHeader = (element?: Element) => {
    if (element === this.#editorHeaderElement) return
    this.#editorHeaderObserver?.disconnect()
    this.#editorHeaderElement = element
    if (!element) return
    this.#editorHeaderObserver = new ResizeObserver(([entry]) => {
      this.style.setProperty(
        '--cadle-editor-header-height',
        `${entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height}px`
      )
    })
    this.#editorHeaderObserver.observe(element)
  }

  #ensureNativeEditorLoaded(): Promise<unknown> {
    this.#nativeEditorModules ??= Promise.all([
      import('../editor/cadle-app.js'),
      import('../elements/panes/project-pane.js'),
      import('../elements/panes/object-pane.js'),
      import('../elements/status-bar.js'),
      import('../elements/actions/actions.js'),
      import('../elements/actions/drawing-scale-control.js'),
      import('../elements/actions/project-actions.js'),
      import('../elements/actions/onewire-actions.js'),
      import('../elements/modals/validation-report.js'),
      import('../elements/modals/template-library.js'),
      import('../elements/modals/project-details-dialog.js'),
      import('../elements/modals/circuit-schedule-dialog.js'),
      import('../fields/circuit-schedule.js'),
      import('../elements/modals/onewire-prompt-dialog.js'),
      import('../elements/modals/project-share-dialog.js'),
      import('../elements/panels/history-panel.js'),
      import('../elements/panels/onewire-training-panel.js')
    ])
    return this.#nativeEditorModules
  }

  constructor() {
    super()
    globalThis.cadleShell = this
    localStorage.setItem('cadle.presenceName', this._presenceName)
    localStorage.setItem('cadle.presenceColor', this._presenceColor)
  }

  #captureReloadResumeFromHash() {
    const { route, params } = parseHash(location.hash)
    const isNativeRoute = route === 'editor/model' || route === 'draw' || route === 'save'
    const resumeProject = params?.project || localStorage.getItem(AppShell.LAST_OPEN_PROJECT_KEY_STORAGE) || ''
    const resumePage = params?.page || localStorage.getItem(AppShell.LAST_OPEN_PAGE_KEY_STORAGE) || ''
    if (!isNativeRoute || !resumeProject) return

    this.previousProjectKey = resumeProject
    this.previousPageKey = resumePage
    const projectEntry = this.projects.find(([key]) => key === resumeProject)
    this.previousProjectName = projectEntry?.[1] ?? uiText('Previous project', 'Vorig project')
    this.showReopenPreviousProjectPrompt = true
    pubsub.publish('shell.reopen-previous-project-prompt', {
      open: true,
      projectName: this.previousProjectName
    })
    this.railView = 'project'
    location.hash = '#!/projects'
  }

  #dismissReopenPreviousProjectPrompt = () => {
    this.showReopenPreviousProjectPrompt = false
    pubsub.publish('shell.reopen-previous-project-prompt', { open: false, projectName: '' })
  }

  #toggleMobileDrawer = () => {
    this.mobileDrawerOpen = !this.mobileDrawerOpen
  }

  #closeMobileDrawer = () => {
    this.mobileDrawerOpen = false
  }

  #drawerLimits() {
    const viewport = window.innerWidth
    const mobile = viewport <= 720
    const themedWidth = Number.parseFloat(getComputedStyle(this).getPropertyValue('--cadle-rail-left'))
    const layout = this.shadowRoot?.querySelector<HTMLElement>('.layout')
    const circuitSchedule = layout ? layout.dataset.circuitSchedule === 'true' : this.currentPage?.pageType === 'circuit-schedule'
    let min = themedWidth || 224
    if (mobile) min = Math.min(viewport * 0.86, 320) + 1
    else if (!circuitSchedule && viewport <= 1024) min = 220
    else if (!circuitSchedule && viewport <= 1280) min = 224
    const layoutWidth = layout?.clientWidth ?? viewport
    return { min, max: Math.max(min, mobile ? viewport - 32 : layoutWidth - 320) }
  }

  #drawerValue() {
    const { min, max } = this.#drawerLimits()
    return Math.max(min, Math.min(this.#drawerWidth ?? min, max))
  }

  #syncDrawerResizeHandle = () => {
    const handle = this.shadowRoot?.querySelector<HTMLElement>('.drawer-resize-handle')
    if (!handle) return
    const { min, max } = this.#drawerLimits()
    const drawer = this.shadowRoot?.querySelector<HTMLElement>('#project-drawer')
    handle.setAttribute('aria-valuemin', String(Math.round(min)))
    handle.setAttribute('aria-valuemax', String(Math.round(max)))
    handle.setAttribute('aria-valuenow', String(Math.round(drawer?.getBoundingClientRect().width ?? this.#drawerValue())))
  }

  #setDrawerWidth(width?: number) {
    this.#drawerWidth = width
    if (width === undefined) this.style.removeProperty('--drawer-user-width')
    else this.style.setProperty('--drawer-user-width', `${width}px`)
    this.#syncDrawerResizeHandle()
  }

  #onDrawerPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.#drawerDrag) return
    const handle = event.currentTarget as HTMLElement
    const drawer = this.shadowRoot?.querySelector<HTMLElement>('#project-drawer')
    if (!drawer) return
    this.#drawerDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: drawer.getBoundingClientRect().width,
      previousWidth: this.#drawerWidth
    }
    handle.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  #onDrawerPointerMove = (event: PointerEvent) => {
    const drag = this.#drawerDrag
    if (!drag || drag.pointerId !== event.pointerId) return
    const { min, max } = this.#drawerLimits()
    this.#setDrawerWidth(Math.max(min, Math.min(max, drag.startWidth + event.clientX - drag.startX)))
  }

  #onDrawerPointerEnd = (event: PointerEvent) => {
    const drag = this.#drawerDrag
    if (!drag || drag.pointerId !== event.pointerId) return
    this.#drawerDrag = undefined
    if (event.type === 'pointerup') {
      if (this.#drawerWidth !== undefined) localStorage.setItem(AppShell.DRAWER_WIDTH_STORAGE, String(this.#drawerWidth))
    } else {
      this.#setDrawerWidth(drag.previousWidth)
    }
  }

  #onDrawerKeyDown = (event: KeyboardEvent) => {
    const { min, max } = this.#drawerLimits()
    const current = this.#drawerValue()
    let width: number
    if (event.key === 'ArrowLeft') width = current - 16
    else if (event.key === 'ArrowRight') width = current + 16
    else if (event.key === 'Home') width = min
    else if (event.key === 'End') width = max
    else return
    event.preventDefault()
    width = Math.max(min, Math.min(max, width))
    this.#setDrawerWidth(width)
    localStorage.setItem(AppShell.DRAWER_WIDTH_STORAGE, String(width))
  }

  @listen('resize', { target: 'window' })
  onDrawerViewportResize() {
    this.#syncDrawerResizeHandle()
  }

  #openSymbolPicker = () => {
    this.mobileDrawerOpen = false
    this.objectInspectorOpen = false
    this.symbolPickerOpen = true
  }

  #closeSymbolPicker = () => {
    this.symbolPickerOpen = false
  }

  #toggleObjectInspector = () => {
    this.objectInspectorOpen = !this.objectInspectorOpen
  }

  #closeObjectInspector = () => {
    this.objectInspectorOpen = false
  }

  #focusSelection = () => {
    pubsub.publish('editor.controls.command', { action: 'focus-selection' })
  }

  #toggleSplitView = () => {
    if (!this.linkedPageKey) return
    this.splitViewOpen = !this.splitViewOpen
  }

  #onComparisonPageChange = async (event: Event) => {
    const key = (event.currentTarget as HTMLSelectElement).value
    const projectKey = this.projectKey
    if (!projectKey) return
    this.comparisonPageKey = key
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const app = this.shadowRoot?.querySelector('.linked-editor-pane cadle-app') as NativeAppElement | null
      await app?.loadReadOnlyPage?.(projectKey, key)
    } catch (error) {
      console.error(uiText('Failed to load comparison page.', 'Vergelijkingsblad laden mislukt.'), error)
      globalThis.alert(uiText('Could not load comparison page. Try again.', 'Het vergelijkingsblad kon niet worden geladen. Probeer opnieuw.'))
    }
  }

  #onInstallationChange = async (event: Event) => {
    const currentPageKey = this.currentPageKey
    const currentPage = this.currentPage
    const selectedKey = (event.currentTarget as HTMLSelectElement).value
    if (!this.projectKey || !this.project || !currentPageKey ||
      (currentPage?.pageType !== 'groundplan' && currentPage?.pageType !== 'onewire')) return
    if (selectedKey && this.project.pages[selectedKey]?.pageType !== 'onewire') return

    try {
      await this.savePage()
      const project = await getProjectData(this.projectKey)
      const page = project.pages[currentPageKey]
      if (!page) return
      const updatedPage = { ...page }
      let updatedProject = project
      if (page.pageType === 'onewire') updatedProject = linkOneWirePageToInstallation(project, currentPageKey, selectedKey)
      else if (!selectedKey) updatedPage.linkedOneWirePageKey = null
      else updatedProject = linkGroundPlanToOneWirePage(project, currentPageKey, selectedKey)
      if (updatedProject === project) {
        updatedProject = { ...project, pages: { ...project.pages, [currentPageKey]: updatedPage } }
      }
      await setProjectData(this.projectKey, updatedProject)
      this.project = updatedProject
      this.comparisonPageKey = ''
      const app = this.shadowRoot?.querySelector('cadle-app:not([read-only])') as NativeAppElement | null
      app?.refreshProjectContext?.(updatedProject)
      if (!this.linkedPageKey) this.splitViewOpen = false
    } catch (error) {
      console.error(uiText('Failed to link installation.', 'Installatie koppelen mislukt.'), error)
      globalThis.alert(`De installatie kon niet worden gekoppeld: ${error instanceof Error ? error.message : String(error)}`)
      const select = event.currentTarget as HTMLSelectElement
      select.value = currentPage.pageType === 'onewire'
        ? oneWireInstallationRootKey(this.project!, currentPageKey) ?? currentPageKey
        : oneWireInstallationRootKey(this.project!, currentPageKey) ?? ''
    }
  }

  #onInstallationSheetsChange = async (event: Event) => {
    const currentPageKey = this.currentPageKey
    const projectKey = this.projectKey
    const picker = (event.currentTarget as HTMLInputElement).closest<HTMLElement>('.installation-sheets-picker')
    if (!projectKey || !this.project || !currentPageKey || !picker) return
    const selectedKeys = new Set([...picker.querySelectorAll<HTMLInputElement>('input[data-page-key]:checked')]
      .map((input) => input.dataset.pageKey!)
      .filter(Boolean))

    try {
      await this.savePage()
      const project = await getProjectData(projectKey)
      const rootKey = oneWireInstallationRootKey(project, currentPageKey)
      if (!rootKey) throw new Error(uiText('Link a diagram to this installation first.', 'Koppel eerst een eendraadsblad aan deze installatie.'))
      const currentPages = installationOneWirePageKeys(project, rootKey)
      const currentMembers = currentPages.filter((key) =>
        key !== rootKey && !project.pages[key]?.oneWireOverflowOf)
      let updatedProject = project

      for (const key of currentMembers) {
        if (!selectedKeys.has(key)) updatedProject = linkOneWirePageToInstallation(updatedProject, key, key)
      }
      for (const key of selectedKeys) {
        if (project.pages[key]?.pageType !== 'onewire' || key === rootKey) continue
        if (oneWireInstallationRootKey(updatedProject, key) !== rootKey) {
          updatedProject = linkOneWirePageToInstallation(updatedProject, key, rootKey)
        }
      }

      await setProjectData(projectKey, updatedProject)
      this.project = updatedProject
      const app = this.shadowRoot?.querySelector('cadle-app:not([read-only])') as NativeAppElement | null
      app?.refreshProjectContext?.(updatedProject)
    } catch (error) {
      console.error(uiText('Could not link diagrams.', 'Eendraadsbladen koppelen mislukt.'), error)
      globalThis.alert(`De eendraadsbladen konden niet worden gekoppeld: ${error instanceof Error ? error.message : String(error)}`)
      this.requestRender()
    }
  }

  #selectedObjectId = ''

  #onEditorSelectionChanged = (payload: {
    selectionCount?: number
    pageKey?: string
    shape?: { id?: string; bindingId?: string }
  }) => {
    if (payload.pageKey && payload.pageKey !== this.loadedPage) return
    const count = Math.max(0, Number(payload?.selectionCount) || 0)
    const id = payload.shape?.id ?? ''
    const selectionChanged = count !== this.selectedObjectCount || id !== this.#selectedObjectId
    this.selectedObjectCount = count
    this.#selectedObjectId = id
    if (count === 0) this.objectInspectorOpen = false
    else if (selectionChanged) this.objectInspectorOpen = true
  }

  @listen('keydown', { target: 'window' })
  onWindowKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && this.symbolPickerOpen) this.#closeSymbolPicker()
    else if (event.key === 'Escape' && this.mobileDrawerOpen) this.#closeMobileDrawer()
    else if (event.key === 'Escape' && this.objectInspectorOpen) this.#closeObjectInspector()
  }

  #openPreviousProjectFromPrompt = async () => {
    const key = this.previousProjectKey as UUID
    if (!key) return

    await this.savePage()
    this.project = await getProjectData(key)
    this.projectKey = key

    const targetPage =
      (this.previousPageKey && this.project.pages?.[this.previousPageKey] ? this.previousPageKey : '') ||
      Object.keys(this.project.pages ?? {})[0] ||
      ''

    if (targetPage) {
      await this.loadPage(targetPage)
      location.hash = this.#nativeDrawHash()
    }

    this.railView = 'project'
    this.projectPane?.select?.('project')
    this.showReopenPreviousProjectPrompt = false
    pubsub.publish('shell.reopen-previous-project-prompt', { open: false, projectName: '' })
  }

  dismissReopenPreviousProjectPrompt() {
    this.#dismissReopenPreviousProjectPrompt()
  }

  async openPreviousProjectFromPrompt() {
    await this.#openPreviousProjectFromPrompt()
  }

  openProjectDetailsDialog() {
    if (!this.projectKey || !this.project) return
    this.projectDetailsDialogOpen = true
  }

  async openCircuitScheduleDialog() {
    if (!this.projectKey || !this.project) return
    await this.savePage()
    const settingsKey = this.#buildingSettingsPageKey()
    const settings = this.#buildingSettingsPage()
    const legacy = this.#legacyBuildingSettingsPage()
    const explicitlyGrouped = settingsKey && settings?.pageType === 'onewire' &&
      (linkedGroundplanPageKeys(this.project, settingsKey).length > 0 ||
        installationOneWirePageKeys(this.project, settingsKey).some(key => this.project.pages[key].oneWireInstallationOf))
    const scope = this.#scheduleScope() ?? ((explicitlyGrouped ||
      settings?.electricalProfile || settings?.circuitSpecifications || settings?.oneWireTopology ||
      legacy?.electricalProfile || legacy?.circuitSpecifications || legacy?.oneWireTopology)
      ? settingsKey : undefined)
    let pageEntry = Object.entries(this.project.pages).find(([, page]) =>
      page.pageType === 'circuit-schedule' && page.circuitScheduleOf === scope)
    if (!pageEntry) {
      const key = await addPage(
        this.projectKey,
        scope ? `Kringenoverzicht - ${this.project.pages[scope].name}` : uiText('Circuit overview', 'Kringenoverzicht'),
        { version: 'circuit-schedule-1', objects: [] },
        'circuit-schedule'
      )
      this.project = await getProjectData(this.projectKey)
      if (scope) {
        this.project.pages[key].circuitScheduleOf = scope
        await setProjectData(this.projectKey, this.project)
      }
      pageEntry = [key, this.project.pages[key]]
    }
    if (pageEntry) await this.loadPage(pageEntry[0])
  }

  #scheduleScope() {
    return this.project?.pages[this.currentPageKey]?.circuitScheduleOf
  }

  #scheduleProject() {
    return this.project ? circuitScheduleProject(this.project, this.#scheduleScope()) : undefined
  }

  async #addScheduleBoard(name: string) {
    if (!this.projectKey || !this.project) return
    const projectKey = this.projectKey
    const scope = this.#scheduleScope()
    await this.#queueScheduleSave(async () => {
      if (this.projectKey !== projectKey || !this.project) return
      const original = circuitScheduleProject(this.project, scope)
      const { profile } = addElectricalBoard(normalizeElectricalProfile(original.electricalProfile), name)
      const next = mergeCircuitScheduleProject(this.project, original, { ...original, electricalProfile: profile }, scope)
      await setProjectData(projectKey, next)
      if (this.projectKey === projectKey) this.project = next
    }).catch((error) => {
      console.error(uiText('Could not add board.', 'Kast toevoegen mislukt.'), error)
      globalThis.alert(`Kast toevoegen mislukt. ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  async addInspectorBoard(name: string): Promise<string> {
    if (!this.projectKey || !this.project) throw new Error(uiText('No project open.', 'Geen project geopend.'))
    const projectKey = this.projectKey, pageKey = this.currentPageKey
    await this.savePage()
    if (!this.project || this.projectKey !== projectKey || this.currentPageKey !== pageKey) {
      throw new Error(uiText('Page changed. Add the board again.', 'De pagina is gewijzigd; voeg de kast opnieuw toe.'))
    }
    const settingsKey = this.#buildingSettingsPageKey()
    const profile = this.#buildingSettingsPage()?.electricalProfile ??
      this.#legacyBuildingSettingsPage()?.electricalProfile ?? this.project.electricalProfile
    const result = addElectricalBoard(profile, name)
    const project = settingsKey && this.project.pages[settingsKey]
      ? { ...this.project, pages: { ...this.project.pages,
          [settingsKey]: { ...this.project.pages[settingsKey], electricalProfile: result.profile } } }
      : { ...this.project, electricalProfile: result.profile }
    await setProjectData(projectKey, project)
    if (this.projectKey !== projectKey || this.currentPageKey !== pageKey) {
      throw new Error(uiText('Page changed while saving. The board was created but not assigned.', 'De pagina is gewijzigd tijdens het opslaan. De kast is aangemaakt maar niet toegewezen.'))
    }
    this.project = project
    const app = this.shadowRoot?.querySelector('cadle-app:not([read-only])') as NativeAppElement | null
    app?.refreshProjectContext?.(project)
    return result.id
  }

  async addInspectorRail(boardId: string, sourceRailId?: string): Promise<string> {
    if (!this.projectKey || !this.project) throw new Error(uiText('No project open.', 'Geen project geopend.'))
    const projectKey = this.projectKey, pageKey = this.currentPageKey
    await this.savePage()
    if (!this.project || this.projectKey !== projectKey || this.currentPageKey !== pageKey) {
      throw new Error(uiText('Page changed. Add the rail again.', 'De pagina is gewijzigd; voeg de rail opnieuw toe.'))
    }
    const settingsKey = this.#buildingSettingsPageKey()
    const profile = this.#buildingSettingsPage()?.electricalProfile ??
      this.#legacyBuildingSettingsPage()?.electricalProfile ?? this.project.electricalProfile
    const source = sourceRailId
      ? this.project.electricalProfile?.boards?.find((board) => board.id === boardId)?.rails.find((rail) => rail.id === sourceRailId)
      : undefined
    if (sourceRailId && !source) throw new Error(uiText('Project rail no longer exists.', 'De projectrail bestaat niet meer.'))
    const result = addElectricalRail(profile, boardId, source)
    const project = settingsKey && this.project.pages[settingsKey]
      ? { ...this.project, pages: { ...this.project.pages,
          [settingsKey]: { ...this.project.pages[settingsKey], electricalProfile: result.profile } } }
      : { ...this.project, electricalProfile: result.profile }
    await setProjectData(projectKey, project)
    if (this.projectKey !== projectKey || this.currentPageKey !== pageKey) {
      throw new Error(uiText('Page changed while saving. The rail was created but not assigned.', 'De pagina is gewijzigd tijdens het opslaan. De rail is aangemaakt maar niet toegewezen.'))
    }
    this.project = project
    this.shadowRoot?.querySelector<NativeAppElement>('cadle-app:not([read-only])')?.refreshProjectContext?.(project)
    return result.id
  }

  #scheduleRailOptions(board: ElectricalBoard) {
    return electricalRailOptions(board, this.circuitScheduleItems.filter((item) => item.boardId === board.id).map((item) => item.railId))
  }

  async #addScheduleRail(boardId: string) {
    const projectKey = this.projectKey
    const scope = this.#scheduleScope()
    await this.#queueScheduleSave(async () => {
      if (!projectKey || this.projectKey !== projectKey || !this.project) return
      const original = circuitScheduleProject(this.project, scope)
      const profile = normalizeElectricalProfile(original.electricalProfile)
      const board = profile.boards?.find(({ id }) => id === boardId)
      if (!board) throw new Error(uiText('Selected board no longer exists.', 'De gekozen kast bestaat niet meer.'))
      const rails = this.#scheduleRailOptions(board)
      const layout = original.circuitScheduleLayout ?? {}
      const items = configuredCabinetItems(this.circuitScheduleItems, layout).filter((item) => item.boardId === boardId)
      const rows = packCircuitCabinetRows(items, cabinetModulesPerRow(layout, boardId), [{ ...board, rails }], true)
      const occupied = rows.flatMap((row, index) => !row.railId && row.cells.length
        ? [{ id: `rail-${row.number ?? index + 1}`, name: '' }] : [])
      const id = nextElectricalRailId([...rails, ...occupied])
      board.rails = [...rails, { id, name: electricalRailName(id) }]
      const next = mergeCircuitScheduleProject(this.project, original, { ...original, electricalProfile: profile }, scope)
      await setProjectData(projectKey, next)
      if (this.projectKey === projectKey) {
        this.project = next
        this.shadowRoot?.querySelector<NativeAppElement>('cadle-app:not([read-only])')?.refreshProjectContext?.(next)
      }
    }).catch((error) => globalThis.alert(`Rail toevoegen mislukt. ${error instanceof Error ? error.message : String(error)}`))
  }

  async #removeScheduleRail(boardId: string, railId: string) {
    const projectKey = this.projectKey
    const scope = this.#scheduleScope()
    await this.#queueScheduleSave(async () => {
      if (!projectKey || this.projectKey !== projectKey || !this.project) return
      const original = circuitScheduleProject(this.project, scope)
      const updated = removeEmptyScheduleRail(original, this.circuitScheduleItems, boardId, railId)
      const next = mergeCircuitScheduleProject(this.project, original, updated, scope)
      await setProjectData(projectKey, next)
      if (this.projectKey === projectKey) {
        this.project = next
        this.shadowRoot?.querySelector<NativeAppElement>('cadle-app:not([read-only])')?.refreshProjectContext?.(next)
      }
    }).catch((error) => {
      console.error(uiText('Could not remove rail.', 'Rail verwijderen mislukt.'), error)
      globalThis.alert(`Rail verwijderen mislukt. ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  async #assignScheduleRail(id: string, boardId: string, railId?: string) {
    if (!this.projectKey || !this.project) return
    const projectKey = this.projectKey
    const scope = this.#scheduleScope()
    await this.#queueScheduleSave(async () => {
      if (this.projectKey !== projectKey || !this.project) return
      const original = circuitScheduleProject(this.project, scope)
      const result = assignCircuitScheduleRail(original, this.circuitScheduleItems, id, boardId, railId)
      const project = mergeCircuitScheduleProject(this.project, original, result.project, scope)
      await setProjectData(projectKey, project)
      if (this.projectKey === projectKey) {
        this.project = project
        this.circuitScheduleItems = result.items
        const app = this.shadowRoot?.querySelector('cadle-app:not([read-only])') as NativeAppElement | null
        app?.refreshProjectContext?.(project)
      }
    }).catch((error) => globalThis.alert(`Railkoppeling opslaan mislukt. ${error instanceof Error ? error.message : String(error)}`))
  }

  async #addScheduleDifferential(boardId: string) {
    if (!this.projectKey || !this.project) return
    const scope = this.#scheduleScope()
    const scheduleProject = circuitScheduleProject(this.project, scope)
    const board = normalizeElectricalProfile(scheduleProject.electricalProfile).boards?.find(
      (board) => board.id === boardId
    )
    if (!board) return
    const projectKey = this.projectKey
    const values = await this.requestInput({
      title: uiText(`Add RCD to ${board.name}`, `Differentieel toevoegen aan ${board.name}`),
      description:
        uiText('Adds protection to the board and module planner. Wiring is unchanged. An electrical row can differ from a physical module row.', 'Voeg een beveiliging toe aan de kast en moduleplanner. Dit tekent geen nieuwe bedrading op het eendraads. Een elektrische rij is niet hetzelfde als een fysieke modulerij.'),
      submitLabel: uiText('Add RCD', 'Differentieel toevoegen'),
      fields: [
        {
          name: 'function',
          label: uiText('Function', 'Functie'),
          value: 'additional',
          options: [
            { value: 'additional', label: uiText('Additional RCD', 'Bijkomend differentieel') },
            { value: 'main', label: uiText('Main RCD', 'Hoofddifferentieel') }
          ]
        },
        {
          name: 'current',
          label: uiText('Rated current (A)', 'Nominale stroom (A)'),
          type: 'number',
          min: 1,
          step: 'any',
          required: true,
          value: '40'
        },
        {
          name: 'sensitivity',
          label: uiText('Sensitivity (mA)', 'Gevoeligheid (mA)'),
          type: 'number',
          min: 1,
          step: 'any',
          required: true,
          value: '30'
        },
        {
          name: 'poles',
          label: uiText('Pole count', 'Pooltal'),
          value: String(scheduleProject.electricalProfile?.defaultPoles ?? 2),
          options: [
            { value: '2', label: '2P' },
            { value: '3', label: '3P' },
            { value: '4', label: '4P' }
          ]
        },
        {
          name: 'type',
          label: 'Type',
          value: 'A',
          options: ['AC', 'A', 'F', 'B', 'other'].map((value) => ({
            value,
            label: value === 'other' ? uiText('Other type', 'Ander type') : value
          }))
        },
        {
          name: 'railId',
          label: uiText('Electrical row', 'Elektrische rij'),
          value: '',
          description: uiText('For an additional RCD, leave the row blank if the assignment is unknown.', 'Voor een bijkomend differentieel. Kies geen rij als de koppeling nog niet bekend is.'),
          options: [
            { value: '', label: uiText('Unassigned', 'Nog niet gekoppeld') },
            ...this.#scheduleRailOptions(board).map((rail) => ({ value: rail.id, label: rail.name }))
          ]
        }
      ]
    })
    if (!values || this.projectKey !== projectKey || !this.project) return
    try {
      if (!isRcdType(values.type)) throw new Error(uiText('Select a valid RCD type.', 'Kies een geldig differentieeltype.'))
      const protection = {
        id: crypto.randomUUID(),
        ratedCurrentA: Number(values.current),
        sensitivityMa: Number(values.sensitivity),
        poles: Number(values.poles),
        type: values.type,
        railId: values.railId || undefined
      }
      await this.#queueScheduleSave(async () => {
        if (this.projectKey !== projectKey || !this.project) return
        const original = circuitScheduleProject(this.project, scope)
        const profile = normalizeElectricalProfile(original.electricalProfile)
        const currentBoard = profile.boards?.find(({ id }) => id === boardId)
        if (currentBoard) currentBoard.rails = this.#scheduleRailOptions(currentBoard)
        const updated = addScheduleDifferential({ ...original, electricalProfile: profile }, boardId, protection, values.function === 'main')
        const next = mergeCircuitScheduleProject(this.project, original, updated, scope)
        await setProjectData(projectKey, next)
        if (this.projectKey !== projectKey) return
        this.project = next
        this.circuitScheduleItems = refreshCircuitScheduleItems(updated, this.circuitScheduleItems)
      })
    } catch (error) {
      console.error(uiText('Could not add RCD.', 'Differentieel toevoegen mislukt.'), error)
      globalThis.alert(`Differentieel toevoegen mislukt: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  #requestCircuitNote = async (item: CircuitScheduleEditorItem): Promise<CircuitScheduleNoteEdit | null> => {
    const label = circuitScheduleDescriptionLabel(item, language)
    if (!label) return null
    const projectKey = this.projectKey
    const values = await this.requestInput({
      title: uiText(`Description ${label}`, `Omschrijving ${label}`),
      submitLabel: uiText('Apply description', 'Omschrijving toepassen'),
      fields: [
        { name: 'note', label: uiText('Description', 'Omschrijving'), type: 'textarea', value: circuitScheduleDescription(item) },
        ...(item.kind === 'circuit' ? [{ name: 'symbol', label: uiText('Symbol on board layout', 'Symbool op de kastlayout'), value: item.symbolChoice ?? 'auto', options: cabinetSymbolOptions }] : [])
      ]
    })
    if (!values || this.projectKey !== projectKey) return null
    const note = values.note === circuitScheduleDescription(item) ? undefined : values.note
    const symbolChoice = isCabinetSymbolChoice(values.symbol) && values.symbol !== (item.symbolChoice ?? 'auto') ? values.symbol : undefined
    return note === undefined && symbolChoice === undefined ? null : { id: item.id, note, symbolChoice }
  }

  async #editScheduleNote(id: string) {
    const item = this.circuitScheduleItems.find((item) => item.id === id)
    if (!item) return
    const edit = await this.#requestCircuitNote(item)
    if (edit) await this.#saveScheduleLayout(undefined, [edit])
  }

  #scheduleSaves = Promise.resolve()

  #queueScheduleSave<T>(operation: () => Promise<T>): Promise<T> {
    const save = this.#scheduleSaves.then(operation)
    this.#scheduleSaves = save.then(() => {}, () => {})
    return save
  }

  #saveScheduleLayout(layout?: CircuitScheduleLayout, notes: readonly CircuitScheduleNoteEdit[] = [], rails: readonly CircuitScheduleRailEdit[] = []): Promise<boolean> {
    const projectKey = this.projectKey
    const scope = this.#scheduleScope()
    return this.#queueScheduleSave(() => this.#persistScheduleLayout(projectKey, scope, layout, notes, rails))
  }

  async #persistScheduleLayout(projectKey: UUID, scope: string | undefined, layout: CircuitScheduleLayout | undefined, notes: readonly CircuitScheduleNoteEdit[], rails: readonly CircuitScheduleRailEdit[]): Promise<boolean> {
    if (!projectKey || this.projectKey !== projectKey || !this.project) return false
    const previous = this.project
    const original = circuitScheduleProject(previous, scope)
    let project = applyCircuitScheduleEdits(original, this.circuitScheduleItems, layout, notes)
    const edits = new Map(notes.map((edit) => [edit.id, edit]))
    let items = this.circuitScheduleItems.map((item) => {
      const edit = edits.get(item.id)
      if (!edit) return item
      return { ...item,
        ...(edit.note !== undefined ? { note: item.kind === 'circuit' ? project.circuitSpecifications?.[item.id]?.notes : project.circuitScheduleLayout?.protectionDescriptions?.[item.id] } : {}),
        ...(edit.symbolChoice !== undefined ? { symbolChoice: project.circuitScheduleLayout?.circuitSymbols?.[item.id] } : {}) }
    })
    try {
      for (const { id, boardId, railId } of rails) {
        const assigned = assignCircuitScheduleRail(project, items, id, boardId, railId, true)
        project = assigned.project
        items = assigned.items
      }
      project = mergeCircuitScheduleProject(previous, original, project, scope)
      await setProjectData(projectKey, project)
    } catch (error) {
      if (this.project === previous && !rails.length && !notes.length) {
        this.project = { ...previous }
      }
      console.error(uiText('Could not save board layout.', 'Kastindeling opslaan mislukt.'), error)
      globalThis.alert(rails.length && error instanceof Error ? `Kastindeling opslaan mislukt. ${error.message}`
        : layout ? uiText('Could not save the board layout. Try again.', 'De kastindeling kon niet worden opgeslagen. Probeer opnieuw.') : uiText('Could not save the description. Try again.', 'De omschrijving kon niet worden opgeslagen. Probeer opnieuw.'))
      return false
    }
    if (this.projectKey !== projectKey) return false
    this.project = project
    if (notes.length || rails.length) this.circuitScheduleItems = items
    const app = this.shadowRoot?.querySelector('cadle-app:not([read-only])') as NativeAppElement | null
    app?.refreshProjectContext?.(this.project)
    return true
  }

  async #assignScheduleDifferential(id: string, boardId: string) {
    if (!this.projectKey || !this.project) return
    const item = this.circuitScheduleItems.find((item) => item.id === id)
    const board = normalizeElectricalProfile(this.#scheduleProject()?.electricalProfile).boards?.find(
      (board) => board.id === boardId
    )
    if (!item || !board) return
    const projectKey = this.projectKey
    const values = await this.requestInput({
      title: uiText(`Assign RCD to ${board.name}`, `Differentieel toewijzen aan ${board.name}`),
      description: uiText('This saves the board assignment without moving symbols or wires.', 'Dit bewaart de kastkoppeling en laat alle symbolen en draden op hun plaats.'),
      submitLabel: uiText('Save board assignment', 'Kastkoppeling opslaan'),
      fields: [
        {
          name: 'railId',
          label: uiText('Electrical row', 'Elektrische rij'),
          value: item.railId ?? '',
          options: [
            { value: '', label: item.mainDifferential ? uiText('Entire board (main RCD)', 'Hele kast (hoofddifferentieel)') : uiText('Unassigned', 'Nog niet gekoppeld') },
            ...this.#scheduleRailOptions(board).map((rail) => ({ value: rail.id, label: rail.name }))
          ]
        }
      ]
    })
    if (!values || this.projectKey !== projectKey || !this.project) return
    await this.#assignScheduleRail(id, boardId, values.railId)
  }

  async #setScheduleBoardLocation(boardId: string, location?: { pageKey: string; shapeId: string }) {
    if (!this.projectKey || !this.project) return
    const projectKey = this.projectKey
    const scope = this.#scheduleScope()
    try {
      await this.#queueScheduleSave(async () => {
        if (this.projectKey !== projectKey || !this.project) return
        const original = circuitScheduleProject(this.project, scope)
        const profile = normalizeElectricalProfile(original.electricalProfile)
        profile.boards = profile.boards?.map((board) => ({
          ...board,
          floorPlanLocation: board.id === boardId ? location : board.floorPlanLocation
        }))
        const next = mergeCircuitScheduleProject(this.project, original, { ...original, electricalProfile: profile }, scope)
        await setProjectData(projectKey, next)
        if (this.projectKey === projectKey) this.project = next
      })
    } catch (error) {
      console.error(uiText('Could not save board location.', 'Kastpositie opslaan mislukt.'), error)
      globalThis.alert(uiText('Could not save the board location. Try again.', 'De kastpositie kon niet worden opgeslagen. Probeer opnieuw.'))
    }
  }

  openProjectShareDialog() {
    if (!this.projectKey || !this.project) return
    this.projectShareDialogOpen = true
  }

  openOneWirePromptDialog() {
    if (!this.projectKey || !this.project) return
    this.oneWirePromptDialogOpen = true
  }

  openOneWireTrainingData() {
    this.oneWireTrainingPanelOpen = true
  }

  #applyOneWireTopology = async (detail: {
    prompt: string
    topology: OneWireTopologyPlan
    parserTopology: OneWireTopologyPlan
  }) => {
    if (!this.projectKey || !this.project) return
    try {
      await this.savePage()
    } catch (error) {
      console.error(uiText('Layout save cancelled because the drawing could not be saved.', 'Schema-opbouw opslaan geannuleerd: de tekening kon niet worden opgeslagen.'), error)
      globalThis.alert(uiText('Could not save drawing. The layout is unchanged.', 'De tekening kon niet worden opgeslagen. De schema-opbouw is niet gewijzigd.'))
      return
    }
    const validation = validateOneWireTopology(detail.topology)
    if (!validation.valid || !validation.value) {
      globalThis.alert(`Ongeldige schema-opbouw: ${validation.errors.join(' ')}`)
      return
    }
    if (!validation.value.mainDifferential) {
      globalThis.alert(uiText('Enter the main RCD current rating in A and sensitivity in mA.', 'Vul de hoofddifferentieel volledig in, met de nominale stroom in A en de gevoeligheid in mA.'))
      return
    }
    const topology = validation.value
    const previous = this.project
    const settingsPageKey = this.#buildingSettingsPageKey()
    const settingsPage = settingsPageKey ? this.project.pages[settingsPageKey] : undefined
    const legacySettingsPage = this.#legacyBuildingSettingsPage()
    if (settingsPageKey && settingsPage) {
      this.project = {
        ...this.project,
        pages: {
          ...this.project.pages,
          [settingsPageKey]: {
            ...settingsPage,
            oneWirePrompt: detail.prompt,
            oneWireTopology: topology,
            ...(topology.gridProtectionCurrentA ? { mainFuseA: topology.gridProtectionCurrentA } : {})
          }
        }
      }
    } else {
      this.project = {
        ...this.project,
        oneWirePrompt: detail.prompt,
        oneWireTopology: topology,
        ...(topology.gridProtectionCurrentA ? { mainFuseA: topology.gridProtectionCurrentA } : {})
      }
    }
    const mainDifferential = topology.mainDifferential
    const profile = settingsPage?.electricalProfile ?? legacySettingsPage?.electricalProfile ?? this.project.electricalProfile
    // Topology has its own persisted source of truth. Confirming a main
    // differential does not establish a supply configuration for a draft.
    if (mainDifferential && profile) {
      const boards = profile.boards?.length
        ? profile.boards.map((board, index) =>
            index === 0
              ? {
                  ...board,
                  mainDifferential: {
                    id: board.mainDifferential?.id ?? 'main-differential',
                    ratedCurrentA: mainDifferential.ratedCurrentA,
                    sensitivityMa: mainDifferential.sensitivityMa,
                    poles: topology.mainDifferentialPoles ?? board.mainDifferential?.poles ?? profile.defaultPoles,
                    type: mainDifferential.rcdType ?? board.mainDifferential?.type ?? 'A'
                  }
                }
              : board
          )
        : profile.boards
      if (settingsPageKey && this.project.pages[settingsPageKey]) {
        this.project.pages[settingsPageKey] = {
          ...this.project.pages[settingsPageKey],
          electricalProfile: { ...profile, boards }
        }
      } else {
        this.project.electricalProfile = { ...profile, boards }
      }
    }
    try {
      await setProjectData(this.projectKey, this.project)
    } catch (error) {
      this.project = previous
      console.error(uiText('Failed to save layout.', 'Schema-opbouw opslaan mislukt.'), error)
      globalThis.alert(
        uiText('Could not save layout. Try again. The existing drawing has been preserved.', 'De schema-opbouw kon niet worden opgeslagen. Probeer opnieuw; de bestaande tekening is behouden.')
      )
      return
    }
    try {
      await storeOneWireTrainingExample(detail.prompt, detail.parserTopology, validation.value)
    } catch (error) {
      console.warn(uiText('Unable to store local one-wire training example.', 'Lokaal trainingsvoorbeeld opslaan mislukt.'), error)
    }
    this.oneWirePromptDialogOpen = false
    await this.generateAutoOneWireSchema()
  }

  #mergeCatalogWithBoundSymbols(
    boundSymbols: Catalog[number]['symbols'],
    groupSymbols: Catalog[number]['symbols'] = []
  ) {
    const baseCatalog = this._baseCatalog ?? []
    const nextCatalog = [...baseCatalog]
    const customSections = getCustomCatalogSections()
    if (customSections.length > 0) {
      nextCatalog.unshift(...customSections)
    }

    if (boundSymbols.length > 0) {
      nextCatalog.unshift({
        category: uiText('Bound Situation Elements', 'Gekoppelde situatie-elementen'),
        symbols: boundSymbols
      })
    }

    if (groupSymbols.length > 0) {
      nextCatalog.unshift({
        category: uiText('Bindings', 'Koppelingen'),
        symbols: groupSymbols
      })
    }
    return nextCatalog
  }

  #refreshBoundOneLineCatalog = () => {
    this.catalog = this.#mergeCatalogWithBoundSymbols([])
  }

  @listen('canvas-history-updated')
  onHistoryEntriesUpdated(event: Event) {
    const customEvent = event as CustomEvent<{ entries?: Array<{ id: string; label: string; timestamp: number }> }>
    this.historyEntries = customEvent.detail?.entries ?? []
  }

  #syncRemotePresence() {
    this._presence.activeCursors(this.projectKey, this.loadedPage)
  }

  #broadcastPresence(position?: { x: number; y: number }, hidden = false) {
    this._presence.broadcast(this.projectKey, this.loadedPage, position, hidden)
  }

  #focusBindingGroup(bindingId: string) {
    const targetId = bindingId.trim().toUpperCase()
    if (!targetId) return
    pubsub.publish('native.binding.focus', { bindingId: targetId })
    location.hash = this.#nativeDrawHash()
  }

  async #focusCircuitIssue(detail: { bindingId: string; shapeId?: string }) {
    if (!detail.shapeId) {
      this.#focusBindingGroup(detail.bindingId)
      return
    }
    const project = this.project
    if (!project) return
    const active = this.shadowRoot?.querySelector<NativeAppElement>('cadle-app:not([read-only])')
    if (active?.focusElectricalShape?.(detail.shapeId)) {
      this.validationReportOpen = false
      return
    }
    const match = Object.keys(project.pages).find((key) => project.pages[key].pageType === 'groundplan' &&
      nativeStateForProjectPage(project, key)?.shapes.some((shape) => shape.id === detail.shapeId && !shape.hidden))
    if (!match) return
    this.validationReportOpen = false
    await this.loadPage(match)
    const editor = await this.#nativeAppForPage(match)
    editor?.focusElectricalShape?.(detail.shapeId)
  }

  toggleHistoryPanel = () => {
    this.historyPanelOpen = !this.historyPanelOpen
  }

  #createRecoveryPoint = async () => {
    try {
      const app = await this.#nativeAppForPage(this.loadedPage)
      if (!app?.createRecoveryPoint) throw new Error(uiText('The editor is not ready yet.', 'De editor is nog niet klaar.'))
      await app.createRecoveryPoint()
    } catch (error) {
      console.error(uiText('Could not create restore point.', 'Herstelpunt maken mislukt.'), error)
      globalThis.alert(`Herstelpunt maken mislukt: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  #restoreRecoveryPoint = async (event: CustomEvent<{ id: string }>) => {
    if (
      !globalThis.confirm(
        uiText('The entire project will be restored, including other pages and circuit data. Cadle saves a restore point first. Continue?', 'Het volledige project wordt hersteld, inclusief andere pagina’s en kringgegevens. De huidige toestand wordt eerst als herstelpunt bewaard. Doorgaan?')
      )
    )
      return
    try {
      const app = await this.#nativeAppForPage(this.loadedPage)
      if (!app?.restoreRecoveryPoint) throw new Error(uiText('The editor is not ready yet.', 'De editor is nog niet klaar.'))
      const pageKey = await app.restoreRecoveryPoint(event.detail.id)
      this.project = await getProjectData(this.projectKey)
      this.projectName = this.project.name
      await this.loadPage(pageKey)
      this.historyPanelOpen = false
    } catch (error) {
      console.error(uiText('Could not restore project.', 'Project herstellen mislukt.'), error)
      globalThis.alert(`Project herstellen mislukt: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  openTemplateLibrary = () => {
    this.templateLibraryOpen = true
  }

  openCustomSymbolImport = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.svg,image/svg+xml'
    input.addEventListener(
      'change',
      async () => {
        const file = input.files?.[0]
        if (file) await this.importCustomSymbolFile(file)
      },
      { once: true }
    )
    input.click()
  }

  async importCustomSymbolFile(file: File) {
    const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')
    if (!isSvg) {
      globalThis.alert(uiText('Only SVG files can be imported as custom symbols.', 'Alleen SVG-bestanden kunnen als eigen symbool worden geïmporteerd.'))
      return
    }

    const markup = await file.text()
    const fallbackName = file.name.replace(/\.svg$/i, '')
    const values = await this.requestInput({
      title: uiText('Import custom symbol', 'Eigen symbool importeren'),
      description: uiText('Choose where the symbol belongs and how it behaves in a circuit.', 'Kies de locatie van het symbool en zijn functie in een kring.'),
      submitLabel: uiText('Import symbol', 'Symbool importeren'),
      fields: [
        { name: 'name', label: uiText('Symbol name', 'Symboolnaam'), value: fallbackName, required: true },
        { name: 'folder', label: uiText('Catalog folder', 'Catalogusmap'), description: uiText('Optional', 'Optioneel') },
        { name: 'category', label: uiText('Catalog category', 'Cataloguscategorie'), value: 'My Symbols', required: true },
        {
          name: 'bindingRole',
          label: uiText('Circuit role', 'Kringfunctie'),
          value: 'neutral',
          options: [
            { label: uiText('Neutral', 'Neutraal'), value: 'neutral' },
            { label: 'Switch', value: 'switch' },
            { label: 'Load', value: 'load' }
          ]
        },
        { name: 'situationElementType', label: uiText('Situation element type', 'Type situatie-element'), description: uiText('Optional', 'Optioneel') }
      ]
    })
    if (!values) return
    const name = values.name
    const folder = values.folder || undefined
    const category = values.category || 'My Symbols'
    const bindingRole = values.bindingRole as 'switch' | 'load' | 'neutral'
    const situationElementType = values.situationElementType || undefined
    const path = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
    const symbols = getStoredCustomSymbols()
    symbols.push({
      folder,
      category,
      name,
      path,
      metadata: {
        bindingRole,
        situationElementType,
        customSymbol: true,
        importedAt: Date.now()
      }
    })
    await setStoredCustomSymbols(symbols)
    this.#refreshBoundOneLineCatalog()
  }

  async requestInput(request: InputFormRequest): Promise<Record<string, string> | null> {
    await this.rendered
    const dialog = this.shadowRoot?.querySelector('input-form-dialog') as InputFormDialog | null
    if (!dialog) return null
    return dialog.show(request)
  }

  async requestSolarInstallation(request: SolarInstallationRequest) {
    await import('../elements/modals/solar-installation-dialog.js')
    await this.rendered
    const dialog = this.shadowRoot?.querySelector<SolarInstallationDialog>('solar-installation-dialog')
    if (!dialog) throw new Error(uiText('The PV dialog is unavailable on this page.', 'Het PV-venster is niet beschikbaar op deze pagina.'))
    return dialog.show(request)
  }

  async loadTemplate(templateId: string) {
    if (!this.project || !this.projectKey) {
      globalThis.alert(uiText('Create or open a project before loading a template.', 'Maak of open een project voordat je een sjabloon laadt.'))
      return
    }

    await this.savePage()
    const template = circuitTemplates.find((entry) => entry.id === templateId)
    if (!template) return
    const pageKey = crypto.randomUUID()
    const existingNames = new Set(Object.values(this.project.pages).map((page) => page.name))
    let pageName = template.pageName
    let suffix = 2
    while (existingNames.has(pageName)) {
      pageName = `${template.pageName} ${suffix}`
      suffix += 1
    }

    this.project.pages[pageKey] = {
      creationTime: Date.now(),
      name: pageName,
      schema: structuredClone(template.schema)
    }
    await setProjectData(this.projectKey, this.project)
    await this.loadPage(pageKey)
    this.templateLibraryOpen = false
    location.hash = this.#nativeDrawHash()
  }

  @listen('binding-lookup-updated')
  onBindingLookupUpdated(event: Event) {
    const customEvent = event as CustomEvent<{
      symbols?: Catalog[number]['symbols']
      groupSymbols?: Catalog[number]['symbols']
    }>
    const symbols = customEvent.detail?.symbols ?? []
    const groupSymbols = customEvent.detail?.groupSymbols ?? []
    this.catalog = this.#mergeCatalogWithBoundSymbols(symbols, groupSymbols)
  }

  @listen('catalog-structure-updated')
  onCatalogStructureUpdated() {
    this.#refreshBoundOneLineCatalog()
  }

  #registerServiceWorker = async () => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return

    try {
      const registration = await navigator.serviceWorker.register(new URL('./sw.js', import.meta.url), {
        scope: './',
        updateViaCache: 'none'
      })
      if (!this.isConnected) return
      this.#serviceWorkerRegistration = registration
      await registration.update()
    } catch (error) {
      console.warn('Failed to register service worker', error)
    }
  }

  #onServiceWorkerControllerChange = () => {
    const controller = navigator.serviceWorker.controller
    if (this.#serviceWorkerController && controller && controller !== this.#serviceWorkerController) {
      this._serviceWorkerUpdateReady = true
    }
    this.#serviceWorkerController = controller
  }

  #checkServiceWorkerUpdate = () => {
    void this.#serviceWorkerRegistration?.update().catch((error) => {
      console.warn(uiText('Failed to check for updates.', 'Controleren op een app-update is mislukt.'), error)
    })
  }

  #reloadForServiceWorkerUpdate = async () => {
    if (this._reloadingForUpdate) return
    this._reloadingForUpdate = true
    this._serviceWorkerReloadError = ''
    try {
      await this.savePage()
      location.reload()
    } catch (error) {
      console.error(uiText('Update reload cancelled. Save failed.', 'Herladen na app-update geannuleerd: opslaan mislukt.'), error)
      this._serviceWorkerReloadError =
        uiText('Could not save. The app did not reload. Try again or download a recovery file first.', 'Opslaan mislukt. De app is niet herladen. Probeer opnieuw of download eerst een herstelbestand.')
    } finally {
      this._reloadingForUpdate = false
    }
  }

  #afterInitialPaint = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    })

  #preloadCatalogAfterInitialPaint = async () => {
    await this.#afterInitialPaint()
    await ensureCustomCatalogLoaded()

    try {
      const manifestCandidates = [
        new URL('./symbols/manifest.js', location.href).toString(),
        `${location.origin}/symbols/manifest.js`,
        `${location.origin}/www/symbols/manifest.js`
      ]
      let loadedCatalog: Catalog | null = null
      for (const candidate of manifestCandidates) {
        try {
          loadedCatalog = (await import(candidate)).default as Catalog
          if (Array.isArray(loadedCatalog)) break
        } catch {
          // Try next candidate path.
        }
      }

      if (!Array.isArray(loadedCatalog)) {
        throw new Error('Unable to resolve symbols manifest from any candidate path')
      }

      this._baseCatalog = loadedCatalog
      this.catalog = this.#mergeCatalogWithBoundSymbols([])
    } catch (error) {
      console.error('Failed to load symbols manifest', error)
      this._baseCatalog = []
      this.catalog = []
    }
  }

  async connectedCallback(): Promise<void> {
    const storedDrawerWidth = Number(localStorage.getItem(AppShell.DRAWER_WIDTH_STORAGE))
    if (Number.isFinite(storedDrawerWidth) && storedDrawerWidth > 0) this.#setDrawerWidth(storedDrawerWidth)
    if ('serviceWorker' in navigator && window.isSecureContext) {
      this.#serviceWorkerController = navigator.serviceWorker.controller
      navigator.serviceWorker.addEventListener('controllerchange', this.#onServiceWorkerControllerChange)
      window.addEventListener('focus', this.#checkServiceWorkerUpdate)
    }
    if (super.connectedCallback) await super.connectedCallback()
    window.addEventListener('cadle-google-drive-auth-required', this.#onGoogleDriveAuthRequired)
    window.addEventListener('cadle-drive-backup-failed', this.#onDriveFailure)
    installGoogleDriveExitBackup()
    // const entries = await this.projectStore.entries()
    // for (const [key, value] of entries) {
    //   this.projectStore.set(globalThis.crypto.randomUUID(), { ...value, name: key })
    // }
    try {
      const projectsArray = await getProjects()
      this.projects = projectsArray
    } catch (error) {
      console.error(error)
      this.projects = []
    }

    // Resolve the initial screen before catalog loading so first-time users never
    // spend that work looking at an editor without an open project.
    this.#captureReloadResumeFromHash()
    const initialRoute = parseHash(location.hash).route
    if (
      !initialRoute ||
      ((initialRoute === 'editor/model' || initialRoute === 'draw' || initialRoute === 'save') &&
        !this.showReopenPreviousProjectPrompt)
    ) {
      location.hash = '#!/projects'
    }
    await this.#onhashchange()

    void this.#registerServiceWorker()
    void this.#preloadCatalogAfterInitialPaint()

    // Presence is same-browser until an authenticated, maintained remote
    // transport is configured explicitly.
    if ('BroadcastChannel' in globalThis) {
      this._presence.connect()
    }

    window.addEventListener('hashchange', this.#onhashchange)
    pubsub.subscribe('editor.selection.changed', this.#onEditorSelectionChanged)
    if (this.showReopenPreviousProjectPrompt) {
      pubsub.publish('shell.reopen-previous-project-prompt', {
        open: true,
        projectName: this.previousProjectName
      })
    }
  }

  disconnectedCallback(): void {
    this.#editorHeaderObserver?.disconnect()
    this.#editorHeaderElement = undefined
    this.#broadcastPresence(undefined, true)
    this._presence.disconnect()
    window.removeEventListener('hashchange', this.#onhashchange)
    window.removeEventListener('cadle-drive-backup-failed', this.#onDriveFailure)
    window.removeEventListener('cadle-google-drive-auth-required', this.#onGoogleDriveAuthRequired)
    window.removeEventListener('focus', this.#checkServiceWorkerUpdate)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('controllerchange', this.#onServiceWorkerControllerChange)
    }
    this.#serviceWorkerRegistration = undefined
    this.#serviceWorkerController = null
    pubsub.unsubscribe('editor.selection.changed', this.#onEditorSelectionChanged)
    if (super.disconnectedCallback) super.disconnectedCallback()
  }

  @property({ type: Boolean, attribute: false })
  accessor driveBackupFailed = false

  #onDriveFailure = () => {
    this.driveBackupFailed = true
  }

  #onGoogleDriveAuthRequired = () => {
    this.googleDriveAuthRequired = true
  }

  #reauthorizeGoogleDrive = async () => {
    try {
      await connectGoogleDrive()
      this.googleDriveAuthRequired = false
    } catch (error) {
      console.warn(uiText('Could not sign in to Google Drive again', 'Google Drive opnieuw aanmelden is mislukt'), error)
    }
  }

  #googleDriveAuthNotice() {
    if (!this.googleDriveAuthRequired) return ''
    return html`
      <aside
        class="app-notice drive-auth-notice"
        role="alert"
        aria-live="assertive">
        <custom-icon icon="cloud_off"></custom-icon>
        <div>
          <strong>${uiText('Sign in to Google Drive again', 'Google Drive opnieuw aanmelden')}</strong
          ><span>${uiText('Your session has expired. Sign in again to continue automatic backups.', 'Je sessie is verlopen. Meld opnieuw aan zodat automatische back-ups blijven werken.')}</span>
        </div>
        <button
          type="button"
          @click=${this.#reauthorizeGoogleDrive}>
          ${uiText('Sign in again', 'Opnieuw aanmelden')}
        </button>
        <button
          class="notice-close"
          type="button"
          aria-label="${uiText('Dismiss notification', 'Melding sluiten')}"
          @click=${() => (this.googleDriveAuthRequired = false)}>
          ×
        </button>
      </aside>
    `
  }

  #appNotices() {
    return html`
      <div class="app-notices">
        ${this.#googleDriveAuthNotice()}
        ${this.driveBackupFailed ? html`<aside class="app-notice drive-auth-notice" role="alert">
          <div><strong>${uiText('Drive backup failed', 'Drive-back-up mislukt')}</strong><span>${uiText('Check your projects and make a separate copy in Settings.', 'Controleer je projecten en maak een aparte kopie via Instellingen.')}</span></div>
          <button type="button" @click=${() => (location.hash = '#!/settings')}>${uiText('Settings', 'Instellingen')}</button>
          <button class="notice-close" type="button" aria-label="${uiText('Dismiss notification', 'Melding sluiten')}" @click=${() => (this.driveBackupFailed = false)}>×</button>
        </aside>` : ''}
        ${this._serviceWorkerUpdateReady
          ? html`
              <aside
                class="app-notice update-notice"
                role="status"
                aria-label="${uiText('App update', 'App-update')}"
                aria-live="polite">
                <custom-icon icon="update"></custom-icon>
                <div>
                  <strong>${uiText('Update ready to install', 'Update klaar: herladen nodig')}</strong>
                  <span>${uiText('You can keep working. Cadle saves the drawing before reloading.', 'Je kunt verder werken. Bij herladen slaan we eerst je tekening op.')}</span>
                  ${this._serviceWorkerReloadError
                    ? html`<span role="alert">${this._serviceWorkerReloadError}</span>`
                    : ''}
                </div>
                <button
                  type="button"
                  ?disabled=${this._reloadingForUpdate}
                  @click=${this.#reloadForServiceWorkerUpdate}>
                  ${this._reloadingForUpdate ? uiText('Saving…', 'Bezig met opslaan...') : uiText('Save and reload', 'Opslaan en herladen')}
                </button>
              </aside>
            `
          : ''}
      </div>
    `
  }

  @listen('dragover')
  onDragOver(event: DragEvent) {
    event.preventDefault()
    this.setAttribute('show-drop', '')
  }

  @listen('drop')
  onDrop(event: DragEvent) {
    event.preventDefault()
    const files = [...(event.dataTransfer?.files ?? [])]
    const svgFiles = files.filter((file) => file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg'))
    if (svgFiles.length === 0) {
      return
    }

    svgFiles.forEach((file) => {
      void this.importCustomSymbolFile(file)
    })
  }

  @listen('presence-pointer')
  onPresencePointer(event: CustomEvent<{ x: number; y: number }>) {
    this.#broadcastPresence({ x: event.detail.x, y: event.detail.y })
  }

  @listen('presence-pointer-leave')
  onPresencePointerLeave() {
    this.#broadcastPresence(undefined, true)
  }

  #onhashchange = async () => {
    if (location.hash.startsWith('#!/share')) {
      const shareHash = location.hash
      const currentHash = this.activeRoute === 'editor/model' ? this.#nativeDrawHash() : `#!/${this.activeRoute}`
      history.replaceState(history.state, '', `${location.pathname}${location.search}${currentHash}`)
      try {
        const link = parseProjectShareHash(shareHash)
        const { ProjectShareDialog } = await import('../elements/modals/project-share-dialog.js')
        const dialog = new ProjectShareDialog()
        dialog.receiveLink = link
        dialog.addEventListener('close', () => dialog.remove(), { once: true })
        document.body.append(dialog)
        dialog.open = true
      } catch (error) {
        console.error('Invalid project share link', error)
        globalThis.alert(uiText('This project share link is invalid.', 'Deze projectdeellink is ongeldig.'))
      }
    }
    const { route, params } = parseHash(location.hash)
    const validRoutes = new Set(['home', 'editor/model', 'projects', 'add-page', 'create-project', 'settings'])
    const fallbackRoute = this.project?.pages ? 'editor/model' : 'projects'
    const nextRoute =
      route === 'draw' || route === 'save' ? 'editor/model' : validRoutes.has(route) ? route : fallbackRoute
    this.#closeMobileDrawer()
    if (nextRoute === 'editor/model') await this.#ensureNativeEditorLoaded()
    this.activeRoute = nextRoute
    await this.rendered
    if (nextRoute !== 'editor/model' && !customElements.get(`${nextRoute}-field`)) {
      try {
        await import(`./${nextRoute}.js`)
      } catch (error) {
        console.error(`Failed loading route module for "${nextRoute}"`, error)
        return
      }
    }

    await this.pages?.select?.(nextRoute)
    if (!validRoutes.has(route) && location.hash !== `#!/${nextRoute}`) {
      location.hash = `#!/${nextRoute}`
    }

    if (params) {
      const customPages = this.shadowRoot?.querySelector('custom-pages')
      const selected = customPages?.querySelector('.custom-selected') as LooseElement | null
      if (selected) {
        for (const [key, value] of Object.entries(params)) {
          selected[key] = value
        }
      }
    }
  }

  #nativeDrawHash() {
    if (this.projectKey && this.loadedPage) {
      return `#!/editor/model?project=${this.projectKey}&page=${this.loadedPage}`
    }
    return '#!/editor/model'
  }

  async openClonePageDialog(pageKey: string) {
    const page = this.project.pages?.[pageKey]
    if (!page) return
    await this.rendered
    this.shadowRoot?.querySelector('page-operation-dialog')?.show('clone', pageKey, page.name)
  }

  async createUnderfloorHeatingPlan() {
    if (!this.projectKey) return
    const sourceProjectKey = this.projectKey, sourcePageKey = this.loadedPage
    const isHeatingPlan = drawingContextForPage(this.currentPage) === 'heating-plan'
    const existing = isHeatingPlan ? (await this.#nativeAppForPage(sourcePageKey))?.getAutomaticHeatingSettings?.() : undefined
    const settings = await this.requestInput({
      title: uiText('Underfloor heating layout', 'Legplan vloerverwarming'),
      description:
        uiText('Automatic spiral with adjacent supply and return pipes. Enter diameter and spacing, then select the manifold location. A 16 mm pipe currently uses a minimum bend radius of 80 mm.', 'Automatisch slakkenhuispatroon met aanvoer en retour naast elkaar. Vul de buisdiameter en legafstand in en klik daarna waar de verdeler moet komen. Bij 16 mm buis geldt voorlopig minimaal R80 voor alle buisbochten.'),
      submitLabel: uiText('Place manifold', 'Verdeler plaatsen'),
      fields: [
        {
          name: 'diameterMm',
          label: uiText('Pipe diameter (mm)', 'Buisdiameter (mm)'),
          type: 'number',
          value: String(existing?.diameterMm ?? 16),
          min: 6,
          max: 50,
          required: true
        },
        {
          name: 'spacingMm',
          label: uiText('Centre spacing (mm)', 'Legafstand h.o.h. (mm)'),
          type: 'number',
          value: String(existing?.spacingMm ?? 100),
          min: 50,
          max: 500,
          required: true
        }
      ]
    })
    if (!settings || this.projectKey !== sourceProjectKey || this.loadedPage !== sourcePageKey) return
    const diameterMm = Number(settings.diameterMm),
      spacingMm = Number(settings.spacingMm)
    if (
      !Number.isFinite(diameterMm) ||
      !Number.isFinite(spacingMm) ||
      diameterMm < 6 ||
      diameterMm > 50 ||
      spacingMm < 50 ||
      spacingMm > 500
    )
      return
    await (await this.#nativeAppForPage(this.loadedPage))?.flushPendingSave?.()
    if (drawingContextForPage(this.currentPage) === 'heating-plan') {
      const current = await this.#nativeAppForPage(this.loadedPage)
      current?.startAutomaticHeatingPlan?.({ edgeMm: 120, capacity: 12, connectionMode: 'ports',
        shareSmallRooms: false, heatSourceRoom: false, autoHeatHall: true, manifoldSide: 'auto', ...existing, diameterMm, spacingMm })
      return
    }
    const project = await getProjectData(this.projectKey)
    const preferredSource = project.pages[this.loadedPage]?.heatingScheduleOf ?? this.loadedPage
    const sourceKey =
      project.pages[preferredSource]?.pageType === 'groundplan'
        ? preferredSource
        : Object.keys(project.pages).find((key) => project.pages[key].pageType === 'groundplan')
    const state = sourceKey ? nativeStateForProjectPage(project, sourceKey as UUID) : null
    const schema = state
      ? {
          version: 'native-svg-1',
          objects: [
            {
              kind: 'cadle-native-svg-document',
              payload: {
                ...state,
                selectedId: null,
                shapes: structuredClone(
                  state.shapes.filter(
                    (shape) =>
                      (!shape.heating || shape.heating.kind === 'exclusion') &&
                      !shape.generationKey?.startsWith('heating-penetration:') &&
                      ['wall', 'door', 'window', 'gate', 'image', 'symbol', 'rect', 'text'].includes(shape.kind)
                  )
                ).map((shape) => ({ ...shape, locked: true }))
              }
            }
          ]
        }
      : { version: 'native-svg-1', objects: [] }
    const base = uiText('Underfloor heating layout', 'Legplan vloerverwarming')
    const names = new Set(Object.values(project.pages).map((page) => page.name))
    let name = base,
      index = 2
    while (names.has(name)) name = `${base} ${index++}`
    const pageKey = await addPage(this.projectKey, name, schema, 'groundplan')
    this.project = await getProjectData(this.projectKey)
    this.project.pages[pageKey].heatingPlanOf = sourceKey
    await setProjectData(this.projectKey, this.project)
    await this.loadPage(pageKey)
    ;(await this.#nativeAppForPage(pageKey))?.startAutomaticHeatingPlan?.({
      diameterMm,
      spacingMm,
      edgeMm: 120,
      capacity: 12,
      connectionMode: 'ports',
      shareSmallRooms: false,
      heatSourceRoom: false, autoHeatHall: true,
      manifoldSide: 'auto'
    })
  }

  async openRenamePageDialog(pageKey: string) {
    const page = this.project.pages?.[pageKey]
    if (!page) return
    await this.rendered
    this.shadowRoot?.querySelector('page-operation-dialog')?.show('rename', pageKey, page.name)
  }

  #onPageOperationSubmit = async (event: CustomEvent<PageOperationSubmitDetail>) => {
    const detail = event.detail
    const page = this.project.pages?.[detail.pageKey]
    if (!page || !detail.pageName.trim()) return
    if (detail.mode === 'clone') {
      const clonedSchema = clonePageSchema(page.schema, {
        includeWalls: detail.includeWalls || detail.outsideWallsOnly,
        outsideWallsOnly: detail.outsideWallsOnly,
        includeOpenings: detail.includeOpenings,
        includeElectrical: detail.includeElectrical
      })
      await addPage(this.projectKey, detail.pageName.trim(), clonedSchema, page.pageType ?? 'groundplan')
    } else {
      page.name = detail.pageName.trim()
      await setProjectData(this.projectKey, this.project)
    }
    this.project = await getProjectData(this.projectKey)
  }

  async loadProject(projectKey: UUID, projectName: string) {
    void projectName
    await this.#openProject(projectKey)
  }

  async #openProject(projectKey: UUID) {
    await this.savePage()
    this.project = await getProjectData(projectKey)
    this.projectKey = projectKey
    const keys = Object.keys(this.project.pages)
    if (keys[0]) await this.loadPage(keys[0])
    location.hash = this.#nativeDrawHash()
    this.projectPane?.select?.('project')
  }

  async exportA4PNG(orientation: A4Orientation | 'auto' = 'auto'): Promise<A4ExportResult> {
    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    if (!nativeApp?.exportA4PNG) throw new Error('Native draw export is unavailable')
    return nativeApp.exportA4PNG(orientation)
  }

  async exportProjectPdf(filename?: string): Promise<boolean> {
    await this.#scheduleSaves
    await this.savePage()
    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    if (!nativeApp?.exportProjectPdf) throw new Error('Project PDF export is unavailable')
    if (this.project) nativeApp.refreshProjectContext?.(this.project)
    const report = nativeApp.analyzeBindings?.()
    const materialTotals = new Map<string, number>()
    for (const row of nativeApp.getBOMRows?.() ?? []) {
      for (const [name, quantity] of Object.entries(row.componentCounts)) {
        materialTotals.set(name, (materialTotals.get(name) ?? 0) + quantity)
      }
    }
    const orderedPages = this.projectPageEntries
      .sort(([, a], [, b]) => {
        const orderA = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER
        const orderB = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER
        return orderA - orderB || a.creationTime - b.creationTime
      })
      .filter(([, page]) => page.pageType !== 'circuit-schedule')
      .map(([, page]) => ({ name: page.name, type: page.pageType ?? 'groundplan' }))
    this.dossierPreviewPages = [
      { name: 'Dossier cover', type: 'cover' },
      ...(nativeApp.getDossierCircuitPageList?.() ?? []),
      ...orderedPages
    ]
    this.dossierPreviewWarnings = (nativeApp.getDossierCircuitIssues?.() ?? report?.issues ?? []).map((issue) =>
      issue.bindingId ? `${issue.bindingId}: ${issue.message}` : issue.message)
    this.dossierPreviewMaterials = [...materialTotals]
      .map(([name, quantity]) => ({ name, quantity }))
      .sort((a, b) => a.name.localeCompare(b.name))
    this.#dossierFilename = filename ?? ''
    this.dossierPreviewOpen = true
    this.#dossierExportResolver?.(false)
    return new Promise<boolean>((resolve) => {
      this.#dossierExportResolver = resolve
    })
  }

  #closeDossierPreview = () => {
    this.dossierPreviewOpen = false
    this.#dossierExportResolver?.(false)
    this.#dossierExportResolver = null
  }

  #confirmDossierExport = async (event: CustomEvent<DossierSection[]>) => {
    const resolve = this.#dossierExportResolver
    if (!resolve) return
    this.#dossierExportResolver = null
    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    this.dossierPreviewOpen = false
    try {
      if (!nativeApp?.exportProjectPdf) throw new Error('Project PDF export is unavailable')
      await nativeApp.exportProjectPdf(this.#dossierFilename || undefined, event.detail)
      resolve(true)
    } catch (error) {
      resolve(false)
      console.error('Dossier export failed', error)
      globalThis.alert(uiText('Could not export the dossier. Your project is unchanged. Please try again.', 'Het dossier kon niet worden geëxporteerd. Je project is ongewijzigd. Probeer opnieuw.'))
    }
  }

  async toPNG() {
    const exported = await this.exportA4PNG('landscape')
    return exported.dataUrl
  }

  async downloadAsPNG(name: string) {
    const dataUrl = await this.toPNG()
    downloadDataUrl(dataUrl, `${this.projectName}-${name}.png`)
  }

  get drawer() {
    return this.shadowRoot?.querySelector('.left-rail') ?? this.querySelector('.left-rail')
  }

  async savePage() {
    await this.#scheduleSaves
    const app = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    await app?.flushPendingCircuitUpdates?.()
    await app?.flushPendingSave?.()
    this.projectDirty = false
  }

  async loadPage(key: string) {
    try {
      await this.savePage()
    } catch (error) {
      console.error(uiText('Page switch cancelled. Save failed.', 'Pagina wisselen geannuleerd: opslaan mislukt.'), error)
      globalThis.alert(
        uiText('Could not save this page. Retry or download a recovery file before switching.', 'De huidige pagina kon niet worden opgeslagen. Probeer opnieuw op te slaan of download een herstelbestand voordat je wisselt.')
      )
      return
    }
    this.splitViewOpen = false
    this.comparisonPageKey = ''
    this.loadedPage = key
    const context = drawingContextForPage(this.currentPage)
    if (context === 'heating-schedule' || context === 'circuit-schedule') this.#selectRailView('project')
    if (this.projectKey) {
      localStorage.setItem(AppShell.LAST_OPEN_PROJECT_KEY_STORAGE, this.projectKey)
      localStorage.setItem(AppShell.LAST_OPEN_PAGE_KEY_STORAGE, key)
    }

    location.hash = `#!/editor/model?project=${this.projectKey}&page=${key}`
    this.projectDirty = false
    this.#syncRemotePresence()
    this.#refreshBoundOneLineCatalog()

    const nativeApp = await this.#nativeAppForPage(key)
    if (this.project?.pages?.[key]?.pageType === 'circuit-schedule') {
      this.circuitScheduleItems = nativeApp?.getCircuitScheduleEditorItems?.() ?? []
    }
  }

  async #nativeAppForPage(pageKey: string): Promise<NativeAppElement | null> {
    // A route/page change may replace <cadle-app>. Re-query every frame instead
    // of awaiting the editor instance that belonged to the previous page.
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
      if (!nativeApp?.waitForPageReady) continue
      if (await nativeApp.waitForPageReady(pageKey)) return nativeApp
    }
    return null
  }

  async generateAutoOneWireSchema() {
    if (!this.projectKey) {
      globalThis.alert(uiText('Create or open a project before generating a one-wire plan.', 'Maak of open een project voor je een eendraadschema genereert.'))
      return
    }

    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    try {
      await nativeApp?.flushPendingCircuitUpdates?.()
      await nativeApp?.flushPendingSave?.()
    } catch {
      globalThis.alert(uiText('The floor plan could not be saved. One-wire generation was cancelled to protect your work.', 'Het grondplan kon niet worden opgeslagen. Het genereren is geannuleerd om je werk te beschermen.'))
      return
    }
    this.project = await getProjectData(this.projectKey)

    const buildingPageKey = this.#buildingSourcePageKey()
    const settingsPageKey = this.#buildingSettingsPageKey()
    const legacySettingsPage = this.#legacyBuildingSettingsPage()
    const report = nativeApp?.analyzeBindings?.(buildingPageKey) ?? null
    const preflight = evaluateOneWirePreflight(report)
    if (preflight.ready === false) {
      if (report) {
        this.validationReportData = report
        this.validationReportOpen = true
      } else {
        globalThis.alert(preflight.message)
      }
      return
    }
    const topology = (settingsPageKey ? this.project.pages[settingsPageKey]?.oneWireTopology : undefined) ??
      legacySettingsPage?.oneWireTopology ??
      this.project.oneWireTopology
    if (!topology?.mainDifferential) {
      this.openOneWirePromptDialog()
      return
    }

    let oneWirePage: Awaited<ReturnType<typeof ensureOneWirePage>>
    try {
      await nativeApp?.createRecoveryPoint?.('Vóór eendraads opnieuw indelen')
      const currentRoot = this.currentPage?.pageType === 'onewire'
        ? oneWireInstallationRootKey(this.project, this.currentPageKey) : null
      oneWirePage = currentRoot
        ? { project: this.project, pageKey: currentRoot }
        : await ensureOneWirePage(this.projectKey, this.project, undefined, buildingPageKey)
    } catch (error) {
      console.error(uiText('Failed to create the one-wire page.', 'Eendraadsblad maken mislukt.'), error)
      globalThis.alert(uiText('The one-wire page could not be created. Please try again.', 'Het eendraadsblad kon niet worden gemaakt. Probeer opnieuw.'))
      return
    }
    if (!oneWirePage) {
      globalThis.alert(uiText('The one-wire page could not be created. Please try again.', 'Het eendraadsblad kon niet worden gemaakt. Probeer opnieuw.'))
      return
    }
    this.project = oneWirePage.project
    const previousPageKeys = oneWireGenerationPageKeys(this.project, oneWirePage.pageKey)
    const regenerationSources = previousPageKeys.flatMap(
      (key) => nativeStateForProjectPage(this.project, key)?.shapes.filter((shape) => shape.generationKey) ?? []
    )
    const usedPageKeys = new Set([oneWirePage.pageKey])

    await this.loadPage(oneWirePage.pageKey)
    let activeApp = await this.#nativeAppForPage(oneWirePage.pageKey)
    if (!activeApp) {
      globalThis.alert(uiText('The one-wire page did not finish loading. Please try again.', 'Het eendraadsblad is niet geladen. Probeer opnieuw.'))
      return
    }
    const result = activeApp.generateAutoOneWire?.(0, regenerationSources)
    if (!result?.generated) globalThis.alert(result?.message ?? uiText('Unable to generate the one-wire diagram.', 'Eendraadschema genereren mislukt.'))
    if (!result?.generated || !result.pageCount) return

    await activeApp.flushPendingSave?.()
    for (let pageIndex = 1; pageIndex < result.pageCount; pageIndex += 1) {
      const pageName = `${this.project.pages[oneWirePage.pageKey]?.name ?? 'One-wire diagram'} · vervolg ${pageIndex}`
      let overflowPageKey = generatedOneWireContinuationKey(this.project, oneWirePage.pageKey, pageIndex)
      if (!overflowPageKey) {
        const newPageKey = await addPage(
          this.projectKey, pageName, { version: 'native-svg-1', objects: [] }, 'onewire'
        )
        this.project = await getProjectData(this.projectKey)
        if (this.project.pages[newPageKey]?.pageType === 'onewire') {
          this.project.pages[newPageKey].oneWireOverflowOf = oneWirePage.pageKey as UUID
          this.project.pages[newPageKey].oneWireContinuationIndex = pageIndex
          await setProjectData(this.projectKey, this.project)
          overflowPageKey = newPageKey
        }
      }
      if (!overflowPageKey) {
        globalThis.alert(`The one-wire page “${pageName}” could not be created. Existing sheets were kept.`)
        return
      }
      if (this.project.pages[overflowPageKey].oneWireContinuationIndex !== pageIndex) {
        this.project.pages[overflowPageKey].oneWireContinuationIndex = pageIndex
        await setProjectData(this.projectKey, this.project)
      }
      usedPageKeys.add(overflowPageKey)
      await this.loadPage(overflowPageKey)
      activeApp = await this.#nativeAppForPage(overflowPageKey)
      if (!activeApp) {
        globalThis.alert(`The one-wire page “${pageName}” did not finish loading.`)
        return
      }
      const generated = activeApp.generateAutoOneWire?.(pageIndex, regenerationSources)
      if (!generated?.generated) {
        globalThis.alert(generated?.message ?? `Unable to generate “${pageName}”. Existing sheets were kept.`)
        return
      }
      await activeApp.flushPendingSave?.()
    }
    this.project = await getProjectData(this.projectKey)
    for (const key of oneWireGenerationPageKeys(this.project, oneWirePage.pageKey)) {
      if (!previousPageKeys.includes(key)) usedPageKeys.add(key)
    }
    const redundantKeys = redundantOneWirePageKeys(this.project, previousPageKeys, usedPageKeys)
    if (redundantKeys.length) {
      const compacted = { ...this.project, pages: { ...this.project.pages } }
      for (const key of redundantKeys) delete compacted.pages[key]
      try {
        await setProjectData(this.projectKey, compacted)
        this.project = compacted
      } catch (error) {
        console.error(uiText('Could not remove redundant diagrams.', 'Overbodige eendraadsbladen konden niet worden verwijderd.'), error)
        globalThis.alert(
          uiText('New layout saved. Could not remove old continuation pages. Try again.', 'De nieuwe indeling is opgeslagen, maar de oude vervolgbladen konden niet worden opgeruimd. Probeer opnieuw.')
        )
      }
    }
    await this.loadPage(oneWirePage.pageKey)
  }

  async autoNameElectricalCircuits() {
    if (!this.projectKey || !this.project) {
      globalThis.alert(uiText('Create or open a project before automatically naming circuits.', 'Maak of open een project voor je kringen automatisch benoemt.'))
      return
    }

    const values = await this.requestInput({
      title: uiText('Auto-number circuits', 'Kringen automatisch nummeren'),
      description: uiText('Lighting circuits are assigned first; remaining circuits follow automatically.', 'Verlichtingskringen worden eerst toegewezen. Daarna volgen de overige kringen.'),
      submitLabel: uiText('Number circuits', 'Kringen nummeren'),
      fields: [
        {
          name: 'lightingCircuitCount',
          label: uiText('Number of lighting circuits', 'Aantal verlichtingskringen'),
          type: 'number',
          value: '1',
          min: 1,
          max: 20,
          required: true
        }
      ]
    })
    if (!values) return
    const lightingCircuitCount = Number(values.lightingCircuitCount)
    if (!Number.isInteger(lightingCircuitCount) || lightingCircuitCount < 1 || lightingCircuitCount > 20) {
      globalThis.alert(uiText('Enter a whole number between 1 and 20.', 'Vul een geheel getal van 1 tot 20 in.'))
      return
    }

    const currentApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    await currentApp?.flushPendingSave?.()
    this.project = await getProjectData(this.projectKey)
    const groundPlanPageKey = Object.entries(this.project.pages).find(
      ([, page]) => page.pageType !== 'onewire' && page.pageType !== 'circuit-schedule'
    )?.[0]
    if (!groundPlanPageKey) {
      globalThis.alert(uiText('No floor plan is available to label.', 'Geen grondplan beschikbaar om te labelen.'))
      return
    }

    if (this.loadedPage !== groundPlanPageKey) await this.loadPage(groundPlanPageKey)
    const activeApp = await this.#nativeAppForPage(groundPlanPageKey)
    if (!activeApp?.autoNameElectrical) {
      globalThis.alert(uiText('The floor plan did not finish loading. Please try again.', 'Het grondplan is niet geladen. Probeer opnieuw.'))
      return
    }
    const result = activeApp.autoNameElectrical(lightingCircuitCount)
    globalThis.alert(result.message)
  }

  async validateBindingsForOneWire() {
    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    const report = nativeApp?.analyzeBindings?.() ?? null
    this.validationReportData = report
    this.validationReportOpen = Boolean(report)
    return report
  }

  async generateBOM() {
    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    const rows = nativeApp?.getBOMRows?.() ?? []
    if (!downloadBom(rows, this.projectName || this.project?.name || 'cadle-project')) {
      globalThis.alert(uiText('No bound floor-plan symbols were found for the BOM.', 'Geen gekoppelde symbolen voor de materiaallijst.'))
    }
  }

  undo() {
    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    nativeApp?.undo?.()
  }

  redo() {
    const nativeApp = this.shadowRoot?.querySelector('cadle-app') as NativeAppElement | null
    nativeApp?.redo?.()
  }

  showShortcuts = async () => {
    if (!customElements.get('keyboard-shortcuts')) await import('../screens/keyboard-shortcuts.js')
    const shortcuts = this.shadowRoot?.querySelector('keyboard-shortcuts') as KeyboardShortcutsElement | null
    if (shortcuts) { shortcuts.pageContext = drawingContextForPage(this.currentPage); shortcuts.open = true }
  }

  pickColor = async (): Promise<Color> => {
    const pickerDialog = this.shadowRoot?.querySelector('color-picker-dialog')
    if (!pickerDialog) throw new Error(uiText('Color picker not found', 'Kleurkiezer ontbreekt'))
    const color = (await pickerDialog.pick(this.#normalizeColorInput(state.styling.fill))) as Color
    state.styling.fill = color
    this.actions.fill = color
    this._currentColor = color
    return color
  }

  #normalizeColorInput(value: unknown): string {
    const raw = String(value ?? '')
      .trim()
      .toLowerCase()
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw

    const shortHexMatch = raw.match(/^#([0-9a-f]{3})$/i)
    if (shortHexMatch) {
      const [r, g, b] = shortHexMatch[1].split('')
      return `#${r}${r}${g}${g}${b}${b}`
    }

    const rgbMatch = raw.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i)
    if (rgbMatch) {
      const toHex = (channel: string) => {
        const numeric = Math.max(0, Math.min(255, Number(channel) || 0))
        return numeric.toString(16).padStart(2, '0')
      }
      return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`
    }
    return '#000000'
  }

  static styles = [shellStyles]
  deletePage(pageName: string) {
    const pages = this.project.pages as Record<string, Project['pages'][string]>
    const pageKeys = Object.keys(pages)
    for (let i = 0; i < pageKeys.length; i++) {
      const key = pageKeys[i]
      const page = pages[key]
      if (page.name === pageName) {
        if (Object.values(pages).some((entry) => entry.circuitScheduleOf === key)) {
          globalThis.alert(uiText('First delete the circuit overview for this installation.', 'Verwijder eerst het kringenoverzicht dat bij deze installatie hoort.'))
          return
        }
        delete pages[key]
        break
      }
    }
  }

  #lightweightRouteTemplate() {
    const route = this.activeRoute
    const routeContent =
      route === 'create-project'
        ? html`<create-project-field data-route="create-project"></create-project-field>`
        : route === 'add-page'
          ? html`<add-page-field data-route="add-page"></add-page-field>`
          : route === 'settings'
            ? html`<settings-field data-route="settings" @language-change=${() => this.requestRender()}></settings-field>`
            : route === 'home'
              ? html`<home-field data-route="home"></home-field>`
              : html`<projects-field data-route="projects"></projects-field>`
    return html`
      ${iconSetTemplate}
      ${this.#appNotices()}
      <page-operation-dialog @page-operation-submit=${this.#onPageOperationSubmit}></page-operation-dialog>
      <input-form-dialog></input-form-dialog>
      <main class="route-only">${routeContent}</main>
    `
  }

  render() {
    if (this.activeRoute !== 'editor/model') return this.#lightweightRouteTemplate()
    const pageContext = drawingContextForPage(this.currentPage)
    const circuitSchedulePage = pageContext === 'circuit-schedule'
    const scheduleScope = this.#scheduleScope()
    const invalidScheduleScope = Boolean(scheduleScope && !this.project?.pages[scheduleScope])
    const scheduleProject = circuitSchedulePage ? invalidScheduleScope ? undefined : this.#scheduleProject() : this.project
    const linkedPageKey = this.linkedPageKey
    const oneWirePageOptions = this.projectPageEntries
      .filter(([, page]) => page.pageType === 'onewire' && !page.oneWireOverflowOf && !page.oneWireInstallationOf)
      .sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0))
    const showOneWirePageLink = (this.currentPage?.pageType === 'groundplan' || this.currentPage?.pageType === 'onewire') &&
      !this.currentPage.heatingPlanOf && !this.currentPage.heatingScheduleOf &&
      oneWirePageOptions.length > 0
    const oneWirePageLinkValue = this.currentPage?.pageType === 'onewire'
      ? oneWireInstallationRootKey(this.project!, this.currentPageKey) ?? this.currentPageKey
      : oneWireInstallationRootKey(this.project!, this.currentPageKey) ?? ''
    const comparisonKeys = !this.project ? [] : this.currentPage?.pageType === 'groundplan'
      ? installationOneWirePageKeys(this.project, this.currentPageKey)
      : linkedGroundplanPageKeys(this.project, this.currentPageKey)
    const installationOptions = this.currentPage?.pageType === 'onewire' &&
      !oneWirePageOptions.some(([key]) => key === this.currentPageKey)
      ? [...oneWirePageOptions, [this.currentPageKey, this.currentPage] as const]
      : oneWirePageOptions
    const installationRootKey = this.project
      ? oneWireInstallationRootKey(this.project, this.currentPageKey) : null
    const installationSheetOptions = this.projectPageEntries
      .filter(([key, page]) => page.pageType === 'onewire' && !page.oneWireOverflowOf && key !== installationRootKey)
      .sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0))
    const installationSheetCount = this.project && installationRootKey
      ? installationOneWirePageKeys(this.project, installationRootKey).length
      : 0

    return html`
      ${this.#appNotices()}
      <page-operation-dialog @page-operation-submit=${this.#onPageOperationSubmit}></page-operation-dialog>
      <input-form-dialog></input-form-dialog>
      <color-picker-dialog></color-picker-dialog>
      <solar-installation-dialog></solar-installation-dialog>
      <validation-report
        .open=${this.validationReportOpen}
        .report=${this.validationReportData}
        .projectName=${this.projectName || this.project?.name || ''}
        @close=${() => (this.validationReportOpen = false)}
        @generate-one-wire=${() => {
          this.validationReportOpen = false
          void this.generateAutoOneWireSchema()
        }}
        @focus-binding=${(event: CustomEvent<{ bindingId: string; shapeId?: string }>) =>
          void this.#focusCircuitIssue(event.detail)}>
      </validation-report>
      <dossier-preview
        .open=${this.dossierPreviewOpen}
        .projectName=${this.projectName || this.project?.name || ''}
        .pages=${this.dossierPreviewPages}
        .warnings=${this.dossierPreviewWarnings}
        .materials=${this.dossierPreviewMaterials}
        @close=${this.#closeDossierPreview}
        @export-pdf=${this.#confirmDossierExport}>
      </dossier-preview>
      <template-library
        .open=${this.templateLibraryOpen}
        .templates=${circuitTemplates.map(({ id, name, description, category, highlights }) => ({
          id,
          name,
          description,
          category,
          highlights
        }))}
        @close=${() => (this.templateLibraryOpen = false)}
        @select-template=${async (event: CustomEvent<{ id: string }>) => {
          await this.loadTemplate(event.detail.id)
        }}></template-library>
      <project-details-dialog
        .open=${this.projectDetailsDialogOpen}
        .project=${this.project}
        .projectKey=${this.projectKey}
        @close=${() => (this.projectDetailsDialogOpen = false)}
        @saved=${(event: CustomEvent<{ project: Project; projects: Projects }>) => {
          this.project = event.detail.project
          this.projectName = event.detail.project.name
          this.projects = event.detail.projects
          this.projectDetailsDialogOpen = false
        }}></project-details-dialog>
      <circuit-schedule-dialog
        .open=${this.circuitScheduleDialogOpen}
        .items=${this.circuitScheduleItems}
        .boards=${scheduleProject?.electricalProfile?.boards ?? []}
        .layout=${scheduleProject?.circuitScheduleLayout ?? {}}
        .projectName=${this.project?.name ?? ''}
        .requestNoteEdit=${this.#requestCircuitNote}
        @close=${() => (this.circuitScheduleDialogOpen = false)}
        @saved=${async (event: CustomEvent<{ layout: CircuitScheduleLayout; notes: CircuitScheduleNoteEdit[]; rails: CircuitScheduleRailEdit[] }>) => {
          if (await this.#saveScheduleLayout(event.detail.layout, event.detail.notes, event.detail.rails)) this.circuitScheduleDialogOpen = false
        }}
        @schedule-rail-added=${(event: CustomEvent<{ boardId: string }>) => this.#addScheduleRail(event.detail.boardId)}
        @schedule-rail-removed=${(event: CustomEvent<{ boardId: string; railId: string }>) =>
          this.#removeScheduleRail(event.detail.boardId, event.detail.railId)}></circuit-schedule-dialog>
      <project-share-dialog
        .open=${this.projectShareDialogOpen}
        .project=${this.project}
        .projectKey=${this.projectKey}
        .prepareProject=${async () => {
          const projectKey = this.projectKey
          await this.savePage()
          if (!projectKey || this.projectKey !== projectKey) throw new Error('Project changed while preparing share')
          return { ...await getProjectData(projectKey), projectKey }
        }}
        @close=${() => (this.projectShareDialogOpen = false)}></project-share-dialog>
      <onewire-prompt-dialog
        .prompt=${this.#buildingSettingsPage()?.oneWirePrompt ??
          this.#legacyBuildingSettingsPage()?.oneWirePrompt ?? this.project?.oneWirePrompt ?? ''}
        .topology=${this.#buildingSettingsPage()?.oneWireTopology ??
          this.#legacyBuildingSettingsPage()?.oneWireTopology ?? this.project?.oneWireTopology}
        .open=${this.oneWirePromptDialogOpen}
        @close=${() => (this.oneWirePromptDialogOpen = false)}
        @apply-topology=${(
          event: CustomEvent<{
            prompt: string
            topology: OneWireTopologyPlan
            parserTopology: OneWireTopologyPlan
          }>
        ) => {
          void this.#applyOneWireTopology(event.detail)
        }}></onewire-prompt-dialog>
      <onewire-training-panel
        .open=${this.oneWireTrainingPanelOpen}
        @close=${() => (this.oneWireTrainingPanelOpen = false)}>
      </onewire-training-panel>
      <history-panel
        .open=${this.historyPanelOpen}
        .entries=${this.historyEntries}
        @close=${() => (this.historyPanelOpen = false)}
        @create-history=${this.#createRecoveryPoint}
        @restore-history=${this.#restoreRecoveryPoint}></history-panel>
      ${iconSetTemplate}
      <div class="shell-frame">
        <section
          class="layout"
          data-circuit-schedule=${circuitSchedulePage ? 'true' : 'false'}>
          <aside
            id="project-drawer"
            class="left-rail"
            data-mobile-open=${this.mobileDrawerOpen ? 'true' : 'false'}>
            <cadle-header>
              <project-actions page-context=${pageContext}></project-actions>
            </cadle-header>
            <custom-selector
              attr-for-selected="data-selected"
              .selected=${this.railView}
              class="rail-tabs"
              role="tablist">
              <button
                class="rail-tab"
                role="tab"
                type="button"
                title="${uiText('Project pages', 'Projectbladen')}"
                aria-label="${uiText('Project pages', 'Projectbladen')}"
                data-selected="project"
                aria-selected=${this.railView === 'project'}
                @click=${() => this.#selectRailView('project')}>
                <custom-icon icon="folder"></custom-icon>${uiText('Pages', 'Bladen')}
              </button>
              ${pageContext !== 'heating-schedule' && pageContext !== 'circuit-schedule' ? html`<button
                class="rail-tab"
                role="tab"
                type="button"
                title="${uiText('Symbols catalog', 'Symbolencatalogus')}"
                aria-label="${uiText('Symbols catalog', 'Symbolencatalogus')}"
                data-selected="symbols"
                aria-selected=${this.railView === 'symbols'}
                @click=${() => this.#selectRailView('symbols')}>
                <custom-icon icon="format_shapes"></custom-icon>${uiText('Symbols', 'Symbolen')}
              </button>` : ''}
            </custom-selector>
            <project-pane
              .manifest=${this.manifest}
              .project=${this.project}
              .catalog=${this.catalog}></project-pane>
            <div
              class="drawer-resize-handle"
              role="separator"
              tabindex="0"
              aria-label="${uiText('Resize project panel', 'Breedte projectpaneel aanpassen')}"
              aria-orientation="vertical"
              aria-controls="project-drawer"
              aria-valuemin=${Math.round(this.#drawerLimits().min)}
              aria-valuemax=${Math.round(this.#drawerLimits().max)}
              aria-valuenow=${Math.round(this.#drawerValue())}
              @pointerdown=${this.#onDrawerPointerDown}
              @pointermove=${this.#onDrawerPointerMove}
              @pointerup=${this.#onDrawerPointerEnd}
              @pointercancel=${this.#onDrawerPointerEnd}
              @lostpointercapture=${this.#onDrawerPointerEnd}
              @keydown=${this.#onDrawerKeyDown}></div>
          </aside>
          <main class="center-stage">
            <header
              class="editor-header"
              ${ref(this.#observeEditorHeader)}>
              <div class="editor-context-bar">
                <button
                  class="mobile-drawer-toggle"
                  type="button"
                  aria-label="${uiText('Open project menu', 'Projectmenu openen')}"
                  aria-controls="project-drawer"
                  aria-expanded=${this.mobileDrawerOpen ? 'true' : 'false'}
                  @click=${this.#toggleMobileDrawer}>
                  <custom-icon icon=${this.mobileDrawerOpen ? 'menu_open' : 'menu'}></custom-icon>
                </button>
                <div class="drawing-context">
                  <span
                    class="drawing-project"
                    title=${this.currentProjectName}
                    >${this.currentProjectName}</span
                  >
                  <span
                    class="context-separator"
                    aria-hidden="true"
                    >/</span
                  >
                  <h1
                    class="drawing-title"
                    title=${this.currentPageName}>
                    ${this.currentPageName || uiText('Drawing', 'Tekening')}
                  </h1>
                </div>
                <drawing-scale-control></drawing-scale-control>
                <span class="drawing-kind"
                  >${circuitSchedulePage
                    ? uiText('Circuit overview', 'Kringenoverzicht')
                    : this.currentPage?.pageType === 'onewire'
                      ? uiText('Single-line diagram', 'Eendraadschema')
                      : uiText('Floor plan', 'Grondplan')}</span
                >
                ${showOneWirePageLink ? html`
                  <label class="page-link-control">
                    <span>${uiText('Installation', 'Installatie')}</span>
                    <select
                      aria-label="${uiText('Installation for this page', 'Installatie van dit blad')}"
                      title="${uiText('Group all floor plans and single-line diagrams for this installation.', 'Groepeer alle situatie- en eendraadsbladen van dezelfde installatie.')}"
                      @change=${this.#onInstallationChange}>
                      ${this.currentPage?.pageType === 'groundplan' ? html`
                        <option value="" .selected=${oneWirePageLinkValue === ''}>${uiText('Unassigned', 'Niet gekoppeld')}</option>` : ''}
                      ${installationOptions.map(([pageKey, page]) => {
                        const plans = linkedGroundplanPageKeys(this.project!, pageKey).length
                        const schematics = installationOneWirePageKeys(this.project!, pageKey).length
                        return html`<option value=${pageKey} .selected=${oneWirePageLinkValue === pageKey}>${page.name} · ${plans} ${uiText('floor plans /', 'situatie /')} ${schematics} ${uiText('diagrams', 'eendraads')}${pageKey === this.currentPageKey && this.currentPage?.pageType === 'onewire' && oneWirePageLinkValue !== pageKey ? uiText(' · Separate installation', ' · Eigen installatie') : ''}</option>`
                      })}
                    </select>
                  </label>
                ` : ''}
                ${installationRootKey && installationSheetOptions.length ? html`
                  <details class="installation-sheets-picker">
                    <summary aria-label="${uiText('Link multiple diagrams to this installation', 'Koppel meerdere eendraadsbladen aan deze installatie')}">
                      <span>${uiText('Diagrams', 'Eendraadsbladen')}</span>
                      <strong>${installationSheetCount}</strong>
                    </summary>
                    <div class="installation-sheets-menu">
                      <strong>${uiText('Link single-line diagrams to this installation', 'Koppel eendraadsbladen aan deze installatie')}</strong>
                      ${installationSheetOptions.map(([pageKey, page]) => html`
                        <label>
                          <input
                            type="checkbox"
                            data-page-key=${pageKey}
                            aria-label=${uiText(`Link ${page.name}`, `Koppel ${page.name}`)}
                            .checked=${oneWireInstallationRootKey(this.project!, pageKey) === installationRootKey}
                            @change=${this.#onInstallationSheetsChange}>
                          <span>${page.name}</span>
                        </label>
                      `)}
                    </div>
                  </details>
                ` : ''}
                <button
                  class="settings-navigation"
                  type="button"
                  title="${uiText('Settings and backups', 'Instellingen en back-ups')}"
                  aria-label="${uiText('Settings and backups', 'Instellingen en back-ups')}"
                  @click=${() => (location.hash = '#!/settings')}>
                  <custom-icon icon="settings"></custom-icon>
                </button>
                ${circuitSchedulePage && invalidScheduleScope
                  ? html`<p role="alert">${uiText('The installation for this circuit overview no longer exists.', 'De installatie van dit kringenoverzicht bestaat niet meer.')}</p>`
                  : circuitSchedulePage
                  ? ''
                  : html`
                      <button
                        class="split-view-toggle"
                        type="button"
                        title=${linkedPageKey
                          ? this.splitViewOpen
                            ? uiText('Close linked view', 'Gekoppelde weergave sluiten')
                            : uiText('Compare with linked page', 'Vergelijken met gekoppeld blad')
                          : uiText('No linked page available', 'Geen gekoppeld blad beschikbaar')}
                        aria-label=${this.splitViewOpen ? uiText('Close linked view', 'Gekoppelde weergave sluiten') : uiText('Compare with linked page', 'Vergelijken met gekoppeld blad')}
                        aria-pressed=${this.splitViewOpen ? 'true' : 'false'}
                        ?disabled=${!linkedPageKey}
                        @click=${this.#toggleSplitView}>
                        <custom-icon icon="splitscreen"></custom-icon>
                      </button>
                    `}
              </div>
              ${circuitSchedulePage
                ? ''
                : html`
                    <div
                      class="center-stage-toolbar"
                      role="toolbar"
                      aria-label="${uiText('Drawing toolbar', 'Tekenwerkbalk')}">
                      <cadle-actions page-type=${this.currentPage?.pageType ?? 'groundplan'} page-context=${pageContext}>
                        ${this.currentPage?.pageType === 'onewire' ? html`<onewire-actions></onewire-actions>` : ''}
                      </cadle-actions>
                    </div>
                  `}
            </header>
            <custom-pages attr-for-selected="data-route">
              <div
                data-route="editor/model"
                class="editor-workspace"
                data-split=${this.splitViewOpen && linkedPageKey ? 'true' : 'false'}>
                <div
                  class="editor-pane primary-editor-pane"
                  style=${circuitSchedulePage ? 'display:none' : ''}>
                  ${this.splitViewOpen && linkedPageKey
                    ? html`<div class="editor-pane-label">${this.currentPageName}</div>`
                    : ''}
                  <cadle-app></cadle-app>
                </div>
                ${!circuitSchedulePage && this.splitViewOpen && linkedPageKey
                  ? html`
                      <div class="editor-pane linked-editor-pane">
                        <div class="editor-pane-label">
                          <select aria-label="${uiText('Comparison page', 'Vergelijkingsblad')}" .value=${linkedPageKey}
                            @change=${this.#onComparisonPageChange}>
                            ${(comparisonKeys.length ? comparisonKeys : [linkedPageKey]).map((key) =>
                              html`<option value=${key}>${this.project?.pages[key]?.name ?? uiText('Linked page', 'Gekoppeld blad')}</option>`)}
                          </select>
                          <span>${uiText('Linked view', 'Gekoppelde weergave')}</span>
                        </div>
                        <cadle-app
                          read-only
                          project-key=${this.projectKey}
                          page-key=${linkedPageKey}></cadle-app>
                      </div>
                    `
                  : ''}
                ${circuitSchedulePage
                  ? html`
                      <circuit-schedule-field
                        @open-cabinet-planner=${() => (this.circuitScheduleDialogOpen = true)}
                        .project=${this.project}
                        .items=${this.circuitScheduleItems}
                        .boards=${normalizeElectricalProfile(scheduleProject?.electricalProfile).boards}
                        .layout=${scheduleProject?.circuitScheduleLayout ?? {}}
                        @schedule-layout-changed=${async (event: CustomEvent<{ layout: CircuitScheduleLayout }>) => {
                          await this.#saveScheduleLayout(event.detail.layout)
                        }}
                        @schedule-note-edit=${(event: CustomEvent<{ id: string }>) => this.#editScheduleNote(event.detail.id)}
                        @schedule-board-added=${(event: CustomEvent<{ name: string }>) =>
                          this.#addScheduleBoard(event.detail.name)}
                        @schedule-differential-added=${(event: CustomEvent<{ boardId: string }>) =>
                          this.#addScheduleDifferential(event.detail.boardId)}
                        @schedule-differential-assigned=${(event: CustomEvent<{ id: string; boardId: string }>) =>
                          this.#assignScheduleDifferential(event.detail.id, event.detail.boardId)}
                        @schedule-board-location-changed=${(
                          event: CustomEvent<{ boardId: string; location?: { pageKey: string; shapeId: string } }>
                        ) => this.#setScheduleBoardLocation(event.detail.boardId, event.detail.location)}
                        @schedule-rail-changed=${(event: CustomEvent<{ id: string; boardId: string; railId?: string }>) =>
                          this.#assignScheduleRail(event.detail.id, event.detail.boardId, event.detail.railId)}
                        @schedule-rail-added=${(event: CustomEvent<{ boardId: string }>) => this.#addScheduleRail(event.detail.boardId)}>
                      </circuit-schedule-field>
                    `
                  : ''}
              </div>
            </custom-pages>
            ${circuitSchedulePage
              ? ''
              : html`
                  <nav
                    class="object-action-rail"
                    data-inspector-open=${this.objectInspectorOpen ? 'true' : 'false'}
                    aria-label="${uiText('Selection tools', 'Selectiegereedschap')}">
                    ${pageContext !== 'heating-schedule' ? html`<button
                      class="symbol-picker-toggle"
                      type="button"
                      title="${uiText('Add symbol', 'Symbool toevoegen')}"
                      aria-label="${uiText('Add symbol', 'Symbool toevoegen')}"
                      aria-expanded=${this.symbolPickerOpen ? 'true' : 'false'}
                      @click=${this.#openSymbolPicker}>
                      <custom-icon icon="category"></custom-icon>
                    </button>` : ''}
                    <button
                      type="button"
                      title="${uiText('Object properties', 'Objecteigenschappen')}"
                      aria-label="${uiText('Object properties', 'Objecteigenschappen')}"
                      aria-expanded=${this.objectInspectorOpen ? 'true' : 'false'}
                      @click=${this.#toggleObjectInspector}>
                      <custom-icon icon="edit"></custom-icon>
                      ${this.selectedObjectCount
                        ? html`<span class="selection-badge">${this.selectedObjectCount}</span>`
                        : ''}
                    </button>
                    <button
                      type="button"
                      title="${uiText('Focus selection', 'Selectie centreren')}"
                      aria-label="${uiText('Focus selection', 'Selectie centreren')}"
                      ?disabled=${this.selectedObjectCount === 0}
                      @click=${this.#focusSelection}>
                      <custom-icon icon="filter_center_focus"></custom-icon>
                    </button>
                  </nav>
                `}
          </main>
          ${circuitSchedulePage
            ? ''
            : html`
                <aside
                  id="object-inspector"
                  class="right-rail"
                  data-open=${this.objectInspectorOpen ? 'true' : 'false'}>
                  <header class="object-inspector-header">
                    <strong>${uiText('Object properties', 'Objecteigenschappen')}</strong>
                    <button
                      type="button"
                      title="${uiText('Close properties', 'Eigenschappen sluiten')}"
                      aria-label="${uiText('Close properties', 'Eigenschappen sluiten')}"
                      @click=${this.#closeObjectInspector}>
                      <custom-icon icon="close"></custom-icon>
                    </button>
                  </header>
                  <object-pane .projectBoards=${this.project?.electricalProfile?.boards ?? []} .boards=${normalizeElectricalProfile(
                    this.#buildingSettingsPage()?.electricalProfile ??
                    this.#legacyBuildingSettingsPage()?.electricalProfile ?? this.project?.electricalProfile
                  ).boards ?? []}></object-pane>
                </aside>
              `}
          <button
            class="mobile-drawer-backdrop"
            type="button"
            aria-label="${uiText('Close project menu', 'Projectmenu sluiten')}"
            data-open=${this.mobileDrawerOpen ? 'true' : 'false'}
            @click=${this.#closeMobileDrawer}></button>
        </section>
        <status-bar></status-bar>
      </div>
      <symbol-picker-dialog
        .open=${this.symbolPickerOpen}
        .catalog=${this.catalog}
        @close=${this.#closeSymbolPicker}></symbol-picker-dialog>
      <keyboard-shortcuts></keyboard-shortcuts>
    `
  }
}
