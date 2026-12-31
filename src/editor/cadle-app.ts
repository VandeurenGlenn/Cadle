import { uiText } from '../preferences/language.js'
import type { PaperPresetConfig } from './constants.js'
import { PAPER_WORLD_UNITS_PER_MM } from './constants.js'
import { DEFAULT_DRAWING_SCALE, isDrawingScale, drawingUnitsForMetres, rescaleGroundPlan, scaleGroundPlanGeometry, type DrawingScale } from './layout/drawing-scale.js'
import { createHeatingPipe, fitHeatingSchedulePage, heatingAnchors, heatingDefaults, heatingManifoldSize, heatingMarkup, heatingScheduleCSV, heatingRoomScope, presentHeatingTables, type HeatingData } from './heating-plan.js'
import { heatingObstacleBounds } from './heating-openings.js'
import { cleanStairRoute, createStairRoute, snapStairRoutePoint, stairRouteError } from './model/stair-route.js'
import { isStairVariant } from './model/stair-geometry.js'
import { createDriveway, createDrivewayArea, drivewayAreaError, drivewayRouteError, DRIVEWAY_PATTERNS, isDrivewayMaterial } from './model/driveway.js'
import { heatingMaterialsCSV } from './heating-materials.js'
import { keepitDFloor, keepitHeatingBlockReason } from './heating-keepit.js'
import { chooseKeepitJob } from '../elements/modals/keepit-job.js'
import { electricalMaterials } from './electrical-keepit.js'
import { fixtures, type Fixture } from './sanitary-fixtures.js'
import { fixtureName, sanitaryAxon, sanitaryFittingArticles, sanitaryMaterialPreview, sanitaryPlan, uniCollectorDetail, waterNode, waterTypes } from './sanitary.js'
import { feedKinds, feedLabels, feedSchedule, feedTarget, makeFeed, type FeedKind } from './feed-layout.js'
import { readHeatingPipeProfiles, applyHeatingPipeProfile } from './heating-products.js'
import { HeatingPlanningFailure, type HeatingPlanningDiagnostic } from './heating-diagnostics.js'
import { heatingCoverageSignature, heatingRoomKey } from './heating-coverage.js'
import { heatingDesignLimits } from './heating-design.js'
import type { AutomaticHeatingSettings } from './automatic-heating-plan.js'
import { runHeatingPlanner } from './heating-planner.js'
import { drawingContextForPage, drawingActionVisible, drawingToolAllowed } from './drawing-context.js'
import { reviewHeatingAutoplan } from './heating-autoplan-review.js'
import { heatingProgressText, type HeatingPlanningProgress } from './heating-planner-protocol.js'
import { buildHeatingGrid } from './heating-routing.js'
import { snapWallPoint } from './interaction/wall-snap.js'
import { wallJunctionMarkup } from './layout/wall-junctions.js'
import { assignRoomLabel, isRoomLabel, nextRoomLabelId, roomLabelInRegion } from './room-labels.js'
import { LiteElement, html, customElement, repeat } from '@vandeurenglenn/lite'
import { nothing, svg } from 'lit'
import { unsafeSVG } from 'lit/directives/unsafe-svg.js'
import { guard } from 'lit/directives/guard.js'
import type jsPDFType from 'jspdf'
import styles from './cadle-app.css' with { type: 'css' }
import {
  loadNativeState,
  asNativeState,
  migrateOneWireProjectPages,
  nativeStateForProjectPage,
  saveNativeState,
  type NativeDocumentState
} from '../data/project-document.js'
import { electricalSettingsPageKey, linkedGroundplanPageKeys, oneWireInstallationRootKey } from '../data/page-operations.js'
import { oneWireSourceFingerprint, projectFromRecoveryPoint, projectWithRecoveryPoint, revalidateOneWireRecoveryBaseline } from '../data/project-recovery.js'
import {
  DEFAULT_PRINT_MARGIN_MM,
  DEFAULT_WORLD_HEIGHT,
  DEFAULT_WORLD_WIDTH,
  GRID_SIZE,
  ONE_WIRE_BREAKER_WIDTH,
  ONE_WIRE_CIRCUIT_SPACING,
  ONE_WIRE_NODE_SIZE,
  ONE_WIRE_PRESETS,
  ONE_WIRE_SOCKET_SYMBOL_PATH,
  PAPER_PRESETS,
  paperWorldSize,
  nextOneWireBindingId,
  type OneWirePreset
} from './constants.js'
import { getNativeHotkeyAction, isEditableKeyboardEvent, type NativeHotkeyAction } from './keyboard/hotkeys.js'
import {
  cloneShape,
  cloneShapes,
  inferSymbolScale,
  isPoint,
  nextShapeId,
  samePoint,
  sanitizeShapes,
  shapeBounds
} from './model/model.js'
import { parseHash } from '../shell/routing.js'
import type {
  DraftShape,
  DrivewayMaterial,
  RectShape,
  DragState,
  LineShape,
  NativeCatalogPick,
  PaperPreset,
  Point,
  Shape,
  Snapshot,
  SymbolShape,
  TextShape,
  Tool
} from './model/types.js'
import type { Project, UUID } from '../types.js'
import { compareCircuitFamilies, electricalMetadataFromCatalog, isDistributionBoardDevice, isJunctionBoxDevice } from './model/electrical.js'
import { isSocketSymbol, socketCountFromKeyboardEvent, withSocketCount } from './socket-multiplicity.js'
import {
  connectionDefaults,
  connectionPoints,
  connectionSegments,
  isConnectionKind,
  ONE_WIRE_DIFFERENTIAL_CABLE_DEFAULTS,
  type ConnectionKind
} from './model/electrical-connection.js'
import { projectStore, setProjectData } from '../api/project.js'
import pubsub from '../pubsub.js'
import { downloadTextFile } from './export/downloads.js'
import { buildSvgDocument, safeAreaRect } from './export/svg-export.js'
import { pagePixelSize, rasterizePageSvgToPng, rasterizeSvgToPng } from './export/rasterize-svg.js'
import {
  buildProjectTitleBlockMarkup,
  getProjectLogoBounds,
  isProjectLogoVisible,
  PROJECT_LOGO_SHAPE_ID
} from './layout/project-title-block.js'
import { oneWireDestinationPageNumber } from './layout/page-numbering.js'
import { buildIntroPageSvg } from './intro-page.js'
import {
  analyzeCircuitSchedule,
  buildCircuitSchedulePages,
  circuitScheduleEditorItems,
  type CircuitScheduleEditorItem
} from './circuit-schedule-page.js'
import { circuitScheduleProject, legacyCircuitScheduleProject } from './circuit-schedule-scope.js'
import { buildCabinetLayoutPages } from './export/cabinet-layout-page.js'
import type { DossierSection } from './export/dossier-page-svg.js'
import { buildCableEstimatePages } from './export/cable-estimate-page.js'
import {
  bindingLabelsTemplate,
  symbolLegendMarkup,
  clampLegendPosition,
  drivewayOutlinesMarkup,
  stairReadabilityMaskMarkup,
  hasWallOpeningMask,
  measurementTemplate,
  rubberBandTemplate,
  safeAreaTemplate,
  selectedOutlineTemplate,
  shapeTemplate,
  roomDraftTemplate,
  roomLabelsTemplate,
  wallChainPreviewTemplate,
  wallMaskTemplate
} from './svg-templates.js'
import { translateShape } from './interaction/shape-transforms.js'
import { alignLegacyRailProtections, connectedOneWireBranchOwners, followConnectedConductors, isOneWireDistributionProtection, removeRedundantRailAttachments } from './interaction/connected-conductors.js'
import { createOneWireSourceResolver, oneWireBoardIdForShape, oneWireCircuitBoardShapes, oneWireSourceSignature } from './layout/onewire-source-sync.js'
import { findConnectionIssues, repairRoundedDeviceContacts, type ConnectionIssue } from './layout/connection-issues.js'
import { paginateOneWireCircuits } from './layout/onewire-overflow.js'
import {
  buildKamrailCircuitBundle,
  ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
  oneWireProtectionSymbolPath,
  type OneWireComponentKind
} from './layout/onewire-helpers.js'
import {
  applyOneWireCircuitPresentation,
  circuitKeyForShape,
  effectiveCircuitElectrical,
  effectiveStandaloneCircuitElectrical,
  updateCircuitSpecifications,
  type CircuitPropertyUpdate
} from './layout/onewire-circuit-presentation.js'
import { buildOneWireTopology, oneWireTopologyBreakingCapacities, oneWireTopologyRcdTypes } from './layout/onewire-topology.js'
import { oneWireTopologyDescriptions } from './layout/protection-descriptions.js'
import {
  ONE_WIRE_FIRST_ROW_OFFSET_Y,
  ONE_WIRE_MIN_RAIL_LENGTH,
  ONE_WIRE_RAIL_END_PADDING,
  oneWireRailYForRows
} from './layout/onewire-layout-plan.js'
import { alignOneWireContent, fitLegacyGroundPlanToPrintArea, fitShapesToContentArea, scaleShapesBetweenPages } from './layout/page-scaling.js'
import { migrateOneWireBreakerPhaseLabels, migrateOneWireCableLabels, placeOneWireCountLabels, placeOneWireFamilyLabels, placeOneWireCircuitDescriptions, spaceOneWireCircuitAnnotations } from './layout/onewire-annotation-layout.js'
import { applyLegacySolarDcDefaults, buildSolarInstallation, preserveSolarBreakerSettings, preserveSolarTextPositions, solarInstallationPlacement, updateSolarInstallationCable } from './layout/solar-installation-layout.js'
import { placeOneWireIncomingCable, spaceOneWireTopologyAnnotations } from './layout/onewire-topology-annotations.js'
import { presentInheritedPhaseLabels } from './layout/inherited-phase-labels.js'
import { presentHybridFlows } from './onewire-energy-flow.js'
import { alignDifferentialCableLabels, presentConnectionLabels } from './layout/connection-label-presentation.js'
import { insertOneWireInlinePlacement, planOneWireInlinePlacement, type OneWireInlinePlacement } from './interaction/onewire-inline-placement.js'
import { resizedSymbolStrokeWidth } from './model/symbol-scale.js'
import { oneWireLayoutBounds, oneWireSymbolConnectionAnchors, positionOneWireSymbolForConnection, repairGeneratedOneWireContacts } from './layout/onewire-connections.js'
import { assessOneWireCapacity } from './onewire-capacity.js'
import {
  ONE_WIRE_BUS_STROKE_WIDTH,
  ONE_WIRE_PROTECTION_RAIL_GAP,
  oneWireSymbolNodeInfo,
  oneWireSymbolRotationFor,
  oneWireSymbolScaleFor,
  oneWireSymbolStrokeWidthFor,
  oneWireSymbolTerminalInfo
} from './layout/onewire-symbol-nodes.js'
import { nextPanFromPointer } from './interaction/pointer-pan.js'
import { canCommitDraft, resolvePointerUpPhase } from './interaction/pointer-up.js'
import {
  resolveSelectPointerDownState,
  resolveOneWirePointerDown,
  resolveWallPointerDown
} from './interaction/pointer-down.js'
import {
  applyDragMove,
  snapSymbolToWallOffset,
  snapWallSymbolNextToSymbol,
  updateDraftShapeEnd
} from './interaction/pointer-move.js'
import {
  allowsExistingShapeSelection,
  dragIdsForSelectedShape,
  expandSelectionWithGroup,
  shouldSelectExistingOneWireShape
} from './interaction/pointer-select.js'
import { snapPasteTranslation } from './interaction/clipboard-placement.js'
import { resolveNativeEscapeAction } from './interaction/keyboard.js'
import { convertWallsToRoom, createRoomWalls } from './interaction/room-rectangle.js'
import { bindOpeningToNearestWall } from './interaction/opening-wall.js'
import {
  createDraftShape,
  createSymbolShape,
  withDifferentialDefaults,
  createTextShape,
  resolveCatalogSymbolScale
} from './interaction/pointer-down-builders.js'
import { createNativeSelectionChangedPayload } from './interaction/selection-payload.js'
import { transformShapeForSelection, type SelectionTransformAction } from './interaction/selection-transforms.js'
import { getCachedSymbolSvg, isSymbolSvgLoading, preloadSymbolSvg } from './symbol-svg-cache.js'
import { isEscape } from './keyboard/commands/escape.js'
import { isPanKeyDown, isPanKeyUp } from './keyboard/commands/pan.js'
import {
  ensureCustomCatalogLoaded,
  getStoredCustomCategories,
  getStoredCustomFolders,
  getStoredCustomSymbols,
  setStoredCustomSymbols
} from '../catalog/custom-symbols.js'
import { getCatalogSymbolStyleDefaults, setStoredCatalogSymbolStyleDefaults } from '../catalog/symbol-overrides.js'
import {
  boardCircuitKey,
  circuitBomRows,
  circuitFamilyFromKey,
  circuitGroupsByBoard,
  inferCircuitRole,
  type CircuitAnalysis,
  type CircuitComponent,
  type CircuitGroup,
  type BomRow
} from './circuit-analysis.js'
import { circuitDefaults, defaultHasProtectiveConductor } from './circuit-defaults.js'
import { defaultPvCableForBreaker, solarCableDetails, type SolarInstallation } from './solar-installation.js'
import { ViewportController } from './controllers/viewport-controller.js'
import { ToolController } from './controllers/tool-controller.js'
import { CanvasDocumentController } from './controllers/canvas-document-controller.js'
import { OneWireController } from './controllers/onewire-controller.js'
import { CatalogController } from './controllers/catalog-controller.js'
import { PersistenceQueue } from './controllers/persistence-queue.js'
import { symbolContentBounds } from './layout/symbol-layout.js'
import { migrateOneWireCircuitGeometry } from './layout/onewire-circuit-migration.js'
import { updateSelectionProperties, type SelectionPropertyUpdate } from './interaction/selection-properties.js'
import { planAutomaticBindings } from './auto-bindings.js'
import { cableEstimateBoardLocation, estimateCircuitCables, floorPlanBoardLocations } from './cable-estimate.js'
import { electricalSupplyLabel, normalizeElectricalProfile } from './electrical-profile.js'
import { applyCircuitOperation, type CircuitOperationKind } from './circuit-operations.js'
import {
  DEFAULT_SYMBOL_STROKE_WIDTH,
  readSymbolStrokeWidth,
  writeSymbolStrokeWidth
} from '../preferences/symbol-stroke-width.js'

type SnapIndicatorKind = 'wall' | 'electrical' | 'onewire'
type CatalogDialogMode = 'add' | 'replace'

type CatalogDialogCategoryOption = {
  folder?: string
  name: string
}

type CatalogDialogReplaceOption = {
  path: string
  name: string
  category: string
  folder?: string
}

// Arrow-key nudge distances: default 5px, Alt+Arrow precision 1px, Shift+Arrow full grid.
const NUDGE_STEP = 5
const NUDGE_PRECISION_STEP = 1
const WHEEL_ROTATE_DEGREES_PER_DELTA = 0.12
const WHEEL_SCALE_PER_DELTA = 0.0025
const WHEEL_ROTATE_SNAP_DEGREES = 15
const WHEEL_GESTURE_IDLE_MS = 180

// Minimum drag distance (scene units) before a symbol placement gesture starts rotating.
const SYMBOL_PLACEMENT_ROTATE_THRESHOLD = 6
const KAMRAIL_HALF_LENGTH = ONE_WIRE_MIN_RAIL_LENGTH / 2
const KAMRAIL_STROKE_WIDTH = ONE_WIRE_BUS_STROKE_WIDTH
const KAMRAIL_ATTACH_OFFSET = 20
const ONEWIRE_BRANCH_STROKE = '#000000'

@customElement('cadle-app')
export class CadleApp extends LiteElement {
  static styles = [styles]

  get projectKeyOverride(): string {
    return this.getAttribute('project-key') ?? ''
  }

  get pageKeyOverride(): string {
    return this.getAttribute('page-key') ?? ''
  }

  get readOnly(): boolean {
    return this.hasAttribute('read-only')
  }

  #tools = new ToolController()
  #document = new CanvasDocumentController()
  #oneWireController = new OneWireController()
  #catalogController = new CatalogController()
  #draft: DraftShape | null = null
  #connectionKind: ConnectionKind | null = null
  #drag: DragState | null = null
  #issueShapes: Shape[] = []
  #issueCache: ConnectionIssue[] = []
  #logoDrag: { pointerStart: Point; initial: Point } | null = null
  #legendPosition?: Point
  #legendDrag?: { offset: Point; previous?: Point }
  #labelDrag: {
    shapeId: string
    pointerStart: Point
    shapeCenter: Point
    initialOffset: { x: number; y: number }
  } | null = null
  #snap = true
  #stagePointerId: number | null = null
  #pointerSnapshot: { shapes: Shape[]; selectedId: string | null; selectedIds: Set<string>; logoX?: number; logoY?: number } | null = null
  #paperPreset: PaperPreset = 'a4-landscape'
  #drawingScale: DrawingScale | null = DEFAULT_DRAWING_SCALE
  #heatingPipePoints: Point[] = []
  #heatingPipeReplacement: RectShape | null = null
  #heatingPipeHover: Point | null = null
  #stairRoutePoints: Point[] = []
  #stairRouteHover: Point | null = null
  #stairWidthCm = 90
  #drivewayWidthCm = 300
  #drivewayMaterial: DrivewayMaterial = 'pavers'
  #drivewayCurved = true
  #drivewayClosed = false
  #stairRouteError: string | null = null
  #automaticHeatingSettings: AutomaticHeatingSettings | null = null
  #roomLabelError: string | null = null
  #roomLabelBusy = false
  #roomLabelJob = 0
  #showHeatingCoverage = false
  #highlightedHeatingCircuit: string | null = null
  #automaticHeatingResume: (() => void) | null = null
  #automaticHeatingBusy = false
  #automaticHeatingAbort: AbortController | null = null
  #automaticHeatingProgress: HeatingPlanningProgress | null = null
  #automaticHeatingError: string | null = null
  #automaticHeatingNotice: string | null = null
  #automaticHeatingDiagnostic: HeatingPlanningDiagnostic | null = null
  #heatingDiagnosticRoom: string | null = null
  #automaticHeatingRetry: { point: Point; settings: AutomaticHeatingSettings; onlyRoom?: string; onlyCircuitId?: string } | null = null
  #printMargin = DEFAULT_PRINT_MARGIN_MM
  #worldWidth = DEFAULT_WORLD_WIDTH
  #worldHeight = DEFAULT_WORLD_HEIGHT
  #resizeObserver: ResizeObserver | null = null
  #panelSize: { width: number; height: number } | null = null
  #sceneRevision = 0
  #projectKey: UUID | null = null
  #pageKey: UUID | null = null
  #project: Project | null = null
  #persistence = new PersistenceQueue((state) => {
    if (this.readOnly || !this.#connected) return
    if (state.status === 'error') console.error(uiText('Could not save project.', 'Project opslaan mislukt.'), state.error)
    this.#publishNativeControlsState()
  })
  #circuitUpdatePromise: Promise<void> = Promise.resolve()
  #initializePromise: Promise<void> = Promise.resolve()
  #connected = false
  #restoringProject = false
  #documentSizeMigrated = false
  // Wall click-chain state
  #wallChain: { startPoint: Point } | null = null
  #chainPreviewEnd: Point | null = null
  #snapTarget: Point | null = null
  #snapIndicatorKind: SnapIndicatorKind = 'wall'
  #lastWallClickTime = 0
  #lastWallClickPoint: Point | null = null
  #pendingCatalogSymbol: NativeCatalogPick | null = null
  #symbolPreviewPoint: Point | null = null
  // Active symbol placement gesture: anchor stays fixed while dragging sets the rotation.
  #symbolPlacement: {
    anchor: Point
    rotation: number
    inline?: OneWireInlinePlacement
    oneWireRail?: { railId: string; point: Point }
  } | null = null
  // Zoom & pan state
  #viewport = new ViewportController()
  #isPanning = false
  #panStart: { px: number; py: number; panX: number; panY: number } | null = null
  #spaceDown = false
  // Rubber-band select
  #bandStart: Point | null = null
  #bandEnd: Point | null = null
  #nativeClipboard: Shape[] = []
  #oneWireBindingId = 'A1'
  #oneWirePreset: OneWirePreset = 'sockets'
  #oneWireMode: 'preset' | 'compose' = 'preset'
  #oneWireComposeKind: OneWireComponentKind = 'switch'
  #stageContextMenuOpen = false
  #stageContextMenuX = 0
  #stageContextMenuY = 0
  #stageContextSubmenu: 'transform' | 'arrange' | '' = ''
  #stageContextPastePoint: Point | null = null
  // One-wire panel auto-stack state
  #oneWireAnchor: Point | null = null
  #oneWireLastPoint: Point | null = null
  #oneWireBusBarId: string | null = null
  #pendingSolarPlacement: { pageKey: UUID; project: Project; installation: SolarInstallation; railId: string } | null = null
  #symbolStrokeWidth = DEFAULT_SYMBOL_STROKE_WIDTH
  #wheelTransformSession: {
    mode: 'rotate' | 'scale'
    lastAt: number
    rawDegrees: number
    snappedDegrees: number
  } | null = null
  #catalogDialogOpen = false
  #catalogDialogMode: CatalogDialogMode = 'add'
  #catalogDialogDraftMarkup = ''
  #catalogDialogDraftDefaultScale = 1
  #catalogDialogDraftShapes: Shape[] = []
  #catalogDialogName = ''
  #catalogDialogFolder = ''
  #catalogDialogCategory = 'My Symbols'
  #catalogDialogTargetPath = ''
  #catalogDialogFolderOptions: string[] = []
  #catalogDialogCategoryOptions: CatalogDialogCategoryOption[] = []
  #catalogDialogReplaceOptions: CatalogDialogReplaceOption[] = []

  connectedCallback() {
    super.connectedCallback()
    this.#connected = true
    this.#symbolStrokeWidth = readSymbolStrokeWidth()
    this.#bindResizeObserver()
    this.shadowRoot?.addEventListener('wheel', this.#onWheel, { passive: false })
    if (!this.readOnly) {
      window.addEventListener('hashchange', this.#onHashChange)
      window.addEventListener('keydown', this.#onKeyDown)
      window.addEventListener('keyup', this.#onKeyUp)
      window.addEventListener('beforeunload', this.#onBeforeUnload)
      pubsub.subscribe('shell.action', this.#onShellAction)
      pubsub.subscribe('shell.snap', this.#onShellSnap)
      pubsub.subscribe('native.catalog.pick', this.#onNativeCatalogPick)
      pubsub.subscribe('editor.object.update', this.#onNativeObjectUpdate)
      pubsub.subscribe('editor.circuit.operation', this.#onCircuitOperation)
      pubsub.subscribe('editor.object.delete', this.#onNativeObjectDelete)
      pubsub.subscribe('editor.object.convert-room', this.#onConvertSelectionToRoom)
      pubsub.subscribe('editor.object.flip-side', this.#onNativeObjectFlipSide)
      pubsub.subscribe('editor.controls.command', this.#onNativeControlsCommand)
      pubsub.subscribe('editor.persistence.retry', this.#retryPendingSave)
      pubsub.subscribe('editor.persistence.download', this.#downloadUnsavedProject)
      pubsub.subscribe('native.symbol-stroke-width.update', this.#onSymbolStrokeWidthUpdate)
    }
    this.#startInitialize()
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this.#connected = false
    this.#roomLabelJob++
    this.#cancelHeatingCalculation()
    this.#resizeObserver?.disconnect()
    this.#resizeObserver = null
    pubsub.unsubscribe('native.symbol-stroke-width.update', this.#onSymbolStrokeWidthUpdate)
    this.shadowRoot?.removeEventListener('wheel', this.#onWheel)
    window.removeEventListener('hashchange', this.#onHashChange)
    window.removeEventListener('keydown', this.#onKeyDown)
    window.removeEventListener('keyup', this.#onKeyUp)
    window.removeEventListener('beforeunload', this.#onBeforeUnload)
    pubsub.unsubscribe('shell.action', this.#onShellAction)
    pubsub.unsubscribe('shell.snap', this.#onShellSnap)
    pubsub.unsubscribe('native.catalog.pick', this.#onNativeCatalogPick)
    pubsub.unsubscribe('editor.object.update', this.#onNativeObjectUpdate)
    pubsub.unsubscribe('editor.circuit.operation', this.#onCircuitOperation)
    pubsub.unsubscribe('editor.object.delete', this.#onNativeObjectDelete)
    pubsub.unsubscribe('editor.object.convert-room', this.#onConvertSelectionToRoom)
    pubsub.unsubscribe('editor.object.flip-side', this.#onNativeObjectFlipSide)
    pubsub.unsubscribe('editor.controls.command', this.#onNativeControlsCommand)
    pubsub.unsubscribe('editor.persistence.retry', this.#retryPendingSave)
    pubsub.unsubscribe('editor.persistence.download', this.#downloadUnsavedProject)
  }

  undo() {
    this.#undo()
  }

  redo() {
    this.#redo()
  }

  toSVG(): string {
    return this.#buildSvgDocument()
  }

  async exportA4PNG(
    orientation: 'portrait' | 'landscape' | 'auto' = 'auto',
    monochrome = false
  ): Promise<{
    dataUrl: string
    orientation: 'portrait' | 'landscape'
    widthPx: number
    heightPx: number
  }> {
    await this.#initializePromise
    await this.#ensureSymbolMarkupReady()
    const paper = this.#paperMeta()
    const resolvedOrientation =
      orientation === 'auto' ? (paper.widthMm >= paper.heightMm ? 'landscape' : 'portrait') : orientation
    const { widthPx, heightPx } = pagePixelSize(resolvedOrientation)
    const exportViewBox = this.#exportViewBox(resolvedOrientation)
    const dataUrl = await rasterizeSvgToPng(
      this.#buildSvgDocument(exportViewBox ?? undefined, monochrome, undefined, undefined,
        PAPER_PRESETS[resolvedOrientation === 'landscape' ? 'a4-landscape' : 'a4-portrait']),
      widthPx,
      heightPx,
      'Unable to render SVG export'
    )
    return { dataUrl, orientation: resolvedOrientation, widthPx, heightPx }
  }

  #drawingContext() { return drawingContextForPage(this.#project?.pages?.[this.#pageKey ?? '']) }

  #onShellAction = (action: string) => {
    if (this.readOnly) return
    if (['draw-differential', 'draw-heat-pump', 'draw-access-point'].includes(action) &&
      !drawingActionVisible(this.#drawingContext(), action)) return
    if (action === 'draw-differential') {
      this.#onNativeCatalogPick({ name: 'Differentieel', path: 'symbols/Protection devices/Residual-current circuit breaker.svg' })
      return
    }
    if (action === 'draw-heat-pump') {
      this.#onNativeCatalogPick({ name: 'Warmtepomp', path: 'symbols/Consumption appliances/Heat pump.svg' })
      return
    }
    if (action === 'draw-access-point') {
      this.#onNativeCatalogPick({ name: 'Wi-Fi access point', path: 'symbols/General/Access point.svg' })
      return
    }
    const nextTool = this.#tools.toolForShellAction(action ?? '')
    this.#activateTool(nextTool)
  }

  #onShellSnap = (enabled: boolean) => {
    const next = Boolean(enabled)
    if (next === this.#snap) return
    this.#snap = next
    this.#render()
  }

  #setSymbolStrokeWidth = (value: number) => {
    const normalized = writeSymbolStrokeWidth(value)
    if (normalized === this.#symbolStrokeWidth) return
    this.#symbolStrokeWidth = normalized
    this.#render()
  }

  #onSymbolStrokeWidthUpdate = (value: unknown) => {
    if (typeof value === 'number') {
      this.#setSymbolStrokeWidth(value)
    }
  }

  #onNativeCatalogPick = (payload: NativeCatalogPick) => {
    if (!drawingToolAllowed(this.#drawingContext(), 'symbol')) return
    if (!payload || typeof payload.path !== 'string' || typeof payload.name !== 'string') return
    const defaults = getCatalogSymbolStyleDefaults(payload.path)
    const metadata: Record<string, unknown> =
      payload.metadata && typeof payload.metadata === 'object' ? { ...payload.metadata } : {}
    if (defaults) {
      const existingDefaults =
        metadata.symbolDefaults && typeof metadata.symbolDefaults === 'object'
          ? (metadata.symbolDefaults as Record<string, unknown>)
          : {}
      metadata.symbolDefaults = {
        ...defaults,
        ...existingDefaults
      }
    }
    this.#pendingCatalogSymbol = {
      name: payload.name,
      path: payload.path,
      metadata
    }
    this.#symbolPreviewPoint = null
    this.#tools.select('symbol')
    this.#draft = null
    this.#render()
  }

  #refreshCatalogStructure() {
    window.cadleShell?.dispatchEvent(
      new CustomEvent('catalog-structure-updated', {
        bubbles: true,
        composed: true
      })
    )
  }

  #saveSelectedSymbolDefaultsToCatalog = async (): Promise<boolean> => {
    const ids = this.#selectedShapeIds()
    if (ids.length !== 1) return false
    const selected = this.#shapeById(ids[0])
    if (!selected || selected.kind !== 'symbol') return false

    await setStoredCatalogSymbolStyleDefaults(selected.path, {
      scale: selected.scale,
      rotation: selected.rotation,
      fill: selected.fill,
      stroke: selected.stroke,
      strokeWidth: selected.strokeWidth,
      flipX: selected.flipX,
      flipY: selected.flipY
    })
    window.alert(`Saved defaults for ${selected.name}.`)
    return true
  }

  #catalogDialogCategoryOptionsForFolder(): CatalogDialogCategoryOption[] {
    const folder = this.#catalogDialogFolder.trim() || undefined
    const options = this.#catalogDialogCategoryOptions.filter((entry) => (entry.folder ?? '') === (folder ?? ''))
    if (options.some((entry) => entry.name === 'My Symbols')) return options
    return [...options, { folder, name: 'My Symbols' }]
  }

  #openCatalogDialog = async (mode: CatalogDialogMode): Promise<boolean> => {
    // Catalog SVGs must inline source symbol markup. Falling back to an <image>
    // keeps the geometry but cannot carry per-instance fill/stroke overrides.
    await this.#ensureSymbolMarkupReady()
    const draft = this.#catalogController.selectionDraft(this.#document.shapes, this.#selectedShapeIds())
    if (!draft) return false

    await ensureCustomCatalogLoaded()
    const symbols = getStoredCustomSymbols()
    const folders = getStoredCustomFolders()
    const categories = getStoredCustomCategories()

    const uniqueCategories = new Map<string, CatalogDialogCategoryOption>()
    for (const category of categories) {
      const key = `${category.folder ?? ''}::${category.name}`
      uniqueCategories.set(key, { folder: category.folder, name: category.name })
    }
    uniqueCategories.set('::My Symbols', { name: 'My Symbols' })

    const replaceOptions = symbols.map((symbol) => ({
      path: symbol.path,
      name: symbol.name,
      category: symbol.category,
      folder: symbol.folder
    }))

    if (mode === 'replace' && replaceOptions.length === 0) {
      window.alert(uiText('No custom catalog symbols available to replace.', 'Geen eigen catalogussymbolen om te vervangen.'))
      return false
    }

    this.#catalogDialogMode = mode
    this.#catalogDialogDraftMarkup = draft.svgMarkup
    this.#catalogDialogDraftDefaultScale = draft.defaultScale
    this.#catalogDialogDraftShapes = draft.shapes
    this.#catalogDialogFolderOptions = folders
    this.#catalogDialogCategoryOptions = [...uniqueCategories.values()].sort((left, right) => {
      const leftFolder = left.folder ?? ''
      const rightFolder = right.folder ?? ''
      if (leftFolder !== rightFolder) return leftFolder.localeCompare(rightFolder)
      return left.name.localeCompare(right.name)
    })
    this.#catalogDialogReplaceOptions = replaceOptions.sort((left, right) => left.name.localeCompare(right.name))
    this.#catalogDialogName = draft.fallbackName
    this.#catalogDialogFolder = ''
    this.#catalogDialogCategory = 'My Symbols'
    this.#catalogDialogTargetPath = this.#catalogDialogReplaceOptions[0]?.path ?? ''

    if (mode === 'replace') {
      const selected = this.#catalogDialogReplaceOptions[0]
      if (selected) {
        this.#catalogDialogFolder = selected.folder ?? ''
        this.#catalogDialogCategory = selected.category
      }
    }

    this.#catalogDialogOpen = true
    this.#renderPreviewOnly()
    return true
  }

  #closeCatalogDialog = () => {
    this.#catalogDialogOpen = false
    this.#catalogDialogDraftMarkup = ''
    this.#catalogDialogDraftDefaultScale = 1
    this.#renderPreviewOnly()
  }

  #saveCatalogDialog = async () => {
    if (!this.#catalogDialogDraftMarkup) return

    const path = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(this.#catalogDialogDraftMarkup)}`
    const symbols = getStoredCustomSymbols()

    if (this.#catalogDialogMode === 'replace') {
      const targetPath = this.#catalogDialogTargetPath
      const index = symbols.findIndex((entry) => entry.path === targetPath)
      if (index < 0) {
        window.alert(uiText('Selected catalog symbol was not found anymore.', 'Het geselecteerde symbool is niet meer beschikbaar.'))
        return
      }
      const target = symbols[index]
      symbols[index] = {
        ...target,
        path,
        shapes: this.#catalogDialogDraftShapes,
        metadata: {
          ...(target.metadata ?? {}),
          customSymbol: true,
          replacedAt: Date.now(),
          source: 'native-selection',
          symbolDefaults: {
            scale: this.#catalogDialogDraftDefaultScale
          }
        }
      }
      await setStoredCustomSymbols(symbols)
      this.#refreshCatalogStructure()
      this.#closeCatalogDialog()
      window.alert(`Replaced ${target.name}.`)
      return
    }

    const name = this.#catalogDialogName.trim()
    if (!name) {
      window.alert(uiText('Please provide a symbol name.', 'Geef een symboolnaam op.'))
      return
    }

    const folder = this.#catalogDialogFolder.trim() || undefined
    const category = this.#catalogDialogCategory.trim() || 'My Symbols'
    symbols.push({
      folder,
      category,
      name,
      path,
      shapes: this.#catalogDialogDraftShapes,
      metadata: {
        customSymbol: true,
        importedAt: Date.now(),
        bindingRole: 'neutral',
        source: 'native-selection',
        symbolDefaults: {
          scale: this.#catalogDialogDraftDefaultScale
        }
      }
    })
    await setStoredCustomSymbols(symbols)
    this.#refreshCatalogStructure()
    this.#closeCatalogDialog()
    window.alert(`Added ${name} to catalog.`)
  }

  #addSelectionToCatalog = async (): Promise<boolean> => {
    return this.#openCatalogDialog('add')
  }

  #replaceSelectionInCatalog = async (): Promise<boolean> => {
    return this.#openCatalogDialog('replace')
  }

  #onNativeObjectUpdate = (payload: SelectionPropertyUpdate) => {
    const hasLogoSelection =
      this.#document.selectedIds.has(PROJECT_LOGO_SHAPE_ID) ||
      (this.#document.selectedIds.size === 0 && this.#document.selectedId === PROJECT_LOGO_SHAPE_ID)
    if (hasLogoSelection && this.#project && isProjectLogoVisible(this.#project)) {
      if (typeof payload.scale === 'number') {
        this.#project.logoScale = Math.max(0.4, Math.min(2.5, payload.scale))
      }
      if (typeof payload.fill === 'string') {
        const nextFill = payload.fill.trim()
        this.#project.logoColor = nextFill || undefined
      }
      if (typeof payload.stroke === 'string' && !('fill' in payload)) {
        const nextStroke = payload.stroke.trim()
        this.#project.logoColor = nextStroke || undefined
      }
      if (typeof payload.x === 'number') {
        this.#project.logoX = payload.x
      }
      if (typeof payload.y === 'number') {
        this.#project.logoY = payload.y
      }
      if (
        typeof payload.scale === 'number' ||
        typeof payload.fill === 'string' ||
        typeof payload.stroke === 'string' ||
        typeof payload.x === 'number' ||
        typeof payload.y === 'number'
      ) {
        cadleShell.project = this.#project
        void this.#persistProjectMetadata()
        this.#render()
        return
      }
    }

    const selectedShape = this.#shapeById(this.#document.selectedId)
    const circuitGroup = selectedShape ? this.#circuitGroupForShape(selectedShape) : null
    const currentPageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    const isProtectionSymbol =
      selectedShape?.kind === 'symbol' &&
      /automaat|breaker|protection devices/i.test(`${selectedShape.name} ${selectedShape.path}`)
    const isTopologyProtection = Boolean(
      isProtectionSymbol && /^board:main:topology:v\d+:/.test(selectedShape?.generationKey ?? '')
    )
    const isSolarProtection = Boolean(isProtectionSymbol && selectedShape?.groupId?.startsWith('solar-installation-'))
    const standaloneCircuitKey = selectedShape ? circuitKeyForShape(selectedShape) : null
    const multipleSelection = !this.#selectedGroupId() && this.#document.selectedIds.size > 1
    if (payload.electrical && multipleSelection && currentPageType === 'onewire') {
      const selected = this.#document.shapes.filter((shape) => this.#document.selectedIds.has(shape.id))
      if (selected.every((shape) => shape.kind === 'symbol' &&
        /automaat|breaker|protection devices/i.test(`${shape.name} ${shape.path}`) &&
        !/^board:main:topology:v\d+:/.test(shape.generationKey ?? '') && circuitKeyForShape(shape))) {
        this.#circuitUpdatePromise = this.#updateCircuitProperties(
          [...new Set(selected.map((shape) => this.#circuitGroupForShape(shape)?.circuitKey ?? circuitKeyForShape(shape)!))], payload.electrical
        ).catch((error) => { console.error('Failed to update selected circuit properties', error) })
        return
      }
    }
    if (payload.electrical && isTopologyProtection) {
      const nextShapes = updateSelectionProperties(this.#document.shapes, payload, {
        selectedIds: this.#document.selectedIds,
        selectedId: this.#document.selectedId,
        groupedSelection: false
      })
      if (!nextShapes) return
      this.#document.shapes = nextShapes
      const updatedProtection = nextShapes.find((shape) => shape.id === selectedShape?.id)
      const topology = this.#activeOneWireTopology()
      if (updatedProtection?.kind === 'symbol' && topology && this.#project) {
        const role = updatedProtection.sourceLink?.role ?? ''
        const ratedCurrentA = updatedProtection.electrical?.breakerCurrentA
        const poles = updatedProtection.electrical?.poles
        const sensitivityMa = updatedProtection.electrical?.rcdSensitivityMa
        const manufacturer = updatedProtection.electrical?.manufacturer
        const neutralPosition = updatedProtection.electrical?.neutralPosition
        if (role === 'main-switch') {
          const switchRating =
            ratedCurrentA ??
            topology.mainSwitch?.ratedCurrentA ??
            topology.gridProtectionCurrentA ??
            topology.mainDifferential?.ratedCurrentA ??
            40
          topology.mainSwitch = {
            ratedCurrentA: switchRating,
            ...(manufacturer ? { manufacturer } : {}),
            ...(neutralPosition ? { neutralPosition } : {})
          }
          if (typeof poles === 'number') topology.mainSwitchPoles = poles
          else delete topology.mainSwitchPoles
        } else if (role === 'main-differential') {
          if (typeof poles === 'number') topology.mainDifferentialPoles = poles
          else delete topology.mainDifferentialPoles
          if (topology.mainDifferential) {
            if ('railId' in payload.electrical) topology.mainDifferential.railId = updatedProtection.electrical?.railId
            topology.mainDifferential.rcdType = updatedProtection.electrical?.rcdType ?? 'A'
            if (typeof ratedCurrentA === 'number') topology.mainDifferential.ratedCurrentA = ratedCurrentA
            if (typeof sensitivityMa === 'number') topology.mainDifferential.sensitivityMa = sensitivityMa
            if (manufacturer) topology.mainDifferential.manufacturer = manufacturer
            else delete topology.mainDifferential.manufacturer
            if (neutralPosition) topology.mainDifferential.neutralPosition = neutralPosition
            else delete topology.mainDifferential.neutralPosition
          }
        } else if (role === 'residual-breaker') {
          if (typeof ratedCurrentA === 'number') topology.residualBreakerRatedCurrentA = ratedCurrentA
          if (typeof poles === 'number') topology.residualBreakerPoles = poles
          else delete topology.residualBreakerPoles
          if (manufacturer) topology.residualBreakerManufacturer = manufacturer
          else delete topology.residualBreakerManufacturer
          if (neutralPosition) topology.residualBreakerNeutralPosition = neutralPosition
          else delete topology.residualBreakerNeutralPosition
        } else if (role === 'solar-breaker') {
          if ('railId' in payload.electrical) topology.solarBreakerRailId = updatedProtection.electrical?.railId
          if (typeof ratedCurrentA === 'number') topology.solarBreakerRatedCurrentA = ratedCurrentA
          if (typeof poles === 'number') topology.solarBreakerPoles = poles
          else delete topology.solarBreakerPoles
          if (manufacturer) topology.solarBreakerManufacturer = manufacturer
          else delete topology.solarBreakerManufacturer
          if (neutralPosition) topology.solarBreakerNeutralPosition = neutralPosition
          else delete topology.solarBreakerNeutralPosition
          const cableEdited = ['cableSectionMm2', 'cableConductors', 'cableType', 'cableFireClass',
            'hasProtectiveConductor'].some((field) => field in payload.electrical) ||
            ('breakerCurrentA' in payload.electrical && Boolean(defaultPvCableForBreaker(ratedCurrentA)))
          if (cableEdited) {
            const electrical = updatedProtection.electrical!
            const existingCable = topology.solarCable
            const defaultCable = defaultPvCableForBreaker(topology.solarBreakerRatedCurrentA)
            const sectionMm2 = electrical.cableSectionMm2 ?? defaultCable?.sectionMm2
            if (sectionMm2) {
              const defaults = circuitDefaults(electrical.circuitType)
              const cableType = electrical.cableType === 'none' ? 'other'
                : electrical.cableType ?? existingCable?.cableType ?? defaultCable?.cableType ?? defaults.cableType
              topology.solarCable = {
                conductors: electrical.cableConductors ?? existingCable?.conductors ?? defaultCable?.conductors ?? defaults.cableConductors,
                sectionMm2,
                cableType,
                ...(electrical.cableFireClass?.trim() || existingCable?.fireClass
                  ? { fireClass: electrical.cableFireClass?.trim() || existingCable?.fireClass } : {})
              }
            } else delete topology.solarCable
            const solarCable = topology.solarCable ?? defaultPvCableForBreaker(topology.solarBreakerRatedCurrentA)
            this.#document.shapes = presentConnectionLabels(this.#document.shapes.map((shape) => {
              if (shape.kind !== 'line' || shape.sourceLink?.role !== 'solar-breaker-to-inverter' ||
                !shape.connection) return shape
              return {
                ...shape,
                connection: {
                  ...shape.connection,
                  conductors: solarCable?.conductors,
                  sectionMm2: solarCable?.sectionMm2,
                  cableType: solarCable?.cableType,
                  fireClass: topology.solarCable?.fireClass,
                  hasProtectiveConductor: solarCable ? solarCable.conductors !== 4 : undefined
                }
              }
            }))
          }
        } else {
          const additionalMatch = /^additional-differential-(?:consumers|ev|other)-(\d+)$/.exec(role)
          if (additionalMatch && topology.additionalDifferentials) {
            const expanded = topology.additionalDifferentials.flatMap((item) =>
              Array.from({ length: item.count }, () => ({ ...item, count: 1 }))
            )
            const evDifferentials = expanded.filter((item) => item.purpose === 'ev')
            const otherDifferentials = expanded.filter((item) => item.purpose !== 'ev')
            const middle = Math.ceil(otherDifferentials.length / 2)
            const displayedOrder = [
              ...otherDifferentials.slice(0, middle),
              ...evDifferentials,
              ...otherDifferentials.slice(middle)
            ]
            const target = displayedOrder[Number(additionalMatch[1]) - 1]
            if (target) {
              if ('railId' in payload.electrical) target.railId = updatedProtection.electrical?.railId
              if ('boardId' in payload.electrical) target.boardId = updatedProtection.electrical?.boardId
              target.rcdType = updatedProtection.electrical?.rcdType ?? 'A'
              if (typeof ratedCurrentA === 'number') target.ratedCurrentA = ratedCurrentA
              else delete target.ratedCurrentA
              if (typeof poles === 'number') target.poles = poles
              else delete target.poles
              if (typeof sensitivityMa === 'number') target.sensitivityMa = sensitivityMa
              if (manufacturer) target.manufacturer = manufacturer
              else delete target.manufacturer
              if (neutralPosition) target.neutralPosition = neutralPosition
              else delete target.neutralPosition
              topology.additionalDifferentials = expanded
            }
          }
        }
        const capacity = assessOneWireCapacity(topology, {
          gridProtectionCurrentA: this.#activeMainFuseA()
        })
        const capacityColor = topology.residualBreaker
          ? capacity.status === 'overload'
            ? '#b3261e'
            : '#000000'
          : capacity.status === 'ok'
            ? '#8a5200'
            : '#b3261e'
        this.#document.shapes = this.#document.shapes.map((shape) => {
          if (shape.kind !== 'text') return shape
          const statusRole = shape.sourceLink?.role
          if (
            statusRole === 'secondary-busbar-protection-label' ||
            statusRole === 'secondary-busbar-protection-warning'
          ) {
            return { ...shape, text: capacity.message, fill: capacityColor }
          }
          if (statusRole === 'secondary-busbar-capacity-detail') {
            return { ...shape, text: capacity.detail, fill: capacityColor }
          }
          return shape
        })
        cadleShell.project = this.#project
        void this.#persistProjectMetadata()
      }
      this.#pushHistory()
      this.#render()
      return
    }
    if (
      payload.electrical &&
      !multipleSelection &&
      !isSolarProtection &&
      (circuitGroup || (currentPageType === 'onewire' && isProtectionSymbol && standaloneCircuitKey))
    ) {
      const { role, oneWireEligible, ratedCurrentA, ...circuitProperties } = payload.electrical
      if (Object.keys(circuitProperties).length > 0) {
        const circuitTarget = circuitGroup?.circuitKey ?? (
          selectedShape?.sourceLink?.kind === 'board'
            ? selectedShape.sourceLink.id
            : (circuitGroup?.bindingId ?? standaloneCircuitKey))
        if (!circuitTarget) return
        this.#circuitUpdatePromise = this.#updateCircuitProperties(circuitTarget, circuitProperties).catch((error) => {
          console.error('Failed to update circuit properties', error)
        })
        return
      }
      void role
      void oneWireEligible
      void ratedCurrentA
    }

    const nextShapes = updateSelectionProperties(this.#document.shapes, payload, {
      selectedIds: this.#document.selectedIds,
      selectedId: this.#document.selectedId,
      groupedSelection: this.#selectedGroupId() !== null,
      bindingOrigin: typeof payload.bindingId === 'string' ? this.#bindingOrigin(payload.bindingId) : undefined
    })
    if (!nextShapes) return
    this.#document.shapes = this.#followOneWireConnections(this.#document.shapes, nextShapes)
    const updatedSelected = nextShapes.find((shape) => shape.id === selectedShape?.id)
    if (payload.electrical && updatedSelected?.kind === 'symbol' && updatedSelected.name === 'PV automaat' &&
      updatedSelected.groupId?.startsWith('solar-installation-')) {
      this.#document.shapes = updateSolarInstallationCable(this.#document.shapes, updatedSelected)
    }
    if (payload.connection && Object.keys(payload.connection).every((key) => key === 'showLabel')) {
      this.#document.shapes = presentConnectionLabels(this.#document.shapes)
      this.#pushHistory()
      this.#render()
      return
    }
    if (payload.connection && selectedShape?.kind === 'line') {
      const connection = (nextShapes.find((shape) => shape.id === selectedShape.id) as LineShape | undefined)?.connection
      if (connection?.labelOwner === 'solar-installation' && selectedShape.sourceLink?.role === 'solar-ac-cable') {
        const breaker = this.#document.shapes.find((shape): shape is SymbolShape =>
          shape.kind === 'symbol' && shape.id === selectedShape.sourceLink?.id)
        const electrical: NonNullable<SelectionPropertyUpdate['electrical']> = {}
        if ('sectionMm2' in payload.connection) electrical.cableSectionMm2 = connection.sectionMm2 ?? null
        if ('conductors' in payload.connection) electrical.cableConductors = connection.conductors ?? null
        if ('cableType' in payload.connection) electrical.cableType = connection.cableType ?? null
        if ('fireClass' in payload.connection) electrical.cableFireClass = connection.fireClass ?? null
        if ('hasProtectiveConductor' in payload.connection) electrical.hasProtectiveConductor = connection.hasProtectiveConductor ?? null
        if ('installation' in payload.connection) electrical.cableInstallation = connection.installation ?? null
        if (breaker && Object.keys(electrical).length) {
          const updated = updateSelectionProperties(this.#document.shapes, { electrical },
            { selectedIds: new Set([breaker.id]), selectedId: breaker.id, groupedSelection: false })
          const updatedBreaker = updated?.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.id === breaker.id)
          if (updated && updatedBreaker) this.#document.shapes = updateSolarInstallationCable(updated, updatedBreaker)
        }
      }
      if (connection?.labelOwner === 'circuit' && selectedShape.sourceLink) {
        const update: CircuitPropertyUpdate = {}
        if ('sectionMm2' in payload.connection) update.cableSectionMm2 = connection.sectionMm2
        if ('conductors' in payload.connection) update.cableConductors = connection.conductors
        if ('fireClass' in payload.connection) update.cableFireClass = connection.fireClass?.trim() || null
        if ('cableType' in payload.connection) update.cableType = connection.cableType
        if ('hasProtectiveConductor' in payload.connection) update.hasProtectiveConductor = connection.hasProtectiveConductor
        const circuitKey = circuitGroup?.circuitKey ??
          (selectedShape.sourceLink.kind === 'board' ? selectedShape.sourceLink.id : circuitKeyForShape(selectedShape))
        if (circuitKey) {
          const targets = new Set([circuitKey])
          if (multipleSelection && 'fireClass' in payload.connection && Object.keys(payload.connection).length === 1) {
            for (const shape of nextShapes) {
              if (!this.#document.selectedIds.has(shape.id) || shape.kind !== 'line' ||
                shape.connection?.labelOwner !== 'circuit') continue
              const key = this.#circuitGroupForShape(shape)?.circuitKey ?? circuitKeyForShape(shape)
              if (key) targets.add(key)
            }
          }
          this.#circuitUpdatePromise = this.#updateCircuitProperties([...targets], update).catch((error) => console.error('Failed to update cable properties', error))
          return
        }
      }
      const topology = this.#activeOneWireTopology()
      if ((connection?.labelOwner === 'topology' || connection?.labelOwner === 'meter') && topology) {
        const field = connection.labelOwner === 'meter' ? 'meterCable' : 'incomingCable'
        const cable = topology[field] ? { ...topology[field] } : (
          connection.conductors && connection.sectionMm2 && connection.cableType && connection.cableType !== 'none'
            ? { conductors: connection.conductors, sectionMm2: connection.sectionMm2, cableType: connection.cableType }
            : undefined
        )
        if (cable) {
          if (connection.sectionMm2) cable.sectionMm2 = connection.sectionMm2
          if (connection.conductors) cable.conductors = connection.conductors
          if ('fireClass' in payload.connection) cable.fireClass = connection.fireClass?.trim() || undefined
          if (connection.cableType && connection.cableType !== 'none') cable.cableType = connection.cableType
          this.#storeActiveOneWireTopology({ ...topology, [field]: cable })
          cadleShell.project = this.#project
          void this.#persistProjectMetadata()
        }
      }
      if (connection?.labelOwner === 'solar' && topology) {
        const cable = topology.solarCable ? { ...topology.solarCable } : (
          connection.conductors && connection.sectionMm2 && connection.cableType && connection.cableType !== 'none'
            ? { conductors: connection.conductors, sectionMm2: connection.sectionMm2, cableType: connection.cableType }
            : undefined
        )
        if (cable) {
          if (connection.sectionMm2) cable.sectionMm2 = connection.sectionMm2
          if (connection.conductors) cable.conductors = connection.conductors
          if ('fireClass' in payload.connection) cable.fireClass = connection.fireClass?.trim() || undefined
          if (connection.cableType && connection.cableType !== 'none') cable.cableType = connection.cableType
          this.#storeActiveOneWireTopology({ ...topology, solarCable: cable })
          cadleShell.project = this.#project
          void this.#persistProjectMetadata()
        }
      }
    }
    if (currentPageType === 'onewire' && (payload.connection || payload.symbolTextOverrides)) {
      this.#document.shapes = presentConnectionLabels(this.#document.shapes)
      if (selectedShape?.generationKey?.startsWith('board:main:topology:')) {
        this.#document.shapes = spaceOneWireTopologyAnnotations(this.#document.shapes)
      } else if (selectedShape && payload.symbolTextOverrides) {
        const family = circuitKeyForShape(selectedShape)
        if (family) this.#document.shapes = spaceOneWireCircuitAnnotations(this.#document.shapes, family).shapes
      }
    }
    this.#pushHistory()
    this.#render()
  }

  #onCircuitOperation = (request: { kind: CircuitOperationKind; targetFamily: string }) => {
    const currentPageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    if (currentPageType === 'onewire' || currentPageType === 'circuit-schedule') {
      globalThis.alert(uiText('Circuit operations are available on floor plans.', 'Kringbewerkingen zijn beschikbaar op grondplannen.'))
      return
    }
    const result = applyCircuitOperation(
      this.#document.shapes,
      new Set(this.#selectedShapeIds()),
      request.kind,
      request.targetFamily
    )
    if (result.error) {
      globalThis.alert(result.error)
      return
    }

    this.#document.shapes = result.shapes
    if (this.#project) {
      const specifications = { ...(this.#activeCircuitSpecifications() ?? {}) }
      for (const [previousBinding, nextBinding] of result.bindingChanges) {
        if (previousBinding === nextBinding || !specifications[previousBinding]) continue
        if (!specifications[nextBinding]) specifications[nextBinding] = { ...specifications[previousBinding] }
        delete specifications[previousBinding]
      }
      const inherited =
        specifications[result.targetFamily] ??
        result.sourceFamilies.map((family) => specifications[family]).find(Boolean)
      if (inherited && !specifications[result.targetFamily]) {
        specifications[result.targetFamily] = { ...inherited }
      }
      if (request.kind !== 'split') {
        for (const family of result.sourceFamilies) {
          if (family !== result.targetFamily) delete specifications[family]
        }
      }
      this.#storeActiveCircuitSpecifications(specifications)
      cadleShell.project = this.#project
      void this.#persistProjectMetadata()
    }
    this.#pushHistory()
    this.#render()
    const action = request.kind === 'replace' ? uiText('Replaced', 'Vervangen') : request.kind === 'combine' ? uiText('Combined', 'Samengevoegd') : uiText('Split', 'Gesplitst')
    globalThis.alert(
      `${action} ${result.changedShapeCount} objects into circuit ${result.targetFamily}. Regenerate the one-wire diagram to apply the change.`
    )
  }

  #onNativeObjectDelete = () => {
    if (this.#document.selectedId === PROJECT_LOGO_SHAPE_ID && this.#project) {
      this.#project.logoUrl = undefined
      this.#project.logoColor = undefined
      this.#project.logoScale = 1
      this.#project.logoX = undefined
      this.#project.logoY = undefined
      this.#document.selectedId = null
      this.#document.selectedIds = new Set()
      cadleShell.project = this.#project
      void this.#persistProjectMetadata()
      this.#render()
      return
    }
    this.#deleteNativeSelection()
  }

  #onConvertSelectionToRoom = () => {
    const ids = this.#selectedShapeIds()
    const walls = ids
      .map((id) => this.#shapeById(id))
      .filter((shape): shape is LineShape => Boolean(shape && shape.kind === 'wall'))
    if (walls.length !== ids.length) return
    const converted = convertWallsToRoom(walls, nextShapeId)
    if (!converted) return
    const updates = new Map(converted.map((wall) => [wall.id, wall]))
    this.#document.shapes = this.#document.shapes.map((shape) => updates.get(shape.id) ?? shape)
    this.#pushHistory()
    this.#render()
  }

  #onNativeObjectFlipSide = () => {
    const shape = this.#shapeById(this.#document.selectedId)
    if (!shape || (shape.kind !== 'door' && shape.kind !== 'gate')) return
    const updated: LineShape = { ...shape, flipSide: !shape.flipSide }
    this.#setShape(updated)
    this.#pushHistory()
    this.#render()
  }

  async #initialize() {
    const previousPage = this.#pageKey
    await this.#restore()
    if (!this.readOnly && (previousPage !== this.#pageKey || !drawingToolAllowed(this.#drawingContext(), this.#tools.current))) {
      this.#activateTool('select')
    }
    this.#document.history.reset()
    this.#draft = null
    this.#drag = null
    this.#document.selectedId = null
    this.#document.selectedIds = new Set()

    if (this.#documentSizeMigrated) {
      this.#documentSizeMigrated = false
      await this.#persist()
    }
    this.#pushHistory(false)
    this.#render()
    await this.#syncWorldSizeSettled()
    this.#autoCenterView()
    this.#render()
  }

  async #syncWorldSizeSettled(maxFrames = 8): Promise<void> {
    const initialPanel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    if (initialPanel) {
      const initialRect = initialPanel.getBoundingClientRect()
      if (Math.round(initialRect.width) > 32 && Math.round(initialRect.height) > 32) {
        this.#syncWorldSize()
        return
      }
    }

    let previousWidth = -1
    let previousHeight = -1
    let stableFrames = 0

    for (let index = 0; index < maxFrames; index += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
      if (!panel) continue
      const rect = panel.getBoundingClientRect()
      const width = Math.max(1, Math.round(rect.width))
      const height = Math.max(1, Math.round(rect.height))

      if (width === previousWidth && height === previousHeight) stableFrames += 1
      else stableFrames = 0

      previousWidth = width
      previousHeight = height

      if (stableFrames >= 1) break
    }

    this.#syncWorldSize()
  }

  #startInitialize() {
    this.#initializePromise = this.#initialize()
  }

  async waitForPageReady(pageKey: string): Promise<boolean> {
    await this.#initializePromise
    return this.#pageKey === pageKey
  }

  async loadReadOnlyPage(projectKey: string, pageKey: string): Promise<void> {
    if (!this.readOnly) return
    this.setAttribute('project-key', projectKey)
    this.setAttribute('page-key', pageKey)
    this.#startInitialize()
    await this.#initializePromise
  }

  async flushPendingSave(): Promise<void> {
    await this.#persistence.flush()
  }

  async flushPendingCircuitUpdates(): Promise<void> {
    await this.#circuitUpdatePromise
  }

  #retryPendingSave = async () => {
    try {
      await this.#persistence.retry()
      const { params } = parseHash(window.location.hash)
      if (params.page !== this.#pageKey || params.project !== this.#projectKey) this.#startInitialize()
    } catch (error) {
      console.error(uiText('Failed to save the project again.', 'Project opnieuw opslaan mislukt.'), error)
    }
  }

  #downloadUnsavedProject = () => {
    if (!this.#project || !this.#pageKey || !this.#projectKey) return
    const project = structuredClone(this.#project)
    project.pages[this.#pageKey].schema = { version: 'native-svg-1', objects: [
      { kind: 'cadle-native-svg-document', payload: this.#nativeDocumentState() }
    ] }
    this.#download(`${project.name}-herstel.json`, JSON.stringify({ ...project, projectKey: this.#projectKey }), 'application/json')
  }

  #publishRecoveryPoints(): void {
    if (this.readOnly) return
    this.dispatchEvent(new CustomEvent('canvas-history-updated', { bubbles: true, composed: true, detail: {
      entries: (this.#project?.recovery ?? []).map(({ id, label, timestamp }) => ({ id, label, timestamp }))
    } }))
  }

  async createRecoveryPoint(label = 'Handmatig herstelpunt'): Promise<void> {
    if (this.readOnly) throw new Error(uiText('Read-only projects cannot be edited.', 'Een alleen-lezen project kan niet worden gewijzigd.'))
    const projectKey = this.#projectKey
    const pageKey = this.#pageKey
    if (!projectKey || !pageKey) throw new Error(uiText('Open a project first.', 'Open eerst een project.'))
    await this.flushPendingCircuitUpdates()
    await this.flushPendingSave()
    const project = cadleShell.project
    if (this.#projectKey !== projectKey || this.#pageKey !== pageKey || cadleShell.projectKey !== projectKey || !project) {
      throw new Error(uiText('The active page changed. Create a new restore point on the desired page.', 'De actieve pagina is gewijzigd. Maak het herstelpunt opnieuw op het gewenste blad.'))
    }
    this.#project = project
    this.#persist()
    await this.flushPendingSave()
    if (!this.#project || !this.#pageKey) throw new Error(uiText('Open a project first.', 'Open eerst een project.'))
    this.#project.recovery = projectWithRecoveryPoint(this.#project, this.#pageKey, label).recovery
    await this.#persistProjectMetadata()
    await this.flushPendingSave()
    this.#publishRecoveryPoints()
  }

  async restoreRecoveryPoint(id: string): Promise<UUID> {
    if (this.readOnly) throw new Error(uiText('Read-only projects cannot be edited.', 'Een alleen-lezen project kan niet worden gewijzigd.'))
    if (!this.#project || !this.#projectKey) throw new Error(uiText('Open a project first.', 'Open eerst een project.'))
    if (this.#restoringProject) throw new Error(uiText('Project restoration is already in progress.', 'Het project wordt al hersteld.'))
    this.#restoringProject = true
    const wasInert = cadleShell.inert
    cadleShell.inert = true
    try {
      const restored = projectFromRecoveryPoint(this.#project, id)
      await this.createRecoveryPoint('Vóór herstel')
      restored.project.recovery = this.#project.recovery
      // A deliberate restore is the new baseline, not an instruction to immediately sync it away.
      restored.project.oneWireSyncBaseline = await oneWireSourceFingerprint(restored.project)
      const projectKey = this.#projectKey
      await this.#persistence.enqueue(async () => {
        await projectStore.put(projectKey, restored.project.name)
        await setProjectData(projectKey, restored.project)
      })
      await this.flushPendingSave()
      this.#project = restored.project
      this.#pageKey = restored.pageKey
      cadleShell.project = restored.project
      const state = nativeStateForProjectPage(restored.project, restored.pageKey)
      this.#document.history.reset()
      if (state) this.#applyPersistedState(state, false)
      else this.#resetPageState()
      this.#pushHistory(false)
      this.#autoCenterView()
      this.#render()
      this.#publishRecoveryPoints()
      return restored.pageKey
    } finally {
      this.#restoringProject = false
      cadleShell.inert = wasInert
    }
  }

  #onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (this.#persistence.state.status !== 'saving' && this.#persistence.state.status !== 'error') return
    event.preventDefault()
    event.returnValue = ''
  }

  #persist() {
    if (this.readOnly) return
    const payload = structuredClone(this.#nativeDocumentState())

    if (!this.#projectKey || !this.#pageKey) return
    const projectKey = this.#projectKey
    const pageKey = this.#pageKey
    const page = this.#project?.pages[pageKey]
    if (page) {
      page.schema = {
        version: 'native-svg-1',
        objects: [{ kind: 'cadle-native-svg-document', payload }]
      }
    }

    void this.#persistence.enqueue(() => saveNativeState(projectKey, pageKey, payload))
  }

  /** A multi-page edit is one persisted project revision. Do not separately
   * save the active page first: a failed second write would split its geometry
   * from the generated schedule (or one-wire continuation sheets). */
  async #persistDocumentWithMetadata() {
    if (this.readOnly || !this.#project || !this.#projectKey || !this.#pageKey) return
    const page = this.#project.pages[this.#pageKey]
    if (!page) return
    page.schema = { version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document', payload: structuredClone(this.#nativeDocumentState()) }] }
    cadleShell.project = this.#project
    await this.#persistProjectMetadata()
  }

  async #persistProjectMetadata() {
    if (!this.#projectKey || !this.#project) return
    const projectKey = this.#projectKey
    const project = structuredClone(this.#project)
    await this.#persistence.enqueue(() => setProjectData(projectKey, project))
  }

  async #restore() {
    await this.flushPendingCircuitUpdates()
    await this.flushPendingSave()
    const loaded = await loadNativeState({
      ...(this.projectKeyOverride ? { projectKey: this.projectKeyOverride as UUID } : {}),
      ...(this.pageKeyOverride ? { pageKey: this.pageKeyOverride as UUID } : {})
    })
    if (!loaded) {
      this.#projectKey = '' as UUID
      this.#pageKey = '' as UUID
      this.#project = {} as Project
      const shell = globalThis as unknown as { cadleShell?: { project?: Project | null; projectName?: string } }
      if (shell.cadleShell) {
        shell.cadleShell.project = null as unknown as Project
        shell.cadleShell.projectName = ''
      }
      this.#resetPageState()
      return
    }

    this.#projectKey = loaded.projectKey
    this.#pageKey = loaded.pageKey
    const shell = globalThis as unknown as { cadleShell?: { project?: Project | null } }
    this.#project = loaded.project
    if (shell.cadleShell && !this.readOnly) shell.cadleShell.project = loaded.project

    if (!this.readOnly) await this.#syncOneWirePagesOnProjectLoad()

    const restoredState = nativeStateForProjectPage(this.#project, this.#pageKey)
    if (restoredState) {
      this.#applyPersistedState(restoredState, false, true)
      this.#publishRecoveryPoints()
      return
    }

    this.#resetPageState()
    this.#publishRecoveryPoints()
  }

  async #syncOneWirePagesOnProjectLoad(): Promise<void> {
    if (!this.#projectKey || !this.#project) return
    if (await revalidateOneWireRecoveryBaseline(this.#project)) return
    const requestedPageKey = this.#pageKey
    const before = structuredClone(this.#project)
    let changed = false
    try {
      changed = migrateOneWireProjectPages(this.#project, this.#oneWireController.layoutVersion, (state, pageKey) => {
        const hasLinkedSources = linkedGroundplanPageKeys(this.#project!, pageKey).length > 0
        this.#pageKey = pageKey
        this.#documentSizeMigrated = false
        if (!this.#applyPersistedState(state, false)) return null
        const buildingPageKey = this.#buildingSettingsPageKey()
        const buildingPage = buildingPageKey ? this.#project?.pages[buildingPageKey] : undefined
        const pageAnalysis = this.#oneWireController.analyze(
          hasLinkedSources ? this.#groundplanShapePool(false, buildingPageKey ?? pageKey) : [],
          buildingPage?.electricalProfile ?? this.#project.electricalProfile,
          buildingPage?.circuitSpecifications ?? this.#project.circuitSpecifications
        )
        // Geometry repair is safe for independent drawings too. Only refresh
        // generated devices against a floor plan when that installation is linked.
        const refreshed = hasLinkedSources ? migrateOneWireCircuitGeometry(this.#document.shapes, {
          nextShapeId,
          oneWireComponentSymbol: (kind) => this.#oneWireComponentSymbol(kind),
          oneWireSymbolScale: (path, kind) => this.#oneWireSymbolScale(path, kind),
          symbolContentBounds,
          branchStroke: '#000000',
          minimumRowY: this.#safeAreaRect().y,
          resolveSource: this.#oneWireSourceResolver(pageAnalysis)
        }) : this.#document.shapes
        let synced = placeOneWireCountLabels(placeOneWireFamilyLabels(removeRedundantRailAttachments(repairGeneratedOneWireContacts(refreshed))))
        const emptyFamilies = new Set(synced.flatMap((shape) =>
          shape.sourceLink?.role === 'breaker' && shape.generationKey ? [shape.sourceLink.id] : []))
        const repairedEmptyFamilies = new Set<string>()
        for (const family of emptyFamilies) {
          const result = spaceOneWireCircuitAnnotations(synced, family, { emptyOnly: true })
          synced = result.shapes
          if (result.changed) repairedEmptyFamilies.add(family)
        }
        const sourceChanged = this.#documentSizeMigrated || synced.length !== this.#document.shapes.length ||
          synced.some((shape, index) => shape !== this.#document.shapes[index])
        if (sourceChanged) {
          const previousById = new Map(this.#document.shapes.map((shape) => [shape.id, shape]))
          const changedFamilies = new Set([...repairedEmptyFamilies, ...synced.flatMap((shape) =>
            shape.sourceLink?.role === 'breaker' && previousById.get(shape.id) !== shape ? [shape.sourceLink.id] : [])])
          this.#document.shapes = synced
          for (const family of hasLinkedSources ? changedFamilies : repairedEmptyFamilies) {
            const group = this.#oneWireGroupOnPage(family, pageAnalysis)
            if (!group && circuitGroupsByBoard(pageAnalysis.groups.filter((entry) => entry.family === family)).length > 1) continue
            const specifications = buildingPage?.circuitSpecifications ?? this.#project.circuitSpecifications
            this.#document.shapes = applyOneWireCircuitPresentation({
              shapes: this.#document.shapes,
              circuitKey: family,
              stored: group?.circuitKey ? specifications?.[group.circuitKey] : specifications?.[family],
              groupSpecification: group?.specification,
              profile: buildingPage?.electricalProfile ?? this.#project.electricalProfile
            }).shapes
          }
        }
        return sourceChanged ? this.#nativeDocumentState() : null
      }, () => true)
    } finally {
      this.#pageKey = requestedPageKey
      this.#documentSizeMigrated = false
    }

    if (changed) {
      this.#project.recovery = projectWithRecoveryPoint(before, requestedPageKey, 'Vóór synchronisatie eendraads').recovery
      const project = structuredClone(this.#project)
      await this.#persistence.enqueue(() => setProjectData(this.#projectKey!, project))
      await this.flushPendingSave()
    }
  }

  #onHashChange = () => {
    if (!this.#connected) return
    const { route } = parseHash(window.location.hash)
    if (route !== 'editor/model') return
    this.#startInitialize()
  }

  #oneWireGroupOnPage(family: string, analysis: CircuitAnalysis): CircuitGroup | undefined {
    const groups = circuitGroupsByBoard(analysis.groups.filter((group) => group.family === family))
    if (groups.length <= 1) return groups[0]?.[0]
    const shapes = this.#document.shapes
    const boards = new Set(shapes.filter((shape) => shape.sourceLink?.role === 'breaker' && shape.sourceLink.id === family)
      .map((shape) => oneWireBoardIdForShape(shape, shapes)).filter(Boolean))
    return boards.size === 1 ? groups.find(([group]) => boards.has(group.specification.boardId ?? 'main'))?.[0] : undefined
  }

  #oneWireSourceResolver(analysis = this.analyzeBindings()) {
    const familyGroups = circuitGroupsByBoard(analysis.groups)
    const families = new Map(familyGroups.map((groups) => [
      boardCircuitKey(groups[0].specification.boardId ?? 'main', groups[0].family),
      this.#groundplanComponentsForFamily(groups[0].family, { groups })
    ]))
    for (const family of analysis.families) {
      const groups = familyGroups.filter(([group]) => group.family === family)
      if (groups.length === 1) families.set(family, this.#groundplanComponentsForFamily(family, { groups: groups[0] }))
    }
    const rootKey = oneWireInstallationRootKey(this.#project, this.#pageKey)
    const pages = Object.entries(this.#project.pages).flatMap(([key, page]) => {
      if (page.pageType !== 'onewire' || oneWireInstallationRootKey(this.#project, key) !== rootKey) return []
      const shapes = key === this.#pageKey
        ? this.#document.shapes : nativeStateForProjectPage(this.#project, key as UUID)?.shapes
      return shapes ? [{ key, shapes }] : []
    })
    return createOneWireSourceResolver(families, pages, this.#pageKey)
  }

  #applyPersistedState(parsed: Partial<NativeDocumentState>, migrateLayout = true, persistScheduleMigration = migrateLayout): boolean {
    let migrationComplete = true
    let dimensionsChanged = false
    this.#resetPageState()
    if (isPoint(parsed.legendPosition)) this.#legendPosition = { ...parsed.legendPosition }
    if (Array.isArray(parsed.shapes)) this.#document.shapes = sanitizeShapes(parsed.shapes, this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan' ? 'groundplan' : 'onewire')
    this.#rebindAllOpeningsToWalls()
    if (parsed.paperPreset && parsed.paperPreset in PAPER_PRESETS) {
      this.#paperPreset = parsed.paperPreset
    }
    if (typeof parsed.printMargin === 'number' && Number.isFinite(parsed.printMargin) && parsed.printMargin >= 0) {
      this.#printMargin = Math.max(DEFAULT_PRINT_MARGIN_MM, Math.min(50, parsed.printMargin))
    }
    const pageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    if (pageType === 'onewire') {
      const profile = this.#activeElectricalProfile()
      const protections = this.#document.shapes.map(shape =>
        shape.kind === 'symbol' && !shape.generationKey ? withDifferentialDefaults(shape, profile) : shape)
      const migrated = migrateOneWireCableLabels(migrateOneWireBreakerPhaseLabels(protections),
        this.#activeCircuitSpecifications())
      if (migrated.some((shape, index) => shape !== this.#document.shapes[index])) {
        this.#document.shapes = migrated
        this.#documentSizeMigrated = true
      }
    }
    const hasPlanScale = pageType === 'groundplan' && isDrawingScale(parsed.drawingScale)
    const target = paperWorldSize(this.#paperPreset)
    const previousWidth =
      typeof parsed.worldWidth === 'number' && parsed.worldWidth > 0 ? parsed.worldWidth : target.width
    const previousHeight =
      typeof parsed.worldHeight === 'number' && parsed.worldHeight > 0 ? parsed.worldHeight : target.height
    if (migrateLayout && (Math.abs(previousWidth - target.width) > 1 || Math.abs(previousHeight - target.height) > 1)) {
      const scale = hasPlanScale ? 1 : Math.min(target.width / previousWidth, target.height / previousHeight)
      const offsetX = (target.width - previousWidth * scale) / 2
      const offsetY = (target.height - previousHeight * scale) / 2
      this.#document.shapes = scaleShapesBetweenPages(this.#document.shapes, scale, offsetX, offsetY)
      dimensionsChanged = true
      this.#documentSizeMigrated = true
    }
    // Legacy viewport extents must not shrink the physical sheet or put its title block over the drawing.
    this.#worldWidth = target.width
    this.#worldHeight = target.height
    if (pageType === 'onewire') {
      const descriptions = placeOneWireCircuitDescriptions(this.#document.shapes, this.#safeAreaRect())
      if (descriptions.some((shape, index) => shape !== this.#document.shapes[index])) {
        this.#document.shapes = descriptions
        this.#documentSizeMigrated = true
      }
    }
    const table = this.#document.shapes[0]
    if (this.#project?.pages?.[this.#pageKey]?.heatingScheduleOf &&
        this.#document.shapes.length === 1 && table?.kind === 'rect' && table.heating?.automatic &&
        table.heating.kind === 'table' && table.start.x === 80 && table.start.y === 80 &&
        table.end.x - table.start.x === 1320) {
      const fitted = fitHeatingSchedulePage(table, this.#safeAreaRect())
      if (fitted !== table) {
        this.#document.shapes = [fitted]
        if (persistScheduleMigration) this.#documentSizeMigrated = true
      }
    }
    this.#drawingScale = pageType === 'groundplan'
      ? isDrawingScale(parsed.drawingScale) ? parsed.drawingScale : DEFAULT_DRAWING_SCALE
      : null
    if (this.#drawingScale) this.#document.shapes = this.#document.shapes.map((shape) =>
      shape.heating ? { ...shape, heating: { ...shape.heating, drawingScale: this.#drawingScale! } } : shape)
    const oneWireLayoutVersion = parsed.oneWireLayoutVersion ?? 0
    if (migrateLayout && pageType === 'onewire' && (oneWireLayoutVersion < this.#oneWireController.layoutVersion || dimensionsChanged)) {
      this.#document.shapes = migrateOneWireCircuitGeometry(this.#document.shapes, {
        nextShapeId,
        oneWireComponentSymbol: (kind) => this.#oneWireComponentSymbol(kind),
        oneWireSymbolScale: (path, kind) => this.#oneWireSymbolScale(path, kind),
        symbolContentBounds,
        branchStroke: '#000000',
        minimumRowY: this.#safeAreaRect().y
      })
      const families = new Set(
        this.#document.shapes.flatMap((shape) => (shape.sourceLink?.role === 'breaker' ? [shape.sourceLink.id] : []))
      )
      const analysis = this.analyzeBindings()
      for (const family of families) {
        const stored = this.#activeCircuitSpecifications()?.[family]
        const groupSpecification = this.#oneWireGroupOnPage(family, analysis)?.specification
        if (!stored && !groupSpecification) continue
        this.#document.shapes = applyOneWireCircuitPresentation({
          shapes: this.#document.shapes,
          circuitKey: family,
          stored,
          groupSpecification,
          profile: this.#activeElectricalProfile()
        }).shapes
      }
      const hasOneWireShapes = this.#document.shapes.some((shape) => shape.groupId?.startsWith('onewire-'))
      const hasCircuitLayout =
        this.#document.shapes.some((shape) => shape.kind === 'line' && this.#isKamrailShape(shape)) &&
        this.#document.shapes.some(
          (shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'breaker' && Boolean(shape.generationKey)
        )
      let migrated = this.#rebuildExistingOneWireTopology()
      if (!migrated && hasCircuitLayout) {
        this.#compactExistingOneWireRail()
        migrated = true
      }
      this.#layoutOneWireLabels(true)
      this.#document.shapes = alignOneWireContent(this.#document.shapes, this.#safeAreaRect()).shapes
      migrationComplete = migrated || !hasOneWireShapes
      if (migrationComplete) this.#documentSizeMigrated = true
    }
    if (migrateLayout && !hasPlanScale && parsed.version !== 2 && pageType !== 'onewire' && pageType !== 'circuit-schedule') {
      const paper = PAPER_PRESETS[this.#paperPreset]
      const fitted = fitLegacyGroundPlanToPrintArea(this.#document.shapes, {
        width: this.#worldWidth,
        height: this.#worldHeight,
        widthMm: paper.widthMm,
        heightMm: paper.heightMm,
        marginMm: this.#printMargin
      })
      if (fitted.changed) {
        this.#document.shapes = fitted.shapes
        this.#documentSizeMigrated = true
      }
    }
    if (migrateLayout && !hasPlanScale && parsed.paperLayoutVersion !== 1 && pageType !== 'onewire') {
      const fitted = fitShapesToContentArea(this.#document.shapes, this.#safeAreaRect())
      this.#document.shapes = fitted.shapes
      this.#documentSizeMigrated = true
    }
    if (migrateLayout && pageType === 'onewire') {
      const withoutReferences = this.#document.shapes.filter((shape) =>
        shape.locked || (!shape.sourceLink?.role.startsWith('sheet-reference:') && shape.sourceLink?.role !== 'overflow-reference'))
      const removedReferences = withoutReferences.length !== this.#document.shapes.length
      const incomingCable = placeOneWireIncomingCable(withoutReferences)
      let migratedShapes = removedReferences
        ? alignOneWireContent(incomingCable.shapes, this.#safeAreaRect()).shapes : incomingCable.shapes
      const withDifferentialWires = this.#ensureManualDifferentialWires(alignLegacyRailProtections(migratedShapes))
      const addedDifferentialWires = withDifferentialWires !== migratedShapes
      if (removedReferences || incomingCable.changed || addedDifferentialWires) {
        this.#document.shapes = withDifferentialWires
        this.#documentSizeMigrated = true
      }
    }
    if (pageType === 'onewire') {
      // A restored page can skip project sync or already have the current layout version.
      const repaired = applyLegacySolarDcDefaults(repairRoundedDeviceContacts(this.#document.shapes))
      if (repaired.some((shape, index) => shape !== this.#document.shapes[index])) {
        this.#document.shapes = repaired
        this.#documentSizeMigrated = true
      }
    }
    return migrationComplete
  }

  #resetPageState() {
    this.#stagePointerId = null
    this.#pointerSnapshot = null
    this.#waterTool = null
    this.#feedPoints = null
    this.#waterResult = undefined
    this.#waterExtra = 0
    this.#roomLabelJob++
    this.#roomLabelBusy = false
    this.#roomLabelError = null
    this.#highlightedHeatingCircuit = null
    this.#showHeatingCoverage = false
    this.#cancelHeatingCalculation()
    this.#automaticHeatingDiagnostic = null
    this.#heatingDiagnosticRoom = null
    this.#automaticHeatingError = null
    this.#automaticHeatingNotice = null
    this.#automaticHeatingRetry = null
    this.#automaticHeatingSettings = null
    this.#automaticHeatingBusy = false
    this.#heatingPipePoints = []
    this.#heatingPipeReplacement = null
    this.#heatingPipeHover = null
    this.#stairRoutePoints = []
    this.#stairRouteHover = null
    this.#stairRouteError = null
    this.#document.shapes = []
    this.#document.selectedId = null
    this.#document.selectedIds = new Set()
    this.#draft = null
    this.#drag = null
    this.#bandStart = null
    this.#bandEnd = null
    this.#wallChain = null
    this.#chainPreviewEnd = null
    this.#snapTarget = null
    this.#snapIndicatorKind = 'wall'
    this.#symbolPreviewPoint = null
    this.#symbolPlacement = null
    this.#worldWidth = DEFAULT_WORLD_WIDTH
    this.#worldHeight = DEFAULT_WORLD_HEIGHT
    this.#paperPreset = 'a4-landscape'
    this.#legendPosition = undefined
    this.#legendDrag = undefined
    this.#drawingScale = DEFAULT_DRAWING_SCALE
    this.#printMargin = DEFAULT_PRINT_MARGIN_MM
    this.#oneWireAnchor = null
    this.#oneWireLastPoint = null
    this.#oneWireBusBarId = null
  }

  #redistributeOverflow(reconcileChildren = false) {
    if (!this.#project || !this.#pageKey || this.#project.pages[this.#pageKey]?.pageType !== 'onewire') return
    const source = this.#project.pages[this.#pageKey]
    const layout = paginateOneWireCircuits(this.#document.shapes.filter((shape) => shape.sourceLink?.role !== 'overflow-reference'), this.#safeAreaRect(), nextShapeId)
    if (!layout.fits) return
    const previousChildren = Object.entries(this.#project.pages)
      .filter(([, page]) => page.oneWireOverflowOf === this.#pageKey && !page.oneWireInstallationOf &&
        page.oneWireContinuationIndex === undefined && !/^One-wire diagram \d+$/.test(page.name))
      .sort(([, left], [, right]) => (left.order ?? 0) - (right.order ?? 0))
    if (!layout.changed && (!reconcileChildren || !previousChildren.length)) return
    if (!layout.changed) {
      previousChildren.forEach(([key]) => delete this.#project!.pages[key as UUID])
      cadleShell.project = this.#project
      void this.#persistProjectMetadata()
      return
    }
    const lowOrder = Math.max(source.order ?? 0, ...previousChildren.map(([, page]) => page.order ?? 0))
    const highOrder = Math.min(...Object.values(this.#project.pages).flatMap((page) =>
      typeof page.order === 'number' && page.order > lowOrder ? [page.order] : []), lowOrder + 1)
    const state = this.#nativeDocumentState()
    const keys = [this.#pageKey]
    for (let index = 1; index < layout.pages.length; index++) {
      const key = (reconcileChildren ? previousChildren[index - 1]?.[0] : undefined) as UUID | undefined ?? nextShapeId() as UUID
      keys.push(key)
      this.#project.pages[key] ??= {
        name: `${source.name} · vervolg ${reconcileChildren ? index : previousChildren.length + index}`,
        creationTime: Date.now(),
        pageType: 'onewire',
        oneWireOverflowOf: this.#pageKey,
        ...(typeof source.order === 'number' ? { order: lowOrder + (highOrder - lowOrder) * index / layout.pages.length } : {}),
        schema: { version: 'native-svg-1', objects: [] }
      }
      this.#project.pages[key].name = `${source.name} · vervolg ${reconcileChildren ? index : previousChildren.length + index}`
    }
    if (reconcileChildren) {
      previousChildren.slice(layout.pages.length - 1).forEach(([key]) => delete this.#project!.pages[key as UUID])
    }
    for (const [index, key] of keys.entries()) {
      const shapes = layout.pages[index]
      const centered = alignOneWireContent(shapes, this.#safeAreaRect()).shapes
      this.#project.pages[key].schema = { version: 'native-svg-1', objects: [
        { kind: 'cadle-native-svg-document', payload: { ...state, shapes: centered, selectedId: null } }
      ] }
      if (!index) this.#document.shapes = centered
    }
    this.#document.retainExistingSelection()
    cadleShell.project = this.#project
    void this.#persistProjectMetadata()
  }

  #pushHistory(persist = true, replaceCurrent = false) {
    this.#waterResult = undefined
    if (this.#project?.pages?.[this.#pageKey]?.pageType === 'onewire') {
      this.#document.shapes = placeOneWireCountLabels(placeOneWireFamilyLabels(this.#document.shapes))
    }
    this.#document.history.push(
      {
        shapes: this.#document.shapes,
        drawingScale: this.#drawingScale,
        legendPosition: this.#legendPosition,
        selectedId: this.#document.selectedId,
        worldWidth: this.#worldWidth,
        worldHeight: this.#worldHeight,
        ...(this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan' ? {
          heatingSchedulePages: Object.fromEntries(Object.entries(this.#project.pages).filter(([, page]) => page.heatingScheduleOf === this.#pageKey))
        } : {}),
        ...(this.#project?.pages?.[this.#pageKey]?.pageType === 'onewire' ? {
          circuitSpecifications: this.#activeCircuitSpecifications() ?? {},
          overflowPages: Object.fromEntries(Object.entries(this.#project.pages).filter(([, page]) => page.oneWireOverflowOf === this.#pageKey))
        } : {})
      },
      replaceCurrent
    )
    if (persist) this.#persist()
  }

  #restoreSnapshot(snapshot: Snapshot) {
    this.#waterResult = undefined
    this.#legendPosition = snapshot.legendPosition
    this.#drawingScale = snapshot.drawingScale ?? null
    this.#document.shapes = cloneShapes(snapshot.shapes)
    this.#rebindAllOpeningsToWalls()
    this.#document.selectedId = snapshot.selectedId
    this.#worldWidth = snapshot.worldWidth
    this.#worldHeight = snapshot.worldHeight
    let metadataChanged = false
    if (snapshot.circuitSpecifications && this.#project) {
      this.#storeActiveCircuitSpecifications(structuredClone(snapshot.circuitSpecifications))
      metadataChanged = true
    }
    if (snapshot.overflowPages && this.#project) {
      for (const [key, page] of Object.entries(this.#project.pages)) {
        if (page.oneWireOverflowOf === this.#pageKey) delete this.#project.pages[key]
      }
      Object.assign(this.#project.pages, structuredClone(snapshot.overflowPages))
      metadataChanged = true
    }
    if (snapshot.heatingSchedulePages && this.#project && (Object.keys(snapshot.heatingSchedulePages).length ||
      Object.values(this.#project.pages).some(page => page.heatingScheduleOf === this.#pageKey))) {
      this.#document.selectedIds = this.#document.selectedId ? this.#expandSelectionWithGroup(this.#document.selectedId) : new Set()
      for (const [key, page] of Object.entries(this.#project.pages)) if (page.heatingScheduleOf === this.#pageKey) delete this.#project.pages[key]
      Object.assign(this.#project.pages, structuredClone(snapshot.heatingSchedulePages))
      metadataChanged = true
    }
    this.#draft = null
    this.#drag = null
    if (metadataChanged) void this.#persistDocumentWithMetadata()
    else this.#persist()
    this.#render()
  }

  #bindResizeObserver() {
    if (this.#resizeObserver) return
    this.#resizeObserver = new ResizeObserver(() => {
      this.#syncWorldSize()
    })
    this.#resizeObserver.observe(this)
    requestAnimationFrame(() => {
      const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
      if (!panel || !this.#resizeObserver) return
      this.#resizeObserver.observe(panel)
      this.#syncWorldSize()
    })
  }

  #syncWorldSize() {
    const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    if (!panel) return
    const rect = panel.getBoundingClientRect()
    const nextSize = { width: rect.width, height: rect.height }
    if (this.#panelSize?.width === nextSize.width && this.#panelSize.height === nextSize.height) return
    if (this.#panelSize) this.#viewport.preserveCenter(this.#panelSize, nextSize)
    this.#panelSize = nextSize
    this.#renderPreviewOnly()
  }

  #undo() {
    const snapshot = this.#document.history.undo()
    if (snapshot) this.#restoreSnapshot(snapshot)
  }

  #redo() {
    const snapshot = this.#document.history.redo()
    if (snapshot) this.#restoreSnapshot(snapshot)
  }

  #gridSize(): number {
    return this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan' && this.#drawingScale
      ? drawingUnitsForMetres(0.1, this.#drawingScale) : GRID_SIZE
  }

  #planExceedsPage(): boolean {
    if (this.#project?.pages?.[this.#pageKey]?.pageType !== 'groundplan') return false
    const area = this.#safeAreaRect()
    return this.#document.shapes.filter((shape) => !shape.hidden).some((shape) => {
      const box = shapeBounds(shape)
      return box.x < area.x || box.y < area.y || box.x + box.width > area.x + area.width || box.y + box.height > area.y + area.height
    })
  }

  #snapPoint(point: Point): Point {
    if (!this.#snap) return point
    return {
      x: Math.round(point.x / this.#gridSize()) * this.#gridSize(),
      y: Math.round(point.y / this.#gridSize()) * this.#gridSize()
    }
  }

  #pointFromEvent(event: PointerEvent): Point | null {
    const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    if (!panel) return null
    const rect = panel.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    // Convert screen → world via our explicit pan/zoom transform
    const screenX = event.clientX - rect.left
    const screenY = event.clientY - rect.top
    const worldPt = this.#viewport.screenToWorld({ x: screenX, y: screenY })
    return {
      x: Math.max(0, Math.min(this.#worldWidth, worldPt.x)),
      y: Math.max(0, Math.min(this.#worldHeight, worldPt.y))
    }
  }

  // ── Zoom & pan helpers ────────────────────────────────────────────────────

  // Zoom centred on a screen-space point (px, py are relative to the panel element).
  #zoomAt(px: number, py: number, factor: number) {
    if (!this.#viewport.zoomAt({ x: px, y: py }, factor)) return
    this.#publishNativeControlsState()
    this.#renderPreviewOnly()
  }

  #zoomFromCenter = (factor: number) => {
    const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    if (!panel) return
    const rect = panel.getBoundingClientRect()
    this.#zoomAt(rect.width / 2, rect.height / 2, factor)
  }

  #zoomIn = () => this.#zoomFromCenter(1.2)

  #zoomOut = () => this.#zoomFromCenter(1 / 1.2)

  #fitViewport = () => {
    this.#fitPageView()
    this.#publishNativeControlsState()
    this.#renderPreviewOnly()
  }

  #focusSelection() {
    const center = this.#selectionCenter()
    const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    if (!center || !panel) return
    const rect = panel.getBoundingClientRect()
    const { zoom } = this.#viewport.state
    this.#viewport.setPan(rect.width / 2 - center.x * zoom, rect.height / 2 - center.y * zoom)
    this.#render()
  }

  focusBinding(bindingId: string): boolean {
    const normalizedBindingId = bindingId.trim().toUpperCase()
    if (!normalizedBindingId) return false
    const match = this.#document.shapes.find((shape) => {
      const shapeBindingId = shape.bindingId?.trim().toUpperCase()
      const sourceBindingId = shape.sourceLink?.id?.trim().toUpperCase()
      return shapeBindingId === normalizedBindingId || sourceBindingId === normalizedBindingId
    })
    return match ? this.focusElectricalShape(match.id) : false
  }

  focusElectricalShape(shapeId: string): boolean {
    const match = this.#document.shapes.find((shape) => shape.id === shapeId && !shape.hidden)
    if (!match) return false
    this.#document.selectedId = match.id
    this.#document.selectedIds = new Set([match.id])
    this.#focusSelection()
    return true
  }

  #autoCenterView() {
    this.#fitPageView()
  }

  #fitPageView() {
    const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    if (!panel) return

    const rect = panel.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    this.#viewport.fit(
      { width: rect.width, height: rect.height },
      { width: this.#worldWidth, height: this.#worldHeight }
    )
  }

  #onWheel = (event: WheelEvent) => {
    const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    if (!panel) return
    // Only handle wheel events that target the drawing stage area
    const stage = this.shadowRoot?.querySelector('.stage')
    if (!stage || !event.composedPath().includes(stage)) return

    event.preventDefault()

    const rect = panel.getBoundingClientRect()
    const px = event.clientX - rect.left
    const py = event.clientY - rect.top

    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      if (this.#selectedShapeIds().length) {
        const dominantDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
        const now = performance.now()
        const reuseSession =
          this.#wheelTransformSession?.mode === 'rotate' &&
          now - this.#wheelTransformSession.lastAt < WHEEL_GESTURE_IDLE_MS
        const session =
          reuseSession && this.#wheelTransformSession
            ? this.#wheelTransformSession
            : { mode: 'rotate' as const, lastAt: now, rawDegrees: 0, snappedDegrees: 0 }
        session.rawDegrees += dominantDelta * WHEEL_ROTATE_DEGREES_PER_DELTA
        const nextSnappedDegrees =
          Math.round(session.rawDegrees / WHEEL_ROTATE_SNAP_DEGREES) * WHEEL_ROTATE_SNAP_DEGREES
        const deltaDegrees = nextSnappedDegrees - session.snappedDegrees
        session.snappedDegrees = nextSnappedDegrees
        session.lastAt = now
        this.#wheelTransformSession = session
        if (deltaDegrees !== 0) {
          this.#rotateNativeSelectionBy(deltaDegrees, reuseSession)
        }
        return
      }
    }

    if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (this.#selectedShapeIds().length) {
        const factor = Math.exp(-event.deltaY * WHEEL_SCALE_PER_DELTA)
        const now = performance.now()
        const reuseSession =
          this.#wheelTransformSession?.mode === 'scale' &&
          now - this.#wheelTransformSession.lastAt < WHEEL_GESTURE_IDLE_MS
        this.#wheelTransformSession = {
          mode: 'scale',
          lastAt: now,
          rawDegrees: 0,
          snappedDegrees: 0
        }
        this.#scaleNativeSelectionBy(factor, reuseSession)
        return
      }
    }

    this.#wheelTransformSession = null

    if (event.ctrlKey || event.metaKey) {
      // Pinch-zoom on trackpad, or Ctrl+scroll
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
      this.#zoomAt(px, py, factor)
    } else {
      // Scroll/pan
      this.#viewport.panBy(-event.deltaX, -event.deltaY)
      this.#render()
    }
  }

  // ── Rubber-band select helpers ─────────────────────────────────────────────

  #shapesInBand(a: Point, b: Point): string[] {
    const minX = Math.min(a.x, b.x)
    const maxX = Math.max(a.x, b.x)
    const minY = Math.min(a.y, b.y)
    const maxY = Math.max(a.y, b.y)
    const ids: string[] = []
    for (const shape of this.#document.shapes) {
      if (shape.locked) continue
      const bounds = shapeBounds(shape)
      if (bounds.x + bounds.width >= minX && bounds.x <= maxX && bounds.y + bounds.height >= minY && bounds.y <= maxY) {
        ids.push(shape.id)
      }
    }
    return ids
  }

  // ── Space-key pan ──────────────────────────────────────────────────────────

  #onKeyUp = (event: KeyboardEvent) => {
    if (isPanKeyUp(event)) {
      this.#spaceDown = false
      if (this.#isPanning) {
        this.#isPanning = false
        this.#panStart = null
        this.#render()
      }
    }
  }

  // ── Shape lookup ───────────────────────────────────────────────────────────

  #shapeById(id: string | null): Shape | null {
    if (!id) return null
    return this.#document.shapes.find((shape) => shape?.id === id) ?? null
  }

  #pointNearSegment(point: Point, start: Point, end: Point, tolerance: number): boolean {
    const deltaX = end.x - start.x
    const deltaY = end.y - start.y
    const lengthSquared = deltaX * deltaX + deltaY * deltaY
    if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y) <= tolerance
    const position = Math.max(
      0,
      Math.min(1, ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / lengthSquared)
    )
    const projection = {
      x: start.x + position * deltaX,
      y: start.y + position * deltaY
    }
    return Math.hypot(point.x - projection.x, point.y - projection.y) <= tolerance
  }

  #isOpeningShape(shape: Shape): shape is LineShape {
    return shape.kind === 'door' || shape.kind === 'window' || shape.kind === 'gate'
  }

  #bindOpeningToWall(shape: LineShape): LineShape {
    if (!this.#isOpeningShape(shape)) return shape
    const walls = this.#document.shapes.filter((candidate): candidate is LineShape => candidate.kind === 'wall')
    return bindOpeningToNearestWall(shape, walls)
  }

  #rebindAllOpeningsToWalls() {
    if (!this.#document.shapes.length) return
    this.#document.shapes = this.#document.shapes.map((shape) => {
      if (!this.#isOpeningShape(shape)) return shape
      return this.#bindOpeningToWall(cloneShape(shape) as LineShape)
    })
  }

  #shapeIdAtPoint(point: Point): string | null {
    const logoBounds = this.#project && isProjectLogoVisible(this.#project) ? getProjectLogoBounds(this.#project) : null
    if (
      logoBounds &&
      point.x >= logoBounds.x &&
      point.x <= logoBounds.x + logoBounds.width &&
      point.y >= logoBounds.y &&
      point.y <= logoBounds.y + logoBounds.height
    ) {
      return PROJECT_LOGO_SHAPE_ID
    }
    const tolerance = Math.max(6, 12 / this.#viewport.state.zoom)
    for (let index = this.#document.shapes.length - 1; index >= 0; index -= 1) {
      const shape = this.#document.shapes[index]
      if (shape.hidden || shape.locked) continue
      if (shape.kind === 'text' && shape.generationKey && shape.sourceLink) continue
      if (
        shape.kind === 'wall' ||
        shape.kind === 'line' ||
        shape.kind === 'door' ||
        shape.kind === 'window' ||
        shape.kind === 'gate'
      ) {
        if (connectionSegments(shape).some((segment) => this.#pointNearSegment(point, segment.start, segment.end, tolerance))) return shape.id
        continue
      }

      const bounds = shapeBounds(shape)
      if (
        point.x >= bounds.x - tolerance &&
        point.x <= bounds.x + bounds.width + tolerance &&
        point.y >= bounds.y - tolerance &&
        point.y <= bounds.y + bounds.height + tolerance
      ) {
        return shape.id
      }
    }
    return null
  }

  #activateTool(tool: Tool) {
    if (!drawingToolAllowed(this.#drawingContext(), tool)) return
    this.#waterTool = null
    if (this.#pendingSolarPlacement && tool !== 'onewire') this.#pendingSolarPlacement = null
    this.#roomLabelError = null
    if (tool !== this.#tools.current) {
      this.#stairRoutePoints = []
      this.#stairRouteHover = null
      this.#stairRouteError = null
    }
    if (tool !== 'heating-manifold') {
      this.#cancelHeatingCalculation()
      this.#automaticHeatingSettings = null
    }
    if (tool !== 'heating-pipe') {
      this.#heatingPipeReplacement = null
      this.#heatingPipePoints = []
      this.#heatingPipeHover = null
    }
    this.#connectionKind = null
    if (!this.#tools.select(tool)) { this.#render(); return }
    const shellAction = this.#tools.shellAction()
    if (window.cadleShell?.action !== shellAction) {
      window.cadleShell.action = shellAction
    }
    if (tool !== 'symbol') {
      this.#pendingCatalogSymbol = null
      this.#symbolPreviewPoint = null
      this.#symbolPlacement = null
    }
    if (tool !== 'onewire') {
      this.#oneWireAnchor = null
      this.#oneWireLastPoint = null
      this.#oneWireBusBarId = null
    }
    this.#draft = null
    this.#wallChain = null
    this.#chainPreviewEnd = null
    this.#snapTarget = null
    this.#snapIndicatorKind = 'wall'
    this.#render()
  }

  #selectedShapeIds(): string[] {
    const ids =
      this.#document.selectedIds.size > 0
        ? [...this.#document.selectedIds]
        : this.#document.selectedId
          ? [this.#document.selectedId]
          : []
    return ids.filter((id) => !this.#shapeById(id)?.locked)
  }

  #expandSelectionWithGroup(shapeId: string): Set<string> {
    return expandSelectionWithGroup(this.#document.shapes, shapeId)
  }

  #selectedGroupIds(): string[] {
    const ids = new Set<string>()
    for (const id of this.#selectedShapeIds()) {
      const groupId = this.#shapeById(id)?.groupId
      // Exclude one-wire layout groups from regular grouping operations
      if (groupId && !groupId.startsWith('onewire-')) ids.add(groupId)
    }
    return [...ids]
  }

  #selectedGroupId(): string | null {
    const ids = this.#selectedShapeIds()
    if (ids.length < 2) return null
    const shapes = ids.map((id) => this.#shapeById(id)).filter((shape): shape is Shape => Boolean(shape))
    if (!shapes.length) return null
    const groupId = shapes[0]?.groupId
    if (!groupId) return null
    // One-wire layout groups never present as a single "group" selection.
    if (groupId.startsWith('onewire-')) return null
    return shapes.every((shape) => shape.groupId === groupId) ? groupId : null
  }

  #selectedGroupBindingId(): string | undefined {
    const groupId = this.#selectedGroupId()
    if (!groupId) return undefined
    for (const id of this.#selectedShapeIds()) {
      const bindingId = this.#shapeById(id)?.bindingId
      if (typeof bindingId === 'string' && bindingId.trim()) return bindingId
    }
    return undefined
  }

  #groupNativeSelection(): boolean {
    const ids = this.#selectedShapeIds()
    if (ids.length < 2) return false
    const groupId = `group-${nextShapeId()}`
    for (const id of ids) {
      const shape = this.#shapeById(id)
      if (!shape) continue
      this.#setShape({ ...shape, groupId })
    }
    this.#pushHistory()
    this.#render()
    return true
  }

  #ungroupNativeSelection(): boolean {
    const selectedIds = this.#selectedShapeIds()
    if (!selectedIds.length) return false

    // First, check if we're ungrouping symbols with catalogShapes
    let unpackedAny = false
    const groupId = `group-${nextShapeId()}`
    const unpackedIds: string[] = []
    for (const id of selectedIds) {
      const shape = this.#shapeById(id)
      if (!shape || shape.kind !== 'symbol' || !shape.catalogShapes?.length) continue

      // Unpack catalog shapes: translate them to symbol position and place as group
      const symbolPosition = shape.position
      const unpacked = shape.catalogShapes.map((catalogShape) => {
        const cloned = cloneShape(catalogShape)
        cloned.id = nextShapeId()
        cloned.groupId = groupId
        unpackedIds.push(cloned.id)
        // Translate shapes to symbol's position
        return this.#translateShape(cloned, symbolPosition.x, symbolPosition.y)
      })

      // Add unpacked shapes to canvas
      this.#document.shapes.push(...unpacked)

      // Remove the symbol
      this.#document.shapes = this.#document.shapes.filter((s) => s.id !== id)
      unpackedAny = true
    }

    if (unpackedAny) {
      // Select the unpacked shapes as a group
      this.#document.selectedIds = new Set(unpackedIds)
      this.#document.selectedId = unpackedIds[0] ?? null
      this.#pushHistory()
      this.#render()
      return true
    }

    // Otherwise, handle regular groups
    const groupIds = this.#selectedGroupIds()
    if (!groupIds.length) return false

    const targetGroups = new Set(groupIds)
    let ungroupedAny = false

    for (const shape of this.#document.shapes) {
      if (!shape.groupId || !targetGroups.has(shape.groupId)) continue
      const updated = { ...shape }
      delete updated.groupId
      this.#setShape(updated)
      ungroupedAny = true
    }

    if (ungroupedAny) {
      this.#pushHistory()
      this.#render()
    }

    return ungroupedAny
  }

  #hideStageContextMenu() {
    if (!this.#stageContextMenuOpen) return
    this.#stageContextMenuOpen = false
    this.#stageContextPastePoint = null
    this.#stageContextSubmenu = ''
    this.#renderPreviewOnly()
  }

  #openStageContextMenu(clientX: number, clientY: number) {
    const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
    const rect = panel?.getBoundingClientRect()
    if (!rect) return
    this.#stageContextMenuX = Math.max(12, Math.min(rect.width - 180, clientX - rect.left))
    this.#stageContextMenuY = Math.max(12, Math.min(rect.height - 240, clientY - rect.top))
    this.#stageContextMenuOpen = true
    this.#stageContextSubmenu = ''
    this.#renderPreviewOnly()
  }

  #selectionCenter(): Point | null {
    const selectedShapes = this.#selectedShapeIds()
      .map((id) => this.#shapeById(id))
      .filter((shape): shape is Shape => Boolean(shape))
    if (!selectedShapes.length) return null

    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY

    for (const shape of selectedShapes) {
      const bounds = shapeBounds(shape)
      minX = Math.min(minX, bounds.x)
      minY = Math.min(minY, bounds.y)
      maxX = Math.max(maxX, bounds.x + bounds.width)
      maxY = Math.max(maxY, bounds.y + bounds.height)
    }

    return {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2
    }
  }

  #rotatePointAround(point: Point, center: Point, deltaDegrees: number): Point {
    const radians = (deltaDegrees * Math.PI) / 180
    const cos = Math.cos(radians)
    const sin = Math.sin(radians)
    const offsetX = point.x - center.x
    const offsetY = point.y - center.y
    return {
      x: center.x + offsetX * cos - offsetY * sin,
      y: center.y + offsetX * sin + offsetY * cos
    }
  }

  #rotateNativeSelectionBy(deltaDegrees: number, replaceHistory = false): boolean {
    const ids = this.#selectedShapeIds()
    if (!ids.length || deltaDegrees === 0) return false
    const center = this.#selectionCenter()
    if (!center) return false
    const before = [...this.#document.shapes]
    for (const id of ids) {
      const shape = this.#shapeById(id)
      if (!shape) continue

      switch (shape.kind) {
        case 'wall':
        case 'line':
        case 'door':
        case 'window':
        case 'gate':
          this.#setShape({
            ...shape,
            start: this.#rotatePointAround(shape.start, center, deltaDegrees),
            end: this.#rotatePointAround(shape.end, center, deltaDegrees)
          })
          break
        case 'rect': {
          const width = Math.abs(shape.end.x - shape.start.x)
          const height = Math.abs(shape.end.y - shape.start.y)
          const currentCenter = {
            x: (shape.start.x + shape.end.x) / 2,
            y: (shape.start.y + shape.end.y) / 2
          }
          const nextCenter = this.#rotatePointAround(currentCenter, center, deltaDegrees)
          this.#setShape({
            ...shape,
            start: { x: nextCenter.x - width / 2, y: nextCenter.y - height / 2 },
            end: { x: nextCenter.x + width / 2, y: nextCenter.y + height / 2 },
            rotation: ((((shape.rotation ?? 0) + deltaDegrees) % 360) + 360) % 360
          })
          break
        }
        case 'text':
        case 'symbol':
          this.#setShape({
            ...shape,
            position: this.#rotatePointAround(shape.position, center, deltaDegrees),
            rotation: ((((shape.rotation ?? 0) + deltaDegrees) % 360) + 360) % 360
          })
          break
        case 'image':
          this.#setShape({
            ...shape,
            position: this.#rotatePointAround(shape.position, center, deltaDegrees),
            rotation: ((((shape.rotation ?? 0) + deltaDegrees) % 360) + 360) % 360
          })
          break
      }
    }

    this.#document.shapes = this.#followOneWireConnections(before, this.#document.shapes)
    this.#pushHistory(true, replaceHistory)
    this.#render()
    return true
  }

  #scaleNativeSelectionBy(factor: number, replaceHistory = false): boolean {
    const ids = this.#selectedShapeIds()
    if (!ids.length || !Number.isFinite(factor) || factor <= 0 || factor === 1) return false
    const center = this.#selectionCenter()
    if (!center) return false

    const scalePointAround = (point: Point): Point => ({
      x: center.x + (point.x - center.x) * factor,
      y: center.y + (point.y - center.y) * factor
    })

    const before = [...this.#document.shapes]
    for (const id of ids) {
      const shape = this.#shapeById(id)
      if (!shape) continue

      switch (shape.kind) {
        case 'wall':
        case 'line':
        case 'door':
        case 'window':
        case 'gate':
          this.#setShape({
            ...shape,
            start: scalePointAround(shape.start),
            end: scalePointAround(shape.end)
          })
          break
        case 'rect': {
          const a = scalePointAround(shape.start)
          const b = scalePointAround(shape.end)
          this.#setShape({
            ...shape,
            start: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
            end: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
            scale: Math.max(0.1, Math.min(20, (shape.scale ?? 1) * factor))
          })
          break
        }
        case 'text':
          this.#setShape({
            ...shape,
            position: scalePointAround(shape.position),
            scale: Math.max(0.1, Math.min(20, (shape.scale ?? 1) * factor))
          })
          break
        case 'symbol':
          this.#setShape({
            ...shape,
            position: scalePointAround(shape.position),
            scale: Math.max(0.1, Math.min(20, shape.scale * factor)),
            ...(typeof shape.strokeWidth === 'number'
              ? { strokeWidth: resizedSymbolStrokeWidth(shape, Math.max(0.1, Math.min(20, shape.scale * factor))) }
              : {})
          })
          break
        case 'image':
          this.#setShape({
            ...shape,
            position: scalePointAround(shape.position),
            width: Math.max(1, shape.width * factor),
            height: Math.max(1, shape.height * factor)
          })
          break
      }
    }

    this.#document.shapes = this.#followOneWireConnections(before, this.#document.shapes)
    this.#pushHistory(true, replaceHistory)
    this.#render()
    return true
  }

  #transformNativeSelection(action: SelectionTransformAction): boolean {
    const ids = this.#selectedShapeIds()
    if (!ids.length) return false
    if ((action === 'rotate-left' || action === 'rotate-right') && ids.length > 1) {
      const deltaDegrees = action === 'rotate-left' ? -90 : 90
      return this.#rotateNativeSelectionBy(deltaDegrees)
    }
    const center = this.#selectionCenter()
    if (!center) return false

    const before = [...this.#document.shapes]
    for (const id of ids) {
      const shape = this.#shapeById(id)
      if (!shape) continue
      this.#setShape(transformShapeForSelection(shape, center, action))
    }

    this.#document.shapes = this.#followOneWireConnections(before, this.#document.shapes)
    this.#pushHistory()
    this.#render()
    return true
  }

  #onStageContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    if (this.#tools.current === 'symbol' && this.#pendingCatalogSymbol) {
      this.#pendingCatalogSymbol = null
      this.#symbolPreviewPoint = null
      this.#symbolPlacement = null
      this.#snapTarget = null
      this.#stagePointerId = null
      this.#tools.select('select')
      this.#render()
      return
    }
    const shapeElement = event.target instanceof Element ? event.target.closest<SVGElement>('[data-shape-id]') : null
    const shapeId = shapeElement?.dataset.shapeId ?? null

    if (shapeId) {
      if (!this.#document.selectedIds.has(shapeId)) this.#document.selectedIds = this.#expandSelectionWithGroup(shapeId)
      this.#document.selectedId = shapeId
    }

    this.#stageContextPastePoint = this.#pointFromEvent(event as PointerEvent)

    this.#openStageContextMenu(event.clientX, event.clientY)
  }

  #onStageDoubleClick = async (event: MouseEvent) => {
    if (!this.readOnly && event.target instanceof Element && event.target.closest('.battery-legend')) {
      if (this.#legendPosition) {
        this.#legendPosition = undefined
        this.#pushHistory()
        this.#render()
      }
      return
    }
    if (this.#tools.current === 'driveway-route') {
      event.preventDefault()
      this.#commitDriveway()
      return
    }
    if (this.#tools.current === 'stairs-route') {
      event.preventDefault()
      this.#commitStairRoute()
      return
    }
    if (this.#tools.current === 'heating-pipe') {
      event.preventDefault()
      this.#commitHeatingPipe()
      return
    }
    const point = this.#pointFromEvent(event as PointerEvent)
    if (!point) return

    const shapeElement = event.target instanceof Element ? event.target.closest<SVGElement>('[data-shape-id]') : null
    let shapeId = shapeElement?.dataset.shapeId ?? null
    shapeId ??= this.#shapeIdAtPoint(point)
    if (!shapeId) {
      const selectable = this.#document.shapes.filter((shape) => !shape.locked)
      this.#document.selectedIds = new Set(selectable.map((shape) => shape.id))
      this.#document.selectedId = selectable[0]?.id ?? null
      this.#drag = null
      this.#bandStart = null
      this.#bandEnd = null
      this.#stagePointerId = null
      this.#hideStageContextMenu()
      this.#render()
      return
    }

    const shape = this.#shapeById(shapeId)
    if (!shape) return

    if (shape.kind === 'text') {
      const values = await globalThis.cadleShell.requestInput({
        title: uiText('Edit text', 'Tekst bewerken'),
        submitLabel: uiText('Update text', 'Tekst bijwerken'),
        fields: [{ name: 'text', label: uiText('Text', 'Tekst'), type: 'textarea', preserveWhitespace: true, value: shape.text, required: true }]
      })
      const nextText = values?.text
      if (!nextText?.trim() || nextText === shape.text) {
        this.#document.selectedId = shape.id
        this.#document.selectedIds = new Set([shape.id])
        this.#render()
        return
      }

      this.#setShape({ ...shape, text: nextText } as TextShape)
      this.#document.selectedId = shape.id
      this.#document.selectedIds = new Set([shape.id])
      this.#pushHistory()
      this.#render()
      return
    }

    if (!shape.groupId) return

    // In a group: double-click isolates one shape for direct edit/delete operations.
    this.#document.selectedIds = new Set([shapeId])
    this.#document.selectedId = shapeId
    this.#drag = null
    this.#bandStart = null
    this.#bandEnd = null
    this.#stagePointerId = null
    this.#hideStageContextMenu()
    this.#render()
    pubsub.publish('native.binding.focus-input', {})
  }

  #onStageContextAction = (event: Event) => {
    const target =
      event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-stage-menu-action]') : null
    if (!target) return
    const action = target.dataset.stageMenuAction
    if (!action) return

    if (action === 'toggle-transform') {
      this.#stageContextSubmenu = this.#stageContextSubmenu === 'transform' ? '' : 'transform'
      this.#renderPreviewOnly()
      return
    }

    if (action === 'toggle-arrange') {
      this.#stageContextSubmenu = this.#stageContextSubmenu === 'arrange' ? '' : 'arrange'
      this.#renderPreviewOnly()
      return
    }

    this.#hideStageContextMenu()

    if (action === 'copy') {
      this.#copyNativeSelection()
      return
    }
    if (action === 'paste') {
      this.#pasteNativeClipboard(this.#stageContextPastePoint)
      return
    }
    if (action === 'delete') {
      this.#deleteNativeSelection()
      return
    }
    if (action === 'save-symbol-defaults') {
      void this.#saveSelectedSymbolDefaultsToCatalog()
      return
    }
    if (action === 'add-selection-to-catalog') {
      void this.#addSelectionToCatalog()
      return
    }
    if (action === 'replace-selection-in-catalog') {
      void this.#replaceSelectionInCatalog()
      return
    }
    if (action === 'flip-side') {
      this.#onNativeObjectFlipSide()
      return
    }
    if (action === 'group') {
      this.#groupNativeSelection()
      return
    }
    if (action === 'ungroup') {
      this.#ungroupNativeSelection()
      return
    }
    if (
      action === 'flip-horizontal' ||
      action === 'flip-vertical' ||
      action === 'rotate-left' ||
      action === 'rotate-right' ||
      action === 'scale-up' ||
      action === 'scale-down'
    ) {
      this.#transformNativeSelection(action)
    }
  }

  #copyNativeSelection(): boolean {
    const shapes = this.#selectedShapeIds()
      .map((id) => this.#shapeById(id))
      .filter((shape): shape is Shape => Boolean(shape))
      .map((shape) => cloneShape(shape))
    if (!shapes.length) return false
    this.#nativeClipboard = shapes
    void navigator.clipboard
      ?.writeText(JSON.stringify({ kind: 'cadle-native-svg-selection', shapes }))
      .catch(() => undefined)
    return true
  }

  #pasteNativeClipboard(targetPoint: Point | null = null): boolean {
    if (!this.#nativeClipboard.length) return false

    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (const shape of this.#nativeClipboard) {
      const bounds = shapeBounds(shape)
      minX = Math.min(minX, bounds.x)
      minY = Math.min(minY, bounds.y)
      maxX = Math.max(maxX, bounds.x + bounds.width)
      maxY = Math.max(maxY, bounds.y + bounds.height)
    }

    let dx = GRID_SIZE
    let dy = GRID_SIZE
    if (targetPoint) {
      const snappedTarget = this.#snap ? this.#snapPoint(targetPoint) : targetPoint
      const centerX = (minX + maxX) / 2
      const centerY = (minY + maxY) / 2
      dx = snappedTarget.x - centerX
      dy = snappedTarget.y - centerY
    }

    if (this.#snap) {
      const snappedTranslation = snapPasteTranslation(
        this.#nativeClipboard,
        { x: dx, y: dy },
        { x: minX, y: minY },
        GRID_SIZE
      )
      dx = snappedTranslation.x
      dy = snappedTranslation.y
    }

    const groupMap = new Map<string, string>()
    const pasted = this.#nativeClipboard.map((shape) => {
      const moved = this.#translateShape(cloneShape(shape), dx, dy)
      const next = { ...moved, id: nextShapeId() } as Shape
      if (moved.groupId) {
        const mapped = groupMap.get(moved.groupId) ?? `group-${nextShapeId()}`
        if (!groupMap.has(moved.groupId)) groupMap.set(moved.groupId, mapped)
        next.groupId = mapped
      }
      return next
    })
    this.#document.shapes.push(...pasted)
    this.#document.selectedIds = new Set(pasted.map((shape) => shape.id))
    this.#document.selectedId = pasted[0]?.id ?? null
    this.#pushHistory()
    this.#render()
    return true
  }

  #deleteNativeSelection(): boolean {
    const ids = new Set(this.#selectedShapeIds())
    if (!ids.size) return false
    const currentPageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    const circuitTargets = new Set<string>()
    const affectedRailIds = new Set<string>()
    const deletedDifferentialAnchors = new Map<string, number>()
    if (currentPageType === 'onewire') {
      for (const shape of this.#document.shapes) {
        if (!ids.has(shape.id)) continue
        if (shape.kind === 'symbol' && shape.sourceLink?.role === 'differential' && shape.oneWireRailId) {
          const terminals = oneWireSymbolConnectionAnchors(shape)
          if (terminals.length) {
            affectedRailIds.add(shape.oneWireRailId)
            deletedDifferentialAnchors.set(shape.oneWireRailId,
              (terminals.find((anchor) => anchor.side === 'bottom') ?? terminals[0]).point.x)
            for (const connector of this.#document.shapes) {
              if (connector.kind !== 'line' || connector.oneWireRailId !== shape.oneWireRailId ||
                connector.sourceLink?.role !== 'connector' || connector.sourceLink.id !== shape.sourceLink.id) continue
              const terminal = terminals.find((anchor) =>
                Math.hypot(connector.end.x - anchor.point.x, connector.end.y - anchor.point.y) < 0.01)
              if (terminal) {
                deletedDifferentialAnchors.set(shape.oneWireRailId, terminal.point.x)
                ids.add(connector.id)
              }
            }
          }
        }
        if (!shape.groupId?.startsWith('onewire-')) continue
        if (shape.kind === 'symbol' && shape.sourceLink?.role === 'breaker') {
          const terminal = oneWireSymbolTerminalInfo(shape.path, shape.scale)?.bottom
          const terminalPoint = {
            x: shape.position.x + (terminal?.x ?? 0),
            y: shape.position.y + (terminal?.y ?? 0)
          }
          const railId = shape.oneWireRailId ?? this.#nearestKamrail(terminalPoint)?.rail.id
          if (railId) affectedRailIds.add(railId)
        }
        if (shape.sourceLink?.kind === 'board' || shape.sourceLink?.kind === 'circuit') {
          circuitTargets.add(shape.sourceLink.id)
        }
      }
    }
    this.#document.shapes = this.#document.shapes.filter((shape) => !ids.has(shape.id))
    for (const railId of affectedRailIds) {
      this.#resizeOneWireRailsToBreakers(railId, false, deletedDifferentialAnchors.get(railId))
    }
    this.#document.selectedId = null
    this.#document.selectedIds = new Set()
    this.#pushHistory()
    this.#render()
    if (circuitTargets.size) {
      const clearedOneWireProperties: CircuitPropertyUpdate = {
        breakerCurrentA: null,
        breakingCapacityA: null,
        cableSectionMm2: null,
        cableConductors: null,
        hasProtectiveConductor: null,
        cableFireClass: null,
        cableType: null,
        cableInstallation: null,
        showCableInstallation: null,
        poles: null,
        phaseConfiguration: null,
        showPhaseLabel: null,
        breakerCurve: null,
        rcdSensitivityMa: null,
        rcdType: null,
        boardId: null,
        railId: null,
        notes: null
      }
      for (const circuitTarget of circuitTargets) {
        this.#circuitUpdatePromise = this.#updateCircuitProperties(
          circuitTarget,
          clearedOneWireProperties,
          false
        ).catch((error) => {
          console.error('Failed to clear deleted one-wire circuit data', error)
        })
      }
    }
    return true
  }

  #nudgeNativeSelection(dx: number, dy: number): boolean {
    const ids = this.#selectedShapeIds()
    if (!ids.length) return false

    const before = [...this.#document.shapes]
    for (const id of ids) {
      const shape = this.#shapeById(id)
      if (!shape) continue
      this.#setShape(this.#translateShape(cloneShape(shape), dx, dy))
    }

    this.#document.shapes = this.#followOneWireConnections(before, this.#document.shapes)
    this.#pushHistory()
    this.#render()
    return true
  }

  #arrangeNativeSelection(action: 'bring-forward' | 'bring-to-front' | 'send-backwards' | 'send-to-back'): boolean {
    const selected = new Set(this.#selectedShapeIds())
    if (!selected.size) return false

    if (action === 'bring-to-front') {
      const rest = this.#document.shapes.filter((shape) => !selected.has(shape.id))
      const picked = this.#document.shapes.filter((shape) => selected.has(shape.id))
      this.#document.shapes = [...rest, ...picked]
      this.#pushHistory()
      this.#render()
      return true
    }

    if (action === 'send-to-back') {
      const picked = this.#document.shapes.filter((shape) => selected.has(shape.id))
      const rest = this.#document.shapes.filter((shape) => !selected.has(shape.id))
      this.#document.shapes = [...picked, ...rest]
      this.#pushHistory()
      this.#render()
      return true
    }

    const next = [...this.#document.shapes]
    let changed = false
    if (action === 'bring-forward') {
      for (let index = next.length - 2; index >= 0; index -= 1) {
        if (!selected.has(next[index].id) || selected.has(next[index + 1].id)) continue
        ;[next[index], next[index + 1]] = [next[index + 1], next[index]]
        changed = true
      }
    } else {
      for (let index = 1; index < next.length; index += 1) {
        if (!selected.has(next[index].id) || selected.has(next[index - 1].id)) continue
        ;[next[index - 1], next[index]] = [next[index], next[index - 1]]
        changed = true
      }
    }

    if (!changed) return false
    this.#document.shapes = next
    this.#pushHistory()
    this.#render()
    return true
  }

  #applyNativeHotkey(action: NativeHotkeyAction): boolean {
    switch (action) {
      case 'undo':
        this.#undo()
        return true
      case 'redo':
        this.#redo()
        return true
      case 'copy':
        return this.#copyNativeSelection()
      case 'cut':
        return this.#copyNativeSelection() && this.#deleteNativeSelection()
      case 'paste':
        return this.#pasteNativeClipboard(this.#stageContextPastePoint)
      case 'group':
        return this.#groupNativeSelection()
      case 'ungroup':
        return this.#ungroupNativeSelection()
      case 'scale-up':
        return this.#transformNativeSelection('scale-up')
      case 'scale-down':
        return this.#transformNativeSelection('scale-down')
      case 'select-all':
        {
          const selectable = this.#document.shapes.filter((shape) => !shape.locked)
          this.#document.selectedIds = new Set(selectable.map((shape) => shape.id))
          this.#document.selectedId = selectable[0]?.id ?? null
        }
        this.#render()
        return true
      case 'delete':
        return this.#deleteNativeSelection()
      case 'tool-select':
        this.#activateTool('select')
        return true
      case 'tool-wall':
        this.#activateTool('wall')
        return true
      case 'tool-door':
        this.#activateTool('door')
        return true
      case 'tool-window':
        this.#activateTool('window')
        return true
      case 'tool-gate':
        this.#activateTool('gate')
        return true
      case 'tool-line':
        this.#activateTool('line')
        return true
      case 'tool-rect':
        this.#activateTool('rect')
        return true
      case 'tool-circle':
        this.#activateTool('circle')
        return true
      case 'tool-arc':
        this.#activateTool('arc')
        return true
      case 'tool-text':
        this.#activateTool('text')
        return true
      case 'tool-symbol':
        this.#activateTool('symbol')
        return true
      case 'tool-onewire':
        this.#activateTool('onewire')
        return true
      case 'nudge-up':
        return this.#nudgeNativeSelection(0, -NUDGE_STEP)
      case 'nudge-down':
        return this.#nudgeNativeSelection(0, NUDGE_STEP)
      case 'nudge-left':
        return this.#nudgeNativeSelection(-NUDGE_STEP, 0)
      case 'nudge-right':
        return this.#nudgeNativeSelection(NUDGE_STEP, 0)
      case 'nudge-up-precision':
        return this.#nudgeNativeSelection(0, -NUDGE_PRECISION_STEP)
      case 'nudge-down-precision':
        return this.#nudgeNativeSelection(0, NUDGE_PRECISION_STEP)
      case 'nudge-left-precision':
        return this.#nudgeNativeSelection(-NUDGE_PRECISION_STEP, 0)
      case 'nudge-right-precision':
        return this.#nudgeNativeSelection(NUDGE_PRECISION_STEP, 0)
      case 'nudge-up-grid':
        return this.#nudgeNativeSelection(0, -this.#gridSize())
      case 'nudge-down-grid':
        return this.#nudgeNativeSelection(0, this.#gridSize())
      case 'nudge-left-grid':
        return this.#nudgeNativeSelection(-this.#gridSize(), 0)
      case 'nudge-right-grid':
        return this.#nudgeNativeSelection(this.#gridSize(), 0)
      case 'rotate-left':
        return this.#transformNativeSelection('rotate-left')
      case 'rotate-right':
        return this.#transformNativeSelection('rotate-right')
      case 'flip-horizontal':
        return this.#transformNativeSelection('flip-horizontal')
      case 'flip-vertical':
        return this.#transformNativeSelection('flip-vertical')
      case 'bring-forward':
        return this.#arrangeNativeSelection('bring-forward')
      case 'bring-to-front':
        return this.#arrangeNativeSelection('bring-to-front')
      case 'send-backwards':
        return this.#arrangeNativeSelection('send-backwards')
      case 'send-to-back':
        return this.#arrangeNativeSelection('send-to-back')
      case 'print':
        void this.#printSvg().catch(() => window.alert('Unable to print SVG'))
        return true
      case 'escape':
        return false
    }
  }

  #handleEscapeKey() {
    if (this.#pendingSolarPlacement) {
      this.#pendingSolarPlacement = null
      this.#activateTool('select')
      return
    }

    const action = resolveNativeEscapeAction({
      tool: this.#tools.current,
      hasPendingCatalogSymbol: Boolean(this.#pendingCatalogSymbol),
      hasSymbolPreviewPoint: Boolean(this.#symbolPreviewPoint),
      hasWallChain: Boolean(this.#wallChain),
      hasDraft: Boolean(this.#draft),
      hasDrag: Boolean(this.#drag),
      selectedId: this.#document.selectedId,
      selectedCount: this.#document.selectedIds.size,
      hasBandStart: Boolean(this.#bandStart),
      hasOneWireAnchor: Boolean(this.#oneWireAnchor)
    })

    if (action === 'cancel-symbol') {
      this.#pendingCatalogSymbol = null
      this.#symbolPreviewPoint = null
      this.#symbolPlacement = null
      this.#tools.select('select')
      this.#render()
      return
    }

    if (action === 'cancel-wall-chain') {
      this.#wallChain = null
      this.#chainPreviewEnd = null
      this.#snapTarget = null
      this.#snapIndicatorKind = 'wall'
      this.#render()
      return
    }

    if (action === 'cancel-onewire-panel') {
      this.#oneWireAnchor = null
      this.#oneWireLastPoint = null
      this.#oneWireBusBarId = null
      this.#render()
      return
    }

    if (action === 'clear-interaction') {
      this.#draft = null
      this.#drag = null
      this.#document.selectedId = null
      this.#document.selectedIds = new Set()
      this.#bandStart = null
      this.#bandEnd = null
      this.#snapTarget = null
      this.#snapIndicatorKind = 'wall'
      this.#stagePointerId = null
      this.#render()
      return
    }

    if (this.#tools.current !== 'select') {
      this.#activateTool('select')
    }
  }

  #snapWallPoint(raw: Point, orthogonal = false) {
    return snapWallPoint(raw, this.#document.shapes, this.#snapPoint(raw), {
      zoom: this.#viewport.state.zoom, enabled: this.#snap, start: this.#wallChain?.startPoint, orthogonal
    })
  }

  #isEndpointSnapShape(shape: Shape): shape is LineShape {
    return shape.kind === 'wall'
  }

  #snapToEndpoints(point: Point): { point: Point; snapped: boolean } {
    const SNAP_RADIUS = 20
    let best: Point | null = null
    let bestDist = SNAP_RADIUS
    for (const shape of this.#document.shapes) {
      if (!this.#isEndpointSnapShape(shape)) continue
      for (const ep of [shape.start, shape.end]) {
        const dist = Math.hypot(ep.x - point.x, ep.y - point.y)
        if (dist < bestDist) {
          bestDist = dist
          best = ep
        }
      }
    }
    // Also snap to the chain start itself (for closing a room loop)
    if (this.#wallChain) {
      const dist = Math.hypot(this.#wallChain.startPoint.x - point.x, this.#wallChain.startPoint.y - point.y)
      if (dist < bestDist) {
        bestDist = dist
        best = this.#wallChain.startPoint
      }
    }
    return best ? { point: best, snapped: true } : { point, snapped: false }
  }

  #isElectricalSymbolPath(path: string): boolean {
    const lower = path.toLowerCase()
    return (
      lower.includes('/protection devices/') ||
      lower.includes('/switches/') ||
      lower.includes('/consumption appliances/') ||
      lower.includes('/photovoltaic devices') ||
      lower.includes('/socket outlets/') ||
      lower.includes('/data and communication/') ||
      lower.includes('/one-wire/')
    )
  }

  #symbolConnectionPoints(shape: SymbolShape): Point[] {
    return this.#symbolConnectionAnchors(shape).map((anchor) => anchor.point)
  }

  #symbolConnectionAnchors(shape: SymbolShape) {
    return this.#isElectricalSymbolPath(shape.path) ? oneWireSymbolConnectionAnchors(shape) : []
  }

  #nearestElectricalAnchor(point: Point): {
    point: Point
    snapped: boolean
    hostSymbol: SymbolShape | null
    side: 'top' | 'bottom' | 'left' | 'right' | null
  } {
    const SNAP_RADIUS = 24
    let best: Point | null = null
    let bestDist = SNAP_RADIUS
    let hostSymbol: SymbolShape | null = null
    let side: 'top' | 'bottom' | 'left' | 'right' | null = null

    for (const shape of this.#document.shapes) {
      if (shape.kind === 'line' && !shape.hidden && (shape.bindingId || shape.connection || this.#connectionKind || this.#isKamrailShape(shape))) {
        const candidates = connectionPoints(shape)
        if (this.#connectionKind) for (const segment of connectionSegments(shape)) {
          candidates.push(this.#closestPointOnSegment(point, segment.start, segment.end))
        }
        for (const ep of candidates) {
          const dist = Math.hypot(ep.x - point.x, ep.y - point.y)
          if (dist < bestDist) {
            bestDist = dist
            best = ep
            hostSymbol = null
            side = null
          }
        }
        continue
      }
      if (shape.kind !== 'symbol') continue
      for (const anchor of this.#symbolConnectionAnchors(shape)) {
        const dist = Math.hypot(anchor.point.x - point.x, anchor.point.y - point.y)
        if (dist < bestDist) {
          bestDist = dist
          best = anchor.point
          hostSymbol = shape
          side = anchor.side
        }
      }
    }

    return best
      ? { point: best, snapped: true, hostSymbol, side }
      : { point, snapped: false, hostSymbol: null, side: null }
  }

  #snapToElectricalPoints(point: Point): { point: Point; snapped: boolean } {
    const nearest = this.#nearestElectricalAnchor(point)
    return { point: nearest.point, snapped: nearest.snapped }
  }

  #closestPointOnSegment(point: Point, start: Point, end: Point): Point {
    const dx = end.x - start.x
    const dy = end.y - start.y
    const lengthSquared = dx * dx + dy * dy
    if (lengthSquared === 0) return { x: start.x, y: start.y }
    const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared))
    return {
      x: start.x + dx * t,
      y: start.y + dy * t
    }
  }

  #snapSymbolToWallOffset(
    point: Point,
    symbolHalfExtent: number,
    symbol: SymbolShape | null = null
  ): ReturnType<typeof snapSymbolToWallOffset> {
    return snapSymbolToWallOffset(point, symbolHalfExtent, this.#document.shapes, this.#viewport.state.zoom, symbol)
  }

  // Snap the symbol center onto a nearby line axis (one-wire branch/feeder/bus).
  // Keeps the along-line coordinate on the grid so symbols line up in columns.
  #snapSymbolToBranchLine(point: Point): { point: Point; snapped: boolean } {
    const SNAP_RADIUS = 18
    let best: Point | null = null
    let bestDistance = SNAP_RADIUS

    for (const shape of this.#document.shapes) {
      if (shape.kind !== 'line') continue
      for (const segment of connectionSegments(shape)) {
        const closest = this.#closestPointOnSegment(point, segment.start, segment.end)
        const distance = Math.hypot(point.x - closest.x, point.y - closest.y)
        if (distance >= bestDistance) continue

        const horizontal = Math.abs(segment.end.y - segment.start.y) <= Math.abs(segment.end.x - segment.start.x)
        const gridded = this.#snapPoint(point)
        best = horizontal ? { x: gridded.x, y: closest.y } : { x: closest.x, y: gridded.y }
        bestDistance = distance
      }
    }

    return best ? { point: best, snapped: true } : { point, snapped: false }
  }

  #manualBreakerRailSnap(point: Point, symbol: SymbolShape): { point: Point; railId: string; railPoint: Point } | null {
    if (this.#symbolPlacementContext() !== 'onewire' ||
      !/\/protection devices\/(?:automaat|residual-current circuit breaker)\.svg$/i.test(symbol.path)) return null
    const nearest = this.#nearestKamrail(point)
    if (!nearest || nearest.rail.hidden || nearest.rail.locked) return null
    const bottom = this.#symbolConnectionAnchors(symbol).find((anchor) => anchor.side === 'bottom')
    if (!bottom) return null
    const contact = { x: nearest.point.x, y: nearest.point.y - ONE_WIRE_PROTECTION_RAIL_GAP }
    return {
      point: { x: symbol.position.x + contact.x - bottom.point.x, y: symbol.position.y + contact.y - bottom.point.y },
      railId: nearest.rail.id,
      railPoint: nearest.point
    }
  }

  #manualBreakerTerminalPoint(symbol: SymbolShape): Point | undefined {
    const bottom = oneWireSymbolTerminalInfo(symbol.path, symbol.scale)?.bottom
    if (!bottom) return this.#symbolConnectionAnchors(symbol).find((anchor) => anchor.side === 'bottom')?.point
    const radians = (symbol.rotation ?? 0) * Math.PI / 180
    const x = bottom.x * (symbol.flipX ? -1 : 1)
    const y = bottom.y * (symbol.flipY ? -1 : 1)
    return {
      x: symbol.position.x + x * Math.cos(radians) - y * Math.sin(radians),
      y: symbol.position.y + x * Math.sin(radians) + y * Math.cos(radians)
    }
  }

  #alignManualBreakerWithRail(symbol: SymbolShape, railPoint: Point): SymbolShape {
    const terminal = this.#manualBreakerTerminalPoint(symbol)
    if (!terminal) return symbol
    const contact = { x: railPoint.x, y: railPoint.y - ONE_WIRE_PROTECTION_RAIL_GAP }
    return {
      ...symbol,
      position: { x: symbol.position.x + contact.x - terminal.x, y: symbol.position.y + contact.y - terminal.y }
    }
  }

  #symbolPlacementContext(): 'groundplan' | 'onewire' {
    return this.#project?.pages?.[this.#pageKey]?.pageType === 'onewire' ? 'onewire' : 'groundplan'
  }

  // Takes the raw (unsnapped) world point; skips grid snapping when a wall is in range.
  #snapSymbolPlacementPoint(rawPoint: Point): {
    point: Point
    snapped: boolean
    kind: SnapIndicatorKind
    oneWireRail?: { railId: string; point: Point }
  } {
    const symbolScale = this.#pendingCatalogSymbol ? resolveCatalogSymbolScale(this.#pendingCatalogSymbol, this.#symbolPlacementContext()) : 1
    const symbolHalfExtent = (24 * Math.max(0.4, symbolScale)) / 2
    const previewShape = this.#pendingCatalogSymbol
      ? createSymbolShape('symbol-preview', rawPoint, this.#pendingCatalogSymbol, this.#symbolPlacementContext(), this.#activeElectricalProfile())
      : null
    if (previewShape && this.#symbolPlacementContext() === 'onewire') {
      const inline = planOneWireInlinePlacement(this.#document.shapes, previewShape, rawPoint)
      if (inline && !('error' in inline)) return { point: inline.point, snapped: true, kind: 'electrical' }
      const breaker = this.#manualBreakerRailSnap(rawPoint, previewShape)
      if (breaker) return {
        point: breaker.point, snapped: true, kind: 'electrical',
        oneWireRail: { railId: breaker.railId, point: breaker.railPoint }
      }
    }

    const wall = this.#snapSymbolToWallOffset(rawPoint, symbolHalfExtent, previewShape)
    if (
      wall.snapped &&
      this.#pendingCatalogSymbol &&
      /\/(?:switches|socket outlets)\//i.test(this.#pendingCatalogSymbol.path)
    ) {
      const symbol = snapWallSymbolNextToSymbol(
        wall.point,
        {
          id: 'symbol-preview',
          kind: 'symbol',
          position: wall.point,
          name: this.#pendingCatalogSymbol.name,
          path: this.#pendingCatalogSymbol.path,
          scale: symbolScale
        },
        this.#document.shapes,
        new Set(),
        this.#viewport.state.zoom,
        wall.wall
      )
      if (symbol.snapped) return { point: symbol.point, snapped: true, kind: 'wall' }
    }

    // The wall position remains authoritative when no safe adjacent symbol anchor is available.
    if (wall.snapped) return { point: wall.point, snapped: true, kind: 'wall' }

    if (this.#pendingCatalogSymbol && /\/(?:switches|socket outlets)\//i.test(this.#pendingCatalogSymbol.path)) {
      const symbol = snapWallSymbolNextToSymbol(
        rawPoint,
        {
          id: 'symbol-preview',
          kind: 'symbol',
          position: rawPoint,
          name: this.#pendingCatalogSymbol.name,
          path: this.#pendingCatalogSymbol.path,
          scale: symbolScale
        },
        this.#document.shapes,
        new Set(),
        this.#viewport.state.zoom
      )
      if (symbol.snapped) return { point: symbol.point, snapped: true, kind: 'wall' }
    }

    // Branch/feeder lines win over plain grid: the symbol center lands exactly on the wire axis.
    const branch = this.#snapSymbolToBranchLine(rawPoint)
    if (branch.snapped) return { point: branch.point, snapped: true, kind: 'electrical' }

    // No wall or branch nearby — fall back to grid snap then electrical snap.
    const gridSnapped = this.#snapPoint(rawPoint)
    const electrical = this.#snapToElectricalPoints(gridSnapped)
    if (electrical.snapped) return { point: electrical.point, snapped: true, kind: 'electrical' }
    return { point: gridSnapped, snapped: false, kind: 'wall' }
  }

  #shouldShowSnapIndicator(): boolean {
    if (!this.#snapTarget || !this.#snap || this.#tools.current === 'select') return false
    if (this.#tools.current === 'wall') return Boolean(this.#wallChain)
    if (
      this.#tools.current === 'door' ||
      this.#tools.current === 'window' ||
      this.#tools.current === 'gate' ||
      this.#tools.current === 'line'
    ) {
      return Boolean(this.#draft)
    }
    if (this.#tools.current === 'symbol') return Boolean(this.#pendingCatalogSymbol)
    if (this.#tools.current === 'onewire') return true
    return false
  }

  #snapIndicatorTemplate() {
    if (!this.#shouldShowSnapIndicator() || !this.#snapTarget) return nothing
    return svg`<circle class=${`snap-indicator snap-indicator-${this.#snapIndicatorKind}`} cx=${this.#snapTarget.x} cy=${this.#snapTarget.y} r="9"></circle>`
  }

  #oneWireComponentSymbol(kind: OneWireComponentKind): { name: string; path: string } {
    if (kind === 'breaker') return { name: 'Automaat', path: 'symbols/Protection devices/Automaat.svg' }
    if (kind === 'differential') return { name: 'Differentieel', path: 'symbols/Protection devices/Residual-current circuit breaker.svg' }
    if (kind === 'switch') return { name: 'Switch', path: 'symbols/Switches/Switch general symbol.svg' }
    if (kind === 'kamrail') return { name: 'Kamrail', path: 'symbols/Protection devices/Kamrail.svg' }
    if (this.#oneWirePreset === 'sockets') {
      return { name: 'Socket outlet', path: ONE_WIRE_SOCKET_SYMBOL_PATH }
    }
    if (this.#oneWirePreset === 'motor') {
      return { name: 'Motor', path: 'symbols/Consumption appliances/Motor.svg' }
    }
    return { name: 'Lighting', path: 'symbols/Consumption appliances/Lighting.svg' }
  }

  #oneWireSymbolScale(path: string, _kind: OneWireComponentKind): number {
    return oneWireSymbolScaleFor(path) ?? inferSymbolScale(path)
  }

  #rebuildExistingOneWireTopology(): boolean {
    const bus = this.#document.shapes.find(
      (shape): shape is LineShape => shape.kind === 'line' && shape.generationKey === 'board:main:topology:bus'
    )
    const topology = this.#activeOneWireTopology()
    if (!bus || !topology) return false

    const busWidth = Math.min(620, this.#worldWidth - 240)
    const safeArea = this.#safeAreaRect()
    const busY = safeArea.y + safeArea.height * 0.55
    const freshBus: LineShape = {
      ...bus,
      id: nextShapeId(),
      start: { x: (this.#worldWidth - busWidth) / 2, y: busY },
      end: { x: (this.#worldWidth + busWidth) / 2, y: busY },
      stroke: ONEWIRE_BRANCH_STROKE,
      strokeWidth: KAMRAIL_STROKE_WIDTH
    }
    const analysis = this.analyzeBindings()
    const evGroup = analysis.groups.find((group) =>
      group.components.some((component) =>
        /(?:elektrische\s+(?:wagen|auto)|laadpaal|wallbox|\bev\b)/i.test(`${component.name} ${component.path ?? ''}`)
      )
    )
    const evComponent = evGroup?.components.find(
      (component) =>
        Boolean(component.path) &&
        /(?:elektrische\s+(?:wagen|auto)|laadpaal|wallbox|\bev\b)/i.test(`${component.name} ${component.path}`)
    )
    const previous = this.#document.shapes.filter(
      (shape) => shape.id === bus.id || shape.groupId?.startsWith('onewire-topology-')
    )
    const retained = this.#document.shapes.filter(
      (shape) => shape.id !== bus.id && !shape.groupId?.startsWith('onewire-topology-')
    )
    const fresh: Shape[] = [
      freshBus,
      ...buildOneWireTopology(topology, freshBus, nextShapeId, {
        rcdTypesByRole: oneWireTopologyRcdTypes(previous),
        breakingCapacitiesByRole: oneWireTopologyBreakingCapacities(previous),
        descriptionsByRole: oneWireTopologyDescriptions(previous),
        gridProtectionCurrentA: this.#activeMainFuseA(),
        gridVoltageLabel: electricalSupplyLabel(this.#activeElectricalProfile()),
        defaultPoles: this.#activeElectricalProfile()?.defaultPoles,
        phaseConfiguration: this.#activeElectricalProfile()?.phaseConfiguration,
        protectionManufacturer: 'Schneider Electric',
        ...(evGroup && evComponent?.path
          ? {
              ev: {
                bindingId: evGroup.bindingId,
                name: evComponent.name,
                path: evComponent.path,
                scale: oneWireSymbolScaleFor(evComponent.path) ?? 1.35
              }
            }
          : {})
      })
    ]
    const reconciled = this.#oneWireController.reconcile(previous, fresh)
    this.#document.shapes = [...retained, ...reconciled.shapes]
    return true
  }

  #oneWireRailAnchors(rails: LineShape[]) {
    return this.#document.shapes.flatMap((shape) => {
      if (shape.kind !== 'symbol' || shape.hidden || isOneWireDistributionProtection(shape)) return []
      const generated = shape.sourceLink?.role === 'breaker' && Boolean(shape.generationKey)
      if (!generated && (shape.generationKey || inferCircuitRole(shape) !== 'protection')) return []
      const family = this.#normalizeBindingFamily(shape.bindingId ??
        (shape.sourceLink?.role === 'breaker' ? shape.sourceLink.id : ''))
      const persistedRail = rails.find((rail) => rail.id === shape.oneWireRailId)
      const ports = oneWireSymbolConnectionAnchors(shape)
      const candidates = (persistedRail ? [persistedRail] : rails).flatMap((rail) =>
        ports.map(({ point }) => {
          const closest = this.#closestPointOnSegment(point, rail.start, rail.end)
          return { rail, point, distance: Math.hypot(point.x - closest.x, point.y - closest.y) }
        }))
      const nearest = candidates.reduce<typeof candidates[number] | undefined>((best, candidate) =>
        !best || candidate.distance < best.distance ? candidate : best, undefined)
      if (!nearest || (!generated && nearest.distance > 72)) return []
      return [{ id: shape.id, groupId: shape.groupId, railId: nearest.rail.id,
        family: family ?? `@${shape.id}`, named: Boolean(family) && !/^BRK\d+$/.test(family ?? ''),
        x: nearest.point.x, y: nearest.point.y }]
    })
  }

  #resizeOneWireRailsToBreakers(
    targetRailId?: string, preserveExisting = Boolean(targetRailId), emptyRailAnchorX?: number
  ): boolean {
    let changed = false
    const anchors = this.#oneWireRailAnchors(this.#document.shapes.filter(
      (shape): shape is LineShape => shape.kind === 'line' && this.#isKamrailShape(shape)
    ))
    this.#document.shapes = this.#document.shapes.map((shape) => {
      if (shape.kind !== 'line' || !this.#isKamrailShape(shape)) return shape
      if (targetRailId && shape.id !== targetRailId) return shape
      const anchorXs = anchors.filter((anchor) => anchor.railId === shape.id).map((anchor) => anchor.x)
      for (const item of this.#document.shapes) {
        if (item.hidden || item.id === shape.id) continue
        if (item.kind === 'symbol' && item.sourceLink?.role === 'differential' && item.oneWireRailId === shape.id) {
          const nearest = oneWireSymbolConnectionAnchors(item).map(({ point }) => {
            const closest = this.#closestPointOnSegment(point, shape.start, shape.end)
            return { point, distance: Math.hypot(point.x - closest.x, point.y - closest.y) }
          }).sort((a, b) => a.distance - b.distance)[0]
          if (nearest && nearest.distance <= 72) {
            anchorXs.push(nearest.point.x)
          }
        }
        if (item.kind !== 'line' || this.#oneWireController.isRail(item)) continue
        for (const point of [item.start, item.end]) {
          const closest = this.#closestPointOnSegment(point, shape.start, shape.end)
          if (Math.hypot(point.x - closest.x, point.y - closest.y) < 0.01) anchorXs.push(point.x)
        }
      }
      if (!anchorXs.length && emptyRailAnchorX !== undefined) anchorXs.push(emptyRailAnchorX)
      if (!anchorXs.length) return shape
      const span = preserveExisting && anchorXs.length
        ? { startX: Math.min(...anchorXs) - ONE_WIRE_RAIL_END_PADDING,
          endX: Math.max(...anchorXs) + ONE_WIRE_RAIL_END_PADDING }
        : this.#oneWireController.railSpanForAnchors(anchorXs)
      if (!span) return shape
      const startX = preserveExisting ? Math.min(span.startX, shape.start.x, shape.end.x) : span.startX
      const endX = preserveExisting ? Math.max(span.endX, shape.start.x, shape.end.x) : span.endX
      if (Math.abs(shape.start.x - startX) < 0.01 && Math.abs(shape.end.x - endX) < 0.01) return shape
      changed = true
      return { ...shape, start: { ...shape.start, x: startX }, end: { ...shape.end, x: endX } }
    })
    return changed
  }

  #followOneWireConnections(before: Shape[], after: Shape[]): Shape[] {
    if (!this.#pageKey || this.#project?.pages?.[this.#pageKey]?.pageType !== 'onewire') return after
    const originals = new Map(before.map((shape) => [shape.id, shape]))
    const moved = new Set(after.filter((shape) => originals.get(shape.id) !== shape).map((shape) => shape.id))
    const result = followConnectedConductors(before, after, moved)
    if (result.some((shape) => {
      if (!moved.has(shape.id) || !this.#isKamrailShape(shape)) return false
      const requested = after.find((candidate) => candidate.id === shape.id)
      return requested?.kind === 'line' &&
        Math.hypot(shape.end.x - shape.start.x, shape.end.y - shape.start.y) >
          Math.hypot(requested.end.x - requested.start.x, requested.end.y - requested.start.y) + 0.01
    })) {
      globalThis.alert(uiText('The busbar cannot be shortened without disconnecting a terminal.', 'De kamrail kan niet verder worden ingekort zonder een aansluiting los te maken.'))
    }
    return result
  }

  #layoutOneWireLabels(repack = false, familyGap?: number) {
    let shapes = presentConnectionLabels(this.#document.shapes)
    const families = new Set(shapes.flatMap((shape) => shape.sourceLink?.role === 'breaker' ? [shape.sourceLink.id] : []))
    for (const family of families) shapes = spaceOneWireCircuitAnnotations(shapes, family).shapes
    this.#document.shapes = spaceOneWireTopologyAnnotations(shapes)
    if (repack) this.#compactExistingOneWireRail(false, undefined, undefined, familyGap)
  }

  #compactExistingOneWireRail(
    preserveSingleRailLength = false, targetRailId?: string, insertedBreakerId?: string, familyGap?: number
  ): boolean {
    let changed = false
    if (!insertedBreakerId) {
      const cleaned = removeRedundantRailAttachments(this.#document.shapes)
      if (cleaned.length !== this.#document.shapes.length) {
        this.#document.shapes = cleaned
        changed = true
      }
      // Keep the saved circuit names, but omit the duplicate headings from
      // the diagram and from the width reserved for each circuit.
      this.#document.shapes = this.#document.shapes.map((shape) => {
        if (shape.kind !== 'text' || shape.sourceLink?.kind !== 'board' ||
          shape.sourceLink.role !== 'description' || shape.hidden) return shape
        changed = true
        return { ...shape, hidden: true }
      })
    }
    const rails = this.#document.shapes.filter(
      (shape): shape is LineShape => shape.kind === 'line' && this.#isKamrailShape(shape)
    )
    if (!rails.length) return changed

    const anchors = this.#oneWireRailAnchors(rails)
    if (!anchors.length) return changed

    const shapePoint = (shape: Shape): Point => {
      if ('start' in shape && 'end' in shape) {
        return { x: (shape.start.x + shape.end.x) / 2, y: Math.max(shape.start.y, shape.end.y) }
      }
      return shape.position
    }
    const anchorForShape = (shape: Shape, family: string) => {
      const matching = anchors.filter((anchor) => anchor.family === family)
      if (!matching.length) return undefined
      if (shape.oneWireRailId) {
        const onPersistedRail = matching.filter((anchor) => anchor.railId === shape.oneWireRailId)
        if (onPersistedRail.length === 1) return onPersistedRail[0]
        if (onPersistedRail.length > 1) matching.splice(0, matching.length, ...onPersistedRail)
      }
      const grouped = matching.find((anchor) => anchor.groupId && anchor.groupId === shape.groupId)
      if (grouped) return grouped
      const point = shapePoint(shape)
      return matching.reduce((nearest, candidate) => {
        const nearestDistance = Math.hypot(nearest.x - point.x, nearest.y - point.y)
        const candidateDistance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
        return candidateDistance < nearestDistance ? candidate : nearest
      })
    }

    const anchorOffsets = new Map<string, number>()
    const distributionGroups = new Set(this.#document.shapes.flatMap((shape) =>
      isOneWireDistributionProtection(shape) && shape.groupId ? [shape.groupId] : []))
    const familyForShape = (shape: Shape) => {
      if (isOneWireDistributionProtection(shape) || (shape.groupId && distributionGroups.has(shape.groupId))) return null
      const ownAnchor = anchors.find((anchor) => anchor.id === shape.id)
      if (ownAnchor) return ownAnchor.family
      const family = this.#normalizeBindingFamily(
        shape.bindingId ?? (shape.sourceLink?.kind === 'board' ? shape.sourceLink.id : '')
      )
      if (family || !shape.groupId) return family
      const grouped = anchors.filter((anchor) => anchor.groupId === shape.groupId)
      return grouped.length === 1 ? grouped[0].family : null
    }
    const branchOwners = connectedOneWireBranchOwners(this.#document.shapes, new Map(
      this.#document.shapes.flatMap((shape) => {
        const family = familyForShape(shape)
        const anchor = family ? anchorForShape(shape, family) : undefined
        return anchor ? [[shape.id, anchor.id]] : []
      })
    ))
    const anchorById = new Map(anchors.map((anchor) => [anchor.id, anchor]))
    const railUpdates = new Map<string, LineShape>()
    for (const rail of rails) {
      if (targetRailId && rail.id !== targetRailId) continue
      const railAnchors = anchors.filter((anchor) => anchor.railId === rail.id)
        .sort((a, b) => Number(b.named) - Number(a.named) ||
          (a.named && b.named ? compareCircuitFamilies(a.family, b.family) : 0) || a.x - b.x)
      if (!railAnchors.length) continue
      const familyShapes = (anchor: typeof railAnchors[number]) => this.#document.shapes.filter((shape) =>
        !shape.hidden && !this.#isKamrailShape(shape) &&
        branchOwners.get(shape.id) === anchor.id
      )
      const familyBounds = railAnchors.map((anchor) => {
        const boxes = familyShapes(anchor).map(oneWireLayoutBounds)
        const xs = boxes.flatMap((bounds) => [bounds.x, bounds.x + bounds.width])
        return {
          family: anchor.id,
          anchorX: anchor.x,
          minX: xs.length ? Math.min(...xs) : anchor.x,
          maxX: xs.length ? Math.max(...xs) : anchor.x,
          ink: boxes
        }
      })
      if (insertedBreakerId) {
        const positions = this.#oneWireController.insertFamily(familyBounds, insertedBreakerId)
        for (const anchor of railAnchors) {
          anchorOffsets.set(anchor.id, positions.get(anchor.id)! - anchor.x)
        }
        continue
      }
      const centerX = (rail.start.x + rail.end.x) / 2
      const geometry = this.#oneWireController.packFamilies(familyBounds, centerX, familyGap)
      // Center the final rail, including any extra length reserved on its right.
      const extraLength = Math.max(0, ONE_WIRE_MIN_RAIL_LENGTH - (geometry.endX - geometry.startX))
      const offsetX = centerX - (geometry.startX + geometry.endX + extraLength) / 2
      railAnchors.forEach((anchor) => {
        const targetX = geometry.familyXs.get(anchor.id)
        if (typeof targetX === 'number') anchorOffsets.set(anchor.id, targetX + offsetX - anchor.x)
      })
      const span = this.#oneWireController.railSpanForAnchors(
        [...geometry.familyXs.values()].map((x) => x + offsetX), { startX: rail.start.x, endX: rail.end.x },
        preserveSingleRailLength && railAnchors.length === 1
      )
      const fixedTaps = this.#document.shapes.flatMap((shape) => {
        if (shape.hidden || this.#oneWireController.isRail(shape) || branchOwners.has(shape.id)) return []
        const points = shape.kind === 'line' ? [shape.start, shape.end]
          : shape.kind === 'symbol' ? oneWireSymbolConnectionAnchors(shape).map((anchor) => anchor.point) : []
        return points.filter((point) => {
          const closest = this.#closestPointOnSegment(point, rail.start, rail.end)
          return Math.hypot(point.x - closest.x, point.y - closest.y) < 0.01
        }).map((point) => point.x)
      })
      if (span && fixedTaps.length) {
        span.startX = Math.min(span.startX, ...fixedTaps.map((x) => x - ONE_WIRE_RAIL_END_PADDING))
        span.endX = Math.max(span.endX, ...fixedTaps.map((x) => x + ONE_WIRE_RAIL_END_PADDING))
      }
      railUpdates.set(rail.id, {
        ...rail,
        start: { ...rail.start, x: span?.startX ?? geometry.startX + offsetX },
        end: { ...rail.end, x: span?.endX ?? geometry.endX + offsetX }
      })
    }
    if (!anchorOffsets.size) return changed

    const before = this.#document.shapes
    const movedIds = new Set<string>()
    this.#document.shapes = this.#document.shapes.map((shape) => {
      const rail = railUpdates.get(shape.id)
      if (rail) {
        if (shape.kind !== 'line' || rail.start.x !== shape.start.x || rail.end.x !== shape.end.x) changed = true
        return rail
      }
      const anchor = anchorById.get(branchOwners.get(shape.id) ?? '')
      const dx = anchor ? anchorOffsets.get(anchor.id) : undefined
      if (!anchor || typeof dx !== 'number') return shape
      const translated = Math.abs(dx) < 0.01 ? shape : translateShape(shape, dx, 0)
      if (translated !== shape) movedIds.add(shape.id)
      if (translated.oneWireRailId === anchor.railId && translated === shape) return shape
      changed = true
      return { ...translated, oneWireRailId: anchor.railId }
    })
    if (movedIds.size) {
      const onRail = (point: Point) => rails.some((rail) => {
        const closest = this.#closestPointOnSegment(point, rail.start, rail.end)
        return Math.hypot(point.x - closest.x, point.y - closest.y) < 0.01
      })
      // Rail-to-rail feeders belong to the stationary bars, not a circuit that shares their contact point.
      this.#document.shapes = followConnectedConductors(
        before.filter((shape) => !this.#oneWireController.isRail(shape) &&
          !(shape.kind === 'line' && onRail(shape.start) && onRail(shape.end))),
        this.#document.shapes, movedIds
      )
    }
    return changed
  }

  // Trikker-style cleanup for existing one-wire groups: symbols are centered on
  // their row axis and each horizontal wire is re-cut into segments that stop at
  // the visible edges of the symbols sitting on it. Wires never cross symbols.
  #realignExistingOneWire(): boolean {
    const compacted = this.#compactExistingOneWireRail()
    const isOneWire = (shape: Shape) => typeof shape.groupId === 'string' && shape.groupId.startsWith('onewire-')
    const groupedOneWireShapes = this.#document.shapes.filter(
      (shape) => isOneWire(shape) && !shape.groupId!.startsWith('onewire-kamrail-')
    )
    const bindingFallbackShapes = this.#document.shapes.filter((shape) => {
      if (shape.kind !== 'line' && shape.kind !== 'symbol') return false
      if (typeof shape.groupId === 'string' && shape.groupId.startsWith('onewire-kamrail-')) return false
      return typeof shape.bindingId === 'string' && shape.bindingId.trim().length > 0
    })
    const oneWireShapes = groupedOneWireShapes.length ? groupedOneWireShapes : bindingFallbackShapes
    if (!oneWireShapes.length) return compacted

    const symbols = oneWireShapes.filter((shape): shape is SymbolShape => shape.kind === 'symbol')
    const horizontalWires = oneWireShapes.filter(
      (shape): shape is LineShape => shape.kind === 'line' && Math.abs(shape.end.y - shape.start.y) < 1
    )
    if (!horizontalWires.length && !symbols.length) return compacted

    const AXIS_RADIUS = 20
    const updatedShapes = new Map<string, Shape>()
    const removedIds = new Set<string>()
    const addedShapes: Shape[] = []

    for (const shape of oneWireShapes) {
      if (shape.kind === 'line' && shape.strokeWidth !== ONE_WIRE_CONDUCTOR_STROKE_WIDTH) {
        updatedShapes.set(shape.id, { ...shape, strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH })
      }
    }

    const nodeOffsetFor = (symbol: SymbolShape): Point =>
      oneWireSymbolNodeInfo(symbol.path, symbol.scale, symbol.rotation, symbol.flipX, symbol.flipY)?.offset ?? { x: 0, y: 0 }

    // 1. Snap each symbol's electrical node onto the nearest horizontal wire axis.
    const axisForSymbol = (symbol: SymbolShape): number | null => {
      const offset = nodeOffsetFor(symbol)
      const nodeX = symbol.position.x + offset.x
      const nodeY = symbol.position.y + offset.y
      let best: number | null = null
      let bestDistance = AXIS_RADIUS
      for (const wire of horizontalWires) {
        const minX = Math.min(wire.start.x, wire.end.x) - AXIS_RADIUS
        const maxX = Math.max(wire.start.x, wire.end.x) + AXIS_RADIUS
        if (nodeX < minX || nodeX > maxX) continue
        const distance = Math.abs(nodeY - wire.start.y)
        if (distance < bestDistance) {
          bestDistance = distance
          best = wire.start.y
        }
      }
      return best
    }

    const alignedSymbols: SymbolShape[] = symbols.map((symbol) => {
      const axisY = axisForSymbol(symbol)
      if (axisY === null) return symbol
      const targetY = axisY - nodeOffsetFor(symbol).y
      if (Math.abs(targetY - symbol.position.y) < 0.01) return symbol
      const aligned: SymbolShape = { ...symbol, position: { x: symbol.position.x, y: targetY } }
      updatedShapes.set(aligned.id, aligned)
      return aligned
    })

    // 2. Merge the wire pieces of each group+axis back into one run, then re-cut
    //    it around the symbol nodes (passthrough symbols leave the wire intact).
    const wireRuns = new Map<
      string,
      { wires: LineShape[]; y: number; groupId: string | null; bindingId: string | null }
    >()
    for (const wire of horizontalWires) {
      const runGroupId = typeof wire.groupId === 'string' && wire.groupId.trim().length ? wire.groupId : null
      const runBindingId = typeof wire.bindingId === 'string' && wire.bindingId.trim().length ? wire.bindingId : null
      const key = `${runGroupId ?? `binding:${runBindingId ?? 'none'}`}::${Math.round(wire.start.y)}`
      const run = wireRuns.get(key)
      if (run) run.wires.push(wire)
      else wireRuns.set(key, { wires: [wire], y: wire.start.y, groupId: runGroupId, bindingId: runBindingId })
    }

    for (const { wires, y, groupId: runGroupId, bindingId: runBindingId } of wireRuns.values()) {
      const from = Math.min(...wires.map((wire) => Math.min(wire.start.x, wire.end.x)))
      const to = Math.max(...wires.map((wire) => Math.max(wire.start.x, wire.end.x)))

      const cuts: Array<{ from: number; to: number }> = []
      let lastExtent = Number.NEGATIVE_INFINITY
      for (const symbol of alignedSymbols) {
        if (runGroupId && symbol.groupId !== runGroupId) continue
        if (!runGroupId && runBindingId && symbol.bindingId !== runBindingId) continue
        const node = oneWireSymbolNodeInfo(symbol.path, symbol.scale, symbol.rotation, symbol.flipX, symbol.flipY)
        const offset = node?.offset ?? { x: 0, y: 0 }
        const nodeY = symbol.position.y + offset.y
        if (Math.abs(nodeY - y) >= 1) continue
        const symbolKind = this.#composeKindForShape(symbol)
        if (node) {
          const nodeX = symbol.position.x + offset.x
          if (node.cutHalfWidth === null) {
            // Passthrough consumer: the wire runs under it up to its node.
            lastExtent = Math.max(lastExtent, nodeX)
            continue
          }
          const cutFrom = nodeX - node.cutHalfWidth
          const cutTo = nodeX + node.cutHalfWidth
          lastExtent = Math.max(lastExtent, cutTo)
          if (cutTo > from && cutFrom < to) cuts.push({ from: cutFrom, to: cutTo })
          continue
        }
        if (symbolKind === 'load') {
          // Unknown load symbols: cut around the visual center reach so wires
          // connect to the symbol edge without crossing through it.
          const bounds = symbolContentBounds(symbol)
          const nodeX = symbol.position.x
          const leftReach = Math.max(0, nodeX - bounds.x)
          const rightReach = Math.max(0, bounds.x + bounds.width - nodeX)
          const centeredHalfWidth = Math.max(2, Math.min(leftReach, rightReach))
          const cutFrom = nodeX - centeredHalfWidth
          const cutTo = nodeX + centeredHalfWidth
          lastExtent = Math.max(lastExtent, cutTo)
          if (cutTo > from && cutFrom < to) cuts.push({ from: cutFrom, to: cutTo })
          continue
        }
        const bounds = symbolContentBounds(symbol)
        lastExtent = Math.max(lastExtent, bounds.x + bounds.width)
        if (bounds.x + bounds.width > from && bounds.x < to) {
          cuts.push({ from: bounds.x, to: bounds.x + bounds.width })
        }
      }
      cuts.sort((a, b) => a.from - b.from)

      // The wire ends at the last consumer — trim any trailing stub.
      const runTo = Number.isFinite(lastExtent) ? Math.min(to, Math.max(lastExtent, from)) : to

      const segments: Array<{ from: number; to: number }> = []
      let cursor = from
      for (const cut of cuts) {
        if (cut.from > cursor + 0.5) segments.push({ from: cursor, to: Math.min(cut.from, runTo) })
        cursor = Math.max(cursor, cut.to)
        if (cursor >= runTo) break
      }
      if (runTo > cursor + 0.5) segments.push({ from: cursor, to: runTo })

      const existing = wires
        .map((wire) => ({ from: Math.min(wire.start.x, wire.end.x), to: Math.max(wire.start.x, wire.end.x) }))
        .sort((a, b) => a.from - b.from)
      const unchanged =
        existing.length === segments.length &&
        existing.every(
          (span, index) =>
            Math.abs(span.from - segments[index].from) < 0.6 && Math.abs(span.to - segments[index].to) < 0.6
        )
      if (unchanged) continue

      for (const wire of wires) removedIds.add(wire.id)
      for (const segment of segments) {
        addedShapes.push({
          ...cloneShape(wires[0]),
          id: nextShapeId(),
          start: { x: segment.from, y },
          end: { x: segment.to, y },
          strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH
        } as LineShape)
      }
    }

    if (!updatedShapes.size && !removedIds.size) {
      if (!compacted) return false
      this.#document.selectedId = null
      this.#document.selectedIds = new Set()
      this.#pushHistory()
      this.#render()
      return true
    }

    this.#document.shapes = this.#document.shapes
      .filter((shape) => !removedIds.has(shape.id))
      .map((shape) => updatedShapes.get(shape.id) ?? shape)
    this.#document.shapes.push(...addedShapes)
    this.#document.selectedId = null
    this.#document.selectedIds = new Set()
    this.#pushHistory()
    this.#render()
    return true
  }

  #isKamrailShape(shape: Shape | null): shape is LineShape {
    return this.#oneWireController.isRail(shape)
  }

  #normalizeBindingFamily(value: string | null): string | null {
    return this.#oneWireController.familyKey(value)
  }

  #nextUnlabeledBreakerKey(): string {
    const usedKeys = new Set(
      this.#document.shapes.flatMap((shape) => {
        const linkedKey = shape.sourceLink?.kind === 'board' ? shape.sourceLink.id.trim().toUpperCase() : ''
        const bindingKey = shape.bindingId?.trim().toUpperCase() ?? ''
        return [linkedKey, bindingKey].filter(Boolean)
      })
    )
    for (const key of Object.keys(this.#activeCircuitSpecifications() ?? {})) {
      usedKeys.add(key.trim().toUpperCase())
    }

    let index = 1
    while (usedKeys.has(`BRK${index}`)) index += 1
    return `BRK${index}`
  }

  #composeKindForShape(shape: Shape): 'switch' | 'load' {
    if (shape.kind === 'door' || shape.kind === 'gate') return 'switch'
    if (shape.kind !== 'symbol') return 'load'
    const lower = `${shape.name} ${shape.path}`.toLowerCase()
    return lower.includes('switch') || lower.includes('schakel') || lower.includes('knop') ? 'switch' : 'load'
  }

  #buildingSettingsPageKey(pageKey: string | undefined = this.#pageKey): string | undefined {
    if (!this.#project || !pageKey) return undefined
    return electricalSettingsPageKey(this.#project, pageKey)
  }

  refreshProjectContext(project: Project): void {
    if (project.uuid !== this.#projectKey) throw new Error(uiText('Installation does not belong to this project.', 'De installatie hoort niet bij het actieve project.'))
    this.#project = project
    this.#render()
  }

  #buildingSettingsPage(pageKey: string | undefined = this.#pageKey) {
    const key = this.#buildingSettingsPageKey(pageKey)
    return key ? this.#project?.pages[key] : undefined
  }

  #legacyBuildingSettingsPage(pageKey: string | undefined = this.#pageKey) {
    if (!this.#project) return undefined
    const settingsPage = this.#buildingSettingsPage(pageKey)
    if (settingsPage?.pageType === 'groundplan') return settingsPage
    if (settingsPage?.pageType !== 'onewire') return undefined
    const rootKey = settingsPage.oneWireOverflowOf ?? this.#buildingSettingsPageKey(pageKey)
    return rootKey
      ? linkedGroundplanPageKeys(this.#project, rootKey)
          .map((key) => this.#project?.pages[key])
          .find((page) => page && (
            page.electricalProfile || page.circuitSpecifications || page.mainFuseA !== undefined ||
            page.oneWirePrompt || page.oneWireTopology
          ))
      : undefined
  }

  #activeElectricalProfile() {
    return this.#buildingSettingsPage()?.electricalProfile ??
      this.#legacyBuildingSettingsPage()?.electricalProfile ?? this.#project?.electricalProfile
  }

  #activeCircuitSpecifications() {
    return this.#buildingSettingsPage()?.circuitSpecifications ??
      this.#legacyBuildingSettingsPage()?.circuitSpecifications ?? this.#project?.circuitSpecifications
  }

  #storeActiveCircuitSpecifications(specifications: NonNullable<Project['circuitSpecifications']>) {
    if (!this.#project) return
    const page = this.#buildingSettingsPage()
    if (page) page.circuitSpecifications = specifications
    else this.#project.circuitSpecifications = specifications
  }

  #activeOneWireTopology() {
    return this.#buildingSettingsPage()?.oneWireTopology ??
      this.#legacyBuildingSettingsPage()?.oneWireTopology ?? this.#project?.oneWireTopology
  }

  #storeActiveOneWireTopology(topology: NonNullable<Project['oneWireTopology']>) {
    if (!this.#project) return
    const page = this.#buildingSettingsPage()
    if (page) page.oneWireTopology = topology
    else this.#project.oneWireTopology = topology
  }

  #activeMainFuseA() {
    return this.#buildingSettingsPage()?.mainFuseA ??
      this.#legacyBuildingSettingsPage()?.mainFuseA ?? this.#project?.mainFuseA
  }

  #groundplanPageKeysForSource(sourcePageKey: string): string[] {
    if (!this.#project) return []
    const sourcePage = this.#project.pages[sourcePageKey]
    if (sourcePage?.pageType === 'groundplan') {
      const linkedKey = sourcePage.linkedOneWirePageKey
      return linkedKey && this.#project.pages[linkedKey]?.pageType === 'onewire'
        ? linkedGroundplanPageKeys(this.#project, linkedKey)
        : [sourcePageKey]
    }
    if (sourcePage?.pageType === 'onewire') {
      return linkedGroundplanPageKeys(this.#project, sourcePageKey)
    }
    return []
  }

  #groundplanShapePool(includeCurrentDocument = true, sourcePageKey?: string | null, excludedScopes?: ReadonlySet<string>): Shape[] {
    const currentPageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    // Keep floor levels in separate coordinate spaces so reused sheet coordinates
    // cannot make room inference connect devices across different floors.
    const pageOffset = (shapes: readonly Shape[], pageIndex: number): Shape[] =>
      shapes.map((shape) => translateShape(cloneShape(shape), pageIndex * 10_000_000, 0))
    const pageKeys = (Object.keys(this.#project?.pages ?? {}) as UUID[]).filter((key) =>
      !excludedScopes?.has(electricalSettingsPageKey(this.#project!, key) ?? ''))
    const selectedSourcePageKey = sourcePageKey === undefined
      ? currentPageType === 'onewire' ? this.#buildingSettingsPageKey() : undefined
      : sourcePageKey ?? undefined
    if (selectedSourcePageKey) {
      const sourcePageKeys = this.#groundplanPageKeysForSource(selectedSourcePageKey)
      return sourcePageKeys.flatMap((pageKey) => {
        const pageIndex = pageKeys.indexOf(pageKey as UUID)
        if (pageIndex < 0) return []
        const shapes = includeCurrentDocument && pageKey === this.#pageKey
          ? this.#document.shapes
          : this.#nativeStateForPage(pageKey as UUID)?.shapes
        if (!shapes) return []
        const sanitized = sanitizeShapes(shapes, 'groundplan')
        const isolated = sourcePageKeys.length > 1
          ? sanitized.map((shape) => ({
              ...shape,
              groupId: `floorplan:${pageKey}:${shape.groupId ?? shape.id}`
            }))
          : sanitized
        return pageOffset(isolated, pageIndex)
      })
    }
    const currentPageIndex = this.#pageKey ? Math.max(0, pageKeys.indexOf(this.#pageKey)) : 0
    const pageMetadata = this.#project?.pages?.[this.#pageKey]
    const pool: Shape[] = !includeCurrentDocument || currentPageType === 'onewire' || currentPageType === 'circuit-schedule' ||
      !this.#pageKey || !pageKeys.includes(this.#pageKey) || pageMetadata?.heatingPlanOf || pageMetadata?.heatingScheduleOf
      ? [] : pageOffset(this.#document.shapes, currentPageIndex)
    if (!this.#project?.pages) return pool

    for (const [pageIndex, pageKey] of pageKeys.entries()) {
      if (includeCurrentDocument && pageKey === this.#pageKey) continue
      const page = this.#project.pages[pageKey]
      if (page?.pageType === 'onewire' || page.heatingPlanOf || page.heatingScheduleOf) continue
      const state = this.#nativeStateForPage(pageKey as UUID)
      if (!state || !Array.isArray(state.shapes)) continue
      const sanitized = sanitizeShapes(state.shapes, 'groundplan')
      const isolated = pageKeys.filter((key) => {
        const entry = this.#project?.pages[key]
        return entry?.pageType !== 'onewire' && !entry?.heatingPlanOf && !entry?.heatingScheduleOf
      }).length > 1
        ? sanitized.map((shape) => ({
            ...shape,
            groupId: `floorplan:${pageKey}:${shape.groupId ?? shape.id}`
          }))
        : sanitized
      pool.push(...pageOffset(isolated, pageIndex))
    }

    return pool
  }

  analyzeBindings(sourcePageKey?: string): CircuitAnalysis {
    const currentPageType = this.#pageKey ? this.#project?.pages[this.#pageKey]?.pageType : undefined
    let scopedPageKey = sourcePageKey
    if (!scopedPageKey && currentPageType === 'onewire') {
      scopedPageKey = this.#buildingSettingsPageKey() ?? this.#pageKey
    } else if (!scopedPageKey && currentPageType === 'groundplan') {
      scopedPageKey = this.#pageKey
    }
    const settingsPage = scopedPageKey ? this.#buildingSettingsPage(scopedPageKey) : undefined
    const legacySettingsPage = scopedPageKey ? this.#legacyBuildingSettingsPage(scopedPageKey) : undefined
    return this.#oneWireController.analyze(
      scopedPageKey ? this.#groundplanShapePool(true, scopedPageKey) : this.#groundplanShapePool(),
      settingsPage?.electricalProfile ?? legacySettingsPage?.electricalProfile ?? this.#project?.electricalProfile,
      settingsPage?.circuitSpecifications ?? legacySettingsPage?.circuitSpecifications ??
        this.#project?.circuitSpecifications
    )
  }

  #bindingOrigin(bindingId = ''): Point | undefined {
    if (!this.#project || !this.#pageKey || this.#project.pages[this.#pageKey]?.pageType !== 'groundplan') return undefined
    const family = this.#normalizeBindingFamily(bindingId)
    const boardIds = new Set(this.#document.shapes.flatMap((shape) =>
      bindingId && this.#document.selectedIds.has(shape.id) && shape.kind === 'symbol' && shape.electrical?.boardId
        ? [shape.electrical.boardId] : []))
    const boardId = (family ? this.#activeCircuitSpecifications()?.[family]?.boardId : undefined) ??
      (boardIds.size === 1 ? [...boardIds][0] : boardIds.size > 1 ? undefined
        : normalizeElectricalProfile(this.#activeElectricalProfile()).boards?.[0]?.id)
    if (!boardId) return undefined
    const project = {
      ...this.#project,
      pages: {
        ...this.#project.pages,
        [this.#pageKey]: { ...this.#project.pages[this.#pageKey], schema: {
          version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document', payload: this.#nativeDocumentState() }]
        } }
      }
    }
    const location = cableEstimateBoardLocation(project, boardId, floorPlanBoardLocations(project))
    return location?.pageKey === this.#pageKey ? location.position : undefined
  }

  autoNameElectrical(lightingCircuitCount: number): { labeled: number; circuitCount: number; message: string } {
    const currentPageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    if (currentPageType === 'onewire' || currentPageType === 'circuit-schedule') {
      return { labeled: 0, circuitCount: 0, message: uiText('Open a floor plan before automatically naming circuits.', 'Open eerst een grondplan voor automatische kringnamen.') }
    }

    const plan = planAutomaticBindings(this.#document.shapes, lightingCircuitCount, this.#bindingOrigin())
    if (!plan.assignments.size) {
      return { labeled: 0, circuitCount: 0, message: uiText('All recognized electrical symbols already have a label.', 'Alle herkende elektrische symbolen hebben al een label.') }
    }

    this.#document.shapes = this.#document.shapes.map((shape) => {
      const bindingId = plan.assignments.get(shape.id)
      return bindingId ? { ...shape, bindingId } : shape
    })
    this.#pushHistory()
    this.#render()
    return {
      labeled: plan.assignments.size,
      circuitCount: plan.circuitCount,
      message: `Named ${plan.assignments.size} electrical symbols across ${plan.circuitCount} circuits.`
    }
  }

  getBOMRows(): BomRow[] {
    return circuitBomRows(this.analyzeBindings())
  }

  getCircuitScheduleEditorItems(): CircuitScheduleEditorItem[] {
    const scope = this.#project?.pages[this.#pageKey]?.circuitScheduleOf
    if (scope && !this.#project?.pages[scope]) {
      console.error(uiText('Installation for the circuit overview no longer exists.', 'De installatie van het kringenoverzicht bestaat niet meer.'), scope)
      return []
    }
    const project = this.#project && circuitScheduleProject(this.#project, scope)
    return circuitScheduleEditorItems(project, this.#circuitScheduleAnalysis(scope))
  }

  getDossierCircuitPageList() {
    return this.#dossierCircuitPages().map(({ name, type }) => ({ name, type }))
  }

  getDossierCircuitIssues() {
    const scopes = this.#dossierScheduleScopes()
    if (!scopes.length) return this.#circuitScheduleAnalysis().issues
    const excluded = new Set(scopes)
    return [...this.#circuitScheduleAnalysis(undefined, excluded).issues,
      ...scopes.flatMap((scope) => this.#circuitScheduleAnalysis(scope).issues)]
  }

  #dossierScheduleScopes(): string[] {
    const project = this.#project
    return [...new Set(Object.values(project?.pages ?? {}).flatMap((page) =>
      page.circuitScheduleOf && project?.pages[page.circuitScheduleOf] ? [page.circuitScheduleOf] : []))]
  }

  #dossierCircuitPages() {
    const project = this.#project
    const scopes = this.#dossierScheduleScopes()
    const excluded = scopes.length ? new Set(scopes) : undefined
    const legacy = project && excluded ? legacyCircuitScheduleProject(project, excluded) : project
    const hasLegacy = !excluded || Object.values(legacy?.pages ?? {}).some((page) =>
      (page.pageType === 'groundplan' || page.pageType === 'onewire' || !page.pageType) &&
      !page.heatingPlanOf && !page.heatingScheduleOf)
    const makePages = (source: Project | null, analysis: CircuitAnalysis, scope?: string) => {
      const { pages, items } = buildCircuitSchedulePages(source, analysis)
      const cabinetPages = buildCabinetLayoutPages(source, items)
      if (!source) return [...pages, ...cabinetPages]
      const key = this.#pageKey
      const activeFloor = key && source.pages[key]?.pageType === 'groundplan'
        ? { key, state: this.#nativeDocumentState() } : undefined
      const estimates = estimateCircuitCables(source, items, activeFloor)
      const result = [...pages, ...cabinetPages, ...buildCableEstimatePages(source, estimates, items)]
      return scope ? result.map((page) => ({ ...page, name: `${page.name} - ${project!.pages[scope].name}` })) : result
    }
    return [
      ...(hasLegacy ? makePages(legacy, this.#circuitScheduleAnalysis(undefined, excluded)) : []),
      ...scopes.flatMap((scope) => {
        const scoped = circuitScheduleProject(project!, scope)
        const source = { ...scoped, name: `${scoped.name} - ${project!.pages[scope].name}` }
        return makePages(source, this.#circuitScheduleAnalysis(scope), scope)
      })
    ]
  }

  #circuitScheduleAnalysis(scope?: string, excludedScopes?: ReadonlySet<string>): CircuitAnalysis {
    const shapes: Shape[] = []
    for (const [pageKey, page] of Object.entries(this.#project?.pages ?? {})) {
      if (page.pageType !== 'onewire') continue
      if (scope && electricalSettingsPageKey(this.#project!, pageKey) !== scope && pageKey !== scope) continue
      if (excludedScopes?.has(electricalSettingsPageKey(this.#project!, pageKey) ?? '')) continue
      if (pageKey === this.#pageKey) shapes.push(...this.#document.shapes)
      else {
        const state = this.#nativeStateForPage(pageKey as UUID)
        if (state) shapes.push(...sanitizeShapes(state.shapes, 'onewire'))
      }
    }
    const project = this.#project && circuitScheduleProject(this.#project, scope)
    return analyzeCircuitSchedule(this.#groundplanShapePool(true, scope ?? null, excludedScopes), shapes,
      project?.electricalProfile, project?.circuitSpecifications)
  }

  generateAutoOneWire(pageIndex = 0, regenerationSources?: readonly Shape[]): {
    generated: boolean
    circuitCount: number
    pageCount?: number
    message?: string
  } {
    const currentPageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    if (currentPageType !== 'onewire') {
      return { generated: false, circuitCount: 0, message: uiText('Open a one-wire page before generating.', 'Open eerst een eendraadsblad om te genereren.') }
    }

    const analysis = this.analyzeBindings()
    if (!analysis.valid) {
      const detail = analysis.issues.find((issue) => issue.severity === 'error')?.message
      return {
        generated: false,
        circuitCount: analysis.totalGroups,
        message: detail ?? uiText('No valid bound floor-plan circuits were found.', 'Geen geldige gekoppelde kringen gevonden.')
      }
    }

    const { generated: pageGenerated, retained: retainedShapes } =
      this.#oneWireController.partitionRegenerationShapes(this.#document.shapes.filter((shape) =>
        shape.locked || shape.sourceLink?.role !== 'overflow-reference'))
    const previousGenerated = regenerationSources ? [...regenerationSources, ...pageGenerated] : pageGenerated
    const previousShapes = this.#document.shapes
    const previousSelectedId = this.#document.selectedId
    const previousSelectedIds = this.#document.selectedIds

    try {
      this.#document.shapes = [...retainedShapes]
      const safeArea = this.#safeAreaRect()
      const horizontalInset = Math.min(24, safeArea.width / 4)
      const railWidth = Math.max(1, safeArea.width - 2 * horizontalInset)
      const railStartX = safeArea.x + (safeArea.width - railWidth) / 2
      const railEndX = railStartX + railWidth
      const usableWidth = Math.max(1, railEndX - railStartX)
      const usableHeight = Math.max(ONE_WIRE_FIRST_ROW_OFFSET_Y, safeArea.height)
      const groupsByBoard = new Map(circuitGroupsByBoard(analysis.groups).map((groups) => [
        boardCircuitKey(groups[0].specification.boardId ?? 'main', groups[0].family), groups
      ]))
      const layoutPlan = this.#oneWireController.plan(
        [...groupsByBoard].map(([key, groups]) => {
          const railIds = new Set(groups.map((group) => group.specification.railId).filter(Boolean))
          const boardId = groups[0].specification.boardId
          const railId = railIds.size === 1 ? [...railIds][0] : undefined
          return {
            family: key,
            circuitCount: groups.length,
            ...(boardId ? { boardId } : {}),
            ...(railId ? { railId } : {})
          }
        }),
        usableWidth,
        usableHeight,
        (key, circuitStart, circuitCount) => {
          const familyGroups = groupsByBoard.get(key)!.slice(circuitStart, circuitStart + circuitCount)
          const family = familyGroups[0].family
          let sequence = 0
          const preview = buildKamrailCircuitBundle({
            rail: { id: 'measure-rail', kind: 'line', start: { x: -usableWidth, y: oneWireRailYForRows(1, safeArea) },
              end: { x: usableWidth, y: oneWireRailYForRows(1, safeArea) } },
            anchorX: 0,
            options: this.#oneWireFamilyOptions(family, familyGroups),
            familyComponents: this.#groundplanComponentsForFamily(family, { groups: familyGroups }),
            minimumRowY: safeArea.y,
            nextShapeId: () => `measure-${++sequence}`,
            oneWireComponentSymbol: (kind) => this.#oneWireComponentSymbol(kind),
            oneWireSymbolScale: (path, kind) => this.#oneWireSymbolScale(path, kind),
            symbolContentBounds,
            branchStroke: ONEWIRE_BRANCH_STROKE
          })
          if (!preview) throw new Error(`Unable to measure one-wire family ${family}.`)
          const ink = preview.shapes.filter((shape) => !shape.hidden && shape.sourceLink?.role !== 'description')
            .map(oneWireLayoutBounds)
          return { family: key, anchorX: 0, minX: Math.min(...ink.map((box) => box.x)),
            maxX: Math.max(...ink.map((box) => box.x + box.width)), ink }
        }
      )
      const topology = this.#activeOneWireTopology()
      const topologyPage = Boolean(topology) && pageIndex === 0
      const circuitPageIndex = topology ? pageIndex - 1 : pageIndex
      const totalPageCount = layoutPlan.pageCount + (topology ? 1 : 0)
      const electricalSheetNumber = (layoutPageIndex: number) =>
        oneWireDestinationPageNumber(this.#project, layoutPageIndex, Boolean(topology),
          this.#project ? oneWireInstallationRootKey(this.#project, this.#pageKey) ?? this.#pageKey : undefined)
      const destinationSheetLabels = this.#oneWireController.destinationSheetLabels(
        layoutPlan.placements,
        electricalSheetNumber
      )
      const visiblePlacements = topologyPage
        ? []
        : layoutPlan.placements.filter((placement) => placement.pageIndex === circuitPageIndex)
      if (!topologyPage && !visiblePlacements.length) {
        this.#document.shapes = previousShapes
        return {
          generated: false,
          circuitCount: analysis.totalGroups,
          pageCount: totalPageCount,
          message: uiText('No circuits are assigned to this one-wire page.', 'Geen kringen aan dit eendraadsblad toegewezen.')
        }
      }

      const rails = new Map<number, LineShape>()
      if (topologyPage && topology) {
        const busWidth = Math.min(620, this.#worldWidth - 240)
        const busY = safeArea.y + safeArea.height * 0.55
        const topologyBus: LineShape = {
          id: nextShapeId(),
          kind: 'line',
          start: { x: (this.#worldWidth - busWidth) / 2, y: busY },
          end: { x: (this.#worldWidth + busWidth) / 2, y: busY },
          stroke: ONEWIRE_BRANCH_STROKE,
          strokeWidth: KAMRAIL_STROKE_WIDTH,
          groupId: `onewire-topology-${nextShapeId()}`,
          generationKey: 'board:main:topology:bus',
          sourceLink: { kind: 'board', id: 'main', role: 'topology-bus' }
        }
        this.#document.shapes.push(topologyBus)
        const evGroup = analysis.groups.find((group) =>
          group.components.some((component) =>
            /(?:elektrische\s+(?:wagen|auto)|laadpaal|wallbox|\bev\b)/i.test(
              `${component.name} ${component.path ?? ''}`
            )
          )
        )
        const evComponent = evGroup?.components.find(
          (component) =>
            Boolean(component.path) &&
            /(?:elektrische\s+(?:wagen|auto)|laadpaal|wallbox|\bev\b)/i.test(`${component.name} ${component.path}`)
        )
        this.#document.shapes.push(
          ...buildOneWireTopology(topology, topologyBus, nextShapeId, {
            rcdTypesByRole: oneWireTopologyRcdTypes(previousGenerated),
            breakingCapacitiesByRole: oneWireTopologyBreakingCapacities(previousGenerated),
            descriptionsByRole: oneWireTopologyDescriptions(previousGenerated),
            gridProtectionCurrentA: this.#activeMainFuseA(),
            gridVoltageLabel: electricalSupplyLabel(this.#activeElectricalProfile()),
            defaultPoles: this.#activeElectricalProfile()?.defaultPoles,
            phaseConfiguration: this.#activeElectricalProfile()?.phaseConfiguration,
            protectionManufacturer: 'Schneider Electric',
            destinationSheetLabels,
            ...(evGroup && evComponent?.path
              ? {
                  ev: {
                    bindingId: evGroup.bindingId,
                    name: evComponent.name,
                    path: evComponent.path,
                    scale: oneWireSymbolScaleFor(evComponent.path) ?? 1.35
                  }
                }
              : {})
          })
        )
      } else {
        for (const railIndex of new Set(visiblePlacements.map((placement) => placement.railIndex))) {
          const placement = visiblePlacements.find((candidate) => candidate.railIndex === railIndex)
          const boardId = placement?.boardId ?? 'main'
          const railId = placement?.railId
          const destinationId = railId ? `${boardId}:${railId}` : boardId
          const railPlacements = visiblePlacements.filter((candidate) => candidate.railIndex === railIndex)
          const rows = Math.max(
            1,
            ...railPlacements.map((candidate) => Math.ceil(candidate.circuitCount / 2))
          )
          const railY = oneWireRailYForRows(rows, safeArea)
          const rail: LineShape = {
            id: nextShapeId(),
            kind: 'line',
            start: { x: railStartX, y: railY },
            end: { x: railEndX, y: railY },
            stroke: ONEWIRE_BRANCH_STROKE,
            strokeWidth: KAMRAIL_STROKE_WIDTH,
            groupId: `onewire-kamrail-${nextShapeId()}`,
            generationKey: `board:${boardId}:rail:${railId ?? railIndex}`,
            sourceLink: {
              kind: 'board',
              id: boardId,
              role: railId ? `rail:${destinationId}` : `board:${destinationId}`
            }
          }
          rails.set(railIndex, rail)
          this.#document.shapes.push(rail)
        }
      }

      let generatedFamilies = 0
      for (const placement of visiblePlacements) {
        const familyGroups = groupsByBoard.get(placement.family)!
          .slice(placement.circuitStart, placement.circuitStart + placement.circuitCount)
        const family = familyGroups[0].family
        const rail = rails.get(placement.railIndex)
        if (!rail) throw new Error(`Missing one-wire rail ${placement.railIndex}.`)
        const x = rail.start.x + (placement.anchorOffset ?? placement.centerOffset - placement.requiredWidth / 2 + 30)
        const generated = this.#addKamrailCircuitBundle(rail, x, this.#oneWireFamilyOptions(family, familyGroups), { groups: familyGroups })
        if (!generated) throw new Error(`Unable to generate one-wire family ${family}.`)
        generatedFamilies += 1
      }
      if (generatedFamilies !== visiblePlacements.length) {
        throw new Error(uiText('One-wire regeneration produced an incomplete result.', 'Het nieuwe eendraadschema is onvolledig.'))
      }
      const familyGap = visiblePlacements[0]?.familyGap
      this.#compactExistingOneWireRail(false, undefined, undefined, familyGap)

      const freshGenerated = this.#document.shapes.slice(retainedShapes.length)
      const reconciled = this.#oneWireController.reconcile(previousGenerated, freshGenerated)
      this.#document.shapes = [...retainedShapes, ...reconciled.shapes]
      this.#layoutOneWireLabels(true, familyGap)
      this.#document.shapes = alignOneWireContent(this.#document.shapes, safeArea).shapes
      this.#document.selectedId = null
      this.#document.selectedIds = new Set()

      this.#redistributeOverflow(true)
      this.#pushHistory()
      this.#render()
      return {
        generated: true,
        circuitCount: analysis.totalGroups,
        pageCount: totalPageCount
      }
    } catch (error) {
      this.#document.shapes = previousShapes
      this.#document.selectedId = previousSelectedId
      this.#document.selectedIds = previousSelectedIds
      this.#render()
      console.error(uiText('One-wire regeneration failed; keeping the existing drawing.', 'Genereren mislukt. De bestaande tekening blijft behouden.'), error)
      return {
        generated: false,
        circuitCount: analysis.totalGroups,
        message: error instanceof Error ? error.message : uiText('One-wire regeneration failed.', 'Eendraadschema genereren mislukt.')
      }
    }
  }

  #groundplanComponentsForFamily(family: string, analysis: Pick<CircuitAnalysis, 'groups'> = this.analyzeBindings()): Array<{
    bindingId: string
    kind: 'switch' | 'load' | 'empty'
    sourceShapeId?: string
    sourcePath?: string
    sourceName?: string
    socketCount?: number
    breakerCurrentA: number
    cableSectionMm2: number
    poles: number
    breakerCurve?: string
  }> {
    const entries: Array<{
      bindingId: string
      kind: 'switch' | 'load' | 'empty'
      sourceShapeId?: string
      sourcePath?: string
      sourceName?: string
      socketCount?: number
      breakerCurrentA: number
      cableSectionMm2: number
      poles: number
      breakerCurve?: string
    }> = []
    for (const group of analysis.groups.filter((candidate) => candidate.family === family)) {
      const drawable = group.components.filter(
        (
          component
        ): component is CircuitComponent & { role: 'switch' | 'load' | 'protection' | 'junction'; path: string } =>
          ((component.role === 'switch' || component.role === 'load' || component.role === 'protection') &&
            Boolean(component.path)) ||
          (component.role === 'junction' &&
            Boolean(component.path) &&
            (isDistributionBoardDevice(component.name, component.path) ||
              isJunctionBoxDevice(component.name, component.path)))
      )
      if (drawable.length === 0) {
        entries.push({
          ...group.specification,
          bindingId: group.bindingId,
          kind: 'empty',
          breakerCurrentA: group.specification.breakerCurrentA,
          cableSectionMm2: group.specification.cableSectionMm2,
          poles: group.specification.poles,
          breakerCurve: group.specification.breakerCurve
        })
        continue
      }
      for (const component of drawable) {
        const sourcePath =
          component.role === 'protection' ? oneWireProtectionSymbolPath(component.name, component.path) : component.path
        entries.push({
          ...group.specification,
          bindingId: group.bindingId,
          kind: component.role === 'switch' ? 'switch' : 'load',
          sourceShapeId: component.shapeId,
          breakerCurrentA: group.specification.breakerCurrentA,
          cableSectionMm2: group.specification.cableSectionMm2,
          poles: group.specification.poles,
          breakerCurve: group.specification.breakerCurve,
          sourcePath,
          sourceName: component.name,
          socketCount: component.socketCount
        })
      }
    }
    return entries
  }

  #addKamrailCircuitBundle(
    rail: LineShape,
    anchorX: number,
    options: {
      amps: number
      cableSectionMm2?: number
      cableConductors?: number
      hasProtectiveConductor?: boolean
      cableFireClass?: string
      cableType?: string
      cableInstallation?: 'conduit' | 'conduit-recessed' | 'without-conduit' | 'on-wall' | 'recessed' | 'underground'
      showCableInstallation?: boolean
      breakerCurve?: 'B' | 'C' | 'D' | 'other'
      breakingCapacityA?: number
      poles?: number
      phaseConfiguration?: 'single-phase' | 'three-phase' | 'L1+N' | 'L2+N' | 'L3+N' | 'L1+L2+L3+N'
      manufacturer?: string
      neutralPosition?: 'left' | 'right'
      showPhaseLabel?: boolean
      family: string
      autoIncludeFamily: boolean
      omitBreaker?: boolean
      hideFamilyLabel?: boolean
      allowEmptyFamily?: boolean
      bindingIds?: string[]
    },
    analysis?: Pick<CircuitAnalysis, 'groups'>
  ): boolean {
    const requestedX = Math.round(anchorX / GRID_SIZE) * GRID_SIZE
    const includedBindings = options.bindingIds?.length ? new Set(options.bindingIds) : null
    const familyComponents = options.autoIncludeFamily
      ? this.#groundplanComponentsForFamily(options.family, analysis).filter(
          (component) => !includedBindings || includedBindings.has(component.bindingId)
        )
      : []
    if (options.allowEmptyFamily && familyComponents.length === 0) {
      familyComponents.push({
        bindingId: options.family,
        kind: 'empty',
        breakerCurrentA: options.amps,
        cableSectionMm2: options.cableSectionMm2 ?? 2.5,
        poles: options.poles ?? 2,
        breakerCurve: options.breakerCurve ?? 'C'
      })
    }
    const result = buildKamrailCircuitBundle({
      rail,
      anchorX: requestedX,
      options,
      familyComponents,
      minimumRowY: this.#safeAreaRect().y,
      nextShapeId,
      oneWireComponentSymbol: (kind) => this.#oneWireComponentSymbol(kind),
      oneWireSymbolScale: (path, kind) => this.#oneWireSymbolScale(path, kind),
      symbolContentBounds,
      branchStroke: ONEWIRE_BRANCH_STROKE
    })

    if (!result) return false
    const horizontalPoints = (shapes: readonly Shape[]): number[] =>
      shapes.flatMap((shape) => {
        if (shape.hidden) return []
        const bounds = oneWireLayoutBounds(shape)
        return [bounds.x, bounds.x + bounds.width]
      })
    const sourceSignature = options.autoIncludeFamily && familyComponents.some((component) => component.sourceShapeId)
      ? oneWireSourceSignature(familyComponents) : undefined
    const bundledShapes = result.shapes.map((shape): Shape => ({
      ...shape, oneWireRailId: rail.id,
      ...(shape.sourceLink?.role === 'breaker' && sourceSignature ? { oneWireSourceSignature: sourceSignature } : {})
    }))
    const newPoints = horizontalPoints(bundledShapes)
    const railFamilies = new Set(
      this.#document.shapes.flatMap((shape) => {
        if (shape.kind !== 'symbol' || shape.sourceLink?.role !== 'breaker') return []
        const terminal = oneWireSymbolTerminalInfo(shape.path, shape.scale)?.bottom
        const terminalY = shape.position.y + (terminal?.y ?? 0)
        const family = this.#normalizeBindingFamily(shape.bindingId ?? '')
        return family && Math.abs(terminalY - rail.start.y) <= (rail.strokeWidth ?? KAMRAIL_STROKE_WIDTH)
          ? [family]
          : []
      })
    )
    const occupiedPoints = horizontalPoints(
      this.#document.shapes.filter((shape) => {
        if (!shape.groupId?.startsWith('onewire-') || this.#isKamrailShape(shape)) return false
        if (shape.oneWireRailId) return shape.oneWireRailId === rail.id
        const family = this.#normalizeBindingFamily(shape.bindingId ?? '')
        return Boolean(family && railFamilies.has(family))
      })
    )
    const dx =
      occupiedPoints.length && newPoints.length
        ? Math.max(0, this.#oneWireController.appendFamilyOffset(Math.min(...newPoints), Math.max(...occupiedPoints)))
        : 0
    const placedShapes = dx ? bundledShapes.map((shape) => translateShape(shape, dx, 0)) : bundledShapes
    this.#document.shapes.push(...placedShapes)
    this.#document.selectedId = result.selectedId
    this.#document.selectedIds = new Set(result.createdIds)
    this.#oneWireBindingId = this.#nextOneWireBindingId()
    return true
  }

  #oneWireFamilyOptions(family: string, groups: CircuitAnalysis['groups']) {
    return {
      amps: Math.max(...groups.map((group) => group.specification.breakerCurrentA)),
      cableSectionMm2: Math.max(...groups.map((group) => group.specification.cableSectionMm2)),
      cableConductors: Math.max(...groups.map((group) => group.specification.cableConductors)),
      hasProtectiveConductor: groups[0]?.specification.hasProtectiveConductor ?? true,
      cableFireClass: groups[0]?.specification.cableFireClass,
      cableType: groups[0]?.specification.cableType ?? 'VOB',
      cableInstallation: groups[0]?.specification.cableInstallation ?? 'conduit-recessed',
      showCableInstallation: groups[0]?.specification.showCableInstallation ?? true,
      breakerCurve: groups[0]?.specification.breakerCurve ?? 'C',
      breakingCapacityA: groups[0]?.specification.breakingCapacityA,
      poles: Math.max(...groups.map((group) => group.specification.poles)),
      phaseConfiguration: groups[0]?.specification.phaseConfiguration,
      manufacturer: groups[0]?.specification.manufacturer ?? 'Schneider Electric',
      neutralPosition: groups[0]?.specification.neutralPosition ?? 'left',
      showPhaseLabel: groups[0]?.specification.showPhaseLabel ?? true,
      family,
      autoIncludeFamily: true,
      omitBreaker: family.toUpperCase() === 'ALSB' && groups.some((group) =>
        group.components.some((component) => component.path && isDistributionBoardDevice(component.name, component.path))),
      bindingIds: groups.map((group) => group.bindingId)
    }
  }

  #nearestKamrail(point: Point): { rail: LineShape; point: Point } | null {
    const SNAP_RADIUS = 72
    let best: { rail: LineShape; point: Point } | null = null
    let bestDistance = SNAP_RADIUS

    for (const shape of this.#document.shapes) {
      if (shape.kind !== 'line') continue
      if (!this.#isKamrailShape(shape)) continue
      const closest = this.#closestPointOnSegment(point, shape.start, shape.end)
      const distance = Math.hypot(point.x - closest.x, point.y - closest.y)
      if (distance >= bestDistance) continue
      bestDistance = distance
      best = { rail: shape, point: closest }
    }

    return best
  }

  #createKamrailAt(point: Point): boolean {
    const snapped = this.#snapPoint(point)
    const groupId = `onewire-kamrail-${nextShapeId()}`
    const railStart: Point = { x: snapped.x - KAMRAIL_HALF_LENGTH, y: snapped.y }
    const railEnd: Point = { x: snapped.x + KAMRAIL_HALF_LENGTH, y: snapped.y }

    const rail: LineShape = {
      id: nextShapeId(),
      kind: 'line',
      start: railStart,
      end: railEnd,
      stroke: ONEWIRE_BRANCH_STROKE,
      strokeWidth: KAMRAIL_STROKE_WIDTH,
      groupId
    }

    this.#document.shapes.push(rail)
    this.#document.selectedId = rail.id
    this.#document.selectedIds = new Set([rail.id])
    return true
  }

  #manualDifferentialWire(symbol: SymbolShape, outgoingSide: 'top' | 'bottom' = 'top'): LineShape | null {
    if (symbol.sourceLink?.role !== 'differential' ||
      this.#document.shapes.some((shape) => shape.kind === 'line' &&
        shape.sourceLink?.kind === symbol.sourceLink?.kind &&
        shape.sourceLink.id === symbol.sourceLink?.id && shape.sourceLink.role === 'differential-wire')) return null
    const terminal = oneWireSymbolTerminalInfo(symbol.path, symbol.scale)?.[outgoingSide]
    if (!terminal) return null
    const radians = (symbol.rotation ?? 0) * Math.PI / 180
    const transform = (point: Point) => {
      const x = point.x * (symbol.flipX ? -1 : 1)
      const y = point.y * (symbol.flipY ? -1 : 1)
      return { x: x * Math.cos(radians) - y * Math.sin(radians), y: x * Math.sin(radians) + y * Math.cos(radians) }
    }
    const terminalOffset = transform(terminal)
    const direction = transform({ x: 0, y: outgoingSide === 'top' ? -1 : 1 })
    const start = { x: symbol.position.x + terminalOffset.x, y: symbol.position.y + terminalOffset.y }
    return {
      id: nextShapeId(),
      kind: 'line',
      start,
      end: { x: start.x + direction.x * 180, y: start.y + direction.y * 180 },
      stroke: ONEWIRE_BRANCH_STROKE,
      strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
      connection: { ...ONE_WIRE_DIFFERENTIAL_CABLE_DEFAULTS },
      oneWireRailId: symbol.oneWireRailId,
      sourceLink: { kind: 'circuit', id: symbol.sourceLink.id, role: 'differential-wire' }
    }
  }

  #ensureManualDifferentialWires(shapes: Shape[]): Shape[] {
    let updated = shapes
    for (const symbol of shapes.filter((shape): shape is SymbolShape =>
      shape.kind === 'symbol' && shape.sourceLink?.role === 'differential')) {
      if (updated === shapes) updated = [...shapes]
      const connector = shapes.find((shape): shape is LineShape => shape.kind === 'line' &&
        shape.sourceLink?.role === 'connector' && shape.sourceLink.id === symbol.sourceLink?.id &&
        shape.oneWireRailId === symbol.oneWireRailId)
      const radians = (symbol.rotation ?? 0) * Math.PI / 180
      const flip = symbol.flipY ? -1 : 1
      const direction = { x: Math.sin(radians) * flip, y: -Math.cos(radians) * flip }
      const topSide = Math.abs(direction.x) > Math.abs(direction.y)
        ? direction.x < 0 ? 'left' : 'right' : direction.y < 0 ? 'top' : 'bottom'
      const top = oneWireSymbolConnectionAnchors(symbol).find((anchor) => anchor.side === topSide)?.point
      const connectedAtTop = connector && top &&
        [connector.start, connector.end].some((point) => Math.hypot(point.x - top.x, point.y - top.y) < 0.01)
      const wire = this.#manualDifferentialWire(symbol, connectedAtTop ? 'bottom' : 'top')
      if (wire) updated.push(wire)
    }
    return updated
  }

  #composeOneWireOnKamrailAt(point: Point): boolean {
    if (this.#oneWireComposeKind === 'kamrail') return false
    const railAnchor = this.#nearestKamrail(point)
    if (!railAnchor) return false

    // Keep room for another breaker/device at either end of a manually drawn
    // busbar. Extend the existing rail before placing a component when the
    // snapped point is too close to an endpoint.
    const rail = railAnchor.rail
    const minX = Math.min(rail.start.x, rail.end.x)
    const maxX = Math.max(rail.start.x, rail.end.x)
    const edgeClearance = 64
    const extension = 160
    if (railAnchor.point.x - minX < edgeClearance) {
      rail.start = { ...rail.start, x: Math.max(0, minX - extension) }
    } else if (maxX - railAnchor.point.x < edgeClearance) {
      rail.end = { ...rail.end, x: Math.min(this.#worldWidth, maxX + extension) }
    }

    const component = this.#oneWireComponentSymbol(this.#oneWireComposeKind)
    const scale = this.#oneWireSymbolScale(component.path, this.#oneWireComposeKind)
    const placeBelowRail = this.#oneWireComposeKind === 'differential' && point.y > railAnchor.point.y
    const rotation = oneWireSymbolRotationFor(component.path)
    const node = oneWireSymbolNodeInfo(component.path, scale, rotation)
    const breakerTerminal =
      this.#oneWireComposeKind === 'breaker' || this.#oneWireComposeKind === 'differential'
        ? oneWireSymbolTerminalInfo(component.path, scale)?.[placeBelowRail ? 'top' : 'bottom'] : undefined
    const attachmentOffset = breakerTerminal ?? node?.offset
    const gap = breakerTerminal ? ONE_WIRE_PROTECTION_RAIL_GAP : KAMRAIL_ATTACH_OFFSET
    const targetNode: Point = {
      x: railAnchor.point.x,
      y: railAnchor.point.y + (placeBelowRail ? gap : -gap)
    }

    const differential = this.#oneWireComposeKind === 'differential'
    const bindingId = differential ? undefined : this.#oneWireBindingId
    const groupId = differential ? undefined : `onewire-${nextShapeId()}`

    const symbol = withDifferentialDefaults({
      id: nextShapeId(),
      kind: 'symbol',
      position: attachmentOffset
        ? { x: targetNode.x - attachmentOffset.x, y: targetNode.y - attachmentOffset.y }
        : targetNode,
      name: component.name,
      path: component.path,
      scale,
      bindingId,
      groupId,
      oneWireRailId: rail.id
    }, this.#activeElectricalProfile())
    if (typeof rotation === 'number') symbol.rotation = rotation
    // A distribution RCD owns its two wires without consuming a circuit number.
    const linkId = bindingId ?? symbol.id
    symbol.sourceLink = { kind: 'circuit', id: linkId, role: this.#oneWireComposeKind }
    const contentBounds = symbolContentBounds(symbol)

    const cutHalfWidth = node?.cutHalfWidth
    const connectorEndY = breakerTerminal
      ? targetNode.y
      : placeBelowRail
        ? cutHalfWidth === null
          ? targetNode.y
          : targetNode.y - (cutHalfWidth ?? 0)
        : cutHalfWidth === null
          ? targetNode.y
          : targetNode.y + (cutHalfWidth ?? 0)
    const connector: LineShape = {
      id: nextShapeId(),
      kind: 'line',
      connection: { kind: 'wire', showLabel: false },
      start: {
        x: targetNode.x,
        y: railAnchor.point.y + (this.#oneWireComposeKind === 'differential'
          ? 0 : ((placeBelowRail ? 1 : -1) * (rail.strokeWidth ?? KAMRAIL_STROKE_WIDTH)) / 2)
      },
      end: { x: targetNode.x, y: connectorEndY },
      stroke: ONEWIRE_BRANCH_STROKE,
      strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
      bindingId,
      groupId,
      oneWireRailId: rail.id,
      sourceLink: { kind: 'circuit', id: linkId, role: 'connector' }
    }

    const labelText = bindingId ?? ''
    const label: TextShape = {
      ...createTextShape(
        nextShapeId(),
        {
          x: contentBounds.x + contentBounds.width + 12,
          y: placeBelowRail
            ? contentBounds.y + contentBounds.height / 2 + 4
            : contentBounds.y + contentBounds.height / 2 - 6
        },
        labelText
      ),
      fill: '#000000',
      bindingId,
      groupId,
      oneWireRailId: rail.id,
      sourceLink: { kind: 'circuit', id: linkId, role: 'label' }
    }

    const differentialWire = this.#oneWireComposeKind === 'differential'
      ? this.#manualDifferentialWire(symbol, placeBelowRail ? 'bottom' : 'top') : null
    this.#document.shapes.push(connector, symbol, ...(differentialWire ? [differentialWire] : []),
      ...(this.#oneWireComposeKind === 'differential' ? [] : [label]))
    this.#document.selectedId = symbol.id
    this.#document.selectedIds = new Set(this.#oneWireComposeKind === 'differential'
      ? [symbol.id] : [connector.id, symbol.id, label.id])
    if (!differential) this.#oneWireBindingId = this.#nextOneWireBindingId()
    return true
  }

  #composeOneWireAt(point: Point, useDirectional = false): boolean {
    const anchor = this.#nearestElectricalAnchor(point)
    if (!anchor.snapped || !anchor.hostSymbol || !anchor.side) return false

    const hostBounds = shapeBounds(anchor.hostSymbol)
    const hostCx = hostBounds.x + hostBounds.width / 2
    const hostCy = hostBounds.y + hostBounds.height / 2
    const dx = point.x - hostCx
    const dy = point.y - hostCy

    // Strong horizontal preference: default to left/right and only use top/bottom
    // when cursor is almost perfectly above/below the host center.
    const preferredHorizontalSide: 'left' | 'right' = dx < 0 ? 'left' : 'right'

    // Directional intent: derive attachment side from cursor offset vs host center
    // unless Shift is held (forces nearest anchor side).
    let side = anchor.side
    if (useDirectional) {
      if (Math.abs(dx) >= 6 || Math.abs(dx) >= Math.abs(dy) * 0.5) {
        side = preferredHorizontalSide
      } else {
        side = dy < 0 ? 'top' : 'bottom'
      }
    } else if (side === 'top' || side === 'bottom') {
      side = preferredHorizontalSide
    }

    const component = this.#oneWireComponentSymbol(this.#oneWireComposeKind)
    const scale = this.#oneWireSymbolScale(component.path, this.#oneWireComposeKind)
    const hostAnchors = this.#symbolConnectionAnchors(anchor.hostSymbol)
    const hasFixedTerminals = Boolean(oneWireSymbolTerminalInfo(anchor.hostSymbol.path, anchor.hostSymbol.scale))
    const attachAnchor = hasFixedTerminals ? null : hostAnchors.find((a) => a.side === side) ?? hostAnchors[0]
    const attachPoint = attachAnchor?.point ?? anchor.point
    const bindingId = this.#oneWireComposeKind === 'differential' ? undefined :
      anchor.hostSymbol.bindingId ?? this.#oneWireBindingId
    const groupId = anchor.hostSymbol.groupId ?? `onewire-${nextShapeId()}`
    const symbolId = nextShapeId()
    const placed = positionOneWireSymbolForConnection({
      id: symbolId,
      kind: 'symbol',
      position: { x: 0, y: 0 },
      name: component.name,
      path: component.path,
      scale,
      rotation: oneWireSymbolRotationFor(component.path),
      strokeWidth: oneWireSymbolStrokeWidthFor(component.path, scale),
      bindingId,
      groupId,
      oneWireRailId: anchor.hostSymbol.oneWireRailId,
      sourceLink: { kind: 'circuit', id: bindingId ?? symbolId, role: this.#oneWireComposeKind }
    }, attachPoint, side, anchor.hostSymbol)
    const newSymbol = withDifferentialDefaults(placed.symbol, this.#activeElectricalProfile())
    const connectorEnd = placed.connection
    const connector: LineShape = {
      id: nextShapeId(),
      kind: 'line',
      start: attachPoint,
      end: connectorEnd,
      stroke: '#000000',
      strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
      bindingId,
      groupId,
      oneWireRailId: anchor.hostSymbol.oneWireRailId
    }

    const differentialWire = this.#oneWireComposeKind === 'differential'
      ? this.#manualDifferentialWire(newSymbol) : null
    this.#document.shapes.push(connector, newSymbol, ...(differentialWire ? [differentialWire] : []))
    this.#document.selectedId = newSymbol.id
    this.#document.selectedIds = new Set([connector.id, newSymbol.id])
    return true
  }

  #snapOneWirePoint(point: Point): { point: Point; snapped: boolean } {
    const SNAP_RADIUS = 24
    let bestX = point.x
    let bestY = point.y
    let bestXDist = SNAP_RADIUS
    let bestYDist = SNAP_RADIUS
    let snapType: 'none' | 'x' | 'y' | 'both' = 'none'

    // Snap to existing one-wire circuit X positions (columns) and bus bar Y
    for (const shape of this.#document.shapes) {
      if (shape.kind === 'symbol' && shape.bindingId) {
        for (const cp of this.#symbolConnectionPoints(shape)) {
          const xDist = Math.abs(cp.x - point.x)
          if (xDist < bestXDist) {
            bestXDist = xDist
            bestX = cp.x
            snapType = snapType === 'y' ? 'both' : 'x'
          }
        }
      }
      // Snap Y to horizontal bus bar lines (lines without binding ID)
      if (shape.kind === 'line' && !shape.bindingId) {
        for (const pt of [shape.start, shape.end]) {
          const yDist = Math.abs(pt.y - point.y)
          if (yDist < bestYDist) {
            bestYDist = yDist
            bestY = pt.y
            snapType = snapType === 'x' ? 'both' : 'y'
          }
        }
      }
    }

    const snapped = snapType !== 'none'
    return {
      point: {
        x: snapType === 'x' || snapType === 'both' ? bestX : point.x,
        y: snapType === 'y' || snapType === 'both' ? bestY : point.y
      },
      snapped
    }
  }

  #setShape(shape: Shape) {
    const index = this.#document.shapes.findIndex((item) => item?.id === shape.id)
    if (index < 0) return
    this.#document.shapes[index] = shape
  }

  #setShapes(shapes: Shape[]) {
    if (!shapes.length) return
    const updates = new Map(shapes.map((shape) => [shape.id, shape]))
    this.#document.shapes = this.#document.shapes.map((shape) => updates.get(shape.id) ?? shape)
  }

  #shapeTemplate(shape: Shape, selected: boolean, extraClass = '') {
    // Sizing a draft is a pointer preview, not a new layout calculation on
    // every mouse movement. Calculate its tubes when the zone is committed.
    const preview = extraClass === 'draft' && shape.heating?.kind === 'zone' ? { ...shape, heating: undefined } : shape
    const content = shapeTemplate(preview, selected, extraClass, this.#symbolStrokeWidth,
      shape.heating?.kind === 'zone' ? heatingObstacleBounds(this.#document.shapes, shapeBounds, shape.heating.drawingScale) : [], this.#document.shapes,
      extraClass !== 'draft')
    if (this.#highlightedHeatingCircuit && !shape.hidden && shape.heating?.kind === 'pipe') {
      const active = shape.heating.circuitId === this.#highlightedHeatingCircuit
      return svg`<g class=${active ? 'heating-circuit-highlight' : 'heating-circuit-muted'}
        data-highlighted-circuit=${active ? this.#highlightedHeatingCircuit : nothing}>${content}</g>`
    }
    return content
  }

  #bindingLabelsTemplate() {
    return bindingLabelsTemplate(this.#document.shapes)
  }

  #selectedOutlineTemplate(selection: Shape | readonly Shape[] | null) {
    return selectedOutlineTemplate(selection)
  }

  #safeAreaTemplate() {
    return safeAreaTemplate(this.#safeAreaRect())
  }

  #circuitGroupForShape(shape: Shape): CircuitGroup | null {
    if (!shape.generationKey && isOneWireDistributionProtection(shape)) return null
    const analysis = this.analyzeBindings()
    const shapeId = shape.sourceLink?.kind === 'device' ? shape.sourceLink.id : shape.id
    const exact = analysis.groups.find((group) => group.components.some((item) => item.shapeId === shapeId))
    if (exact) return exact
    const board = oneWireBoardIdForShape(shape, this.#document.shapes)
    const binding = (shape.sourceLink?.kind === 'board' || shape.sourceLink?.kind === 'circuit'
      ? shape.sourceLink.id : shape.bindingId)?.trim().toUpperCase()
    if (!binding) return null
    const matchesBinding = (group: CircuitGroup) => group.bindingId === binding || group.family === binding
    let groups = analysis.groups.filter(matchesBinding)
    if (this.#project?.pages[this.#pageKey]?.pageType === 'onewire' &&
        (!groups.length || (board && !groups.some((group) => (group.specification.boardId ?? 'main') === board)))) {
      groups = this.#circuitScheduleAnalysis().groups.filter(matchesBinding)
    }

    if (circuitGroupsByBoard(groups).length > 1) {
      return groups.find((group) => (group.specification.boardId ?? 'main') === board) ?? null
    }
    return groups[0] ?? null
  }

  #effectiveCircuitElectrical(shape: Shape, group: CircuitGroup) {
    const electrical = effectiveCircuitElectrical(shape, group)
    const stored = this.#activeCircuitSpecifications()?.[group.circuitKey ?? group.family]
    return {
      ...electrical,
      boardId: stored?.boardId ?? electrical.boardId,
      railId: stored?.railId ?? electrical.railId
    }
  }

  async #updateCircuitProperties(
    bindingId: string | readonly string[],
    update: CircuitPropertyUpdate,
    updateOneWirePresentation = true
  ): Promise<void> {
    if (!this.#projectKey || !this.#project) return
    const circuitKeys: string[] = []
    let specifications = { ...(this.#activeCircuitSpecifications() ?? {}) }
    for (const binding of typeof bindingId === 'string' ? [bindingId] : bindingId) {
      const result = updateCircuitSpecifications(specifications, binding, update)
      if (!result) continue
      specifications = result.circuitSpecifications
      circuitKeys.push(result.circuitKey)
    }
    if (!circuitKeys.length) return
    this.#storeActiveCircuitSpecifications(specifications)
    cadleShell.project = this.#project
    const currentPageType = this.#pageKey ? this.#project.pages[this.#pageKey]?.pageType : undefined
    // Update the visible drawing synchronously. Storage can finish afterward;
    // object-pane input must never wait on IndexedDB before repainting labels.
    const presentationChanged =
      currentPageType === 'onewire' && updateOneWirePresentation
        ? circuitKeys.map((key) => this.#updateOneWireCircuitPresentation(key, false, false,
          { clearBreakingCapacity: update.breakingCapacityA === null, clearCableFireClass: update.cableFireClass === null })).some(Boolean)
        : false
    if (currentPageType === 'onewire' && updateOneWirePresentation) {
      const resolveSource = this.#oneWireSourceResolver()
      this.#document.shapes = this.#document.shapes.map((shape) => {
        if (shape.kind !== 'symbol' || shape.sourceLink?.role !== 'breaker' ||
          !circuitKeys.some((key) => circuitFamilyFromKey(key) === shape.sourceLink.id)) return shape
        const source = resolveSource(shape)
        return source ? { ...shape, oneWireSourceSignature: source.signature } : shape
      })
    }
    if (presentationChanged) {
      this.#document.shapes = presentConnectionLabels(this.#document.shapes)
      this.#pushHistory(false)
      this.#render()
    }
    const projectKey = this.#projectKey
    const project = structuredClone(this.#project)
    await this.#persistence.enqueue(() => setProjectData(projectKey, project))
    if (presentationChanged) this.#persist()
  }

  #updateOneWireCircuitPresentation(circuitKey: string, persist = true, recordHistory = true,
    clear: { clearBreakingCapacity?: boolean; clearCableFireClass?: boolean } = {}): boolean {
    const family = circuitFamilyFromKey(circuitKey)
    const analysis = this.analyzeBindings()
    const groups = family !== circuitKey && !analysis.groups.some(entry => entry.circuitKey === circuitKey)
      ? this.#circuitScheduleAnalysis().groups : analysis.groups
    const group = family === circuitKey ? this.#oneWireGroupOnPage(family, analysis)
      : groups.find((entry) => entry.circuitKey === circuitKey)
    if (family !== circuitKey && !group) return false
    const shapes = this.#document.shapes
    const board = group?.specification.boardId ?? 'main'
    const scoped = family !== circuitKey && group
    const inputs = scoped ? oneWireCircuitBoardShapes(shapes, family, board,
      !groups.some((entry) => entry.family === family &&
        (entry.specification.boardId ?? 'main') !== board)) : shapes
    if (scoped && !inputs.length) return false
    const result = applyOneWireCircuitPresentation({
      shapes: inputs,
      circuitKey: family,
      ...clear,
      stored: this.#activeCircuitSpecifications()?.[circuitKey],
      groupSpecification: group?.specification,
      profile: this.#activeElectricalProfile()
    })
    if (!result.changed) return false
    if (scoped) {
      const byId = new Map(result.shapes.map((shape) => [shape.id, shape]))
      const updatedIds = new Set(inputs.map((shape) => shape.id))
      this.#document.shapes = [
        ...shapes.flatMap((shape) => updatedIds.has(shape.id) ? byId.get(shape.id) ?? [] : shape),
        ...result.shapes.filter((shape) => !updatedIds.has(shape.id))
      ]
    } else this.#document.shapes = result.shapes
    if (!recordHistory) return true
    this.#document.shapes = presentConnectionLabels(this.#document.shapes)
    this.#pushHistory(persist)
    this.#render()
    return true
  }

  #rubberBandTemplate() {
    return rubberBandTemplate(this.#bandStart, this.#bandEnd)
  }

  #wallChainPreviewTemplate() {
    return wallChainPreviewTemplate(this.#wallChain, this.#chainPreviewEnd)
  }

  #measurementTemplate(from: Point | null, to: Point | null) {
    return measurementTemplate(from, to, this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan' ? this.#drawingScale : null)
  }

  #publishNativeSelection(selectedShape: Shape | null) {
    if (this.readOnly) return
    if (selectedShape?.heating?.automatic) selectedShape = this.#displayShapes().find((shape) => shape.id === selectedShape!.id) ?? selectedShape
    if (this.#document.selectedId === PROJECT_LOGO_SHAPE_ID && isProjectLogoVisible(this.#project)) {
      const logoBounds = getProjectLogoBounds(this.#project)
      const logoScaleRaw =
        typeof this.#project?.logoScale === 'number' && Number.isFinite(this.#project.logoScale)
          ? this.#project.logoScale
          : 1
      const logoColor = this.#project?.logoColor?.trim() ?? ''
      pubsub.publish('editor.selection.changed', {
        selectionCount: 1,
        pageKey: this.#pageKey,
        shape: {
          id: PROJECT_LOGO_SHAPE_ID,
          kind: 'symbol',
          name: 'Logo',
          scale: Math.max(0.4, Math.min(2.5, logoScaleRaw)),
          fill: logoColor,
          stroke: '',
          canSetStrokeWidth: false,
          x: logoBounds.x + logoBounds.width / 2,
          y: logoBounds.y + logoBounds.height / 2
        }
      })
      return
    }

    const groupedSelection = this.#selectedGroupId()
    const selectedShapes = this.#selectedShapeIds()
      .map((id) => this.#shapeById(id))
      .filter((shape): shape is Shape => Boolean(shape))
    const canConvertToRoom =
      !groupedSelection && selectedShapes.length >= 3 && selectedShapes.every((shape) => shape.kind === 'wall')
    const circuitGroup = selectedShape ? this.#circuitGroupForShape(selectedShape) : null
    const isProtectionText =
      selectedShape?.kind === 'symbol' &&
      /automaat|breaker|protection devices/i.test(`${selectedShape.name} ${selectedShape.path}`)
    const isTopologyProtection = Boolean(
      isProtectionText && /^board:main:topology:v\d+:/.test(selectedShape?.generationKey ?? '')
    )
    const isSolarProtection = Boolean(isProtectionText && selectedShape?.groupId?.startsWith('solar-installation-'))
    const currentPageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    const circuitPropertiesEditable = currentPageType === 'onewire' && Boolean(isProtectionText) &&
      (Boolean(groupedSelection) || selectedShapes.every((shape) => shape.kind === 'symbol' &&
        /automaat|breaker|protection devices/i.test(`${shape.name} ${shape.path}`) &&
        !/^board:main:topology:v\d+:/.test(shape.generationKey ?? '')) || selectedShapes.length === 1)
    const effectiveElectrical =
      selectedShape?.kind === 'symbol' && circuitPropertiesEditable
        ? isTopologyProtection
          ? (selectedShape.electrical ??
            electricalMetadataFromCatalog(undefined, selectedShape.name, selectedShape.path))
          : isSolarProtection || isOneWireDistributionProtection(selectedShape)
            ? selectedShape.electrical
          : circuitGroup
            ? this.#effectiveCircuitElectrical(selectedShape, circuitGroup)
            : effectiveStandaloneCircuitElectrical(
                selectedShape,
                  this.#activeCircuitSpecifications(),
                  this.#activeElectricalProfile()
              )
        : undefined
    pubsub.publish('editor.selection.changed', {
      ...createNativeSelectionChangedPayload(selectedShape, groupedSelection ? 1 : this.#document.selectedIds.size, {
        kindOverride: groupedSelection ? 'group' : undefined,
        bindingIdOverride: groupedSelection
          ? this.#selectedGroupBindingId()
          : (circuitGroup?.bindingId ?? (selectedShape ? (circuitKeyForShape(selectedShape) ?? undefined) : undefined)),
        electricalOverride: effectiveElectrical,
        selectedShapes: groupedSelection ? undefined : selectedShapes,
        electricalForShape: (shape) => {
          if (shape.kind !== 'symbol' || !circuitPropertiesEditable) return undefined
          const group = this.#circuitGroupForShape(shape)
          return group ? this.#effectiveCircuitElectrical(shape, group) : effectiveStandaloneCircuitElectrical(
            shape, this.#activeCircuitSpecifications(), this.#activeElectricalProfile()
          )
        },
        circuitPropertiesEditable,
        hideSymbolTextFields: Boolean(isProtectionText),
        symbolStrokeWidthPreference: this.#symbolStrokeWidth,
        heatingObstacles: selectedShape?.heating?.kind === 'zone' ? heatingObstacleBounds(this.#document.shapes, shapeBounds, selectedShape.heating.drawingScale) : [],
        drawingScale: this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan' ? this.#drawingScale : undefined,
        canConvertToRoom
      }),
      pageKey: this.#pageKey,
      selectionIds: selectedShapes.map((shape) => shape.id),
      highlightedHeatingCircuit: this.#highlightedHeatingCircuit
    })
  }

  #nativeDocumentState(): NativeDocumentState {
    const pageType = this.#pageKey ? this.#project?.pages?.[this.#pageKey]?.pageType : undefined
    return {
      version: 2,
      paperLayoutVersion: 1,
      ...(this.#legendPosition ? { legendPosition: this.#legendPosition } : {}),
      ...(pageType === 'groundplan' && this.#drawingScale ? { drawingScale: this.#drawingScale } : {}),
      ...(pageType === 'onewire' ? { oneWireLayoutVersion: this.#oneWireController.layoutVersion } : {}),
      shapes: this.#document.shapes,
      selectedId: null,
      paperPreset: this.#paperPreset,
      printMargin: this.#printMargin,
      worldWidth: this.#worldWidth,
      worldHeight: this.#worldHeight
    }
  }

  #serialize() {
    return JSON.stringify(this.#nativeDocumentState(), null, 2)
  }

  #download(filename: string, content: string, type: string) {
    downloadTextFile(filename, content, type)
  }

  #paperMeta() {
    return PAPER_PRESETS[this.#paperPreset]
  }

  #exportViewBox(orientation: 'portrait' | 'landscape') {
    // Export the sheet, independent of the number or extent of its shapes.
    const landscape = this.#worldWidth >= this.#worldHeight
    if (landscape === (orientation === 'landscape')) {
      return { x: 0, y: 0, width: this.#worldWidth, height: this.#worldHeight }
    }
    const ratio = orientation === 'landscape' ? 297 / 210 : 210 / 297
    const width = Math.max(this.#worldWidth, this.#worldHeight * ratio)
    const height = Math.max(this.#worldHeight, this.#worldWidth / ratio)
    return { x: (this.#worldWidth - width) / 2, y: (this.#worldHeight - height) / 2, width, height }
  }

  #buildSvgDocument(
    viewBox?: { x: number; y: number; width: number; height: number },
    monochrome = false,
    pageName?: string,
    pageKey?: string,
    paperOverride?: PaperPresetConfig,
    showEnergyFlow = false
  ) {
    const exportPaper = paperOverride ?? this.#paperMeta()
    const exportFactor = viewBox ? viewBox.width / (exportPaper.widthMm * PAPER_WORLD_UNITS_PER_MM) : 1
    const buildDocument = buildSvgDocument as unknown as (options: Record<string, unknown>) => string
    const exportOptions: Record<string, unknown> = {
      shapes: this.#displayShapes(),
      legendPosition: this.#legendPosition,
      selectedShape: this.#shapeById(this.#document.selectedId),
      paper: exportPaper,
      drawingScale: this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan'
        ? this.#drawingScale ? this.#drawingScale * exportFactor : null : undefined,
      worldWidth: this.#worldWidth,
      worldHeight: this.#worldHeight,
      project: this.#project,
      printMargin: this.#printMargin,
      viewBox,
      symbolStrokeWidth: this.#symbolStrokeWidth,
      monochrome,
      showEnergyFlow,
      pageName,
      pageKey
    }

    return buildDocument(exportOptions)
  }

  #nativeStateForPage(pageKey: UUID): Partial<NativeDocumentState> | null {
    return this.#project ? nativeStateForProjectPage(this.#project, pageKey) : null
  }

  #projectTitleBlockTemplate() {
    if (!this.#project) return nothing
    return unsafeSVG(
      buildProjectTitleBlockMarkup(
        this.#project,
        this.#project?.pages?.[this.#pageKey ?? '']?.name ?? '',
        this.#worldWidth,
        this.#worldHeight,
        this.#pageKey ?? '',
        1,
        0,
        0,
        this.#printMargin,
        this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan' ? this.#drawingScale : undefined
      )
    )
  }

  async #ensureSymbolMarkupReady() {
    const symbolPaths = new Set<string>()
    for (const shape of this.#document.shapes) {
      if (shape.kind === 'symbol') symbolPaths.add(shape.path)
    }
    if (this.#pendingCatalogSymbol?.path) symbolPaths.add(this.#pendingCatalogSymbol.path)
    const projectLogoUrl = this.#project?.logoUrl?.trim() ?? ''
    if (projectLogoUrl && /^(data:image\/svg\+xml|.*\.svg(?:$|[?#]))/i.test(projectLogoUrl)) {
      symbolPaths.add(projectLogoUrl)
    }
    if (/^DIMAC(?:\s|$)/i.test(this.#project?.company?.trim() ?? '')) symbolPaths.add('assets/dimac.svg')
    if (!symbolPaths.size) return

    await Promise.all([...symbolPaths].map((path) => preloadSymbolSvg(path)))
  }

  #primeSymbolSvgCache() {
    const symbolPaths = new Set<string>()
    for (const shape of this.#document.shapes) {
      if (shape.kind === 'symbol') symbolPaths.add(shape.path)
    }
    if (this.#pendingCatalogSymbol?.path) symbolPaths.add(this.#pendingCatalogSymbol.path)
    const projectLogoUrl = this.#project?.logoUrl?.trim() ?? ''
    if (projectLogoUrl && /^(data:image\/svg\+xml|.*\.svg(?:$|[?#]))/i.test(projectLogoUrl)) {
      symbolPaths.add(projectLogoUrl)
    }
    if (/^DIMAC(?:\s|$)/i.test(this.#project?.company?.trim() ?? '')) symbolPaths.add('assets/dimac.svg')

    for (const path of symbolPaths) {
      if (getCachedSymbolSvg(path) || isSymbolSvgLoading(path)) continue
      void preloadSymbolSvg(path).then(() => {
        if (!this.#connected) return
        this.#sceneRevision++
        this.#renderPreviewOnly()
      })
    }
  }

  #safeAreaRect() {
    return safeAreaRect(this.#paperMeta(), this.#printMargin, this.#worldWidth, this.#worldHeight)
  }

  async #svgToPagePng(svgString: string, orientation: 'landscape' | 'portrait' = 'landscape'): Promise<string> {
    return rasterizePageSvgToPng(svgString, orientation, 'Unable to render intro page SVG')
  }

  async exportProjectPdf(filename = `cadle-${this.#paperPreset}.pdf`, excluded: DossierSection[] = []) {
    await this.flushPendingCircuitUpdates()
    await this.flushPendingSave()
    await this.#ensureSymbolMarkupReady()
    const { default: jsPDF } = await import('jspdf')
    const originalPageKey = this.#pageKey
    const originalState = this.#nativeDocumentState()
    const originalSelectedIds = new Set(this.#document.selectedIds)
    const originalDraft = this.#draft ? (cloneShape(this.#draft) as DraftShape) : null
    const originalDrag = this.#drag ? { ...this.#drag, initial: cloneShapes(this.#drag.initial) } : null
    const originalBandStart = this.#bandStart ? { ...this.#bandStart } : null
    const originalBandEnd = this.#bandEnd ? { ...this.#bandEnd } : null
    const originalWallChain = this.#wallChain ? { ...this.#wallChain } : null
    const originalChainPreviewEnd = this.#chainPreviewEnd ? { ...this.#chainPreviewEnd } : null
    const originalSnapTarget = this.#snapTarget ? { ...this.#snapTarget } : null
    const originalSnapIndicatorKind = this.#snapIndicatorKind
    const originalSymbolPreviewPoint = this.#symbolPreviewPoint ? { ...this.#symbolPreviewPoint } : null
    const originalSymbolPlacement = this.#symbolPlacement ? { ...this.#symbolPlacement } : null
    const originalOneWireAnchor = this.#oneWireAnchor ? { ...this.#oneWireAnchor } : null
    const originalOneWireLastPoint = this.#oneWireLastPoint ? { ...this.#oneWireLastPoint } : null
    const originalOneWireBusBarId = this.#oneWireBusBarId
    const originalPaperPreset = this.#paperPreset
    const originalPrintMargin = this.#printMargin
    const originalWorldWidth = this.#worldWidth
    const originalWorldHeight = this.#worldHeight
    const originalSizeMigrated = this.#documentSizeMigrated
    let pdf: jsPDFType | null = null
    let pageIndex = 0

    try {
      if (!this.readOnly) await this.#syncOneWirePagesOnProjectLoad()
      this.#pageKey = originalPageKey
      this.#applyPersistedState(originalState, false)
      const projectPages = Object.entries(this.#project?.pages ?? {}).sort(([, a], [, b]) => {
        const orderA = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER
        const orderB = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER
        return orderA - orderB || a.creationTime - b.creationTime
      })
      // ── Cover / intro page (AREI) ──────────────────────────────────────
      const introSvg = buildIntroPageSvg(this.#project)
      const introDataUrl = await this.#svgToPagePng(introSvg)
      pdf = new jsPDF({ format: 'a4', unit: 'px', orientation: 'landscape', compress: true })
      const introPw = pdf.internal.pageSize.getWidth()
      const introPh = pdf.internal.pageSize.getHeight()
      pdf.setFillColor(255, 255, 255)
      pdf.rect(0, 0, introPw, introPh, 'F')
      pdf.addImage(introDataUrl, 'PNG', 0, 0, introPw, introPh, 'intro-page', 'FAST')
      pageIndex = 1

      for (const sectionPage of this.#dossierCircuitPages()) {
        if (excluded.includes(sectionPage.type)) continue
        const pageDataUrl = await rasterizePageSvgToPng(sectionPage.render(), 'portrait', `Failed to render page ${sectionPage.name}`)
        pdf.addPage('a4', 'portrait')
        const pageWidth = pdf.internal.pageSize.getWidth()
        const pageHeight = pdf.internal.pageSize.getHeight()
        pdf.setFillColor(255, 255, 255)
        pdf.rect(0, 0, pageWidth, pageHeight, 'F')
        pdf.addImage(
          pageDataUrl,
          'PNG',
          0,
          0,
          pageWidth,
          pageHeight,
          `page-${pageIndex}`,
          'FAST'
        )
        pageIndex += 1
      }

      for (const [pageKey, page] of projectPages) {
        // The circuit overview is rendered from live project data above; its
        // project-page entry only stores navigation/order and must not become
        // an extra blank drawing page in the dossier.
        if (page.pageType === 'circuit-schedule') continue
        // For the currently active page use the captured in-memory state so unsaved
        // edits are included. For all other pages read from the stored project schema.
        const state =
          pageKey === (originalPageKey as string) ? originalState : this.#nativeStateForPage(pageKey as UUID)
        if (!state) continue

        this.#pageKey = pageKey as UUID
        this.#applyPersistedState(state, false)
        this.#document.selectedId = null
        this.#document.selectedIds = new Set()
        await this.#ensureSymbolMarkupReady()

        const exportViewBox = this.#exportViewBox(this.#worldWidth >= this.#worldHeight ? 'landscape' : 'portrait')
        const svgString = this.#buildSvgDocument(exportViewBox ?? undefined, false, page.name, pageKey, undefined, true)
        const orientation: 'landscape' | 'portrait' = this.#worldWidth >= this.#worldHeight ? 'landscape' : 'portrait'
        const dataUrl = await rasterizePageSvgToPng(svgString, orientation, `Failed to render page ${page.name}`)

        pdf.addPage(this.#paperPreset.startsWith('a3') ? 'a3' : 'a4', orientation)
        const pageWidth = pdf.internal.pageSize.getWidth()
        const pageHeight = pdf.internal.pageSize.getHeight()
        pdf.setFillColor(255, 255, 255)
        pdf.rect(0, 0, pageWidth, pageHeight, 'F')
        pdf.addImage(dataUrl, 'PNG', 0, 0, pageWidth, pageHeight, `page-${pageIndex}`, 'FAST')
        pageIndex += 1
      }

      if (!pdf) {
        const exported = await this.exportA4PNG('auto')
        pdf = new jsPDF({ format: 'a4', unit: 'px', orientation: exported.orientation, compress: true })
        const pageWidth = pdf.internal.pageSize.getWidth()
        const pageHeight = pdf.internal.pageSize.getHeight()
        pdf.setFillColor(255, 255, 255)
        pdf.rect(0, 0, pageWidth, pageHeight, 'F')
        pdf.addImage(exported.dataUrl, 'PNG', 0, 0, pageWidth, pageHeight, 'page-0', 'FAST')
      }

      pdf.save(filename)
    } finally {
      this.#pageKey = originalPageKey
      this.#applyPersistedState(originalState, false)
      this.#document.selectedId = originalState.selectedId ?? null
      this.#document.selectedIds = originalSelectedIds
      this.#draft = originalDraft
      this.#drag = originalDrag
      this.#bandStart = originalBandStart
      this.#bandEnd = originalBandEnd
      this.#wallChain = originalWallChain
      this.#chainPreviewEnd = originalChainPreviewEnd
      this.#snapTarget = originalSnapTarget
      this.#snapIndicatorKind = originalSnapIndicatorKind
      this.#symbolPreviewPoint = originalSymbolPreviewPoint
      this.#symbolPlacement = originalSymbolPlacement
      this.#oneWireAnchor = originalOneWireAnchor
      this.#oneWireLastPoint = originalOneWireLastPoint
      this.#oneWireBusBarId = originalOneWireBusBarId
      this.#paperPreset = originalPaperPreset
      this.#printMargin = originalPrintMargin
      this.#worldWidth = originalWorldWidth
      this.#worldHeight = originalWorldHeight
      this.#documentSizeMigrated = originalSizeMigrated
      this.#render()
    }
  }

  async #printSvg() {
    await this.#ensureSymbolMarkupReady()
    const paper = this.#paperMeta()
    const printWindow = window.open('', '_blank', 'noopener,noreferrer,width=1200,height=900')
    if (!printWindow) return

    const svg = this.#buildSvgDocument(undefined, true)
    printWindow.document.write(`<!doctype html>
<html>
  <head>
    <title>Cadle Print</title>
    <style>
      @page {
        size: ${paper.widthMm}mm ${paper.heightMm}mm;
        margin: 0;
      }
      html, body {
        margin: 0;
        padding: 0;
        width: ${paper.widthMm}mm;
        height: ${paper.heightMm}mm;
        overflow: hidden;
        background: white;
      }
      svg {
        display: block;
        width: ${paper.widthMm}mm;
        height: ${paper.heightMm}mm;
      }
    </style>
  </head>
  <body>${svg}</body>
</html>`)
    printWindow.document.close()
    printWindow.focus()
    printWindow.print()
  }

  #waterTool: Fixture | 'edit' | null = null
  #waterExtra = 0
  #waterHotDepth = 0
  #waterPortPitch:40|50 = 40
  #feedKind:FeedKind = 'cold'
  #feedHeight = 3
  #feedPoints:Point[] | null = null
  #saveFeed() {
    const target=feedTarget(this.#document.shapes,this.#feedKind)
    if(!target || !this.#feedPoints?.length || !this.#drawingScale) return window.alert('Plaats de juiste collector en klik het vertrekpunt op het plan.')
    try {
      const points=[...this.#feedPoints]
      const from=points.at(-1)!
      if(from.x!==target.x && from.y!==target.y) points.push({x:from.x,y:target.y})
      if(from.x!==target.x || from.y!==target.y) points.push(target)
      const {lines}=makeFeed(this.#feedKind,points,this.#feedHeight,this.#drawingScale,nextShapeId())
      this.#document.shapes=[...this.#document.shapes.filter(s=>s.kind!=='line'||s.feedKind!==this.#feedKind),...lines]
      this.#feedPoints=null
      this.#pushHistory()
      this.#render()
    } catch(e) { window.alert(e instanceof Error?e.message:String(e)) }
  }
  #waterResult?: ReturnType<typeof sanitaryPlan>
  #runWater() {
    if (!this.#drawingScale || this.readOnly) return
    try {
      const scene = this.#document.shapes.filter(s => s.kind !== 'line' || !s.waterPipe)
      const plan = sanitaryPlan(scene,this.#drawingScale,this.#waterExtra,nextShapeId,this.#waterHotDepth,this.#waterHotDepth>0 || this.#waterPortPitch===50,this.#waterPortPitch)
      this.#document.shapes = [...scene.filter(s => s.kind !== 'rect' || !s.sanitary), ...plan.lines,
        ...scene.filter(s => s.kind === 'rect' && s.sanitary)]
      this.#document.selectedIds.clear()
      this.#document.selectedId = null
      this.#pushHistory()
      this.#waterTool = 'edit'
      this.#waterResult = plan
      this.#render()
    } catch (e) {
      this.#waterResult = undefined
      this.#render()
      window.alert(e instanceof Error ? e.message : String(e))
    }
  }

  #waterPanel() {
    const plan = this.#waterResult
    const feeds = this.#drawingScale ? feedSchedule(this.#document.shapes,this.#drawingScale) : undefined
    const preview = sanitaryMaterialPreview(this.#document.shapes)
    const connections = preview.cold + preview.hot + preview.rain
    return html`<div class="stair-route-status driveway-route-status water-plan">
      <strong>${uiText('Plumbing','Sanitair')}</strong>
      <select aria-label="${uiText('Place','Plaatsen')}" @change=${(e:Event) => {
        this.#waterTool = (e.target as HTMLSelectElement).value as Fixture | 'edit'
        this.#render()
      }}>
        <option value="edit" .selected=${this.#waterTool === 'edit'}>${uiText('Select / move','Selecteren / verplaatsen')}</option>
        ${(Object.keys(fixtures) as Fixture[]).map(f=>html`<option value=${f} .selected=${this.#waterTool===f}>${fixtureName(f)}</option>`)}
      </select>
      <label>${uiText('Extra m per line','Extra m per leiding')} <input type="number" step=".1" min="0" max="50"
        .value=${String(this.#waterExtra)} @change=${(e:Event) => {
          this.#waterExtra=(e.target as HTMLInputElement).valueAsNumber
          this.#waterResult=undefined
          this.#render()
        }}></label>
      <label>${uiText('Warm behind cold (mm)','Warm achter koud (mm)')} <input aria-label="${uiText('Warm behind cold (mm)','Warm achter koud (mm)')}"
        type="number" step="1" min="0" max="1000" .value=${String(this.#waterHotDepth)}
        @change=${(e:Event)=>{this.#waterHotDepth=(e.target as HTMLInputElement).valueAsNumber;this.#waterResult=undefined;this.#render()}}></label>
      <select aria-label="${uiText('UNI.COLLECTOR port pitch','UNI.COLLECTOR poortafstand')}" .value=${String(this.#waterPortPitch)}
        @change=${(e:Event)=>{this.#waterPortPitch=(e.target as HTMLSelectElement).value==='50'?50:40;this.#waterResult=undefined;this.#render()}}>
        <option value="40">¾″ · 40 mm</option><option value="50">4/4″ · 50 mm</option>
      </select>
      <button @click=${()=>this.#runWater()}>Autoplan</button>
      <button @click=${()=>{this.#waterTool=null;this.#feedPoints=null;this.#render()}}>${uiText('Close','Sluiten')}</button>
      <details class="water-feeds"><summary>Alupex Ø26×3 · stijgleidingen</summary>
        <label>Traject <select aria-label="Ø26-traject" .value=${this.#feedKind} @change=${(e:Event)=>{
          this.#feedKind=(e.target as HTMLSelectElement).value as FeedKind;this.#feedPoints=null;this.#render()
        }}>${feedKinds.map(k=>html`<option value=${k} .selected=${k===this.#feedKind}>${feedLabels[k]}</option>`)}</select></label>
        <label>Hoogteverschil (m) <input aria-label="Hoogteverschil Ø26" type="number" min="0" max="100" step=".1" .value=${String(this.#feedHeight)}
          @change=${(e:Event)=>{this.#feedHeight=(e.target as HTMLInputElement).valueAsNumber}}></label>
        <button @click=${()=>{this.#waterTool='edit';this.#feedPoints=[];this.#render()}}>Vertrekpunt kiezen</button>
        ${this.#feedPoints ? html`<small>Klik de stijgleiding en optionele hoekpunten op het plan (${this.#feedPoints.length}). Controleer het traject op obstakels.</small>
          <button @click=${()=>this.#saveFeed()}>Naar collector tekenen</button><button @click=${()=>{this.#feedPoints=null;this.#render()}}>Annuleren</button>` : ''}
        ${feeds?.entries.map(f=>html`<div>${feedLabels[f.kind]} · ${f.horizontal.toFixed(2)} m op plan + ${f.riseM.toFixed(2)} m stijging = <strong>${f.total.toFixed(2)} m</strong></div>`)}
        ${feeds?.rolls.map(r=>html`<div>${r.quantity} × ${r.name} · ${r.articleNumber}</div>`)}
        ${feeds?.entries.some(f=>f.total>50)?html`<p>Traject langer dan 50 m: kies een passende rollengte vóór bestelling.</p>`:''}
      </details>
      ${plan ? html`<details><summary>${uiText('Materials','Materialen')} · ${plan.paths.length} × Ø16 · ${plan.paths.reduce((n,p)=>n+p.cut,0).toFixed(2)} m</summary>
        <p>${uiText('Draft · R100. Check heights, sizes, wall penetrations and crossings.','Concept · R100. Controleer hoogtes, diameters, muurdoorvoeren en kruisingen.')}
          ${Number.isFinite(plan.clearanceMm) ? uiText(' Minimum centre distance: ', ' Kleinste hartafstand: ') + plan.clearanceMm.toFixed(1) + ' mm.' : ''}</p>
        ${plan.paths.map(p=>html`<div>${fixtures[p.water][2]}${p.port} → ${p.name} · ${p.cut.toFixed(2)} m ${p.shared ? uiText('· shared path','· gedeeld traject') : ''}</div>`)}
        <hr>${plan.items.map(i=>html`<div>${i.quantity} × ${i.name} · ${i.articleNumber}</div>`)}
        ${plan.review.map(r=>html`<div>${r}</div>`)}
        ${plan.items.length ? html`<button @click=${()=>chooseKeepitJob(plan.items,{titleText:'Desco · Alupex',review:plan.review,
          description:uiText('This sheet: Desco Alupex 16×2 mm. Optional: Eurocone fittings and wall plates. Check compatibility and select manifolds.',
            'Dit blad: Desco Alupex 16×2 mm. Optioneel: UNI.COLLECTOR, perskoppeling 164131 en kulassen. Controleer passing vóór montage.')})}>Keepit · Desco</button>` : ''}
      </details><details class="water-axon"><summary>${uiText('3D · straight collector leads','3D · rechte collectoraansluitingen')}</summary>
        <p>${uiText('Axonometric preview · white = straight from port to first bend · plane offset: ',
          'Axonometrisch detail · wit = recht vanaf poort tot eerste bocht · afstand tussen leidingvlakken: ')}${plan.hotOffsetMm} mm</p>
        ${unsafeSVG(uniCollectorDetail(plan))}
        <p>Desco OTA28791 · ${plan.pitchMm}${uiText(' mm port pitch · ¾″ EK. Check fit and tool access.',
          ' mm poortafstand · ¾″ EK. Controleer passing en toegang voor de persbek.')}</p>
        ${unsafeSVG(sanitaryAxon(plan))}
        <p>${uiText('Straight entry lengths before the first bend (model, excluding fittings):',
          'Rechte aanloop vóór de eerste bocht (model, exclusief koppelingen):')}</p>
        ${plan.paths.map(p=>html`<small style="display:inline-block;margin-right:10px">${fixtures[p.water][2]}${p.port}: ${p.straight?.mm.toFixed(0) ?? '—'} mm</small>`)}
      </details>` : html`<details class="water-material-preview">
        <summary>${uiText('Materials · preliminary', 'Materialen · voorlopig')}</summary>
        <p>${uiText('Based on the visible fixtures only. Not an order list: pipe lengths, rolls and routing are unknown until Autoplan succeeds.',
          'Enkel gebaseerd op zichtbare tappunten. Geen bestellijst: leidinglengtes, rollen en trajecten zijn pas bekend nadat Autoplan slaagt.')}</p>
        ${connections ? html`
          ${waterTypes.map(w => preview[w] ? html`<div>${fixtureName(w)} · ${preview[w]} ${uiText('outlets', 'aansluitingen')}</div>` : '')}
          <div>${connections} × ${uiText('possible Ø16 press fitting', 'mogelijke Ø16-perskoppeling')} · ${sanitaryFittingArticles.press}</div>
          <div>${connections} × ${uiText('possible Ø16 wall plate', 'mogelijke Ø16-kulas')} · ${sanitaryFittingArticles.wallPlate}</div>
          <small>${uiText('Verify connections and product compatibility before ordering.', 'Controleer aansluitingen en productcompatibiliteit vóór bestelling.')}</small>
        ` : html`<small>${uiText('Place fixtures to see an initial estimate.', 'Plaats tappunten voor een eerste raming.')}</small>`}
      </details><small>${uiText('Click inside a room to place. Autoplan replaces generated pipes on this sheet.', 'Klik binnen een kamer om te plaatsen. Autoplan vervangt de gegenereerde leidingen op dit blad.')}</small>`}
    </div>`
  }

  async #importJson(file: File) {
    try {
      const parsed: unknown = JSON.parse(await file.text())
      const nativeShapes =
        parsed && typeof parsed === 'object' && 'shapes' in parsed ? (parsed as { shapes?: unknown }).shapes : null

      if (!Array.isArray(nativeShapes)) throw new Error(uiText('File contains no drawing.', 'Het bestand bevat geen tekening.'))
      await this.createRecoveryPoint('Vóór tekening importeren')
      this.#applyPersistedState(asNativeState(parsed) ?? { shapes: nativeShapes })
      // A replacement drawing cannot inherit the previous manifold's generated schedules.
      if (this.#project && this.#pageKey) {
        const project = this.#project
        let changed = false
        for (const [key, page] of Object.entries(project.pages)) {
          if (page.heatingScheduleOf !== this.#pageKey) continue
          const shapes = nativeStateForProjectPage(project, key as UUID)?.shapes
          if (shapes?.length && shapes.every(shape => shape.heating?.kind === 'table')) {
            delete project.pages[key]
          } else {
            // Preserve a sheet with manual additions as an independent page.
            delete page.heatingScheduleOf
          }
          changed = true
        }
        if (changed) {
          project.pages[this.#pageKey].schema = { version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document', payload: this.#nativeDocumentState() }] }
          cadleShell.project = project
          await this.#persistProjectMetadata()
        }
      }
      this.#document.selectedId = null
      this.#draft = null
      this.#drag = null
      this.#redistributeOverflow()
      this.#pushHistory()
      this.#render()
    } catch (error) {
      console.error(uiText('Drawing import failed.', 'Tekening importeren mislukt.'), error)
      window.alert(`Tekening importeren mislukt: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  render() {
    const selectedShape = this.#shapeById(this.#document.selectedId)
    const { zoom, panX, panY } = this.#viewport.state
    const worldTransform = `translate(${panX} ${panY}) scale(${zoom})`
    const metricGrid = this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan' && this.#drawingScale
    const minorGrid = this.#gridSize() * (metricGrid ? 5 : 4) * zoom
    const majorGrid = this.#gridSize() * (metricGrid ? 10 : 20) * zoom
    const gridStyle =
      `left:${panX}px;top:${panY}px;width:${this.#worldWidth * zoom}px;height:${this.#worldHeight * zoom}px; ` +
      `background-position: 0 0; ` +
      `background-size: ${minorGrid}px ${minorGrid}px, ${minorGrid}px ${minorGrid}px, ` +
      `${majorGrid}px ${majorGrid}px, ${majorGrid}px ${majorGrid}px`
    const heatingManifold = this.#document.shapes.some((shape) => shape.heating?.automatic && shape.heating.kind === 'manifold') ? this.#displayShapes().find((shape) => shape.heating?.kind === 'manifold') : undefined
    const heatingAudit = heatingManifold?.heating?.audit
    const cursor = this.#isPanning || this.#spaceDown ? 'grab' : 'default'
    const dialogCategoryOptions = this.#catalogDialogCategoryOptionsForFolder()
    const selectedReplaceOption = this.#catalogDialogReplaceOptions.find(
      (entry) => entry.path === this.#catalogDialogTargetPath
    )

    return html`
      <div class="canvas-host">
        <div class="stage-shell">
          <div class="panel">
            ${this.#waterTool ? this.#waterPanel() : ''}
            ${this.#tools.current === 'stairs-route' ? html`<div class="stair-route-status" role="status">
              <span>${this.#stairRouteError ?? uiText('Click the stair path and turns from the bottom step. Stairs stop at the first crossing wall.', 'Klik vanaf de onderste trede het traptraject en de bochten. De zichtbare trap stopt bij de eerste gekruiste muur.')}</span>
              <label>${uiText('Width (cm)', 'Breedte (cm)')} <input aria-label="${uiText('Stair width (cm)', 'Trapbreedte (cm)')}" type="number" min="1" step="any" required
                .value=${String(this.#stairWidthCm)} @change=${(event: Event) => {
                  const input = event.target as HTMLInputElement
                  if (input.checkValidity() && Number.isFinite(input.valueAsNumber)) {
                    this.#stairWidthCm = input.valueAsNumber
                    this.#stairRouteError = null
                    this.#render()
                  } else input.reportValidity()
                }} /></label>
              <button type="button" @click=${() => this.#commitStairRoute()}>${uiText('Save stairs', 'Trap bewaren')}</button>
              <button type="button" @click=${() => this.#activateTool('select')}>${uiText('Cancel', 'Annuleren')}</button>
            </div>` : ''}
            ${this.#tools.current === 'driveway-route' ? html`<div class="stair-route-status driveway-route-status" role="status">
              <span>${this.#stairRouteError ?? (this.#drivewayClosed
                ? uiText('Click the corners. Click the first corner again, press Enter or double-click to fill the area.', 'Klik de hoeken van het vlak. Klik opnieuw op de eerste hoek, druk Enter of dubbelklik om het volledige vlak te vullen.')
                : uiText('Click driveway points. Enter or double-click saves. Backspace removes the last point.', 'Klik de punten van de oprit. Enter of dubbelklik om te bewaren; Backspace verwijdert het laatste punt.'))}</span>
              <label>${uiText('Shape', 'Vorm')} <select aria-label="${uiText('Driveway shape', 'Vorm oprit')}" .value=${this.#drivewayClosed ? 'area' : 'route'} @change=${(event: Event) => {
                this.#drivewayClosed = (event.target as HTMLSelectElement).value === 'area'
                this.#stairRouteError = null
                this.#render()
              }}>
                <option value="route">${uiText('Path with width', 'Traject met breedte')}</option><option value="area">${uiText('Fill area', 'Vlak vullen')}</option>
              </select></label>
              ${!this.#drivewayClosed ? html`<label>${uiText('Width (cm)', 'Breedte (cm)')} <input aria-label="${uiText('Driveway width (cm)', 'Opritbreedte (cm)')}" type="number" min="1" step="any" required
                .value=${String(this.#drivewayWidthCm)} @change=${(event: Event) => {
                  const input = event.target as HTMLInputElement
                  if (input.checkValidity() && Number.isFinite(input.valueAsNumber)) {
                    this.#drivewayWidthCm = input.valueAsNumber
                    this.#stairRouteError = null
                    this.#render()
                  } else input.reportValidity()
                }} /></label>` : ''}
              <label>${uiText('Paving', 'Verharding')} <select aria-label="${uiText('Driveway surface', 'Verharding oprit')}" .value=${this.#drivewayMaterial} @change=${(event: Event) => {
                const value = (event.target as HTMLSelectElement).value
                if (isDrivewayMaterial(value)) { this.#drivewayMaterial = value; this.#render() }
              }}>
                <option value="cobbles">${uiText('Cobbles', 'Kasseien')}</option><option value="gravel">${uiText('Gravel', 'Kiezels')}</option><option value="pavers">${uiText('Pavers', 'Klinkers')}</option>
              </select></label>
              ${!this.#drivewayClosed ? html`<label>${uiText('Bends', 'Bochten')} <select aria-label="${uiText('Driveway bends', 'Bochten oprit')}" .value=${this.#drivewayCurved ? 'rounded' : 'angular'} @change=${(event: Event) => {
                this.#drivewayCurved = (event.target as HTMLSelectElement).value === 'rounded'
                this.#render()
              }}>
                <option value="rounded">${uiText('Rounded', 'Afgerond')}</option><option value="angular">${uiText('Angular', 'Hoekig')}</option>
              </select></label>` : ''}
              <button type="button" @click=${() => this.#commitDriveway()}>${uiText('Save driveway', 'Oprit bewaren')}</button>
              <button type="button" @click=${() => this.#activateTool('select')}>${uiText('Cancel', 'Annuleren')}</button>
            </div>` : ''}
            ${this.#tools.current === 'room-label' || this.#roomLabelError ? html`<div class="room-label-status" role=${this.#roomLabelError ? 'alert' : 'status'}>
              ${this.#roomLabelError ?? 'Klik in een gesloten ruimte om een ID en naam toe te voegen of te wijzigen.'}
            </div>` : ''}
            ${this.#automaticHeatingSettings || this.#automaticHeatingBusy || this.#heatingPipeReplacement ? html`<div class="heating-planner-status" role="status">
              ${this.#automaticHeatingResume ? uiText('Calculation paused because it is taking a long time. Resume to continue with the work already completed.', 'De berekening lijkt erg lang te duren en is gepauzeerd. Hervat om verder te rekenen; het berekende werk blijft bewaard.') : this.#automaticHeatingBusy ? heatingProgressText(this.#automaticHeatingProgress) : this.#heatingPipeReplacement ? uiText('Click route points from start to finish. Enter saves. Escape cancels.', 'Traject opnieuw tekenen: klik de punten van begin tot einde. Enter bewaart; Escape annuleert.') : uiText('Click the manifold starting point. Escape cancels.', 'Klik het startpunt van de verdeler aan. Escape om te annuleren.')}
              ${this.#automaticHeatingResume ? html`<button type="button" @click=${() => this.#automaticHeatingResume?.()}>${uiText('Resume', 'Hervatten')}</button>` : ''}
              ${this.#automaticHeatingBusy ? html`<button type="button" @click=${() => { this.#cancelHeatingCalculation(); this.#activateTool('select') }}>${uiText('Cancel calculation', 'Berekening annuleren')}</button>` : ''}
              ${this.#automaticHeatingSettings && !this.#automaticHeatingBusy ? html`<button type="button" @click=${() => this.#configureHeatingPlacement()}>${uiText('Manifold settings', 'Verdelerinstellingen')}</button>` : ''}
            </div>` : ''}
            ${this.#automaticHeatingError ? html`<div class="heating-planner-status heating-planner-error" role="alert">
              <span>${this.#automaticHeatingError}</span>
              ${this.#automaticHeatingRetry ? html`<button type="button" @click=${() => { const retry = this.#automaticHeatingRetry!; void this.#generateHeatingAt(retry.point, retry.settings, retry.onlyRoom, retry.onlyCircuitId) }}>${uiText('Try again', 'Opnieuw proberen')}</button>` : ''}
              ${this.#automaticHeatingRetry ? html`<button type="button" @click=${() => this.#configureHeatingPlacement(true)}>${uiText('Adjust settings', 'Instellingen aanpassen')}</button>` : ''}
              ${this.#automaticHeatingRetry && !this.#automaticHeatingRetry.onlyRoom && !this.#automaticHeatingRetry.onlyCircuitId &&
                !this.#document.shapes.some(s => s.heating?.kind === 'manifold' && s.heating.automatic) ? html`
                <button type="button" @click=${() => this.startAutomaticHeatingPlan(this.#automaticHeatingRetry!.settings)}>${uiText('Choose another position', 'Andere plek kiezen')}</button>` : ''}
              <button type="button" @click=${() => { this.#automaticHeatingError = null; this.#automaticHeatingDiagnostic = null; this.#heatingDiagnosticRoom = null; this.#automaticHeatingRetry = null; this.#render() }}>${uiText('Close', 'Sluiten')}</button>
              ${this.#heatingDiagnosticTemplate()}
            </div>` : ''}
            ${this.#automaticHeatingNotice ? html`<div class="heating-planner-status heating-planner-notice" role="status">
              <span>${this.#automaticHeatingNotice}</span>
              <button type="button" @click=${() => { this.#automaticHeatingNotice = null; this.#render() }}>${uiText('Close', 'Sluiten')}</button>
            </div>` : ''}
            ${heatingAudit && !this.#automaticHeatingSettings && !this.#automaticHeatingBusy && !this.#heatingPipeReplacement && !this.readOnly ? html`<button type="button" class="heating-quality-status"
              @click=${() => { this.#document.selectedId = heatingManifold!.id; this.#document.selectedIds = new Set([heatingManifold!.id]); this.#render() }}>
              ${uiText('Draft ·', 'Concept ·')} ${heatingAudit.errors} ${uiText('errors ·', 'fouten ·')} ${heatingAudit.reviews} ${uiText('checks — review', 'controles — bekijk')}
            </button>` : ''}
            <div
              class="grid"
              style=${gridStyle}></div>
            <svg
              class="stage"
              shape-rendering="geometricPrecision"
              style="cursor: ${cursor}; --symbol-stroke-width: ${this
                .#symbolStrokeWidth}; shape-rendering: geometricPrecision; image-rendering: auto"
              @pointerdown=${this.#onPointerDown}
              @pointermove=${this.#onPointerMove}
              @pointerup=${this.#onPointerUp}
              @pointercancel=${this.#onPointerCancel}
              @dblclick=${this.#onStageDoubleClick}
              @contextmenu=${this.#onStageContextMenu}>
              <defs>
                ${unsafeSVG(DRIVEWAY_PATTERNS)}
                ${guard([this.#sceneRevision, this.readOnly], () => unsafeSVG(stairReadabilityMaskMarkup(this.#displayShapes())))}
                ${guard([this.#sceneRevision, this.readOnly], () => this.#wallMaskTemplate())}
                <clipPath id="page-clip">
                  <rect
                    width=${this.#worldWidth}
                    height=${this.#worldHeight}></rect>
                </clipPath>
              </defs>
              <g
                class="world"
                transform=${worldTransform}
                clip-path="url(#page-clip)">
                ${guard([this.#sceneRevision, this.readOnly], () => this.#committedTemplate(selectedShape))}
                ${this.#previewTemplate()}
              </g>
            </svg>
            <div
              class="zoom-controls"
              role="group"
              aria-label="${uiText('Zoom controls', 'Zoomregelaars')}">
              <button
                type="button"
                aria-label="${uiText('Zoom out', 'Uitzoomen')}"
                title="${uiText('Zoom out', 'Uitzoomen')}"
                @click=${this.#zoomOut}>
                <custom-icon icon="zoom_out"></custom-icon>
              </button>
              <output aria-label="${uiText('Current zoom', 'Huidige zoom')}">${Math.round(zoom * 100)}%</output>
              <button
                type="button"
                aria-label="${uiText('Zoom in', 'Inzoomen')}"
                title="${uiText('Zoom in', 'Inzoomen')}"
                @click=${this.#zoomIn}>
                <custom-icon icon="zoom_in"></custom-icon>
              </button>
              <button
                type="button"
                aria-label="${uiText('Fit page', 'Blad passend maken')}"
                title="${uiText('Fit page', 'Blad passend maken')}"
                @click=${this.#fitViewport}>
                <custom-icon icon="zoom_in_map"></custom-icon>
              </button>
            </div>
            ${this.#stageContextMenuOpen
              ? html`
                  <div
                    class="stage-context-menu"
                    ?open=${this.#stageContextMenuOpen}
                    style="left: ${this.#stageContextMenuX}px; top: ${this.#stageContextMenuY}px"
                    @click=${this.#onStageContextAction}>
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="copy">
                      ${uiText('Copy', 'Kopiëren')}
                    </button>
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="paste"
                      ?disabled=${!this.#nativeClipboard.length}>
                      ${uiText('Paste', 'Plakken')}
                    </button>
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="delete"
                      ?disabled=${!this.#selectedShapeIds().length}>
                      ${uiText('Delete', 'Verwijderen')}
                    </button>
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="save-symbol-defaults"
                      ?disabled=${!(
                        selectedShape &&
                        selectedShape.kind === 'symbol' &&
                        this.#selectedShapeIds().length === 1
                      )}>
                      ${uiText('Save symbol defaults', 'Standaardwaarden symbool bewaren')}
                    </button>
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="add-selection-to-catalog"
                      ?disabled=${!this.#selectedShapeIds().length}>
                      ${uiText('Add selection to catalog', 'Selectie aan catalogus toevoegen')}
                    </button>
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="replace-selection-in-catalog"
                      ?disabled=${!this.#selectedShapeIds().length}>
                      ${uiText('Replace catalog symbol', 'Catalogussymbool vervangen')}
                    </button>
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="toggle-transform">
                      ${uiText('Transform', 'Transformeren')}
                    </button>
                    ${this.#stageContextSubmenu === 'transform'
                      ? html`
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="flip-horizontal"
                            ?disabled=${!this.#selectedShapeIds().length}>
                            ${uiText('Flip horizontal', 'Horizontaal spiegelen')}
                          </button>
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="flip-vertical"
                            ?disabled=${!this.#selectedShapeIds().length}>
                            ${uiText('Flip vertical', 'Verticaal spiegelen')}
                          </button>
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="rotate-left"
                            ?disabled=${!this.#selectedShapeIds().length}>
                            ${uiText('Rotate left', 'Links draaien')}
                          </button>
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="rotate-right"
                            ?disabled=${!this.#selectedShapeIds().length}>
                            ${uiText('Rotate right', 'Rechts draaien')}
                          </button>
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="scale-up"
                            ?disabled=${!this.#selectedShapeIds().length}>
                            ${uiText('Scale up', 'Vergroten')}
                          </button>
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="scale-down"
                            ?disabled=${!this.#selectedShapeIds().length}>
                            ${uiText('Scale down', 'Verkleinen')}
                          </button>
                        `
                      : nothing}
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="toggle-arrange">
                      ${uiText('Arrange', 'Schikken')}
                    </button>
                    ${this.#stageContextSubmenu === 'arrange'
                      ? html`
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="group"
                            ?disabled=${this.#selectedShapeIds().length < 2}>
                            ${uiText('Group', 'Groeperen')}
                          </button>
                          <button
                            class="stage-context-menu-item stage-context-subitem"
                            data-stage-menu-action="ungroup"
                            ?disabled=${!this.#selectedGroupIds().length}>
                            ${uiText('Ungroup', 'Groep opheffen')}
                          </button>
                        `
                      : nothing}
                    <button
                      class="stage-context-menu-item"
                      data-stage-menu-action="flip-side"
                      ?disabled=${!(selectedShape && (selectedShape.kind === 'door' || selectedShape.kind === 'gate'))}>
                      ${uiText('Flip side', 'Zijde wisselen')}
                    </button>
                  </div>
                `
              : nothing}
            ${this.#catalogDialogOpen
              ? html`
                  <div class="catalog-dialog-backdrop">
                    <div class="catalog-dialog">
                      <h3>
                        ${this.#catalogDialogMode === 'replace' ? uiText('Replace catalog symbol', 'Catalogussymbool vervangen') : uiText('Add selection to catalog', 'Selectie aan catalogus toevoegen')}
                      </h3>
                      ${this.#catalogDialogMode === 'replace'
                        ? html`
                            <label>
                              ${uiText('Existing symbol', 'Bestaand symbool')}
                              <select
                                .value=${this.#catalogDialogTargetPath}
                                @change=${(event: Event) => {
                                  const target = event.target as HTMLSelectElement
                                  this.#catalogDialogTargetPath = target.value
                                  const selected = this.#catalogDialogReplaceOptions.find(
                                    (entry) => entry.path === this.#catalogDialogTargetPath
                                  )
                                  this.#catalogDialogFolder = selected?.folder ?? ''
                                  this.#catalogDialogCategory = selected?.category ?? 'My Symbols'
                                  this.#renderPreviewOnly()
                                }}>
                                ${this.#catalogDialogReplaceOptions.map(
                                  (entry) => html`
                                    <option value=${entry.path}>
                                      ${entry.name} · ${entry.folder ? `${entry.folder}/` : ''}${entry.category}
                                    </option>
                                  `
                                )}
                              </select>
                            </label>
                            <p class="catalog-dialog-meta">
                              ${selectedReplaceOption
                                ? `Target: ${selectedReplaceOption.folder ? `${selectedReplaceOption.folder}/` : ''}${selectedReplaceOption.category}`
                                : ''}
                            </p>
                          `
                        : html`
                            <label>
                              ${uiText('Symbol name', 'Symboolnaam')}
                              <input
                                type="text"
                                .value=${this.#catalogDialogName}
                                @input=${(event: Event) => {
                                  const target = event.target as HTMLInputElement
                                  this.#catalogDialogName = target.value
                                }} />
                            </label>
                            <label>
                              ${uiText('Folder (optional)', 'Map (optioneel)')}
                              <select
                                .value=${this.#catalogDialogFolder}
                                @change=${(event: Event) => {
                                  const target = event.target as HTMLSelectElement
                                  this.#catalogDialogFolder = target.value
                                  const nextCategories = this.#catalogDialogCategoryOptionsForFolder()
                                  if (!nextCategories.some((entry) => entry.name === this.#catalogDialogCategory)) {
                                    this.#catalogDialogCategory = nextCategories[0]?.name ?? 'My Symbols'
                                  }
                                  this.#renderPreviewOnly()
                                }}>
                                <option value="">${uiText('No folder', 'Geen map')}</option>
                                ${this.#catalogDialogFolderOptions.map(
                                  (folder) => html`<option value=${folder}>${folder}</option>`
                                )}
                              </select>
                            </label>
                            <label>
                              ${uiText('Category', 'Categorie')}
                              <select
                                .value=${this.#catalogDialogCategory}
                                @change=${(event: Event) => {
                                  const target = event.target as HTMLSelectElement
                                  this.#catalogDialogCategory = target.value
                                }}>
                                ${dialogCategoryOptions.map(
                                  (entry) => html`<option value=${entry.name}>${entry.name}</option>`
                                )}
                              </select>
                            </label>
                          `}
                      <div class="catalog-dialog-actions">
                        <button
                          type="button"
                          class="stage-context-menu-item"
                          @click=${this.#closeCatalogDialog}>
                          ${uiText('Cancel', 'Annuleren')}
                        </button>
                        <button
                          type="button"
                          class="stage-context-menu-item"
                          @click=${this.#saveCatalogDialog}>
                          ${this.#catalogDialogMode === 'replace' ? uiText('Replace', 'Vervangen') : uiText('Add', 'Toevoegen')}
                        </button>
                      </div>
                    </div>
                  </div>
                `
              : nothing}
          </div>
        </div>
        <input
          class="file-input"
          type="file"
          accept="application/json"
          hidden
          @change=${this.#onImportChange} />
      </div>
    `
  }

  #hasWallOpenings(): boolean {
    return hasWallOpeningMask(this.#document.shapes)
  }

  #wallMaskTemplate() {
    return wallMaskTemplate(this.#document.shapes, this.#worldWidth, this.#worldHeight)
  }

  #displayShapes(): Shape[] {
    const shapes = presentHeatingTables(presentConnectionLabels(this.#document.shapes), (key) =>
      key === this.#pageKey ? this.#document.shapes : this.#nativeStateForPage(key as UUID)?.shapes, shapeBounds)
    return this.#project?.pages?.[this.#pageKey]?.pageType === 'onewire'
      ? alignDifferentialCableLabels(presentInheritedPhaseLabels(shapes, this.#project))
      : shapes
  }

  #connectionIssuesTemplate() {
    if (this.readOnly || this.#project?.pages?.[this.#pageKey]?.pageType !== 'onewire') return nothing
    const shapes = this.#document.shapes
    if (this.#issueShapes.length !== shapes.length || this.#issueShapes.some((shape, index) => shape !== shapes[index])) {
      this.#issueShapes = [...shapes]
      this.#issueCache = findConnectionIssues(shapes)
    }
    const area = this.#safeAreaRect()
    const boxes = shapes.filter((shape) => !shape.hidden).map(oneWireLayoutBounds)
    const tooLarge = boxes.length && (Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x)) > area.width ||
      Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y)) > area.height)
    return svg`<g class="onewire-connection-issues" data-issue-count=${this.#issueCache.length} pointer-events="none" aria-label="Losse aansluitingen">
      ${this.#issueCache.map((issue) => svg`<g data-wire-id=${issue.shapeId} data-endpoint=${issue.endpoint}>
        <title>${issue.nearby ? uiText('Missed connection', 'Aansluiting net gemist') : uiText('Loose wire end', 'Los draaduiteinde')}</title>
        ${issue.nearby ? svg`<line x1=${issue.point.x} y1=${issue.point.y} x2=${issue.nearby.x} y2=${issue.nearby.y}
          stroke="#d97706" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : nothing}
        <circle cx=${issue.point.x} cy=${issue.point.y} r="6" fill="#ffffff" fill-opacity="0.85"
          stroke=${issue.nearby ? '#d97706' : '#dc2626'} stroke-width="1.5" vector-effect="non-scaling-stroke"/>
      </g>`)}
      ${this.#issueCache.length || tooLarge ? svg`<text class="connection-guidance" x=${area.x + 12} y=${area.y + 24}
        fill="#92400e" stroke="none" font-size="18">${tooLarge ? uiText('Drawing does not fit. Split the wide circuit.', 'Tekening past niet op dit blad. Verdeel de te brede kring.') : `${this.#issueCache.length} losse aansluiting${this.#issueCache.length === 1 ? '' : 'en'}`}</text>` : nothing}
    </g>`
  }

  #heatingDiagnosticTemplate() {
    const report = this.#automaticHeatingDiagnostic
    if (!report) return ''
    return html`<details class="heating-diagnostic" open>
      <summary>${uiText('Room calculations ·', 'Ruimteberekening ·')} ${report.areaM2.toFixed(1)} m² · 1:${report.scale}</summary>
      <p>Ø${report.diameterMm} · h.o.h. ${report.spacingMm} ${uiText('mm · maximum', 'mm · maximaal')} ${report.maxCircuitLengthM} ${uiText('m per circuit, including connections and spare.', 'm per kring, inclusief aansluitingen en reserve.')}</p>
      <div class="heating-diagnostic-scroll"><table><thead><tr><th>${uiText('Room', 'Ruimte')}</th><th>${uiText('Clear floor area', 'Vrije vloer')}</th><th>${uiText('Estimated pipe*', 'Buisraming*')}</th><th>${uiText('Circuits in zone**', 'Deelkringen in zone**')}</th></tr></thead><tbody>
        ${report.rooms.map((room) => html`<tr><td><button type="button" aria-pressed=${this.#heatingDiagnosticRoom === room.key} @click=${() => { this.#heatingDiagnosticRoom = this.#heatingDiagnosticRoom === room.key ? null : room.key; this.#render() }}>${room.name}</button></td><td>${room.areaM2.toFixed(1)} m²</td><td>${room.estimatedFloorPipeM.toFixed(0)} m</td><td title=${room.zoneName}>${room.candidateCircuits}</td></tr>`)}
      </tbody></table></div>
      <p>${uiText('* Area divided by spacing, excluding connections. ** A shared zone may appear in several rooms. Do not add these counts. Select a room to locate it on the plan.', '* Oppervlakte / legafstand, zonder aansluitingen. ** Een gedeelde zone kan bij meerdere ruimtes staan; deze aantallen niet optellen. Klik op een ruimte om haar plaats op het plan te markeren.')}</p>
      ${report.issues.map((issue) => html`<p>${issue.message}</p>`)}
      <button type="button" @click=${() => this.#download('vloerverwarming-diagnose.json', JSON.stringify({ report, settings: this.#automaticHeatingRetry?.settings, position: this.#automaticHeatingRetry?.point, drawing: this.#nativeDocumentState() }, null, 2), 'application/json;charset=utf-8')}>${uiText('Download diagnostics', 'Diagnose downloaden')}</button>
    </details>`
  }

  #committedTemplate(selectedShape: Shape | null) {
    const shapes = this.#displayShapes()
    const displayShapes = this.#symbolPlacementContext() === 'onewire' ? presentHybridFlows(shapes) : shapes
    const wallShapes = displayShapes.filter((shape) => shape.kind === 'wall')
    const openingShapes = displayShapes.filter(
      (shape) => shape.kind === 'door' || shape.kind === 'window' || shape.kind === 'gate'
    )
    const symbolShapes = displayShapes.filter((shape) => shape.kind === 'symbol')
    const stairShapes = displayShapes.filter((shape) => shape.kind === 'rect' && isStairVariant(shape.variant))
    const drivewayShapes = displayShapes.filter((shape) => shape.kind === 'rect' && shape.variant === 'driveway-route')
    const restShapes = displayShapes.filter(
      (shape) =>
        shape.kind !== 'wall' &&
        shape.kind !== 'door' &&
        shape.kind !== 'window' &&
        shape.kind !== 'gate' &&
        shape.kind !== 'symbol' &&
        !(shape.kind === 'rect' && (isStairVariant(shape.variant) || shape.variant === 'driveway-route'))
    )
    const wallMask = this.#hasWallOpenings() ? 'url(#wall-opening-mask)' : nothing
    const selectedGroupId = this.#selectedGroupId()
    const selectedGroupShapes = selectedGroupId
      ? this.#document.shapes.filter((shape) => shape.groupId === selectedGroupId)
      : null
    const selectedShapes =
      selectedGroupShapes ??
      this.#document.shapes.filter(
        (shape) => shape.id === this.#document.selectedId || this.#document.selectedIds.has(shape.id)
      )
    const isIndividuallySelected = (shape: Shape): boolean =>
      selectedGroupId === null && (shape.id === this.#document.selectedId || this.#document.selectedIds.has(shape.id))

    const groupedTemplate = (shapes: Shape[]) => {
      const entries: Array<{ type: 'single'; shape: Shape } | { type: 'group'; groupId: string; shapes: Shape[] }> = []
      const groups = new Map<string, Shape[]>()

      for (const shape of shapes) {
        if (!shape.groupId) {
          entries.push({ type: 'single', shape })
          continue
        }

        const existing = groups.get(shape.groupId)
        if (existing) {
          existing.push(shape)
          continue
        }

        const grouped: Shape[] = [shape]
        groups.set(shape.groupId, grouped)
        entries.push({ type: 'group', groupId: shape.groupId, shapes: grouped })
      }

      return repeat(
        entries,
        (entry) => entry.type === 'single' ? `shape:${entry.shape.id}` : `group:${entry.groupId}`,
        (entry) => {
          if (entry.type === 'single') {
            const shape = entry.shape
            return svg`${this.#shapeTemplate(shape, isIndividuallySelected(shape))}`
          }

          return svg`
            <g class="shape-group" data-group-id=${entry.groupId}>
              ${repeat(
                entry.shapes,
                (shape) => shape.id,
                (shape) => svg`${this.#shapeTemplate(shape, isIndividuallySelected(shape))}`
              )}
            </g>
          `
        }
      )
    }

    return svg`
      ${this.#safeAreaTemplate()}
      ${unsafeSVG(drivewayOutlinesMarkup(drivewayShapes))}
      ${groupedTemplate(drivewayShapes)}
      <g mask=${wallMask}>
        ${groupedTemplate(wallShapes)}
        ${unsafeSVG(wallJunctionMarkup(wallShapes))}
      </g>
      <g mask="url(#stair-readability-mask)">${groupedTemplate(stairShapes)}</g>
      ${groupedTemplate(restShapes)}
      ${groupedTemplate(openingShapes)}
      ${groupedTemplate(symbolShapes)}
      ${this.#automaticHeatingDiagnostic?.issues.filter((issue) => issue.point).map((issue) => svg`<g class="heating-diagnostic-marker"><title>${issue.message}</title><circle cx=${issue.point!.x} cy=${issue.point!.y} r="10" fill="white" stroke="#b42318" stroke-width="2"/><text x=${issue.point!.x} y=${issue.point!.y + 5} text-anchor="middle" font-size="16" fill="#b42318">!</text></g>`)}
      ${this.#automaticHeatingDiagnostic?.rooms.filter((room) => room.key === this.#heatingDiagnosticRoom).map((room) => svg`<g pointer-events="none" class="heating-diagnostic-overlay"><rect x=${room.bounds.x} y=${room.bounds.y} width=${room.bounds.width} height=${room.bounds.height} fill="#e6a23c" fill-opacity=".1" stroke="#d97706" stroke-width="3" stroke-dasharray="8 5"/><circle cx=${room.point.x} cy=${room.point.y} r="9" fill="#d97706"/><text x=${room.point.x + 14} y=${room.point.y} font-size="16" fill="#111" stroke="white" stroke-width="3" paint-order="stroke">${room.name}</text></g>`)}
      ${this.#showHeatingCoverage ? this.#document.shapes.filter((shape) => shape.heating?.kind === 'manifold' && shape.heating.coverage?.signature === heatingCoverageSignature(this.#document.shapes)).map((shape) => svg`<g class="heating-coverage-overlay" pointer-events="none">
        ${shape.heating!.coverage!.gaps.map((p) => svg`<rect x=${p.x - shape.heating!.coverage!.step / 2} y=${p.y - shape.heating!.coverage!.step / 2} width=${shape.heating!.coverage!.step} height=${shape.heating!.coverage!.step} fill="#f7900980"/>`)}
      </g>`) : nothing}
      ${this.#connectionIssuesTemplate()}
      ${roomLabelsTemplate(this.#document.shapes)}
      ${this.#bindingLabelsTemplate()}
      ${unsafeSVG(symbolLegendMarkup(displayShapes, this.#worldWidth, this.#worldHeight, this.#printMargin, this.#legendPosition, !this.readOnly && this.#tools.current === 'select'))}
      ${this.#projectTitleBlockTemplate()}
      ${this.#selectedOutlineTemplate(selectedShapes.length ? selectedShapes : selectedShape)}
    `
  }

  #previewTemplate() {
    let symbolPreviewShape: SymbolShape | null = null
    if (this.#tools.current === 'symbol' && this.#pendingCatalogSymbol && this.#symbolPreviewPoint) {
      symbolPreviewShape = createSymbolShape('__symbol-preview__', this.#symbolPreviewPoint, this.#pendingCatalogSymbol, this.#symbolPlacementContext(), this.#activeElectricalProfile())
      if (this.#symbolPlacement?.rotation) symbolPreviewShape.rotation = this.#symbolPlacement.rotation
      if (this.#symbolPlacement?.oneWireRail) {
        symbolPreviewShape = this.#alignManualBreakerWithRail(symbolPreviewShape, this.#symbolPlacement.oneWireRail.point)
      }
      if (this.#symbolPlacementContext() === 'onewire') {
        const inline = this.#symbolPlacement?.inline ?? planOneWireInlinePlacement(this.#document.shapes, symbolPreviewShape, this.#symbolPreviewPoint)
        if (inline && !('error' in inline)) symbolPreviewShape = { ...inline.symbol, id: '__symbol-preview__' }
      }
    }
    return svg`
      ${
        this.#draft
          ? this.#tools.current === 'room' && this.#draft.kind === 'rect'
            ? roomDraftTemplate(this.#draft.start, this.#draft.end)
            : this.#shapeTemplate(this.#draft, false, 'draft')
          : nothing
      }
      ${symbolPreviewShape ? this.#shapeTemplate(symbolPreviewShape, false, 'symbol-preview') : nothing}
      ${this.#snapIndicatorTemplate()}
      ${this.#wallChainPreviewTemplate()}
      ${this.#draft ? this.#measurementTemplate(this.#draft.start, this.#draft.end) : nothing}
      ${this.#wallChain ? this.#measurementTemplate(this.#wallChain.startPoint, this.#chainPreviewEnd) : nothing}
      ${this.#rubberBandTemplate()}
      ${this.#stairRoutePreviewTemplate()}
      ${this.#heatingPipePoints.length && this.#heatingPipeHover
        ? unsafeSVG(heatingMarkup(createHeatingPipe('__heating-preview__', [...this.#heatingPipePoints, this.#heatingPipeHover], this.#heatingPipeReplacement?.heating ?? heatingDefaults('pipe', this.#drawingScale ?? DEFAULT_DRAWING_SCALE))))
        : nothing}
    `
  }

  #render() {
    this.#sceneRevision++
    const selected = this.#shapeById(this.#document.selectedId)
    if (selected?.heating?.kind !== 'manifold' || !this.#document.shapes.some((shape) =>
      !shape.hidden && shape.heating?.kind === 'pipe' && shape.heating.circuitId === this.#highlightedHeatingCircuit)) this.#highlightedHeatingCircuit = null
    this.#publishNativeSelection(selected)
    this.#publishNativeControlsState()
    this.#primeSymbolSvgCache()
    this.requestRender()
  }

  #publishNativeControlsState() {
    if (this.readOnly) return
    pubsub.publish('editor.controls.state', {
      canUndo: this.#document.history.canUndo,
      canRedo: this.#document.history.canRedo,
      paperPreset: this.#paperPreset,
      printMargin: this.#printMargin,
      pageType: this.#project?.pages?.[this.#pageKey]?.pageType,
      drawingScale: this.#drawingScale,
      planExceedsPage: this.#planExceedsPage(),
      canCalibratePlan: this.#document.selectedIds.size <= 1 && Boolean(this.#calibrationReference()),
      oneWirePreset: this.#oneWirePreset,
      oneWireBindingId: this.#oneWireBindingId,
      oneWireComposeKind: this.#oneWireComposeKind,
      solarPlacementTarget: this.#pendingSolarPlacement
        ? this.#pendingSolarPlacement.installation.kind === 'panels' ? 'drawing' : 'rail'
        : null,
      connectionKind: this.#tools.current === 'line' ? this.#connectionKind : null,
      persistenceState: this.#persistence.state,
      zoom: this.#viewport.state.zoom,
      activeTool: this.#tools.current,
      hasOneWireAnchor: Boolean(this.#oneWireAnchor)
    })
  }

  #renderPreviewOnly() {
    this.requestRender()
  }

  #nextOneWireBindingId(): string {
    return nextOneWireBindingId(this.#oneWireBindingId, this.#oneWirePreset)
  }

  #advanceOneWireBinding() {
    this.#oneWireBindingId = this.#nextOneWireBindingId()
    this.#render()
  }

  #calibrationReference(): LineShape | null {
    const shape = this.#shapeById(this.#document.selectedId)
    if (!shape || !['wall', 'line', 'door', 'window', 'gate'].includes(shape.kind) || !('start' in shape)) return null
    return shape as LineShape
  }

  async #calibrateDrawingScale() {
    if (this.#project?.pages?.[this.#pageKey]?.pageType !== 'groundplan') return
    const reference = this.#calibrationReference()
    if (!reference) return
    const pageKey = this.#pageKey
    const length = connectionSegments(reference).reduce((sum, segment) => sum + Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y), 0)
    if (length <= 0) return
    const values = await globalThis.cadleShell.requestInput({
      title: uiText('Calibrate drawing scale', 'Planschaal kalibreren'),
      description: uiText('Enter the actual length of the selected wall or line. The whole plan updates while symbols and text retain their printed sizes.', 'Vul de werkelijke lengte van de geselecteerde muur of lijn in. Het hele plan wordt daarop aangepast; symbolen en tekst behouden hun papiergrootte.'),
      submitLabel: uiText('Calibrate', 'Kalibreren'),
      fields: [
        { name: 'length', label: uiText('Actual length (m)', 'Werkelijke lengte (m)'), type: 'number', step: 'any', min: 0.001, required: true, placeholder: uiText('e.g. 5', 'Bijv. 5') },
        { name: 'scale', label: uiText('Drawing scale', 'Planschaal'), value: String(this.#drawingScale ?? DEFAULT_DRAWING_SCALE), required: true,
          options: [{ label: '1:50', value: '50' }, { label: '1:100', value: '100' }] }
      ]
    })
    const metres = Number(values?.length?.replace(',', '.'))
    const scale = Number(values?.scale)
    if (!values || pageKey !== this.#pageKey || !Number.isFinite(metres) || metres <= 0 || !isDrawingScale(scale)) return
    this.#document.shapes = scaleGroundPlanGeometry(this.#document.shapes, drawingUnitsForMetres(metres, scale) / length, scale)
    this.#drawingScale = scale
    this.#rebindAllOpeningsToWalls()
    this.#pushHistory()
    this.#render()
  }

  async #configureSolarInstallation() {
    if (this.readOnly || this.#project?.pages[this.#pageKey]?.pageType !== 'onewire') return
    if (this.#pendingSolarPlacement) {
      this.#pendingSolarPlacement = null
      this.#render()
    }
    const pageKey = this.#pageKey
    const project = this.#project
    const selected = this.#shapeById(this.#document.selectedId)
    const equipment = selected?.kind === 'symbol' && selected.electrical?.solar ? selected
      : selected?.groupId ? this.#document.shapes.find((shape): shape is SymbolShape =>
        shape.kind === 'symbol' && shape.groupId === selected.groupId && Boolean(shape.electrical?.solar)) : undefined
    const previous = equipment?.electrical?.solar
    let groupId = previous ? selected?.groupId : undefined
    const previousBreaker = groupId ? this.#document.shapes.find((shape): shape is SymbolShape =>
      shape.kind === 'symbol' && shape.groupId === groupId && shape.name === 'PV automaat') : undefined
    if (groupId && this.#document.shapes.some((shape) => shape.groupId === groupId && shape.locked)) {
      globalThis.alert(uiText('Unlock the PV installation before editing.', 'Ontgrendel de PV-installatie voordat je deze bijwerkt.'))
      return
    }
    const rails = this.#document.shapes.filter((shape): shape is LineShape =>
      this.#isKamrailShape(shape) && !shape.hidden && !shape.locked && Math.abs(shape.start.y - shape.end.y) < 0.01)
    const result = await globalThis.cadleShell.requestSolarInstallation({
      rails: rails.map((rail, index) => ({ id: rail.id, label: `Kamrail ${index + 1}${rail.bindingId ? ` · ${rail.bindingId}` : ''}` })),
      railId: selected?.oneWireRailId,
      installation: previous && previous.kind !== 'panels' && previousBreaker?.electrical
        ? { ...previous, acCableDetails: solarCableDetails({
          cableType: previousBreaker.electrical.cableType,
          customCableType: this.#document.shapes.find((shape): shape is LineShape =>
            shape.kind === 'line' && shape.sourceLink?.role === 'solar-ac-cable' &&
            shape.sourceLink.id === previousBreaker.id)?.connection?.customCableType,
          sectionMm2: previousBreaker.electrical.cableSectionMm2,
          conductors: previousBreaker.electrical.cableConductors,
          installation: previousBreaker.electrical.cableInstallation,
          hasProtectiveConductor: previousBreaker.electrical.hasProtectiveConductor
        }) }
        : previous
    })
    if (!result) return
    if (pageKey !== this.#pageKey || project !== this.#project || this.readOnly) {
      globalThis.alert(uiText('Active page changed. Reopen PV installation on the desired page.', 'De actieve pagina is gewijzigd. Open de PV-installatie opnieuw op het gewenste blad.'))
      return
    }
    if (result.newEquipment) {
      this.#oneWireMode = 'preset'
      this.#activateTool('onewire')
      this.#pendingSolarPlacement = { pageKey, project, installation: result.installation, railId: result.railId }
      this.#document.selectedId = null
      this.#document.selectedIds = new Set()
      this.#render()
      return
    }

    const area = this.#safeAreaRect()
    const occupied = this.#document.shapes.filter((shape) => !groupId || shape.groupId !== groupId)
    const previousShapes = groupId ? this.#document.shapes.filter((shape) => shape.groupId === groupId) : []
    if (result.installation.kind === 'panels') {
      const firstPanel = previousShapes.find((shape): shape is SymbolShape =>
        shape.kind === 'symbol' && shape.name === 'Zonnepanelen')
      const oldContact = groupId && previous?.kind === 'panels' && firstPanel
        ? oneWireSymbolConnectionAnchors(firstPanel).find((anchor) => anchor.side === 'bottom')?.point : undefined
      const taps = oldContact ? [{ x: oldContact.x, y: oldContact.y + 48 }]
        : [area.y + area.height - 240, area.y + area.height / 2, area.y + 240]
          .map((y) => ({ x: area.x + 60, y }))
      for (const tap of taps) {
        const generated = preserveSolarTextPositions(
          buildSolarInstallation(result.installation, undefined, tap, nextShapeId), previousShapes)
        const dx = solarInstallationPlacement(generated, occupied, undefined, area)
        if (dx === undefined || (oldContact && dx !== 0)) continue
        const added = generated.map((shape) => translateShape(shape, dx, 0))
        const panel = added.find((shape) => shape.kind === 'symbol')!
        this.#document.shapes = [...occupied, ...added]
        this.#activateTool('select')
        this.#document.selectedId = panel.id
        this.#document.selectedIds = new Set([panel.id])
        this.#pushHistory()
        this.#render()
        return
      }
      globalThis.alert(uiText('No room for panels here. Existing components and DC connections have not moved.', 'Geen vrije ruimte voor de panelen op dit blad. Bestaande onderdelen en DC-aansluitingen zijn niet verplaatst.'))
      return
    }
    let rail = result.railId ? occupied.find((shape): shape is LineShape =>
      shape.id === result.railId && this.#isKamrailShape(shape) && !shape.locked) : undefined
    const newRail = !result.railId
    if (!rail && !newRail) {
      globalThis.alert(uiText('Selected busbar no longer available.', 'De gekozen kamrail is niet meer beschikbaar.'))
      return
    }
    rail ??= { id: nextShapeId(), kind: 'line', start: { x: area.x + 40, y: area.y + 40 },
      end: { x: area.x + 280, y: area.y + 40 }, groupId: `onewire-kamrail-${nextShapeId()}`,
      stroke: ONEWIRE_BRANCH_STROKE, strokeWidth: KAMRAIL_STROKE_WIDTH }
    const oldFeed = groupId ? this.#document.shapes.find((shape): shape is LineShape =>
      shape.kind === 'line' && shape.groupId === groupId && Math.abs(shape.start.y - rail.start.y) < 0.01) : undefined
    const tap = { x: oldFeed?.start.x ?? Math.min(rail.start.x, rail.end.x) + 60, y: rail.start.y }
    const direction = oldFeed && oldFeed.end.y > oldFeed.start.y ? 'bottom' : 'top'
    let generated = preserveSolarTextPositions(
      preserveSolarBreakerSettings(buildSolarInstallation(result.installation, rail.id, tap, nextShapeId, direction), previousBreaker), previousShapes)
    let dx = solarInstallationPlacement(generated, occupied, rail, area)
    if (dx === undefined) {
      generated = preserveSolarTextPositions(
        preserveSolarBreakerSettings(buildSolarInstallation(result.installation, rail.id, tap, nextShapeId, direction === 'top' ? 'bottom' : 'top'), previousBreaker), previousShapes)
      dx = solarInstallationPlacement(generated, occupied, rail, area)
    }
    if (dx === undefined) {
      globalThis.alert(uiText('No room for the PV installation. Choose an empty page or larger paper. Existing circuits have not moved.', 'Geen vrije ruimte voor de PV-installatie op dit blad. Gebruik een vrij blad of vergroot het papierformaat. Bestaande kringen zijn niet verplaatst.'))
      return
    }
    const added = generated.map((shape) => translateShape(shape, dx, 0))
    const left = Math.min(rail.start.x, rail.end.x, tap.x + dx - 20)
    const right = Math.max(rail.start.x, rail.end.x, tap.x + dx + 20)
    const resized: LineShape = { ...rail, start: { ...rail.start, x: rail.start.x <= rail.end.x ? left : right },
      end: { ...rail.end, x: rail.start.x <= rail.end.x ? right : left } }
    this.#document.shapes = [...occupied.map((shape) => shape.id === rail.id ? resized : shape), ...(newRail ? [resized] : []), ...added]
    this.#activateTool('select')
    const inverter = added.find((shape) => shape.kind === 'symbol' && shape.name === 'Omvormer')!
    this.#document.selectedId = inverter.id
    this.#document.selectedIds = new Set([inverter.id])
    this.#pushHistory()
    this.#render()
  }

  #placePendingSolarInstallation(point: Point): boolean {
    const pending = this.#pendingSolarPlacement
    if (!pending) return false
    if (pending.pageKey !== this.#pageKey || pending.project !== this.#project || this.readOnly) {
      this.#pendingSolarPlacement = null
      this.#activateTool('select')
      globalThis.alert(uiText('Active page changed. Restart PV placement on the desired page.', 'De actieve pagina is gewijzigd. Start de PV-installatie opnieuw op het gewenste blad.'))
      return true
    }

    const installation = pending.installation
    const area = this.#safeAreaRect()
    const occupied = this.#document.shapes
    let rail: LineShape | undefined
    let newRail = false
    let tap = this.#snapPoint(point)

    if (installation.kind !== 'panels') {
      rail = pending.railId
        ? occupied.find((shape): shape is LineShape =>
          shape.kind === 'line' && shape.id === pending.railId && this.#isKamrailShape(shape) &&
          !shape.hidden && !shape.locked)
        : undefined
      if (pending.railId && !rail) {
        globalThis.alert(uiText('Selected busbar unavailable. Reopen PV installation.', 'De gekozen kamrail is niet meer beschikbaar. Open de PV-installatie opnieuw.'))
        this.#pendingSolarPlacement = null
        this.#activateTool('select')
        return true
      }

      if (rail) {
        tap = this.#closestPointOnSegment(point, rail.start, rail.end)
        if (Math.hypot(point.x - tap.x, point.y - tap.y) > 72) {
          globalThis.alert(uiText('Click the selected busbar to place the PV installation.', 'Klik op de geselecteerde kamrail om de PV-installatie te plaatsen.'))
          return true
        }
      } else {
        newRail = true
        tap = {
          x: Math.max(area.x + 120, Math.min(area.x + area.width - 120, tap.x)),
          y: Math.max(area.y + 80, Math.min(area.y + area.height - 80, tap.y))
        }
        rail = {
          id: nextShapeId(),
          kind: 'line',
          start: { x: tap.x - 120, y: tap.y },
          end: { x: tap.x + 120, y: tap.y },
          groupId: `onewire-kamrail-${nextShapeId()}`,
          stroke: ONEWIRE_BRANCH_STROKE,
          strokeWidth: KAMRAIL_STROKE_WIDTH
        }
      }
    }

    let direction: 'top' | 'bottom' = 'top'
    let generated = buildSolarInstallation(installation, rail?.id, tap, nextShapeId, direction)
    let dx = solarInstallationPlacement(generated, occupied, rail, area, tap.x)
    if (dx === undefined && rail) {
      direction = 'bottom'
      generated = buildSolarInstallation(installation, rail.id, tap, nextShapeId, direction)
      dx = solarInstallationPlacement(generated, occupied, rail, area, tap.x)
    }
    if (dx === undefined) {
      globalThis.alert(uiText('No room here. Choose a different location or larger paper. Existing components have not moved.', 'Geen vrije ruimte bij deze plaats. Kies een andere plek of vergroot het papierformaat. Bestaande onderdelen zijn niet verplaatst.'))
      return true
    }

    const added = generated.map((shape) => translateShape(shape, dx, 0))
    if (rail) {
      const railId = rail.id
      const left = Math.min(rail.start.x, rail.end.x, tap.x + dx - 20)
      const right = Math.max(rail.start.x, rail.end.x, tap.x + dx + 20)
      const resized: LineShape = {
        ...rail,
        start: { ...rail.start, x: rail.start.x <= rail.end.x ? left : right },
        end: { ...rail.end, x: rail.start.x <= rail.end.x ? right : left }
      }
      this.#document.shapes = [
        ...occupied.map((shape) => shape.id === railId ? resized : shape),
        ...(newRail ? [resized] : []),
        ...added
      ]
    } else {
      this.#document.shapes = [...occupied, ...added]
    }

    const selected = added.find((shape) => shape.kind === 'symbol' && shape.name === 'Omvormer') ??
      added.find((shape) => shape.kind === 'symbol' && shape.name === 'Zonnepanelen')
    this.#document.selectedId = selected?.id ?? null
    this.#document.selectedIds = selected ? new Set([selected.id]) : new Set()
    this.#pendingSolarPlacement = null
    this.#activateTool('select')
    this.#pushHistory()
    this.#render()
    return true
  }

  #onNativeControlsCommand = (payload: {
    connectionKind?: ConnectionKind
    paper?: PaperPreset
    onewirePreset?: OneWirePreset
    onewireCompose?: OneWireComponentKind
    action?: string
    circuitId?: string
    spacingMm?: number
    roomKey?: string
    locked?: boolean
    drawingScale?: DrawingScale
    zoom?: number
  }) => {
    if (typeof payload.zoom === 'number' && Number.isFinite(payload.zoom) && payload.zoom > 0) {
      this.#zoomFromCenter(payload.zoom / this.#viewport.state.zoom)
      return
    }
    if (isDrawingScale(payload.drawingScale) && this.#project?.pages?.[this.#pageKey]?.pageType === 'groundplan') {
      if (payload.drawingScale === this.#drawingScale) return
      if (this.#drawingScale) this.#document.shapes = rescaleGroundPlan(this.#document.shapes, this.#drawingScale, payload.drawingScale)
      this.#drawingScale = payload.drawingScale
      this.#draft = null
      this.#drag = null
      this.#rebindAllOpeningsToWalls()
      this.#pushHistory()
      this.#render()
      return
    }
    if (isConnectionKind(payload.connectionKind)) {
      this.#activateTool('line')
      this.#connectionKind = payload.connectionKind
      this.#render()
      return
    }
    const paperPreset = payload.paper
    if (paperPreset && paperPreset in PAPER_PRESETS) {
      const previousWidth = this.#worldWidth
      const previousHeight = this.#worldHeight
      const target = paperWorldSize(paperPreset)
      const offsetX = (target.width - previousWidth) / 2
      const offsetY = (target.height - previousHeight) / 2
      this.#document.shapes = scaleShapesBetweenPages(this.#document.shapes, 1, offsetX, offsetY)
      this.#paperPreset = paperPreset
      this.#worldWidth = target.width
      this.#worldHeight = target.height
      this.#autoCenterView()
      this.#persist()
      this.#render()
      return
    }

    const preset = payload.onewirePreset
    if (preset && preset in ONE_WIRE_PRESETS) {
      this.#pendingSolarPlacement = null
      this.#oneWirePreset = preset
      this.#oneWireMode = 'preset'
      if (this.#tools.current !== 'onewire') this.#activateTool('onewire')
      else this.#render()
      return
    }

    const compose = payload.onewireCompose
    if (compose === 'breaker' || compose === 'differential' || compose === 'switch' || compose === 'kamrail' || compose === 'load') {
      this.#pendingSolarPlacement = null
      this.#oneWireMode = 'compose'
      this.#oneWireComposeKind = compose
      if (this.#tools.current !== 'onewire') this.#activateTool('onewire')
      else this.#render()
      return
    }

    switch (payload.action) {
      case 'solar-installation':
        void this.#configureSolarInstallation().catch((error: unknown) =>
          globalThis.alert(`PV-installatie toevoegen mislukt: ${error instanceof Error ? error.message : String(error)}`))
        return
      case 'edit-room-label': {
        const selected = this.#shapeById(this.#document.selectedId)
        if (selected && isRoomLabel(selected)) void this.#labelRoomAt(selected.position)
        return
      }
      case 'highlight-heating-circuit': {
        if (this.readOnly || this.#shapeById(this.#document.selectedId)?.heating?.kind !== 'manifold') return
        const id = payload.circuitId
        if (id && !this.#document.shapes.some((shape) => !shape.hidden && shape.heating?.kind === 'pipe' && shape.heating.circuitId === id)) return
        this.#highlightedHeatingCircuit = id && id !== this.#highlightedHeatingCircuit ? id : null
        this.#render()
        return
      }
      case 'toggle-heating-coverage':
        this.#showHeatingCoverage = !this.#showHeatingCoverage
        this.#render()
        return
      case 'set-heating-circuit-lock': {
        if (this.readOnly || !payload.circuitId) return
        this.#document.shapes = this.#document.shapes.map((shape) => shape.heating?.kind === 'pipe' && shape.heating.circuitId === payload.circuitId
          ? { ...shape, heating: { ...shape.heating, circuitLocked: payload.locked === true } } : shape)
        this.#pushHistory()
        this.#render()
        return
      }
      case 'set-heating-circuit-spacing':
      case 'regenerate-heating-circuit': {
        if (!this.readOnly && payload.circuitId) this.#reflowHeatingCircuit(payload.circuitId, payload.spacingMm)
        return
      }
      case 'regenerate-heating-room': {
        const owner = this.#document.shapes.find((shape) => shape.kind === 'rect' && shape.heating?.kind === 'manifold' && shape.heating.automatic)
        if (owner?.kind === 'rect' && payload.roomKey) void this.#generateHeatingAt(owner.start, this.#heatingSettingsFrom(owner.heating!), payload.roomKey)
        return
      }
      case 'redraw-heating-route': {
        const shape = this.#shapeById(this.#document.selectedId)
        if (shape?.kind === 'rect' && shape.heating?.kind === 'pipe' && !shape.locked) {
          this.#activateTool('heating-pipe')
          this.#heatingPipeReplacement = cloneShape(shape) as RectShape
          this.#heatingPipePoints = []
          this.#render()
        }
        return
      }
      case 'water-plan':
        if (!this.#drawingScale || this.#project?.pages[this.#pageKey]?.pageType !== 'groundplan') {
          window.alert(uiText('Open a scaled floor plan.', 'Open een grondplan met schaal.'))
          return
        }
        this.#activateTool('select')
        this.#waterTool = this.#document.shapes.some(s=>s.kind==='rect' && s.sanitary) ? 'edit' : 'cold'
        this.#render()
        return
      case 'keepit-electrical': {
        const analysis = this.analyzeBindings()
        const project=this.#project
        const estimates=project ? estimateCircuitCables(project,buildCircuitSchedulePages(project,analysis).items,
          project.pages[this.#pageKey]?.pageType==='groundplan' ? {key:this.#pageKey,state:this.#nativeDocumentState()} : undefined) : []
        const {items, review} = electricalMaterials(analysis,estimates)
        if (!items.length && !review.length) return window.alert(uiText('No bound circuits.', 'Geen gekoppelde kringen.'))
        chooseKeepitJob(items, { titleText:'Alelek', review, description: uiText(
          'Check ratings. Optional: estimated cable metres without spare, single frames and boxes per matched Niko device. Check combinations.',
          'Controleer automaatwaarden. Optioneel: geraamde kabelmeters zonder reserve, enkelvoudige afdekplaat en doos per herkend Niko-toestel. Controleer combinaties.') })
        return
      }
      case 'add-heating-keepit':
      case 'export-heating-keepit':
      case 'export-heating-materials':
      case 'export-heating-csv': {
        const presented = this.#displayShapes()
        const selected = presented.find(shape => shape.id === this.#document.selectedId)
        const owner = selected?.heating?.kind === 'manifold' || selected?.heating?.kind === 'table' ? selected
          : presented.find(shape => shape.heating?.kind === 'manifold') ?? presented.find(shape => shape.heating?.kind === 'table')
        let data = owner?.heating
        const notes: string[] = []
        let missingSource = false
        if (data?.sourcePageKey && data.sourcePageKey !== this.#pageKey) {
          const source = this.#nativeStateForPage(data.sourcePageKey as UUID)?.shapes
          const live = source && presentHeatingTables(source, undefined, shapeBounds).find(shape => shape.heating?.kind === 'manifold')?.heating
          if (live) data = live
          else {
            missingSource = true
            notes.push('Bronlegplan of verdeler ontbreekt; deze gegevens zijn niet als actueel legplan bevestigd.')
          }
        }
        if (payload.action === 'export-heating-keepit' || payload.action === 'add-heating-keepit') {
          if (!data || missingSource) return window.alert(uiText('The source heating plan is missing.', 'Het bronlegplan ontbreekt.'))
          const proposal = keepitDFloor(data)
          if (!proposal) return window.alert(keepitHeatingBlockReason(data))
          if (payload.action === 'add-heating-keepit') {
            chooseKeepitJob(proposal.items, { titleText: 'Desco · D-Floor', review: proposal.review,
              description: uiText('D-Floor pipe, manifold and bend guides. Check the supply, return and end fittings separately.',
                'D-Floor buis, verdeler en geleidingsbochten. Controleer aanvoer, retour en eindstukken afzonderlijk.') })
            return
          }
          const cuts = proposal.cuts.map(c => c.roll.m + ' m: ' + c.circuits.map(r => r.id).join(', ')).join('\n')
          if (window.confirm('Keepit · Desco · D-Floor 16×2 mm · ' + proposal.metres + ' m\n' + cuts + '\n\n' +
            uiText('Concept proposal: pipe, stainless manifold and bend guides. Check the design reviews and compatibility. Fittings and fixings excluded. Download CSV?',
              'Conceptvoorstel: buis, inox collector en geleidingsbochten. Beoordeel de ontwerpcontroles en controleer compatibiliteit. Zonder koppelingen en bevestiging. CSV downloaden?'))) {
            this.#download('Keepit-Desco-D-Floor.csv', proposal.csv, 'text/csv;charset=utf-8')
          }
          return
        }
        if (data?.rows) {
          const materials = payload.action === 'export-heating-materials'
          this.#download(materials ? 'vloerverwarming-materialen.csv' : 'vloerverwarming-kringen.csv',
            materials ? heatingMaterialsCSV(data.rows, missingSource || data.coverage?.stale ? undefined : data.wallPassages, data, notes)
              : heatingScheduleCSV(data.rows, data.audit, notes), 'text/csv;charset=utf-8')
        }
        return
      }
      case 'connect-heating-manifold':
      case 'regenerate-heating-plan': {
        const manifold = this.#document.shapes.find((shape) => shape.kind === 'rect' && shape.heating?.kind === 'manifold' && shape.heating.automatic)
        if (manifold?.kind === 'rect') {
          const settings = this.#heatingSettingsFrom(manifold.heating!)
          if (payload.action === 'connect-heating-manifold') settings.connectionMode = 'ports'
          void this.#generateHeatingAt(manifold.start, settings)
        }
        return
      }
      case 'calibrate-drawing-scale':
        void this.#calibrateDrawingScale()
        return
      case 'margin-inc':
        this.#printMargin = Math.min(this.#printMargin + 1, 50)
        this.#persist()
        this.#render()
        return
      case 'margin-dec':
        this.#printMargin = Math.max(this.#printMargin - 1, DEFAULT_PRINT_MARGIN_MM)
        this.#persist()
        this.#render()
        return
      case 'onewire-next':
        this.#advanceOneWireBinding()
        if (this.#tools.current !== 'onewire') this.#activateTool('onewire')
        return
      case 'onewire-reset-panel':
        this.#oneWireAnchor = null
        this.#oneWireLastPoint = null
        this.#oneWireBusBarId = null
        if (this.#tools.current !== 'onewire') this.#activateTool('onewire')
        else this.#render()
        return
      case 'onewire-realign':
        if (!this.#realignExistingOneWire()) window.alert(uiText('No one-wire elements to realign on this page.', 'Geen eendraadselementen om opnieuw uit te lijnen.'))
        return
      case 'focus-selection':
        this.#focusSelection()
        return
      case 'export-json':
        this.#download('cadle-drawing.json', this.#serialize(), 'application/json;charset=utf-8')
        return
      case 'export-pdf':
        void globalThis.cadleShell.exportProjectPdf().catch(() => window.alert(uiText('Unable to export PDF', 'PDF exporteren mislukt')))
        return
      case 'print-svg':
        void this.#printSvg().catch(() => window.alert('Unable to print SVG'))
        return
      case 'import-json':
        this.shadowRoot?.querySelector<HTMLInputElement>('.file-input')?.click()
        return
      case 'clear':
        if (!window.confirm(uiText('Clear the drawing?', 'Tekening wissen?'))) return
        this.#document.shapes = []
        this.#document.selectedId = null
        this.#draft = null
        this.#drag = null
        this.#pushHistory()
        this.#render()
        return
    }
  }

  #onImportChange = (event: Event) => {
    const input = event.target as HTMLInputElement | null
    const file = input?.files?.[0]
    if (file) this.#importJson(file)
  }

  #commitHeatingPipe() {
    if (this.#heatingPipePoints.length < 2) return
    const original = this.#heatingPipeReplacement
    if (original && !this.#document.shapes.some((shape) => shape.id === original.id)) { this.#activateTool('select'); return }
    const data = original?.heating ? { ...original.heating, manualRoute: true } : heatingDefaults('pipe', this.#drawingScale ?? DEFAULT_DRAWING_SCALE)
    const shape = { ...original, ...createHeatingPipe(original?.id ?? nextShapeId(), this.#heatingPipePoints, data), ...(original ? { rotation: 0, flipX: false, flipY: false } : {}) }
    if (original) this.#document.shapes = this.#document.shapes.map((item) => item.id === original.id ? shape : item)
    else this.#document.shapes.push(shape)
    this.#document.selectedId = shape.id
    this.#document.selectedIds = new Set([shape.id])
    this.#heatingPipePoints = []
    this.#heatingPipeHover = null
    this.#pushHistory()
    this.#activateTool('select')
  }

  #stairRoutePreviewTemplate() {
    if (!this.#stairRoutePoints.length || !this.#stairRouteHover) return nothing
    const points = cleanStairRoute([...this.#stairRoutePoints, this.#stairRouteHover])
    const driveway = this.#tools.current === 'driveway-route'
    const width = drawingUnitsForMetres((driveway ? this.#drivewayWidthCm : this.#stairWidthCm) / 100, this.#drawingScale ?? DEFAULT_DRAWING_SCALE)
    return svg`
      ${driveway
        ? this.#drivewayClosed
          ? !drivewayAreaError(points) ? this.#shapeTemplate(createDrivewayArea('__driveway-preview__', points, this.#drivewayMaterial), false, 'draft') : nothing
          : !drivewayRouteError(points, width) ? this.#shapeTemplate(createDriveway('__driveway-preview__', points, width, this.#drivewayMaterial, this.#drivewayCurved), false, 'draft') : nothing
        : !stairRouteError(points, width) ? this.#shapeTemplate(createStairRoute('__stair-preview__', points, width), false, 'draft') : nothing}
      <polyline data-stair-route-preview points=${(driveway && this.#drivewayClosed && points.length >= 3 ? [...points, points[0]] : points).map((p) => `${p.x},${p.y}`).join(' ')}
        fill="none" stroke="var(--md-sys-color-primary, #356859)" stroke-width="1" stroke-dasharray="4 4" pointer-events="none"></polyline>
    `
  }

  #commitStairRoute() {
    const widthInput = this.shadowRoot?.querySelector<HTMLInputElement>('.stair-route-status input')
    if (widthInput && !widthInput.checkValidity()) { widthInput.reportValidity(); return }
    const points = cleanStairRoute(this.#stairRoutePoints)
    const width = drawingUnitsForMetres(this.#stairWidthCm / 100, this.#drawingScale ?? DEFAULT_DRAWING_SCALE)
    this.#stairRouteError = stairRouteError(points, width)
    if (this.#stairRouteError) { this.#render(); return }
    const shape = createStairRoute(nextShapeId(), points, width)
    this.#document.shapes.push(shape)
    this.#document.selectedId = shape.id
    this.#document.selectedIds = new Set([shape.id])
    this.#pushHistory()
    this.#activateTool('select')
  }

  #commitDriveway() {
    const widthInput = this.shadowRoot?.querySelector<HTMLInputElement>('.driveway-route-status input')
    if (widthInput && !widthInput.checkValidity()) { widthInput.reportValidity(); return }
    const points = cleanStairRoute(this.#stairRoutePoints)
    const width = drawingUnitsForMetres(this.#drivewayWidthCm / 100, this.#drawingScale ?? DEFAULT_DRAWING_SCALE)
    this.#stairRouteError = this.#drivewayClosed ? drivewayAreaError(points) : drivewayRouteError(points, width)
    if (this.#stairRouteError) { this.#render(); return }
    const shape = this.#drivewayClosed
      ? createDrivewayArea(nextShapeId(), points, this.#drivewayMaterial)
      : createDriveway(nextShapeId(), points, width, this.#drivewayMaterial, this.#drivewayCurved)
    this.#document.shapes.push(shape)
    this.#document.selectedId = shape.id
    this.#document.selectedIds = new Set([shape.id])
    this.#pushHistory()
    this.#activateTool('select')
  }

  async #labelRoomAt(point: Point) {
    if (this.readOnly || this.#roomLabelBusy || this.#project?.pages?.[this.#pageKey]?.pageType !== 'groundplan') return
    const pageKey = this.#pageKey, project = this.#project, signature = JSON.stringify(this.#document.shapes), job = ++this.#roomLabelJob
    this.#roomLabelBusy = true
    this.#roomLabelError = null
    try {
      const grid = buildHeatingGrid(this.#document.shapes, this.#drawingScale ?? DEFAULT_DRAWING_SCALE, 200, point, undefined, { includeClosedRooms: true })
      const region = grid.rooms.find((room) => room.id === grid.room[grid.index(point)])
      if (!region) throw new Error(uiText('Click inside an enclosed room. Check walls and doorways.', 'Klik binnen een gesloten ruimte. Controleer de muren en deuropeningen.'))
      const existing = roomLabelInRegion(this.#document.shapes, grid, region.id)
      const values = await globalThis.cadleShell.requestInput({
        title: existing ? uiText('Edit room', 'Ruimte wijzigen') : uiText('Name room', 'Ruimte benoemen'), submitLabel: uiText('Save room', 'Ruimte bewaren'),
        description: uiText('ID and name appear on the plan and in the circuit overview.', 'De ID en naam verschijnen op het plan en in het kringenoverzicht.'),
        fields: [
          { name: 'roomId', label: uiText('Room ID', 'Ruimte-ID'), value: existing?.roomLabel.id ?? nextRoomLabelId(this.#document.shapes), required: true, maxLength: 32 },
          { name: 'roomName', label: uiText('Room name', 'Ruimtenaam'), value: existing?.roomLabel.name ?? (/^Ruimte \d+$/.test(region.name) ? '' : region.name), required: true, maxLength: 100 }
        ],
        validate: (values) => {
          if (!values.roomId?.trim() || !values.roomName?.trim()) return uiText('Enter a room ID and name.', 'Vul een ruimte-ID en naam in.')
          if (values.roomId.length > 32 || values.roomName.length > 100) return uiText('Use up to 32 characters for the ID and 100 for the name.', 'Gebruik maximaal 32 tekens voor de ID en 100 voor de naam.')
          return this.#document.shapes.some((shape) => isRoomLabel(shape) && shape.id !== existing?.id &&
            shape.roomLabel.id.toUpperCase() === values.roomId.trim().toUpperCase()) ? uiText('Room ID already in use.', 'Deze ruimte-ID is al in gebruik.') : null
        }
      })
      if (!values || job !== this.#roomLabelJob || pageKey !== this.#pageKey || project !== this.#project) return
      if (signature !== JSON.stringify(this.#document.shapes)) throw new Error(uiText('Drawing changed. Click inside the room again.', 'De tekening is gewijzigd. Klik opnieuw in de ruimte.'))
      const result = assignRoomLabel(this.#document.shapes, grid, point, { id: values.roomId, name: values.roomName }, nextShapeId)
      this.#document.shapes = result.shapes
      this.#document.selectedId = result.annotation.id
      this.#document.selectedIds = new Set([result.annotation.id])
      this.#pushHistory()
    } catch (error) {
      if (job === this.#roomLabelJob) this.#roomLabelError = error instanceof Error ? error.message : uiText('Could not name room.', 'De ruimte kon niet worden benoemd.')
    } finally {
      if (job === this.#roomLabelJob) { this.#roomLabelBusy = false; this.#render() }
    }
  }

  #heatingSettingsFrom(data: HeatingData): AutomaticHeatingSettings {
    return { diameterMm: data.diameterMm, spacingMm: data.spacingMm, design: data.design, edgeMm: data.edgeMm,
      connectionMode: data.connectionMode ?? 'ports', roomCircuitCounts: data.roomCircuitCounts, preferredCapacity: data.preferredCapacity, preferredCircuitLengthM: data.preferredCircuitLengthM,
      allowExtraCircuit: data.allowExtraCircuit ?? false, allowLongerCircuits: data.allowLongerCircuits ?? false, allowWallPassages: data.allowWallPassages ?? true, circuitSpacingMm: data.circuitSpacingMm, shareSmallRooms: data.shareSmallRooms, heatSourceRoom: data.heatSourceRoom, autoHeatHall: data.autoHeatHall, manifoldSide: data.manifoldSide,
      capacity: data.capacity ?? Math.max(data.circuits, 12), excludedRoomKeys: data.excludedRoomKeys }
  }

  #reflowHeatingCircuit(id: string, requested?: number) {
    const owner = this.#document.shapes.find((s): s is RectShape => s.kind === 'rect' && s.heating?.kind === 'manifold' && s.heating.automatic === true)
    const loop = this.#document.shapes.find((s) => s.heating?.kind === 'pipe' && s.heating.circuitId === id && s.heating.pipeRole === 'loop')
    if (!owner || !loop || loop.heating!.circuitLocked || this.#automaticHeatingBusy) return
    const spacingMm = requested ?? loop.heating!.spacingMm
    if (!Number.isFinite(spacingMm) || spacingMm < 50 || spacingMm > 500) return
    const circuitSpacingMm = { ...owner.heating!.circuitSpacingMm }
    if (Math.round(spacingMm) === owner.heating!.spacingMm) delete circuitSpacingMm[id]
    else circuitSpacingMm[id] = Math.round(spacingMm)
    void this.#generateHeatingAt(owner.start, { ...this.#heatingSettingsFrom(owner.heating!), circuitSpacingMm }, undefined, id)
  }

  getAutomaticHeatingSettings(): AutomaticHeatingSettings | undefined {
    const manifold = this.#document.shapes.find(shape => shape.heating?.kind === 'manifold' && shape.heating.automatic)
    return manifold?.heating ? this.#heatingSettingsFrom(manifold.heating) : undefined
  }

  startAutomaticHeatingPlan(settings: AutomaticHeatingSettings) {
    if (this.readOnly || this.#project?.pages?.[this.#pageKey]?.pageType !== 'groundplan') return
    this.#cancelHeatingCalculation()
    this.#automaticHeatingDiagnostic = null
    this.#heatingDiagnosticRoom = null
    this.#automaticHeatingError = null
    this.#automaticHeatingNotice = null
    this.#automaticHeatingRetry = null
    this.#automaticHeatingSettings = { allowExtraCircuit: false, allowLongerCircuits: false, allowWallPassages: true, connectionMode: 'ports', shareSmallRooms: false, heatSourceRoom: false, manifoldSide: 'auto', ...settings }
    this.#activateTool('heating-manifold')
  }

  async #configureHeatingPlacement(retry = false) {
    const pending = retry ? this.#automaticHeatingRetry : null
    const previous = pending?.settings ?? this.#automaticHeatingSettings
    if (!previous) return
    const page = this.#pageKey
    const walls = this.#document.shapes.filter(s => s.kind === 'wall' && !s.hidden)
    const anchor = pending?.point ?? (walls[0]?.kind === 'wall' ? walls[0].start : undefined)
    const roomFields = () => {
      if (!anchor || !walls.length) return []
      try {
        const grid = buildHeatingGrid(this.#document.shapes, this.#drawingScale ?? DEFAULT_DRAWING_SCALE,
          previous.spacingMm, anchor, { pipeDiameterMm: previous.diameterMm,
            minBendRadiusMm: heatingDesignLimits(previous.diameterMm, previous.design).minBendRadiusMm })
        return grid.rooms.map(room => ({ key: heatingRoomKey(room), label: room.name }))
      } catch { return [] } // Keep the settings available even on an incomplete floor.
    }
    const rooms = roomFields()
    const values = await globalThis.cadleShell.requestInput({ title: uiText('Manifold settings', 'Verdelerinstellingen'), submitLabel: retry ? uiText('Recalculate', 'Opnieuw berekenen') : uiText('Apply', 'Toepassen'), fields: [
      { name: 'capacity', label: uiText('Available manifold outlets', 'Beschikbare verdelergroepen'), type: 'number', min: 1, max: 24, value: String(previous.preferredCapacity ?? previous.capacity ?? 12), required: true },
      { name: 'connectionMode', label: uiText('Connection', 'Aansluiting'), value: previous.connectionMode ?? 'ports', options: [
        { value: 'ports', label: uiText('Connect to manifold outlets', 'Aansluiten op verdelergroepen') },
        { value: 'zone', label: uiText('Draft with open ends', 'Schets met open uiteinden') }
      ] },
      { name: 'allowExtraCircuit', label: uiText('One extra circuit', 'Eén extra kring'), value: previous.allowExtraCircuit ? 'yes' : 'no', options: [{ value: 'yes', label: uiText('Add if it improves the layout', 'Toevoegen als dat een beter plan geeft') }, { value: 'no', label: uiText('Stay within the selected count', 'Binnen het ingestelde aantal blijven') }] },
      { name: 'allowLongerCircuits', label: uiText('Longer circuits', 'Langere kringen'), value: previous.allowLongerCircuits ? 'yes' : 'no', options: [{ value: 'yes', label: uiText('Up to 120 m as a last resort', 'Tot 120 m als laatste terugval') }, { value: 'no', label: uiText('Keep the selected length limit', 'De ingestelde lengtegrens aanhouden') }] },
      { name: 'allowWallPassages', label: uiText('Wall penetrations', 'Muurdoorvoeren'), value: previous.allowWallPassages !== false ? 'yes' : 'no', options: [{ value: 'yes', label: uiText('Limited use for long detours via doors', 'Beperkt, bij een grote omweg via deuren') }, { value: 'no', label: uiText('Existing openings only', 'Alleen bestaande doorgangen') }] },
      { name: 'edgeMm', label: uiText('Wall clearance (mm)', 'Randafstand tot muren (mm)'), type: 'number', min: 0, max: 1000, value: String(previous.edgeMm ?? 100), required: true, description: uiText('Clearance for heating loops. Connections use openings and account for available space.', 'Afstand voor de verwarmingslussen. De aansluitbuizen zoeken doorgangen en houden rekening met de beschikbare ruimte.') },
      { name: 'heatSourceRoom', label: uiText('Manifold room', 'Ruimte van de verdeler'), value: previous.autoHeatHall ? 'auto' : previous.heatSourceRoom === false ? 'no' : 'yes', options: [{ value: 'auto', label: uiText('Automatically heat a central hall', 'Centrale nachthal automatisch verwarmen') }, { value: 'no', label: uiText('Connections only, no dedicated loop', 'Alleen doorvoer, geen eigen verwarmingslus') }, { value: 'yes', label: uiText('Heat this room too', 'Ook verwarmen') }] },
      { name: 'shareSmallRooms', label: uiText('Small adjacent rooms', 'Kleine aangrenzende ruimtes'), value: previous.shareSmallRooms ? 'yes' : 'no', options: [{ value: 'yes', label: uiText('May share a circuit', 'Mogen een kring delen') }, { value: 'no', label: uiText('Separate circuits', 'Afzonderlijke kringen') }] },
      { name: 'manifoldSide', label: uiText('Manifold connection side', 'Aansluitzijde verdeler'), value: previous.manifoldSide ?? 'auto', options: [{ value: 'auto', label: uiText('Automatically towards opening', 'Automatisch richting doorgang') }, { value: 'top', label: uiText('Top of plan', 'Bovenkant op plan') }, { value: 'bottom', label: uiText('Bottom of plan', 'Onderkant op plan') }] },
      { name: 'maxCircuitLengthM', label: uiText('Maximum circuit length including connections (m)', 'Maximale kringlengte incl. aansluitingen (m)'), type: 'number', min: 20, max: 300, value: String(previous.design?.maxCircuitLengthM ?? 100), required: true, description: uiText('Only adjust using the selected pipe specifications and hydraulic calculations.', 'Alleen aanpassen volgens het gekozen buisproduct en de hydraulische berekening.') },
      { name: 'allowanceM', label: uiText('Risers and spare per circuit (m)', 'Opstanden + snijreserve per kring (m)'), type: 'number', min: 0, max: 30, step: .1, value: String(previous.design?.allowanceM ?? ''), description: uiText('Included in the maximum circuit length.', 'Telt mee voor de maximale kringlengte.') },
      ...rooms.map(({ key, label }) => ({ name: key, label: label + uiText(' · circuits', ' · kringen'),
        type: 'number' as const, min: 0, max: 24, step: 1, value: String(previous.roomCircuitCounts?.[key] ?? 0),
        description: uiText('0 = automatic. Fixed counts keep rooms separate.', '0 = automatisch. Vaste aantallen houden ruimtes apart.') })),
      ...(readHeatingPipeProfiles().length ? [{ name: 'profile', label: uiText('Pipe profile', 'Buisprofiel'), value: '', options: [{ value: '', label: uiText('Keep current product data', 'Huidige productgegevens behouden') }, ...readHeatingPipeProfiles().map((p) => ({ value: p.id, label: p.name }))] }] : [])
    ] })
    if (!values || page !== this.#pageKey) return
    const capacity = Number(values.capacity), edgeMm = Number(values.edgeMm)
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 24 || !Number.isFinite(edgeMm) || edgeMm < 0 || edgeMm > 1000) return
    const maxCircuitLengthM = Number(values.maxCircuitLengthM)
    if (!Number.isFinite(maxCircuitLengthM) || maxCircuitLengthM < 20 || maxCircuitLengthM > 300) return
    const allowanceM = values.allowanceM?.trim() ? Number(values.allowanceM) : undefined
    if (allowanceM !== undefined && (!Number.isFinite(allowanceM) || allowanceM < 0 || allowanceM > 30)) return
    const profile = readHeatingPipeProfiles().find((p) => p.id === values.profile)
    const settings: AutomaticHeatingSettings = { ...previous, capacity, preferredCapacity: capacity, preferredCircuitLengthM: maxCircuitLengthM,
      roomCircuitCounts: rooms.length ? Object.fromEntries(rooms.filter(({ key }) => Number(values[key]) > 0)
        .map(({ key }) => [key, Number(values[key])])) : previous.roomCircuitCounts,
      connectionMode: values.connectionMode === 'zone' ? 'zone' : 'ports',
      allowExtraCircuit: values.allowExtraCircuit === 'yes', allowLongerCircuits: values.allowLongerCircuits === 'yes', allowWallPassages: values.allowWallPassages === 'yes', edgeMm, autoHeatHall: values.heatSourceRoom === 'auto', heatSourceRoom: values.heatSourceRoom === 'yes', shareSmallRooms: values.shareSmallRooms === 'yes',
      manifoldSide: values.manifoldSide as AutomaticHeatingSettings['manifoldSide'], diameterMm: profile?.diameterMm ?? previous.diameterMm,
      design: { ...(profile ? applyHeatingPipeProfile(profile, previous.design) : { ...previous.design, maxCircuitLengthM }), allowanceM } }
    if (pending && pending === this.#automaticHeatingRetry) void this.#generateHeatingAt(pending.point, settings, pending.onlyRoom, pending.onlyCircuitId)
    else if (this.#automaticHeatingSettings === previous) { this.#automaticHeatingSettings = settings; this.#render() }
  }

  #cancelHeatingCalculation() {
    this.#automaticHeatingAbort?.abort()
    this.#automaticHeatingAbort = null
    this.#automaticHeatingResume = null
    this.#automaticHeatingBusy = false
    this.#automaticHeatingProgress = null
    this.#automaticHeatingSettings = null
  }

  async #generateHeatingAt(point: Point, settings: AutomaticHeatingSettings, onlyRoom?: string, onlyCircuitId?: string) {
    if (this.#automaticHeatingBusy || !this.#project || !this.#pageKey) return
    this.#highlightedHeatingCircuit = null
    const pageKey = this.#pageKey, project = this.#project
    const signature = JSON.stringify(this.#nativeDocumentState())
    const controller = new AbortController()
    this.#automaticHeatingAbort = controller
    this.#automaticHeatingBusy = true
    this.#automaticHeatingResume = null
    this.#automaticHeatingProgress = null
    this.#automaticHeatingDiagnostic = null
    this.#heatingDiagnosticRoom = null
    this.#automaticHeatingError = null
    this.#automaticHeatingNotice = null
    this.#automaticHeatingRetry = { point, settings, onlyRoom, onlyCircuitId }
    this.#render()
    try {
      let lastAutomaticResume: HeatingPlanningProgress | undefined, roomRetries = 0, roomProgress = 0, resumedRoomProgress = 0
      const scene = this.#document.shapes.filter((shape) => !shape.heating?.automatic && !shape.generationKey?.startsWith('heating-penetration:'))
      const existingManifold = this.#document.shapes.find((shape): shape is RectShape => shape.kind === 'rect' && shape.heating?.kind === 'manifold' && shape.heating.automatic)
      const oldPipes = this.#document.shapes.filter((shape): shape is RectShape => shape.kind === 'rect' && shape.heating?.kind === 'pipe' && shape.heating.automatic)
      const reflowCircuit = onlyCircuitId ? oldPipes.filter((pipe) => pipe.heating!.circuitId === onlyCircuitId) : undefined
      if (onlyCircuitId && (!reflowCircuit?.length || reflowCircuit.some((p) => p.heating!.circuitLocked))) throw new Error(uiText('Unlock this circuit before changing spacing.', 'Maak de kring eerst los om de legafstand te wijzigen.'))
      const scope = onlyRoom ? heatingRoomScope(oldPipes.map((pipe) => pipe.heating!), onlyRoom) : undefined
      const locked = new Set(oldPipes.filter((pipe) => pipe.heating!.circuitLocked || (onlyCircuitId ? pipe.heating!.circuitId !== onlyCircuitId : settings.circuitSpacingMm?.[pipe.heating!.circuitId!] !== undefined || (scope && !scope.has(pipe.heating!.roomKey ?? '')))).map((pipe) => pipe.heating!.circuitId))
      const preserved = oldPipes.filter((pipe) => locked.has(pipe.heating!.circuitId))
      if (preserved.length && existingManifold?.heating?.connectionMode === 'zone' && settings.connectionMode === 'ports')
        throw new Error(uiText('Unlock circuits and reset individual spacing before connecting open ends.', 'Maak vaste kringen los en herstel de individuele legafstanden vóór het aansluiten van open uiteinden.'))
      const result = await runHeatingPlanner({ scene, position: point, settings, preserved, existingManifold, onlyRoom, reflowCircuit,
        scale: this.#drawingScale ?? DEFAULT_DRAWING_SCALE, pageArea: this.#safeAreaRect() }, {
        signal: controller.signal,
        onPaused: (resume) => {
          if (this.#automaticHeatingAbort !== controller) return
          const progress = this.#automaticHeatingProgress
          const newStrategy = (progress?.alternateSide !== lastAutomaticResume?.alternateSide && !!progress?.alternateSide) ||
            (progress?.nearbyDraftPosition !== lastAutomaticResume?.nearbyDraftPosition && !!progress?.nearbyDraftPosition)
          const advanced = progress && (!lastAutomaticResume || newStrategy || (progress.attempt ?? 0) > (lastAutomaticResume.attempt ?? 0) ||
            (progress.attempt ?? 0) === (lastAutomaticResume.attempt ?? 0) &&
            ((progress.preparedCircuits ?? 0) > (lastAutomaticResume.preparedCircuits ?? 0) ||
              (progress.completedCircuits ?? 0) > (lastAutomaticResume.completedCircuits ?? 0) ||
              (progress.completedRooms ?? 0) > (lastAutomaticResume.completedRooms ?? 0) ||
              (progress.routeAttempts ?? 0) > (lastAutomaticResume.routeAttempts ?? 0)))
          const advancedLayout = (progress?.attempt ?? 0) > Math.max(1, lastAutomaticResume?.attempt ?? 0)
          const madeProgress = newStrategy || roomProgress > resumedRoomProgress || advanced &&
            (progress?.phase === 'connections' && ((progress.preparedCircuits ?? 0) > 0 || (progress.routeAttempts ?? 0) > 0) ||
              progress?.phase === 'circuits' && ((progress.completedRooms ?? 0) > 0 || (progress.routeAttempts ?? 0) > 0) || advancedLayout)
          const retryFieldWork = !madeProgress && (progress?.phase === 'feeds' || progress?.phase === 'circuits') && roomRetries < 2
          const resumeAutomatically = madeProgress || retryFieldWork
          this.#automaticHeatingResume = () => {
            if (signature !== JSON.stringify(this.#nativeDocumentState())) {
              this.#cancelHeatingCalculation()
              this.#automaticHeatingError = uiText('Drawing changed. Recalculate with the updated drawing.', 'De tekening is gewijzigd. Bereken het legplan opnieuw met de aangepaste tekening.')
              this.#render(); return
            }
            this.#automaticHeatingResume = null; this.#render(); resume()
          }
          if (resumeAutomatically) {
            if (madeProgress) roomRetries = 0
            else if (retryFieldWork) roomRetries++
            resumedRoomProgress = roomProgress
            lastAutomaticResume = progress
            this.#automaticHeatingResume()
          } else this.#render()
        },
        onProgress: (progress) => {
          if (this.#automaticHeatingAbort !== controller) return
          roomProgress = Math.max(roomProgress, progress.completedRooms ?? 0)
          this.#automaticHeatingProgress = progress
          this.#render()
        }
      })
      if (this.#automaticHeatingAbort !== controller || pageKey !== this.#pageKey || project !== this.#project) return
      if (signature !== JSON.stringify(this.#nativeDocumentState())) throw new Error(uiText('Drawing changed during calculation. Recalculate with the updated drawing.', 'De tekening is tijdens de berekening gewijzigd. Bereken het legplan opnieuw met de aangepaste tekening.'))
      const review = reviewHeatingAutoplan(result)
      if (!review.valid) throw new Error(review.physicalErrors[0]?.message ?? uiText('The planner did not return a complete, verified circuit layout. The existing drawing has been kept.', 'De planner gaf geen volledige, gecontroleerde kringindeling terug. De bestaande tekening is behouden.'))
      const warnings = [
        ...(review.uncoveredRooms.length ? [uiText('Incomplete floor coverage: ', 'Onvolledige vloerdekking: ') + review.uncoveredRooms.map(room => `${room.name} (${room.gapM2.toFixed(2)} m²)`).join(', ') + '.'] : []),
        ...(review.designErrors.length ? [uiText('Design checks require review: ', 'Ontwerpcontroles vereisen beoordeling: ') + review.designErrors.map(issue => issue.message).join(' ')] : []),
        ...(review.safetyReviews.length ? [uiText('Connection/clearance checks require review: ', 'Aansluitingen en vrije ruimte vereisen beoordeling: ') + review.safetyReviews.map(issue => issue.message).join(' ')] : []),
        ...(review.openEnds ? [uiText('Draft with open manifold ends; not ready for installation.', 'Schets met open verdeleruiteinden; niet klaar voor uitvoering.')] : [])
      ]
      if (oldPipes.length || existingManifold) {
        if (review.needsReview) {
          const answer = await cadleShell.requestInput({ title: uiText('Replace existing heating plan with a draft?', 'Bestaand legplan vervangen door een voorlopig plan?'),
            description: warnings.join(' ') + ' ' + uiText('Cancel to keep the current plan intact. A recovery point is created if you apply the draft.', 'Annuleer om het huidige plan te behouden. Bij toepassen wordt een herstelpunt aangemaakt.'),
            submitLabel: uiText('Apply draft', 'Voorlopig plan toepassen'), fields: [] })
          if (this.#automaticHeatingAbort !== controller || pageKey !== this.#pageKey || project !== this.#project) return
          if (!answer) throw new Error(uiText('The existing heating plan was kept. Adjust settings and retry for a complete layout.', 'Het bestaande legplan is behouden. Pas de instellingen aan en probeer opnieuw voor een volledig plan.'))
        }
        if (signature !== JSON.stringify(this.#nativeDocumentState())) throw new Error(uiText('Drawing changed during calculation. Recalculate with the updated drawing.', 'De tekening is tijdens de berekening gewijzigd. Bereken het legplan opnieuw met de aangepaste tekening.'))
        // Save all pages, including the old schedule sheets, before replacing
        // anything. A persistence failure leaves the existing plan untouched.
        await this.createRecoveryPoint(uiText('Before automatic heating layout', 'Vóór automatisch legplan vloerverwarming'))
        if (this.#automaticHeatingAbort !== controller || pageKey !== this.#pageKey || !this.#project) return
        if (signature !== JSON.stringify(this.#nativeDocumentState())) throw new Error(uiText('Drawing changed during calculation. Recalculate with the updated drawing.', 'De tekening is tijdens de berekening gewijzigd. Bereken het legplan opnieuw met de aangepaste tekening.'))
      }
      const oldTables = Object.entries(this.#project.pages).filter(([, page]) => page.heatingScheduleOf === pageKey).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0))
      const tables = result.shapes.filter((shape) => shape.heating?.kind === 'table')
      for (const table of tables) table.heating!.sourcePageKey = pageKey
      for (const [key] of oldTables) delete this.#project.pages[key]
      const firstOrder = Math.max(0, ...Object.values(this.#project.pages).map((page) => page.order ?? 0)) + 1
      if (result.tableOnSeparatePage) for (const [index, table] of tables.entries()) {
        const key = (oldTables[index]?.[0] ?? crypto.randomUUID()) as UUID
        const area = safeAreaRect(PAPER_PRESETS['a4-landscape'], 10, 2376, 1680)
        const fitted = table.kind === 'rect' ? fitHeatingSchedulePage(table, area) : table
        const state = { ...this.#nativeDocumentState(), shapes: [fitted], paperPreset: 'a4-landscape', printMargin: 10, worldWidth: 2376, worldHeight: 1680 }
        this.#project.pages[key] = { creationTime: oldTables[index]?.[1].creationTime ?? Date.now(),
          name: `Kringentabel vloerverwarming${tables.length > 1 ? ` ${index + 1}/${tables.length}` : ''}`, pageType: 'groundplan', heatingScheduleOf: pageKey,
          order: oldTables[index]?.[1].order ?? firstOrder + index,
          schema: { version: 'native-svg-1', objects: [{ kind: 'cadle-native-svg-document', payload: state }] } }
      }
      const generated = result.shapes.filter((shape) => !result.tableOnSeparatePage || shape.heating?.kind !== 'table')
      this.#document.shapes = [...scene, ...generated]
      this.#document.selectedId = generated[0]?.id ?? null
      this.#document.selectedIds = new Set(this.#document.selectedId ? [this.#document.selectedId] : [])
      cadleShell.project = this.#project
      this.#automaticHeatingRetry = null
      if (result.manifoldShiftMm) {
        const cm = result.manifoldShiftMm / 10
        warnings.push(review.openEnds
          ? uiText(`The open draft position was moved ${cm} cm to make room for the connections.`, `De open schetspositie is ${cm} cm verschoven om plaats te maken voor de aansluitingen.`)
          : uiText(`The manifold was moved ${cm} cm to make room for the connections.`, `De verdeler is ${cm} cm verschoven om plaats te maken voor de aansluitingen.`))
      }
      if (warnings.length) this.#automaticHeatingNotice = warnings.join(' ')
      this.#pushHistory(false)
      this.#cancelHeatingCalculation()
      this.#activateTool('select')
      await this.#persistDocumentWithMetadata()
    } catch (error) {
      if (this.#automaticHeatingAbort !== controller || controller.signal.aborted) return
      this.#automaticHeatingDiagnostic = error instanceof HeatingPlanningFailure ? error.diagnostics : null
      this.#automaticHeatingError = error instanceof Error ? error.message : uiText('Could not generate layout.', 'Het legplan kon niet worden gemaakt.')
      this.#activateTool('select')
    } finally {
      if (this.#automaticHeatingAbort === controller) {
        this.#automaticHeatingAbort = null
        this.#automaticHeatingResume = null
        this.#automaticHeatingBusy = false
        this.#automaticHeatingProgress = null
      }
      this.#render()
    }
  }

  #snapHeatingPoint(point: Point): Point {
    if (!this.#snap) return point
    let nearest = this.#snapPoint(point), distance = 12 / this.#viewport.state.zoom
    for (const shape of this.#document.shapes) {
      if (shape.hidden || shape.kind !== 'rect' || !shape.heating) continue
      for (const anchor of heatingAnchors(shape, shape.heating.kind === 'zone' ? heatingObstacleBounds(this.#document.shapes, shapeBounds, shape.heating.drawingScale) : [])) {
        const delta = Math.hypot(point.x - anchor.x, point.y - anchor.y)
        if (delta < distance) { nearest = anchor; distance = delta }
      }
    }
    return nearest
  }

  #onPointerDown = async (event: PointerEvent) => {
    if (event.pointerType === 'touch' && !event.isPrimary) return
    if (this.#stagePointerId !== null && this.#stagePointerId !== event.pointerId) return
    // Captured drags can update connected shapes, not only the selected object.
    // Keep an inexpensive shallow snapshot until the gesture is committed.
    this.#pointerSnapshot = { shapes: [...this.#document.shapes], selectedId: this.#document.selectedId,
      selectedIds: new Set(this.#document.selectedIds), logoX: this.#project?.logoX, logoY: this.#project?.logoY }
    this.#hideStageContextMenu()
    const stage = event.currentTarget as SVGSVGElement

    // Space-drag pan: always takes priority
    if (this.#spaceDown && event.button === 0) {
      const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
      const rect = panel?.getBoundingClientRect()
      if (rect) {
        this.#isPanning = true
        this.#panStart = {
          px: event.clientX - rect.left,
          py: event.clientY - rect.top,
          panX: this.#viewport.state.panX,
          panY: this.#viewport.state.panY
        }
        this.#stagePointerId = event.pointerId
        ;(stage as SVGSVGElement).setPointerCapture(event.pointerId)
      }
      return
    }

    const rawPoint = this.#pointFromEvent(event)
    if (!rawPoint) return
    if(this.#waterTool && this.#feedPoints && event.button===0 && !this.readOnly) {
      const point=this.#snapPoint(rawPoint), last=this.#feedPoints.at(-1)
      if(!last || last.x!==point.x || last.y!==point.y) this.#feedPoints.push(point)
      this.#render()
      return
    }
    if (this.#waterTool && this.#waterTool !== 'edit' && event.button===0 && !this.readOnly) {
      this.#document.shapes.push(waterNode(this.#waterTool,this.#snapPoint(rawPoint),nextShapeId(),this.#drawingScale ?? DEFAULT_DRAWING_SCALE))
      this.#pushHistory()
      this.#render()
      return
    }
    const legend = event.target instanceof Element ? event.target.closest<SVGGElement>('.battery-legend') : null
    if (legend && !this.readOnly && this.#tools.current === 'select' && event.button === 0) {
      const matrix = legend.transform.baseVal.getItem(0).matrix
      this.#legendDrag = { offset: { x: rawPoint.x - matrix.e, y: rawPoint.y - matrix.f }, previous: this.#legendPosition }
      this.#stagePointerId = event.pointerId
      legend.setPointerCapture(event.pointerId)
      return
    }
    if (this.#tools.current === 'onewire' && this.#pendingSolarPlacement && event.button === 0) {
      this.#placePendingSolarInstallation(rawPoint)
      return
    }

    if (this.#tools.current === 'room-label' && event.button === 0) {
      await this.#labelRoomAt(rawPoint)
      return
    }
    if ((this.#tools.current === 'stairs-route' || this.#tools.current === 'driveway-route') && event.button === 0) {
      const snapped = this.#snapPoint(rawPoint)
      const point = this.#tools.current === 'stairs-route' ? snapStairRoutePoint(snapped, this.#stairRoutePoints.at(-1)) : snapped
      if (this.#tools.current === 'driveway-route' && this.#drivewayClosed && this.#stairRoutePoints.length >= 3 &&
        samePoint(point, this.#stairRoutePoints[0])) {
        this.#commitDriveway()
        return
      }
      if (!samePoint(point, this.#stairRoutePoints.at(-1) ?? null)) this.#stairRoutePoints.push(point)
      this.#stairRouteHover = point
      this.#stairRouteError = null
      this.#render()
      return
    }
    if (this.#tools.current === 'heating-pipe' && event.button === 0) {
      const point = this.#snapHeatingPoint(rawPoint)
      if (!samePoint(point, this.#heatingPipePoints.at(-1) ?? null)) this.#heatingPipePoints.push(point)
      this.#heatingPipeHover = point
      this.#renderPreviewOnly()
      return
    }
    if (this.#tools.current === 'heating-manifold' && event.button === 0) {
      const point = this.#snapPoint(rawPoint)
      if (this.#automaticHeatingSettings) {
        await this.#generateHeatingAt(point, this.#automaticHeatingSettings)
        return
      }
      const heating = heatingDefaults('manifold', this.#drawingScale ?? DEFAULT_DRAWING_SCALE)
      const size = heatingManifoldSize(heating.circuits, heating.drawingScale)
      const shape: RectShape = { id: nextShapeId(), kind: 'rect', start: point,
        end: { x: point.x + size.width, y: point.y + size.height }, strokeWidth: 2, heating }
      this.#document.shapes.push(shape)
      this.#document.selectedId = shape.id
      this.#document.selectedIds = new Set([shape.id])
      this.#pushHistory()
      this.#activateTool('select')
      return
    }

    if (this.#tools.current === 'wall') {
      // Wall chain must win before shape selection so existing walls can be used as click targets.
      const { point, snapped } = this.#snapWallPoint(rawPoint, event.shiftKey)
      const wallResult = resolveWallPointerDown({
        button: event.button,
        point,
        snapped,
        now: Date.now(),
        lastWallClickTime: this.#lastWallClickTime,
        lastWallClickPoint: this.#lastWallClickPoint,
        wallChain: this.#wallChain,
        nextId: nextShapeId
      })
      if (!wallResult) return
      this.#snapTarget = wallResult.snapTarget
      this.#snapIndicatorKind = 'wall'
      this.#lastWallClickTime = wallResult.lastWallClickTime
      this.#lastWallClickPoint = wallResult.lastWallClickPoint
      this.#wallChain = wallResult.wallChain
      this.#chainPreviewEnd = wallResult.chainPreviewEnd
      if (wallResult.committedWall) {
        this.#document.shapes.push(wallResult.committedWall)
        this.#document.selectedId = wallResult.committedWall.id
        this.#pushHistory()
      }
      this.#render()
      return
    }

    const shapeElement = event.target instanceof Element ? event.target.closest<SVGElement>('[data-shape-id]') : null
    let shapeId = shapeElement?.dataset.shapeId ?? null
    shapeId ??= this.#shapeIdAtPoint(rawPoint)
    const canSelectExistingShape = allowsExistingShapeSelection(
      this.#tools.current,
      Boolean(this.#pendingCatalogSymbol)
    )

    const labelElement = event.target instanceof Element ? event.target.closest<SVGGElement>('.binding-label') : null
    if (canSelectExistingShape && labelElement && event.button === 0 && shapeId) {
      const shape = this.#shapeById(shapeId)
      if (shape) {
        const labelText = labelElement.querySelector<SVGTextElement>('text')
        const labelX = Number(labelText?.getAttribute('x') ?? NaN)
        const labelY = Number(labelText?.getAttribute('y') ?? NaN)
        const bounds = shapeBounds(shape)
        const shapeCenter = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        this.#labelDrag = {
          shapeId,
          pointerStart: rawPoint,
          shapeCenter,
          initialOffset: {
            x: Number.isFinite(labelX) ? labelX - shapeCenter.x : 0,
            y: Number.isFinite(labelY) ? labelY - shapeCenter.y : 0
          }
        }
        this.#document.selectedId = shapeId
        this.#document.selectedIds = this.#expandSelectionWithGroup(shapeId)
        this.#drag = null
        this.#bandStart = null
        this.#bandEnd = null
        this.#stagePointerId = event.pointerId
        ;(stage as SVGSVGElement).setPointerCapture(event.pointerId)
        this.#render()
        return
      }
    }

    const isAdditiveSelection = (event.metaKey || event.ctrlKey) && event.button === 0

    if (shapeId && isAdditiveSelection && canSelectExistingShape) {
      const expanded = this.#expandSelectionWithGroup(shapeId)
      const next = new Set(
        this.#document.selectedIds.size
          ? this.#document.selectedIds
          : this.#document.selectedId
            ? [this.#document.selectedId]
            : []
      )
      const shouldRemove = [...expanded].every((id) => next.has(id))

      if (shouldRemove) {
        for (const id of expanded) next.delete(id)
      } else {
        for (const id of expanded) next.add(id)
      }

      this.#document.selectedIds = next
      this.#document.selectedId = next.values().next().value ?? null
      this.#drag = null
      this.#bandStart = null
      this.#bandEnd = null
      this.#stagePointerId = null
      this.#render()
      return
    }

    if (shapeId && event.button === 0 && canSelectExistingShape) {
      if (shapeId === PROJECT_LOGO_SHAPE_ID && isProjectLogoVisible(this.#project)) {
        this.#document.selectedIds = new Set([PROJECT_LOGO_SHAPE_ID])
        this.#document.selectedId = PROJECT_LOGO_SHAPE_ID
        const logoBounds = this.#project ? getProjectLogoBounds(this.#project) : null
        this.#logoDrag =
          logoBounds !== null
            ? {
                pointerStart: rawPoint,
                initial: {
                  x: logoBounds.x + logoBounds.width / 2,
                  y: logoBounds.y + logoBounds.height / 2
                }
              }
            : null
        this.#drag = null
        this.#bandStart = null
        this.#bandEnd = null
        this.#stagePointerId = event.pointerId
        stage.setPointerCapture(event.pointerId)
        this.#render()
        return
      }

      const expanded = this.#expandSelectionWithGroup(shapeId)
      this.#document.selectedIds = expanded
      this.#document.selectedId = shapeId
      const dragIds = dragIdsForSelectedShape(this.#document.shapes, shapeId, expanded)
      const initial = dragIds
        .map((id) => this.#shapeById(id))
        .filter((shape): shape is Shape => Boolean(shape))
        .map((shape) => cloneShape(shape))
      this.#drag = {
        ids: dragIds,
        pointerStart: rawPoint,
        initial
      }
      this.#bandStart = null
      this.#bandEnd = null
      this.#stagePointerId = event.pointerId
      stage.setPointerCapture(event.pointerId)
      this.#render()
      return
    }

    if (this.#tools.current === 'text') {
      const values = await globalThis.cadleShell.requestInput({
        title: uiText('Add text', 'Tekst toevoegen'),
        submitLabel: uiText('Place text', 'Tekst plaatsen'),
        fields: [{ name: 'text', label: uiText('Text', 'Tekst'), type: 'textarea', preserveWhitespace: true, value: 'Label', required: true }]
      })
      const value = values?.text
      if (!value?.trim()) return
      this.#document.shapes.push(createTextShape(nextShapeId(), rawPoint, value))
      this.#document.selectedId = this.#document.shapes[this.#document.shapes.length - 1]?.id ?? null
      this.#pushHistory()
      this.#render()
      return
    }

    if (this.#tools.current === 'symbol' && event.button === 0 && this.#pendingCatalogSymbol) {
      const inline = this.#symbolPlacementContext() === 'onewire'
        ? planOneWireInlinePlacement(this.#document.shapes,
          createSymbolShape('__inline__', rawPoint, this.#pendingCatalogSymbol, 'onewire', this.#activeElectricalProfile()), rawPoint) : null
      if (inline && 'error' in inline) {
        globalThis.alert(inline.error)
        return
      }
      const snapped = this.#snapSymbolPlacementPoint(rawPoint)
      this.#symbolPreviewPoint = snapped.point
      this.#snapTarget = snapped.snapped ? snapped.point : null
      this.#snapIndicatorKind = snapped.kind
      this.#symbolPlacement = {
        anchor: snapped.point,
        rotation: 0,
        ...(inline && 'symbol' in inline ? { inline } : {}),
        ...(snapped.oneWireRail ? { oneWireRail: snapped.oneWireRail } : {})
      }
      this.#stagePointerId = event.pointerId
      ;(stage as SVGSVGElement).setPointerCapture(event.pointerId)
      this.#render()
      return
    }

    if (this.#tools.current === 'onewire') {
      if (event.button !== 0) return

      const clickedShape = shapeId ? this.#shapeById(shapeId) : null
      const clickedShapeIsKamrail = this.#isKamrailShape(clickedShape)
      if (clickedShape?.kind === 'line' && !clickedShapeIsKamrail && this.#oneWireComposeKind !== 'kamrail') {
        const component = this.#oneWireComponentSymbol(this.#oneWireComposeKind)
        const inline = planOneWireInlinePlacement(this.#document.shapes,
          createSymbolShape('__inline__', rawPoint, component, 'onewire', this.#activeElectricalProfile()), rawPoint)
        if (inline && 'error' in inline) {
          globalThis.alert(inline.error)
          return
        }
        if (inline && 'symbol' in inline) {
          const inserted = insertOneWireInlinePlacement(this.#document.shapes, inline, nextShapeId)
          this.#document.shapes = inserted.shapes
          this.#document.selectedId = inserted.symbol.id
          this.#document.selectedIds = new Set([inserted.symbol.id])
          this.#pushHistory()
          this.#render()
          return
        }
      }
      if (shapeId && shouldSelectExistingOneWireShape(clickedShape, clickedShapeIsKamrail)) {
        if (
          this.#oneWireMode === 'compose' &&
          (this.#oneWireComposeKind === 'switch' || this.#oneWireComposeKind === 'load') &&
          clickedShape?.kind === 'symbol' &&
          this.#isElectricalSymbolPath(clickedShape.path)
        ) {
          const anchors = this.#symbolConnectionAnchors(clickedShape)
          const preferredSide = clickedShape.sourceLink?.role === 'breaker' ? 'top' : 'right'
          const anchor = anchors.find((candidate) => candidate.side === preferredSide)
          const extensionPoint = anchor
            ? {
                x: anchor.point.x + (preferredSide === 'right' ? 1 : 0),
                y: anchor.point.y - (preferredSide === 'top' ? 1 : 0)
              }
            : null
          if (extensionPoint && this.#composeOneWireAt(extensionPoint, true)) {
            this.#pushHistory()
            this.#render()
            return
          }
        }

        const expanded = this.#expandSelectionWithGroup(shapeId)
        this.#document.selectedIds = expanded
        this.#document.selectedId = shapeId
        const dragIds = dragIdsForSelectedShape(this.#document.shapes, shapeId, expanded)
        const initial = dragIds
          .map((id) => this.#shapeById(id))
          .filter((shape): shape is Shape => Boolean(shape))
          .map((shape) => cloneShape(shape))
        this.#drag = { ids: dragIds, pointerStart: rawPoint, initial }
        this.#bandStart = null
        this.#bandEnd = null
        this.#stagePointerId = event.pointerId
        stage.setPointerCapture(event.pointerId)
        this.#render()
        return
      }
      const clickedKamrail = this.#isKamrailShape(clickedShape)
        ? clickedShape
        : (this.#nearestKamrail(rawPoint)?.rail ?? null)
      if (clickedKamrail) {
        if (this.#oneWireComposeKind === 'kamrail') return
        if (this.#oneWireComposeKind === 'differential') {
          if (this.#composeOneWireOnKamrailAt(rawPoint)) {
            this.#resizeOneWireRailsToBreakers(clickedKamrail.id)
            this.#pushHistory()
            this.#render()
          }
          return
        }
        const followUpKind = this.#oneWireComposeKind === 'breaker' ? null : this.#oneWireComposeKind

        const defaultFamily = this.#normalizeBindingFamily(this.#oneWireBindingId) ?? 'A'
        const values = await globalThis.cadleShell.requestInput({
          title: followUpKind ? uiText('Add breaker first', 'Eerst automaat toevoegen') : 'Add breaker',
          description: followUpKind
            ? `A ${followUpKind === 'switch' ? 'switch' : 'load'} must be connected after a breaker. Add the breaker here and Cadle will connect the selected component automatically.`
            : uiText('Use a circuit family such as A, B or C. Leave it blank for an unlabelled breaker.', 'Gebruik een kringletter zoals A, B of C. Laat leeg voor een automaat zonder label.'),
          submitLabel: 'Add breaker',
          fields: [{ name: 'family', label: uiText('Circuit family', 'Kringletter'), value: defaultFamily, placeholder: 'A' }]
        })
        const familyInput = values?.family
        if (familyInput === undefined) return
        const hideFamilyLabel = familyInput.trim() === ''
        const family = hideFamilyLabel ? this.#nextUnlabeledBreakerKey() : this.#normalizeBindingFamily(familyInput)
        if (!family) return

        const familyGroups = hideFamilyLabel
          ? []
          : this.analyzeBindings().groups.filter((group) => group.family === family)
        const primarySpecification = familyGroups[0]?.specification
        const amps = familyGroups.length
          ? Math.max(...familyGroups.map((group) => group.specification.breakerCurrentA))
          : 20
        const cableSectionMm2 = familyGroups.length
          ? Math.max(...familyGroups.map((group) => group.specification.cableSectionMm2))
          : 2.5
        const cableConductors = familyGroups.length
          ? Math.max(...familyGroups.map((group) => group.specification.cableConductors))
          : 3
        const hasProtectiveConductor =
          primarySpecification?.hasProtectiveConductor ?? defaultHasProtectiveConductor(cableConductors)
        const poles = familyGroups.length
          ? Math.max(...familyGroups.map((group) => group.specification.poles))
          : circuitDefaults().poles
        const phaseConfiguration = familyGroups.some(
          (group) =>
            group.specification.phaseConfiguration === 'three-phase' ||
            group.specification.phaseConfiguration === 'L1+L2+L3+N'
        )
          ? 'L1+L2+L3+N'
          : (primarySpecification?.phaseConfiguration ?? this.#activeElectricalProfile()?.phaseConfiguration ?? 'L1+N')
        const showPhaseLabel = primarySpecification?.showPhaseLabel ?? true
        const showCableInstallation = primarySpecification?.showCableInstallation ?? true

        const created = this.#addKamrailCircuitBundle(clickedKamrail, rawPoint.x, {
          amps,
          cableSectionMm2,
          cableConductors,
          hasProtectiveConductor,
          cableFireClass: primarySpecification?.cableFireClass,
          cableType: primarySpecification?.cableType ?? 'VOB',
          cableInstallation: primarySpecification?.cableInstallation ?? 'conduit-recessed',
          showCableInstallation,
          breakerCurve: primarySpecification?.breakerCurve ?? 'C',
          breakingCapacityA: primarySpecification?.breakingCapacityA,
          poles,
          phaseConfiguration,
          showPhaseLabel,
          family,
          autoIncludeFamily: followUpKind ? false : !hideFamilyLabel,
          hideFamilyLabel,
          allowEmptyFamily: Boolean(followUpKind) || hideFamilyLabel || familyGroups.length === 0
        })
        if (created) {
          const createdBreakerId = this.#document.selectedId
          if (followUpKind) {
            const breaker = this.#shapeById(this.#document.selectedId)
            if (breaker?.kind === 'symbol') {
              const topAnchor = this.#symbolConnectionAnchors(breaker).find((anchor) => anchor.side === 'top')
              if (topAnchor) this.#composeOneWireAt({ x: topAnchor.point.x, y: topAnchor.point.y - 1 }, true)
            }
          }
          if (this.#activeCircuitSpecifications()?.[family]) this.#updateOneWireCircuitPresentation(family, false, false)
          this.#document.shapes = presentConnectionLabels(this.#document.shapes)
          if (createdBreakerId) this.#compactExistingOneWireRail(true, clickedKamrail.id, createdBreakerId)
          this.#resizeOneWireRailsToBreakers(clickedKamrail.id)
          this.#pushHistory()
          this.#render()
        }
        return
      }

      const electricalPoint = this.#snapToElectricalPoints(this.#snapPoint(rawPoint)).point
      if (!clickedShape && this.#oneWireMode === 'preset' && this.#createKamrailAt(electricalPoint)) {
        this.#pushHistory()
        this.#render()
        return
      }
      if (this.#oneWireComposeKind === 'kamrail' && this.#createKamrailAt(electricalPoint)) {
        this.#pushHistory()
        this.#render()
        return
      }
      // useDirectional=true: placement side derived from cursor direction; Shift forces nearest anchor side
      if (this.#composeOneWireAt(electricalPoint, !event.shiftKey)) {
        this.#pushHistory()
        this.#render()
        return
      }

      if (this.#composeOneWireOnKamrailAt(electricalPoint)) {
        this.#pushHistory()
        this.#render()
        return
      }

      if (this.#oneWireMode === 'compose') return

      // Auto-stack: first click sets the panel anchor; subsequent clicks place to the right.
      let placementPoint: Point
      if (this.#oneWireAnchor !== null && this.#oneWireLastPoint !== null) {
        const nextPoint: Point = {
          x: this.#oneWireLastPoint.x + ONE_WIRE_CIRCUIT_SPACING,
          y: this.#oneWireAnchor.y
        }
        const { point: snappedPoint } = this.#snapOneWirePoint(nextPoint)
        placementPoint = snappedPoint
      } else {
        const gridSnapped = this.#snapPoint(rawPoint)
        const { point: snappedPoint } = this.#snapOneWirePoint(gridSnapped)
        placementPoint = snappedPoint
        this.#oneWireAnchor = placementPoint
      }

      const onewire = resolveOneWirePointerDown({
        button: 0,
        point: placementPoint,
        bindingId: this.#oneWireBindingId,
        preset: ONE_WIRE_PRESETS[this.#oneWirePreset],
        nextId: nextShapeId,
        breakerWidth: ONE_WIRE_BREAKER_WIDTH,
        nodeSize: ONE_WIRE_NODE_SIZE,
        nextBindingId: (current) => nextOneWireBindingId(current, this.#oneWirePreset)
      })
      if (!onewire) return

      this.#document.shapes.push(...onewire.shapes)
      this.#document.selectedId = onewire.selectedId
      this.#document.selectedIds = onewire.selectedIds
      this.#oneWireBindingId = onewire.nextBindingId
      this.#oneWireLastPoint = placementPoint

      // Draw / extend the horizontal bus bar across all circuit top connections.
      if (this.#oneWireAnchor && this.#oneWireAnchor.x !== placementPoint.x) {
        const busY = this.#oneWireAnchor.y
        const busStart: Point = { x: this.#oneWireAnchor.x, y: busY }
        const busEnd: Point = { x: placementPoint.x, y: busY }
        const existing = this.#oneWireBusBarId ? this.#shapeById(this.#oneWireBusBarId) : null
        if (existing?.kind === 'line') {
          this.#setShape({ ...existing, end: busEnd } as LineShape)
        } else {
          const busBarId = nextShapeId()
          this.#oneWireBusBarId = busBarId
          this.#document.shapes.push({ id: busBarId, kind: 'line', start: busStart, end: busEnd } as LineShape)
        }
      }

      this.#pushHistory()
      this.#render()
      return
    }

    if (canSelectExistingShape) {
      const selectResult = resolveSelectPointerDownState({
        shapeId,
        rawPoint,
        selectedIds: this.#document.selectedIds,
        selectedId: this.#document.selectedId,
        shapes: this.#document.shapes,
        pointerId: event.pointerId
      })
      if (shapeId) {
        const expanded = this.#expandSelectionWithGroup(shapeId)
        this.#document.selectedIds = expanded
        this.#document.selectedId = shapeId
        const dragIds = dragIdsForSelectedShape(this.#document.shapes, shapeId, expanded)
        const initial = dragIds
          .map((id) => this.#shapeById(id))
          .filter((shape): shape is Shape => Boolean(shape))
          .map((shape) => cloneShape(shape))
        this.#drag = {
          ids: dragIds,
          pointerStart: rawPoint,
          initial
        }
        this.#bandStart = null
        this.#bandEnd = null
        this.#stagePointerId = event.pointerId
      } else {
        this.#document.selectedIds = selectResult.selectedIds
        this.#document.selectedId = selectResult.selectedId
        this.#drag = selectResult.drag
        this.#bandStart = selectResult.bandStart
        this.#bandEnd = selectResult.bandEnd
        this.#stagePointerId = selectResult.stagePointerId
      }
      ;(stage as SVGSVGElement).setPointerCapture(event.pointerId)
      this.#render()
      return
    }

    if (event.button !== 0) return
    const gridSnapped = this.#snapPoint(rawPoint)
    const point =
      this.#tools.current === 'line'
        ? this.#snapToElectricalPoints(gridSnapped).point
        : this.#tools.current === 'door' || this.#tools.current === 'sliding-door' || this.#tools.current === 'window' || this.#tools.current === 'sliding-window' || this.#tools.current === 'gate'
          ? this.#snapToEndpoints(gridSnapped).point
          : gridSnapped
    this.#draft = createDraftShape(nextShapeId(), point, this.#tools.current)
    if (this.#tools.current === 'heating-zone' || this.#tools.current === 'heating-exclusion') this.#draft.heating = heatingDefaults(this.#tools.current === 'heating-exclusion' ? 'exclusion' : 'zone', this.#drawingScale ?? DEFAULT_DRAWING_SCALE)
    if (this.#draft.kind === 'line' && this.#connectionKind) {
      this.#draft.connection = connectionDefaults(this.#connectionKind)
      const host = this.#nearestElectricalAnchor(point).hostSymbol
      if (host?.bindingId) this.#draft.bindingId = host.bindingId
    }
    this.#stagePointerId = event.pointerId
    ;(stage as SVGSVGElement).setPointerCapture(event.pointerId)
    this.#render()
  }

  #onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === 'touch' && !event.isPrimary) return
    // Recover when a mouse release occurred outside the stage/capture.
    if (event.pointerType === 'mouse' && event.buttons === 0 && this.#stagePointerId === event.pointerId &&
      (this.#drag || this.#labelDrag || this.#legendDrag || this.#isPanning)) this.#onPointerUp(event)
    // Space-drag pan
    if (this.#isPanning && this.#panStart && this.#stagePointerId === event.pointerId) {
      const panel = this.shadowRoot?.querySelector<HTMLElement>('.panel')
      const rect = panel?.getBoundingClientRect()
      if (rect) {
        const px = event.clientX - rect.left
        const py = event.clientY - rect.top
        const next = nextPanFromPointer(this.#panStart, px, py)
        this.#viewport.setPan(next.panX, next.panY)
        this.#renderPreviewOnly()
      }
      return
    }

    const rawPoint = this.#pointFromEvent(event)
    if (!rawPoint) return
    this.#stageContextPastePoint = rawPoint
    pubsub.publish('shell.pointer', rawPoint)
    if ((this.#tools.current === 'stairs-route' || this.#tools.current === 'driveway-route') && this.#stairRoutePoints.length) {
      const snapped = this.#snapPoint(rawPoint)
      this.#stairRouteHover = this.#tools.current === 'stairs-route' ? snapStairRoutePoint(snapped, this.#stairRoutePoints.at(-1)) : snapped
      this.#renderPreviewOnly()
      return
    }
    if (this.#tools.current === 'heating-pipe' && this.#heatingPipePoints.length) {
      this.#heatingPipeHover = this.#snapHeatingPoint(rawPoint)
      this.#renderPreviewOnly()
      return
    }

    if (this.#legendDrag && this.#stagePointerId === event.pointerId) {
      const stage = event.currentTarget as SVGSVGElement
      if (!stage.hasPointerCapture(event.pointerId)) stage.setPointerCapture(event.pointerId)
      const { offset } = this.#legendDrag
      this.#legendPosition = clampLegendPosition({ x: rawPoint.x - offset.x, y: rawPoint.y - offset.y },
        this.#worldWidth, this.#worldHeight, this.#printMargin, this.#document.shapes)
      this.#render()
      return
    }
    if (this.#labelDrag && this.#stagePointerId === event.pointerId) {
      const ld = this.#labelDrag
      const dx = rawPoint.x - ld.pointerStart.x
      const dy = rawPoint.y - ld.pointerStart.y
      const shape = this.#shapeById(ld.shapeId)
      if (shape) {
        this.#setShape({ ...shape, bindingLabelOffset: { x: ld.initialOffset.x + dx, y: ld.initialOffset.y + dy } })
      }
      this.#render()
      return
    }

    if (this.#labelDrag) {
      // stale label drag without pointer id match — clear
      this.#labelDrag = null
    }

    const drag = this.#drag
    if (drag && this.#stagePointerId === event.pointerId) {
      const movedShapes = applyDragMove(
        rawPoint,
        drag,
        (point) => this.#snapPoint(point),
        this.#document.shapes,
        this.#viewport.state.zoom,
        Boolean(this.#pageKey && this.#project?.pages?.[this.#pageKey]?.pageType === 'onewire'),
        this.#snap
      )
      this.#setShapes(movedShapes)
      this.#render()
      return
    }

    if (this.#logoDrag && this.#stagePointerId === event.pointerId && this.#project) {
      const dx = rawPoint.x - this.#logoDrag.pointerStart.x
      const dy = rawPoint.y - this.#logoDrag.pointerStart.y
      const snapped = this.#snapPoint({
        x: this.#logoDrag.initial.x + dx,
        y: this.#logoDrag.initial.y + dy
      })
      this.#project.logoX = snapped.x
      this.#project.logoY = snapped.y
      this.#render()
      return
    }

    // Symbol placement gesture: anchor stays fixed, dragging sets the rotation (Shift = free angle).
    if (this.#symbolPlacement && this.#stagePointerId === event.pointerId) {
      if (this.#symbolPlacement.inline) return
      const dx = rawPoint.x - this.#symbolPlacement.anchor.x
      const dy = rawPoint.y - this.#symbolPlacement.anchor.y
      let rotation = 0
      if (Math.hypot(dx, dy) >= SYMBOL_PLACEMENT_ROTATE_THRESHOLD) {
        const degrees = (Math.atan2(dy, dx) * 180) / Math.PI
        const stepped = event.shiftKey ? degrees : Math.round(degrees / 15) * 15
        rotation = ((stepped % 360) + 360) % 360
      }
      if (rotation !== this.#symbolPlacement.rotation) {
        this.#symbolPlacement.rotation = rotation
        this.#renderPreviewOnly()
      }
      return
    }

    if (this.#tools.current === 'symbol' && this.#pendingCatalogSymbol) {
      const snapped = this.#snapSymbolPlacementPoint(rawPoint)
      const nextPreview = snapped.point
      const nextSnapTarget = snapped.snapped ? snapped.point : null
      const changed = !samePoint(this.#symbolPreviewPoint, nextPreview) || !samePoint(this.#snapTarget, nextSnapTarget)
      if (!changed) return
      this.#symbolPreviewPoint = nextPreview
      this.#snapTarget = nextSnapTarget
      this.#snapIndicatorKind = snapped.kind
      this.#renderPreviewOnly()
      return
    }

    // Rubber-band update
    if (this.#bandStart && this.#stagePointerId === event.pointerId) {
      this.#bandEnd = rawPoint
      this.#renderPreviewOnly()
      return
    }

    // Wall chain: update live preview with snap
    if (this.#tools.current === 'wall' && this.#wallChain) {
      const wallPreview = this.#snapWallPoint(rawPoint, event.shiftKey)
      this.#chainPreviewEnd = wallPreview.point
      this.#snapTarget = wallPreview.snapped ? wallPreview.point : null
      this.#snapIndicatorKind = 'wall'
      this.#renderPreviewOnly()
      return
    }

    // One-wire: show snap preview
    if (this.#tools.current === 'onewire') {
      if (this.#pendingSolarPlacement) {
        const pending = this.#pendingSolarPlacement
        const rail = pending.railId
          ? this.#document.shapes.find((shape): shape is LineShape =>
            shape.kind === 'line' && shape.id === pending.railId && this.#isKamrailShape(shape))
          : undefined
        const railAnchor = pending.installation.kind !== 'panels' && rail
          ? this.#closestPointOnSegment(rawPoint, rail.start, rail.end)
          : null
        this.#snapTarget = railAnchor && Math.hypot(rawPoint.x - railAnchor.x, rawPoint.y - railAnchor.y) <= 72
          ? railAnchor
          : pending.installation.kind === 'panels' || !pending.railId ? this.#snapPoint(rawPoint) : null
        this.#snapIndicatorKind = 'onewire'
        this.#renderPreviewOnly()
        return
      }

      if (this.#oneWireMode === 'compose' && this.#oneWireComposeKind === 'kamrail') {
        const snapped = this.#snapPoint(rawPoint)
        this.#snapTarget = snapped
        this.#snapIndicatorKind = 'onewire'
        this.#renderPreviewOnly()
        return
      }

      if (this.#oneWireMode === 'compose') {
        const railAnchor = this.#nearestKamrail(rawPoint)
        if (railAnchor) {
          this.#snapTarget = railAnchor.point
          this.#snapIndicatorKind = 'onewire'
          this.#renderPreviewOnly()
          return
        }
      }

      const electrical = this.#nearestElectricalAnchor(this.#snapPoint(rawPoint))
      if (electrical.snapped) {
        this.#snapTarget = electrical.point
        this.#snapIndicatorKind = 'electrical'
        this.#renderPreviewOnly()
        return
      }

      let previewPoint: Point
      if (this.#oneWireAnchor !== null && this.#oneWireLastPoint !== null) {
        const nextPoint: Point = {
          x: this.#oneWireLastPoint.x + ONE_WIRE_CIRCUIT_SPACING,
          y: this.#oneWireAnchor.y
        }
        const { point: snappedPoint } = this.#snapOneWirePoint(nextPoint)
        previewPoint = snappedPoint
      } else {
        const gridSnapped = this.#snapPoint(rawPoint)
        const { point: snappedPoint } = this.#snapOneWirePoint(gridSnapped)
        previewPoint = snappedPoint
      }
      this.#snapTarget = previewPoint
      this.#snapIndicatorKind = 'onewire'
      this.#renderPreviewOnly()
      return
    }

    if (this.#draft && this.#stagePointerId === event.pointerId) {
      let nextSnapTarget: Point | null = null
      let nextSnapKind: SnapIndicatorKind = 'wall'
      this.#draft = updateDraftShapeEnd(
        this.#draft,
        rawPoint,
        (point) => {
          const gridSnapped = this.#snapPoint(point)
          if (this.#draft?.kind === 'door' || this.#draft?.kind === 'window' || this.#draft?.kind === 'gate') {
            const snapped = this.#snapToEndpoints(gridSnapped)
            if (snapped.snapped) {
              nextSnapTarget = snapped.point
              nextSnapKind = 'wall'
            }
            return snapped.point
          }
          if (this.#draft?.kind !== 'line') return gridSnapped
          const snapped = this.#snapToElectricalPoints(gridSnapped)
          if (snapped.snapped) {
            nextSnapTarget = snapped.point
            nextSnapKind = 'electrical'
          }
          return snapped.point
        },
        event.shiftKey
      )
      this.#snapTarget = nextSnapTarget
      this.#snapIndicatorKind = nextSnapKind
      this.#renderPreviewOnly()
      return
    }
  }

  #translateShape(shape: Shape, dx: number, dy: number): Shape {
    return translateShape(shape, dx, dy)
  }

  #onPointerCancel = (event: PointerEvent) => {
    if (this.#stagePointerId !== event.pointerId) return
    const stage = event.currentTarget as SVGSVGElement
    const snapshot = this.#pointerSnapshot
    if (snapshot) {
      this.#document.shapes = snapshot.shapes
      this.#document.selectedId = snapshot.selectedId
      this.#document.selectedIds = snapshot.selectedIds
      if (this.#logoDrag && this.#project) {
        this.#project.logoX = snapshot.logoX
        this.#project.logoY = snapshot.logoY
        cadleShell.project = this.#project
      }
    }
    if (this.#legendDrag) this.#legendPosition = this.#legendDrag.previous
    this.#legendDrag = undefined
    this.#labelDrag = null
    this.#logoDrag = null
    this.#drag = null
    this.#draft = null
    this.#symbolPlacement = null
    this.#symbolPreviewPoint = null
    this.#snapTarget = null
    this.#bandStart = null
    this.#bandEnd = null
    this.#isPanning = false
    this.#panStart = null
    this.#stagePointerId = null
    this.#pointerSnapshot = null
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
    this.#render()
  }

  #onPointerUp = (event: PointerEvent) => {
    const stage = event.currentTarget as SVGSVGElement
    if (this.#stagePointerId !== event.pointerId) return
    this.#pointerSnapshot = null

    if (this.#legendDrag) {
      const { previous } = this.#legendDrag
      this.#legendDrag = undefined
      this.#stagePointerId = null
      if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      if (this.#legendPosition === previous) return
      if (this.#legendPosition !== previous) this.#pushHistory()
      this.#render()
      return
    }
    if (this.#labelDrag) {
      this.#labelDrag = null
      this.#stagePointerId = null
      if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      this.#pushHistory()
      this.#render()
      return
    }

    if (this.#logoDrag) {
      if (this.#project) { cadleShell.project = this.#project; void this.#persistProjectMetadata() }
      this.#logoDrag = null
      this.#stagePointerId = null
      if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      this.#pushHistory()
      this.#render()
      return
    }

    // Commit the symbol being placed with the rotation chosen during the drag.
    if (this.#symbolPlacement) {
      const placement = this.#symbolPlacement
      this.#symbolPlacement = null
      this.#stagePointerId = null
      if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      if (this.#pendingCatalogSymbol) {
        let shape: SymbolShape
        if (placement.inline) {
          const inserted = insertOneWireInlinePlacement(this.#document.shapes, placement.inline, nextShapeId)
          this.#document.shapes = inserted.shapes
          shape = inserted.symbol
        } else {
          shape = createSymbolShape(nextShapeId(), placement.anchor, this.#pendingCatalogSymbol, this.#symbolPlacementContext(), this.#activeElectricalProfile())
          if (placement.rotation) shape.rotation = placement.rotation
          const rail = placement.oneWireRail && this.#document.shapes.find((candidate): candidate is LineShape =>
            candidate.id === placement.oneWireRail!.railId && this.#isKamrailShape(candidate) &&
            !candidate.hidden && !candidate.locked)
          if (rail && placement.oneWireRail) {
            shape = this.#alignManualBreakerWithRail(shape, placement.oneWireRail.point)
            shape.oneWireRailId = rail.id
            const terminal = this.#manualBreakerTerminalPoint(shape)
            if (terminal) {
              const groupId = `onewire-${shape.id}`
              shape.groupId = groupId
              this.#document.shapes.push({
                id: nextShapeId(),
                kind: 'line',
                start: {
                  x: placement.oneWireRail.point.x,
                  y: placement.oneWireRail.point.y - (rail.strokeWidth ?? KAMRAIL_STROKE_WIDTH) / 2
                },
                end: { ...terminal },
                stroke: ONEWIRE_BRANCH_STROKE,
                strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
                connection: { kind: 'wire', showLabel: false },
                groupId,
                oneWireRailId: rail.id
              })
            }
          }
          this.#document.shapes.push(shape)
        }
        this.#document.selectedId = shape.id
        this.#document.selectedIds = new Set([shape.id])
        this.#symbolPreviewPoint = placement.inline ? null : placement.anchor
        this.#snapTarget = null
        this.#pushHistory()
        pubsub.publish('editor.symbol.placed', { shapeId: shape.id })
      }
      this.#render()
      return
    }

    const phase = resolvePointerUpPhase({
      isPanning: this.#isPanning,
      hasBand: Boolean(this.#bandStart && this.#bandEnd),
      hasDraft: Boolean(this.#draft),
      hasDrag: Boolean(this.#drag)
    })

    if (phase === 'pan') {
      this.#isPanning = false
      this.#panStart = null
      this.#stagePointerId = null
      if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      this.#render()
      return
    }

    if (phase === 'band' && this.#bandStart && this.#bandEnd) {
      const ids = this.#shapesInBand(this.#bandStart, this.#bandEnd)
      this.#document.selectedIds = new Set(ids)
      this.#document.selectedId = ids[0] ?? null
      this.#bandStart = null
      this.#bandEnd = null
      this.#stagePointerId = null
      if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      this.#render()
      return
    }

    if (phase === 'draft' && this.#draft) {
      if (
        this.#tools.current === 'room' &&
        this.#draft.kind === 'rect' &&
        Math.abs(this.#draft.end.x - this.#draft.start.x) >= 2 &&
        Math.abs(this.#draft.end.y - this.#draft.start.y) >= 2
      ) {
        const walls = createRoomWalls(this.#draft.start, this.#draft.end, nextShapeId)
        this.#document.shapes.push(...walls)
        this.#document.selectedId = walls[0]?.id ?? null
        this.#document.selectedIds = new Set(walls.map((wall) => wall.id))
        this.#pushHistory()
      } else if (canCommitDraft(this.#draft) && this.#tools.current !== 'room') {
        const draftShape = cloneShape(this.#draft)
        const committedShape =
          draftShape.kind === 'door' || draftShape.kind === 'window' || draftShape.kind === 'gate'
            ? this.#bindOpeningToWall(draftShape)
            : draftShape
        this.#document.shapes.push(committedShape)
        if (committedShape.kind === 'line' && committedShape.connection && this.#project?.pages[this.#pageKey]?.pageType === 'onewire') {
          this.#document.shapes = repairRoundedDeviceContacts(this.#document.shapes)
        }
        this.#document.selectedId = committedShape.id
        this.#document.selectedIds = new Set([committedShape.id])
        this.#pushHistory()
        if (committedShape.heating) this.#activateTool('select')
      }
      this.#draft = null
      this.#stagePointerId = null
      if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      this.#render()
      return
    }

    if (phase === 'drag' && this.#drag) {
      for (const id of this.#drag.ids) {
        const shape = this.#shapeById(id)
        if (!shape || !this.#isOpeningShape(shape)) continue
        this.#setShape(this.#bindOpeningToWall(cloneShape(shape) as LineShape))
      }
      this.#pushHistory()
      this.#drag = null
      this.#stagePointerId = null
      if (stage?.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
      this.#render()
    }
  }

  #onKeyDown = (event: KeyboardEvent) => {
    if (this.#waterTool && event.key === 'Escape') {
      this.#waterTool = null
      this.#render()
      return
    }
    if (this.#restoringProject) return
    if (event.key === 'Escape' && this.#automaticHeatingBusy) {
      event.preventDefault()
      this.#cancelHeatingCalculation()
      this.#activateTool('select')
      return
    }
    if (isEditableKeyboardEvent(event)) return
    if ((this.#tools.current === 'stairs-route' || this.#tools.current === 'driveway-route') && ['Enter', 'Escape', 'Backspace'].includes(event.key)) {
      event.preventDefault()
      if (event.key === 'Enter') {
        if (this.#tools.current === 'driveway-route') this.#commitDriveway()
        else this.#commitStairRoute()
      }
      else if (event.key === 'Escape') this.#activateTool('select')
      else {
        this.#stairRoutePoints.pop()
        this.#stairRouteHover = this.#stairRoutePoints.at(-1) ?? null
        this.#stairRouteError = null
        this.#render()
      }
      return
    }
    const requestedSocketCount = socketCountFromKeyboardEvent(event)
    if (requestedSocketCount !== null && this.#applySocketCount(requestedSocketCount)) {
      event.preventDefault()
      return
    }
    if (this.#tools.current === 'heating-pipe' && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault()
      if (event.key === 'Enter') this.#commitHeatingPipe()
      else this.#activateTool('select')
      return
    }

    if (isEscape(event) && this.#stageContextMenuOpen) {
      this.#hideStageContextMenu()
      return
    }

    if (isPanKeyDown(event) && !this.#spaceDown) {
      this.#spaceDown = true
      this.#render()
      return
    }

    const action = getNativeHotkeyAction(event)
    if (!action) return

    if (action === 'escape') {
      this.#handleEscapeKey()
      return
    }

    if (this.#applyNativeHotkey(action)) event.preventDefault()
  }

  #applySocketCount = (count: number): boolean => {
    let changed = false
    const selectedIds = new Set(this.#selectedShapeIds())
    this.#document.shapes = this.#document.shapes.map(shape => {
      if (!selectedIds.has(shape.id) || shape.kind !== 'symbol' || !isSocketSymbol(shape)) return shape
      changed = true
      return withSocketCount(shape, count)
    })

    if (!changed && this.#pendingCatalogSymbol) {
      const electrical = electricalMetadataFromCatalog(
        this.#pendingCatalogSymbol.metadata,
        this.#pendingCatalogSymbol.name,
        this.#pendingCatalogSymbol.path
      )
      if (isSocketSymbol({ ...this.#pendingCatalogSymbol, electrical })) {
        this.#pendingCatalogSymbol = {
          ...this.#pendingCatalogSymbol,
          metadata: {
            ...(this.#pendingCatalogSymbol.metadata ?? {}),
            electrical: { ...electrical, socketCount: count }
          }
        }
        changed = true
      }
    }

    if (!changed) return false
    this.#pushHistory()
    this.#render()
    return true
  }
}
