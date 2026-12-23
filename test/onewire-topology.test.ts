import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { buildOneWireTopology } from '../src/editor/layout/onewire-topology.ts'
import { oneWireSymbolScaleFor, oneWireSymbolTerminalInfo } from '../src/editor/layout/onewire-symbol-nodes.ts'
import { oneWireLayoutBounds } from '../src/editor/layout/onewire-connections.ts'
import { protectionAnnotationLayout, protectionDescriptionLayout } from '../src/editor/layout/protection-label-layout.ts'
import { connectionLabel } from '../src/editor/model/electrical-connection.ts'
import {
  energyScenarioOpacityValues,
  oneWireEnergyFlowSegment,
  oneWireEnergyFlowSegments
} from '../src/editor/onewire-energy-flow.ts'

const ids = () => {
  let id = 0
  return () => `topology-${++id}`
}

test('keeps grid import and PV generation in exclusive animation phases', () => {
  const grid = energyScenarioOpacityValues('default').split(';').map(Number)
  const generator = energyScenarioOpacityValues('generator').split(';').map(Number)
  assert.equal(grid.length, generator.length)
  assert.ok(grid.some((value) => value > 0))
  assert.ok(generator.some((value) => value > 0))
  assert.ok(grid.every((value, index) => value === 0 || generator[index] === 0))
})

test('draws the solar branch beside the residual-breaker path after the main differential', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      incomingCable: { conductors: 4, sectionMm2: 10, cableType: 'EXVB' },
      meterCable: { conductors: 4, sectionMm2: 16, cableType: 'XVB' },
      mainSwitch: { ratedCurrentA: 25 },
      mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 },
      residualBreaker: true,
      solar: true,
      consumers: true,
      solarPlacement: 'parallel-after-main-differential',
      additionalDifferentials: [
        { count: 2, sensitivityMa: 30, purpose: 'consumers' },
        { count: 1, sensitivityMa: 30, purpose: 'ev' }
      ]
    },
    {
      start: { x: 80, y: 700 },
      end: { x: 920, y: 700 }
    },
    ids(),
    {
      ev: {
        bindingId: 'U',
        name: 'Elektrische wagen EV',
        path: 'symbols/Consumption appliances/Elektrische wagen EV.svg',
        scale: 2
      }
    }
  )

  const roles = new Set(shapes.map((shape) => shape.sourceLink?.role))
  assert.ok(roles.has('meter'))
  assert.ok(roles.has('main-switch'))
  assert.ok(roles.has('main-switch-to-meter'))
  assert.equal(roles.has('main-switch-title'), false)
  assert.ok(roles.has('main-differential'))
  assert.ok(roles.has('grid-incoming'))
  assert.ok(roles.has('earth'))
  assert.equal(roles.has('earth-rail'), false)
  assert.equal(roles.has('earth-drop'), false)
  assert.equal(roles.has('earth-label'), false)
  assert.equal(roles.has('solar-label'), false)
  assert.ok(roles.has('secondary-busbar'))
  assert.ok(roles.has('residual-breaker'))
  assert.ok(roles.has('solar-branch'))
  assert.equal(roles.has('solar-meter'), false)
  assert.ok(roles.has('solar-inverter'))
  assert.ok(roles.has('solar-breaker'))
  assert.ok(roles.has('solar-panels'))
  const dc = shapes.find(s => s.sourceLink?.role === 'solar-inverter-to-panels')
  assert.ok(dc?.kind === 'line' && dc.connection?.solarDc)
  assert.equal(dc.connection.cableType, undefined)
  assert.equal(dc.connection.conductors, undefined)
  assert.equal(dc.connection.sectionMm2, undefined)
  assert.ok(roles.has('solar-cable-label'))
  assert.ok(roles.has('residual-to-rail'))
  assert.ok(roles.has('residual-outgoing'))
  assert.ok(roles.has('additional-differential-consumers-1'))
  assert.ok(roles.has('additional-differential-ev-2'))
  assert.ok(roles.has('additional-differential-consumers-3'))
  const differentialWire = shapes.find((shape) =>
    shape.kind === 'line' && shape.sourceLink?.role === 'additional-differential-consumers-1-outgoing')
  assert.equal(differentialWire?.kind === 'line' && differentialWire.connection
    ? connectionLabel(differentialWire.connection) : '', '3G2.5 mm² VOB')
  assert.ok(roles.has('ev-load'))
  assert.ok(shapes.some(shape => shape.kind === 'symbol' && shape.sourceLink?.role === 'ev-load' &&
    shape.path === 'symbols/Electrical devices/Laadpaal EV.svg'))
  assert.ok(shapes.every((shape) => shape.groupId?.startsWith('onewire-topology-')))
  assert.ok(shapes.every((shape) => shape.generationKey?.startsWith('board:main:topology:v37:')))
  for (const shape of shapes) {
    if (shape.kind === 'line') {
      assert.equal(shape.strokeWidth, shape.sourceLink?.role === 'secondary-busbar' ? 4 : 2)
      assert.equal(shape.stroke, '#000000')
    } else if (shape.kind === 'symbol') {
      const source = readFileSync(new URL(`../www/${shape.path}`, import.meta.url), 'utf8')
      const viewBox = source.match(/viewBox="([^"]+)"/)![1].split(/\s+/).map(Number)
      const physicalPen = shape.strokeWidth! * 24 * shape.scale / Math.max(viewBox[2], viewBox[3])
      assert.ok(Math.abs(physicalPen - 2) < 1e-8, `${shape.name}: ${physicalPen}`)
    }
  }
  assert.ok(shapes.some((shape) => shape.kind === 'text' && shape.text === '4x10 mm² EXVB'))
  assert.ok(shapes.some((shape) => shape.kind === 'symbol' && shape.symbolTextOverrides?.description === 'remautomaat'))
  assert.ok(shapes.some((shape) => shape.kind === 'symbol' && shape.symbolTextOverrides?.description === 'Hoofdautomaat'))
  assert.equal(shapes.some((shape) =>
    shape.sourceLink?.role === 'secondary-busbar-protection-label' ||
    shape.sourceLink?.role === 'secondary-busbar-capacity-detail'
  ), false)
  assert.ok(shapes.some((shape) => shape.kind === 'text' && shape.text === 'EV · U'))
  for (const deviceRole of ['main-switch', 'residual-breaker']) {
    const device = shapes.find((shape) => shape.sourceLink?.role === deviceRole)!
    assert.ok(device.kind === 'symbol')
    const title = protectionDescriptionLayout(device)!
    const terminals = oneWireSymbolTerminalInfo(device.path, device.scale)!
    const axisX = device.position.x + terminals.bottom!.x
    const box = protectionAnnotationLayout(device)!.capacity!
    assert.equal(box.x, axisX + 10)
    assert.ok(box.height > box.width && title.x > box.x + box.width)
    const centerY = device.position.y + (terminals.top!.y + terminals.bottom!.y) / 2
    assert.equal(title.y, centerY + 8)
  }

  const busY = 700
  const meter = shapes.find((shape) => shape.sourceLink?.role === 'meter')
  const solar = shapes.find((shape) => shape.sourceLink?.role === 'solar-inverter')
  const solarPanels = shapes.find((shape) => shape.sourceLink?.role === 'solar-panels')
  const additional = shapes.find((shape) => shape.sourceLink?.role === 'additional-differential-consumers-1')
  assert.ok(meter?.kind === 'symbol' && meter.position.y > busY)
  assert.equal(meter.scale * 24 / 8, 8)
  const incomingCable = shapes.find((shape) => shape.sourceLink?.role === 'incoming-cable-label')!
  const mainDevice = shapes.find((shape) => shape.sourceLink?.role === 'main-differential')!
  assert.ok(incomingCable.kind === 'text' && mainDevice.kind === 'symbol')
  const mainTitle = protectionDescriptionLayout(mainDevice)!
  const mainTerminals = oneWireSymbolTerminalInfo(mainDevice.path, mainDevice.scale)!
  const mainAxis = mainDevice.position.x + mainTerminals.bottom!.x
  assert.equal(mainDevice.symbolTextOverrides?.description, 'Hoofddiff.')
  assert.equal(mainTitle.x, mainAxis + 10)
  assert.equal(incomingCable.position.x, mainAxis + 24)
  const gridBreaker = shapes.find((shape) => shape.sourceLink?.role === 'main-switch')!
  const gridFeeder = shapes.find((shape) => shape.sourceLink?.role === 'grid-incoming')!
  const meterFeed = shapes.find((shape) => shape.sourceLink?.role === 'incoming')!
  assert.ok(gridBreaker.kind === 'symbol' && gridFeeder.kind === 'line' && meterFeed.kind === 'line')
  assert.equal(gridFeeder.connection?.kind, 'cable')
  assert.equal(gridFeeder.connection?.cableType, 'EXVB')
  assert.equal(gridFeeder.connection?.labelOwner, 'topology')
  assert.deepEqual(meterFeed.connection, { kind: 'cable', conductors: 4, sectionMm2: 16, cableType: 'XVB',
    labelOwner: 'meter', showLabel: true })
  const meterCaption = shapes.find((shape) => shape.sourceLink?.role === 'meter-cable-label')!
  assert.ok(meterCaption.kind === 'text' && meterCaption.text === '4x16 mm² XVB')
  assert.ok(incomingCable.position.y > gridFeeder.start.y)
  assert.equal(gridFeeder.end.y - incomingCable.position.y, 24)
  assert.equal(incomingCable.position.y,
    Math.max(gridFeeder.start.y + 40, protectionDescriptionLayout(gridBreaker)!.y + 60))
  assert.equal(incomingCable.rotation ?? 0, 0)
  assert.equal(incomingCable.fontWeight, 400)
  const meterTopY = meter.position.y + oneWireSymbolTerminalInfo(meter.path, meter.scale)!.top!.y
  const meterCaptionBounds = oneWireLayoutBounds(meterCaption)
  assert.ok(meterCaptionBounds.y > mainTitle.y)
  assert.ok(meterCaptionBounds.y + meterCaptionBounds.height < meterTopY)
  assert.equal(shapes.some((shape) => shape.sourceLink?.role === 'solar-meter'), false)
  assert.ok(solar?.kind === 'symbol' && solar.position.y < busY)
  assert.ok(solarPanels?.kind === 'symbol')
  assert.equal(solarPanels.scale, oneWireSymbolScaleFor(solarPanels.path)! * 2)
  assert.ok(additional?.kind === 'symbol' && additional.position.y < busY)

  const terminal = (role: string, end: 'top' | 'bottom') => {
    const shape = shapes.find((item) => item.sourceLink?.role === role)
    assert.ok(shape?.kind === 'symbol')
    const offset = oneWireSymbolTerminalInfo(shape.path, shape.scale)?.[end]
    assert.ok(offset)
    return { x: shape.position.x + offset.x, y: shape.position.y + offset.y }
  }
  const topologyLine = (role: string) => {
    const shape = shapes.find((item) => item.sourceLink?.role === role)
    assert.ok(shape?.kind === 'line')
    return shape
  }

  const connections: Array<[string, 'start' | 'end', string, 'top' | 'bottom']> = [
    ['main-to-rail', 'start', 'main-differential', 'top'],
    ['incoming', 'start', 'meter', 'top'],
    ['incoming', 'end', 'main-differential', 'bottom'],
    ['main-switch-to-meter', 'start', 'meter', 'bottom'],
    ['main-switch-to-meter', 'end', 'main-switch', 'top'],
    ['grid-incoming', 'start', 'main-switch', 'bottom'],
    ['residual-to-rail', 'end', 'residual-breaker', 'bottom'],
    ['residual-outgoing', 'start', 'residual-breaker', 'top'],
    ['solar-branch', 'end', 'solar-breaker', 'bottom'],
    ['solar-breaker-to-inverter', 'start', 'solar-breaker', 'top'],
    ['solar-breaker-to-inverter', 'end', 'solar-inverter', 'bottom'],
    ['solar-inverter-to-panels', 'start', 'solar-inverter', 'top'],
    ['solar-inverter-to-panels', 'end', 'solar-panels', 'bottom'],
    ['additional-differential-ev-2-outgoing', 'end', 'ev-load', 'bottom']
  ]
  for (const [lineRole, endpoint, symbolRole, terminalName] of connections) {
    const actual = topologyLine(lineRole)[endpoint]
    const expected = terminal(symbolRole, terminalName)
    assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-9, lineRole)
  }

  const earth = shapes.find((shape) => shape.sourceLink?.role === 'earth')
  const main = shapes.find((shape) => shape.sourceLink?.role === 'main-differential')
  const mainSwitch = shapes.find((shape) => shape.sourceLink?.role === 'main-switch')
  const mainLabel = shapes.find((shape) => shape.sourceLink?.role === 'main-differential-label')
  assert.ok(earth?.kind === 'symbol' && main?.kind === 'symbol' && earth.position.x < main.position.x)
  assert.equal(earth.path, 'symbols/Protection devices/Main earthing connection.svg')
  assert.deepEqual(terminal('earth', 'top'), { x: 80 + (920 - 80) * 0.06, y: 700 })
  assert.equal(earth.scale * 24 / 8, 16)
  assert.ok(mainSwitch?.kind === 'symbol')
  assert.ok(Math.abs(mainSwitch.scale * 24 / 8 - 16) < 1e-6)
  assert.equal(mainSwitch.electrical?.breakerCurrentA, 25)
  assert.equal(mainSwitch.symbolTextOverrides?.['rated-current'], '25A')
  assert.equal(mainLabel, undefined)
  assert.ok(main?.kind === 'symbol')
  assert.ok(Math.abs(main.scale * 24 * 29.8893 / 38.5625 / 8 - 16) < 1e-6)
  assert.equal(main.electrical?.breakerCurrentA, 40)
  assert.equal(main.electrical?.rcdSensitivityMa, 300)
  assert.equal(main.electrical?.manufacturer, 'Schneider Electric')
  assert.equal(main.electrical?.neutralPosition, 'left')
  assert.equal(main.symbolTextOverrides?.phase, 'N-L1')
  assert.equal(main.symbolTextOverrides?.['rated-current'], '40A')
  assert.equal(main.symbolTextOverrides?.['residual-current'], '300mA')

  const residualBreaker = shapes.find((shape) => shape.sourceLink?.role === 'residual-breaker')
  const additionalDifferential = shapes.find(
    (shape) => shape.sourceLink?.role === 'additional-differential-consumers-1'
  )
  assert.ok(residualBreaker?.kind === 'symbol' && additionalDifferential?.kind === 'symbol')
  assert.ok(Math.abs(additionalDifferential.scale * 24 * 29.8893 / 38.5625 / 8 - 16) < 1e-6)
  assert.equal(residualBreaker.electrical?.breakerCurrentA, 40)
  assert.ok(Math.abs(residualBreaker.scale * 24 / 8 - 16) < 1e-6)
  assert.equal(residualBreaker.electrical?.breakerCurve, 'C')
  assert.equal(residualBreaker.symbolTextOverrides?.['rated-current'], 'C40A')
  assert.equal(additionalDifferential.electrical?.breakerCurrentA, 40)
  assert.equal(additionalDifferential.electrical?.rcdSensitivityMa, 30)
  assert.equal(additionalDifferential.symbolTextOverrides?.['rated-current'], '40A')
  assert.equal(additionalDifferential.symbolTextOverrides?.['residual-current'], '30mA')

  const solarBreaker = shapes.find((shape) => shape.sourceLink?.role === 'solar-breaker')
  assert.ok(solarBreaker?.kind === 'symbol')
  assert.ok(Math.abs(solarBreaker.scale * 24 / 8 - 16) < 1e-6)
  assert.equal(solarBreaker.electrical?.breakerCurrentA, 20)
  assert.equal(solarBreaker.electrical?.breakerCurve, 'C')
  assert.equal(solarBreaker.symbolTextOverrides?.['rated-current'], 'C20A')

  const gridFlows = oneWireEnergyFlowSegments(topologyLine('grid-incoming'))
  const consumerFlows = oneWireEnergyFlowSegments(topologyLine('additional-differential-consumers-1-outgoing'))
  const consumerFlow = consumerFlows[0] ?? null
  const solarFlow = oneWireEnergyFlowSegment(topologyLine('solar-branch'))
  assert.ok(gridFlows.some((flow) => flow.to.y < flow.from.y))
  assert.ok(gridFlows.some((flow) => flow.to.y > flow.from.y))
  assert.ok(consumerFlow && consumerFlow.to.y < consumerFlow.from.y)
  assert.ok(solarFlow && solarFlow.to.y > solarFlow.from.y)
  assert.equal(consumerFlow?.source, 'default')
  assert.deepEqual(
    consumerFlows.map((flow) => flow.source),
    ['default', 'generator']
  )
  assert.ok(consumerFlows.every((flow) => flow.to.y < flow.from.y))
  assert.equal(solarFlow?.source, 'generator')
  for (const role of ['main-to-rail', 'incoming', 'main-switch-to-meter', 'grid-incoming']) {
    const flows = oneWireEnergyFlowSegments(topologyLine(role))
    assert.equal(flows.length, 2)
    assert.equal(flows.filter((flow) => flow.source === 'generator').length, 1)
    assert.equal(flows.filter((flow) => flow.source === 'default').length, 1)
    assert.deepEqual(flows[0].from, flows[1].to)
    assert.deepEqual(flows[0].to, flows[1].from)
  }
})

test('shows a PV cable placeholder or its supplied designation beside the inverter connection', () => {
  const rail = { start: { x: 80, y: 700 }, end: { x: 920, y: 700 } }
  const missing = buildOneWireTopology(
    { version: 1, residualBreaker: false, solar: true, consumers: false }, rail, ids()
  )
  const missingLabel = missing.find((shape) => shape.sourceLink?.role === 'solar-cable-label')
  const missingConnection = missing.find((shape) => shape.sourceLink?.role === 'solar-breaker-to-inverter')
  assert.equal(missingLabel?.kind === 'text' ? missingLabel.text : undefined, 'PV-kabel AC:\nAREI: ontbreekt\ntype, sectie\naders, plaatsingswijze')
  assert.equal(missingConnection?.kind === 'line' ? missingConnection.connection?.labelOwner : undefined, 'solar')

  const specified = buildOneWireTopology(
    { version: 1, residualBreaker: false, solar: true, consumers: false,
      solarCable: { conductors: 3, sectionMm2: 4, cableType: 'XVB' } }, rail, ids()
  )
  const specifiedLabel = specified.find((shape) => shape.sourceLink?.role === 'solar-cable-label')
  assert.equal(specifiedLabel?.kind === 'text' ? specifiedLabel.text : undefined, 'PV-kabel AC:\n3G4 mm² XVB\nAREI: ontbreekt\nplaatsingswijze')
})

test('uses the 3G4 cable default for a 32 A PV breaker', () => {
  const shapes = buildOneWireTopology(
    { version: 1, residualBreaker: false, solar: true, solarBreakerRatedCurrentA: 32, consumers: false },
    { start: { x: 80, y: 700 }, end: { x: 920, y: 700 } },
    ids()
  )
  const breaker = shapes.find((shape) => shape.sourceLink?.role === 'solar-breaker')
  const label = shapes.find((shape) => shape.sourceLink?.role === 'solar-cable-label')
  assert.equal(breaker?.kind === 'symbol' ? breaker.electrical?.cableSectionMm2 : undefined, 4)
  assert.equal(label?.kind === 'text' ? label.text : undefined, 'PV-kabel AC:\n3G4 mm²\nAREI: ontbreekt\ntype, plaatsingswijze')
})

test('shows the project grid voltage beside the incoming connection', () => {
  const shapes = buildOneWireTopology({
    version: 1, consumers: true, solar: false, residualBreaker: false
  }, { start: { x: 100, y: 700 }, end: { x: 900, y: 700 } }, ids(),
  { gridVoltageLabel: '3x400V+N' })
  const voltage = shapes.find((shape) => shape.sourceLink?.role === 'grid-voltage-label')
  const incoming = shapes.find((shape) => shape.sourceLink?.role === 'grid-incoming')
  assert.ok(voltage?.kind === 'text')
  assert.equal(voltage.text, 'Net: 3x400V+N')
  assert.ok(incoming?.kind === 'line')
  if (incoming?.kind !== 'line') return
  assert.ok(incoming.end.y > voltage.position.y)
})

test('hides an incompatible three-phase label on the two-pole PV breaker', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      residualBreaker: false,
      solar: true,
      solarBreakerPoles: 2,
      consumers: false
    },
    { start: { x: 80, y: 700 }, end: { x: 920, y: 700 } },
    ids(),
    { phaseConfiguration: 'L1+L2+L3+N' }
  )

  const solarBreaker = shapes.find((shape) => shape.sourceLink?.role === 'solar-breaker')
  assert.ok(solarBreaker?.kind === 'symbol')
  assert.equal(solarBreaker.electrical?.poles, 2)
  assert.equal(solarBreaker.symbolTextOverrides?.phase, '')
  assert.ok(shapes.some((shape) => shape.sourceLink?.role === 'solar-breaker-to-inverter'))
  assert.equal(shapes.some((shape) => shape.sourceLink?.role === 'solar-meter'), false)
})

test('places one consumer differential as an outgoing branch on the distribution rail', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      incomingCable: { conductors: 4, sectionMm2: 10, cableType: 'EXVB' },
      mainSwitch: { ratedCurrentA: 40 },
      mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 },
      residualBreaker: false,
      solar: false,
      consumers: true,
      additionalDifferentials: [
        { count: 1, railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 30, purpose: 'consumers' }
      ]
    },
    {
      start: { x: 80, y: 700 },
      end: { x: 920, y: 700 }
    },
    ids()
  )

  const roles = new Set(shapes.map((shape) => shape.sourceLink?.role))
  assert.ok(roles.has('main-differential'))
  assert.ok(roles.has('main-to-rail'))
  assert.ok(roles.has('additional-differential-consumers-1'))
  assert.ok(roles.has('additional-differential-consumers-1-to-rail'))
  assert.ok(!roles.has('secondary-busbar'))

  const consumerDifferential = shapes.find((shape) => shape.sourceLink?.role === 'additional-differential-consumers-1')
  const branch = shapes.find((shape) => shape.sourceLink?.role === 'additional-differential-consumers-1-to-rail')
  assert.ok(consumerDifferential?.kind === 'symbol')
  assert.ok(branch?.kind === 'line')
  assert.equal(branch.start.y, 700)
  assert.equal(branch.end.y, 660)
  assert.equal(consumerDifferential.electrical?.rcdSensitivityMa, 30)
  assert.equal(consumerDifferential.symbolTextOverrides?.['residual-current'], '30mA')
  assert.ok(shapes.some((shape) => shape.kind === 'text' && shape.text === 'NAAR RIJ 1'))
})

test('balances two destination branches around the incoming supply', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 },
      consumers: true,
      additionalDifferentials: [
        { count: 1, railId: 'rail-1', ratedCurrentA: 40, sensitivityMa: 30, purpose: 'consumers' },
        { count: 1, boardId: 'kitchen', ratedCurrentA: 40, sensitivityMa: 30, purpose: 'consumers' }
      ]
    },
    {
      start: { x: 80, y: 700 },
      end: { x: 920, y: 700 }
    },
    ids()
  )

  const feeders = shapes.filter(
    (shape) =>
      shape.kind === 'line' &&
      shape.sourceLink?.role?.startsWith('additional-differential-') &&
      shape.sourceLink.role.endsWith('-to-rail')
  )
  const destinations = shapes.filter(
    (shape) => shape.kind === 'text' && shape.sourceLink?.role?.endsWith('-destination')
  )

  assert.deepEqual(
    feeders.map((shape) => shape.start.x),
    [290, 710]
  )
  assert.ok(destinations.every((shape) => shape.textAnchor === 'middle'))
})

test('uses manufacturer metadata to render the physical neutral side', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      mainDifferential: {
        ratedCurrentA: 40,
        sensitivityMa: 300,
        manufacturer: 'TECO'
      },
      residualBreaker: true,
      residualBreakerManufacturer: 'Schneider Electric',
      solar: false,
      consumers: true,
      additionalDifferentials: [
        {
          count: 1,
          ratedCurrentA: 40,
          sensitivityMa: 30,
          purpose: 'consumers',
          manufacturer: 'TECO'
        }
      ]
    },
    {
      start: { x: 80, y: 700 },
      end: { x: 920, y: 700 }
    },
    ids()
  )

  const main = shapes.find((shape) => shape.sourceLink?.role === 'main-differential')
  const residual = shapes.find((shape) => shape.sourceLink?.role === 'residual-breaker')
  const downstream = shapes.find((shape) => shape.sourceLink?.role === 'additional-differential-consumers-1')
  assert.ok(main?.kind === 'symbol' && residual?.kind === 'symbol' && downstream?.kind === 'symbol')
  assert.equal(main.symbolTextOverrides?.phase, 'L1-N')
  assert.equal(residual.symbolTextOverrides?.phase, 'N-L1')
  assert.equal(downstream.symbolTextOverrides?.phase, 'L1-N')
})

test('hides phase-order text on every four-pole protection device', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 },
      residualBreaker: true,
      solar: true,
      consumers: true,
      additionalDifferentials: [{ count: 1, sensitivityMa: 30, purpose: 'consumers' }]
    },
    {
      start: { x: 80, y: 700 },
      end: { x: 920, y: 700 }
    },
    ids(),
    {
      defaultPoles: 4,
      phaseConfiguration: 'L1+L2+L3+N'
    }
  )

  const main = shapes.find((shape) => shape.sourceLink?.role === 'main-differential')
  const downstream = shapes.find((shape) => shape.sourceLink?.role === 'additional-differential-consumers-1')
  const residualBreaker = shapes.find((shape) => shape.sourceLink?.role === 'residual-breaker')
  const solarBreaker = shapes.find((shape) => shape.sourceLink?.role === 'solar-breaker')
  assert.ok(
    main?.kind === 'symbol' &&
      downstream?.kind === 'symbol' &&
      residualBreaker?.kind === 'symbol' &&
      solarBreaker?.kind === 'symbol'
  )
  assert.equal(main.symbolTextOverrides?.phase, '')
  assert.equal(downstream.symbolTextOverrides?.phase, '')
  assert.equal(residualBreaker.symbolTextOverrides?.phase, '')
  assert.equal(solarBreaker.symbolTextOverrides?.phase, '')
})

test('preserves independent pole counts for each topology protection device', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      mainSwitchPoles: 1,
      mainDifferentialPoles: 3,
      residualBreaker: true,
      residualBreakerPoles: 4,
      solar: true,
      solarBreakerPoles: 1,
      consumers: true,
      additionalDifferentials: [{ count: 1, sensitivityMa: 30, poles: 3, purpose: 'consumers' }]
    },
    { start: { x: 80, y: 700 }, end: { x: 920, y: 700 } },
    ids()
  )

  for (const [role, poles] of [
    ['main-switch', 1],
    ['main-differential', 3],
    ['residual-breaker', 4],
    ['solar-breaker', 1],
    ['additional-differential-consumers-1', 3]
  ] as const) {
    const shape = shapes.find((item) => item.sourceLink?.role === role)
    assert.ok(shape?.kind === 'symbol', role)
    assert.equal(shape.electrical?.poles, poles, role)
    assert.equal(shape.symbolTextOverrides?.poles, `${poles}P`, role)
  }
})

test('marks a solar-fed downstream rail without a remautomaat as unprotected', () => {
  const shapes = buildOneWireTopology(
    {
      version: 1,
      mainDifferential: { ratedCurrentA: 40, sensitivityMa: 300 },
      residualBreaker: false,
      solar: true,
      consumers: true,
      additionalDifferentials: [{ count: 1, sensitivityMa: 30, purpose: 'consumers' }]
    },
    {
      start: { x: 80, y: 700 },
      end: { x: 920, y: 700 }
    },
    ids(),
    { gridProtectionCurrentA: 40 }
  )

  assert.ok(shapes.some((shape) => shape.sourceLink?.role === 'unprotected-feeder' && shape.kind === 'line'))
  assert.ok(
    shapes.some(
      (shape) =>
        shape.sourceLink?.role === 'secondary-busbar-protection-warning' &&
        shape.kind === 'text' &&
        shape.text.includes('MAX 60 A')
    )
  )
  assert.ok(
    shapes.some(
      (shape) =>
        shape.sourceLink?.role === 'secondary-busbar-capacity-detail' &&
        shape.kind === 'text' &&
        shape.text.includes('63 A')
    )
  )
  assert.equal(
    shapes.some((shape) => shape.sourceLink?.role === 'residual-breaker'),
    false
  )
})

test('connects every topology branch to a tap on a moved busbar', () => {
  const rail = {
    start: { x: 100, y: 680 },
    end: { x: 1100, y: 720 }
  }
  const shapes = buildOneWireTopology(
    {
      version: 1,
      residualBreaker: true,
      solar: true,
      consumers: true,
      additionalDifferentials: [{ count: 1, sensitivityMa: 30, purpose: 'ev' }]
    },
    rail,
    ids()
  )

  const onBusbar = (point: { x: number; y: number }, busbar: typeof rail) => {
    const dx = busbar.end.x - busbar.start.x
    const dy = busbar.end.y - busbar.start.y
    const crossProduct = (point.x - busbar.start.x) * dy - (point.y - busbar.start.y) * dx
    return Math.abs(crossProduct) < 1e-8
  }
  const primaryRoles = new Set(['main-to-rail', 'residual-to-rail', 'solar-branch'])
  const primaryLines = shapes.filter(
    (shape): shape is Extract<typeof shape, { kind: 'line' }> =>
      shape.kind === 'line' && primaryRoles.has(shape.sourceLink?.role ?? '')
  )
  const secondaryBusbar = shapes.find((shape) => shape.kind === 'line' && shape.sourceLink?.role === 'secondary-busbar')
  const additionalLine = shapes.find(
    (shape) => shape.kind === 'line' && shape.sourceLink?.role === 'additional-differential-ev-1-to-rail'
  )
  const feederLine = shapes.find((shape) => shape.kind === 'line' && shape.sourceLink?.role === 'residual-outgoing')

  assert.equal(primaryLines.length, primaryRoles.size)
  assert.ok(
    primaryLines.every((line) => onBusbar(line.sourceLink?.role === 'main-to-rail' ? line.end : line.start, rail))
  )
  assert.ok(secondaryBusbar?.kind === 'line')
  const earth = shapes.find((shape) => shape.kind === 'symbol' && shape.sourceLink?.role === 'earth')
  assert.ok(earth?.kind === 'symbol')
  const earthTop = oneWireSymbolTerminalInfo(earth.path, earth.scale)!.top!
  assert.ok(onBusbar({ x: earth.position.x + earthTop.x, y: earth.position.y + earthTop.y }, rail))
  assert.ok(additionalLine?.kind === 'line' && onBusbar(additionalLine.start, secondaryBusbar))
  assert.ok(feederLine?.kind === 'line' && onBusbar(feederLine.end, secondaryBusbar))
})
