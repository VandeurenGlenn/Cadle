import { cableLabelText } from '../model/cable-designation.js'
import { ONE_WIRE_DIFFERENTIAL_CABLE_DEFAULTS } from '../model/electrical-connection.js'
import type { OneWireTopologyPlan } from '../../types.js'
import type { LineShape, Shape, SymbolShape, TextShape } from '../model/types.js'
import { ONE_WIRE_PROTECTION_RAIL_GAP, ONE_WIRE_BREAKER_SCALE, ONE_WIRE_RCD_SCALE, ONE_WIRE_RENDERED_STROKE_WIDTH, ONE_WIRE_BUS_STROKE_WIDTH, oneWireSymbolStrokeWidthFor, oneWireSymbolScaleFor, oneWireSymbolTerminalInfo } from './onewire-symbol-nodes.js'
import { paperTextScale } from './page-layout.js'
import { protectionDescriptionLayout } from './protection-label-layout.js'
import { setProtectionDescription } from './protection-descriptions.js'
import { spaceOneWireTopologyAnnotations } from './onewire-topology-annotations.js'
import { meterCableLabel, presentConnectionLabels } from './connection-label-presentation.js'
import { assessOneWireCapacity } from '../onewire-capacity.js'
import { DEFAULT_RCD_TYPE, isRcdType, neutralPositionForManufacturer, phaseConfigurationLabelForPoles, rcdTypeFromLabel, rcdTypeLabel } from '../model/electrical.js'
import { defaultPvCableForBreaker } from '../solar-installation.js'

const KWH_PATH = 'symbols/Consumption appliances/kWh meter.svg'
const RCD_PATH = 'symbols/Protection devices/Residual-current circuit breaker.svg'
const INVERTER_PATH = 'symbols/Photovoltaic devices (≠AREI)/Inverter.svg'
const SOLAR_PANEL_PATH = 'symbols/Photovoltaic devices (≠AREI)/Solar panel.svg'
const EARTH_PATH = 'symbols/Protection devices/Main earthing connection.svg'
const BREAKER_PATH = 'symbols/Protection devices/Automaat.svg'
const BREAKER_SCALE = ONE_WIRE_BREAKER_SCALE
const RCD_SCALE = ONE_WIRE_RCD_SCALE
const KWH_SCALE = oneWireSymbolScaleFor(KWH_PATH) ?? 1.35
const EARTH_SCALE = oneWireSymbolScaleFor(EARTH_PATH) ?? 1.35
const INVERTER_SCALE = oneWireSymbolScaleFor(INVERTER_PATH) ?? 1.35
const SOLAR_PANEL_SCALE = (oneWireSymbolScaleFor(SOLAR_PANEL_PATH) ?? 1.35) * 2
const TOPOLOGY_GEOMETRY_VERSION = 37

export const oneWireTopologyRcdTypes = (shapes: readonly Shape[]) => Object.fromEntries(shapes.flatMap((shape) => {
  if (shape.kind !== 'symbol' || !shape.sourceLink?.role || !/^board:main:topology:/.test(shape.generationKey ?? '')) return []
  const type = shape.electrical?.rcdType ?? rcdTypeFromLabel(shape.symbolTextOverrides?.['rcd-type'])
  return isRcdType(type) ? [[shape.sourceLink.role, type]] : []
}))

export const oneWireTopologyBreakingCapacities = (shapes: readonly Shape[]): Record<string, number> =>
  Object.fromEntries(shapes.flatMap(shape =>
    shape.kind === 'symbol' && shape.path === BREAKER_PATH && shape.sourceLink?.role &&
    shape.generationKey?.startsWith('board:main:topology:') && shape.electrical?.breakingCapacityA
      ? [[shape.sourceLink.role, shape.electrical.breakingCapacityA]] : []))

type TopologyRail = Pick<LineShape, 'start' | 'end'>

export type OneWireTopologyOptions = {
  gridProtectionCurrentA?: number
  gridVoltageLabel?: string
  defaultPoles?: number
  phaseConfiguration?: 'single-phase' | 'three-phase' | 'L1+N' | 'L2+N' | 'L3+N' | 'L1+L2+L3+N'
  protectionManufacturer?: string
  rcdTypesByRole?: Record<string, NonNullable<SymbolShape['electrical']>['rcdType']>
  descriptionsByRole?: Readonly<Record<string, string>>
  breakingCapacitiesByRole?: Readonly<Record<string, number>>
  destinationSheetLabels?: Readonly<Record<string, string>>
  ev?: {
    bindingId: string
    name: string
    path: string
    scale: number
  }
}

export const orderedOneWireDifferentials = (plan: OneWireTopologyPlan) => {
  const additional = (plan.additionalDifferentials ?? []).flatMap((item) => Array.from({ length: item.count }, () => item))
  const ev = additional.filter((item) => item.purpose === 'ev')
  const other = additional.filter((item) => item.purpose !== 'ev')
  const middle = Math.ceil(other.length / 2)
  return [...other.slice(0, middle), ...ev, ...other.slice(middle)]
}

export const buildOneWireTopology = (
  plan: OneWireTopologyPlan,
  rail: TopologyRail,
  nextId: () => string,
  options: OneWireTopologyOptions = {}
): Shape[] => {
  const groupId = `onewire-topology-${nextId()}`
  const shapes: Shape[] = []
  const solarCable = plan.solarCable ?? defaultPvCableForBreaker(plan.solarBreakerRatedCurrentA)

  // Every branch connects to an explicit tap on the busbar. Using a fraction
  // keeps the network connected when the busbar is moved or resized.
  const busTap = (fraction: number) => ({
    x: rail.start.x + (rail.end.x - rail.start.x) * fraction,
    y: rail.start.y + (rail.end.y - rail.start.y) * fraction
  })

  const link = <T extends Shape>(shape: T, role: string): T => {
    shape.groupId = groupId
    shape.sourceLink = { kind: 'board', id: 'main', role }
    // Versioned because regeneration intentionally preserves old geometry.
    // A node-layout migration must replace pre-node shapes once.
    shape.generationKey = `board:main:topology:v${TOPOLOGY_GEOMETRY_VERSION}:${role}`
    return shape
  }
  const line = (
    role: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    strokeWidth = ONE_WIRE_RENDERED_STROKE_WIDTH,
    energyFlow?: LineShape['energyFlow'],
    energySource?: LineShape['energySource']
  ): LineShape =>
    link(
      {
        id: nextId(),
        kind: 'line',
        start: { x: x1, y: y1 },
        end: { x: x2, y: y2 },
        stroke: '#000000',
        strokeWidth,
        ...(role !== 'secondary-busbar' ? { connection: role === 'solar-breaker-to-inverter'
          ? { kind: 'cable' as const, ...(solarCable ?? {}), labelOwner: 'solar' as const, showLabel: true }
          : role === 'solar-inverter-to-panels'
          ? { kind: 'wire' as const, solarDc: true, showLabel: true }
          : role === 'grid-incoming' && plan.incomingCable
          ? { kind: 'cable' as const, ...plan.incomingCable, labelOwner: 'topology' as const, showLabel: true }
          : role === 'incoming'
            ? { kind: 'cable' as const, ...plan.meterCable, labelOwner: 'meter' as const, showLabel: true }
          : { kind: 'wire' as const, showLabel: false } } : {}),
        ...(energyFlow ? { energyFlow } : {}),
        ...(energySource ? { energySource } : {})
      },
      role
    )
  const symbol = (role: string, name: string, path: string, sx: number, sy: number, scale: number): SymbolShape =>
    link(
      {
        id: nextId(),
        kind: 'symbol',
        position: { x: sx, y: sy },
        name,
        path,
        scale,
        strokeWidth: oneWireSymbolStrokeWidthFor(path, scale),
        ...(path === RCD_PATH || path === BREAKER_PATH
          ? {
              symbolTextOverrides: {
                poles: '',
                phase: '',
                'rated-current': '',
                'residual-current': ''
              }
            }
          : {})
      },
      role
    )
  const protectionValues = (
    shape: SymbolShape,
    ratedCurrentA?: number,
    sensitivityMa?: number,
    device?: { poles?: number; manufacturer?: string; neutralPosition?: 'left' | 'right'; rcdType?: NonNullable<SymbolShape['electrical']>['rcdType'] }
  ): SymbolShape => {
    const breakerCurve = shape.path === BREAKER_PATH && ratedCurrentA ? ('C' as const) : undefined
    const manufacturer = device?.manufacturer?.trim() || options.protectionManufacturer?.trim() || 'Schneider Electric'
    const neutralPosition = device?.neutralPosition ?? neutralPositionForManufacturer(manufacturer) ?? 'right'
    const poles = device?.poles ?? options.defaultPoles ?? 2
    const phaseConfiguration = options.phaseConfiguration ?? 'single-phase'
    const rcdType = device?.rcdType ?? options.rcdTypesByRole?.[shape.sourceLink!.role] ?? DEFAULT_RCD_TYPE
    shape.electrical = {
      role: 'protection',
      oneWireEligible: true,
      ...(ratedCurrentA ? { breakerCurrentA: ratedCurrentA } : {}),
      ...(breakerCurve ? { breakerCurve } : {}),
      ...(shape.path === BREAKER_PATH ? { breakingCapacityA: options.breakingCapacitiesByRole?.[shape.sourceLink!.role] } : {}),
      ...(sensitivityMa ? { rcdSensitivityMa: sensitivityMa } : {}),
      ...(shape.path === RCD_PATH ? { rcdType } : {}),
      poles,
      phaseConfiguration,
      manufacturer,
      neutralPosition,
      boardId: 'main'
    }
    shape.symbolTextOverrides = {
      ...(shape.symbolTextOverrides ?? {}),
      poles: `${poles}P`,
      phase: phaseConfigurationLabelForPoles(poles, phaseConfiguration, neutralPosition),
      'rated-current': ratedCurrentA ? `${breakerCurve ?? ''}${ratedCurrentA}A` : '',
      ...(shape.path === RCD_PATH ? { 'residual-current': sensitivityMa ? `${sensitivityMa}mA` : '', 'rcd-type': rcdTypeLabel(rcdType) } : {})
    }
    const description = options.descriptionsByRole?.[shape.sourceLink!.role]
    if (description !== undefined) setProtectionDescription(shape, description)
    return shape
  }
  const terminalOffset = (path: string, scale: number, terminal: 'top' | 'bottom') => {
    const offset = oneWireSymbolTerminalInfo(path, scale)?.[terminal]
    if (!offset) throw new Error(`Missing ${terminal} terminal metadata for ${path}.`)
    return offset
  }
  const symbolAtTerminal = (
    role: string,
    name: string,
    path: string,
    scale: number,
    terminal: 'top' | 'bottom',
    anchor: { x: number; y: number }
  ): SymbolShape => {
    const offset = terminalOffset(path, scale, terminal)
    return symbol(role, name, path, anchor.x - offset.x, anchor.y - offset.y, scale)
  }
  const terminalPoint = (shape: SymbolShape, terminal: 'top' | 'bottom') => {
    const offset = terminalOffset(shape.path, shape.scale, terminal)
    return { x: shape.position.x + offset.x, y: shape.position.y + offset.y }
  }
  const text = (role: string, value: string, tx: number, ty: number, scale = 0.58, rotation?: number): TextShape =>
    link(
      {
        id: nextId(),
        kind: 'text',
        position: { x: tx, y: ty },
        text: value,
        scale: Math.max(scale, paperTextScale(2.5)),
        fontWeight: 400,
        fill: '#000000',
        stroke: 'none',
        ...(typeof rotation === 'number' ? { rotation } : {})
      },
      role
    )

  const additional = orderedOneWireDifferentials(plan)
  const mainTap = busTap(0.5)
  const mainTop = { x: mainTap.x, y: mainTap.y + ONE_WIRE_PROTECTION_RAIL_GAP }
  const mainDifferential = symbolAtTerminal(
    'main-differential',
    'Main differential',
    RCD_PATH,
    RCD_SCALE,
    'top',
    mainTop
  )
  protectionValues(
    mainDifferential,
    plan.mainDifferential?.ratedCurrentA,
    plan.mainDifferential?.sensitivityMa,
    { ...plan.mainDifferential, poles: plan.mainDifferentialPoles }
  )
  if (plan.mainDifferential?.railId && mainDifferential.electrical) mainDifferential.electrical.railId = plan.mainDifferential.railId
  const mainBottom = terminalPoint(mainDifferential, 'bottom')
  const mainTitleY = protectionDescriptionLayout(mainDifferential)!.y
  const lastCaptionY = plan.mainDifferential ? mainTitleY : mainBottom.y
  const meterTop = { x: mainTap.x, y: Math.max(mainBottom.y + 40, lastCaptionY + 48) }
  const meter = symbolAtTerminal('meter', 'kWh meter', KWH_PATH, KWH_SCALE, 'top', meterTop)
  const meterBottom = terminalPoint(meter, 'bottom')
  const mainSwitchTop = { x: meterBottom.x, y: meterBottom.y + 34 }
  const mainSwitch = symbolAtTerminal(
    'main-switch',
    'Hoofdschakelaar',
    BREAKER_PATH,
    BREAKER_SCALE,
    'top',
    mainSwitchTop
  )
  const mainSwitchBottom = terminalPoint(mainSwitch, 'bottom')
  const mainSwitchManufacturer =
    plan.mainSwitch?.manufacturer?.trim() || options.protectionManufacturer?.trim() || 'Schneider Electric'
  const mainSwitchNeutralPosition =
    plan.mainSwitch?.neutralPosition ?? neutralPositionForManufacturer(mainSwitchManufacturer) ?? 'right'
  const mainSwitchPoles = plan.mainSwitchPoles ?? options.defaultPoles ?? 2
  const mainSwitchPhaseConfiguration = options.phaseConfiguration ?? 'single-phase'
  mainSwitch.electrical = {
    role: 'protection',
    oneWireEligible: true,
    ...(plan.mainSwitch?.ratedCurrentA ? { breakerCurrentA: plan.mainSwitch.ratedCurrentA } : {}),
    breakingCapacityA: options.breakingCapacitiesByRole?.['main-switch'],
    poles: mainSwitchPoles,
    phaseConfiguration: mainSwitchPhaseConfiguration,
    manufacturer: mainSwitchManufacturer,
    neutralPosition: mainSwitchNeutralPosition,
    boardId: 'main'
  }
  mainSwitch.symbolTextOverrides = {
    ...(mainSwitch.symbolTextOverrides ?? {}),
    poles: `${mainSwitchPoles}P`,
    phase: phaseConfigurationLabelForPoles(mainSwitchPoles, mainSwitchPhaseConfiguration, mainSwitchNeutralPosition),
    'rated-current': plan.mainSwitch?.ratedCurrentA ? `${plan.mainSwitch.ratedCurrentA}A` : ''
  }
  shapes.push(meter, mainDifferential, mainSwitch)
  shapes.push(
    line(
      'grid-incoming',
      mainSwitchBottom.x,
      mainSwitchBottom.y,
      mainSwitchBottom.x,
      mainSwitchBottom.y + 36,
      ONE_WIRE_RENDERED_STROKE_WIDTH,
      plan.solar ? 'bidirectional' : 'reverse'
    )
  )
  shapes.push(
    line(
      'main-switch-to-meter',
      meterBottom.x,
      meterBottom.y,
      mainSwitchTop.x,
      mainSwitchTop.y,
      ONE_WIRE_RENDERED_STROKE_WIDTH,
      plan.solar ? 'bidirectional' : 'reverse'
    )
  )
  shapes.push(
    line('incoming', meterTop.x, meterTop.y, mainBottom.x, mainBottom.y, ONE_WIRE_RENDERED_STROKE_WIDTH, plan.solar ? 'bidirectional' : 'forward')
  )
  shapes.push(text('meter-cable-label', meterCableLabel(plan.meterCable), mainTap.x + 24, meterTop.y - 32))
  shapes.push(
    line('main-to-rail', mainTop.x, mainTop.y, mainTap.x, mainTap.y, ONE_WIRE_RENDERED_STROKE_WIDTH, plan.solar ? 'bidirectional' : 'forward')
  )

  if (plan.incomingCable) {
    const cableLabel = text(
      'incoming-cable-label',
      cableLabelText(plan.incomingCable, 'x'),
      // Leave 3 mm from the conductor, including its diagonal cable marker.
      mainTap.x + 24,
      mainSwitchBottom.y + 40
    )
    shapes.push(cableLabel)
  }
  if (options.gridVoltageLabel?.trim()) {
    shapes.push(text('grid-voltage-label', `Net: ${options.gridVoltageLabel.trim()}`,
      mainSwitchBottom.x + 24, mainSwitchBottom.y + 4))
  }
  const protectionTitle = (name: string, device: SymbolShape) => {
    setProtectionDescription(device, options.descriptionsByRole?.[device.sourceLink!.role] ?? name)
  }
  if (plan.mainDifferential) protectionTitle('Hoofddiff.', mainDifferential)
  protectionTitle('Hoofdautomaat', mainSwitch)

  const earthTap = busTap(0.06)
  shapes.push(symbolAtTerminal('earth', 'Main earthing connection', EARTH_PATH, EARTH_SCALE, 'top', earthTap))

  const capacity = assessOneWireCapacity(plan, {
    gridProtectionCurrentA: options.gridProtectionCurrentA
  })

  // The protected distribution rail remains electrically separate from the
  // main busbar whenever the installation includes PV or a residual breaker.
  const railWidth = Math.abs(rail.end.x - rail.start.x)
  const upperGap = Math.min(280, Math.max(220, mainTap.y - 120))
  const upperShift = Math.min(railWidth * 0.36, Math.max(0, Math.min(rail.start.x, rail.end.x) - 40))
  const upperRail: TopologyRail = {
    start: { x: rail.start.x - upperShift, y: rail.start.y - upperGap },
    end: { x: rail.end.x - upperShift, y: rail.end.y - upperGap }
  }
  const distributionRail = plan.residualBreaker || plan.solar ? upperRail : rail
  if (distributionRail === upperRail) {
    shapes.push(line('secondary-busbar', upperRail.start.x, upperRail.start.y, upperRail.end.x, upperRail.end.y, ONE_WIRE_BUS_STROKE_WIDTH))
  }
  const upperTap = (fraction: number) => ({
    x: distributionRail.start.x + (distributionRail.end.x - distributionRail.start.x) * fraction,
    y: distributionRail.start.y + (distributionRail.end.y - distributionRail.start.y) * fraction
  })
  const upperTapAtX = (x: number) => {
    const dx = upperRail.end.x - upperRail.start.x
    const fraction = dx === 0 ? 0.5 : Math.max(0, Math.min(1, (x - upperRail.start.x) / dx))
    return upperTap(fraction)
  }

  if (!plan.residualBreaker && plan.solar && (plan.consumers || additional.length)) {
    const directTap = busTap(0.16)
    const directUpperTap = upperTapAtX(directTap.x)
    shapes.push(
      line('unprotected-feeder', directTap.x, directTap.y, directUpperTap.x, directUpperTap.y, ONE_WIRE_RENDERED_STROKE_WIDTH, 'forward', 'mixed')
    )
    const warning = text(
      'secondary-busbar-protection-warning',
      `VERBRUIKERS · ${capacity.message}`,
      distributionRail.start.x + 8,
      distributionRail.start.y + 28,
      0.5
    )
    warning.fill = capacity.status === 'ok' ? '#8a5200' : '#b3261e'
    shapes.push(warning)
    const detail = text(
      'secondary-busbar-capacity-detail',
      capacity.detail,
      distributionRail.start.x + 8,
      distributionRail.start.y + 56,
      0.43
    )
    detail.fill = warning.fill
    shapes.push(detail)
  }

  if (plan.residualBreaker) {
    const feederTap = busTap(0.16)
    const breakerBottom = { x: feederTap.x, y: feederTap.y - ONE_WIRE_PROTECTION_RAIL_GAP }
    const breaker = symbolAtTerminal(
      'residual-breaker',
      'Distribution breaker',
      BREAKER_PATH,
      BREAKER_SCALE,
      'bottom',
      breakerBottom
    )
    protectionValues(breaker, plan.residualBreakerRatedCurrentA ?? 40, undefined, {
      poles: plan.residualBreakerPoles,
      manufacturer: plan.residualBreakerManufacturer,
      neutralPosition: plan.residualBreakerNeutralPosition
    })
    const breakerTop = terminalPoint(breaker, 'top')
    const feederUpperTap = upperTapAtX(feederTap.x)
    shapes.push(breaker)
    const downstreamSource: LineShape['energySource'] = plan.solar ? 'mixed' : 'default'
    shapes.push(
      line(
        'residual-to-rail',
        feederTap.x,
        feederTap.y,
        breakerBottom.x,
        breakerBottom.y,
        ONE_WIRE_RENDERED_STROKE_WIDTH,
        undefined,
        downstreamSource
      )
    )
    shapes.push(
      line(
        'residual-outgoing',
        breakerTop.x,
        breakerTop.y,
        feederUpperTap.x,
        feederUpperTap.y,
        ONE_WIRE_RENDERED_STROKE_WIDTH,
        undefined,
        downstreamSource
      )
    )
    protectionTitle('remautomaat', breaker)
  }

  const orderedDifferentials = additional
  const destinationFractions = (() => {
    if (orderedDifferentials.length === 1) return [plan.solar ? 0.28 : 0.5]
    if (!plan.solar) {
      return orderedDifferentials.map((_, index) => 0.25 + (0.5 * index) / (orderedDifferentials.length - 1))
    }
    const leftCount = Math.ceil(orderedDifferentials.length / 2)
    const rightCount = orderedDifferentials.length - leftCount
    const sideFractions = (count: number, start: number, end: number) =>
      Array.from({ length: count }, (_, index) =>
        count === 1 ? (start + end) / 2 : start + ((end - start) * index) / (count - 1)
      )
    return [...sideFractions(leftCount, 0.18, 0.38), ...sideFractions(rightCount, 0.62, 0.82)]
  })()
  for (const [additionalIndex, item] of orderedDifferentials.entries()) {
    const branchTap = upperTap(destinationFractions[additionalIndex] ?? 0.5)
    const role = `additional-differential-${item.purpose}-${additionalIndex + 1}`
    const boardId = item.boardId?.trim()
    const railId = item.railId?.trim()
    const boardLabel = boardId
      ?.replace(/^(?:kast|board)[-\s]*/i, '')
      .replace(/-/g, ' ')
      .toUpperCase()
    const railLabel = railId
      ?.replace(/^(?:rij|rail)[-\s]*/i, '')
      .replace(/-/g, ' ')
      .toUpperCase()
    const purpose =
      boardLabel && boardId !== 'main'
        ? `KAST ${boardLabel}${railLabel ? ` · RIJ ${railLabel}` : ''}`
        : railLabel
          ? `RIJ ${railLabel}`
          : item.purpose === 'ev'
            ? 'EV'
            : item.purpose === 'consumers'
              ? 'VERBRUIKERS'
              : 'OVERIG'
    const ratedCurrentA = item.ratedCurrentA ?? plan.mainDifferential?.ratedCurrentA
    const branchBottom = { x: branchTap.x, y: branchTap.y - ONE_WIRE_PROTECTION_RAIL_GAP }
    const differential = symbolAtTerminal(role, 'Additional differential', RCD_PATH, RCD_SCALE, 'bottom', branchBottom)
    protectionValues(differential, ratedCurrentA, item.sensitivityMa, item)
    if (differential.electrical) {
      differential.electrical.boardId = item.boardId ?? 'main'
      differential.electrical.railId = item.railId
    }
    const branchTop = terminalPoint(differential, 'top')
    shapes.push(differential)
    const downstreamSource: LineShape['energySource'] = plan.solar ? 'mixed' : 'default'
    shapes.push(
      line(
        `${role}-to-rail`,
        branchTap.x,
        branchTap.y,
        branchBottom.x,
        branchBottom.y,
        ONE_WIRE_RENDERED_STROKE_WIDTH,
        undefined,
        downstreamSource
      )
    )
    const evLoad = item.purpose === 'ev' ? options.ev : undefined
    const outgoingEnd = evLoad ? { x: branchTop.x, y: branchTop.y - 72 } : { x: branchTop.x, y: branchTop.y - 54 }
    const outgoing = line(
      `${role}-outgoing`,
      branchTop.x,
      branchTop.y,
      outgoingEnd.x,
      outgoingEnd.y,
      ONE_WIRE_RENDERED_STROKE_WIDTH,
      undefined,
      downstreamSource
    )
    outgoing.connection = { ...ONE_WIRE_DIFFERENTIAL_CABLE_DEFAULTS }
    shapes.push(outgoing)
    if (evLoad) {
      const chargerPath = /\/elektrische wagen ev\.svg$/i.test(evLoad.path)
        ? 'symbols/Electrical devices/Laadpaal EV.svg' : evLoad.path
      const evSymbol = symbolAtTerminal(
        `${role}-load`,
        chargerPath === evLoad.path ? evLoad.name : 'Laadpaal EV',
        chargerPath,
        oneWireSymbolScaleFor(chargerPath) ?? 1.35,
        'bottom',
        outgoingEnd
      )
      evSymbol.sourceLink = { kind: 'circuit', id: evLoad.bindingId, role: 'ev-load' }
      shapes.push(evSymbol)
      shapes.push(
        text(`${role}-load-label`, `EV · ${evLoad.bindingId}`, evSymbol.position.x + 34, evSymbol.position.y + 4, 0.56)
      )
    } else {
      const destinationKey = `${boardId || 'main'}::${railId || '__unassigned__'}`
      const sheetLabel = options.destinationSheetLabels?.[destinationKey]
      const destination = text(
        `${role}-destination`,
        `NAAR ${purpose}${sheetLabel ? ` · BLAD ${sheetLabel}` : ''}`,
        branchTop.x,
        branchTop.y - 62,
        0.52
      )
      destination.textAnchor = 'middle'
      shapes.push(destination)
    }
  }

  if (plan.solar) {
    const solarTap = busTap(0.84)
    const breakerBottom = { x: solarTap.x, y: solarTap.y - ONE_WIRE_PROTECTION_RAIL_GAP }
    const solarBreaker = symbolAtTerminal(
      'solar-breaker',
      'PV breaker',
      BREAKER_PATH,
      BREAKER_SCALE,
      'bottom',
      breakerBottom
    )
    protectionValues(solarBreaker, plan.solarBreakerRatedCurrentA ?? 20, undefined, {
      poles: plan.solarBreakerPoles,
      manufacturer: plan.solarBreakerManufacturer,
      neutralPosition: plan.solarBreakerNeutralPosition
    })
    if (plan.solarBreakerRailId && solarBreaker.electrical) solarBreaker.electrical.railId = plan.solarBreakerRailId
    if (solarCable && solarBreaker.electrical) solarBreaker.electrical = {
      ...solarBreaker.electrical,
      cableConductors: solarCable.conductors,
      cableSectionMm2: solarCable.sectionMm2,
      cableType: solarCable.cableType,
      hasProtectiveConductor: solarCable.conductors !== 4
    }
    const breakerTop = terminalPoint(solarBreaker, 'top')
    const inverterBottom = { x: solarTap.x, y: breakerTop.y - 34 }
    const inverter = symbolAtTerminal(
      'solar-inverter',
      'PV inverter',
      INVERTER_PATH,
      INVERTER_SCALE,
      'bottom',
      inverterBottom
    )
    const inverterTop = terminalPoint(inverter, 'top')
    const panelBottom = { x: solarTap.x, y: inverterTop.y - 34 }
    const panels = symbolAtTerminal(
      'solar-panels',
      'Solar panels',
      SOLAR_PANEL_PATH,
      SOLAR_PANEL_SCALE,
      'bottom',
      panelBottom
    )
    shapes.push(line('solar-branch', solarTap.x, solarTap.y, breakerBottom.x, breakerBottom.y))
    shapes.push(solarBreaker)
    shapes.push(line('solar-breaker-to-inverter', breakerTop.x, breakerTop.y, inverterBottom.x, inverterBottom.y))
    shapes.push(inverter)
    const solarCableLabel = text(
      'solar-cable-label',
      `PV-kabel:\n${solarCable ? cableLabelText(solarCable) : 'nog op te geven'}`,
      breakerTop.x - 24,
      (breakerTop.y + inverterBottom.y) / 2
    )
    solarCableLabel.textAnchor = 'end'
    shapes.push(solarCableLabel)
    shapes.push(line('solar-inverter-to-panels', inverterTop.x, inverterTop.y, panelBottom.x, panelBottom.y))
    shapes.push(panels)
  }

  return spaceOneWireTopologyAnnotations(presentConnectionLabels(shapes))
}
