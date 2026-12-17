import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBatteryDatasheet } from '../src/editor/battery-datasheet.ts'

test('matches usable energy and combined power to the correct battery model', () => {
  const parsed = parseBatteryDatasheet(`HUAWEI
Technical specifications LUNA2000-7-S1 LUNA2000-14-S1 LUNA2000-21-S1
Battery module energy 6.9 kWh
Battery usable energy 6,9 kWh 13,8 kWh 20,7 kWh
Max. charge & discharge power 3.5 kW 7 kW 10.5 kW
Peak output power 12 kW (10 s)
Nominal voltage 600V`)
  assert.deepEqual(parsed.batteries[1], { manufacturer: 'Huawei', model: 'LUNA2000-14-S1',
    capacityKWh: 13.8, chargeKW: 7, dischargeKW: 7, nominalVoltageV: 600 })
})

test('converts Dutch ratings and ignores peak power and voltage ranges', () => {
  const parsed = parseBatteryDatasheet(`Merk: Test
Model: B10
Bruikbare capaciteit 10000 Wh
Maximaal laadvermogen 4.500 W
Maximaal ontlaadvermogen 5,2 kW
Piekvermogen 9 kW
Nominale spanning 350-500 V`)
  assert.deepEqual(parsed.batteries, [{ manufacturer: 'Test', model: 'B10', capacityKWh: 10, chargeKW: 4.5, dischargeKW: 5.2 }])
  assert.ok(parsed.warnings.some(w => w.includes('spanning')))
})

test('does not silently assign a partial row or conflicting voltage ratings', () => {
  const parsed = parseBatteryDatasheet(`Model B5 B10
Capacity 5kWh 10kWh
Maximum charge power 4 kW
Nominal voltage 350 V
Nominal voltage 600 V`)
  assert.deepEqual(parsed.batteries, [{ model: 'B5', capacityKWh: 5 }, { model: 'B10', capacityKWh: 10 }])
  assert.deepEqual(parseBatteryDatasheet('unreadable').batteries, [])
})
