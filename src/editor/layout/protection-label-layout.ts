import type { SymbolShape } from '../model/types.js'
import { oneWireProtectionBodyEdges, oneWireSymbolBounds, oneWireSymbolTerminalInfo } from './onewire-symbol-nodes.js'
import { PAPER_WORLD_UNITS_PER_MM } from '../constants.js'
import { paperTextLineHeight, paperTextWidth, wrapPaperText } from './paper-text-layout.js'
import { breakerCapacityA, breakerCurrentLabel } from '../model/electrical.js'

export const PROTECTION_TEXT_SIZE = 2.5 * PAPER_WORLD_UNITS_PER_MM
export const CABLE_LABEL_LIFT = paperTextWidth('0', PROTECTION_TEXT_SIZE) * 1.5
export const PROTECTION_TEXT_WEIGHT = 400
const CAPACITY_WIDTH = paperTextLineHeight(PROTECTION_TEXT_SIZE)
export const breakingCapacityLabel = (shape: SymbolShape) => {
  const amps = breakerCapacityA(shape.electrical?.breakingCapacityA)
  return /\/automaat\.svg$/i.test(shape.path)
    ? String(amps) : ''
}
export const PROTECTION_FONT_FAMILY = "'IBM Plex Sans','Segoe UI',sans-serif"

// Descriptions and technical values share the same columns beside a device.
export const protectionLabelLayout = (shape: SymbolShape) => {
  const terminals = oneWireSymbolTerminalInfo(shape.path, shape.scale)
  const bounds = oneWireSymbolBounds({ ...shape, rotation: 0 })
  if (!bounds || !terminals?.top || !terminals.bottom) return null
  const axisX = shape.position.x + terminals.bottom.x
  // The source SVG reserves a wide area for its old embedded labels. Place
  // external values beside the actual switching body, excluding that whitespace.
  const body = oneWireProtectionBodyEdges(shape) ?? { leftX: bounds.x, rightX: bounds.x + bounds.width }
  return {
    axisX,
    centerY: shape.position.y + (terminals.top.y + terminals.bottom.y) / 2,
    bottomY: shape.position.y + terminals.bottom.y,
    rightX: body.rightX + 10,
    leftX: body.leftX - 2
  }
}

export const protectionDescriptionLayout = (shape: SymbolShape) => {
  const layout = protectionLabelLayout(shape)
  if (!layout) return null
  const residual = /residual-current circuit breaker\.svg$/i.test(shape.path)
  const lines = wrapPaperText(shape.symbolTextOverrides?.description ?? '', PROTECTION_TEXT_SIZE)
  const x = layout.rightX + (breakingCapacityLabel(shape) ? CAPACITY_WIDTH + 8 : 0)
  return { x, y: layout.centerY + (residual ? 40 : PROTECTION_TEXT_SIZE * 0.4), lines,
    lineHeight: paperTextLineHeight(PROTECTION_TEXT_SIZE) }
}

const breakerCurrentPosition = (shape: SymbolShape, layout: NonNullable<ReturnType<typeof protectionLabelLayout>>) => {
  const poleText = shape.symbolTextOverrides?.poles || shape.symbolTextOverrides?.['desc:nP'] ||
    (shape.electrical?.poles ? `${shape.electrical.poles}P` : 'nP')
  return { x: layout.leftX + 6 - paperTextWidth(poleText, PROTECTION_TEXT_SIZE),
    y: layout.centerY + 15 + paperTextLineHeight(PROTECTION_TEXT_SIZE) }
}

export const protectionPhaseLabelLayout = (shape: SymbolShape, railY?: number) => {
  const layout = protectionLabelLayout(shape)
  if (!layout) return null
  const residual = /residual-current circuit breaker\.svg$/i.test(shape.path)
  if (!residual) {
    const current = breakerCurrentPosition(shape, layout)
    const belowCurrent = current.y + paperTextLineHeight(PROTECTION_TEXT_SIZE)
    const baseline = railY === undefined ? belowCurrent : railY - 1.5 * PAPER_WORLD_UNITS_PER_MM
    return { x: current.x, y: Math.max(belowCurrent, baseline) }
  }
  const description = shape.symbolTextOverrides?.description ? protectionDescriptionLayout(shape) : null
  return {
    x: layout.rightX,
    y: Math.max(layout.centerY + 40, description
      ? description.y + Math.max(0, description.lines.length - 1) * description.lineHeight + 28 : 0)
  }
}

/** Include the text beside the body when packing or centering a diagram. */
export const protectionAnnotationBounds = (shape: SymbolShape) => {
  const layout = protectionAnnotationLayout(shape)
  if (!layout) return null
  const rcd = /residual-current circuit breaker\.svg$/i.test(shape.path)
  const values = shape.symbolTextOverrides ?? {}
  const points: Array<{ x: number; y: number }> = []
  const add = (text: string, point: { x: number; y: number }, end = false, size = PROTECTION_TEXT_SIZE) => {
    if (!text) return
    const width = paperTextWidth(text, size), x = point.x - (end ? width : 0)
    points.push({ x, y: point.y - size }, { x: x + width, y: point.y - size },
      { x, y: point.y + size * 0.2 }, { x: x + width, y: point.y + size * 0.2 })
  }
  add(values.poles ?? values['desc:nP'] ?? 'nP', layout.poles, true)
  if (layout.capacity) {
    const { x, y, width, height } = layout.capacity
    points.push({ x, y }, { x: x + width, y }, { x, y: y + height }, { x: x + width, y: y + height })
  }
  const storedCurrent = values['rated-current'] ?? values[rcd ? 'desc:40A' : 'desc:20A'] ?? (rcd ? '40A' : '20A')
  const current = rcd ? storedCurrent : breakerCurrentLabel(storedCurrent, shape.electrical?.breakerCurve)
  add([current, rcd ? values['rcd-type'] ?? 'Type A' : ''].filter(Boolean).join('  '), layout.current)
  if (rcd) add(`ΔI ${values['residual-current'] ?? values['desc:300mA'] ?? '300mA'}`, layout.residual, false, PROTECTION_TEXT_SIZE * 1.2)
  add(values.phase ?? values['desc:n'] ?? 'n', layout.phase)
  layout.description.lines.forEach((line, index) => add(line, {
    x: layout.description.x, y: layout.description.y + index * layout.description.lineHeight
  }))
  if (!points.length) return null
  const radians = (shape.rotation ?? 0) * Math.PI / 180
  const transformed = points.map((point) => {
    const x = (point.x - shape.position.x) * (shape.flipX ? -1 : 1)
    const y = (point.y - shape.position.y) * (shape.flipY ? -1 : 1)
    return { x: shape.position.x + x * Math.cos(radians) - y * Math.sin(radians),
      y: shape.position.y + x * Math.sin(radians) + y * Math.cos(radians) }
  })
  const x = Math.min(...transformed.map((point) => point.x)), y = Math.min(...transformed.map((point) => point.y))
  return { x, y, width: Math.max(...transformed.map((point) => point.x)) - x,
    height: Math.max(...transformed.map((point) => point.y)) - y }
}

export const protectionAnnotationLayout = (shape: SymbolShape, railY?: number) => {
  const layout = protectionLabelLayout(shape)
  if (!layout) return null
  const residual = /residual-current circuit breaker\.svg$/i.test(shape.path)
  const poles = { x: layout.leftX + 6, y: layout.centerY + 15 }
  const value = breakingCapacityLabel(shape)
  const height = paperTextWidth(value, PROTECTION_TEXT_SIZE) + 8
  const capacity = value ? { value, x: layout.rightX, y: layout.centerY - height / 2, width: CAPACITY_WIDTH, height } : null
  return {
    poles,
    capacity,
    cableY: capacity ? capacity.y - PAPER_WORLD_UNITS_PER_MM - CABLE_LABEL_LIFT : undefined,
    current: residual
      ? { x: layout.rightX, y: layout.centerY + 12 }
      : breakerCurrentPosition(shape, layout),
    residual: { x: layout.rightX, y: layout.centerY - 12 },
    type: { x: layout.rightX, y: layout.centerY + 12 },
    phase: protectionPhaseLabelLayout(shape, railY)!,
    description: protectionDescriptionLayout(shape)!
  }
}
