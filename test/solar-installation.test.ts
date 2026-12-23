import assert from 'node:assert/strict'
import test from 'node:test'
import { distributeSolarPanels, normalizeSolarDatasheetHeaderContrast, parseInverterDatasheet, parseSolarDatasheet, solarDatasheetRows, sanitizeSolarInstallation, validateSolarInstallation,
  type SolarInstallation } from '../src/editor/solar-installation.ts'
import { applyLegacySolarDcDefaults, buildSolarInstallation, preserveSolarBreakerSettings, preserveSolarTextPositions, solarInstallationPlacement, updateSolarInstallationCable } from '../src/editor/layout/solar-installation-layout.ts'
import { followConnectedConductors } from '../src/editor/interaction/connected-conductors.ts'
import { expandSelectionWithGroup } from '../src/editor/interaction/pointer-select.ts'
import { bindingLabelsMarkup } from '../src/editor/svg-templates.ts'
import { oneWireLayoutBounds, oneWireSymbolConnectionAnchors } from '../src/editor/layout/onewire-connections.ts'
import { oneWireEnergyFlowSegments, presentHybridFlows } from '../src/editor/onewire-energy-flow.ts'
import { findConnectionIssues } from '../src/editor/layout/connection-issues.ts'
import { sanitizeShapes, cloneShapes, shapeBounds } from '../src/editor/model/model.ts'
import type { LineShape, SymbolShape, TextShape } from '../src/editor/model/types.ts'
import { shouldOcrSolarDatasheetPage } from '../src/editor/solar-datasheet-import.ts'

const datasheet = `SPECIFICATION (STC)
MODEL TYPE ODA450-24V-MHDBRz ODA455-24V-MHDBRz ODA460-24V-MHDBRz ODA465-24V-MHDBRz ODA470-24V-MHDBRz
Rated Peak Power-Pmax(Wp)* 450.00 455.00 460.00 465.00 470.00
Maximum Power Voltage-Vmp(V) 29.38 29.43 29.47 29.51 29.55
Maximum Power Current-Imp(A) 15.31 15.46 15.60 15.76 15.91
Open Circuit Voltage-Voc(V)* 34.57 34.62 34.67 34.72 34.77
Short Circuit Current-Isc(A)* 16.27 16.43 16.58 16.74 16.90
ELECTRICAL DATA(BNPI)
Rated Peak Power-Pmax(Wp)* 499.00 504.00 510.00 515.00 521.00
Maximum Power Voltage-Vmp(V) 29.47 29.52 29.56 29.60 29.64`

test('reads all five STC variants, keeps their columns aligned and ignores BNPI power', () => {
  const result = parseSolarDatasheet(datasheet)
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.panels.map((panel) => panel.powerWp), [450, 455, 460, 465, 470])
  assert.deepEqual(result.panels[4], {
    model: 'ODA470-24V-MHDBRz', powerWp: 470, vmpV: 29.55, impA: 15.91, vocV: 34.77, iscA: 16.9
  })
  const incomplete = parseSolarDatasheet(datasheet.replace('29.47 ', ''))
  assert.ok(incomplete.panels.every((panel) => panel.vmpV === undefined))
  assert.ok(incomplete.warnings.some((warning) => warning.includes('Vmp')))
})

test('reconstructs OCR columns spatially and accepts decimal commas without inventing unknown values', () => {
  const rows = solarDatasheetRows([
    { text: '470,00', x: 400, y: 80, fontSize: 12 },
    { text: 'MODEL TYPE ODA450-24V ODA470-24V', x: 0, y: 40, fontSize: 12 },
    { text: 'Rated Peak Power-Pmax(Wp)', x: 0, y: 81, fontSize: 12 },
    { text: '450,00', x: 300, y: 79, fontSize: 12 }
  ])
  const result = parseSolarDatasheet(rows)
  assert.deepEqual(result.panels.map((panel) => panel.powerWp), [450, 470])
  assert.equal(result.panels[0].vocV, undefined)
  assert.ok(result.warnings.some((warning) => warning.includes('Voc')))
  assert.equal(parseSolarDatasheet('unreadable image').panels.length, 0)
})

test('does not create panel variants from unrelated STC values and groups slightly misaligned PDF text', () => {
  const unrelated = parseSolarDatasheet(`SPECIFICATION (STC)
Maximum Power Voltage-Vmp(V) 29.38 29.43 29.47 29.51 29.55
Maximum Power Current-Imp(A) 15.31 15.46 15.60 15.76 15.91`)
  assert.equal(unrelated.panels.length, 0)

  const rows = solarDatasheetRows([
    { text: 'MODEL TYPE TEST450', x: 0, y: 40, fontSize: 12 },
    { text: 'Rated Peak Power-Pmax(Wp)', x: 0, y: 80, fontSize: 12 },
    { text: '450.00', x: 300, y: 86, fontSize: 12 }
  ])
  assert.deepEqual(parseSolarDatasheet(rows).panels.map(({ model, powerWp }) => ({ model, powerWp })),
    [{ model: 'TEST450', powerWp: 450 }])
})

test('limits blind PDF OCR on long documents and OCRs pages whose extracted text contains solar fields', () => {
  const irrelevant = 'This is a product brochure page with selectable text and no electrical specification.'
  assert.equal(shouldOcrSolarDatasheetPage(irrelevant, 100), false)
  assert.equal(shouldOcrSolarDatasheetPage('Rated Peak Power-Pmax(Wp)', 100), true)
  assert.equal(shouldOcrSolarDatasheetPage('1', 10), true)
  assert.equal(shouldOcrSolarDatasheetPage('1', 11), false)
})

test('makes light-on-grey header text readable without changing white margins or ordinary body text', () => {
  const header = [255, 170, 170, 255, 170, 170, 255]
  const darkHeader = [255, 170, 170, 0, 170, 170, 255]
  const body = [255, 255, 0, 255, 255, 0, 255]
  const data = new Uint8ClampedArray([...header, ...darkHeader, ...body].flatMap((value) => [value, value, value, 255]))
  normalizeSolarDatasheetHeaderContrast({ width: header.length, height: 3, data })
  assert.deepEqual(Array.from(data), [255, 255, 255, 0, 255, 255, 255, 255, 255, 255, 0, 255, 255, 255, ...body]
    .flatMap((value) => [value, value, value, 255]))
})

test('flags missing OCR decimal points and an outlier model instead of accepting corrupted specifications', () => {
  const result = parseSolarDatasheet(datasheet.replace('29.38', '2938').replace('34.62', '3462')
    .replace('ODA470-24V', 'ODAA70-24V'))
  assert.equal(result.panels[0].vmpV, undefined)
  assert.equal(result.panels[1].vocV, undefined)
  assert.equal(result.panels[4].model, '')
  assert.equal(result.panels[4].vmpV, 29.55)
  assert.equal(result.panels[4].powerWp, 470)
  assert.ok(result.warnings.some((warning) => warning.includes('decimaalteken')))
  assert.ok(result.warnings.some((warning) => warning.includes('typenummer')))
})

const installation: SolarInstallation = {
  panel: { manufacturer: 'OSDA', model: 'ODA470-24V-MHDBRz', powerWp: 470,
    vmpV: 29.55, impA: 15.91, vocV: 34.77, iscA: 16.9 },
  panelCount: 12, stringCount: 2, inverterManufacturer: 'Test', inverterModel: 'INV-5000',
  inverterPowerW: 5000, phases: 1, breakerCurrentA: 25
}

test('preserves independently moved PV labels from current and legacy installations', () => {
  let id = 0
  const original = buildSolarInstallation(installation, 'rail', { x: 300, y: 1200 }, () => `old-${++id}`)
  const roles = ['solar-panel-description', 'solar-panel-quantity', 'solar-inverter-description', 'solar-ac-cable-label']
  const offsets = [{ x: 37, y: -42 }, { x: -18, y: 25 }, { x: 60, y: 15 }, { x: -30, y: -10 }]
  const oldLabels = roles.map((role) => original.find((shape) => shape.kind === 'text' && shape.sourceLink?.role === role)!)
  for (const legacy of [false, true]) {
    const previous = original.map((shape) => {
      const index = oldLabels.findIndex((label) => label.id === shape.id)
      if (shape.kind !== 'text' || index < 0) return shape
      const moved = { ...shape, position: {
        x: shape.position.x + offsets[index].x, y: shape.position.y + offsets[index].y
      } }
      if (!legacy || shape.sourceLink?.role === 'solar-ac-cable-label') return moved
      const { sourceLink: _sourceLink, ...oldShape } = moved
      return oldShape
    })
    id = 0
    const regenerated = preserveSolarTextPositions(
      buildSolarInstallation({ ...installation, panelCount: 14 }, 'rail', { x: 400, y: 1200 }, () => `new-${++id}`),
      previous
    )
    for (const [index, role] of roles.entries()) {
      const old = oldLabels[index]
      const current = regenerated.find((shape) => shape.kind === 'text' && shape.sourceLink?.role === role)
      if (old.kind !== 'text' || current?.kind !== 'text') throw new Error(`Missing PV label: ${role}`)
      assert.ok(Math.abs(current.position.x - (old.position.x + 100 + offsets[index].x)) < 1e-8)
      assert.ok(Math.abs(current.position.y - (old.position.y + offsets[index].y)) < 1e-8)
    }
  }
})

test('stores an optional battery and connects it to a separate inverter port in either orientation', () => {
  const withBattery: SolarInstallation = { ...installation,
    battery: { manufacturer: 'Merk', model: 'B10', capacityKWh: 10 } }
  assert.deepEqual(sanitizeSolarInstallation(withBattery), withBattery)
  assert.equal(sanitizeSolarInstallation({ ...withBattery, battery: { capacityKWh: -1 } }), undefined)
  assert.equal(sanitizeSolarInstallation({ ...withBattery, battery: 'invalid' }), undefined)
  for (const direction of ['top', 'bottom'] as const) for (const stringCount of [1, 2, 3]) {
    let id = 0
    const config = { ...withBattery, stringCount }
    const shapes = buildSolarInstallation(config, 'rail', { x: 700, y: 800 }, () => `battery-${++id}`, direction)
    const inverter = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Omvormer')!
    const battery = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Batterij')!
    const wire = shapes.find((shape): shape is LineShape =>
      shape.kind === 'line' && shape.sourceLink?.role === 'solar-battery-connection')!
    assert.ok(inverter && battery && wire)
    assert.match(inverter.path, /\/Bidirectional inverter\.svg$/)
    assert.equal(inverter.rotation ?? 0, direction === 'top' ? 180 : 0)
    const [legacy] = sanitizeShapes([{ ...inverter, rotation: direction === 'top' ? 0 : 180,
      path: inverter.path.replace('Bidirectional inverter', 'Inverter') }], 'onewire')
    assert.equal(legacy.kind === 'symbol' && legacy.rotation, inverter.rotation ?? 0)
    assert.equal(legacy.kind === 'symbol' && legacy.path, inverter.path)
    assert.deepEqual(wire.start, oneWireSymbolConnectionAnchors(inverter).find((anchor) => anchor.side === 'left')!.point)
    assert.deepEqual(wire.end, oneWireSymbolConnectionAnchors(battery).find((anchor) => anchor.side === 'right')!.point)
    assert.equal(wire.energyFlow, 'bidirectional')
    assert.equal(wire.start.y, wire.end.y)
    assert.ok(wire.end.x < wire.start.x)
    assert.equal(wire.connection?.via, undefined)
    for (const line of shapes) {
      if (line.kind !== 'line' || line === wire) continue
      const points = [line.start, ...(line.connection?.via ?? []), line.end]
      for (const [i, a] of points.slice(0, -1).entries()) {
        const b = points[i + 1]
        assert.ok(Math.max(a.y, b.y) < wire.start.y || Math.min(a.y, b.y) > wire.start.y ||
          Math.min(a.x, b.x) > wire.start.x || Math.max(a.x, b.x) < wire.end.x,
          'no PV or AC conductor touches the dedicated battery lead')
      }
    }
    assert.ok(shapes.some((shape) => shape.kind === 'text' && shape.text.startsWith('Batterij\nMerk\nB10\n10 kWh\nDC batterij: AREI:')))
    const saved = sanitizeShapes(cloneShapes(shapes))
    assert.deepEqual(saved.find((shape) => shape.id === battery.id && shape.kind === 'symbol')?.electrical?.solar, config)
    const savedInverter = saved.find((shape): shape is SymbolShape => shape.id === inverter.id && shape.kind === 'symbol')!
    assert.equal(savedInverter.scale, inverter.scale)
    assert.deepEqual(findConnectionIssues(saved).map((issue) => [issue.shapeId, issue.endpoint]),
      [[shapes.find((shape) => shape.kind === 'line')!.id, 'start']])
    const inverterPorts = oneWireSymbolConnectionAnchors(inverter)
    const panelFeed = shapes.find((shape): shape is LineShape => shape.kind === 'line' && shape.groupId === inverter.groupId &&
      shape.id !== wire.id && [shape.start, shape.end].some((point) =>
        inverterPorts.some((anchor) => anchor.side === direction &&
          Math.hypot(anchor.point.x - point.x, anchor.point.y - point.y) < 1e-8)))
    assert.ok(panelFeed)
  }
})

test('dragging a battery repeatedly keeps the DC wire on both terminals without relying on a source link', () => {
  let id = 0
  const shapes = buildSolarInstallation({ ...installation, battery: {} }, 'rail', { x: 700, y: 800 }, () => String(++id))
  const battery = shapes.find((s): s is SymbolShape => s.kind === 'symbol' && s.name === 'Batterij')!
  const wire = shapes.find((s): s is LineShape => s.kind === 'line' && s.sourceLink?.role === 'solar-battery-connection')!
  let before = sanitizeShapes(shapes.map(s => ({ ...s, sourceLink: undefined })), 'onewire')
  const issues = findConnectionIssues(before)
  for (const [dx, dy] of [[-80, 0], [-32, 96], [0, 0]]) {
    const moved = { ...battery, position: { x: battery.position.x + dx, y: battery.position.y + dy } }
    const after = followConnectedConductors(before, before.map(s => s.id === battery.id ? moved : s), new Set([battery.id]))
    const lead = after.find((s): s is LineShape => s.kind === 'line' && s.id === wire.id)!
    assert.deepEqual(lead.start, wire.start)
    assert.deepEqual(lead.end, oneWireSymbolConnectionAnchors(moved).find(a => a.side === 'right')!.point)
    assert.deepEqual(findConnectionIssues(after), issues)
    before = after
  }
})

test('preserves documented cable details on both sides of each PV string disconnect', () => {
  for (const stringCount of [1, 3]) for (const pvDisconnect of [undefined, 'external'] as const) {
    let id = 0
    const shapes = sanitizeShapes(buildSolarInstallation({ ...installation, stringCount, pvDisconnect, battery: {},
      pvCableDetails: { cableType: 'H1Z2Z2-K', conductors: 2, sectionMm2: 6, installation: 'conduit', hasProtectiveConductor: false } },
      'rail', { x: 1000, y: 1200 }, () => String(++id)))
    const wires = shapes.filter((s): s is LineShape => s.kind === 'line' && s.energySource === 'generator' && s.connection?.cableType === 'H1Z2Z2-K')
    assert.equal(wires.length, stringCount * (pvDisconnect ? 2 : 1))
    for (const wire of wires) {
      assert.equal(wire.connection?.sectionMm2, 6)
      assert.equal(wire.connection?.conductors, 2)
      assert.equal(wire.connection?.hasProtectiveConductor, false)
      assert.equal(wire.connection?.fireClass, undefined)
      assert.equal(wire.energySource, 'generator')
    }
    assert.ok(shapes.some(s => s.kind === 'text' && s.text.includes('DC per string: 2 × 1 × 6 mm² H1Z2Z2-K\nIn buis')))
  }
})

test('keeps DC disconnects on independent PV and battery leads above and below the rail', () => {
  for (const direction of ['top', 'bottom'] as const) for (const stringCount of [1, 3]) {
    let id = 0
    const config: SolarInstallation = { ...installation, stringCount, pvDisconnect: 'external', pvCable: 'PV 6 mm²',
      inverterSerial: 'TEST-123', maxAcKva: 5.5, acVoltageV: 230,
      battery: { disconnect: 'integrated', dcCable: 'BAT 10 mm²', chargeKW: 4, dischargeKW: 5, nominalVoltageV: 400 } }
    assert.deepEqual(sanitizeSolarInstallation(config), config)
    const rail: LineShape = { id: 'rail', kind: 'line', start: { x: 200, y: 800 }, end: { x: 1600, y: 800 },
      strokeWidth: 4, groupId: 'onewire-kamrail-test' }
    const shapes = buildSolarInstallation(config, rail.id, { x: 1000, y: 800 }, () => String(++id), direction)
    assert.equal(shapes.filter(s => s.sourceLink?.role === 'solar-dc-disconnect').length, stringCount + 1)
    assert.deepEqual(findConnectionIssues(sanitizeShapes([rail, ...shapes])), [])
    const labels = shapes.flatMap(s => s.kind === 'text' ? s.text : []).join('\n')
    assert.doesNotMatch(labels, /H1Z2Z2-K/)
    for (const field of ['TEST-123', '5.5 kVA', '230 V', 'PV 6 mm²', 'BAT 10 mm²', '400 V DC', '4 kW', '5 kW', 'geïntegreerd', 'extern'])
      assert.ok(labels.includes(field), field)
  }
})

test('preserves a moved battery description when editing the installation', () => {
  const withBattery: SolarInstallation = { ...installation, battery: {} }
  let id = 0
  const original = buildSolarInstallation(withBattery, 'rail', { x: 300, y: 1200 }, () => `old-${++id}`)
  const moved = original.map((shape) => shape.kind === 'text' && shape.sourceLink?.role === 'solar-battery-description'
    ? { ...shape, position: { x: shape.position.x - 50, y: shape.position.y + 30 } } : shape)
  const oldText = moved.find((shape) => shape.kind === 'text' && shape.sourceLink?.role === 'solar-battery-description')!
  id = 0
  const updated = preserveSolarTextPositions(
    buildSolarInstallation({ ...withBattery, panelCount: 14 }, 'rail', { x: 300, y: 1200 }, () => `new-${++id}`), moved)
  const newText = updated.find((shape) => shape.kind === 'text' && shape.sourceLink?.role === 'solar-battery-description')!
  assert.deepEqual((newText as Extract<typeof newText, { kind: 'text' }>).position,
    (oldText as Extract<typeof oldText, { kind: 'text' }>).position)
})

test('draws each string on a distinct inverter input without intersecting the battery in either orientation', () => {
  const value: SolarInstallation = { ...installation, panelCount: 23, stringCount: 3, panelsPerString: [7, 8, 8],
    mpptCount: 2, battery: { model: 'B10' } }
  for (const direction of ['top', 'bottom'] as const) {
    let id = 0
    const rail: LineShape = { id: 'rail', kind: 'line', start: { x: 200, y: 800 }, end: { x: 1600, y: 800 },
      strokeWidth: 4, groupId: 'onewire-kamrail-test' }
    const shapes = buildSolarInstallation(value, rail.id, { x: 1200, y: 800 }, () => `string-${++id}`, direction)
    const inverter = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Omvormer')!
    const battery = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Batterij')!
    const panels = shapes.filter((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Zonnepanelen')
    const wires = shapes.filter((shape): shape is LineShape =>
      shape.kind === 'line' && shape.sourceLink?.role === 'solar-string-connection')
    const labels = shapes.filter((shape): shape is TextShape =>
      shape.kind === 'text' && shape.sourceLink?.role === 'solar-string-label')
    const overlaps = (a: ReturnType<typeof oneWireLayoutBounds>, b: ReturnType<typeof oneWireLayoutBounds>) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    assert.equal(panels.length, 3)
    assert.equal(wires.length, 3)
    assert.equal(new Set(wires.map((wire) => `${wire.start.x},${wire.start.y}`)).size, 3)
    for (const [index, panel] of panels.entries()) {
      const wire = wires.find((candidate) => candidate.sourceLink?.id === panel.id)!
      assert.ok(oneWireSymbolConnectionAnchors(inverter).some(({ point }) =>
        Math.hypot(point.x - wire.start.x, point.y - wire.start.y) < 1e-8))
      assert.ok(oneWireSymbolConnectionAnchors(panel).some(({ point }) =>
        Math.hypot(point.x - wire.end.x, point.y - wire.end.y) < 1e-8))
      assert.ok(shapes.some((shape) => shape.kind === 'text' && shape.sourceLink?.id === panel.id &&
        shape.text === `String ${index + 1}: ${value.panelsPerString![index]} panelen`))
      const a = oneWireLayoutBounds(panel), b = oneWireLayoutBounds(battery)
      assert.equal(overlaps(a, b), false)
      const labelBounds = oneWireLayoutBounds(labels[index])
      assert.ok(panels.every((other) => !overlaps(labelBounds, oneWireLayoutBounds(other))))
      assert.ok(labels.slice(index + 1).every((other) => !overlaps(labelBounds, oneWireLayoutBounds(other))))
    }
    assert.deepEqual(findConnectionIssues(sanitizeShapes(cloneShapes([rail, ...shapes]))), [])
  }
})

test('preserves independent string label positions when updating an installation', () => {
  let id = 0
  const original = buildSolarInstallation(installation, 'rail', { x: 900, y: 1200 }, () => `old-${++id}`)
  const labels = original.filter((shape): shape is TextShape =>
    shape.kind === 'text' && shape.sourceLink?.role === 'solar-string-label')
  const moved = original.map((shape) => shape.kind === 'text' && shape.id === labels[1].id
    ? { ...shape, position: { x: shape.position.x - 40, y: shape.position.y - 20 } } : shape)
  id = 0
  const updated = preserveSolarTextPositions(
    buildSolarInstallation({ ...installation, panelCount: 14 }, 'rail', { x: 900, y: 1200 }, () => `new-${++id}`), moved)
  const updatedLabels = updated.filter((shape): shape is TextShape =>
    shape.kind === 'text' && shape.sourceLink?.role === 'solar-string-label')
  assert.deepEqual(updatedLabels[0].position, labels[0].position)
  assert.deepEqual(updatedLabels[1].position, { x: labels[1].position.x - 40, y: labels[1].position.y - 20 })
})

test('allows an inverter and battery without inventing panels', () => {
  const value: SolarInstallation = { kind: 'inverter', inverterManufacturer: '', inverterModel: 'INV',
    inverterPowerW: 5000, phases: 1, breakerCurrentA: 25, battery: {} }
  assert.deepEqual(sanitizeSolarInstallation(value), value)
  let id = 0
  const shapes = buildSolarInstallation(value, 'rail', { x: 700, y: 800 }, () => `inverter-${++id}`)
  assert.deepEqual(shapes.filter((shape) => shape.kind === 'symbol').map((shape) => shape.name),
    ['PV automaat', 'Omvormer', 'Batterij'])
})

const inverterSheet = `SUN2000-12/15/17/20/25K-MB0
Technical Specification SUN2000-12K- SUN2000-15K- SUN2000-17K- SUN2000-20K- SUN2000-25K-
MB0 MB0 MB0 MB0 MB0
Efficiency
Max. efficiency 98.4% 98.4% 98.4% 98.4% 98.4%
DC Input
Recommended max. PV power 18,000 Wp 22,500 Wp 25,500 Wp 30,000 Wp 37,500 Wp
Max. input voltage 1,100 V
Number of MPPT trackers 2
Output
Rated output power 12,000 W 15,000 W 17,000 W 20,000 W 25,000 W
Max. apparent power 13,200 VA 16,500 VA 18,700 VA 22,000 VA 27,500 VA
Rated output voltage 220 V AC/380 V AC, 230 V AC/400 V AC, 240 V AC/415 V AC; 3 W/N + PE`

test('reads separate inverter variants from AC output, joins wrapped model codes and ignores PV and apparent power', () => {
  const parsed = parseInverterDatasheet(inverterSheet)
  assert.deepEqual(parsed.warnings, [])
  assert.deepEqual(parsed.inverters.map((inverter) => inverter.inverterModel),
    ['SUN2000-12K-MB0', 'SUN2000-15K-MB0', 'SUN2000-17K-MB0', 'SUN2000-20K-MB0', 'SUN2000-25K-MB0'])
  assert.deepEqual(parsed.inverters.map((inverter) => inverter.inverterPowerW), [12000, 15000, 17000, 20000, 25000])
  assert.ok(parsed.inverters.every((inverter) => inverter.maxDcVoltageV === 1100 && inverter.mpptCount === 2 && inverter.phases === 3))
  const incomplete = parseInverterDatasheet(inverterSheet.replace('17,000 W ', ''))
  assert.ok(incomplete.inverters.every((inverter) => inverter.inverterPowerW === undefined))
  assert.ok(incomplete.warnings.some((warning) => warning.includes('AC-uitgangsvermogen')))
  const decimal = parseInverterDatasheet('Manufacturer: Other-Brand\nModel INV-5000\nRated output power (kW) 5,000')
  assert.equal(decimal.inverters[0].inverterPowerW, 5000)
  assert.equal(decimal.inverters[0].inverterManufacturer, 'Other-Brand')
  assert.equal(parseInverterDatasheet('Model SG8.0RS\nRated output power 8000 W').inverters[0].inverterModel, 'SG8.0RS')
  assert.equal(parseInverterDatasheet('Unreadable image').inverters.length, 0)
})

test('keeps real OCR header columns aligned and flags ambiguous model characters without guessing replacements', () => {
  const result = parseInverterDatasheet(`SUN2000-12/15/17/20/25K-MBO
Technical Specification
SUN2000-12K- SUN2000-15K- SUN2000-17K- SUN2000-20K- SUN2000-25K
Technical Specification
MBO MBO MBO MBO MBO
DC Input
Max input voltage 1,100 V
Number of MPP trackers 2
Output
Rated output power 12.000 W | 15,000 W 17,000 W | 20,000 w | 25000 W
Rated output voltage 230 V AC/400 V AC, 3 W/N + PE`)
  assert.deepEqual(result.inverters.map((inverter) => inverter.inverterModel),
    ['SUN2000-12K-MBO', 'SUN2000-15K-MBO', 'SUN2000-17K-MBO', 'SUN2000-20K-MBO', 'SUN2000-25K-MBO'])
  assert.deepEqual(result.inverters.map((inverter) => inverter.inverterPowerW), [12000, 15000, 17000, 20000, 25000])
  assert.ok(result.inverters.every((inverter) => inverter.maxDcVoltageV === 1100 && inverter.mpptCount === 2 && inverter.phases === 3))
  assert.equal(result.warnings.filter((warning) => warning.includes('letter O versus cijfer 0')).length, 5)
})

test('validates and serializes independent equipment without requiring or fabricating its counterpart', () => {
  const panels: SolarInstallation = { kind: 'panels', panel: installation.panel, panelCount: 12, stringCount: 2 }
  const inverter: SolarInstallation = { kind: 'inverter', inverterManufacturer: 'Other brand', inverterModel: 'INV-5000',
    inverterPowerW: 5000, phases: 1, breakerCurrentA: 25, maxDcVoltageV: 600, mpptCount: 2 }
  for (const value of [panels, inverter]) {
    assert.equal(validateSolarInstallation(value), null)
    assert.deepEqual(sanitizeSolarInstallation(value), value)
    let id = 0
    const shapes = buildSolarInstallation(value, value.kind === 'panels' ? undefined : 'rail', { x: 600, y: 800 }, () => `part-${++id}`)
    const symbols = shapes.filter((shape) => shape.kind === 'symbol')
    assert.equal(symbols.length, 2)
    assert.deepEqual(sanitizeShapes(cloneShapes(shapes)).filter((shape) => shape.kind === 'symbol')
      .map((shape) => shape.electrical?.solar), symbols.map(() => value))
    if (value.kind === 'panels') {
      assert.ok(shapes.every((shape) => shape.kind !== 'line' && !shape.oneWireRailId))
      assert.equal(solarInstallationPlacement(shapes, [], undefined, { x: 0, y: 0, width: 2400, height: 1600 }), 0)
    } else assert.ok(symbols.every((shape) => shape.name !== 'Zonnepanelen'))
  }
  assert.equal(sanitizeSolarInstallation({ ...inverter, mpptCount: 1.5 }), undefined)
  assert.equal(sanitizeSolarInstallation({ ...panels, stringCount: 5 }), undefined)
  assert.equal(sanitizeSolarInstallation({ kind: 'unknown' }), undefined)
})

test('rejects invalid quantities, missing string distributions and implausible STC electrical values', () => {
  assert.equal(validateSolarInstallation(installation), null)
  for (const change of [{ panelCount: 0 }, { stringCount: 5 }, { panelCount: 1.5 }, { inverterPowerW: NaN }]) {
    assert.ok(validateSolarInstallation({ ...installation, ...change }))
  }
  assert.ok(validateSolarInstallation({ ...installation, panel: { ...installation.panel, vocV: 20 } }))
  assert.equal(sanitizeSolarInstallation({ ...installation, phases: 2 }), undefined)
})

test('supports 23 panels in strings of 11 and 12 through schema sanitization and schematic labels', () => {
  const value = { ...installation, panelCount: 23, panelsPerString: [11, 12] }
  assert.deepEqual(distributeSolarPanels(23, 2), [11, 12])
  assert.equal(validateSolarInstallation(value), null)
  const sanitized = sanitizeSolarInstallation(value)
  assert.deepEqual(sanitized, value)
  assert.notEqual(sanitized?.kind !== 'inverter' && sanitized?.panelsPerString, value.panelsPerString)
  let id = 0
  const shapes = buildSolarInstallation(value, 'rail', { x: 300, y: 1200 }, () => `unequal-${++id}`)
  const restored = sanitizeShapes(cloneShapes(shapes))
  assert.ok(restored.filter((shape) => shape.kind === 'symbol').every((shape) =>
    shape.electrical?.solar?.kind !== 'inverter' && shape.electrical?.solar?.panelsPerString?.join(',') === '11,12'))
  const labels = restored.filter((shape) => shape.kind === 'text').map((shape) => shape.text).join('\n')
  assert.match(labels, /String 1: 11 panelen\nString 2: 12 panelen/)
  assert.match(labels, /23 x 470 Wp = 10.81 kWp/)
  assert.doesNotMatch(labels, /11\.5 panelen/)
})

test('rejects missing, mismatched and malformed per-string panel quantities without replacing them with defaults', () => {
  for (const counts of [[], [23], [11, 11], [0, 23], [-1, 24], [11.5, 11.5], [NaN, 12], ['11', 12], null]) {
    assert.equal(sanitizeSolarInstallation({ ...installation, panelCount: 23, panelsPerString: counts }), undefined)
  }
  assert.equal(sanitizeSolarInstallation({ ...installation, panelCount: 23 }), undefined)
  assert.deepEqual(distributeSolarPanels(12, 3), [4, 4, 4])
  assert.deepEqual(distributeSolarPanels(2, 3), [])
  assert.deepEqual(distributeSolarPanels(10001, 2), [])
})

test('connects actual PV terminals, annotates STC quantities and preserves equipment through serialization', () => {
  let id = 0
  const shapes = buildSolarInstallation(installation, 'rail', { x: 600, y: 1000 }, () => `pv-${++id}`)
  const symbols = shapes.filter((shape): shape is SymbolShape => shape.kind === 'symbol')
  assert.equal(symbols.length, 4)
  const lines = shapes.filter((shape): shape is LineShape => shape.kind === 'line')
  for (const symbol of symbols) {
    const incoming = oneWireSymbolConnectionAnchors(symbol).find((anchor) => anchor.side === 'bottom')!.point
    assert.ok(lines.some((line) => Math.hypot(line.end.x - incoming.x, line.end.y - incoming.y) < 1e-8))
  }
  const labels = shapes.filter((shape) => shape.kind === 'text').map((shape) => shape.text).join('\n')
  assert.match(labels, /12 x 470 Wp = 5.64 kWp/)
  assert.match(labels, /2 string\(s\) van 6 panelen/)
  assert.match(labels, /Voc 34.77 V/)
  assert.match(labels, /INV-5000/)
  assert.match(labels, /AREI: ontbreekt\ntype, sectie\naders, plaatsingswijze/)
  assert.doesNotMatch(labels, /PV-kabel AC:|^PV$/m)
  const breaker = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'PV automaat')!
  const configured = updateSolarInstallationCable(shapes, {
    ...breaker,
    electrical: { ...breaker.electrical!, cableSectionMm2: 6, cableConductors: 3, cableType: 'XVB', cableInstallation: 'on-wall' }
  })
  const cable = configured.find((shape) => shape.sourceLink?.role === 'solar-ac-cable')
  const cableLabel = configured.find((shape) => shape.sourceLink?.role === 'solar-ac-cable-label')
  assert.equal(cable?.kind === 'line' ? cable.connection?.sectionMm2 : undefined, 6)
  assert.equal(cableLabel?.kind === 'text' ? cableLabel.text : undefined, '3G6 mm² XVB\nOp de muur')
  const restored = sanitizeShapes(cloneShapes(configured))
  const restoredCable = restored.find((shape) => shape.sourceLink?.role === 'solar-ac-cable')
  assert.equal(restoredCable?.kind === 'line' ? restoredCable.connection?.labelOwner : undefined, 'solar-installation')
  assert.deepEqual(sanitizeShapes(cloneShapes(shapes)).filter((shape): shape is SymbolShape =>
    shape.kind === 'symbol').map((symbol) => symbol.electrical?.solar), symbols.map(() => installation))
  const rail: LineShape = { id: 'rail', kind: 'line', start: { x: 200, y: 1000 }, end: { x: 800, y: 1000 } }
  const area = { x: 0, y: 0, width: 2400, height: 1600 }
  assert.equal(solarInstallationPlacement(shapes, [rail], rail, area), 0)
  assert.equal(solarInstallationPlacement(shapes, [rail], rail, area, 1000), 400)
  const before = structuredClone(shapes)
  const dx = solarInstallationPlacement(shapes, [rail, ...shapes], rail, area)
  assert.ok(dx !== undefined && dx > 0)
  assert.deepEqual(shapes, before)
  assert.equal(solarInstallationPlacement(shapes, [], rail, { ...area, height: 350 }), undefined)
  assert.ok(shapes.every((shape) => {
    const box = oneWireLayoutBounds(shape)
    return box.x >= 0 && box.y + box.height < 1600
  }))
})

test('defaults a 32 A PV breaker to 3G4 and lets its cable settings override that default', () => {
  let id = 0
  const shapes = buildSolarInstallation({ ...installation, breakerCurrentA: 32 }, 'rail',
    { x: 300, y: 800 }, () => `pv32-${++id}`)
  const breaker = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'PV automaat')!
  const cableLabel = shapes.find((shape) => shape.sourceLink?.role === 'solar-ac-cable-label')
  assert.equal(breaker.electrical?.cableSectionMm2, 4)
  assert.equal(breaker.electrical?.cableConductors, 3)
  assert.equal(cableLabel?.kind === 'text' ? cableLabel.text : undefined, '3G4 mm²\nAREI: ontbreekt\ntype, plaatsingswijze')

  const adjusted = updateSolarInstallationCable(shapes, {
    ...breaker,
    electrical: { ...breaker.electrical!, cableSectionMm2: 6, cableConductors: 3 }
  })
  const adjustedLabel = adjusted.find((shape) => shape.sourceLink?.role === 'solar-ac-cable-label')
  assert.equal(adjustedLabel?.kind === 'text' ? adjustedLabel.text : undefined, '3G6 mm²\nAREI: ontbreekt\ntype, plaatsingswijze')
})

test('selects the PV breaker independently and preserves its circuit and cable settings after editing', () => {
  let id = 0
  const shapes = buildSolarInstallation({ ...installation, breakerCurrentA: 32 }, 'rail',
    { x: 300, y: 1200 }, () => `old-${++id}`)
  const breaker = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'PV automaat')!
  const panel = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Zonnepanelen')!
  assert.deepEqual([...expandSelectionWithGroup(shapes, breaker.id)], [breaker.id])
  assert.equal(panel.scale, 2.4)
  assert.ok(shapes.filter((shape) => shape.kind === 'text').every((shape) => shape.fontWeight === 400))
  const previous = { ...breaker, bindingId: 'A', electrical: { ...breaker.electrical!, cableSectionMm2: 6,
    cableConductors: 5, cableType: 'XVB' as const, breakerCurve: 'B' as const } }
  const refreshed = preserveSolarBreakerSettings(buildSolarInstallation(
    { ...installation, breakerCurrentA: 32 }, 'rail', { x: 300, y: 1200 }, () => `new-${++id}`), previous)
  const restored = refreshed.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'PV automaat')!
  const label = refreshed.find((shape) => shape.kind === 'text' && shape.sourceLink?.role === 'solar-ac-cable-label')
  assert.equal(restored.bindingId, 'A')
  assert.equal(restored.electrical?.cableSectionMm2, 6)
  assert.equal(restored.symbolTextOverrides?.['rated-current'], 'B32A')
  assert.equal(label?.kind === 'text' ? label.text : undefined, '5G6 mm² XVB\nAREI: ontbreekt\nplaatsingswijze')
  assert.equal(label?.kind === 'text' ? label.rotation : undefined, -90)
})

test('places the PV circuit label at the rail tap like other breaker labels', () => {
  const rail: LineShape = { id: 'rail', kind: 'line', start: { x: 100, y: 800 }, end: { x: 700, y: 800 },
    strokeWidth: 4, groupId: 'onewire-kamrail-test' }
  for (const direction of ['top', 'bottom'] as const) {
    let id = 0
    const shapes = buildSolarInstallation(installation, rail.id, { x: 300, y: 800 }, () => `pv-${++id}`, direction)
    const breaker = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'PV automaat')!
    const bound = shapes.map((shape) => shape.id === breaker.id ? { ...breaker, bindingId: 'A' } : shape)
    const heading: TextShape = { id: 'other-heading', kind: 'text', position: { x: 500, y: 824 }, text: 'A',
      bindingId: 'A', sourceLink: { kind: 'circuit', id: 'A', role: 'label' } }
    const markup = bindingLabelsMarkup([rail, heading, ...bound])
    assert.match(markup, new RegExp(`data-shape-id="${breaker.id}"`))
    assert.match(markup, new RegExp(`x="300" y="${direction === 'top' ? 824 : 788}"`))
    assert.match(markup, /font-size:22px;font-weight:500/)
    assert.doesNotMatch(bindingLabelsMarkup([rail, ...shapes]), /data-shape-id=/)
    assert.match(bindingLabelsMarkup(bound), />A<\/text>/)
  }
})

test('places a manual breaker label at its actual rail connection, including older ungrouped breakers', () => {
  const rail: LineShape = { id: 'rail', kind: 'line', start: { x: 100, y: 800 }, end: { x: 700, y: 800 },
    strokeWidth: 4, groupId: 'onewire-kamrail-test' }
  let id = 0
  const shapes = buildSolarInstallation(installation, rail.id, { x: 300, y: 800 }, () => `pv-${++id}`)
  const breaker = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'PV automaat')!
  const feeder = shapes.find((shape): shape is LineShape => shape.kind === 'line' &&
    shape.start.y === rail.start.y)!
  for (const grouped of [true, false]) {
    const manual: SymbolShape = { ...breaker, name: 'Automaat', bindingId: 'A',
      groupId: grouped ? 'onewire-manual' : undefined, oneWireRailId: grouped ? rail.id : undefined }
    const wire: LineShape = { ...feeder, groupId: grouped ? 'onewire-manual' : undefined,
      oneWireRailId: grouped ? rail.id : undefined }
    const reversedRail = { ...rail, start: rail.end, end: rail.start }
    const markup = bindingLabelsMarkup([reversedRail, manual, wire])
    assert.match(markup, /x="300" y="824"/)
    assert.match(markup, /font-size:22px;font-weight:500/)
    const bounds = shapeBounds(manual)
    const moved = { ...manual, bindingLabelOffset: { x: 70, y: -30 } }
    assert.match(bindingLabelsMarkup([rail, moved, wire]),
      new RegExp(`x="${bounds.x + bounds.width / 2 + 70}" y="${bounds.y + bounds.height / 2 - 30}"`))
    const heading: TextShape = { id: 'heading', kind: 'text', position: { x: 300, y: 824 }, text: 'A',
      bindingId: 'A', sourceLink: { kind: 'circuit', id: 'A', role: 'label' } }
    assert.doesNotMatch(bindingLabelsMarkup([rail, manual, wire, heading]), /data-shape-id=/)
  }
  const disconnected = { ...breaker, name: 'Automaat', bindingId: 'A', groupId: undefined, oneWireRailId: undefined }
  assert.doesNotMatch(bindingLabelsMarkup([rail, disconnected]), /font-size:22px;font-weight:500/)
})

test('keeps readable annotations clear of every device above and below a kamrail', () => {
  for (const direction of ['top', 'bottom'] as const) {
    let id = 0
    const shapes = buildSolarInstallation(installation, 'rail', { x: 300, y: 800 }, () => `pv-${++id}`, direction)
    const symbols = shapes.filter((shape): shape is SymbolShape => shape.kind === 'symbol')
    const lines = shapes.filter((shape): shape is LineShape => shape.kind === 'line')
    for (const symbol of symbols) {
      const incoming = oneWireSymbolConnectionAnchors(symbol).find((anchor) => anchor.side === (direction === 'top' ? 'bottom' : 'top'))!.point
      assert.ok(lines.some((line) => Math.hypot(line.end.x - incoming.x, line.end.y - incoming.y) < 1e-8))
    }
    for (const label of shapes.filter((shape) => shape.kind === 'text')) {
      const box = oneWireLayoutBounds(label)
      assert.ok(symbols.every((symbol) => {
        const body = oneWireLayoutBounds(symbol)
        return box.x + box.width <= body.x || box.x >= body.x + body.width ||
          box.y + box.height <= body.y || box.y >= body.y + body.height
      }), label.text)
    }
  }
})

test('recognizes a legacy PV wire by both terminals and leaves other leads and explicit choices alone', () => {
  let id = 0
  const shapes = buildSolarInstallation({ ...installation, battery: {}, stringCount: 3 }, 'rail',
    { x: 900, y: 1200 }, () => String(++id))
  const original = shapes.find((s): s is LineShape => s.kind === 'line' && s.sourceLink?.role === 'solar-string-connection')!
  const wire: LineShape = { ...original, sourceLink: undefined, groupId: undefined,
    connection: { kind: 'wire', sectionMm2: 4, fireClass: 'Cca', conductors: 1, showLabel: true } }
  const changed = applyLegacySolarDcDefaults([...shapes, wire])
  const result = changed.at(-1) as LineShape
  assert.deepEqual(result.connection, { ...wire.connection, cableType: 'H1Z2Z2-K', conductors: 2, hasProtectiveConductor: false })
  assert.ok(shapes.every((s, i) => changed[i] === s))
  for (const other of [result, { ...wire, end: wire.start }, { ...wire, locked: true },
    { ...wire, connection: { ...wire.connection!, cableType: 'VOB' as const } }]) {
    assert.equal(applyLegacySolarDcDefaults([...shapes, other]).at(-1), other)
  }
})

test('uses the documented DC pair on both battery leads and labels it once', () => {
  for (const disconnect of [undefined, 'integrated', 'external'] as const) {
    let id = 0
    const shapes = sanitizeShapes(buildSolarInstallation({ ...installation, pvCable: 'PV 4 mm²', battery: {
      disconnect, dcCableDetails: { cableType: 'H1Z2Z2-K', conductors: 2, sectionMm2: 6, installation: 'on-wall' }
    } },
      'rail', { x: 900, y: 1200 }, () => String(++id)))
    const wires = shapes.filter((s): s is LineShape => s.kind === 'line' && s.energySource === 'mixed' && s.connection?.kind === 'wire' &&
      ['solar-battery-connection', 'solar-dc-disconnect-lead'].includes(s.sourceLink?.role ?? ''))
    assert.equal(wires.length, disconnect ? 2 : 1)
    assert.equal(wires.filter(w => w.connection?.showLabel).length, 0)
    assert.equal(shapes.filter(s => s.kind === 'text' && s.text.includes('DC batterij: 2 × 1 × 6 mm² H1Z2Z2-K\nOp de muur')).length, 1)
    for (const wire of wires) {
      assert.equal(wire.connection?.cableType, 'H1Z2Z2-K')
      assert.equal(wire.connection?.conductors, 2)
      assert.equal(wire.connection?.sectionMm2, 6)
      assert.equal(wire.connection?.fireClass, undefined)
    }
    if (!disconnect) {
      const legacy: LineShape = { ...wires[0], sourceLink: undefined, groupId: undefined,
        connection: { kind: 'wire', sectionMm2: 4, fireClass: 'Cca', showLabel: true } }
      const result = applyLegacySolarDcDefaults([...shapes, legacy]).at(-1) as LineShape
      assert.deepEqual(result.connection, { ...legacy.connection, cableType: 'H1Z2Z2-K', conductors: 2, hasProtectiveConductor: false })
    }
  }
})

test('hybrid AC alternates between charging and supply, while ordinary PV only produces', () => {
  for (const direction of ['top', 'bottom'] as const) for (const battery of [undefined, {}]) {
    let id = 0
    const shapes = buildSolarInstallation({ ...installation, battery }, 'rail', { x: 900, y: 1200 }, () => String(++id), direction)
    const ac = shapes.find((s): s is LineShape => s.kind === 'line' && s.sourceLink?.role === 'solar-ac-cable')!
    const feed = shapes.find((s): s is LineShape => s.kind === 'line' && s.start.y === 1200)!
    for (const line of [ac, feed]) {
      const expected = [{ from: line.end, to: line.start, source: 'generator' }]
      if (battery) expected.unshift({ from: line.start, to: line.end, source: 'default' })
      assert.deepEqual(oneWireEnergyFlowSegments(line), expected)
    }
    const legacy = shapes.map(s => s === ac || s === feed ? { ...s, energyFlow: 'reverse' as const, energySource: 'generator' as const } : s)
    const displayed = presentHybridFlows(legacy)
    for (const line of [ac, feed]) {
      const rendered = displayed.find((s): s is LineShape => s.kind === 'line' && s.id === line.id)!
      assert.deepEqual(oneWireEnergyFlowSegments(rendered), oneWireEnergyFlowSegments(line))
      assert.equal((legacy.find(s => s.id === line.id) as LineShape).energyFlow, 'reverse')
    }
    for (const s of displayed) if (s.kind === 'line' && s.sourceLink?.role === 'solar-string-connection') {
      assert.equal(s.energyFlow, 'reverse')
    }
  }
})
