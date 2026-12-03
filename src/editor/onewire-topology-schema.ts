import type { OneWireTopologyPlan } from '../types.js'
import { isRcdType } from './model/electrical.js'

const cableSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['conductors', 'sectionMm2', 'cableType'],
  properties: {
    conductors: { type: 'integer', minimum: 1, maximum: 12 },
    sectionMm2: { type: 'number', exclusiveMinimum: 0, maximum: 500 },
    fireClass: { type: 'string', maxLength: 80 },
    cableType: { enum: ['VOB', 'XVB', 'XVB-Cca', 'XGB', 'XGB-Cca', 'EXVB', 'other'] }
  }
} as const

export const ONE_WIRE_TOPOLOGY_SCHEMA = {
  $id: 'https://cadle.be/schemas/onewire-topology.v1.json',
  type: 'object',
  additionalProperties: false,
  required: ['version', 'residualBreaker', 'solar', 'consumers'],
  properties: {
    version: { const: 1 },
    incomingCable: cableSchema,
    meterCable: cableSchema,
    solarCable: cableSchema,
    mainSwitch: {
      type: 'object',
      additionalProperties: false,
      required: ['ratedCurrentA'],
      properties: {
        ratedCurrentA: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
        manufacturer: { type: 'string', minLength: 1, maxLength: 120 },
        neutralPosition: { enum: ['left', 'right'] }
      }
    },
    mainDifferential: {
      type: 'object',
      additionalProperties: false,
      required: ['ratedCurrentA', 'sensitivityMa'],
      properties: {
        rcdType: { enum: ['AC', 'A', 'F', 'B', 'other'] },
        ratedCurrentA: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
        sensitivityMa: { type: 'number', exclusiveMinimum: 0, maximum: 3000 },
        railId: { type: 'string', minLength: 1 },
        manufacturer: { type: 'string', minLength: 1, maxLength: 120 },
        neutralPosition: { enum: ['left', 'right'] }
      }
    },
    residualBreaker: { type: 'boolean' },
    residualBreakerRatedCurrentA: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
    mainSwitchPoles: { type: 'integer', minimum: 1, maximum: 4 },
    mainDifferentialPoles: { type: 'integer', minimum: 1, maximum: 4 },
    residualBreakerPoles: { type: 'integer', minimum: 1, maximum: 4 },
    residualBreakerManufacturer: { type: 'string', minLength: 1, maxLength: 120 },
    residualBreakerNeutralPosition: { enum: ['left', 'right'] },
    gridProtectionCurrentA: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
    solar: { type: 'boolean' },
    solarBreakerRatedCurrentA: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
    solarBreakerPoles: { type: 'integer', minimum: 1, maximum: 4 },
    solarBreakerRailId: { type: 'string', minLength: 1 },
    solarBreakerManufacturer: { type: 'string', minLength: 1, maxLength: 120 },
    solarBreakerNeutralPosition: { enum: ['left', 'right'] },
    consumers: { type: 'boolean' },
    solarPlacement: { enum: ['parallel-after-main-differential'] },
    additionalDifferentials: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['count', 'sensitivityMa', 'purpose'],
        properties: {
          count: { type: 'integer', minimum: 1, maximum: 12 },
          rcdType: { enum: ['AC', 'A', 'F', 'B', 'other'] },
          boardId: { type: 'string', minLength: 1, maxLength: 120 },
          railId: { type: 'string', minLength: 1, maxLength: 120 },
          sensitivityMa: { type: 'number', exclusiveMinimum: 0, maximum: 3000 },
          poles: { type: 'integer', minimum: 1, maximum: 4 },
          ratedCurrentA: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
          manufacturer: { type: 'string', minLength: 1, maxLength: 120 },
          neutralPosition: { enum: ['left', 'right'] },
          purpose: { enum: ['consumers', 'ev', 'other'] }
        }
      }
    }
  }
} as const

export type OneWireTopologyValidation = {
  valid: boolean
  value?: OneWireTopologyPlan
  errors: string[]
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

export const validateOneWireTopology = (input: unknown): OneWireTopologyValidation => {
  const value = record(input)
  const errors: string[] = []
  if (!value) return { valid: false, errors: ['Topologie moet een JSON-object zijn.'] }
  const allowedKeys = new Set([
    'version',
    'incomingCable',
    'meterCable',
    'solarCable',
    'mainSwitch',
    'mainDifferential',
    'residualBreaker',
    'residualBreakerRatedCurrentA',
    'mainSwitchPoles',
    'mainDifferentialPoles',
    'residualBreakerPoles',
    'residualBreakerManufacturer',
    'residualBreakerNeutralPosition',
    'gridProtectionCurrentA',
    'solar',
    'solarBreakerRatedCurrentA',
    'solarBreakerPoles',
    'solarBreakerRailId',
    'solarBreakerManufacturer',
    'solarBreakerNeutralPosition',
    'consumers',
    'solarPlacement',
    'additionalDifferentials'
  ])
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) errors.push(`Onbekend topologieveld: ${key}.`)
  }
  if (value.version !== 1) errors.push('Topologieversie moet 1 zijn.')
  for (const key of ['residualBreaker', 'solar', 'consumers'] as const) {
    if (typeof value[key] !== 'boolean') errors.push(`${key} moet boolean zijn.`)
  }
  if (
    value.residualBreakerRatedCurrentA !== undefined &&
    (typeof value.residualBreakerRatedCurrentA !== 'number' ||
      !Number.isFinite(value.residualBreakerRatedCurrentA) ||
      value.residualBreakerRatedCurrentA <= 0)
  ) {
    errors.push('residualBreakerRatedCurrentA moet positief zijn.')
  }
  for (const key of ['gridProtectionCurrentA', 'solarBreakerRatedCurrentA'] as const) {
    if (
      value[key] !== undefined &&
      (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] <= 0)
    ) {
      errors.push(`${key} moet positief zijn.`)
    }
    for (const key of ['mainSwitchPoles', 'mainDifferentialPoles', 'residualBreakerPoles', 'solarBreakerPoles'] as const) {
      if (value[key] !== undefined && (!Number.isInteger(value[key]) || Number(value[key]) < 1 || Number(value[key]) > 4)) {
        errors.push(`${key} moet een geheel getal van 1 tot en met 4 zijn.`)
      }
    }
  }
  for (const key of ['residualBreakerManufacturer', 'solarBreakerManufacturer', 'solarBreakerRailId'] as const) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || !value[key].trim())) {
      errors.push(`${key} moet tekst zijn.`)
    }
  }
  for (const key of ['residualBreakerNeutralPosition', 'solarBreakerNeutralPosition'] as const) {
    if (value[key] !== undefined && value[key] !== 'left' && value[key] !== 'right') {
      errors.push(`${key} is ongeldig.`)
    }
  }

  for (const field of ['incomingCable', 'meterCable', 'solarCable'] as const) {
    const cable = value[field] === undefined ? null : record(value[field])
    if (value[field] !== undefined && !cable) errors.push(`${field} moet een object zijn.`)
    if (cable) {
      for (const key of Object.keys(cable)) {
        if (!['conductors', 'sectionMm2', 'cableType', 'fireClass'].includes(key)) {
          errors.push(`Onbekend ${field}-veld: ${key}.`)
        }
      }
      if (cable.fireClass !== undefined && (typeof cable.fireClass !== 'string' || cable.fireClass.length > 80)) {
        errors.push(`${field}.fireClass moet tekst zijn van maximaal 80 tekens.`)
      }
      if (!Number.isInteger(cable.conductors) || Number(cable.conductors) < 1) {
        errors.push(`${field}.conductors moet een positief geheel getal zijn.`)
      }
      if (typeof cable.sectionMm2 !== 'number' || !Number.isFinite(cable.sectionMm2) || cable.sectionMm2 <= 0) {
        errors.push(`${field}.sectionMm2 moet een positief getal zijn.`)
      }
      if (!['VOB', 'XVB', 'XVB-Cca', 'XGB', 'XGB-Cca', 'EXVB', 'other'].includes(String(cable.cableType))) {
        errors.push(`${field}.cableType is ongeldig.`)
      }
    }
  }

  const mainSwitch = value.mainSwitch === undefined ? null : record(value.mainSwitch)
  if (value.mainSwitch !== undefined && !mainSwitch) errors.push('mainSwitch moet een object zijn.')
  if (mainSwitch) {
    for (const key of Object.keys(mainSwitch)) {
      if (!['ratedCurrentA', 'manufacturer', 'neutralPosition'].includes(key)) {
        errors.push(`Onbekend mainSwitch-veld: ${key}.`)
      }
    }
    if (
      typeof mainSwitch.ratedCurrentA !== 'number' ||
      !Number.isFinite(mainSwitch.ratedCurrentA) ||
      mainSwitch.ratedCurrentA <= 0
    ) {
      errors.push('mainSwitch.ratedCurrentA moet positief zijn.')
    }
    if (
      mainSwitch.manufacturer !== undefined &&
      (typeof mainSwitch.manufacturer !== 'string' || !mainSwitch.manufacturer.trim())
    )
      errors.push('mainSwitch.manufacturer moet tekst zijn.')
    if (
      mainSwitch.neutralPosition !== undefined &&
      mainSwitch.neutralPosition !== 'left' &&
      mainSwitch.neutralPosition !== 'right'
    ) {
      errors.push('mainSwitch.neutralPosition is ongeldig.')
    }
  }

  const differential = value.mainDifferential === undefined ? null : record(value.mainDifferential)
  if (value.mainDifferential !== undefined && !differential) errors.push('mainDifferential moet een object zijn.')
  if (differential) {
    for (const key of Object.keys(differential)) {
      if (!['ratedCurrentA', 'sensitivityMa', 'manufacturer', 'neutralPosition', 'rcdType', 'railId'].includes(key)) {
        errors.push(`Onbekend mainDifferential-veld: ${key}.`)
      }
    }
    if (
      typeof differential.ratedCurrentA !== 'number' ||
      !Number.isFinite(differential.ratedCurrentA) ||
      differential.ratedCurrentA <= 0
    ) {
      errors.push('mainDifferential.ratedCurrentA moet positief zijn.')
    }
    if (
      typeof differential.sensitivityMa !== 'number' ||
      !Number.isFinite(differential.sensitivityMa) ||
      differential.sensitivityMa <= 0
    ) {
      errors.push('mainDifferential.sensitivityMa moet positief zijn.')
    }
    if (differential.rcdType !== undefined && !isRcdType(differential.rcdType)) errors.push('mainDifferential.rcdType is ongeldig.')
    if (differential.railId !== undefined && (typeof differential.railId !== 'string' || !differential.railId.trim())) {
      errors.push('mainDifferential.railId moet tekst zijn.')
    }
    if (
      differential.manufacturer !== undefined &&
      (typeof differential.manufacturer !== 'string' || !differential.manufacturer.trim())
    )
      errors.push('mainDifferential.manufacturer moet tekst zijn.')
    if (
      differential.neutralPosition !== undefined &&
      differential.neutralPosition !== 'left' &&
      differential.neutralPosition !== 'right'
    ) {
      errors.push('mainDifferential.neutralPosition is ongeldig.')
    }
  }

  if (value.solarPlacement !== undefined && value.solarPlacement !== 'parallel-after-main-differential') {
    errors.push('solarPlacement is ongeldig.')
  }

  if (value.additionalDifferentials !== undefined) {
    if (!Array.isArray(value.additionalDifferentials)) {
      errors.push('additionalDifferentials moet een array zijn.')
    } else if (value.additionalDifferentials.length > 12) {
      errors.push('additionalDifferentials mag maximaal 12 groepen bevatten.')
    } else {
      const totalCount = value.additionalDifferentials.reduce((sum, input) => {
        const differential = record(input)
        return sum + (differential && Number.isInteger(differential.count) ? Number(differential.count) : 0)
      }, 0)
      if (totalCount > 12) errors.push('additionalDifferentials mag samen maximaal 12 toestellen bevatten.')
      value.additionalDifferentials.forEach((input, index) => {
        const differential = record(input)
        const prefix = `additionalDifferentials[${index}]`
        if (!differential) {
          errors.push(`${prefix} moet een object zijn.`)
          return
        }
        for (const key of Object.keys(differential)) {
          if (
            ![
              'count',
              'boardId',
              'railId',
              'sensitivityMa',
              'poles',
              'rcdType',
              'ratedCurrentA',
              'manufacturer',
              'neutralPosition',
              'purpose'
            ].includes(key)
          ) {
            errors.push(`Onbekend ${prefix}-veld: ${key}.`)
          }
        }
        if (
          !Number.isInteger(differential.count) ||
          Number(differential.count) < 1 ||
          Number(differential.count) > 12
        ) {
          errors.push(`${prefix}.count moet een geheel getal van 1 tot en met 12 zijn.`)
        }
        if (
          differential.railId !== undefined &&
          (typeof differential.railId !== 'string' || !differential.railId.trim())
        ) {
          errors.push(`${prefix}.railId moet tekst zijn.`)
        }
        if (
          differential.boardId !== undefined &&
          (typeof differential.boardId !== 'string' || !differential.boardId.trim())
        ) {
          errors.push(`${prefix}.boardId moet tekst zijn.`)
        }
        if ((differential.boardId !== undefined || differential.railId !== undefined) && differential.count !== 1) {
          errors.push(`${prefix}.count moet 1 zijn wanneer een bestemming is ingesteld.`)
        }
        if (
          typeof differential.sensitivityMa !== 'number' ||
          !Number.isFinite(differential.sensitivityMa) ||
          differential.sensitivityMa <= 0
        ) {
          errors.push(`${prefix}.sensitivityMa moet positief zijn.`)
        }
        if (differential.poles !== undefined && (!Number.isInteger(differential.poles) || Number(differential.poles) < 1 || Number(differential.poles) > 4)) {
          errors.push(`${prefix}.poles moet een geheel getal van 1 tot en met 4 zijn.`)
        }
        if (differential.rcdType !== undefined && !isRcdType(differential.rcdType)) errors.push(`${prefix}.rcdType is ongeldig.`)
        if (
          differential.ratedCurrentA !== undefined &&
          (typeof differential.ratedCurrentA !== 'number' ||
            !Number.isFinite(differential.ratedCurrentA) ||
            differential.ratedCurrentA <= 0)
        ) {
          errors.push(`${prefix}.ratedCurrentA moet positief zijn.`)
        }
        if (
          differential.manufacturer !== undefined &&
          (typeof differential.manufacturer !== 'string' || !differential.manufacturer.trim())
        )
          errors.push(`${prefix}.manufacturer moet tekst zijn.`)
        if (
          differential.neutralPosition !== undefined &&
          differential.neutralPosition !== 'left' &&
          differential.neutralPosition !== 'right'
        ) {
          errors.push(`${prefix}.neutralPosition is ongeldig.`)
        }
        if (!['consumers', 'ev', 'other'].includes(String(differential.purpose))) {
          errors.push(`${prefix}.purpose is ongeldig.`)
        }
      })
    }
  }
  return errors.length ? { valid: false, errors } : { valid: true, value: input as OneWireTopologyPlan, errors }
}
