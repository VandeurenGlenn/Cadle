import test from 'node:test'
import assert from 'node:assert/strict'
import { createInitialElectricalProfile, InitialProfileError } from '../src/fields/initial-electrical-profile.ts'

const empty = {
  supplyConfiguration: '', distributor: '', earthingSystem: 'unknown', boardName: '',
  defaultBoardName: 'Hoofdverdeelbord', mainRcdCurrentA: 0, mainRcdSensitivityMa: 0, mainRcdPoles: 0, mainRcdType: ''
}
test('starting with just a project name does not assert an electrical profile', () => {
  assert.equal(createInitialElectricalProfile(empty), undefined)
})
test('known supply does not create an unconfirmed main differential or earthing system', () => {
  const profile = createInitialElectricalProfile({ ...empty, supplyConfiguration: '3x230V' })!
  assert.equal(profile.supplyVoltageV, 230)
  assert.equal(profile.defaultPoles, 3)
  assert.equal(profile.earthingSystem, 'unknown')
  assert.equal(profile.boards![0].mainDifferential, undefined)
})
test('partial protection data and missing grid confirmation are explicitly rejected', () => {
  assert.throws(() => createInitialElectricalProfile({ ...empty, mainRcdCurrentA: 40 }),
    (error: unknown) => error instanceof InitialProfileError && error.code === 'supply-required')
  assert.throws(() => createInitialElectricalProfile({ ...empty, supplyConfiguration: '1x230V+N', mainRcdCurrentA: 40 }),
    (error: unknown) => error instanceof InitialProfileError && error.code === 'rcd-incomplete')
})
test('explicitly supplied protection and installation values survive onboarding', () => {
  const profile = createInitialElectricalProfile({
    ...empty, supplyConfiguration: '3x400V+N', earthingSystem: 'TT', boardName: 'Kast gelijkvloers',
    mainRcdCurrentA: 63, mainRcdSensitivityMa: 300, mainRcdPoles: 4, mainRcdType: 'A'
  })!
  assert.equal(profile.supplyVoltageV, 400)
  assert.equal(profile.boards![0].name, 'Kast gelijkvloers')
  assert.deepEqual(profile.boards![0].mainDifferential, {
    id: 'main-rcd', ratedCurrentA: 63, sensitivityMa: 300, poles: 4, type: 'A'
  })
})
