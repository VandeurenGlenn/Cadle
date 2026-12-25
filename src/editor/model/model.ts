import type { ImageShape, LineShape, Point, RectShape, Shape, SymbolShape, TextShape } from './types.js'
import { defaultRcdTypeForDevice, rcdTypeFromLabel, sanitizeElectricalMetadata } from './electrical.js'
import { appliancePaperScale, revisedGroundPlanDefaultScale, renderedSymbolScale, resizedSymbolStrokeWidth } from './symbol-scale.js'
import { migrateProtectionDescriptions } from '../layout/protection-descriptions.js'
import { connectionBounds, sanitizeConnection } from './electrical-connection.js'
import { compactUnusedHeatingManifolds, sanitizeHeating } from '../heating-plan.js'
import { paperTextBounds, paperTextLinesForShape } from '../layout/paper-text-layout.js'
import { sanitizeRoomLabel } from '../room-labels.js'
import { fixtures } from '../sanitary-fixtures.js'
import { isSocketSymbol, socketCopyOffsets, socketCount } from '../socket-multiplicity.js'
import { isRoofPattern, oppositeRoofVariant } from '../roof-geometry.js'
import { isStairVariant } from './stair-geometry.js'
import { sanitizeStairRoute } from './stair-route.js'
import { isDrivewayMaterial, sanitizeDrivewayRoute } from './driveway.js'

export const clonePoint = (point: Point): Point => ({ x: point.x, y: point.y })

export const samePoint = (a: Point | null, b: Point | null): boolean => {
  if (!a && !b) return true
  if (!a || !b) return false
  return a.x === b.x && a.y === b.y
}

export const lineMetrics = (shape: LineShape) => {
  const dx = shape.end.x - shape.start.x
  const dy = shape.end.y - shape.start.y
  const length = Math.hypot(dx, dy)
  const ux = length > 0 ? dx / length : 1
  const uy = length > 0 ? dy / length : 0
  const nx = -uy
  const ny = ux
  return { dx, dy, length, ux, uy, nx, ny }
}

export const slidingDoorGeometry = (shape: LineShape) => {
  const { length, ux, uy, nx, ny } = lineMetrics(shape)
  const side = shape.flipSide ? -1 : 1
  const offset = 12 * side
  const midpoint = {
    x: (shape.start.x + shape.end.x) / 2 - nx * 14 * side,
    y: (shape.start.y + shape.end.y) / 2 - ny * 14 * side
  }
  const arrowHalfLength = Math.min(40, length * 0.3)
  const arrowTip = {
    x: midpoint.x + ux * arrowHalfLength,
    y: midpoint.y + uy * arrowHalfLength
  }
  const arrowHeadLength = Math.min(8, arrowHalfLength / 2)
  const arrowHeadWidth = Math.min(5, arrowHalfLength / 3)
  const point = (anchor: Point, distance: number) =>
    `${anchor.x + nx * distance} ${anchor.y + ny * distance}`
  return {
    leafStart: { x: shape.start.x + nx * offset, y: shape.start.y + ny * offset },
    leafEnd: { x: shape.end.x + nx * offset, y: shape.end.y + ny * offset },
    panelPath: `M ${point(shape.start, offset - 3)} L ${point(shape.end, offset - 3)} L ${point(shape.end, offset + 3)} L ${point(shape.start, offset + 3)} Z`,
    jambPath: `M ${point(shape.start, -6)} L ${point(shape.start, 6)} M ${point(shape.end, -6)} L ${point(shape.end, 6)}`,
    arrowStart: { x: midpoint.x - ux * arrowHalfLength, y: midpoint.y - uy * arrowHalfLength },
    arrowTip,
    arrowHeadStart: {
      x: arrowTip.x - ux * arrowHeadLength + nx * arrowHeadWidth,
      y: arrowTip.y - uy * arrowHeadLength + ny * arrowHeadWidth
    },
    arrowHeadEnd: {
      x: arrowTip.x - ux * arrowHeadLength - nx * arrowHeadWidth,
      y: arrowTip.y - uy * arrowHeadLength - ny * arrowHeadWidth
    }
  }
}

export const slidingWindowGeometry = (shape: LineShape) => {
  const { length, ux, uy, nx, ny } = lineMetrics(shape)
  const midpoint = {
    x: (shape.start.x + shape.end.x) / 2 - nx * 18,
    y: (shape.start.y + shape.end.y) / 2 - ny * 18
  }
  const panelOffset = 4
  const arrowHalfLength = Math.min(40, length * 0.3)
  const arrowTip = {
    x: midpoint.x + ux * arrowHalfLength,
    y: midpoint.y + uy * arrowHalfLength
  }
  const arrowHeadLength = Math.min(8, arrowHalfLength / 2)
  const arrowHeadWidth = Math.min(5, arrowHalfLength / 3)
  const point = (fraction: number, offset: number): Point => ({
    x: shape.start.x + ux * length * fraction + nx * offset,
    y: shape.start.y + uy * length * fraction + ny * offset
  })
  const coordinates = (fraction: number, offset: number) => {
    const p = point(fraction, offset)
    return `${p.x} ${p.y}`
  }
  return {
    upperStart: point(0, panelOffset),
    upperEnd: point(0.55, panelOffset),
    lowerStart: point(0.45, -panelOffset),
    lowerEnd: point(1, -panelOffset),
    panelPath: `M ${coordinates(0, 1)} L ${coordinates(0.55, 1)} L ${coordinates(0.55, 7)} L ${coordinates(0, 7)} Z M ${coordinates(0.45, -7)} L ${coordinates(1, -7)} L ${coordinates(1, -1)} L ${coordinates(0.45, -1)} Z`,
    jambPath: `M ${coordinates(0, -8)} L ${coordinates(0, 8)} M ${coordinates(1, -8)} L ${coordinates(1, 8)}`,
    arrowStart: { x: midpoint.x - ux * arrowHalfLength, y: midpoint.y - uy * arrowHalfLength },
    arrowTip,
    arrowHeadStart: {
      x: arrowTip.x - ux * arrowHeadLength + nx * arrowHeadWidth,
      y: arrowTip.y - uy * arrowHeadLength + ny * arrowHeadWidth
    },
    arrowHeadEnd: {
      x: arrowTip.x - ux * arrowHeadLength - nx * arrowHeadWidth,
      y: arrowTip.y - uy * arrowHeadLength - ny * arrowHeadWidth
    }
  }
}

export const scalePoint = (point: Point, scaleX: number, scaleY: number): Point => ({
  x: point.x * scaleX,
  y: point.y * scaleY
})

/** Font selectors allow ordinary named/quoted font lists, never arbitrary CSS. */
export const sanitizeTextFontFamily = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const font = value.trim()
  return font.length > 0 && font.length <= 160 && /^[\p{L}\p{N} _,'"-]+$/u.test(font) ? font : undefined
}
export const sanitizeTextLetterSpacing = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(-10, Math.min(10, value)) : undefined
export const textShapeStyle = (shape: TextShape): string => {
  const font = sanitizeTextFontFamily(shape.fontFamily), spacing = sanitizeTextLetterSpacing(shape.letterSpacing)
  const size = 18 * (Number.isFinite(shape.scale) && shape.scale! > 0 ? shape.scale! : 1)
  return [
    ...(font ? [`font-family: ${font}`] : []),
    ...(typeof shape.fontWeight === 'number' && Number.isFinite(shape.fontWeight) ? [`font-weight: ${Math.max(100, Math.min(900, shape.fontWeight))}`] : []),
    ...(spacing !== undefined ? [`letter-spacing: ${spacing}px`] : []),
    `font-size: ${size}px`,
    ...(typeof shape.strokeWidth === 'number' && Number.isFinite(shape.strokeWidth) ? [`stroke-width: ${Math.max(.5, shape.strokeWidth)}px`] : [])
  ].join('; ') + ';'
}
const copyTextTypography = (source: { fontFamily?: unknown; letterSpacing?: unknown }, target: TextShape) => {
  const font = sanitizeTextFontFamily(source.fontFamily), spacing = sanitizeTextLetterSpacing(source.letterSpacing)
  if (font !== undefined) target.fontFamily = font
  if (spacing !== undefined) target.letterSpacing = spacing
}

export const isPoint = (value: unknown): value is Point => {
  if (!value || typeof value !== 'object') return false
  const point = value as { x?: unknown; y?: unknown }
  return (
    typeof point.x === 'number' && Number.isFinite(point.x) && typeof point.y === 'number' && Number.isFinite(point.y)
  )
}

const copyGeneratedMetadata = (
  source: {
    sanitary?: unknown
    waterPipe?: unknown
    feedKind?: unknown
    feedRiseM?: unknown
    roomName?: unknown
    roomLabel?: unknown
    heating?: unknown
    heatingObstacle?: unknown
    generationKey?: unknown
    sourceLink?: unknown
    oneWireRailId?: unknown
    oneWireSourceSignature?: unknown
    hidden?: unknown
    locked?: unknown
    stairRoute?: unknown
    stairClipAtWalls?: unknown
    drivewayRoute?: unknown
    drivewayMaterial?: unknown
    drivewayCurved?: unknown
    drivewayClosed?: unknown
  },
  target: Shape
): void => {
  if (typeof source.roomName === 'string' && source.roomName.trim()) target.roomName = source.roomName.trim().slice(0, 100)
  if (target.kind === 'rect' && isStairVariant(target.variant)) {
    if (target.variant === 'stairs-route') target.stairRoute = sanitizeStairRoute(source.stairRoute)
    if (typeof source.stairClipAtWalls === 'boolean') target.stairClipAtWalls = source.stairClipAtWalls
  }
  if (target.kind === 'rect' && target.variant === 'driveway-route') {
    target.drivewayRoute = sanitizeDrivewayRoute(source.drivewayRoute, source.drivewayClosed === true)
    if (isDrivewayMaterial(source.drivewayMaterial)) target.drivewayMaterial = source.drivewayMaterial
    if (typeof source.drivewayCurved === 'boolean') target.drivewayCurved = source.drivewayCurved
    if (source.drivewayClosed === true) target.drivewayClosed = true
  }
  if (target.kind === 'text') {
    const label = sanitizeRoomLabel(source.roomLabel)
    if (label) { target.roomLabel = label; target.text = `${label.id}\n${label.name}` }
  }
  const heating = target.kind === 'rect' ? sanitizeHeating(source.heating) : undefined
  if (heating) target.heating = heating
  if (target.kind === 'line' && (source.waterPipe === 'cold' || source.waterPipe === 'hot' || source.waterPipe === 'rain')) target.waterPipe = source.waterPipe
  if(target.kind==='line' && (source.feedKind==='cold'||source.feedKind==='hot'||source.feedKind==='supply'||source.feedKind==='return')) {
    target.feedKind=source.feedKind
    if(typeof source.feedRiseM==='number' && Number.isFinite(source.feedRiseM) && source.feedRiseM>=0 && source.feedRiseM<=100) target.feedRiseM=source.feedRiseM
  }
  if (target.kind === 'rect' && !heating && typeof source.sanitary === 'string' && Object.hasOwn(fixtures,source.sanitary)) target.sanitary = source.sanitary as RectShape['sanitary']
  if (source.hidden === true) target.hidden = true
  if (source.locked === true) target.locked = true
  if (typeof source.heatingObstacle === 'boolean') target.heatingObstacle = source.heatingObstacle
  if (typeof source.generationKey === 'string' && source.generationKey.trim()) {
    target.generationKey = source.generationKey.trim()
  }
  if (typeof source.oneWireRailId === 'string' && source.oneWireRailId.trim()) {
    target.oneWireRailId = source.oneWireRailId.trim()
  }
  if (typeof source.oneWireSourceSignature === 'string') {
    target.oneWireSourceSignature = source.oneWireSourceSignature
  }
  if (source.sourceLink && typeof source.sourceLink === 'object') {
    const link = source.sourceLink as { kind?: unknown; id?: unknown; role?: unknown }
    if (
      (link.kind === 'board' || link.kind === 'circuit' || link.kind === 'device') &&
      typeof link.id === 'string' &&
      link.id.trim() &&
      typeof link.role === 'string' &&
      link.role.trim()
    ) {
      target.sourceLink = { kind: link.kind, id: link.id.trim(), role: link.role.trim() }
    }
  }
}

const currentSymbolPath = (path: string, name: string): string => {
  if (/symbols\/one-wire\/custom breaker\.svg$/i.test(path)) {
    return 'symbols/Protection devices/Automaat.svg'
  }
  if (/symbols\/one-wire\/custom residual-current circuit breaker\.svg$/i.test(path)) {
    return 'symbols/Protection devices/Residual-current circuit breaker.svg'
  }
  return /^data:image\/svg\+xml(?:;|,)/i.test(path) && name.trim().toLowerCase() === 'spot'
    ? 'symbols/Consumption appliances/Spot.svg'
    : path
}

const migratedSymbolScale = (path: string, scale: number, groupId: unknown, context?: 'groundplan' | 'onewire'): number => {
  if (context === 'onewire' || (typeof groupId === 'string' &&
    (groupId.startsWith('onewire-') || groupId.startsWith('solar-installation-')))) return scale
  if (context === 'groundplan') {
    const revised = revisedGroundPlanDefaultScale(path, scale)
    if (revised !== null) return revised
  }
  const applianceScale = appliancePaperScale(path)
  if (applianceScale !== null && (scale === 1 || scale === 1.15)) return applianceScale
  if (/\/consumption appliances\/wall light\.svg$/i.test(path)) {
    return scale === 1 || scale === 1.2 || scale === 1.3 || scale === 1.4 ? 1.5 : scale
  }
  if (/\/consumption appliances\/fluorescent lamp\.svg$/i.test(path)) return scale === 1 ? 2 : scale
  if (/\/electrical devices\/distribution board\.svg$/i.test(path)) return scale === 1 ? 2 : scale
  if (/\/photovoltaic devices[^/]*\/battery bank\.svg$/i.test(path)) return scale === 1 ? 2 : scale
  if (/\/photovoltaic devices[^/]*\/inverter\.svg$/i.test(path)) {
    return scale === 1 || scale === 1.6 || scale === 2 ? 1.4 : scale
  }
  if (!/\/switches\//i.test(path)) return scale
  if (/double push button\.svg$/i.test(path)) return scale === 0.8 || scale === 1.3 ? 1.25 : scale
  if (/push button\.svg$/i.test(path)) return scale === 1.3 ? 0.8 : scale
  if (/dual switch, single casing\.svg$/i.test(path)) return scale === 1.3 ? 1.15 : scale
  if (/(?:change over|intermediate switch).*\.svg$/i.test(path)) return scale === 1.3 ? 1.7 : scale
  return scale === 1.7 ? 1.3 : scale
}

export const sanitizeShapes = (values: unknown[], context?: 'groundplan' | 'onewire'): Shape[] => {
  const shapes: Shape[] = []
  for (const value of values) {
    if (!value || typeof value !== 'object') continue
    const raw = value as {
      id?: unknown
      kind?: unknown
      sanitary?: unknown
      waterPipe?: unknown
      feedKind?: unknown
      feedRiseM?: unknown
      start?: unknown
      end?: unknown
      position?: unknown
      text?: unknown
      name?: unknown
      path?: unknown
      symbolTextOverrides?: unknown
      connection?: unknown
      electrical?: unknown
      scale?: unknown
      width?: unknown
      height?: unknown
      rotation?: unknown
      variant?: unknown
      roofPattern?: unknown
      stairRoute?: unknown
      stairClipAtWalls?: unknown
      drivewayRoute?: unknown
      drivewayMaterial?: unknown
      drivewayCurved?: unknown
      drivewayClosed?: unknown
      fill?: unknown
      stroke?: unknown
      strokeWidth?: unknown
      fontFamily?: unknown
      fontWeight?: unknown
      letterSpacing?: unknown
      energyFlow?: unknown
      energySource?: unknown
      textAnchor?: unknown
      flipX?: unknown
      flipY?: unknown
      wallId?: unknown
      roomName?: unknown
      doorStyle?: unknown
      windowStyle?: unknown
      roomLabel?: unknown
      bindingId?: unknown
      groupId?: unknown
      bindingLabelOffset?: unknown
      catalogShapes?: unknown
      generationKey?: unknown
      sourceLink?: unknown
      oneWireRailId?: unknown
      oneWireConnectionAxis?: unknown
      hidden?: unknown
      locked?: unknown
      heatingObstacle?: unknown
    }
    if (typeof raw.id !== 'string' || !raw.id) continue
    if (typeof raw.kind !== 'string') continue

    if (
      (raw.kind === 'wall' ||
        raw.kind === 'line' ||
        raw.kind === 'door' ||
        raw.kind === 'window' ||
        raw.kind === 'gate') &&
      isPoint(raw.start) &&
      isPoint(raw.end)
    ) {
      const line: LineShape = {
        id: raw.id,
        kind: raw.kind,
        start: clonePoint(raw.start),
        end: clonePoint(raw.end)
      }
      if (raw.kind === 'line') line.connection = sanitizeConnection(raw.connection)
      if (typeof raw.scale === 'number' && Number.isFinite(raw.scale)) line.scale = Math.max(0.1, raw.scale)
      if (typeof raw.rotation === 'number' && Number.isFinite(raw.rotation)) line.rotation = raw.rotation
      if (raw.flipX === true) line.flipX = true
      if (raw.flipY === true) line.flipY = true
      if (typeof raw.wallId === 'string' && raw.wallId.trim()) line.wallId = raw.wallId.trim()
      if (raw.kind === 'door' && raw.doorStyle === 'sliding') line.doorStyle = 'sliding'
      if (raw.kind === 'window' && raw.windowStyle === 'sliding') line.windowStyle = 'sliding'
      if ((raw as { flipSide?: unknown }).flipSide === true) line.flipSide = true
      if (typeof raw.stroke === 'string' && raw.stroke) line.stroke = raw.stroke
      if (typeof raw.strokeWidth === 'number' && Number.isFinite(raw.strokeWidth)) {
        line.strokeWidth = Math.max(0.5, raw.strokeWidth)
      }
      if (raw.energyFlow === 'forward' || raw.energyFlow === 'reverse' || raw.energyFlow === 'bidirectional') {
        line.energyFlow = raw.energyFlow
      }
      if (raw.energySource === 'default' || raw.energySource === 'generator' || raw.energySource === 'mixed') {
        line.energySource = raw.energySource
      }
      if (typeof raw.bindingId === 'string' && raw.bindingId.trim()) line.bindingId = raw.bindingId.trim().toUpperCase()
      if (typeof raw.groupId === 'string' && raw.groupId.trim()) line.groupId = raw.groupId.trim()
      if (isPoint(raw.bindingLabelOffset)) line.bindingLabelOffset = clonePoint(raw.bindingLabelOffset)
      copyGeneratedMetadata(raw, line)
      shapes.push(line)
      continue
    }

    if (raw.kind === 'rect' && isPoint(raw.start) && isPoint(raw.end)) {
      if (raw.variant === 'stairs-route' && !sanitizeStairRoute(raw.stairRoute)) continue
      if (raw.variant === 'driveway-route' && (!sanitizeDrivewayRoute(raw.drivewayRoute, raw.drivewayClosed === true) || raw.start.x === raw.end.x || raw.start.y === raw.end.y)) continue
      const rect: RectShape = {
        id: raw.id,
        kind: 'rect',
        start: clonePoint(raw.start),
        end: clonePoint(raw.end)
      }
      if (raw.variant === 'circle' || raw.variant === 'arc' || raw.variant === 'rect' || raw.variant === 'built-in-cabinet' || raw.variant === 'driveway-route' || isStairVariant(raw.variant) || raw.variant === 'roof-left' || raw.variant === 'roof-straight' || raw.variant === 'roof-right') rect.variant = raw.variant
      if (isRoofPattern(raw.roofPattern) && (rect.variant === 'roof-left' || rect.variant === 'roof-straight' || rect.variant === 'roof-right')) {
        rect.roofPattern = raw.roofPattern
      }
      if (typeof raw.scale === 'number' && Number.isFinite(raw.scale)) rect.scale = Math.max(0.1, raw.scale)
      if (typeof raw.rotation === 'number' && Number.isFinite(raw.rotation)) rect.rotation = raw.rotation
      if (raw.flipX === true && (rect.variant === 'roof-left' || rect.variant === 'roof-straight' || rect.variant === 'roof-right')) {
        rect.variant = oppositeRoofVariant(rect.variant)
      } else if (raw.flipX === true) rect.flipX = true
      if (raw.flipY === true && rect.variant !== 'roof-left' && rect.variant !== 'roof-straight' && rect.variant !== 'roof-right') rect.flipY = true
      const fill = raw.fill
      if (typeof fill === 'string' && fill) rect.fill = fill
      const stroke = raw.stroke
      if (typeof stroke === 'string' && stroke) rect.stroke = stroke
      if (typeof raw.strokeWidth === 'number' && Number.isFinite(raw.strokeWidth)) {
        rect.strokeWidth = Math.max(0.5, raw.strokeWidth)
      }
      if (typeof raw.bindingId === 'string' && raw.bindingId.trim()) rect.bindingId = raw.bindingId.trim().toUpperCase()
      if (typeof raw.groupId === 'string' && raw.groupId.trim()) rect.groupId = raw.groupId.trim()
      if (isPoint(raw.bindingLabelOffset)) rect.bindingLabelOffset = clonePoint(raw.bindingLabelOffset)
      copyGeneratedMetadata(raw, rect)
      if (rect.sanitary) rect.heatingObstacle = false
      shapes.push(rect)
      continue
    }

    if (raw.kind === 'text' && isPoint(raw.position) && typeof raw.text === 'string') {
      const text: TextShape = {
        id: raw.id,
        kind: 'text',
        position: clonePoint(raw.position),
        text: raw.text,
        scale: typeof raw.scale === 'number' && Number.isFinite(raw.scale) && raw.scale > 0 ? raw.scale : 1
      }
      if (typeof raw.rotation === 'number' && Number.isFinite(raw.rotation)) text.rotation = raw.rotation
      const fill = raw.fill
      if (typeof fill === 'string' && fill) text.fill = fill
      const stroke = raw.stroke
      if (typeof stroke === 'string' && stroke) text.stroke = stroke
      if (typeof raw.strokeWidth === 'number' && Number.isFinite(raw.strokeWidth)) {
        text.strokeWidth = Math.max(0.5, raw.strokeWidth)
      }
      copyTextTypography(raw, text)
      if (typeof raw.fontWeight === 'number' && Number.isFinite(raw.fontWeight)) {
        text.fontWeight = Math.max(100, Math.min(900, raw.fontWeight))
      }
      if (raw.textAnchor === 'start' || raw.textAnchor === 'middle' || raw.textAnchor === 'end') {
        text.textAnchor = raw.textAnchor
      }
      if (raw.flipX === true) text.flipX = true
      if (raw.flipY === true) text.flipY = true
      if (typeof raw.bindingId === 'string' && raw.bindingId.trim()) text.bindingId = raw.bindingId.trim().toUpperCase()
      if (typeof raw.groupId === 'string' && raw.groupId.trim()) text.groupId = raw.groupId.trim()
      if (isPoint(raw.bindingLabelOffset)) text.bindingLabelOffset = clonePoint(raw.bindingLabelOffset)
      copyGeneratedMetadata(raw, text)
      shapes.push(text)
      continue
    }

    if (
      raw.kind === 'symbol' &&
      isPoint(raw.position) &&
      typeof raw.name === 'string' &&
      typeof raw.path === 'string'
    ) {
      const path = currentSymbolPath(raw.path, raw.name)
      const symbol: SymbolShape = {
        id: raw.id,
        kind: 'symbol',
        position: clonePoint(raw.position),
        name: path !== raw.path ? 'Spot' : raw.name,
        path,
        scale:
          typeof raw.scale === 'number' && Number.isFinite(raw.scale) && raw.scale > 0
            ? migratedSymbolScale(path, raw.scale, raw.groupId, context)
            : 1
      }
      if (typeof raw.rotation === 'number' && Number.isFinite(raw.rotation)) symbol.rotation = raw.rotation
      if (raw.oneWireConnectionAxis === 'crosswise') symbol.oneWireConnectionAxis = 'crosswise'
      if (raw.flipX === true) symbol.flipX = true
      if (raw.flipY === true) symbol.flipY = true
      if (typeof raw.fill === 'string' && raw.fill) symbol.fill = raw.fill
      if (typeof raw.stroke === 'string' && raw.stroke) symbol.stroke = raw.stroke
      if (typeof raw.strokeWidth === 'number' && Number.isFinite(raw.strokeWidth)) {
        symbol.strokeWidth =
          /\/photovoltaic devices[^/]*\/battery bank\.svg$/i.test(path) && raw.strokeWidth === 6
            ? 5
            : /\/photovoltaic devices[^/]*\/inverter\.svg$/i.test(path) && raw.strokeWidth === 1.35
              ? 1.15
              : Math.max(appliancePaperScale(path) !== null ? 0.01 : 0.5, raw.strokeWidth)
        if (typeof raw.scale === 'number' && symbol.scale !== raw.scale &&
          (appliancePaperScale(path) !== null || (context === 'groundplan' && revisedGroundPlanDefaultScale(path, raw.scale) !== null))) {
          symbol.strokeWidth = resizedSymbolStrokeWidth({ path, scale: raw.scale, strokeWidth: symbol.strokeWidth }, symbol.scale)
        }
      }
      if (typeof raw.bindingId === 'string' && raw.bindingId.trim())
        symbol.bindingId = raw.bindingId.trim().toUpperCase()
      if (typeof raw.groupId === 'string' && raw.groupId.trim()) symbol.groupId = raw.groupId.trim()
      if (raw.symbolTextOverrides && typeof raw.symbolTextOverrides === 'object') {
        const entries = Object.entries(raw.symbolTextOverrides)
          .filter(
            (entry): entry is [string, string] =>
              typeof entry[0] === 'string' && Boolean(entry[0].trim()) && typeof entry[1] === 'string'
          )
          .map(([key, text]) => [key.trim(), text] as const)
        if (entries.length) symbol.symbolTextOverrides = Object.fromEntries(entries)
      }
      const electrical = sanitizeElectricalMetadata(raw.electrical)
      if (electrical?.solar && electrical.solar.kind !== 'panels' && electrical.solar.battery &&
        symbol.path === 'symbols/Photovoltaic devices (≠AREI)/Inverter.svg') {
        symbol.path = 'symbols/Photovoltaic devices (≠AREI)/Bidirectional inverter.svg'
        symbol.rotation = ((symbol.rotation ?? 0) + 180) % 360
      }
      if (electrical && !electrical.rcdType) {
        electrical.rcdType = rcdTypeFromLabel(symbol.symbolTextOverrides?.['rcd-type']) ?? defaultRcdTypeForDevice(symbol.name, symbol.path)
      }
      if (electrical) symbol.electrical = electrical
      if (isPoint(raw.bindingLabelOffset)) symbol.bindingLabelOffset = clonePoint(raw.bindingLabelOffset)
      if (Array.isArray(raw.catalogShapes)) {
        symbol.catalogShapes = sanitizeShapes(raw.catalogShapes)
      }
      copyGeneratedMetadata(raw, symbol)
      if (
        symbol.sourceLink?.role === 'breaker' &&
        /protection devices\/(?:automaat|residual-current circuit breaker)\.svg$/i.test(symbol.path)
      ) {
        symbol.symbolTextOverrides = {
          ...(symbol.symbolTextOverrides ?? {}),
          poles: '',
          phase: '',
          'rated-current': '',
          ...(symbol.path.toLowerCase().includes('residual-current') ? { 'residual-current': '', 'rcd-type': '' } : {})
        }
      }
      shapes.push(symbol)
      continue
    }

    if (
      raw.kind === 'image' &&
      isPoint(raw.position) &&
      typeof raw.name === 'string' &&
      typeof raw.path === 'string' &&
      typeof raw.width === 'number' &&
      Number.isFinite(raw.width) &&
      raw.width > 0 &&
      typeof raw.height === 'number' &&
      Number.isFinite(raw.height) &&
      raw.height > 0
    ) {
      const image: ImageShape = {
        id: raw.id,
        kind: 'image',
        position: clonePoint(raw.position),
        name: raw.name,
        path: raw.path,
        width: raw.width,
        height: raw.height
      }
      if (typeof raw.rotation === 'number' && Number.isFinite(raw.rotation)) image.rotation = raw.rotation
      if (raw.flipX === true) image.flipX = true
      if (raw.flipY === true) image.flipY = true
      if (typeof raw.strokeWidth === 'number' && Number.isFinite(raw.strokeWidth)) {
        image.strokeWidth = Math.max(0.5, raw.strokeWidth)
      }
      if (typeof raw.bindingId === 'string' && raw.bindingId.trim())
        image.bindingId = raw.bindingId.trim().toUpperCase()
      if (typeof raw.groupId === 'string' && raw.groupId.trim()) image.groupId = raw.groupId.trim()
      if (isPoint(raw.bindingLabelOffset)) image.bindingLabelOffset = clonePoint(raw.bindingLabelOffset)
      copyGeneratedMetadata(raw, image)
      shapes.push(image)
    }
  }
  return migrateProtectionDescriptions(context === 'groundplan' ? compactUnusedHeatingManifolds(shapes) : shapes)
}

export const cloneShape = (shape: Shape): Shape => {
  switch (shape.kind) {
    case 'wall':
    case 'line':
    case 'door':
    case 'window':
    case 'gate': {
      const cloned: LineShape = {
        id: shape.id,
        kind: shape.kind,
        start: clonePoint(shape.start),
        end: clonePoint(shape.end)
      }
      if (typeof shape.scale === 'number') cloned.scale = shape.scale
      if (typeof shape.rotation === 'number') cloned.rotation = shape.rotation
      if (shape.flipX) cloned.flipX = true
      if (shape.flipY) cloned.flipY = true
      if (shape.wallId) cloned.wallId = shape.wallId
      if (shape.flipSide) cloned.flipSide = true
      if (shape.doorStyle) cloned.doorStyle = shape.doorStyle
      if (shape.windowStyle) cloned.windowStyle = shape.windowStyle
      if (shape.stroke) cloned.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') cloned.strokeWidth = shape.strokeWidth
      if (shape.energyFlow) cloned.energyFlow = shape.energyFlow
      if (shape.energySource) cloned.energySource = shape.energySource
      if (shape.connection) cloned.connection = sanitizeConnection(shape.connection)
      if (shape.bindingId) cloned.bindingId = shape.bindingId
      if (shape.groupId) cloned.groupId = shape.groupId
      if (shape.bindingLabelOffset) cloned.bindingLabelOffset = { ...shape.bindingLabelOffset }
      copyGeneratedMetadata(shape, cloned)
      return cloned
    }
    case 'rect': {
      const rect: RectShape = {
        id: shape.id,
        kind: 'rect',
        start: clonePoint(shape.start),
        end: clonePoint(shape.end)
      }
      if (shape.variant) rect.variant = shape.variant
      if (shape.roofPattern) rect.roofPattern = shape.roofPattern
      if (typeof shape.scale === 'number') rect.scale = shape.scale
      if (shape.rotation) rect.rotation = shape.rotation
      if (shape.flipX) rect.flipX = true
      if (shape.flipY) rect.flipY = true
      if (shape.fill) rect.fill = shape.fill
      if (shape.stroke) rect.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') rect.strokeWidth = shape.strokeWidth
      if (shape.bindingId) rect.bindingId = shape.bindingId
      if (shape.groupId) rect.groupId = shape.groupId
      if (shape.bindingLabelOffset) rect.bindingLabelOffset = { ...shape.bindingLabelOffset }
      copyGeneratedMetadata(shape, rect)
      return rect
    }
    case 'text': {
      const text: TextShape = {
        id: shape.id,
        kind: 'text',
        position: clonePoint(shape.position),
        text: shape.text,
        scale: shape.scale ?? 1
      }
      copyTextTypography(shape, text)
      if (typeof shape.fontWeight === 'number') text.fontWeight = shape.fontWeight
      if (shape.rotation) text.rotation = shape.rotation
      if (shape.fill) text.fill = shape.fill
      if (shape.stroke) text.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') text.strokeWidth = shape.strokeWidth
      if (shape.textAnchor) text.textAnchor = shape.textAnchor
      if (shape.flipX) text.flipX = true
      if (shape.flipY) text.flipY = true
      if (shape.bindingId) text.bindingId = shape.bindingId
      if (shape.groupId) text.groupId = shape.groupId
      if (shape.bindingLabelOffset) text.bindingLabelOffset = { ...shape.bindingLabelOffset }
      copyGeneratedMetadata(shape, text)
      return text
    }
    case 'symbol': {
      const symbol: SymbolShape = {
        id: shape.id,
        kind: 'symbol',
        position: clonePoint(shape.position),
        name: shape.name,
        path: shape.path,
        scale: shape.scale
      }
      if (shape.symbolTextOverrides) symbol.symbolTextOverrides = { ...shape.symbolTextOverrides }
      if (shape.electrical) symbol.electrical = structuredClone(shape.electrical)
      if (shape.oneWireConnectionAxis) symbol.oneWireConnectionAxis = shape.oneWireConnectionAxis
      if (shape.catalogShapes) symbol.catalogShapes = cloneShapes(shape.catalogShapes)
      if (shape.rotation) symbol.rotation = shape.rotation
      if (shape.fill) symbol.fill = shape.fill
      if (shape.stroke) symbol.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') symbol.strokeWidth = shape.strokeWidth
      if (shape.flipX) symbol.flipX = true
      if (shape.flipY) symbol.flipY = true
      if (shape.bindingId) symbol.bindingId = shape.bindingId
      if (shape.groupId) symbol.groupId = shape.groupId
      if (shape.bindingLabelOffset) symbol.bindingLabelOffset = { ...shape.bindingLabelOffset }
      copyGeneratedMetadata(shape, symbol)
      return symbol
    }
    case 'image': {
      const image: ImageShape = {
        id: shape.id,
        kind: 'image',
        position: clonePoint(shape.position),
        name: shape.name,
        path: shape.path,
        width: shape.width,
        height: shape.height
      }
      if (shape.rotation) image.rotation = shape.rotation
      if (shape.fill) image.fill = shape.fill
      if (shape.stroke) image.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') image.strokeWidth = shape.strokeWidth
      if (shape.flipX) image.flipX = true
      if (shape.flipY) image.flipY = true
      if (shape.bindingId) image.bindingId = shape.bindingId
      if (shape.groupId) image.groupId = shape.groupId
      if (shape.bindingLabelOffset) image.bindingLabelOffset = { ...shape.bindingLabelOffset }
      copyGeneratedMetadata(shape, image)
      return image
    }
  }
}

export const cloneShapes = (shapes: Shape[]): Shape[] => shapes.map((shape) => cloneShape(shape))

export const scaleShape = (shape: Shape, scaleX: number, scaleY: number): Shape => {
  switch (shape.kind) {
    case 'wall':
    case 'line':
    case 'door':
    case 'window':
    case 'gate': {
      const scaled: LineShape = {
        id: shape.id,
        kind: shape.kind,
        start: scalePoint(shape.start, scaleX, scaleY),
        end: scalePoint(shape.end, scaleX, scaleY)
      }
      if (typeof shape.scale === 'number') scaled.scale = shape.scale * (scaleX + scaleY) * 0.5
      if (typeof shape.rotation === 'number') scaled.rotation = shape.rotation
      if (shape.flipX) scaled.flipX = true
      if (shape.flipY) scaled.flipY = true
      if (shape.wallId) scaled.wallId = shape.wallId
      if (shape.flipSide) scaled.flipSide = true
      if (shape.doorStyle) scaled.doorStyle = shape.doorStyle
      if (shape.windowStyle) scaled.windowStyle = shape.windowStyle
      if (shape.stroke) scaled.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') scaled.strokeWidth = shape.strokeWidth
      if (shape.energyFlow) scaled.energyFlow = shape.energyFlow
      if (shape.energySource) scaled.energySource = shape.energySource
      if (shape.connection) scaled.connection = { ...shape.connection,
        ...(shape.connection.via ? { via: shape.connection.via.map((point) => scalePoint(point, scaleX, scaleY)) } : {}) }
      if (shape.bindingId) scaled.bindingId = shape.bindingId
      if (shape.groupId) scaled.groupId = shape.groupId
      copyGeneratedMetadata(shape, scaled)
      return scaled
    }
    case 'rect': {
      const rect: RectShape = {
        id: shape.id,
        kind: 'rect',
        start: scalePoint(shape.start, scaleX, scaleY),
        end: scalePoint(shape.end, scaleX, scaleY)
      }
      if (shape.variant) rect.variant = shape.variant
      if (shape.roofPattern) rect.roofPattern = shape.roofPattern
      if (typeof shape.scale === 'number') rect.scale = shape.scale * (scaleX + scaleY) * 0.5
      if (shape.rotation) rect.rotation = shape.rotation
      if (shape.flipX) rect.flipX = true
      if (shape.flipY) rect.flipY = true
      if (shape.fill) rect.fill = shape.fill
      if (shape.stroke) rect.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') rect.strokeWidth = shape.strokeWidth
      if (shape.bindingId) rect.bindingId = shape.bindingId
      if (shape.groupId) rect.groupId = shape.groupId
      copyGeneratedMetadata(shape, rect)
      return rect
    }
    case 'text': {
      const text: TextShape = {
        id: shape.id,
        kind: 'text',
        position: scalePoint(shape.position, scaleX, scaleY),
        text: shape.text,
        scale: (shape.scale ?? 1) * (scaleX + scaleY) * 0.5
      }
      copyTextTypography(shape, text)
      if (typeof shape.fontWeight === 'number') text.fontWeight = shape.fontWeight
      if (shape.rotation) text.rotation = shape.rotation
      if (shape.fill) text.fill = shape.fill
      if (shape.stroke) text.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') text.strokeWidth = shape.strokeWidth
      if (shape.textAnchor) text.textAnchor = shape.textAnchor
      if (shape.flipX) text.flipX = true
      if (shape.flipY) text.flipY = true
      if (shape.bindingId) text.bindingId = shape.bindingId
      if (shape.groupId) text.groupId = shape.groupId
      copyGeneratedMetadata(shape, text)
      return text
    }
    case 'symbol': {
      const symbol: SymbolShape = {
        id: shape.id,
        kind: 'symbol',
        position: scalePoint(shape.position, scaleX, scaleY),
        name: shape.name,
        path: shape.path,
        scale: shape.scale * (scaleX + scaleY) * 0.5
      }
      if (shape.symbolTextOverrides) symbol.symbolTextOverrides = { ...shape.symbolTextOverrides }
      if (shape.electrical) symbol.electrical = structuredClone(shape.electrical)
      if (shape.oneWireConnectionAxis) symbol.oneWireConnectionAxis = shape.oneWireConnectionAxis
      if (shape.catalogShapes) symbol.catalogShapes = cloneShapes(shape.catalogShapes)
      if (shape.rotation) symbol.rotation = shape.rotation
      if (shape.fill) symbol.fill = shape.fill
      if (shape.stroke) symbol.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') symbol.strokeWidth = shape.strokeWidth
      if (shape.flipX) symbol.flipX = true
      if (shape.flipY) symbol.flipY = true
      if (shape.bindingId) symbol.bindingId = shape.bindingId
      if (shape.groupId) symbol.groupId = shape.groupId
      copyGeneratedMetadata(shape, symbol)
      return symbol
    }
    case 'image': {
      const image: ImageShape = {
        id: shape.id,
        kind: 'image',
        position: scalePoint(shape.position, scaleX, scaleY),
        name: shape.name,
        path: shape.path,
        width: shape.width * scaleX,
        height: shape.height * scaleY
      }
      if (shape.rotation) image.rotation = shape.rotation
      if (shape.fill) image.fill = shape.fill
      if (shape.stroke) image.stroke = shape.stroke
      if (typeof shape.strokeWidth === 'number') image.strokeWidth = shape.strokeWidth
      if (shape.flipX) image.flipX = true
      if (shape.flipY) image.flipY = true
      if (shape.bindingId) image.bindingId = shape.bindingId
      if (shape.groupId) image.groupId = shape.groupId
      copyGeneratedMetadata(shape, image)
      return image
    }
  }
}

export const inferSymbolScale = (path: string): number => {
  const lower = path.toLowerCase()
  if (
    lower.includes('/protection devices/') ||
    lower.includes('automaat') ||
    lower.includes('circuit breaker') ||
    lower.includes('residual-current circuit breaker') ||
    lower.includes('aardlek')
  )
    return 3
  if (lower.includes('/socket outlets/') || lower.includes('socket outlet') || lower.includes('wall outlet')) return 1
  if (lower.includes('floor plan') || lower.includes('floor-plan')) return 3
  if (
    lower.includes('laadpaal') ||
    lower.includes('snellader') ||
    lower.includes('wallbox') ||
    / ev[^a-z]/.test(lower) ||
    lower.endsWith(' ev.svg')
  )
    return 2
  return 1
}

export const nextShapeId = (): string => {
  const cryptoApi = globalThis.crypto as Crypto | undefined
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }

  return `shape-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

export const shapeBounds = (shape: Shape) => {
  if (shape.kind === 'line' && shape.connection) return connectionBounds(shape)
  switch (shape.kind) {
    case 'wall':
    case 'line':
    case 'door':
    case 'window':
    case 'gate': {
      const x = Math.min(shape.start.x, shape.end.x)
      const y = Math.min(shape.start.y, shape.end.y)
      const width = Math.abs(shape.end.x - shape.start.x)
      const height = Math.abs(shape.end.y - shape.start.y)
      return { x, y, width, height }
    }
    case 'rect': {
      const x = Math.min(shape.start.x, shape.end.x)
      const y = Math.min(shape.start.y, shape.end.y)
      const width = Math.abs(shape.end.x - shape.start.x)
      const height = Math.abs(shape.end.y - shape.start.y)
      return { x, y, width, height }
    }
    case 'text': {
      const scale = shape.scale ?? 1
      if (paperTextLinesForShape(shape).length > 1) return paperTextBounds(shape)
      const textWidth = Math.max(36, shape.text.length * 9 * scale)
      const textHeight = 28 * scale
      const x =
        shape.textAnchor === 'end'
          ? shape.position.x - textWidth
          : shape.textAnchor === 'middle'
            ? shape.position.x - textWidth / 2
            : shape.position.x
      return { x, y: shape.position.y - textHeight, width: textWidth, height: textHeight }
    }
    case 'symbol': {
      const size = 24 * renderedSymbolScale(shape.path, shape.scale)
      const offsets = isSocketSymbol(shape) ? socketCopyOffsets(socketCount(shape), size, shape.path) : [0]
      const minOffset = offsets[0] ?? 0
      const maxOffset = offsets[offsets.length - 1] ?? 0
      return {
        x: shape.position.x - size / 2 + minOffset,
        y: shape.position.y - size / 2,
        width: size + maxOffset - minOffset,
        height: size
      }
    }
    case 'image':
      return {
        x: shape.position.x - shape.width / 2,
        y: shape.position.y - shape.height / 2,
        width: shape.width,
        height: shape.height
      }
  }
}
