import { SOLAR_DC_CABLE, SOLAR_DC_LABEL, defaultPvCableForBreaker, solarStringPanelCounts, type SolarInstallation, type SolarPanel } from '../solar-installation.js'
import type { LineShape, Point, Shape, SymbolShape, TextShape } from '../model/types.js'
import { oneWireLayoutBounds, oneWireSymbolConnectionAnchors, positionOneWireSymbolForConnection } from './onewire-connections.js'
import { ONE_WIRE_PROTECTION_RAIL_GAP, oneWireSymbolScaleFor, oneWireSymbolStrokeWidthFor } from './onewire-symbol-nodes.js'
import { paperTextScale } from './page-layout.js'
import { ONE_WIRE_CONDUCTOR_STROKE_WIDTH } from '../constants.js'
import { isOneWireRailShape } from './onewire-regeneration.js'
import { defaultHasProtectiveConductor } from '../circuit-defaults.js'
import { presentConnectionLabels } from './connection-label-presentation.js'
import { PROTECTION_TEXT_SIZE, PROTECTION_TEXT_WEIGHT } from './protection-label-layout.js'
import { solarCableLabel } from '../model/cable-designation.js'

// Older drawings store direct DC leads without a device link or cable type.
export const applyLegacySolarDcDefaults = (shapes: Shape[]): Shape[] => {
  const batteryPorts: Point[] = [], storageInputs: Point[] = []
  const panelPorts: Point[] = [], inverterPorts: Point[] = []
  for (const shape of shapes) {
    if (shape.kind !== 'symbol' || shape.hidden) continue
    const solar = shape.electrical?.solar
    if (!solar) continue
    if (solar.kind !== 'panels' && solar.battery && !solar.battery.dcCable?.trim()) {
      if (/\/battery bank\.svg$/i.test(shape.path)) {
        batteryPorts.push(...oneWireSymbolConnectionAnchors(shape).map(port => port.point))
      } else if (/\/bidirectional inverter\.svg$/i.test(shape.path)) {
        storageInputs.push(...oneWireSymbolConnectionAnchors(shape).slice(2, 4).map(port => port.point))
      }
    }
    if (solar.kind === 'inverter' || solar.pvCable?.trim()) continue
    if (/\/solar panel\.svg$/i.test(shape.path)) {
      panelPorts.push(...oneWireSymbolConnectionAnchors(shape).map(port => port.point))
    } else if (/\/(?:bidirectional )?inverter\.svg$/i.test(shape.path)) {
      const ports = oneWireSymbolConnectionAnchors(shape)
      // Source order is top, bottom before the symbol's rotation or mirroring.
      const dc = ports[/bidirectional inverter/i.test(shape.path) ? 1 : 0]
      if (dc) inverterPorts.push(...ports.filter(port => port.side === dc.side).map(port => port.point))
    }
  }
  if ((!panelPorts.length || !inverterPorts.length) && (!batteryPorts.length || !storageInputs.length)) return shapes
  const touches = (ports: Point[], point: Point) => ports.some(p => Math.hypot(p.x - point.x, p.y - point.y) < 0.01)
  return shapes.map(shape => {
    if (shape.kind !== 'line' || shape.hidden || shape.locked || shape.groupId?.startsWith('solar-installation-')) return shape
    const storage = shape.sourceLink?.role === 'solar-battery-connection' ||
      (!shape.sourceLink && shape.energyFlow === 'bidirectional' && shape.energySource === 'mixed')
    if (!storage && (shape.sourceLink ||
      shape.energySource !== 'generator')) return shape
    const source = storage ? batteryPorts : panelPorts
    const input = storage ? storageInputs : inverterPorts
    const cable = shape.connection
    if (cable?.kind !== 'wire' || cable.name?.trim() || cable.labelOwner || cable.hasProtectiveConductor ||
      (cable.cableType && cable.cableType !== 'none') || (cable.conductors ?? 1) > 2) return shape
    if (!(touches(source, shape.start) && touches(input, shape.end)) &&
        !(touches(source, shape.end) && touches(input, shape.start))) return shape
    return { ...shape, connection: { ...cable, ...SOLAR_DC_CABLE, sectionMm2: cable.sectionMm2 ?? SOLAR_DC_CABLE.sectionMm2 } }
  })
}

export const buildSolarInstallation = (
  installation: SolarInstallation,
  railId: string | undefined,
  tap: Point,
  nextId: () => string,
  direction: 'top' | 'bottom' = 'top'
): Shape[] => {
  const groupId = `solar-installation-${nextId()}`
  const shapes: Shape[] = []
  const pvDetails = installation.kind === 'inverter' ? undefined : installation.pvCableDetails
  const pvCable = installation.kind === 'inverter' ? undefined : installation.pvCable?.trim()
  const stringWire = { kind: 'wire' as const, showLabel: false,
    ...pvDetails }
  const battery = installation.kind === 'panels' ? undefined : installation.battery
  const batteryWire = { kind: 'wire' as const, showLabel: false,
    ...battery?.dcCableDetails }
  const production = { energyFlow: 'reverse', energySource: 'generator' } as const
  const acFlow = installation.kind !== 'panels' && installation.battery
    ? { energyFlow: 'bidirectional', energySource: 'mixed' } as const : production
  const disconnected = installation.kind === 'panels'
  let connection = tap
  let solarBreakerId: string | undefined
  const text = (content: string, x: number, y: number): TextShape => ({
    id: nextId(), kind: 'text', text: content, position: { x, y }, scale: paperTextScale(2),
    fontWeight: 400, groupId,
    ...(railId ? { oneWireRailId: railId } : {})
  })
  const dcBranch = (line: LineShape, disconnect?: 'integrated' | 'external') => {
    if (!disconnect) { shapes.push(line); return }
    const vertical = line.sourceLink?.role === 'solar-string-connection'
    const sign = direction === 'top' ? -1 : 1
    const path = 'symbols/Photovoltaic devices (≠AREI)/DC disconnect.svg'
    const device: SymbolShape = {
      id: nextId(), kind: 'symbol', path, name: 'DC-scheider', groupId, oneWireRailId: railId,
      scale: 2, strokeWidth: oneWireSymbolStrokeWidthFor(path, 2),
      position: vertical ? { x: line.end.x, y: line.end.y - sign * 40 }
        : { x: (line.start.x + line.end.x) / 2, y: line.start.y },
      rotation: vertical ? sign * 90 : 0,
      sourceLink: { kind: 'device', id: line.sourceLink!.id, role: 'solar-dc-disconnect' }
    }
    const ports = oneWireSymbolConnectionAnchors(device)
    const end = ports.find(p => p.side === (vertical ? direction : 'left'))!.point
    const start = ports.find(p => p.point !== end)!.point
    shapes.push({ ...line, end: start }, device, { ...line, id: nextId(), start: end,
      connection: vertical ? { ...stringWire } : { ...batteryWire, showLabel: false },
      sourceLink: { kind: 'device', id: device.id, role: 'solar-dc-disconnect-lead' } })
  }
  const dcDisconnectLabel = (disconnect?: string) =>
    disconnect ? `DC-scheider ${disconnect === 'integrated' ? 'geïntegreerd' : 'extern'}` : ''
  const add = (path: string, name: string, description: string, quantity?: string,
    separateStrings = false, skipOutgoing = false) => {
    const scale = name === 'Zonnepanelen' ? 2.4 : oneWireSymbolScaleFor(path) ?? 1.35
    let shape: SymbolShape = {
      id: nextId(), kind: 'symbol', path, name, scale, groupId, ...(railId ? { oneWireRailId: railId } : {}),
      strokeWidth: oneWireSymbolStrokeWidthFor(path, scale),
      position: { x: 0, y: 0 },
      // The AREI bidirectional symbol has AC at the top, the PV inverter has DC there.
      ...(name === 'Omvormer' && direction === (battery ? 'top' : 'bottom')
        ? { rotation: 180 } : {}),
      electrical: { role: 'load', oneWireEligible: true, solar: installation }
    }
    if (/Automaat\.svg$/.test(path) && installation.kind !== 'panels') {
      const defaultCable = defaultPvCableForBreaker(installation.breakerCurrentA)
      const cable = installation.acCableDetails
      shape.electrical = { ...shape.electrical!, role: 'protection', breakerCurrentA: installation.breakerCurrentA,
        breakerCurve: 'C', poles: installation.phases === 3 ? 4 : 2,
        phaseConfiguration: installation.phases === 3 ? 'L1+L2+L3+N' : 'L1+N',
        ...(cable ? { cableConductors: cable.conductors, cableSectionMm2: cable.sectionMm2,
          cableType: cable.cableType, cableInstallation: cable.installation,
          hasProtectiveConductor: cable.hasProtectiveConductor }
          : defaultCable ? { cableConductors: defaultCable.conductors, cableSectionMm2: defaultCable.sectionMm2,
            hasProtectiveConductor: true, cableType: 'none' as const } : {}) }
      shape.symbolTextOverrides = { 'rated-current': `C${installation.breakerCurrentA}A`,
        poles: `${shape.electrical.poles}P`, phase: '', 'residual-current': '' }
    }
    if (name === 'PV automaat') solarBreakerId = shape.id
    const placed = positionOneWireSymbolForConnection(shape, connection, direction, undefined,
      name === 'PV automaat' ? ONE_WIRE_PROTECTION_RAIL_GAP : name === 'Omvormer' ? 300 : name === 'Zonnepanelen' && installation.kind !== 'inverter' && installation.pvDisconnect ? 240 : 48)
    shape = placed.symbol
    const body = oneWireLayoutBounds(shape)
    const row: (SymbolShape | TextShape)[] = [shape]
    if (description) row.push({ ...text(description, body.x + body.width + 24, body.y + 20),
      sourceLink: { kind: 'device', id: shape.id, role: name === 'Zonnepanelen' ? 'solar-panel-description' : 'solar-inverter-description' } })
    if (quantity) row.push({ ...text(quantity, body.x + body.width + 24, body.y - 10),
      sourceLink: { kind: 'device', id: shape.id, role: 'solar-panel-quantity' } })
    if (direction === 'top' && !disconnected) {
      const bottom = Math.max(...row.map(oneWireLayoutBounds).map((box) => box.y + box.height))
      const dy = Math.min(0, connection.y - 24 - bottom)
      for (const item of row) item.position.y += dy
      placed.connection.y += dy
    }
    if (!disconnected && !separateStrings) {
      const solarCable = name === 'Omvormer' && solarBreakerId
      const cable: LineShape = {
        id: nextId(), kind: 'line', start: { ...connection }, end: placed.connection, groupId, oneWireRailId: railId,
        strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
        connection: solarCable
          ? { kind: 'cable', labelOwner: 'solar-installation', showLabel: true,
            ...installation.acCableDetails }
          : name === 'Zonnepanelen' ? { ...stringWire } : { kind: 'wire', showLabel: false },
        ...(solarCable ? { sourceLink: { kind: 'device' as const, id: solarBreakerId, role: 'solar-ac-cable' } } : {}),
        ...(name === 'Zonnepanelen' ? production : acFlow)
      }
      shapes.push(cable)
      if (solarCable) {
        const cableLabel = text(
          'AREI: kabelgegevens ontbreken',
          connection.x + 36,
          Math.max(connection.y, placed.connection.y) - 24
        )
        cableLabel.scale = PROTECTION_TEXT_SIZE / 18
        cableLabel.fontWeight = PROTECTION_TEXT_WEIGHT
        cableLabel.rotation = -90
        cableLabel.sourceLink = { kind: 'device', id: solarBreakerId, role: 'solar-ac-cable-label' }
        shapes.push(cableLabel)
      }
    }
    shapes.push(...row)
    const outgoing = oneWireSymbolConnectionAnchors(shape).find((anchor) => anchor.side === direction)?.point
    if (!outgoing) return shape
    const bounds = row.map(oneWireLayoutBounds)
    connection = { x: outgoing.x, y: direction === 'top'
      ? Math.min(outgoing.y, ...bounds.map((box) => box.y))
      : Math.max(outgoing.y, ...bounds.map((box) => box.y + box.height)) }
    if (!skipOutgoing && Math.abs(connection.y - outgoing.y) > 1e-8) shapes.push({
      id: nextId(), kind: 'line', start: outgoing, end: { ...connection }, groupId, oneWireRailId: railId,
      strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH, connection: { kind: 'wire', showLabel: false },
      ...(name === 'PV automaat' ? acFlow : production)
    })
    if (skipOutgoing) connection = { ...outgoing }
    return shape
  }
  const separateStrings = installation.kind !== 'inverter' && (installation.stringCount > 1 || Boolean(installation.pvDisconnect))
  if (installation.kind !== 'panels') {
    add('symbols/Protection devices/Automaat.svg', 'PV automaat', '')
    add(installation.battery ? 'symbols/Photovoltaic devices (≠AREI)/Bidirectional inverter.svg'
      : 'symbols/Photovoltaic devices (≠AREI)/Inverter.svg', 'Omvormer',
      [installation.inverterManufacturer, installation.inverterModel,
        `${installation.inverterPowerW / 1000} kW AC · ${installation.phases} fase(n)`,
        installation.maxAcKva ? `Max AC ${installation.maxAcKva} kVA` : '',
        installation.acVoltageV ? `${installation.phases === 3 ? '3F+N' : 'L+N'} ${installation.acVoltageV} V` : '',
        installation.inverterSerial ? `S/N ${installation.inverterSerial}` : '',
        installation.maxDcVoltageV ? `Max DC ${installation.maxDcVoltageV} V` : '',
        installation.mpptCount ? `${installation.mpptCount} MPPT` : ''].filter(Boolean).join('\n'),
      undefined, false, separateStrings)
  }
  if (installation.kind !== 'inverter') {
    const panel = installation.panel
    const total = panel.powerWp * installation.panelCount / 1000
    const counts = solarStringPanelCounts(installation)
    const strings = counts.every((count) => count === counts[0])
      ? `${installation.stringCount} string(s) van ${counts[0]} panelen`
      : counts.map((count, index) => `String ${index + 1}: ${count} panelen`).join('\n')
    const firstPanel = add('symbols/Photovoltaic devices (≠AREI)/Solar panel.svg', 'Zonnepanelen',
      [panel.manufacturer, panel.model, strings,
        ...solarElectricalLines(panel), `DC per string: ${solarCableLabel({
          ...stringWire, name: !pvDetails?.cableType && pvCable !== SOLAR_DC_LABEL ? pvCable : undefined
        })}`, dcDisconnectLabel(installation.pvDisconnect)].filter(Boolean).join('\n'),
      `${installation.panelCount} x ${panel.powerWp} Wp = ${Number(total.toFixed(3))} kWp`, separateStrings)
    if (separateStrings && firstPanel) {
      const inverter = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Omvormer')
      const ports = inverter ? oneWireSymbolConnectionAnchors(inverter)
        .filter((anchor) => anchor.side === direction).slice(counts.length > 1 ? 1 : 0)
        .sort((a, b) => b.point.x - a.point.x) : []
      for (const [index, count] of counts.entries()) {
        const symbol: SymbolShape = index === 0 ? firstPanel : {
          ...firstPanel, id: nextId(), position: { x: firstPanel.position.x - index * 250, y: firstPanel.position.y }
        }
        if (index) shapes.push(symbol)
        const bounds = oneWireLayoutBounds(symbol)
        shapes.push({ ...text(`String ${index + 1}: ${count} panelen`, bounds.x + bounds.width / 2,
          direction === 'top' ? bounds.y - 14 : bounds.y + bounds.height + 28),
          textAnchor: 'end', sourceLink: { kind: 'device', id: symbol.id, role: 'solar-string-label' } })
        if (!inverter) continue
        const start = ports[index].point
        const end = oneWireSymbolConnectionAnchors(symbol).find((anchor) =>
          anchor.side === (direction === 'top' ? 'bottom' : 'top'))!.point
        const bendY = start.y + (end.y - start.y) * 0.7 * (counts.length - index) / (counts.length + 1)
        dcBranch({
          id: nextId(), kind: 'line', start, end, groupId, oneWireRailId: railId,
          strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
          connection: { ...stringWire, routing: 'orthogonal',
            via: [{ x: start.x, y: bendY }, { x: end.x, y: bendY }] },
          sourceLink: { kind: 'device', id: symbol.id, role: 'solar-string-connection' },
          energyFlow: 'reverse', energySource: 'generator'
        }, installation.pvDisconnect)
      }
    }
  }
  if (installation.kind !== 'panels' && installation.battery) {
    const inverter = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'Omvormer')!
    const inverterPort = oneWireSymbolConnectionAnchors(inverter).find((anchor) => anchor.side === 'left')!.point
    const path = 'symbols/Photovoltaic devices (≠AREI)/Battery bank.svg'
    const scale = oneWireSymbolScaleFor(path)!
    const batterySymbol: SymbolShape = {
      id: nextId(), kind: 'symbol', path, name: 'Batterij', scale, groupId,
      ...(railId ? { oneWireRailId: railId } : {}),
      strokeWidth: oneWireSymbolStrokeWidthFor(path, scale),
      position: { x: 0, y: 0 },
      electrical: { role: 'load', oneWireEligible: true, solar: installation }
    }
    const placed = positionOneWireSymbolForConnection(batterySymbol, inverterPort, 'left', undefined, 110)
    // Keep storage on the inverter's lateral port, outside the PV string routes.
    dcBranch({
      id: nextId(), kind: 'line', start: inverterPort, end: placed.connection, groupId, oneWireRailId: railId,
      strokeWidth: ONE_WIRE_CONDUCTOR_STROKE_WIDTH,
      connection: batteryWire,
      sourceLink: { kind: 'device', id: inverter.id, role: 'solar-battery-connection' },
      energyFlow: 'bidirectional', energySource: 'mixed'
    }, installation.battery.disconnect)
    shapes.push(placed.symbol)
    const bounds = oneWireLayoutBounds(placed.symbol)
    const description = ['Batterij', installation.battery.manufacturer, installation.battery.model,
      installation.battery.capacityKWh !== undefined ? `${installation.battery.capacityKWh} kWh` : '',
      installation.battery.chargeKW ? `Laden max. ${installation.battery.chargeKW} kW` : '',
      installation.battery.dischargeKW ? `Ontladen max. ${installation.battery.dischargeKW} kW` : '',
      installation.battery.nominalVoltageV ? `${installation.battery.nominalVoltageV} V DC nom.` : '',
      `DC batterij: ${solarCableLabel({
        ...batteryWire,
        name: !batteryWire.cableType && installation.battery.dcCable !== SOLAR_DC_LABEL ? installation.battery.dcCable : undefined
      })}`, dcDisconnectLabel(installation.battery.disconnect)].filter(Boolean).join('\n')
    shapes.push({ ...text(description, bounds.x - 24, bounds.y + 20), textAnchor: 'end',
      sourceLink: { kind: 'device', id: placed.symbol.id, role: 'solar-battery-description' } })
  }
  const solarBreaker = shapes.find((shape): shape is SymbolShape =>
    shape.kind === 'symbol' && shape.name === 'PV automaat')
  const result = solarBreaker ? updateSolarInstallationCable(shapes, solarBreaker) : presentConnectionLabels(shapes)
  return result.map(shape => {
    if (shape.kind !== 'text' || shape.sourceLink?.role !== 'solar-ac-cable-label') return shape
    const bounds = oneWireLayoutBounds(shape)
    const cable = result.find((candidate): candidate is LineShape =>
      candidate.kind === 'line' && candidate.sourceLink?.role === 'solar-ac-cable')
    if (!cable) return shape
    const top = Math.min(cable.start.y, cable.end.y)
    const bottom = Math.max(cable.start.y, cable.end.y)
    const dy = (top + bottom) / 2 - (bounds.y + bounds.height / 2)
    const rightmostDevice = Math.max(cable.start.x, ...result.flatMap(candidate => {
      if (candidate.kind !== 'symbol') return []
      const body = oneWireLayoutBounds(candidate)
      return body.y < bounds.y + dy + bounds.height && body.y + body.height > bounds.y + dy
        ? [body.x + body.width] : []
    }))
    const dx = Math.max(0, rightmostDevice + 16 - bounds.x)
    return { ...shape, position: { x: shape.position.x + dx, y: shape.position.y + dy } }
  })
}

export const updateSolarInstallationCable = (shapes: readonly Shape[], breaker: SymbolShape): Shape[] => {
  const electrical = breaker.electrical
  const solar = electrical?.solar
  const explicitCable = solar && solar.kind !== 'panels' && solar.acCableDetails
  const defaultCable = explicitCable ? undefined : defaultPvCableForBreaker(electrical?.breakerCurrentA)
  const sectionMm2 = electrical?.cableSectionMm2 ?? defaultCable?.sectionMm2
  const conductors = electrical?.cableConductors ?? defaultCable?.conductors
  return presentConnectionLabels(shapes.map((shape) => {
    if (shape.kind === 'symbol' && shape.groupId === breaker.groupId &&
      shape.electrical?.solar && shape.electrical.solar.kind !== 'panels' &&
      typeof electrical?.breakerCurrentA === 'number') {
      return { ...shape, electrical: { ...shape.electrical,
        solar: { ...shape.electrical.solar, breakerCurrentA: electrical.breakerCurrentA } } }
    }
    if (shape.kind !== 'line' || shape.sourceLink?.role !== 'solar-ac-cable' ||
      shape.sourceLink.id !== breaker.id || !shape.connection) return shape
    return {
      ...shape,
      connection: {
        ...shape.connection,
        conductors,
        sectionMm2,
        cableType: electrical?.cableType,
        customCableType: electrical?.cableType === 'other' ? shape.connection.customCableType : undefined,
        installation: electrical?.cableInstallation,
        fireClass: electrical?.cableFireClass,
        hasProtectiveConductor: electrical?.hasProtectiveConductor ?? defaultHasProtectiveConductor(conductors)
      }
    }
  }))
}

export const preserveSolarBreakerSettings = (shapes: Shape[], previous?: SymbolShape): Shape[] => {
  const breaker = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol' && shape.name === 'PV automaat')
  if (!breaker || !previous?.electrical || !breaker.electrical) return shapes
  const solar = breaker.electrical.solar
  const explicitCable = solar && solar.kind !== 'panels' && solar.acCableDetails
  const electrical = { ...previous.electrical, ...breaker.electrical,
    cableConductors: explicitCable ? explicitCable.conductors : previous.electrical.cableConductors,
    cableSectionMm2: explicitCable ? explicitCable.sectionMm2 : previous.electrical.cableSectionMm2,
    cableType: explicitCable ? explicitCable.cableType : previous.electrical.cableType,
    cableFireClass: previous.electrical.cableFireClass,
    hasProtectiveConductor: explicitCable ? explicitCable.hasProtectiveConductor : previous.electrical.hasProtectiveConductor,
    breakerCurve: previous.electrical.breakerCurve ?? breaker.electrical.breakerCurve }
  const restored: SymbolShape = {
    ...breaker, electrical,
    bindingId: previous.bindingId, bindingLabelOffset: previous.bindingLabelOffset,
    symbolTextOverrides: { ...previous.symbolTextOverrides, ...breaker.symbolTextOverrides,
      'rated-current': `${electrical.breakerCurve ?? 'C'}${electrical.breakerCurrentA}A` }
  }
  return updateSolarInstallationCable(shapes.map((shape) => shape.id === breaker.id ? restored : shape), restored)
}

const solarTextAnchors = (shapes: readonly Shape[]) => {
  const result = new Map<string, { text: TextShape; anchor: Point }>()
  const symbols = new Map(shapes.filter((shape): shape is SymbolShape => shape.kind === 'symbol')
    .map((shape) => [shape.id, shape]))
  const panels = [...symbols.values()].filter((shape) => shape.name === 'Zonnepanelen')
  let precedingSymbol: SymbolShape | undefined
  for (const shape of shapes) {
    if (shape.kind === 'symbol') {
      precedingSymbol = shape
      continue
    }
    if (shape.kind === 'line') {
      precedingSymbol = undefined
      continue
    }
    if (shape.kind !== 'text') continue
    const role = shape.sourceLink?.role
    if (role === 'solar-ac-cable-label') {
      const cable = shapes.find((candidate): candidate is LineShape => candidate.kind === 'line' &&
        candidate.sourceLink?.role === 'solar-ac-cable' && candidate.sourceLink.id === shape.sourceLink?.id)
      if (cable) result.set(role, { text: shape, anchor: cable.start })
      continue
    }
    const symbol = shape.sourceLink ? symbols.get(shape.sourceLink.id) : precedingSymbol
    if (!symbol) continue
    const inferredRole = symbol.name === 'Zonnepanelen'
      ? /^\s*\d+\s*x\s+[\d.]+\s+Wp\s*=/i.test(shape.text) ? 'solar-panel-quantity' : 'solar-panel-description'
      : symbol.name === 'Omvormer' ? 'solar-inverter-description'
        : symbol.name === 'Batterij' ? 'solar-battery-description' : undefined
    const key = role === 'solar-string-label' ? `${role}:${panels.indexOf(symbol)}`
      : role === 'solar-panel-quantity' || role === 'solar-panel-description' ||
      role === 'solar-inverter-description' || role === 'solar-battery-description'
      ? role : !shape.sourceLink ? inferredRole : undefined
    if (key) result.set(key, { text: shape, anchor: symbol.position })
  }
  return result
}

export const preserveSolarTextPositions = (shapes: Shape[], previous: readonly Shape[]): Shape[] => {
  const old = solarTextAnchors(previous)
  const fresh = solarTextAnchors(shapes)
  const positions = new Map<string, Point>()
  for (const [role, current] of fresh) {
    const original = old.get(role)
    if (!original) continue
    positions.set(current.text.id, {
      x: original.text.position.x + (current.anchor.x - original.anchor.x),
      y: original.text.position.y + (current.anchor.y - original.anchor.y)
    })
  }
  return shapes.map((shape) => {
    const position = positions.get(shape.id)
    return shape.kind === 'text' && position ? { ...shape, position } : shape
  })
}

const solarElectricalLines = (panel: SolarPanel) => [
  panel.vmpV !== undefined ? `Vmp ${panel.vmpV} V${panel.impA !== undefined ? ` · Imp ${panel.impA} A` : ''} (STC)` : panel.impA !== undefined ? `Imp ${panel.impA} A (STC)` : '',
  panel.vocV !== undefined ? `Voc ${panel.vocV} V${panel.iscA !== undefined ? ` · Isc ${panel.iscA} A` : ''} (STC)` : panel.iscA !== undefined ? `Isc ${panel.iscA} A (STC)` : ''
]

export const solarInstallationPlacement = (
  shapes: readonly Shape[],
  occupied: readonly Shape[],
  rail: LineShape | undefined,
  area: { x: number; y: number; width: number; height: number },
  preferredTapX?: number
): number | undefined => {
  const boxes = shapes.map(oneWireLayoutBounds)
  const minX = Math.min(...boxes.map((box) => box.x))
  const maxX = Math.max(...boxes.map((box) => box.x + box.width))
  if (boxes.some((box) => box.y < area.y || box.y + box.height > area.y + area.height)) return undefined
  const obstacles = occupied.filter((shape) => !shape.hidden && shape.id !== rail?.id).map(oneWireLayoutBounds)
  const otherRails = occupied.filter((shape): shape is LineShape =>
    shape.kind === 'line' && shape.id !== rail?.id && !shape.hidden && isOneWireRailShape(shape))
  const firstLine = shapes.find((shape): shape is LineShape => shape.kind === 'line')
  const firstSymbol = shapes.find((shape): shape is SymbolShape => shape.kind === 'symbol')
  const tapX = firstLine?.start.x ?? (firstSymbol
    ? oneWireSymbolConnectionAnchors(firstSymbol).find((anchor) => anchor.side === 'top')?.point.x ?? firstSymbol.position.x
    : minX)
  const minDx = Math.max(0, area.x - minX)
  const maxDx = area.x + area.width - maxX
  const candidates = preferredTapX === undefined
    ? Array.from({ length: Math.max(0, Math.floor((maxDx - minDx) / 24) + 1) }, (_, index) => minDx + index * 24)
    : (() => {
        const preferredDx = Math.max(minDx, Math.min(maxDx, preferredTapX - tapX))
        const offsets = [0]
        for (let offset = 24; offset <= Math.max(preferredDx - minDx, maxDx - preferredDx); offset += 24) {
          offsets.push(offset, -offset)
        }
        return offsets.map((offset) => preferredDx + offset)
      })()
  for (const dx of candidates) {
    if (dx < minDx || dx > maxDx) continue
    if (rail) {
      const railLeft = Math.min(rail.start.x, rail.end.x, tapX + dx - 20)
      const railRight = Math.max(rail.start.x, rail.end.x, tapX + dx + 20)
      if (otherRails.some((other) => Math.abs(other.start.y - rail.start.y) < 16 &&
        Math.max(other.start.x, other.end.x) + 16 > railLeft && Math.min(other.start.x, other.end.x) - 16 < railRight)) continue
    }
    if (boxes.every((box) => obstacles.every((other) =>
      box.x + dx + box.width + 16 <= other.x || box.x + dx >= other.x + other.width + 16 ||
      box.y + box.height + 16 <= other.y || box.y >= other.y + other.height + 16))) return dx
  }
  return undefined
}
