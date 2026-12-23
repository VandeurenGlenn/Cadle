import type { ElectricalConnection } from '../model/electrical-connection.js'
import { cableLabelText, solarCableLabel, withCableFireClass } from '../model/cable-designation.js'
import type { Shape, TextShape } from '../model/types.js'
import { CABLE_LABEL_LIFT } from './protection-label-layout.js'
import { PAPER_WORLD_UNITS_PER_MM } from '../constants.js'

/** Match upward RCD feeds to the nearest circuit caption on their own rail. */
export const alignDifferentialCableLabels = (shapes: readonly Shape[]): Shape[] => {
  const captions = shapes.filter((s): s is TextShape => s.kind === 'text' && !s.hidden &&
    s.sourceLink?.role === 'cable-section' && s.rotation === -90 && s.textAnchor !== 'middle')
  return shapes.map(shape => {
    if (shape.kind !== 'line' || !shape.connection || shape.connection.labelOwner) return shape
    const role = shape.sourceLink?.role ?? ''
    if (role !== 'differential-wire' && !/^additional-differential-.*-outgoing$/.test(role)) return shape
    const next = shape.connection.via?.[0] ?? shape.end
    if (next.y >= shape.start.y || Math.abs(next.x - shape.start.x) > Math.abs(next.y - shape.start.y)) return shape
    const x = shape.start.x + 36
    const nearest = captions.reduce<TextShape | undefined>((best, caption) => {
      if (!shape.oneWireRailId || caption.oneWireRailId !== shape.oneWireRailId ||
        Math.abs(caption.position.y - shape.start.y) > 3 * PAPER_WORLD_UNITS_PER_MM + CABLE_LABEL_LIFT) return best
      return !best || Math.abs(caption.position.x - x) < Math.abs(best.position.x - x) ? caption : best
    }, undefined)
    return { ...shape, cableLabelPosition: { x, y: nearest?.position.y ?? shape.start.y - CABLE_LABEL_LIFT } }
  })
}

export const meterCableLabel = (
  cable?: Pick<ElectricalConnection, 'conductors' | 'sectionMm2' | 'cableType' | 'fireClass'>
) => cable?.conductors && cable.sectionMm2 && cable.cableType && cable.cableType !== 'none'
  ? cableLabelText(cable, 'x') : 'Meter-kastkabel:\nnog op te geven'

/** Connection properties own their caption, including after regeneration. */
export const presentConnectionLabels = (shapes: readonly Shape[]): Shape[] => {
  const owners = new Map<string, ElectricalConnection>()
  const key = (shape: Shape, owner: string) => `${owner}:${shape.sourceLink?.kind}:${shape.sourceLink?.id}:${shape.oneWireRailId ?? ''}`
  for (const shape of shapes) {
    if (shape.kind !== 'line' || !shape.connection?.labelOwner || !shape.sourceLink) continue
    const ownerKey = key(shape, shape.connection.labelOwner)
    if (!owners.has(ownerKey) || shape.connection.name) owners.set(ownerKey, shape.connection)
  }
  const solarSymbols = new Map(shapes.flatMap(shape => shape.kind === 'symbol' && shape.electrical?.solar
    ? [[shape.id, shape.electrical.solar] as const] : []))
  return shapes.map((shape) => {
    if (shape.kind === 'line' && shape.sourceLink?.role === 'solar-inverter-to-panels' &&
      shape.connection && !shape.connection.solarDc) {
      return { ...shape, connection: { ...shape.connection, solarDc: true } }
    }
    if (shape.kind !== 'text') return shape
    const role = shape.sourceLink?.role
    if ((role === 'solar-panel-description' || role === 'solar-battery-description') && !shape.text.includes('AREI:')) {
      const solar = solarSymbols.get(shape.sourceLink!.id)
      const details = role === 'solar-panel-description'
        ? solar && solar.kind !== 'inverter' ? solar.pvCableDetails : undefined
        : solar && solar.kind !== 'panels' ? solar.battery?.dcCableDetails : undefined
      if (solar && !details) {
        return { ...shape, text: `${shape.text}\nAREI: controleer DC-type,\nsectie, aders en plaatsingswijze` }
      }
    }
    const owner = shape.sourceLink?.role === 'cable-section' ? 'circuit'
      : shape.sourceLink?.role === 'incoming-cable-label' ? 'topology'
      : shape.sourceLink?.role === 'meter-cable-label' ? 'meter'
      : shape.sourceLink?.role === 'solar-cable-label' ? 'solar'
      : shape.sourceLink?.role === 'solar-ac-cable-label' ? 'solar-installation' : null
    if (!owner) return shape
    const connection = owners.get(key(shape, owner))
    if (!connection) return shape
    const text = owner === 'solar' ? `PV-kabel AC:\n${solarCableLabel(connection)}`
      : owner === 'solar-installation' ? solarCableLabel(connection)
      : connection.name?.trim() ? withCableFireClass(connection.name.trim(), connection.fireClass)
      : shape.sourceLink?.role === 'meter-cable-label' ? meterCableLabel(connection)
      : owner === 'topology' ? cableLabelText(connection, 'x') : cableLabelText(connection)
    const hidden = connection.showLabel === false
    return shape.text === text && Boolean(shape.hidden) === hidden ? shape : { ...shape, text, hidden }
  })
}
