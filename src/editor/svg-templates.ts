import { drawingLengthMetres } from './layout/drawing-scale.js'
import { PAPER_WORLD_UNITS_PER_MM } from './constants.js'
import { nothing, svg } from 'lit'
import { unsafeSVG } from 'lit/directives/unsafe-svg.js'
import { lineMetrics, shapeBounds, slidingDoorGeometry, slidingWindowGeometry } from '../editor/model/model.js'
import { renderedSymbolScale } from './model/symbol-scale.js'
import { heatingMarkup, type HeatingObstacle } from './heating-plan.js'
import { waterMarkup } from './sanitary.js'
import { DEFAULT_DRAW_STROKE, DEFAULT_DRAW_STROKE_WIDTH } from './constants.js'
import { pageLayout, PAPER_BINDING_LABEL_FONT_SIZE, PAPER_LABEL_FONT_SIZE } from './layout/page-layout.js'
import { applySymbolTextOverrides, getCachedSymbolSvg } from './symbol-svg-cache.js'
import { symbolTextPresentation } from './symbol-metadata.js'
import { electricalConnectionMarkup } from './electrical-connection-markup.js'
import { symbolLegendEntries } from './layout/symbol-legend.js'
import { paperTextContentMarkup, wrapPaperText } from './layout/paper-text-layout.js'
import type { LineShape, Point, RectShape, Shape } from '../editor/model/types.js'
import { symbolContentBounds, symbolOpticalMetrics } from './layout/symbol-layout.js'
import {
  ENERGY_SCENARIO_DURATION,
  ENERGY_SCENARIO_KEY_TIMES,
  energyScenarioOpacityValues,
  oneWireEnergyFlowSegments
} from './onewire-energy-flow.js'
import { namedRoomRegions } from './room-regions.js'
import { isRoomLabel } from './room-labels.js'
import { DEFAULT_SYMBOL_STROKE_WIDTH, symbolStrokeWidthForViewBox } from '../preferences/symbol-stroke-width.js'
import { isSocketSymbol, socketCopyOffsets, socketCount } from './socket-multiplicity.js'
import { oneWireSocketConnector } from './layout/onewire-symbol-nodes.js'
import { oneWireLayoutBounds, oneWireSymbolConnectionAnchors } from './layout/onewire-connections.js'
import { isOneWireRailShape } from './layout/onewire-regeneration.js'
import { isOneWireDistributionProtection } from './interaction/connected-conductors.js'
import { DEFAULT_ROOF_FILL, DEFAULT_ROOF_STROKE, roofGeometry, roofPathData, roofPatternPathData } from './roof-geometry.js'
import { isStairVariant } from './model/stair-geometry.js'
import { stairShapeGeometry } from './model/stair-route.js'
import { drivewayGeometry } from './model/driveway.js'

const pointToSegmentDistance = (point: Point, start: Point, end: Point): number => {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y)
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared))
  const projectionX = start.x + t * dx
  const projectionY = start.y + t * dy
  return Math.hypot(point.x - projectionX, point.y - projectionY)
}

const openingOnWall = (opening: LineShape, wall: LineShape, tolerance: number): boolean => {
  const midpoint: Point = {
    x: (opening.start.x + opening.end.x) / 2,
    y: (opening.start.y + opening.end.y) / 2
  }
  const startDistance = pointToSegmentDistance(opening.start, wall.start, wall.end)
  const endDistance = pointToSegmentDistance(opening.end, wall.start, wall.end)
  const middleDistance = pointToSegmentDistance(midpoint, wall.start, wall.end)
  return startDistance <= tolerance && endDistance <= tolerance && middleDistance <= tolerance
}

const openingMatchesWall = (opening: LineShape, walls: LineShape[], tolerance = 4): boolean => {
  if (!opening.wallId) return false
  const boundWall = walls.find((wall) => wall.id === opening.wallId)
  return Boolean(boundWall && openingOnWall(opening, boundWall, tolerance))
}

const boundWallOpenings = (shapes: Shape[]): LineShape[] => {
  const walls = shapes.filter((shape): shape is LineShape => shape.kind === 'wall')
  return shapes
    .filter((shape): shape is LineShape => shape.kind === 'door' || shape.kind === 'window' || shape.kind === 'gate')
    .filter((opening) => openingMatchesWall(opening, walls))
}

export const hasWallOpeningMask = (shapes: Shape[]): boolean => boundWallOpenings(shapes).length > 0

const shapeTransform = (shape: Extract<Shape, { position: Point }>): string => {
  const rotate = shape.rotation ? ` rotate(${shape.rotation})` : ''
  const scale = shape.flipX || shape.flipY ? ` scale(${shape.flipX ? -1 : 1} ${shape.flipY ? -1 : 1})` : ''
  return rotate || scale
    ? `translate(${shape.position.x} ${shape.position.y})${rotate}${scale} translate(${-shape.position.x} ${-shape.position.y})`
    : ''
}

const rectTransform = (
  shape: Extract<Shape, { kind: 'rect' }>,
  bounds: { x: number; y: number; width: number; height: number }
): string => {
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  const rotate = shape.rotation ? ` rotate(${shape.rotation})` : ''
  const scale = shape.flipX || shape.flipY ? ` scale(${shape.flipX ? -1 : 1} ${shape.flipY ? -1 : 1})` : ''
  return rotate || scale ? `translate(${cx} ${cy})${rotate}${scale} translate(${-cx} ${-cy})` : ''
}

export const shapeTemplate = (
  shape: Shape,
  selected: boolean,
  extraClass = '',
  symbolStrokeWidthPreference = DEFAULT_SYMBOL_STROKE_WIDTH,
  heatingObstacles: HeatingObstacle[] = [],
  scene: readonly Shape[] = [],
  drivewaySurfaceOnly = false
) => {
  if (shape.hidden) return nothing
  if (shape.kind === 'rect' && shape.sanitary) return unsafeSVG(waterMarkup(shape,selected,false))
  if (shape.kind === 'rect' && shape.heating) return unsafeSVG(heatingMarkup(shape, selected, false, heatingObstacles, scene))
  const selectedAttr = selected ? 'true' : 'false'
  const generatedLabelClass =
    shape.kind === 'text' && shape.generationKey && shape.sourceLink ? 'onewire-generated-label' : ''
  const shapeClass = `shape shape-${shape.kind} ${generatedLabelClass} ${extraClass}`
  const isDraft = extraClass.includes('draft')
  const strokeWidthStyle =
    'strokeWidth' in shape && typeof shape.strokeWidth === 'number' ? `stroke-width: ${shape.strokeWidth}px;`
      : shape.kind === 'line' ? `stroke-width: ${DEFAULT_DRAW_STROKE_WIDTH}px;` : nothing
  switch (shape.kind) {
    case 'wall':
    case 'line': {
      const energyFlows = shape.kind === 'line' ? oneWireEnergyFlowSegments(shape).filter(({ from, to }) =>
        Math.hypot(to.x - from.x, to.y - from.y) >= 20) : []
      const animationDelay = energyFlows.length
        ? `-${((shape.sourceLink?.role ?? '').split('').reduce((sum, character) => sum + character.charCodeAt(0), 0) % 14) / 10}s`
        : '0s'
      return svg`
        ${shape.kind === 'line' && shape.connection ? unsafeSVG(electricalConnectionMarkup(shape, selected, extraClass)) : svg`<line
          class=${shapeClass}
          data-shape-id=${shape.id}
          data-selected=${selectedAttr}
          stroke=${shape.stroke ?? DEFAULT_DRAW_STROKE}
          style=${strokeWidthStyle}
          x1=${shape.start.x}
          y1=${shape.start.y}
          x2=${shape.end.x}
          y2=${shape.end.y}></line>`}
        ${energyFlows.map(
          (energyFlow, index) => svg`
              <path
                class=${`onewire-energy-pulse ${energyFlow.source === 'generator' ? 'onewire-energy-pulse-generator' : ''}`}
                aria-hidden="true" d="M 8 0 L -6 -6 L -3 0 L -6 6 Z">
                <animateMotion path=${`M ${energyFlow.from.x} ${energyFlow.from.y} L ${energyFlow.to.x} ${energyFlow.to.y}`}
                  rotate="auto" dur="1.8s" begin=${index ? '-0.9s' : animationDelay} repeatCount="indefinite"></animateMotion>
                <animate
                  attributeName="opacity"
                  values=${energyScenarioOpacityValues(energyFlow.source)}
                  keyTimes=${ENERGY_SCENARIO_KEY_TIMES}
                  dur=${ENERGY_SCENARIO_DURATION}
                  begin="0s"
                  repeatCount="indefinite"></animate>
              </path>
            `
        )}
      `
    }
    case 'door': {
      if (shape.doorStyle === 'sliding') {
        const geometry = slidingDoorGeometry(shape)
        const strokeWidthStyle = typeof shape.strokeWidth === 'number' ? `stroke-width: ${shape.strokeWidth}px;` : nothing
        return svg`
          ${
            isDraft
              ? svg`<line class=${`shape shape-door-opening ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.start.x} y1=${shape.start.y} x2=${shape.end.x} y2=${shape.end.y}></line>`
              : nothing
          }
          <line class=${`shape shape-sliding-door-track ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.start.x} y1=${shape.start.y} x2=${shape.end.x} y2=${shape.end.y}></line>
          <path class=${`shape shape-door-leaf shape-sliding-door-panel ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} d=${geometry.panelPath}></path>
          <path class=${`shape shape-sliding-door-jamb ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} d=${geometry.jambPath}></path>
          <path class=${`shape shape-sliding-door-arrow ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} d="M ${geometry.arrowStart.x} ${geometry.arrowStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} M ${geometry.arrowHeadStart.x} ${geometry.arrowHeadStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} L ${geometry.arrowHeadEnd.x} ${geometry.arrowHeadEnd.y}"></path>
        `
      }
      const { length, nx, ny } = lineMetrics(shape)
      const side = shape.flipSide ? -1 : 1
      const fnx = nx * side
      const fny = ny * side
      const tipX = shape.start.x + fnx * length
      const tipY = shape.start.y + fny * length
      const sweepFlag = shape.flipSide ? 1 : 0
      const arcD = `M ${tipX} ${tipY} A ${length} ${length} 0 0 ${sweepFlag} ${shape.end.x} ${shape.end.y}`
      const strokeWidthStyle = typeof shape.strokeWidth === 'number' ? `stroke-width: ${shape.strokeWidth}px;` : nothing
      return svg`
        ${
          isDraft
            ? svg`<line class=${`shape shape-door-opening ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.start.x} y1=${shape.start.y} x2=${shape.end.x} y2=${shape.end.y}></line>`
            : nothing
        }
        <line class=${`shape shape-door-leaf ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} x1=${shape.start.x} y1=${shape.start.y} x2=${tipX} y2=${tipY}></line>
        <path class=${`shape shape-door-arc ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} d=${arcD}></path>
        ${
          isDraft
            ? svg`<circle class=${`shape shape-door-hinge ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} cx=${shape.start.x} cy=${shape.start.y} r="4"></circle>`
            : nothing
        }
      `
    }
    case 'window': {
      if (shape.windowStyle === 'sliding') {
        const geometry = slidingWindowGeometry(shape)
        const strokeWidthStyle = typeof shape.strokeWidth === 'number' ? `stroke-width: ${shape.strokeWidth}px;` : nothing
        return svg`
          ${
            isDraft
              ? svg`<line class=${`shape shape-door-opening ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.start.x} y1=${shape.start.y} x2=${shape.end.x} y2=${shape.end.y}></line>`
              : nothing
          }
          <line class=${`shape shape-sliding-window-track ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.start.x} y1=${shape.start.y} x2=${shape.end.x} y2=${shape.end.y}></line>
          <path class=${`shape shape-sliding-window-panel ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} d=${geometry.panelPath}></path>
          <line class=${`shape shape-window-glass shape-sliding-window-glass ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${geometry.upperStart.x} y1=${geometry.upperStart.y} x2=${geometry.upperEnd.x} y2=${geometry.upperEnd.y}></line>
          <line class=${`shape shape-window-glass shape-sliding-window-glass ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${geometry.lowerStart.x} y1=${geometry.lowerStart.y} x2=${geometry.lowerEnd.x} y2=${geometry.lowerEnd.y}></line>
          <path class=${`shape shape-window-jamb ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} d=${geometry.jambPath}></path>
          <path class=${`shape shape-sliding-window-arrow ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} d="M ${geometry.arrowStart.x} ${geometry.arrowStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} M ${geometry.arrowHeadStart.x} ${geometry.arrowHeadStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} L ${geometry.arrowHeadEnd.x} ${geometry.arrowHeadEnd.y}"></path>
        `
      }
      const { nx, ny } = lineMetrics(shape)
      const jambLength = 12
      const strokeWidthStyle = typeof shape.strokeWidth === 'number' ? `stroke-width: ${shape.strokeWidth}px;` : nothing
      return svg`
        <line class=${`shape shape-window-glass ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} x1=${shape.start.x} y1=${shape.start.y} x2=${shape.end.x} y2=${shape.end.y}></line>
        <line class=${`shape shape-window-jamb ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.start.x - nx * jambLength} y1=${shape.start.y - ny * jambLength} x2=${shape.start.x + nx * jambLength} y2=${shape.start.y + ny * jambLength}></line>
        <line class=${`shape shape-window-jamb ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.end.x - nx * jambLength} y1=${shape.end.y - ny * jambLength} x2=${shape.end.x + nx * jambLength} y2=${shape.end.y + ny * jambLength}></line>
      `
    }
    case 'gate': {
      const { length, nx, ny } = lineMetrics(shape)
      const side = shape.flipSide ? -1 : 1
      const fnx = nx * side
      const fny = ny * side
      const half = length / 2
      const mx = (shape.start.x + shape.end.x) / 2
      const my = (shape.start.y + shape.end.y) / 2
      const tip1x = shape.start.x + fnx * half
      const tip1y = shape.start.y + fny * half
      const tip2x = shape.end.x + fnx * half
      const tip2y = shape.end.y + fny * half
      const sweepFlag = shape.flipSide ? 1 : 0
      const sweepFlag2 = shape.flipSide ? 0 : 1
      const arc1D = `M ${tip1x} ${tip1y} A ${half} ${half} 0 0 ${sweepFlag} ${mx} ${my}`
      const arc2D = `M ${tip2x} ${tip2y} A ${half} ${half} 0 0 ${sweepFlag2} ${mx} ${my}`
      const strokeWidthStyle = typeof shape.strokeWidth === 'number' ? `stroke-width: ${shape.strokeWidth}px;` : nothing
      return svg`
        <line class=${`shape shape-gate-opening ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} x1=${shape.start.x} y1=${shape.start.y} x2=${shape.end.x} y2=${shape.end.y}></line>
        <line class=${`shape shape-gate-leaf ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} x1=${shape.start.x} y1=${shape.start.y} x2=${tip1x} y2=${tip1y}></line>
        <line class=${`shape shape-gate-leaf ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} x1=${shape.end.x} y1=${shape.end.y} x2=${tip2x} y2=${tip2y}></line>
        <path class=${`shape shape-gate-arc ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} d=${arc1D}></path>
        <path class=${`shape shape-gate-arc ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} style=${strokeWidthStyle} d=${arc2D}></path>
        ${
          isDraft
            ? svg`<circle class=${`shape shape-gate-hinge ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} cx=${shape.start.x} cy=${shape.start.y} r="3"></circle>`
            : nothing
        }
        ${
          isDraft
            ? svg`<circle class=${`shape shape-gate-hinge ${extraClass}`} data-shape-id=${shape.id} data-selected=${selectedAttr} cx=${shape.end.x} cy=${shape.end.y} r="3"></circle>`
            : nothing
        }
      `
    }
    case 'rect': {
      const bounds = shapeBounds(shape)
      const fill = shape.fill ?? 'transparent'
      const stroke = shape.stroke ?? '#000000'
      if (shape.variant === 'driveway-route' && shape.drivewayRoute) {
        const geometry = drivewayGeometry(shape)
        const transform = rectTransform(shape, bounds)
        return svg`
          <g class=${`${shapeClass} shape-driveway`} data-shape-id=${shape.id} data-selected=${selectedAttr}
            transform=${transform || nothing} fill="none" stroke-linecap="butt" stroke-linejoin="round">
            ${shape.drivewayClosed
              ? svg`<path class="driveway-surface" d=${geometry.path} fill=${`url(#driveway-${shape.drivewayMaterial ?? 'pavers'})`} stroke=${drivewaySurfaceOnly ? 'none' : '#625d56'} stroke-width="2"></path>`
              : svg`${drivewaySurfaceOnly ? nothing : svg`<path d=${geometry.path} stroke="#625d56" stroke-width=${geometry.width + 2}></path>`}
                <path class="driveway-surface" d=${geometry.path} stroke=${`url(#driveway-${shape.drivewayMaterial ?? 'pavers'})`} stroke-width=${geometry.width}></path>`}
          </g>
        `
      }
      if (isStairVariant(shape.variant)) {
        const geometry = stairShapeGeometry(shape, scene)
        const transform = rectTransform(shape, bounds)
        return svg`
          <g class=${`${shapeClass} shape-stairs`} data-shape-id=${shape.id} data-stair-variant=${shape.variant}
            data-selected=${selectedAttr} transform=${transform || nothing} style=${strokeWidthStyle}
            fill="none" stroke=${stroke} stroke-width=${shape.strokeWidth ?? 2} stroke-linejoin="round">
            <path class="stairs-outline" d=${geometry.outline} fill=${fill}></path>
            <path class="stairs-treads" d=${geometry.treads}></path>
            <path class="stairs-arrow" d=${geometry.arrow}></path>
            ${geometry.breakLine ? svg`<path class="stairs-break" d=${geometry.breakLine}></path>` : nothing}
          </g>
        `
      }
      if (shape.variant === 'built-in-cabinet') {
        const inset = Math.min(5, Math.max(0.5, Math.min(bounds.width, bounds.height) / 6))
        const x1 = bounds.x + inset
        const y1 = bounds.y + inset
        const x2 = bounds.x + bounds.width - inset
        const y2 = bounds.y + bounds.height - inset
        const transform = rectTransform(shape, bounds)
        const divider = bounds.width >= bounds.height
          ? svg`<line class="shape-built-in-cabinet-divider" x1=${(x1 + x2) / 2} y1=${y1} x2=${(x1 + x2) / 2} y2=${y2}></line>`
          : svg`<line class="shape-built-in-cabinet-divider" x1=${x1} y1=${(y1 + y2) / 2} x2=${x2} y2=${(y1 + y2) / 2}></line>`
        return svg`
          <g class=${`${shapeClass} shape-built-in-cabinet`} data-shape-id=${shape.id} data-selected=${selectedAttr} transform=${transform || nothing} style=${strokeWidthStyle}>
            <rect x=${bounds.x} y=${bounds.y} width=${Math.max(1, bounds.width)} height=${Math.max(1, bounds.height)} fill=${fill} stroke=${stroke}></rect>
            <rect class="shape-built-in-cabinet-inset" x=${x1} y=${y1} width=${Math.max(0.5, x2 - x1)} height=${Math.max(0.5, y2 - y1)}></rect>
            ${divider}
          </g>
        `
      }
      if (shape.variant === 'roof-left' || shape.variant === 'roof-straight' || shape.variant === 'roof-right') {
        const transform = rectTransform(shape, bounds)
        const roofPath = roofPathData(roofGeometry(bounds, shape.variant))
        const roofFill = shape.fill ?? DEFAULT_ROOF_FILL
        const roofStroke = shape.stroke ?? DEFAULT_ROOF_STROKE
        const roofPattern = shape.roofPattern ?? 'none'
        const patternPath = roofPatternPathData(bounds, roofPattern)
        return svg`
          <g
            class=${`${shapeClass} shape-roof`}
            data-shape-id=${shape.id}
            data-roof-direction=${shape.variant === 'roof-left' ? 'left' : shape.variant === 'roof-right' ? 'right' : 'straight'}
            data-roof-pattern=${roofPattern}
            data-selected=${selectedAttr}
            transform=${transform || nothing}
            style=${strokeWidthStyle}>
            <rect
              x=${bounds.x}
              y=${bounds.y}
              width=${Math.max(1, bounds.width)}
              height=${Math.max(1, bounds.height)}
              fill=${roofFill}
              stroke=${roofStroke}></rect>
            ${patternPath ? svg`<path class="roof-pattern" d=${patternPath} fill="none" stroke=${roofStroke}
              stroke-width=${Math.max(0.75, (shape.strokeWidth ?? 2) * 0.55)} stroke-opacity="0.38"></path>` : nothing}
            <path class="roof-ridges" d=${roofPath} fill="none" stroke=${roofStroke}></path>
          </g>
        `
      }
      if (shape.variant === 'circle') {
        const cx = bounds.x + bounds.width / 2
        const cy = bounds.y + bounds.height / 2
        const transform = rectTransform(shape, bounds)
        return svg`
          <ellipse
            class=${shapeClass}
            data-shape-id=${shape.id}
            data-selected=${selectedAttr}
            transform=${transform || nothing}
            style=${strokeWidthStyle}
            cx=${cx}
            cy=${cy}
            rx=${Math.max(0.5, bounds.width / 2)}
            ry=${Math.max(0.5, bounds.height / 2)}
            fill=${fill}
            stroke=${stroke}></ellipse>
        `
      }
      if (shape.variant === 'arc') {
        const startX = bounds.x
        const startY = bounds.y + bounds.height
        const endX = bounds.x + bounds.width
        const endY = startY
        const rx = Math.max(0.5, bounds.width / 2)
        const ry = Math.max(0.5, bounds.height)
        const transform = rectTransform(shape, bounds)
        const path = `M ${startX} ${startY} A ${rx} ${ry} 0 0 1 ${endX} ${endY}`
        return svg`
          <path
            class=${shapeClass}
            data-shape-id=${shape.id}
            data-selected=${selectedAttr}
            transform=${transform || nothing}
            style=${strokeWidthStyle}
            d=${path}
            fill="none"
            stroke=${stroke}></path>
        `
      }
      const transform = rectTransform(shape, bounds)
      return svg`
        <rect
          class=${shapeClass}
          data-shape-id=${shape.id}
          data-selected=${selectedAttr}
          transform=${transform || nothing}
          style=${strokeWidthStyle}
          x=${bounds.x}
          y=${bounds.y}
          width=${Math.max(1, bounds.width)}
          height=${Math.max(1, bounds.height)}
          fill=${fill}
          stroke=${stroke}></rect>
      `
    }
    case 'text':
      const textStrokeWidthStyle = typeof shape.strokeWidth === 'number' ? `stroke-width: ${shape.strokeWidth}px;` : ''
      const fontWeightStyle = typeof shape.fontWeight === 'number' ? `font-weight: ${shape.fontWeight};` : ''
      const textHitBounds = shape.groupId?.startsWith('solar-installation-') && !shape.locked ? shapeBounds(shape) : null
      return svg`
        ${textHitBounds ? svg`<rect
          class="solar-text-hit-area"
          data-shape-id=${shape.id}
          aria-hidden="true"
          x=${textHitBounds.x}
          y=${textHitBounds.y}
          width=${textHitBounds.width}
          height=${textHitBounds.height}
          fill="transparent"
          pointer-events="all"
          style="cursor: grab"></rect>` : nothing}
        <text
          class=${shapeClass}
          data-shape-id=${shape.id}
          data-selected=${selectedAttr}
          transform=${shapeTransform(shape)}
          style=${`font-size: ${18 * (shape.scale ?? 1)}px; ${fontWeightStyle} ${textStrokeWidthStyle}`}
          fill=${shape.fill ?? '#000000'}
          stroke=${shape.stroke ?? nothing}
          text-anchor=${shape.textAnchor ?? 'start'}
          x=${shape.position.x}
          y=${shape.position.y}>${unsafeSVG(paperTextContentMarkup(shape))}</text>
      `
    case 'symbol': {
      const size = 24 * renderedSymbolScale(shape.path, shape.scale)
      const offsets = isSocketSymbol(shape) ? socketCopyOffsets(socketCount(shape), size, shape.path) : [0]
      const connector = oneWireSocketConnector(shape)
      const y = shape.position.y - size / 2
      const symbolSvg = getCachedSymbolSvg(shape.path)
      const symbolInner = symbolSvg
        ? applySymbolTextOverrides(shape.path, symbolSvg.inner, shape.symbolTextOverrides)
        : ''
      const metadataText = symbolTextPresentation(shape)
      const normalizedStrokeWidth = symbolSvg
        ? symbolStrokeWidthForViewBox(symbolSvg.viewBox, size, symbolStrokeWidthPreference)
        : symbolStrokeWidthPreference
      const symbolStyle =
        `${shape.fill ? `--symbol-fill:${shape.fill};` : ''}` +
        `${shape.stroke ? `--symbol-stroke:${shape.stroke};` : ''}` +
        `--symbol-stroke-width:${typeof shape.strokeWidth === 'number' ? shape.strokeWidth : normalizedStrokeWidth};`
      return svg`
        <g class=${shapeClass} data-shape-id=${shape.id} data-selected=${selectedAttr} transform=${shapeTransform(shape) || nothing}>
          ${connector ? svg`<line x1=${connector.start.x} y1=${connector.start.y} x2=${connector.end.x} y2=${connector.end.y} stroke="#000000" stroke-width="2"></line>` : nothing}
          ${
            symbolSvg
              ? svg`${offsets.map((offset, index) => svg`<svg x=${shape.position.x - size / 2 + offset} y=${y} width=${size} height=${size} viewBox=${symbolSvg.viewBox} preserveAspectRatio="xMidYMid meet" overflow="visible" style=${`${symbolStyle}overflow:visible;`}>${unsafeSVG(symbolInner)}${index === 0 ? unsafeSVG(metadataText.inner) : nothing}</svg>`)}${unsafeSVG(metadataText.annotations)}`
              : nothing
          }
        </g>
      `
    }
    case 'image': {
      const x = shape.position.x - shape.width / 2
      const y = shape.position.y - shape.height / 2
      const imageStrokeWidth = typeof shape.strokeWidth === 'number' ? shape.strokeWidth : 1
      const imageHasDecoration = Boolean(shape.fill || shape.stroke)
      return svg`
        <g transform=${shapeTransform(shape) || nothing}>
          ${
            imageHasDecoration
              ? svg`<rect
                class=${`shape shape-image-decoration ${extraClass}`}
                data-shape-id=${shape.id}
                data-selected=${selectedAttr}
                x=${x}
                y=${y}
                width=${shape.width}
                height=${shape.height}
                fill=${shape.fill || 'none'}
                stroke=${shape.stroke || 'none'}
                style=${`stroke-width: ${imageStrokeWidth}px;${shape.locked ? 'pointer-events:none;' : ''}`}></rect>`
              : nothing
          }
          <image
            class=${shapeClass}
            data-shape-id=${shape.id}
            data-selected=${selectedAttr}
            href=${shape.path}
            x=${x}
            y=${y}
            width=${shape.width}
            height=${shape.height}
            style=${shape.locked ? 'pointer-events:none;' : nothing}></image>
        </g>
      `
    }
  }
}

export const bindingLabelsTemplate = (shapes: Shape[]) => {
  const placements = resolveBindingLabelPlacements(shapes)
  return placements.map(
    (placement) => svg`
    <g class="binding-label" data-shape-id=${placement.shapeId}>
      <text class="binding-label-text" style=${bindingLabelStyle(placement.oneWire)} x=${placement.x} y=${placement.y} text-anchor="middle">${placement.bindingId}</text>
    </g>
  `
  )
}

const bindingLabelStyle = (oneWire?: boolean): string => oneWire
  ? `font-size:${PAPER_LABEL_FONT_SIZE}px;font-weight:500;fill:#000;stroke:none;letter-spacing:normal;dominant-baseline:alphabetic`
  : `font-size:${PAPER_BINDING_LABEL_FONT_SIZE}px`

export const roomLabelsMarkup = (shapes: Shape[]) =>
  namedRoomRegions(shapes).filter((room) => !shapes.some((shape) => isRoomLabel(shape) && !shape.hidden &&
    shape.position.x > room.x && shape.position.x < room.x + room.width && shape.position.y > room.y && shape.position.y < room.y + room.height)).map(
    (room) => `<text
      class="room-label"
      x="${room.x + room.width / 2}"
      y="${room.y + room.height / 2}"
      text-anchor="middle"
      dominant-baseline="middle"
      fill="#2d2926"
      font-family="Segoe UI,Arial,sans-serif"
      font-size="${PAPER_LABEL_FONT_SIZE}"
      font-weight="600"
      pointer-events="none">${escapeBindingLabelText(room.name)}</text>`
  ).join('')

export const roomLabelsTemplate = (shapes: Shape[]) => unsafeSVG(roomLabelsMarkup(shapes))

const escapeBindingLabelText = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const resolveBindingLabelPlacements = (shapes: Shape[]) => {
  const normalizeBindingId = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined
    const normalized = value.trim().toUpperCase()
    if (!normalized || normalized === 'UNDEFINED' || normalized === 'NULL') return undefined
    return normalized
  }

  const intersects = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number }
  ) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

  const expandRect = (rect: { x: number; y: number; width: number; height: number }, by: number) => ({
    x: rect.x - by,
    y: rect.y - by,
    width: rect.width + by * 2,
    height: rect.height + by * 2
  })

  const shapeCollisionBounds = (shape: Shape) => {
    const bounds = shapeBounds(shape)
    if (shape.kind === 'symbol') {
      const lowerPath = shape.path.toLowerCase()
      const insetRatio =
        lowerPath.includes('/spots/') || lowerPath.includes('spot')
          ? 0.34
          : lowerPath.includes('/socket outlets/') ||
              lowerPath.includes('socket outlet') ||
              lowerPath.includes('wall outlet') ||
              lowerPath.includes('/consumption appliances/')
            ? 0.26
            : 0.18
      const inset = Math.max(1, Math.min(bounds.width, bounds.height) * insetRatio)
      return {
        x: bounds.x + inset,
        y: bounds.y + inset,
        width: Math.max(1, bounds.width - inset * 2),
        height: Math.max(1, bounds.height - inset * 2)
      }
    }
    if (
      shape.kind === 'wall' ||
      shape.kind === 'line' ||
      shape.kind === 'door' ||
      shape.kind === 'window' ||
      shape.kind === 'gate'
    ) {
      const halfThickness = 8
      return {
        x: bounds.x - halfThickness,
        y: bounds.y - halfThickness,
        width: Math.max(bounds.width, 1) + halfThickness * 2,
        height: Math.max(bounds.height, 1) + halfThickness * 2
      }
    }
    return bounds
  }

  const circuitHeadings = new Set(shapes.flatMap((shape) =>
    shape.kind === 'text' && !shape.hidden && shape.sourceLink?.role === 'label' &&
    (shape.sourceLink.kind === 'board' || shape.sourceLink.kind === 'circuit')
      ? [normalizeBindingId(shape.bindingId)].filter((id): id is string => Boolean(id)) : []))
  const railTapForBreaker = (shape: Shape): { rail: LineShape; x: number } | undefined => {
    if (shape.kind !== 'symbol' || shape.hidden || !/automaat|breaker/i.test(`${shape.name} ${shape.path}`) ||
      isOneWireDistributionProtection(shape)) return undefined
    const rails = shapes.filter((candidate): candidate is LineShape =>
      candidate.kind === 'line' && !candidate.hidden &&
      (isOneWireRailShape(candidate) || candidate.id === shape.oneWireRailId) &&
      Math.abs(candidate.start.y - candidate.end.y) < 0.01 &&
      (!shape.oneWireRailId || candidate.id === shape.oneWireRailId))
    const ports = oneWireSymbolConnectionAnchors(shape).map((anchor) => anchor.point)
    for (const rail of rails) {
      const onRail = (point: Point) =>
        Math.abs(point.y - rail.start.y) <= Math.max(4, (rail.strokeWidth ?? 4) / 2 + 1) &&
        point.x >= Math.min(rail.start.x, rail.end.x) - 1 &&
        point.x <= Math.max(rail.start.x, rail.end.x) + 1
      const direct = ports.find(onRail)
      if (direct) return { rail, x: direct.x }
      for (const wire of shapes) {
        if (wire.kind !== 'line' || wire.hidden || wire.id === rail.id) continue
        const ends = [wire.start, wire.end]
        if (!ends.some((point) => ports.some((port) => Math.hypot(point.x - port.x, point.y - port.y) < 0.01))) continue
        const tap = ends.find(onRail)
        if (tap) return { rail, x: tap.x }
      }
    }
    return undefined
  }
  // Older manual RCDs copied the pending circuit number onto both conductors.
  const differentialKey = (shape: Shape) => JSON.stringify([shape.oneWireRailId, shape.sourceLink?.id])
  const differentials = new Set(shapes.flatMap(shape =>
    shape.kind === 'symbol' && shape.sourceLink?.role === 'differential' ? [differentialKey(shape)] : []))
  const labeledShapes = new Map<string, Shape[]>()
  for (const shape of shapes) {
    const bindingId = 'bindingId' in shape ? normalizeBindingId(shape.bindingId) : undefined
    if (!bindingId) continue
    const role = shape.sourceLink?.role
    if (role === 'differential' || role === 'differential-wire' ||
      (role === 'connector' && differentials.has(differentialKey(shape)))) continue
    // Generated circuits render their own text labels. A manually placed
    // breaker may instead only have a binding on the symbol itself.
    if (typeof shape.groupId === 'string' && shape.groupId.startsWith('onewire-') &&
      (shape.generationKey || !railTapForBreaker(shape))) continue
    const solarBreaker = shape.kind === 'symbol' && shape.name === 'PV automaat' &&
      shape.groupId?.startsWith('solar-installation-')
    if (circuitHeadings.has(bindingId) && !solarBreaker) continue
    const key = shape.groupId ?? shape.id
    const grouped = labeledShapes.get(key)
    if (grouped) grouped.push(shape)
    else labeledShapes.set(key, [shape])
  }

  const occupied = shapes.filter((shape) =>
    !(shape.kind === 'rect' && (shape.variant === 'driveway-route' || isStairVariant(shape.variant)))).map((shape) =>
    shape.kind === 'symbol' ? symbolContentBounds(shape) : shapeCollisionBounds(shape)
  )
  const placedLabelRects: Array<{ x: number; y: number; width: number; height: number }> = []
  const placements: Array<{ shapeId: string; bindingId: string; x: number; y: number; oneWire?: boolean }> = []

  for (const groupedShapes of [...labeledShapes.values()]) {
    const base = groupedShapes[0]
    if (!base) continue

    const bindingId = 'bindingId' in base ? normalizeBindingId(base.bindingId) : undefined
    if (!bindingId) continue

    const labelWidth = Math.max(PAPER_BINDING_LABEL_FONT_SIZE, bindingId.length * PAPER_BINDING_LABEL_FONT_SIZE * 0.68)
    const labelHeight = PAPER_BINDING_LABEL_FONT_SIZE * 1.1
    const margin = 5
    const anchorShape =
      groupedShapes.find((shape) => shape.kind === 'symbol') ??
      groupedShapes.find((shape) => shape.kind === 'text') ??
      base
    const manualOffset =
      groupedShapes.find(
        (shape): shape is Shape & { bindingLabelOffset: { x: number; y: number } } =>
          'bindingLabelOffset' in shape && Boolean(shape.bindingLabelOffset)
      )?.bindingLabelOffset ?? null

    if (anchorShape.kind === 'symbol') {
      const tap = railTapForBreaker(anchorShape)
      if (tap) {
        const bounds = shapeBounds(anchorShape)
        const x = manualOffset ? bounds.x + bounds.width / 2 + manualOffset.x : tap.x
        const y = manualOffset ? bounds.y + bounds.height / 2 + manualOffset.y
          : tap.rail.start.y + (anchorShape.position.y < tap.rail.start.y ? 24 : -12)
        placements.push({ shapeId: anchorShape.id, bindingId, x, y, oneWire: true })
        continue
      }
    }

    if (manualOffset) {
      const ab = shapeCollisionBounds(anchorShape)
      const cx = ab.x + ab.width / 2
      const cy = ab.y + ab.height / 2
      const lx = cx + manualOffset.x
      const ly = cy + manualOffset.y
      const labelHalf = labelHeight / 2
      placedLabelRects.push({ x: lx - labelWidth / 2, y: ly - labelHalf, width: labelWidth, height: labelHeight })
      placements.push({ shapeId: anchorShape.id, bindingId, x: lx, y: ly })
    } else {
      const isSymbolAnchor = anchorShape.kind === 'symbol'
      const isSpotAnchor =
        isSymbolAnchor &&
        (anchorShape.path.toLowerCase().includes('/spots/') || anchorShape.path.toLowerCase().includes('spot'))
      const anchorBounds = shapeCollisionBounds(anchorShape)
      const anchorVisualBounds =
        anchorShape.kind === 'symbol' ? symbolContentBounds(anchorShape) : shapeBounds(anchorShape)
      const symbolInsets = isSymbolAnchor ? symbolOpticalMetrics(anchorShape.path) : null
      const anchorKeepOut = {
        x: anchorVisualBounds.x - (isSpotAnchor ? 0.5 : isSymbolAnchor ? 1.5 : 4),
        y: anchorVisualBounds.y - (isSpotAnchor ? 0.5 : isSymbolAnchor ? 1.5 : 4),
        width: anchorVisualBounds.width + (isSpotAnchor ? 1 : isSymbolAnchor ? 3 : 8),
        height: anchorVisualBounds.height + (isSpotAnchor ? 1 : isSymbolAnchor ? 3 : 8)
      }
      const placementBounds = anchorShape.kind === 'symbol' ? symbolContentBounds(anchorShape) : anchorBounds
      const centerX = placementBounds.x + placementBounds.width / 2
      const centerY = placementBounds.y + placementBounds.height / 2
      const halfW = placementBounds.width / 2
      const halfH = placementBounds.height / 2
      const nearMargin = isSpotAnchor ? 0.75 : isSymbolAnchor ? 2 : margin
      const sideClearance = symbolInsets ?? { left: 0, right: 0, top: 0, bottom: 0 }
      const labelHalf = labelHeight / 2
      const gapX = halfW + nearMargin + labelWidth / 2
      const gapYCenter = halfH + nearMargin + labelHalf
      const leftX = centerX - gapX
      const rightX = centerX + gapX
      const topY = centerY - gapYCenter
      const bottomY = centerY + gapYCenter

      const candidates: Array<{ x: number; y: number; side: 'left' | 'right' | 'top' | 'bottom' }> = [
        { x: leftX, y: centerY, side: 'left' },
        { x: leftX, y: topY, side: 'left' },
        { x: leftX, y: bottomY, side: 'left' },
        { x: rightX, y: centerY, side: 'right' },
        { x: rightX, y: topY, side: 'right' },
        { x: rightX, y: bottomY, side: 'right' },
        { x: centerX, y: topY, side: 'top' },
        { x: centerX, y: bottomY, side: 'bottom' }
      ]

      const sideBias: Record<'left' | 'right' | 'top' | 'bottom', number> = {
        left: 1 - sideClearance.left,
        right: 1 - sideClearance.right,
        top: 1 - sideClearance.top,
        bottom: 1 - sideClearance.bottom
      }

      const sidePriority: Record<'left' | 'right' | 'top' | 'bottom', number> = {
        top: 0,
        bottom: 0,
        left: 16,
        right: 16
      }

      const collisionPadding = isSpotAnchor ? 0.25 : isSymbolAnchor ? 0.5 : 2
      const isCandidateFree = (candidate: { x: number; y: number }) => {
        const labelRect = {
          x: candidate.x - labelWidth / 2,
          y: candidate.y - labelHalf,
          width: labelWidth,
          height: labelHeight
        }
        const collisionRect = expandRect(labelRect, collisionPadding)
        return !(
          occupied.some((rect) => intersects(collisionRect, rect)) ||
          placedLabelRects.some((rect) => intersects(collisionRect, rect)) ||
          intersects(labelRect, anchorKeepOut)
        )
      }

      let best: { x: number; y: number; cost: number } | null = null
      for (const candidate of candidates) {
        if (!isCandidateFree(candidate)) continue
        const distance = Math.hypot(candidate.x - centerX, candidate.y - centerY)
        const cost = distance + sidePriority[candidate.side] + sideBias[candidate.side] * 4
        if (!best || cost < best.cost) best = { x: candidate.x, y: candidate.y, cost }
      }

      if (!best) continue
      const x = best.x
      const y = best.y

      placedLabelRects.push({ x: x - labelWidth / 2, y: y - labelHalf, width: labelWidth, height: labelHeight })
      placements.push({ shapeId: anchorShape.id, bindingId, x, y })
    }
  }

  return placements
}

export const bindingLabelsMarkup = (shapes: Shape[]): string =>
  resolveBindingLabelPlacements(shapes)
    .map(
      (placement) =>
        `<g class="binding-label" data-shape-id="${placement.shapeId}"><text class="binding-label-text" style="${bindingLabelStyle(placement.oneWire)}" x="${placement.x}" y="${placement.y}" text-anchor="middle">${escapeBindingLabelText(placement.bindingId)}</text></g>`
    )
    .join('')

export const drivewayOutlinesMarkup = (shapes: readonly Shape[], monochrome = false): string =>
  `<g class="driveway-outlines" pointer-events="none">${shapes
    .filter((shape): shape is RectShape => shape.kind === 'rect' && shape.variant === 'driveway-route' && !shape.hidden)
    .map((shape) => {
      const geometry = drivewayGeometry(shape)
      return `<path d="${geometry.path}" transform="${rectTransform(shape, shapeBounds(shape))}" fill="none"
        stroke="${monochrome ? '#333333' : '#625d56'}" stroke-width="${shape.drivewayClosed ? 2 : geometry.width + 2}"
        stroke-linecap="butt" stroke-linejoin="round"></path>`
    }).join('')}</g>`

const legendGap = 2 * PAPER_WORLD_UNITS_PER_MM

type ArrowLegend = readonly { caption: string; arrowPath: string }[]

const legendLayout = (shapes: readonly Shape[], availableHeight: number, arrows: ArrowLegend = []) => {
  const entries = [...symbolLegendEntries(shapes), ...arrows]
  const width = Math.max(256, Math.min(420, 96 + 14 * Math.max(0, ...entries.map(e => e.caption.length))))
  let x = 0, y = 40, height = 0
  const rows = entries.map(entry => {
    const lines = wrapPaperText(entry.caption, 20, width - 96)
    const rowHeight = Math.max(72, 24 * lines.length + 12)
    if (y + rowHeight > availableHeight && y > 40) { x += width; y = 40 }
    const row = { ...entry, lines, x, y: y + rowHeight / 2 }
    y += rowHeight
    height = Math.max(height, y)
    return row
  })
  return { rows, width: x + width, height }
}

export const clampLegendPosition = (point: Point, width: number, height: number, margin: number, shapes: readonly Shape[], arrows: ArrowLegend = []): Point => {
  const area = pageLayout(width, height, margin).content
  const size = legendLayout(shapes, area.height - 2 * legendGap, arrows)
  return {
    x: Math.max(area.x + legendGap, Math.min(point.x, area.x + area.width - legendGap - size.width)),
    y: Math.max(area.y + legendGap, Math.min(point.y, area.y + area.height - legendGap - size.height))
  }
}

export const symbolLegendMarkup = (shapes: Shape[], width: number, height: number, margin?: number, position?: Point, editable = false, arrows: ArrowLegend = []): string => {
  const area = pageLayout(width, height, margin).content
  const gap = legendGap
  const { rows, width: w, height: h } = legendLayout(shapes, area.height - 2 * gap, arrows)
  if (!rows.length) return ''
  const render = ({ x, y }: Point) => `<g class="battery-legend" ${editable ? 'style="cursor:move" pointer-events="all"' : 'pointer-events="none"'} transform="translate(${x} ${y})" font-family="Segoe UI,Arial,sans-serif" fill="#111">
      <rect width="${w}" height="${h}" stroke="#777" stroke-width="1" fill="white"/>
      <text x="16" y="30" font-size="16" font-weight="600">LEGENDE</text>
      ${rows.map(row => {
        const icon = 'path' in row && getCachedSymbolSvg(row.path)
        const box = 'x="12" y="-28" width="56" height="56"'
        const image = 'arrowPath' in row
          ? `<g transform="translate(40 0)"><path d="M-26 0 H26" stroke="#111" stroke-width="2"/><path d="${row.arrowPath}" fill="#111"/></g>`
          : icon
          ? `<svg ${box} viewBox="${escapeBindingLabelText(icon.viewBox).replaceAll('"', '&quot;')}">${icon.inner}</svg>`
          : `<image ${box} href="${escapeBindingLabelText(row.path).replaceAll('"', '&quot;')}"/>`
        return `<g class="legend-entry" transform="translate(${row.x} ${row.y})">${image}${row.lines.map((line, i) =>
          `<text x="82" y="${7 + 24 * (i - (row.lines.length - 1) / 2)}" font-size="20">${escapeBindingLabelText(line)}</text>`).join('')}</g>`
      }).join('')}
    </g>`
  if (position) return render(clampLegendPosition(position, width, height, margin, shapes, arrows))
  const visible = shapes.filter(s => !s.hidden)
  const occupied = visible.map(shape => {
    const box = oneWireLayoutBounds(shape)
    if (!shape.rotation || (shape.kind !== 'image' && shape.kind !== 'rect')) return box
    const angle = shape.rotation * Math.PI / 180
    const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle))
    const width = box.width * cos + box.height * sin, height = box.height * cos + box.width * sin
    return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height }
  })
  for (const label of resolveBindingLabelPlacements(visible)) {
    const size = label.oneWire ? PAPER_LABEL_FONT_SIZE : PAPER_BINDING_LABEL_FONT_SIZE
    const width = Math.max(1, label.bindingId.length) * size
    occupied.push({ x: label.x - width / 2, y: label.y - size, width, height: 2 * size })
  }
  for (const room of namedRoomRegions(visible)) {
    const width = room.name.length * PAPER_LABEL_FONT_SIZE
    occupied.push({ x: room.x + (room.width - width) / 2, y: room.y + room.height / 2 - PAPER_LABEL_FONT_SIZE,
      width, height: 2 * PAPER_LABEL_FONT_SIZE })
  }
  // Sweep from the bottom right. New gaps can open only above an obstacle.
  const right = area.x + area.width - gap, bottom = area.y + area.height - gap
  const obstacles = occupied.map(b => ({ left: b.x - gap, right: b.x + b.width + gap,
    top: b.y - gap, bottom: b.y + b.height + gap })).sort((a, b) => b.right - a.right)
  const levels = new Set([bottom, ...obstacles.map(b => b.top).filter(y => y < bottom)])
  for (const y of [...levels].sort((a, b) => b - a)) {
    if (y - h < area.y + gap) break
    let x = right
    for (const box of obstacles) {
      if (box.right <= x - w) break
      if (box.left < x && box.top < y && box.bottom > y - h) x = box.left
    }
    if (x - w < area.x + gap) continue
    return render({ x: x - w, y: y - h })
  }
  return ''
}

export const stairReadabilityMaskMarkup = (shapes: Shape[]): string => {
  const visible = shapes.filter((shape) => !shape.hidden)
  const stairs = visible.filter((shape) => shape.kind === 'rect' && isStairVariant(shape.variant))
  if (!stairs.length) return ''
  const padding = 4
  const transformedBounds = (shape: Shape) => {
    const bounds = shapeBounds(shape)
    if (!shape.rotation && !shape.flipX && !shape.flipY) return bounds
    const center = 'position' in shape ? shape.position
      : { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    const angle = (shape.rotation ?? 0) * Math.PI / 180
    const points = [0, 1, 2, 3].map((corner) => {
      const dx = (bounds.x + (corner % 2) * bounds.width - center.x) * (shape.flipX ? -1 : 1)
      const dy = (bounds.y + Math.floor(corner / 2) * bounds.height - center.y) * (shape.flipY ? -1 : 1)
      return { x: center.x + dx * Math.cos(angle) - dy * Math.sin(angle), y: center.y + dx * Math.sin(angle) + dy * Math.cos(angle) }
    })
    const x = Math.min(...points.map((point) => point.x)), y = Math.min(...points.map((point) => point.y))
    return { x, y, width: Math.max(...points.map((point) => point.x)) - x, height: Math.max(...points.map((point) => point.y)) - y }
  }
  const clearances = visible.flatMap((shape) =>
    shape.kind === 'symbol' ? [symbolContentBounds(shape)] : shape.kind === 'text' ? [transformedBounds(shape)] : []
  )
  for (const label of resolveBindingLabelPlacements(visible)) {
    const fontSize = label.oneWire ? PAPER_LABEL_FONT_SIZE : PAPER_BINDING_LABEL_FONT_SIZE
    const width = Math.max(fontSize, label.bindingId.length * fontSize * 0.68)
    const height = fontSize * 1.1
    clearances.push({ x: label.x - width / 2, y: label.y - (label.oneWire ? height : height / 2), width, height })
  }
  const bounds = [...stairs.map(transformedBounds), ...clearances]
  const x = Math.min(...bounds.map((rect) => rect.x)) - padding * 2
  const y = Math.min(...bounds.map((rect) => rect.y)) - padding * 2
  const width = Math.max(...bounds.map((rect) => rect.x + rect.width)) - x + padding * 2
  const height = Math.max(...bounds.map((rect) => rect.y + rect.height)) - y + padding * 2
  return `<mask id="stair-readability-mask" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse"
    x="${x}" y="${y}" width="${width}" height="${height}" style="mask-type:luminance">
    <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="white"/>
    ${clearances.map((rect) => `<rect x="${rect.x - padding}" y="${rect.y - padding}" width="${rect.width + padding * 2}" height="${rect.height + padding * 2}" fill="black"/>`).join('')}
  </mask>`
}

const selectedOutlineBounds = (shape: Shape) => {
  if (shape.kind === 'text') {
    const scale = shape.scale ?? 1
    const text = shape.text.trim()
    const width = Math.max(10, text.length * 7.2 * scale)
    const height = Math.max(10, 14 * scale)
    return {
      x: shape.position.x,
      y: shape.position.y - height,
      width,
      height,
      padding: 2,
      minSize: 8
    }
  }

  if (shape.kind === 'symbol') {
    const bounds = symbolContentBounds(shape)
    return {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      padding: 2.5,
      minSize: 8
    }
  }

  const bounds = shapeBounds(shape)
  const padding =
    shape.kind === 'wall'
      ? 8
      : shape.kind === 'line' || shape.kind === 'door' || shape.kind === 'window' || shape.kind === 'gate'
        ? 4
        : 6
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, padding, minSize: 10 }
}

export const selectedOutlineTemplate = (selection: Shape | readonly Shape[] | null) => {
  if (!selection) return nothing
  const shapes = Array.isArray(selection) ? selection : [selection]
  if (!shapes.length) return nothing
  const individualBounds = shapes.map((shape) => selectedOutlineBounds(shape))
  const bounds =
    individualBounds.length === 1
      ? individualBounds[0]
      : {
          x: Math.min(...individualBounds.map((entry) => entry.x)),
          y: Math.min(...individualBounds.map((entry) => entry.y)),
          width:
            Math.max(...individualBounds.map((entry) => entry.x + entry.width)) -
            Math.min(...individualBounds.map((entry) => entry.x)),
          height:
            Math.max(...individualBounds.map((entry) => entry.y + entry.height)) -
            Math.min(...individualBounds.map((entry) => entry.y)),
          padding: 6,
          minSize: 10
        }
  return svg`
    <rect
      class="selected-outline"
      x=${bounds.x - bounds.padding}
      y=${bounds.y - bounds.padding}
      width=${Math.max(bounds.minSize, bounds.width + bounds.padding * 2)}
      height=${Math.max(bounds.minSize, bounds.height + bounds.padding * 2)}></rect>
  `
}

export const safeAreaTemplate = (rect: { x: number; y: number; width: number; height: number }) => svg`
  <rect
    class="print-safe-area"
    x=${rect.x}
    y=${rect.y}
    width=${rect.width}
    height=${rect.height}></rect>
`

export const rubberBandTemplate = (start: Point | null, end: Point | null) => {
  if (!start || !end) return nothing
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  const width = Math.abs(end.x - start.x)
  const height = Math.abs(end.y - start.y)
  return svg`<rect class="rubber-band" x=${x} y=${y} width=${width} height=${height}></rect>`
}

export const wallChainPreviewTemplate = (wallChain: { startPoint: Point } | null, chainPreviewEnd: Point | null) => {
  if (!wallChain || !chainPreviewEnd) return nothing
  const { startPoint } = wallChain
  return svg`
    <line class="shape shape-wall draft" x1=${startPoint.x} y1=${startPoint.y} x2=${chainPreviewEnd.x} y2=${chainPreviewEnd.y}></line>
  `
}

export const roomDraftTemplate = (start: Point, end: Point) => svg`
  <g class="room-draft">
    <line class="shape shape-wall draft" x1=${start.x} y1=${start.y} x2=${end.x} y2=${start.y}></line>
    <line class="shape shape-wall draft" x1=${end.x} y1=${start.y} x2=${end.x} y2=${end.y}></line>
    <line class="shape shape-wall draft" x1=${end.x} y1=${end.y} x2=${start.x} y2=${end.y}></line>
    <line class="shape shape-wall draft" x1=${start.x} y1=${end.y} x2=${start.x} y2=${start.y}></line>
  </g>
`

export const measurementTemplate = (from: Point | null, to: Point | null, drawingScale: number | null = null) => {
  if (!from || !to) return nothing
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < 2) return nothing
  const measure = drawingScale ? `${drawingLengthMetres(length, drawingScale).toFixed(2)} m` : `${(length / PAPER_WORLD_UNITS_PER_MM).toFixed(1)} mm`
  const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360
  const midX = (from.x + to.x) / 2
  const midY = (from.y + to.y) / 2
  return svg`
    <g class="measurement-overlay">
      <rect class="measurement-label-bg" x=${midX - 66} y=${midY - 26} width="132" height="20" rx="6"></rect>
      <text class="measurement-label" x=${midX} y=${midY - 12} text-anchor="middle">${measure} · ${angle.toFixed(0)}°</text>
    </g>
  `
}

export const wallMaskTemplate = (shapes: Shape[], worldWidth: number, worldHeight: number) => {
  const openingMaskWidth = 12
  const walls = shapes.filter((shape): shape is LineShape => shape.kind === 'wall')
  const openings = boundWallOpenings(shapes)
  if (!openings.length) return nothing

  const maskShapes = [...walls, ...openings]
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const shape of maskShapes) {
    const bounds = shapeBounds(shape)
    minX = Math.min(minX, bounds.x)
    minY = Math.min(minY, bounds.y)
    maxX = Math.max(maxX, bounds.x + bounds.width)
    maxY = Math.max(maxY, bounds.y + bounds.height)
  }
  const padding = 128
  const maskX = Number.isFinite(minX) ? minX - padding : -padding
  const maskY = Number.isFinite(minY) ? minY - padding : -padding
  const maskWidth = Number.isFinite(maxX - minX) ? Math.max(worldWidth, maxX - minX + padding * 2) : worldWidth
  const maskHeight = Number.isFinite(maxY - minY) ? Math.max(worldHeight, maxY - minY + padding * 2) : worldHeight

  return svg`
    <mask
      id="wall-opening-mask"
      x=${maskX}
      y=${maskY}
      width=${maskWidth}
      height=${maskHeight}
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse"
      style="mask-type: luminance;">
      <rect x=${maskX} y=${maskY} width=${maskWidth} height=${maskHeight} fill="white"></rect>
      ${openings.map(
        (shape) => svg`
          <line
            x1=${shape.start.x}
            y1=${shape.start.y}
            x2=${shape.end.x}
            y2=${shape.end.y}
            stroke="black"
            stroke-width=${openingMaskWidth}
            stroke-linecap="butt"></line>
        `
      )}
    </mask>
  `
}
