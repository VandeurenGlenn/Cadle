import { normalizeElectricalProfile, phaseConfigurationForSupply } from '../editor/electrical-profile.js'
import type { ElectricalProjectProfile } from '../types.js'

export class InitialProfileError extends Error {
  constructor(readonly code: 'supply-required' | 'rcd-incomplete') {
    super(code)
  }
}

export const createInitialElectricalProfile = (input: {
  supplyConfiguration: string
  distributor: string
  earthingSystem: string
  boardName: string
  defaultBoardName: string
  mainRcdCurrentA: number
  mainRcdSensitivityMa: number
  mainRcdPoles: number
  mainRcdType: string
}): ElectricalProjectProfile | undefined => {
  const { supplyConfiguration, distributor, earthingSystem, boardName, defaultBoardName,
    mainRcdCurrentA, mainRcdSensitivityMa, mainRcdPoles, mainRcdType } = input
  const hasRcd = !!(mainRcdCurrentA || mainRcdSensitivityMa || mainRcdPoles || mainRcdType)
  if (supplyConfiguration !== '1x230V+N' && supplyConfiguration !== '3x230V' && supplyConfiguration !== '3x400V+N') {
    if (distributor || boardName || hasRcd || (earthingSystem && earthingSystem !== 'unknown')) {
      throw new InitialProfileError('supply-required')
    }
    return undefined
  }

  const rcdType = mainRcdType === 'AC' || mainRcdType === 'A' || mainRcdType === 'F' || mainRcdType === 'B' || mainRcdType === 'other'
    ? mainRcdType : undefined
  if (hasRcd && !(Number.isFinite(mainRcdCurrentA) && mainRcdCurrentA > 0 &&
    Number.isFinite(mainRcdSensitivityMa) && mainRcdSensitivityMa > 0 &&
    Number.isInteger(mainRcdPoles) && mainRcdPoles >= 2 && mainRcdPoles <= 4 && rcdType)) {
    throw new InitialProfileError('rcd-incomplete')
  }

  return normalizeElectricalProfile({
    standard: 'AREI',
    edition: 'Book 1 (current edition)',
    distributor,
    supplyConfiguration,
    supplyVoltageV: supplyConfiguration === '3x400V+N' ? 400 : 230,
    phaseConfiguration: phaseConfigurationForSupply(supplyConfiguration),
    earthingSystem: earthingSystem === 'TT' || earthingSystem === 'TN' || earthingSystem === 'IT' ? earthingSystem : 'unknown',
    defaultPoles: supplyConfiguration === '3x400V+N' ? 4 : supplyConfiguration === '3x230V' ? 3 : 2,
    boards: [{
      id: 'main',
      name: boardName || defaultBoardName,
      rails: [{ id: 'rail-1', name: 'Rail 1' }],
      mainDifferential: hasRcd ? {
        id: 'main-rcd', ratedCurrentA: mainRcdCurrentA, sensitivityMa: mainRcdSensitivityMa, poles: mainRcdPoles, type: rcdType
      } : undefined
    }]
  })
}
