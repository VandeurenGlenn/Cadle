import type { ElectricalCableType } from './editor/model/electrical.js'

export type UUID = `${string}-${string}-${string}-${string}-${string}`

export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject
export interface JsonObject {
  [key: string]: JsonValue
}

export type ElectricalProjectProfile = {
  standard: 'AREI'
  edition: string
  distributor: string
  supplyConfiguration: '1x230V+N' | '3x230V' | '3x400V+N' | 'other'
  supplyVoltageV: number
  phaseConfiguration: 'single-phase' | 'three-phase' | 'L1+N' | 'L2+N' | 'L3+N' | 'L1+L2+L3+N'
  earthingSystem: 'TT' | 'TN' | 'IT' | 'unknown'
  defaultPoles: number
  boards?: ElectricalBoard[]
}

export type ElectricalBoard = {
  id: string
  name: string
  parentBoardId?: string
  floorPlanLocation?: { pageKey: string; shapeId: string }
  rails: Array<{ id: string; name: string }>
  mainDifferential?: DifferentialProtection
  additionalDifferentials?: DifferentialProtection[]
}

export type DifferentialProtection = {
  id: string
  matchExistingSources?: boolean
  railId?: string
  ratedCurrentA: number
  sensitivityMa: number
  poles: number
  type?: 'AC' | 'A' | 'F' | 'B' | 'other'
}

export type OneWireTopologyPlan = {
  version: 1
  incomingCable?: {
    conductors: number
    sectionMm2: number
    fireClass?: string
    cableType: Exclude<ElectricalCableType, 'none'>
  }
  meterCable?: OneWireTopologyPlan['incomingCable']
  solarCable?: OneWireTopologyPlan['incomingCable']
  mainSwitch?: {
    ratedCurrentA: number
    manufacturer?: string
    neutralPosition?: 'left' | 'right'
  }
  mainDifferential?: {
    ratedCurrentA: number
    sensitivityMa: number
    railId?: string
    rcdType?: 'AC' | 'A' | 'F' | 'B' | 'other'
    manufacturer?: string
    neutralPosition?: 'left' | 'right'
  }
  residualBreaker: boolean
  residualBreakerRatedCurrentA?: number
  mainSwitchPoles?: number
  mainDifferentialPoles?: number
  residualBreakerPoles?: number
  residualBreakerManufacturer?: string
  residualBreakerNeutralPosition?: 'left' | 'right'
  gridProtectionCurrentA?: number
  solar: boolean
  solarBreakerRatedCurrentA?: number
  solarBreakerPoles?: number
  solarBreakerRailId?: string
  solarBreakerManufacturer?: string
  solarBreakerNeutralPosition?: 'left' | 'right'
  consumers: boolean
  solarPlacement?: 'parallel-after-main-differential'
  additionalDifferentials?: Array<{
    count: number
    boardId?: string
    railId?: string
    sensitivityMa: number
    poles?: number
    rcdType?: 'AC' | 'A' | 'F' | 'B' | 'other'
    ratedCurrentA?: number
    manufacturer?: string
    neutralPosition?: 'left' | 'right'
    purpose: 'consumers' | 'ev' | 'other'
  }>
}

export type ProjectCircuitSpecification = {
  reserve?: boolean
  circuitType?: 'lighting' | 'sockets' | 'motor' | 'mixed' | 'other'
  breakerCurrentA?: number
  breakingCapacityA?: number
  cableSectionMm2?: number
  cableConductors?: number
  hasProtectiveConductor?: boolean
  cableFireClass?: string
  cableType?: ElectricalCableType
  cableInstallation?: 'conduit' | 'conduit-recessed' | 'without-conduit' | 'on-wall' | 'recessed' | 'underground'
  showCableInstallation?: boolean
  poles?: number
  phaseConfiguration?: 'single-phase' | 'three-phase' | 'L1+N' | 'L2+N' | 'L3+N' | 'L1+L2+L3+N'
  manufacturer?: string
  neutralPosition?: 'left' | 'right'
  productSeries?: string
  productReference?: string
  showPhaseLabel?: boolean
  breakerCurve?: 'B' | 'C' | 'D' | 'other'
  rcdSensitivityMa?: number
  rcdType?: 'AC' | 'A' | 'F' | 'B' | 'other'
  boardId?: string
  railId?: string
  notes?: string
}

export type CabinetCircuitSymbol = 'lighting' | 'sockets' | 'ev-charger' | 'heat-pump'
  | 'oven' | 'microwave' | 'cooktop' | 'dishwasher' | 'refrigerator' | 'freezer' | 'washing-machine' | 'dryer'
export type CabinetSymbolChoice = CabinetCircuitSymbol | 'auto' | 'none'

export type CircuitScheduleLayout = {
  modulesPerRow?: 18 | 24
  boardModulesPerRow?: Record<string, 18 | 24>
  protectionDescriptions?: Record<string, string>
  circuitSymbols?: Record<string, CabinetSymbolChoice>
  /** @deprecated Legacy equal-column layout; read only for migration. */
  columns?: number
  items?: Array<{
    id: string
    gapBefore?: number
    /** First physical row where this device can sit, counted from the bottom. */
    cabinetRow?: number
  }>
}

export type ProjectInput = {
  drawingRevision?: string
  drawingRevisionDate?: string
  name: string
  logoUrl?: string
  logoColor?: string
  logoScale?: number
  logoX?: number
  logoY?: number
  installerSignatureUrl?: string
  showInstallerSignatureOnPlans?: boolean
  customerSignatureUrl?: string
  customer: {
    name: string
    lastname: string
  }
  installer: {
    name: string
    lastname: string
    capacity?: string
    btw?: string
  }
  company: string
  address: {
    street: string
    number: string
    postalCode: string
    city: string
  }
  eanCode?: string
  mainFuseA?: number
  electricalProfile?: ElectricalProjectProfile
  circuitSpecifications?: Record<string, ProjectCircuitSpecification>
  circuitScheduleLayout?: CircuitScheduleLayout
  oneWirePrompt?: string
  oneWireTopology?: OneWireTopologyPlan
}

export interface Project extends ProjectInput {
  recovery?: ProjectRecoveryEntry[]
  oneWireSyncBaseline?: string
  creationTime: EpochTimeStamp
  uuid: UUID
  pages: {
    [uuid: string]: {
      creationTime: EpochTimeStamp
      name: string
      pageType?: PageType
      schema: { version: string; objects: object[] }
      order?: number
      oneWireOverflowOf?: UUID
      oneWireInstallationOf?: UUID
      linkedOneWirePageKey?: UUID | null
      circuitScheduleOf?: string
      circuitScheduleLayout?: CircuitScheduleLayout
      electricalProfile?: ElectricalProjectProfile
      circuitSpecifications?: Record<string, ProjectCircuitSpecification>
      mainFuseA?: number
      oneWirePrompt?: string
      oneWireTopology?: OneWireTopologyPlan
      heatingPlanOf?: string
      heatingScheduleOf?: string
    }
  }
}

export type ProjectRecoveryEntry = {
  id: string
  label: string
  timestamp: number
  pageKey: UUID
  project: Omit<Project, 'recovery'>
}

export type PageType = 'groundplan' | 'onewire' | 'circuit-schedule'

export type Projects = [string, string][]

export type HistoryAction = {
  type:
    | 'add'
    | 'remove'
    | 'modify'
    | 'move'
    | 'flipX'
    | 'flipY'
    | 'rotate-up'
    | 'rotate-down'
    | 'scale-down'
    | 'scale-up'
    | 'move-left'
    | 'move-right'
  objects?: unknown[]
  object?: unknown
  item?: unknown
  prevState?: JsonValue
  newState?: JsonValue
}

export declare type Catalog = {
  category: string
  folder?: string
  symbols: {
    kind: string
    name: string
    path: string
    folder?: string
    metadata?: Record<string, JsonValue>
  }[]
}[]
