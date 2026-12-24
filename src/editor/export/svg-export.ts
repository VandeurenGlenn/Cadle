import { energyFlowArrows } from './energy-flow-arrows.js'
import { wallJunctionMarkup } from '../layout/wall-junctions.js'
import { escapeHtml, lineMetrics, shapeBounds, slidingDoorGeometry, slidingWindowGeometry } from '../../editor/model/model.js'
import { renderedSymbolScale } from '../../editor/model/symbol-scale.js'
import { heatingMarkup, type HeatingObstacle } from '../heating-plan.js'
import { waterMarkup } from '../sanitary.js'
import { heatingObstacleBounds } from '../heating-openings.js'
import { applySymbolTextOverrides, getCachedSymbolSvg } from '../symbol-svg-cache.js'
import { symbolTextPresentation } from '../symbol-metadata.js'
import { electricalConnectionMarkup } from '../electrical-connection-markup.js'
import { paperTextContentMarkup } from '../layout/paper-text-layout.js'
import type { LineShape, Point, Shape } from '../../editor/model/types.js'
import type { PaperPresetConfig } from '../constants.js'
import { DEFAULT_DRAW_STROKE, DEFAULT_DRAW_STROKE_WIDTH } from '../constants.js'
import type { Project } from '../../types.js'
import { buildProjectTitleBlockMarkup } from '../layout/project-title-block.js'
import { symbolLegendMarkup, bindingLabelsMarkup, drivewayOutlinesMarkup, roomLabelsMarkup, stairReadabilityMaskMarkup } from '../svg-templates.js'
import { pageLayout, PAPER_BINDING_LABEL_FONT_SIZE } from '../layout/page-layout.js'
import { DEFAULT_SYMBOL_STROKE_WIDTH, symbolStrokeWidthForViewBox } from '../../preferences/symbol-stroke-width.js'
import { isSocketSymbol, socketCopyOffsets, socketCount } from '../socket-multiplicity.js'
import { oneWireSocketConnector } from '../layout/onewire-symbol-nodes.js'
import { DEFAULT_ROOF_FILL, DEFAULT_ROOF_STROKE, roofGeometry, roofPathData, roofPatternPathData } from '../roof-geometry.js'
import { isStairVariant } from '../model/stair-geometry.js'
import { stairShapeGeometry } from '../model/stair-route.js'
import { drivewayGeometry, drivewayPatterns } from '../model/driveway.js'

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

const EXPORT_STYLE_BLOCK = `
  .shape { vector-effect: none; }
  .shape-line, .shape-wall { fill: none; stroke-linecap: round; }
  .shape-wall { stroke: #3b2c20; stroke-width: 6; stroke-linecap: butt; }
  .shape-line { stroke-width: 2; }

  .binding-label-text {
    fill: #2f241a;
    font: 700 ${PAPER_BINDING_LABEL_FONT_SIZE}px 'IBM Plex Sans', 'Segoe UI', sans-serif;
    letter-spacing: 0.03em;
    dominant-baseline: middle;
    stroke: rgba(255, 255, 255, 0.88);
    stroke-width: 1.6;
    paint-order: stroke;
  }

  .shape-door-opening { fill: none; stroke: none; }
  .shape-door-leaf { fill: none; stroke: #3b2c20; stroke-width: 3.5; stroke-linecap: round; }
  .shape-door-arc { fill: none; stroke: #3b2c20; stroke-width: 2; stroke-dasharray: 8 5; stroke-linecap: round; }
  .shape-door-hinge { display: none; }
  .shape-sliding-door-track { fill: none; stroke: #3b2c20; stroke-width: 1.5; stroke-dasharray: 4 3; }
  .shape-sliding-door-panel { fill: white; stroke-width: 2; stroke-linejoin: miter; }
  .shape-sliding-door-jamb { fill: none; stroke: #3b2c20; stroke-width: 3; }
  .shape-sliding-door-arrow { fill: none; stroke: #3b2c20; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .shape-sliding-window-track { fill: none; stroke: #3b2c20; stroke-width: 1.5; }
  .shape-sliding-window-panel { fill: white; stroke: #3b2c20; stroke-width: 2; stroke-linejoin: miter; }
  .shape-window-glass.shape-sliding-window-glass { stroke-width: 2; }
  .shape-sliding-window-arrow { fill: none; stroke: #3b2c20; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .shape-built-in-cabinet { fill: none; stroke: #3b2c20; }
  .shape-built-in-cabinet-inset, .shape-built-in-cabinet-divider { fill: none; stroke: #3b2c20; stroke-width: 1.4; }

  .shape-window-glass { fill: none; stroke: rgba(100, 190, 240, 0.92); stroke-width: 12; stroke-linecap: butt; }
  .shape-window-jamb { fill: none; stroke: #3b2c20; stroke-width: 3; stroke-linecap: round; }

  .shape-gate-opening { fill: none; stroke: none; }
  .shape-gate-leaf { fill: none; stroke: #3b2c20; stroke-width: 3.5; stroke-linecap: round; }
  .shape-gate-arc { fill: none; stroke: #3b2c20; stroke-width: 2; stroke-dasharray: 8 5; stroke-linecap: round; }
  .shape-gate-hinge { display: none; }

  .shape-rect { stroke-width: 2; }
  .shape-text {
    font-family: 'IBM Plex Sans', 'Segoe UI', sans-serif;
    font-weight: 600;
  }
`

const EXPORT_STYLE_BLOCK_MONO = `
  .shape { vector-effect: none; }
  .shape-line, .shape-wall { fill: none; stroke-linecap: round; }
  .shape-wall { stroke: #101010; stroke-width: 6; stroke-linecap: butt; }
  .shape-line { stroke: #000000; stroke-width: 2; }

  .binding-label-text {
    fill: #151515;
    font: 700 ${PAPER_BINDING_LABEL_FONT_SIZE}px 'IBM Plex Sans', 'Segoe UI', sans-serif;
    letter-spacing: 0.03em;
    dominant-baseline: middle;
    stroke: rgba(255, 255, 255, 0.92);
    stroke-width: 1.8;
    paint-order: stroke;
  }

  .shape-door-opening { fill: none; stroke: none; }
  .shape-door-leaf { fill: none; stroke: #151515; stroke-width: 3.8; stroke-linecap: round; }
  .shape-door-arc { fill: none; stroke: #3a3a3a; stroke-width: 2.4; stroke-dasharray: 8 5; stroke-linecap: round; }
  .shape-door-hinge { display: none; }

  .shape-window-glass { fill: none; stroke: #ffffff; stroke-width: 8; stroke-linecap: butt; }
  .shape-window-jamb { fill: none; stroke: #151515; stroke-width: 3.2; stroke-linecap: round; }

  .shape-gate-opening { fill: none; stroke: none; }
  .shape-gate-leaf { fill: none; stroke: #151515; stroke-width: 3.8; stroke-linecap: round; }
  .shape-gate-arc { fill: none; stroke: #3a3a3a; stroke-width: 2.4; stroke-dasharray: 8 5; stroke-linecap: round; }
  .shape-gate-hinge { display: none; }

  .shape-rect { stroke-width: 2.4; }
  .shape-text {
    font-family: 'IBM Plex Sans', 'Segoe UI', sans-serif;
    font-weight: 600;
    fill: #121212;
  }
`

const shapeTransform = (shape: Extract<Shape, { position: Point }>): string => {
  const rotate = shape.rotation ? ` rotate(${shape.rotation})` : ''
  const scale = shape.flipX || shape.flipY ? ` scale(${shape.flipX ? -1 : 1} ${shape.flipY ? -1 : 1})` : ''
  return rotate || scale
    ? ` transform="translate(${shape.position.x} ${shape.position.y})${rotate}${scale} translate(${-shape.position.x} ${-shape.position.y})"`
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
  return rotate || scale ? ` transform="translate(${cx} ${cy})${rotate}${scale} translate(${-cx} ${-cy})"` : ''
}

const resolveExportAssetHref = (path: string): string => {
  if (path.startsWith('symbols/')) {
    if (typeof window !== 'undefined' && window.location) {
      return new URL(path, document.baseURI).toString()
    }
    return `/${path}`
  }
  return path
}

export const selectedOutlineMarkup = (shape: Shape | null): string => {
  if (!shape) return ''
  const bounds = shapeBounds(shape)
  const padding = shape.kind === 'wall' ? 12 : shape.kind === 'text' ? 6 : 8
  return `
      <rect
        class="selected-outline"
        x="${bounds.x - padding}"
        y="${bounds.y - padding}"
        width="${Math.max(12, bounds.width + padding * 2)}"
        height="${Math.max(12, bounds.height + padding * 2)}"></rect>
    `
}

export const shapeMarkup = (
  shape: Shape,
  selected: boolean,
  extraClass = '',
  symbolStrokeWidthPreference = DEFAULT_SYMBOL_STROKE_WIDTH,
  monochrome = false,
  heatingObstacles: HeatingObstacle[] = [],
  scene: readonly Shape[] = [],
  drivewaySurfaceOnly = false
): string => {
  if (shape.hidden) return ''
  if (shape.kind === 'rect' && shape.sanitary) return waterMarkup(shape,selected,monochrome)
  if (shape.kind === 'rect' && shape.heating) return heatingMarkup(shape, selected, monochrome, heatingObstacles, scene)
  const selectedAttr = selected ? 'true' : 'false'
  switch (shape.kind) {
    case 'wall':
    case 'line':
      if (shape.kind === 'line' && shape.connection) return electricalConnectionMarkup(shape, selected, extraClass)
      const lineStrokeAttr = ` stroke="${escapeHtml(shape.stroke ?? DEFAULT_DRAW_STROKE)}"`
      const lineStrokeWidthStyle =
        typeof shape.strokeWidth === 'number' ? ` style="stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;"`
          : shape.kind === 'line' ? ` style="stroke-width: ${DEFAULT_DRAW_STROKE_WIDTH}px;"` : ''
      return `
          <line
            class="shape shape-${shape.kind} ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            ${lineStrokeAttr}${lineStrokeWidthStyle}
            x1="${shape.start.x}"
            y1="${shape.start.y}"
            x2="${shape.end.x}"
            y2="${shape.end.y}"></line>
        `
    case 'door': {
      if (shape.doorStyle === 'sliding') {
        const geometry = slidingDoorGeometry(shape)
        const strokeWidthStyle =
          typeof shape.strokeWidth === 'number' ? ` style="stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;"` : ''
        return `
          <line class="shape shape-sliding-door-track ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${shape.start.x}" y1="${shape.start.y}" x2="${shape.end.x}" y2="${shape.end.y}"></line>
          <path class="shape shape-door-leaf shape-sliding-door-panel ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} d="${geometry.panelPath}"></path>
          <path class="shape shape-sliding-door-jamb ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" d="${geometry.jambPath}"></path>
          <path class="shape shape-sliding-door-arrow ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" d="M ${geometry.arrowStart.x} ${geometry.arrowStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} M ${geometry.arrowHeadStart.x} ${geometry.arrowHeadStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} L ${geometry.arrowHeadEnd.x} ${geometry.arrowHeadEnd.y}"></path>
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
      const strokeWidthStyle =
        typeof shape.strokeWidth === 'number' ? ` style="stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;"` : ''
      return `
          <line class="shape shape-door-opening ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${shape.start.x}" y1="${shape.start.y}" x2="${shape.end.x}" y2="${shape.end.y}"></line>
          <line class="shape shape-door-leaf ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} x1="${shape.start.x}" y1="${shape.start.y}" x2="${tipX}" y2="${tipY}"></line>
          <path class="shape shape-door-arc ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} d="${arcD}"></path>
          <circle class="shape shape-door-hinge ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" cx="${shape.start.x}" cy="${shape.start.y}" r="4"></circle>
        `
    }
    case 'window': {
      if (shape.windowStyle === 'sliding') {
        const geometry = slidingWindowGeometry(shape)
        const strokeWidthStyle =
          typeof shape.strokeWidth === 'number' ? ` style="stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;"` : ''
        return `
          <line class="shape shape-sliding-window-track ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${shape.start.x}" y1="${shape.start.y}" x2="${shape.end.x}" y2="${shape.end.y}"></line>
          <path class="shape shape-sliding-window-panel ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} d="${geometry.panelPath}"></path>
          <line class="shape shape-window-glass shape-sliding-window-glass ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${geometry.upperStart.x}" y1="${geometry.upperStart.y}" x2="${geometry.upperEnd.x}" y2="${geometry.upperEnd.y}"></line>
          <line class="shape shape-window-glass shape-sliding-window-glass ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${geometry.lowerStart.x}" y1="${geometry.lowerStart.y}" x2="${geometry.lowerEnd.x}" y2="${geometry.lowerEnd.y}"></line>
          <path class="shape shape-window-jamb ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" d="${geometry.jambPath}"></path>
          <path class="shape shape-sliding-window-arrow ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" d="M ${geometry.arrowStart.x} ${geometry.arrowStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} M ${geometry.arrowHeadStart.x} ${geometry.arrowHeadStart.y} L ${geometry.arrowTip.x} ${geometry.arrowTip.y} L ${geometry.arrowHeadEnd.x} ${geometry.arrowHeadEnd.y}"></path>
        `
      }
      const { nx, ny } = lineMetrics(shape)
      const jambLength = 12
      const strokeWidthStyle =
        typeof shape.strokeWidth === 'number' ? ` style="stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;"` : ''
      return `
          <line class="shape shape-window-glass ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} x1="${shape.start.x}" y1="${shape.start.y}" x2="${shape.end.x}" y2="${shape.end.y}"></line>
          <line class="shape shape-window-jamb ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${shape.start.x - nx * jambLength}" y1="${shape.start.y - ny * jambLength}" x2="${shape.start.x + nx * jambLength}" y2="${shape.start.y + ny * jambLength}"></line>
          <line class="shape shape-window-jamb ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${shape.end.x - nx * jambLength}" y1="${shape.end.y - ny * jambLength}" x2="${shape.end.x + nx * jambLength}" y2="${shape.end.y + ny * jambLength}"></line>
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
      const arc1D = `M ${tip1x} ${tip1y} A ${half} ${half} 0 0 ${sweepFlag} ${mx} ${my}`
      const sweepFlag2 = shape.flipSide ? 0 : 1
      const arc2D = `M ${tip2x} ${tip2y} A ${half} ${half} 0 0 ${sweepFlag2} ${mx} ${my}`
      const strokeWidthStyle =
        typeof shape.strokeWidth === 'number' ? ` style="stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;"` : ''
      return `
          <line class="shape shape-gate-opening ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" x1="${shape.start.x}" y1="${shape.start.y}" x2="${shape.end.x}" y2="${shape.end.y}"></line>
          <line class="shape shape-gate-leaf ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} x1="${shape.start.x}" y1="${shape.start.y}" x2="${tip1x}" y2="${tip1y}"></line>
          <line class="shape shape-gate-leaf ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} x1="${shape.end.x}" y1="${shape.end.y}" x2="${tip2x}" y2="${tip2y}"></line>
          <path class="shape shape-gate-arc ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} d="${arc1D}"></path>
          <path class="shape shape-gate-arc ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}"${strokeWidthStyle} d="${arc2D}"></path>
          <circle class="shape shape-gate-hinge ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" cx="${shape.start.x}" cy="${shape.start.y}" r="3"></circle>
          <circle class="shape shape-gate-hinge ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" cx="${shape.end.x}" cy="${shape.end.y}" r="3"></circle>
        `
    }
    case 'rect': {
      const bounds = shapeBounds(shape)
      const fillAttr = ` fill="${escapeHtml(shape.fill ?? 'transparent')}"`
      const strokeAttr = ` stroke="${escapeHtml(shape.stroke ?? '#000000')}"`
      const strokeWidthStyle =
        typeof shape.strokeWidth === 'number' ? ` style="stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;"` : ''
      if (shape.variant === 'driveway-route' && shape.drivewayRoute) {
        const geometry = drivewayGeometry(shape)
        return `<g class="shape shape-rect shape-driveway ${extraClass}" data-shape-id="${escapeHtml(shape.id)}" ${rectTransform(shape, bounds)}
          fill="none" stroke-linecap="butt" stroke-linejoin="round">
          ${shape.drivewayClosed
            ? `<path class="driveway-surface" d="${geometry.path}" fill="url(#driveway-${shape.drivewayMaterial ?? 'pavers'})" stroke="${drivewaySurfaceOnly ? 'none' : monochrome ? '#333333' : '#625d56'}" stroke-width="2"></path>`
            : `${drivewaySurfaceOnly ? '' : `<path d="${geometry.path}" stroke="${monochrome ? '#333333' : '#625d56'}" stroke-width="${geometry.width + 2}"></path>`}
          <path class="driveway-surface" d="${geometry.path}" stroke="url(#driveway-${shape.drivewayMaterial ?? 'pavers'})" stroke-width="${geometry.width}"></path>
          `}
        </g>`
      }
      if (isStairVariant(shape.variant)) {
        const geometry = stairShapeGeometry(shape, scene)
        return `
          <g class="shape shape-rect shape-stairs ${extraClass}" data-shape-id="${shape.id}" data-stair-variant="${shape.variant}"
            data-selected="${selectedAttr}" ${rectTransform(shape, bounds)}
            fill="none"${strokeAttr} stroke-width="${shape.strokeWidth ?? 2}" stroke-linejoin="round"${strokeWidthStyle}>
            <path class="stairs-outline" d="${geometry.outline}"${fillAttr}></path>
            <path class="stairs-treads" d="${geometry.treads}"></path>
            <path class="stairs-arrow" d="${geometry.arrow}"></path>
            ${geometry.breakLine ? `<path class="stairs-break" d="${geometry.breakLine}"></path>` : ''}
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
          ? `<line class="shape-built-in-cabinet-divider" x1="${(x1 + x2) / 2}" y1="${y1}" x2="${(x1 + x2) / 2}" y2="${y2}"></line>`
          : `<line class="shape-built-in-cabinet-divider" x1="${x1}" y1="${(y1 + y2) / 2}" x2="${x2}" y2="${(y1 + y2) / 2}"></line>`
        return `
          <g class="shape shape-rect shape-built-in-cabinet ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" ${transform}${strokeWidthStyle}>
            <rect x="${bounds.x}" y="${bounds.y}" width="${Math.max(1, bounds.width)}" height="${Math.max(1, bounds.height)}"${fillAttr}${strokeAttr}></rect>
            <rect class="shape-built-in-cabinet-inset" x="${x1}" y="${y1}" width="${Math.max(0.5, x2 - x1)}" height="${Math.max(0.5, y2 - y1)}"></rect>
            ${divider}
          </g>
        `
      }
      if (shape.variant === 'roof-left' || shape.variant === 'roof-straight' || shape.variant === 'roof-right') {
        const transform = rectTransform(shape, bounds)
        const roofPath = roofPathData(roofGeometry(bounds, shape.variant))
        const roofFillAttr = ` fill="${escapeHtml(shape.fill ?? DEFAULT_ROOF_FILL)}"`
        const roofStrokeAttr = ` stroke="${escapeHtml(shape.stroke ?? DEFAULT_ROOF_STROKE)}"`
        const roofPattern = shape.roofPattern ?? 'none'
        const patternPath = roofPatternPathData(bounds, roofPattern)
        return `
          <g
            class="shape shape-rect shape-roof ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            data-roof-direction="${shape.variant === 'roof-left' ? 'left' : shape.variant === 'roof-right' ? 'right' : 'straight'}"
            data-roof-pattern="${roofPattern}"
            ${transform}
            ${strokeWidthStyle}>
            <rect x="${bounds.x}" y="${bounds.y}" width="${Math.max(1, bounds.width)}" height="${Math.max(1, bounds.height)}"${roofFillAttr}${roofStrokeAttr}></rect>
            ${patternPath ? `<path class="roof-pattern" d="${patternPath}" fill="none"${roofStrokeAttr} stroke-width="${Math.max(0.75, (shape.strokeWidth ?? 2) * 0.55)}" stroke-opacity="0.38"></path>` : ''}
            <path class="roof-ridges" d="${roofPath}" fill="none"${roofStrokeAttr}></path>
          </g>
        `
      }
      if (shape.variant === 'circle') {
        const cx = bounds.x + bounds.width / 2
        const cy = bounds.y + bounds.height / 2
        const transform = rectTransform(shape, bounds)
        return `
          <ellipse
            class="shape shape-rect ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            ${transform}
            ${strokeWidthStyle}
            cx="${cx}"
            cy="${cy}"
            rx="${Math.max(0.5, bounds.width / 2)}"
            ry="${Math.max(0.5, bounds.height / 2)}"${fillAttr}${strokeAttr}></ellipse>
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
        return `
          <path
            class="shape shape-rect ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            ${transform}
            ${strokeWidthStyle}
            d="${path}"
            fill="none"${strokeAttr}></path>
        `
      }
      const transform = rectTransform(shape, bounds)
      return `
          <rect
            class="shape shape-rect ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            ${transform}
            ${strokeWidthStyle}
            x="${bounds.x}"
            y="${bounds.y}"
            width="${Math.max(1, bounds.width)}"
            height="${Math.max(1, bounds.height)}"${fillAttr}${strokeAttr}></rect>
        `
    }
    case 'text':
      const textFillAttr = `fill="${escapeHtml(shape.fill ?? '#000000')}"`
      const textStrokeAttr = shape.stroke ? ` stroke="${escapeHtml(shape.stroke)}"` : ' stroke="none"'
      const fontFamilyStyle = shape.fontFamily ? `font-family: ${shape.fontFamily}; ` : ''
      const fontWeightStyle = typeof shape.fontWeight === 'number' ? `font-weight: ${shape.fontWeight}; ` : ''
      const letterSpacingStyle =
        typeof shape.letterSpacing === 'number' ? `letter-spacing: ${shape.letterSpacing}px; ` : ''
      const textStyle =
        typeof shape.strokeWidth === 'number'
          ? `${fontFamilyStyle}${fontWeightStyle}${letterSpacingStyle}font-size: ${18 * (shape.scale ?? 1)}px; stroke-width: ${Math.max(0.5, shape.strokeWidth)}px;`
          : `${fontFamilyStyle}${fontWeightStyle}${letterSpacingStyle}font-size: ${18 * (shape.scale ?? 1)}px;`
      return `
          <text
            class="shape shape-text ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            ${shapeTransform(shape)}
            style="${textStyle}"
            ${textFillAttr}${textStrokeAttr}
            text-anchor="${shape.textAnchor ?? 'start'}"
            x="${shape.position.x}"
            y="${shape.position.y}">${paperTextContentMarkup(shape)}</text>
        `
    case 'symbol': {
      const size = 24 * renderedSymbolScale(shape.path, shape.scale)
      const offsets = isSocketSymbol(shape) ? socketCopyOffsets(socketCount(shape), size, shape.path) : [0]
      const connector = oneWireSocketConnector(shape)
      const connectorMarkup = connector
        ? `<line x1="${connector.start.x}" y1="${connector.start.y}" x2="${connector.end.x}" y2="${connector.end.y}" stroke="#000000" stroke-width="2"></line>` : ''
      const x = shape.position.x - size / 2
      const y = shape.position.y - size / 2
      const symbolSvg = getCachedSymbolSvg(shape.path)
      if (symbolSvg) {
        const symbolInner = applySymbolTextOverrides(shape.path, symbolSvg.inner, shape.symbolTextOverrides)
        const metadataText = symbolTextPresentation(shape)
        const normalizedStrokeWidth = symbolStrokeWidthForViewBox(symbolSvg.viewBox, size, symbolStrokeWidthPreference)
        const symbolStyle =
          `${shape.fill ? `--symbol-fill:${escapeHtml(shape.fill)};` : ''}` +
          `${shape.stroke ? `--symbol-stroke:${escapeHtml(shape.stroke)};` : ''}` +
          `--symbol-stroke-width:${typeof shape.strokeWidth === 'number' ? shape.strokeWidth : normalizedStrokeWidth};`
        return `
          <g class="shape shape-symbol ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" ${shapeTransform(shape)}>
            ${connectorMarkup}${offsets.map((offset, index) => `<svg x="${shape.position.x - size / 2 + offset}" y="${y}" width="${size}" height="${size}" viewBox="${escapeHtml(symbolSvg.viewBox)}" preserveAspectRatio="xMidYMid meet" overflow="visible" style="${symbolStyle}overflow:visible;">${symbolInner}${index === 0 ? metadataText.inner : ''}</svg>`).join('')}${metadataText.annotations}
          </g>
        `
      }
      const symbolHref = resolveExportAssetHref(shape.path)
      if (offsets.length > 1) {
        return `
          <g class="shape shape-symbol ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" ${shapeTransform(shape)}>
            ${connectorMarkup}${offsets.map((offset) => `<image href="${escapeHtml(symbolHref)}" xlink:href="${escapeHtml(symbolHref)}" x="${x + offset}" y="${y}" width="${size}" height="${size}"></image>`).join('')}
          </g>
        `
      }
      return `
          <image
            class="shape shape-symbol ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            ${shapeTransform(shape)}
            href="${escapeHtml(symbolHref)}"
            xlink:href="${escapeHtml(symbolHref)}"
            x="${x}"
            y="${y}"
            width="${size}"
            height="${size}"></image>
        `
    }
    case 'image': {
      const x = shape.position.x - shape.width / 2
      const y = shape.position.y - shape.height / 2
      const imageHref = resolveExportAssetHref(shape.path)
      const imageStrokeWidth = typeof shape.strokeWidth === 'number' ? Math.max(0.5, shape.strokeWidth) : 1
      const imageHasDecoration = Boolean(shape.fill || shape.stroke)
      const imageDecoration = imageHasDecoration
        ? `<rect class="shape shape-image-decoration ${extraClass}" data-shape-id="${shape.id}" data-selected="${selectedAttr}" ${shapeTransform(shape)} x="${x}" y="${y}" width="${shape.width}" height="${shape.height}" fill="${escapeHtml(shape.fill || 'none')}" stroke="${escapeHtml(shape.stroke || 'none')}" style="stroke-width: ${imageStrokeWidth}px;"></rect>`
        : ''
      return `
          ${imageDecoration}
          <image
            class="shape shape-image ${extraClass}"
            data-shape-id="${shape.id}"
            data-selected="${selectedAttr}"
            ${shapeTransform(shape)}
            href="${escapeHtml(imageHref)}"
            xlink:href="${escapeHtml(imageHref)}"
            x="${x}"
            y="${y}"
            width="${shape.width}"
            height="${shape.height}"></image>
        `
    }
  }
}

export const buildWallMask = (shapes: Shape[], worldWidth: number, worldHeight: number): string => {
  const openingMaskWidth = 8
  const walls = shapes.filter((shape): shape is LineShape => shape.kind === 'wall')
  const openings = shapes
    .filter((shape): shape is LineShape => shape.kind === 'door' || shape.kind === 'window' || shape.kind === 'gate')
    .filter((opening) => openingMatchesWall(opening, walls))
  if (!openings.length) return ''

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

  const openingStrokes = openings
    .map(
      (shape) =>
        `<line x1="${shape.start.x}" y1="${shape.start.y}" x2="${shape.end.x}" y2="${shape.end.y}" stroke="black" stroke-width="${openingMaskWidth}" stroke-linecap="butt"/>`
    )
    .join('')
  return `<mask id="wall-opening-mask" x="${maskX}" y="${maskY}" width="${maskWidth}" height="${maskHeight}" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" style="mask-type: luminance">
      <rect x="${maskX}" y="${maskY}" width="${maskWidth}" height="${maskHeight}" fill="white"/>
      ${openingStrokes}
    </mask>`
}

const buildWallOpeningCuts = (shapes: Shape[], cutColor: string): string => {
  const openingCutWidth = 8.4
  const walls = shapes.filter((shape): shape is LineShape => shape.kind === 'wall')
  const openings = shapes
    .filter((shape): shape is LineShape => shape.kind === 'door' || shape.kind === 'window' || shape.kind === 'gate')
    .filter((opening) => openingMatchesWall(opening, walls))
  if (!openings.length) return ''

  return openings
    .map(
      (shape) =>
        `<line class="wall-opening-cut" x1="${shape.start.x}" y1="${shape.start.y}" x2="${shape.end.x}" y2="${shape.end.y}" stroke="${cutColor}" stroke-width="${openingCutWidth}" stroke-linecap="butt"/>`
    )
    .join('')
}

export const buildSvgDocument = (options: {
  shapes: Shape[]
  selectedShape: Shape | null
  paper: PaperPresetConfig
  worldWidth: number
  worldHeight: number
  project?: Project | null
  pageName?: string
  pageKey?: string
  printMargin?: number
  legendPosition?: Point
  drawingScale?: number | null
  symbolStrokeWidth?: number
  viewBox?: { x: number; y: number; width: number; height: number }
  monochrome?: boolean
  showEnergyFlow?: boolean
}): string => {
  const groupedMarkup = (shapes: Shape[]) => {
    const heatingScale = options.drawingScale ?? options.shapes.find((shape) => shape.heating?.kind === 'zone')?.heating?.drawingScale
    const obstacles = heatingObstacleBounds(options.shapes, shapeBounds, heatingScale)
    const entries: Array<{ type: 'single'; shape: Shape } | { type: 'group'; groupId: string; shapes: Shape[] }> = []
    const groups = new Map<string, Shape[]>()

    for (const shape of shapes) {
      if (!shape.groupId) {
        entries.push({ type: 'single', shape })
        continue
      }

      const existing = groups.get(shape.groupId)
      if (existing) {
        existing.push(shape)
        continue
      }

      const grouped: Shape[] = [shape]
      groups.set(shape.groupId, grouped)
      entries.push({ type: 'group', groupId: shape.groupId, shapes: grouped })
    }

    return entries
      .map((entry) =>
        entry.type === 'single'
          ? shapeMarkup(entry.shape, false, '', options.symbolStrokeWidth, options.monochrome, obstacles, options.shapes, true)
          : `<g class="shape-group" data-group-id="${entry.groupId}">${entry.shapes
              .map((shape) => shapeMarkup(shape, false, '', options.symbolStrokeWidth, options.monochrome, obstacles, options.shapes, true))
              .join('')}</g>`
      )
      .join('')
  }

  const wallOpeningCuts = buildWallOpeningCuts(options.shapes, '#ffffff')
  const drivewayShapes = options.shapes.filter((shape) => shape.kind === 'rect' && shape.variant === 'driveway-route')
  const drivewayMarkup = drivewayOutlinesMarkup(drivewayShapes, options.monochrome) + groupedMarkup(drivewayShapes)
  const wallMarkup = groupedMarkup(options.shapes.filter((shape) => shape.kind === 'wall')) + wallJunctionMarkup(options.shapes, options.monochrome)
  const stairShapes = options.shapes.filter((shape) => shape.kind === 'rect' && isStairVariant(shape.variant))
  const stairMarkup = stairShapes.length ? `<g mask="url(#stair-readability-mask)">${groupedMarkup(stairShapes)}</g>` : ''
  const nonSymbolMarkup = groupedMarkup(
    options.shapes.filter((shape) =>
      shape.kind !== 'wall' && shape.kind !== 'symbol' &&
      !(shape.kind === 'rect' && (isStairVariant(shape.variant) || shape.variant === 'driveway-route')))
  )
  const symbolMarkup = groupedMarkup(options.shapes.filter((shape) => shape.kind === 'symbol'))
  const shell =
    typeof window !== 'undefined'
      ? (window as unknown as {
          cadleShell?: { project?: Project | null; currentPageName?: string; loadedPage?: string }
        })
      : {}
  const viewBox = options.viewBox ?? { x: 0, y: 0, width: options.worldWidth, height: options.worldHeight }
  const project = options.project ?? shell.cadleShell?.project ?? null
  const pageName = options.pageName ?? shell.cadleShell?.currentPageName ?? ''
  const pageKey = options.pageKey ?? shell.cadleShell?.loadedPage ?? ''
  const arrows = options.showEnergyFlow && project?.pages?.[pageKey]?.pageType === 'onewire'
    ? energyFlowArrows(options.shapes) : undefined
  const labelMarkup = roomLabelsMarkup(options.shapes) + bindingLabelsMarkup(options.shapes) +
    symbolLegendMarkup(options.shapes, options.worldWidth, options.worldHeight, options.printMargin, options.legendPosition, false, arrows?.legend)
  const titleBlockMarkup = buildProjectTitleBlockMarkup(
    project,
    pageName,
    options.worldWidth,
    options.worldHeight,
    pageKey,
    1,
    0,
    0,
    options.printMargin,
    options.drawingScale
  )
  const markup = `${drivewayMarkup}${wallMarkup}${wallOpeningCuts}${stairMarkup}${nonSymbolMarkup}${arrows?.markup ?? ''}${symbolMarkup}${labelMarkup}${titleBlockMarkup}`
  const exportStyle = options.monochrome ? EXPORT_STYLE_BLOCK_MONO : EXPORT_STYLE_BLOCK
  const defs = `<style><![CDATA[${exportStyle}]]></style>${drivewayPatterns(options.monochrome)}${stairReadabilityMaskMarkup(options.shapes)}`
  return `
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}" width="${options.paper.widthMm}mm" height="${options.paper.heightMm}mm" style="background:#ffffff;">
        <defs>${defs}</defs>
        <rect width="100%" height="100%" fill="#ffffff"></rect>
        ${markup}
      </svg>
    `.trim()
}

export const safeAreaRect = (
  paper: PaperPresetConfig,
  printMargin: number,
  worldWidth: number,
  worldHeight: number
) => {
  return pageLayout(worldWidth, worldHeight, printMargin, worldWidth / paper.widthMm).content
}
