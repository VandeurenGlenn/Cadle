import { uiText } from '../../../preferences/language.js'
import { sanitizeRoomLabel, type RoomLabelData } from '../../../editor/room-labels.js'
import type { ElectricalConnection } from '../../../editor/model/electrical-connection.js'
import { sanitizeHeating, type HeatingData, type HeatingLayout } from '../../../editor/heating-plan.js'
import { isDrivewayMaterial } from '../../../editor/model/driveway.js'
import type { DrivewayMaterial } from '../../../editor/model/types.js'
export type BindingLabelSide = 'auto' | 'left' | 'right' | 'top' | 'bottom'

export type SymbolTextField = {
  key: string
  label: string
  value: string
}

export type SelectionShapeElectrical = NonNullable<SelectionShape['electrical']>

export type SelectionShape = {
  roomLabel?: RoomLabelData
  heating?: HeatingData
  heatingLayout?: HeatingLayout
  dimensions?: { drawingScale?: number | null; length?: number; width?: number; height?: number; strokeWidth?: number }
  connection?: ElectricalConnection
  id?: string
  kind?: string
  rectVariant?: 'roof-left' | 'roof-straight' | 'roof-right'
  roofPattern?: 'none' | 'tiles' | 'slates' | 'standing-seam'
  stairClipAtWalls?: boolean
  drivewayMaterial?: DrivewayMaterial
  drivewayCurved?: boolean
  drivewayClosed?: boolean
  path?: string
  text?: string
  symbolTextFields?: SymbolTextField[]
  bindingId?: string
  name?: string
  isRoom?: boolean
  roomName?: string
  canFlip?: boolean
  flipSide?: boolean
  flipX?: boolean
  flipY?: boolean
  rotation?: number
  scale?: number
  fill?: string
  stroke?: string
  canSetStrokeWidth?: boolean
  heatingObstacle?: boolean
  strokeWidth?: number
  busbarLength?: number
  fontFamily?: string
  letterSpacing?: number
  x?: number
  y?: number
  bindingLabelOffset?: { x: number; y: number }
  circuitPropertiesEditable?: boolean
  electrical?: {
    role?: string
    circuitType?: string
    breakerCurrentA?: number
    breakingCapacityA?: number
    cableSectionMm2?: number
    cableConductors?: number
    hasProtectiveConductor?: boolean
    cableFireClass?: string
    cableType?: string
    cableInstallation?: string
    showCableInstallation?: boolean
    poles?: number
    phaseConfiguration?: string
    manufacturer?: string
    neutralPosition?: string
    productSeries?: string
    productReference?: string
    showPhaseLabel?: boolean
    breakerCurve?: string
    rcdSensitivityMa?: number
    rcdType?: string
    boardId?: string
    railId?: string
    notes?: string
  }
}

export type SelectionPayload = {
  pageKey?: string
  selectionIds?: string[]
  highlightedHeatingCircuit?: string | null
  selectionCount?: number
  canConvertToRoom?: boolean
  shape?: SelectionShape
}

const finiteNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

export const inferBindingLabelSide = (offset: { x: number; y: number } | null): BindingLabelSide => {
  if (!offset) return 'auto'
  if (Math.abs(offset.x) >= Math.abs(offset.y)) return offset.x < 0 ? 'left' : 'right'
  return offset.y < 0 ? 'top' : 'bottom'
}

export const normalizeSelection = (payload: SelectionPayload) => {
  const selectionCount = Number.isFinite(payload?.selectionCount) ? Number(payload.selectionCount) : 0
  const shape = payload?.shape
  if (!shape) {
    return {
      selectionCount,
      ...(payload?.canConvertToRoom === true ? { canConvertToRoom: true } : {}),
      shape: null
    }
  }

  const kind = typeof shape.kind === 'string' ? shape.kind : 'shape'
  const symbolTextFields = Array.isArray(shape.symbolTextFields)
    ? shape.symbolTextFields
        .filter(
          (field): field is SymbolTextField =>
            Boolean(field) &&
            typeof field === 'object' &&
            typeof field.key === 'string' &&
            typeof field.label === 'string' &&
            typeof field.value === 'string'
        )
        .map((field) => ({ ...field }))
    : []

  return {
    selectionCount,
    ...(payload?.canConvertToRoom === true ? { canConvertToRoom: true } : {}),
    shape: {
      id: typeof shape.id === 'string' ? shape.id : '',
      roomLabel: sanitizeRoomLabel(shape.roomLabel),
      heating: sanitizeHeating(shape.heating),
      heatingLayout: shape.heatingLayout,
      kind,
      rectVariant: shape.rectVariant === 'roof-left' || shape.rectVariant === 'roof-straight' || shape.rectVariant === 'roof-right' ? shape.rectVariant : null,
      roofPattern: shape.roofPattern === 'tiles' || shape.roofPattern === 'slates' || shape.roofPattern === 'standing-seam' ? shape.roofPattern : 'none',
      stairClipAtWalls: typeof shape.stairClipAtWalls === 'boolean' ? shape.stairClipAtWalls : null,
      drivewayMaterial: isDrivewayMaterial(shape.drivewayMaterial) ? shape.drivewayMaterial : null,
      drivewayCurved: typeof shape.drivewayCurved === 'boolean' ? shape.drivewayCurved : null,
      drivewayClosed: shape.drivewayClosed === true,
      connection: shape.connection ? { ...shape.connection } : null,
      path: typeof shape.path === 'string' ? shape.path : '',
      label: kind === 'shower' ? uiText('Shower', 'Douche') : kind === 'driveway-route' ? uiText('Driveway', 'Oprit') : kind === 'roof-left' || kind === 'roof-straight' || kind === 'roof-right' ? uiText('Roof', 'Dakvlak') : kind.charAt(0).toUpperCase() + kind.slice(1),
      bindingId: typeof shape.bindingId === 'string' ? shape.bindingId : '',
      name: typeof shape.name === 'string' ? shape.name : '',
      isRoom: shape.isRoom === true,
      roomName: typeof shape.roomName === 'string' ? shape.roomName : '',
      text: typeof shape.text === 'string' ? shape.text : '',
      symbolTextFields,
      canFlip: shape.canFlip === true,
      flipSide: shape.flipSide === true,
      flipX: typeof shape.flipX === 'boolean' ? shape.flipX : null,
      flipY: typeof shape.flipY === 'boolean' ? shape.flipY : null,
      rotation: finiteNumber(shape.rotation),
      scale: finiteNumber(shape.scale),
      fill: typeof shape.fill === 'string' ? shape.fill : '',
      stroke: typeof shape.stroke === 'string' ? shape.stroke : '',
      canSetStrokeWidth: shape.canSetStrokeWidth === true,
      heatingObstacle: typeof shape.heatingObstacle === 'boolean' ? shape.heatingObstacle : null,
      strokeWidth: finiteNumber(shape.strokeWidth),
      dimensions: shape.dimensions ? {
        drawingScale: shape.dimensions.drawingScale === undefined ? undefined : finiteNumber(shape.dimensions.drawingScale),
        length: finiteNumber(shape.dimensions.length),
        width: finiteNumber(shape.dimensions.width),
        height: finiteNumber(shape.dimensions.height),
        strokeWidth: finiteNumber(shape.dimensions.strokeWidth)
      } : null,
      busbarLength: finiteNumber(shape.busbarLength),
      x: finiteNumber(shape.x),
      y: finiteNumber(shape.y),
      fontFamily: typeof shape.fontFamily === 'string' ? shape.fontFamily : '',
      letterSpacing: finiteNumber(shape.letterSpacing),
      bindingLabelSide: inferBindingLabelSide(shape.bindingLabelOffset ?? null),
      circuitPropertiesEditable: shape.circuitPropertiesEditable === true,
      electrical: shape.electrical && typeof shape.electrical === 'object' ? { ...shape.electrical } : null
    }
  }
}
