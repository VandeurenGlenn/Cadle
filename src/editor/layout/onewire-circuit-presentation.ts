import { withCableFireClass } from '../model/cable-designation.js'
import type { CircuitGroup, CircuitSpecification } from '../circuit-analysis.js'
import { spaceOneWireCircuitAnnotations } from './onewire-annotation-layout.js'
import { circuitDefaults, defaultHasProtectiveConductor } from '../circuit-defaults.js'
import {
  breakerCurrentLabel,
  defaultPhaseForPoles,
  electricalMetadataFromCatalog,
  neutralPositionForManufacturer,
  rcdTypeLabel,
  shouldShowPhaseLabel,
  type ElectricalDeviceMetadata
} from '../model/electrical.js'
import type { LineShape, Shape, SymbolShape } from '../model/types.js'
import type { ElectricalProjectProfile, ProjectCircuitSpecification } from '../../types.js'
import { normalizeOneWireFamilyKey } from './onewire-layout-plan.js'
import {
  oneWireCableInstallationLabel,
  oneWireCableInstallationPath,
  oneWireCableLabelText,
  oneWirePhaseLabelText
} from './onewire-helpers.js'
import { oneWireSymbolNodeInfo, oneWireSymbolScaleFor, oneWireSymbolStrokeWidthFor } from './onewire-symbol-nodes.js'
import { isOneWireDistributionProtection } from '../interaction/connected-conductors.js'

export type CircuitPropertyUpdate = Partial<{
  [Key in keyof ElectricalDeviceMetadata]: ElectricalDeviceMetadata[Key] | null
}>

export type CircuitSpecificationUpdateResult = {
  circuitKey: string
  circuitSpecifications: Record<string, ProjectCircuitSpecification>
}

export const updateCircuitSpecifications = (
  current: Record<string, ProjectCircuitSpecification> | undefined,
  bindingId: string,
  update: CircuitPropertyUpdate
): CircuitSpecificationUpdateResult | null => {
  const key = bindingId.trim()
  const circuitKey = key.startsWith('CIRCUIT:') ? key : key.toUpperCase()
  if (!circuitKey) return null
  const circuitSpecifications = { ...(current ?? {}) }
  const specification = { ...(circuitSpecifications[circuitKey] ?? {}) } as Record<string, unknown>

  for (const [key, value] of Object.entries(update)) {
    if (key === 'role' || key === 'oneWireEligible' || key === 'ratedCurrentA') continue
    if (value === null || value === undefined) delete specification[key]
    else specification[key] = value
  }

  if (Object.keys(specification).length) {
    circuitSpecifications[circuitKey] = specification as ProjectCircuitSpecification
  } else {
    delete circuitSpecifications[circuitKey]
  }
  return { circuitKey, circuitSpecifications }
}

export const circuitKeyForShape = (shape: Shape): string | null => {
  if (!shape.generationKey && isOneWireDistributionProtection(shape)) return null
  if (shape.sourceLink?.kind === 'board' || shape.sourceLink?.kind === 'circuit') {
    const linked = shape.sourceLink.id.trim().toUpperCase()
    if (linked) return linked
  }
  const binding = shape.bindingId?.trim().toUpperCase()
  if (!binding) return null
  return normalizeOneWireFamilyKey(binding) ?? binding
}

export const effectiveStandaloneCircuitElectrical = (
  shape: SymbolShape,
  circuitSpecifications: Record<string, ProjectCircuitSpecification> = {},
  profile?: ElectricalProjectProfile
): ElectricalDeviceMetadata => {
  const base = shape.electrical ?? electricalMetadataFromCatalog(undefined, shape.name, shape.path)
  const circuitKey = circuitKeyForShape(shape)
  const stored = circuitKey ? (circuitSpecifications[circuitKey] ?? {}) : {}
  const defaults = circuitDefaults(stored.circuitType ?? base.circuitType)
  const cableConductors = stored.cableConductors ?? base.cableConductors ?? defaults.cableConductors
  const poles = stored.poles ?? base.poles ?? (circuitKey ? defaults.poles : profile?.defaultPoles ?? defaults.poles)
  return {
    ...defaults,
    ...base,
    ...stored,
    role: 'protection',
    oneWireEligible: true,
    cableConductors,
    hasProtectiveConductor:
      stored.hasProtectiveConductor ?? base.hasProtectiveConductor ?? defaultHasProtectiveConductor(cableConductors),
    showCableInstallation: stored.showCableInstallation ?? base.showCableInstallation ?? true,
    phaseConfiguration: stored.phaseConfiguration ?? base.phaseConfiguration ?? defaultPhaseForPoles(poles, profile?.phaseConfiguration),
    manufacturer: stored.manufacturer ?? base.manufacturer ?? 'Schneider Electric',
    neutralPosition:
      stored.neutralPosition ??
      base.neutralPosition ??
      neutralPositionForManufacturer(stored.manufacturer ?? base.manufacturer ?? 'Schneider Electric') ??
      'right',
    showPhaseLabel: stored.showPhaseLabel ?? base.showPhaseLabel ?? true,
    poles
  }
}

export const effectiveCircuitElectrical = (shape: Shape, group: CircuitGroup): ElectricalDeviceMetadata => {
  const component =
    shape.sourceLink?.kind === 'device'
      ? group.components.find((item) => item.shapeId === shape.sourceLink?.id)
      : undefined
  const base =
    shape.kind === 'symbol'
      ? (shape.electrical ?? electricalMetadataFromCatalog(undefined, shape.name, shape.path))
      : { role: component?.role ?? 'neutral', oneWireEligible: true }
  return {
    ...base,
    role: component?.role ?? (shape.sourceLink?.role === 'breaker' ? 'protection' : base.role),
    oneWireEligible: true,
    circuitType: group.specification.circuitType,
    breakerCurrentA: group.specification.breakerCurrentA,
    breakingCapacityA: group.specification.breakingCapacityA,
    cableSectionMm2: group.specification.cableSectionMm2,
    cableConductors: group.specification.cableConductors,
    hasProtectiveConductor: group.specification.hasProtectiveConductor,
    cableFireClass: group.specification.cableFireClass,
    cableType: group.specification.cableType,
    cableInstallation: group.specification.cableInstallation,
    showCableInstallation: group.specification.showCableInstallation,
    poles: group.specification.poles,
    phaseConfiguration: group.specification.phaseConfiguration,
    manufacturer: group.specification.manufacturer,
    productSeries: group.specification.productSeries,
    productReference: group.specification.productReference,
    neutralPosition: group.specification.neutralPosition,
    showPhaseLabel: group.specification.showPhaseLabel,
    breakerCurve: group.specification.breakerCurve ?? 'C',
    rcdSensitivityMa: group.specification.rcdSensitivityMa,
    rcdType: group.specification.rcdType,
    boardId: group.specification.boardId ?? 'main',
    railId: group.specification.railId ?? 'rail-1',
    notes: group.specification.notes
  }
}

export type OneWireCircuitPresentationOptions = {
  shapes: readonly Shape[]
  circuitKey: string
  stored?: ProjectCircuitSpecification
  clearBreakingCapacity?: boolean
  clearCableFireClass?: boolean
  groupSpecification?: CircuitSpecification
  profile?: ElectricalProjectProfile
}

export type OneWireCircuitPresentationResult = {
  shapes: Shape[]
  changed: boolean
}

export const applyOneWireCircuitPresentation = ({
  shapes,
  circuitKey,
  stored = {},
  clearBreakingCapacity,
  clearCableFireClass,
  groupSpecification,
  profile
}: OneWireCircuitPresentationOptions): OneWireCircuitPresentationResult => {
  const breaker = shapes.find((shape): shape is SymbolShape =>
    shape.kind === 'symbol' && circuitKeyForShape(shape) === circuitKey &&
    /automaat|breaker|protection devices/i.test(`${shape.name} ${shape.path}`))
  const baseline = groupSpecification ?? (breaker ? effectiveStandaloneCircuitElectrical(breaker, {}, profile) : undefined)
  const defaults = circuitDefaults(stored.circuitType ?? baseline?.circuitType)
  const cableConductors = stored.cableConductors ?? baseline?.cableConductors ?? defaults.cableConductors
  const specification = {
    breakerCurrentA: stored.breakerCurrentA ?? baseline?.breakerCurrentA ?? defaults.breakerCurrentA,
    breakingCapacityA: clearBreakingCapacity ? undefined : stored.breakingCapacityA ?? baseline?.breakingCapacityA,
    cableSectionMm2: stored.cableSectionMm2 ?? baseline?.cableSectionMm2 ?? defaults.cableSectionMm2,
    cableConductors,
    hasProtectiveConductor:
      stored.hasProtectiveConductor ??
      baseline?.hasProtectiveConductor ??
      defaultHasProtectiveConductor(cableConductors),
    cableFireClass: clearCableFireClass ? undefined : stored.cableFireClass ?? baseline?.cableFireClass,
    cableType: stored.cableType ?? baseline?.cableType ?? defaults.cableType,
    cableInstallation: stored.cableInstallation ?? baseline?.cableInstallation ?? defaults.cableInstallation,
    showCableInstallation: stored.showCableInstallation ?? baseline?.showCableInstallation ?? true,
    poles: stored.poles ?? baseline?.poles ?? defaults.poles,
    phaseConfiguration:
      stored.phaseConfiguration ??
      baseline?.phaseConfiguration ??
      profile?.phaseConfiguration ??
      defaults.phaseConfiguration,
    manufacturer: stored.manufacturer ?? baseline?.manufacturer ?? 'Schneider Electric',
    neutralPosition:
      stored.neutralPosition ??
      baseline?.neutralPosition ??
      neutralPositionForManufacturer(stored.manufacturer ?? baseline?.manufacturer ?? 'Schneider Electric') ??
      'right',
    showPhaseLabel: stored.showPhaseLabel ?? baseline?.showPhaseLabel ?? true,
    breakerCurve: stored.breakerCurve ?? baseline?.breakerCurve ?? defaults.breakerCurve,
    rcdSensitivityMa: stored.rcdSensitivityMa ?? baseline?.rcdSensitivityMa,
    rcdType: stored.rcdType ?? baseline?.rcdType
  }
  const cableInstallation = specification.cableInstallation ?? 'conduit-recessed'
  const cableConnection = shapes.find((shape): shape is LineShape =>
    shape.kind === 'line' && shape.sourceLink?.kind === 'board' && shape.sourceLink.id === circuitKey && shape.connection?.labelOwner === 'circuit')?.connection
  const labels: Record<string, string> = {
    'breaker-poles': `${specification.poles}P`,
    'breaker-current': breakerCurrentLabel(specification.breakerCurrentA, specification.breakerCurve),
    'breaker-phase': shouldShowPhaseLabel(specification.poles, specification.showPhaseLabel)
      ? oneWirePhaseLabelText(specification.phaseConfiguration, specification.neutralPosition, specification.poles)
      : '',
    'cable-section': cableConnection?.name?.trim() ? withCableFireClass(cableConnection.name.trim(), specification.cableFireClass) : oneWireCableLabelText({
      conductors: specification.cableConductors,
      sectionMm2: specification.cableSectionMm2,
      hasProtectiveConductor: specification.hasProtectiveConductor,
      fireClass: specification.cableFireClass,
      cableType: specification.cableType
    }),
    'cable-installation-label': oneWireCableInstallationLabel(cableInstallation)
  }
  let changed = false
  const nextShapes = shapes.map((shape) => {
    const link = shape.sourceLink
    const linkedBoardShape = link?.kind === 'board' && link.id === circuitKey

    if (
      shape.kind === 'symbol' &&
      circuitKeyForShape(shape) === circuitKey &&
      /automaat|breaker|protection devices/i.test(`${shape.name} ${shape.path}`)
    ) {
      const electrical = { ...(shape.electrical ?? { role: 'protection' as const, oneWireEligible: true }), ...specification }
      if (link?.role === 'breaker') {
        if (JSON.stringify(shape.electrical) === JSON.stringify(electrical)) return shape
        changed = true
        return { ...shape, electrical }
      }
      const isResidualBreaker = /residual-current|differential|differentieel|\brcd\b/i.test(
        `${shape.name} ${shape.path}`
      )
      changed = true
      return {
        ...shape,
        electrical,
        symbolTextOverrides: {
          ...(shape.symbolTextOverrides ?? {}),
          poles: `${specification.poles}P`,
          phase: shouldShowPhaseLabel(specification.poles, specification.showPhaseLabel)
            ? oneWirePhaseLabelText(specification.phaseConfiguration, specification.neutralPosition, specification.poles)
            : '',
          'rated-current': isResidualBreaker ? `${specification.breakerCurrentA}A`
            : breakerCurrentLabel(specification.breakerCurrentA, specification.breakerCurve),
          ...(isResidualBreaker
            ? {
                'residual-current': specification.rcdSensitivityMa ? `${specification.rcdSensitivityMa}mA` : '',
                'rcd-type': rcdTypeLabel(specification.rcdType)
              }
            : {})
        }
      }
    }

    if (!linkedBoardShape) return shape
    if (shape.kind === 'line' && (shape.connection?.kind === 'cable' ||
      (shape.connection?.kind === 'wire' && shape.connection.labelOwner === 'circuit'))) {
      changed = true
      return { ...shape, connection: { ...shape.connection, conductors: specification.cableConductors,
        sectionMm2: specification.cableSectionMm2, fireClass: specification.cableFireClass, cableType: specification.cableType,
        hasProtectiveConductor: specification.hasProtectiveConductor } }
    }
    if (shape.kind === 'text' && link.role && labels[link.role] !== undefined) {
      const text = labels[link.role]
      const hidden = link.role === 'cable-installation-label' || (link.role === 'cable-section' && cableConnection?.showLabel === false)
      if (shape.text === text && Boolean(shape.hidden) === hidden) return shape
      changed = true
      return { ...shape, text, ...(link.role === 'cable-installation-label' || link.role === 'cable-section' ? { hidden } : {}) }
    }
    if (shape.kind === 'symbol' && link.role === 'cable-installation') {
      const path = oneWireCableInstallationPath(cableInstallation)
      const name = `Cable ${cableInstallation}`
      const hidden = !specification.showCableInstallation
      const scale = oneWireSymbolScaleFor(path) ?? 1.35
      const strokeWidth = oneWireSymbolStrokeWidthFor(path, scale)
      if (
        shape.path === path &&
        shape.name === name &&
        shape.scale === scale &&
        shape.strokeWidth === strokeWidth &&
        Boolean(shape.hidden) === hidden
      )
        return shape
      changed = true
      const previousNode = oneWireSymbolNodeInfo(shape.path, shape.scale)?.offset
      const nextNode = oneWireSymbolNodeInfo(path, scale)?.offset
      const position =
        previousNode && nextNode
          ? { x: shape.position.x + previousNode.x - nextNode.x, y: shape.position.y + previousNode.y - nextNode.y }
          : shape.position
      return { ...shape, path, name, scale, strokeWidth, hidden, position }
    }
    return shape
  })

  const spaced = spaceOneWireCircuitAnnotations(nextShapes, circuitKey)
  return { shapes: spaced.shapes, changed: changed || spaced.changed }
}
