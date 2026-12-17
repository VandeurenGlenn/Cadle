import type { Point, SymbolShape } from '../../editor/model/types.js'
import { PAPER_WORLD_UNITS_PER_MM } from '../constants.js'
import { renderedSymbolScale } from '../model/symbol-scale.js'
import { isSocketSymbol, socketCopyOffsets, socketCount } from '../socket-multiplicity.js'

// Physical sizes shared by manually placed and generated one-wire symbols.
// Protection devices and the complete earthing assembly have equal height;
// the earthing assembly must not dominate the switching bodies.
const PROTECTION_HEIGHT_MM = 16
const EARTHING_HEIGHT_MM = 16
const ROW_SYMBOL_SCALE_FACTOR = 1.5
// Compact control drawings need extra optical size beside the classic switch
// and circular lamps. Keep that reference pair unchanged.
const COMPACT_ROW_SYMBOL_FACTOR = 1.25
const COMPACT_ROW_SYMBOL = /(?:switches\/impulse relay|consumption appliances\/fluorescent lamp)\.svg$/i
// Keep button rings readable at a balanced 4.25 mm paper diameter.
const PUSH_BUTTON_SYMBOL_FACTOR = 4.25 / 3
const PUSH_BUTTON_SYMBOL = /switches\/(?:illuminated |double )?push button\.svg$/i
const ONE_WIRE_PROJECTOR_BEAM_PATH = /consumption appliances\/projector with (little )?divergent beam\.svg$/i
export const ONE_WIRE_DEFAULT_SCALE = (6 * PAPER_WORLD_UNITS_PER_MM) / 24
export const ONE_WIRE_BREAKER_SCALE = (PROTECTION_HEIGHT_MM * PAPER_WORLD_UNITS_PER_MM) / 24
export const ONE_WIRE_METER_SCALE = (8 * PAPER_WORLD_UNITS_PER_MM) / 24

// Match the breaker height despite the RCD's wider source viewBox.
export const ONE_WIRE_RCD_SCALE = (PROTECTION_HEIGHT_MM * PAPER_WORLD_UNITS_PER_MM * 38.5625) / (24 * 29.8893)
export const ONE_WIRE_RENDERED_STROKE_WIDTH = 2
export const ONE_WIRE_BUS_STROKE_WIDTH = 4
export const ONE_WIRE_PROTECTION_RAIL_GAP = 5 * PAPER_WORLD_UNITS_PER_MM

// Trikker-style wire connection metadata for the built-in one-wire symbols.
// node — not the bounding box — lands on the wire axis, and defines how wide
// the wire interruption around that node should be. `cutRadius: null` means
// the wire passes through uncut (e.g. lamp crosses drawn on top of the wire).
export type OneWireNodeInfo = {
  // Offset from the shape's 24×scale box center to the connection node.
  offset: Point
  // Half-width of the wire interruption around the node; null = passthrough.
  cutHalfWidth: number | null
}

export type OneWireTerminalInfo = {
  top?: Point
  bottom?: Point
  left?: Point
  right?: Point
}

type NodeSpec = {
  viewBox: { width: number; height: number }
  node: Point
  cutRadius: number | null
  // Exact ports for compound symbols whose contacts do not form one circle.
  connectionPorts?: Partial<Record<'top' | 'bottom' | 'left' | 'right', Point>>
  crosswiseConnectionPorts?: Partial<Record<'top' | 'bottom' | 'left' | 'right', Point>>
  connectionPortsOnly?: boolean
  protectionBody?: { left: number; right: number }
  // Explicit one-wire scale for symbols without a standard node circle.
  oneWireScale?: number
  // Rotate the symbol when placed inline on a horizontal wire (e.g. TL bar).
  rotation?: number
}

// All Visio switch symbols share the same node circle radius (2.83465) inside
// differently sized viewBoxes — normalizing on the node keeps every switch's
// circle the same rendered size on the wire.
const SWITCH_NODE_RADIUS = 2.83465
const APPLIANCE_CONTACT_RADIUS = 2.26772

const NODE_SPECS: Array<{ match: RegExp; spec: NodeSpec }> = [
  {
    match: /electrical devices\/junction box small\.svg$/i,
    spec: {
      viewBox: { width: 11.5786, height: 11.5786 },
      node: { x: 5.78929, y: 5.78929 },
      cutRadius: 5.66929,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /electrical devices\/junction box\.svg$/i,
    spec: {
      viewBox: { width: 51.2636, height: 11.5786 },
      node: { x: 24.49795, y: 5.78929 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /data and communication\/utp rj45\.svg$/i,
    spec: {
      viewBox: { width: 100, height: 100 },
      node: { x: 50, y: 50 },
      cutRadius: 36,
      connectionPorts: {
        left: { x: 14, y: 50 }, right: { x: 86, y: 50 },
        top: { x: 50, y: 14 }, bottom: { x: 50, y: 86 }
      },
      oneWireScale: 2.5
    }
  },
  {
    match: /wires\/underground cable\.svg$/i,
    spec: {
      viewBox: { width: 24, height: 54 },
      node: { x: 14, y: 52 },
      cutRadius: null,
      oneWireScale: 4.5
    }
  },
  {
    match:
      /wires\/(?:cable (?:in conduit(?: recessed in wall)?|without conduit|on wall|recessed in wall)|underground cable)\.svg$/i,
    spec: {
      viewBox: { width: 24, height: 54 },
      node: { x: 12, y: 52 },
      cutRadius: null,
      oneWireScale: 4.5
    }
  },
  {
    match: /socket outlets\/wall outlet with grounding for floorplan\.svg$/i,
    spec: {
      viewBox: { width: 8.50772, height: 11.5786 },
      node: { x: 0.12, y: 5.78 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /socket outlets\/wall outlet with integrated safety shutter for floorplan\.svg$/i,
    spec: {
      viewBox: { width: 8.50771, height: 11.5806 },
      node: { x: 0.12, y: 5.78 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /socket outlets\/.*for floorplan\.svg$/i,
    spec: {
      viewBox: { width: 8.5115, height: 11.5955 },
      node: { x: 0.12, y: 5.8 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /socket outlets\/wall outlet with grounding\.svg$/i,
    spec: {
      viewBox: { width: 4.96441, height: 11.5786 },
      node: { x: 0.12, y: 5.79 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /socket outlets\/wall outlet with integrated safety shutter\.svg$/i,
    spec: {
      viewBox: { width: 4.96441, height: 11.5806 },
      node: { x: 0.11, y: 5.79 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /socket outlets\/.*\.svg$/i,
    spec: {
      viewBox: { width: 4.96819, height: 11.5955 },
      node: { x: 0.12, y: 5.81 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /switches\/switch general symbol\.svg$/i,
    spec: { viewBox: { width: 6.82076, height: 13.368 }, node: { x: 2.955, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/(?:illuminated )?push button\.svg$/i,
    spec: {
      viewBox: { width: 8.74394, height: 8.74394 },
      node: { x: 4.37197, y: 4.37197 },
      cutRadius: 4.25197
    }
  },
  {
    match: /switches\/double push button\.svg$/i,
    spec: {
      viewBox: { width: 13.68, height: 8.74394 },
      node: { x: 6.9, y: 4.13197 },
      cutRadius: 6.78,
      connectionPorts: {
        left: { x: 0.12, y: 4.13197 },
        right: { x: 13.68, y: 4.13197 },
        top: { x: 3.32, y: 0.93197 },
        bottom: { x: 3.32, y: 7.33197 }
      },
      oneWireScale: 1.425 * ROW_SYMBOL_SCALE_FACTOR
    }
  },
  {
    match: /switches\/push switch with safety cover\.svg$/i,
    spec: {
      viewBox: { width: 10.1613, height: 20.2715 },
      node: { x: 4.37197, y: 10.04123 },
      cutRadius: 4.25197,
      oneWireScale: 0.95 * ROW_SYMBOL_SCALE_FACTOR
    }
  },
  {
    match: /switches\/single pole switch with indicator light\.svg$/i,
    spec: { viewBox: { width: 17.2974, height: 13.368 }, node: { x: 11.455, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/single pole change over switch\.svg$/i,
    // Change-over uses a tall viewBox; include outer group translation so the
    // contact circle center lands exactly on the wire axis.
    spec: { viewBox: { width: 11.6776, height: 20.8268 }, node: { x: 5.835, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /(?:Custom breaker|protection devices\/automaat)\.svg$/i,
    spec: {
      viewBox: { width: 28.783, height: 28.8265 },
      protectionBody: { left: 5.6536, right: 15.3836 },
      node: { x: 15.3836, y: 28.47 },
      cutRadius: 2.83465,
      oneWireScale: ONE_WIRE_BREAKER_SCALE,
      rotation: 0
    }
  },
  {
    match: /(?:Custom )?Residual-current circuit breaker\.svg$/i,
    spec: {
      viewBox: { width: 38.5625, height: 29.8893 },
      protectionBody: { left: 5.6536, right: 15.3836 },
      node: { x: 15.3836, y: 29.5293 },
      cutRadius: 2.83465,
      // Its wide viewBox otherwise makes the visible breaker body shorter
      // than the square custom automaat at the same numerical scale.
      oneWireScale: ONE_WIRE_RCD_SCALE,
      rotation: 0
    }
  },
  {
    match: /switches\/single pole illuminated switch\.svg$/i,
    spec: { viewBox: { width: 6.82076, height: 13.368 }, node: { x: 2.955, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/(?:single pole (?:delayed|pull)|double pole(?: illuminated)?|triple pole) switch\.svg$/i,
    spec: { viewBox: { width: 8.79345, height: 13.368 }, node: { x: 2.955, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/dimmer switch\.svg$/i,
    spec: { viewBox: { width: 9.00472, height: 13.368 }, node: { x: 2.955, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/dual switch, single casing\.svg$/i,
    spec: { viewBox: { width: 12.0176, height: 13.2972 }, node: { x: 6.005, y: 10.34 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/double pole change over switch\.svg$/i,
    spec: { viewBox: { width: 11.6776, height: 20.8268 }, node: { x: 5.835, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/double change over switch \(wissel-wissel\)\.svg$/i,
    spec: { viewBox: { width: 11.6776, height: 20.8268 }, node: { x: 5.835, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/intermediate switch\.svg$/i,
    spec: { viewBox: { width: 11.6776, height: 20.8268 }, node: { x: 5.835, y: 10.41 }, cutRadius: SWITCH_NODE_RADIUS }
  },
  {
    match: /switches\/impulse relay\.svg$/i,
    spec: {
      viewBox: { width: 20.0825, height: 8.74394 },
      node: { x: 10.04125, y: 4.37197 },
      cutRadius: 9.92125,
      connectionPorts: {
        left: { x: 0.12, y: 4.37197 },
        right: { x: 19.9625, y: 4.37197 }
      },
      crosswiseConnectionPorts: {
        top: { x: 10.04125, y: 0.12 },
        bottom: { x: 10.04125, y: 8.62394 }
      },
      connectionPortsOnly: true,
      // The wide relay needs more width for its internal switching mark.
      oneWireScale: (6 * PAPER_WORLD_UNITS_PER_MM) / 24
    }
  },
  {
    match: /switches\/(?:time switch|electric lock or guard tour control device|thermostat|timer)\.svg$/i,
    spec: {
      viewBox: { width: 20.0825, height: 8.74394 },
      node: { x: 10.04125, y: 4.37197 },
      cutRadius: 9.92125,
      oneWireScale: 0.67473017 * ROW_SYMBOL_SCALE_FACTOR
    }
  },
  {
    match: /switches\/niko home control dimmer\.svg$/i,
    spec: {
      viewBox: { width: 20, height: 10 },
      node: { x: 10, y: 5 },
      cutRadius: 9.5,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    // Plain X cross — drawn over the wire, no interruption.
    match: /consumption appliances\/lighting\.svg$/i,
    spec: {
      viewBox: { width: 11.6358, height: 11.6358 },
      node: { x: 5.8179, y: 5.8179 },
      cutRadius: null,
      oneWireScale: (4.5 * PAPER_WORLD_UNITS_PER_MM) / 24
    }
  },
  {
    // Recessed spotlight should sit inline on the branch and keep the wire continuous.
    match: /consumption appliances\/recessed spotlight\.svg$/i,
    spec: {
      viewBox: { width: 13.2, height: 13.2 },
      node: { x: 2, y: 6.6 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    // Circular spot with an X, matching its ground-plan representation.
    match: /consumption appliances\/spot\.svg$/i,
    spec: {
      viewBox: { width: 16, height: 16 },
      node: { x: 1, y: 8 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    // Stand the wall vertically on the left, with the lamp on the right.
    // The horizontal conductor meets the midpoint of the wall.
    match: /consumption appliances\/wall light\.svg$/i,
    spec: {
      viewBox: { width: 22.9172, height: 14.4132 },
      node: { x: 11.4586, y: 14.2932 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE,
      rotation: 90
    }
  },
  {
    // Projector variants align on the body center; passthrough keeps branch
    // continuity and avoids oversized gaps from beam geometry.
    match: ONE_WIRE_PROJECTOR_BEAM_PATH,
    spec: {
      viewBox: { width: 26.5538, height: 24.5211 },
      node: { x: 4, y: 12.26056 },
      cutRadius: null,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    // TL bar — placed rotated 90° so it stands upright on the wire; the wire is
    // interrupted over the bar's (rotated) thickness.
    match: /consumption appliances\/fluorescent lamp\.svg$/i,
    spec: {
      viewBox: { width: 22.9172, height: 5.90929 },
      node: { x: 11.46, y: 2.95 },
      cutRadius: 0.12,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE,
      rotation: 90
    }
  },
  {
    // Breaker anchors to its bottom terminal so it sits above the rail.
    match: /protection devices\/automaat\.svg$/i,
    spec: {
      viewBox: { width: 28.783, height: 28.8265 },
      node: { x: 15.3836, y: 28.47 },
      cutRadius: 2.83465,
      oneWireScale: ONE_WIRE_BREAKER_SCALE
    }
  },
  {
    match: /consumption appliances\/heat pump\.svg$/i,
    spec: {
      viewBox: { width: 100, height: 100 },
      node: { x: 49, y: 48 },
      cutRadius: 42,
      connectionPorts: {
        left: { x: 7, y: 48 }, right: { x: 91, y: 48 },
        top: { x: 49, y: 16 }, bottom: { x: 49, y: 80 }
      },
      oneWireScale: 3
    }
  },
  {
    match: /consumption appliances\/heat pump indoor unit air-air\.svg$/i,
    spec: {
      viewBox: { width: 100, height: 100 },
      node: { x: 50, y: 46 },
      cutRadius: 45,
      connectionPorts: {
        left: { x: 5, y: 46 }, right: { x: 95, y: 46 },
        top: { x: 50, y: 28 }, bottom: { x: 50, y: 64 }
      },
      oneWireScale: 3
    }
  },
  {
    match: /consumption appliances\/heat pump indoor unit air-water\.svg$/i,
    spec: {
      viewBox: { width: 100, height: 100 },
      node: { x: 50, y: 47 },
      cutRadius: 30,
      connectionPorts: {
        left: { x: 20, y: 47 }, right: { x: 80, y: 47 },
        top: { x: 50, y: 8 }, bottom: { x: 50, y: 86 }
      },
      oneWireScale: 3
    }
  },
  {
    match: /consumption appliances\/heat pump water-water\.svg$/i,
    spec: {
      viewBox: { width: 100, height: 100 },
      node: { x: 50, y: 47 },
      cutRadius: 40,
      connectionPorts: {
        left: { x: 10, y: 47 }, right: { x: 90, y: 47 },
        top: { x: 50, y: 8 }, bottom: { x: 50, y: 86 }
      },
      oneWireScale: 3
    }
  },
  {
    match: /consumption appliances\/jacuzzi\.svg$/i,
    spec: {
      viewBox: { width: 100, height: 100 },
      node: { x: 50, y: 50 },
      cutRadius: 42,
      connectionPorts: {
        left: { x: 8, y: 50 }, right: { x: 92, y: 50 },
        top: { x: 50, y: 8 }, bottom: { x: 50, y: 92 }
      },
      oneWireScale: 3
    }
  },
  {
    match: /consumption appliances\/(?:videofoon touchscreen|alarm klavier)\.svg$/i,
    spec: {
      viewBox: { width: 100, height: 100 },
      node: { x: 50, y: 50 },
      cutRadius: 32,
      connectionPorts: {
        left: { x: 18, y: 50 }, right: { x: 82, y: 50 },
        top: { x: 50, y: 8 }, bottom: { x: 50, y: 92 }
      },
      oneWireScale: 3
    }
  },
  {
    match: /consumption appliances\/dishwasher\.svg$/i,
    spec: {
      viewBox: { width: 17.2479, height: 17.2479 },
      node: { x: 8.625, y: 8.625 },
      // Rounded SVG arc endpoints make the ring slightly wider than its nominal radius.
      cutRadius: 2.83586,
      connectionPorts: { bottom: { x: 8.625, y: 11.46086 } },
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /consumption appliances\/refrigerator\.svg$/i,
    spec: {
      viewBox: { width: 17.2579, height: 21.2873 },
      node: { x: 8.62895, y: 8.62895 },
      cutRadius: 8.50395,
      connectionPorts: {
        left: { x: 0.125, y: 8.62895 }, right: { x: 17.1329, y: 8.62895 },
        top: { x: 8.62895, y: 0.125 }, bottom: { x: 8.62895, y: 17.1329 }
      },
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /consumption appliances\/washing machine\.svg$/i,
    spec: {
      viewBox: { width: 17.2579, height: 17.2579 },
      node: { x: 8.62894, y: 8.62898 },
      cutRadius: APPLIANCE_CONTACT_RADIUS,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    match: /consumption appliances\/(?:dryer|electric oven)\.svg$/i,
    spec: {
      viewBox: { width: 17.2579, height: 17.2579 },
      node: { x: 8.62894, y: 10.8967 },
      cutRadius: APPLIANCE_CONTACT_RADIUS,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  },
  {
    // Circle with M — interrupt at the circle edge.
    match: /consumption appliances\/motor\.svg$/i,
    spec: {
      viewBox: { width: 11.5886, height: 11.5886 },
      node: { x: 5.7943, y: 5.7943 },
      cutRadius: 5.66929,
      oneWireScale: ONE_WIRE_DEFAULT_SCALE
    }
  }
]

type TerminalSpec = {
  viewBox: { width: number; height: number }
  oneWireScale?: number
  onlyWithBattery?: boolean
  sidePortsOnlyWithBattery?: boolean
  top?: Point
  bottom?: Point
  left?: Point
  right?: Point
}

const TERMINAL_SPECS: Array<{ match: RegExp; spec: TerminalSpec }> = [
  {
    match: /photovoltaic devices .*\/dc disconnect\.svg$/i,
    spec: { viewBox: { width: 120, height: 70 }, left: { x: 8, y: 35 }, right: { x: 112, y: 35 } }
  },
  {
    match: /photovoltaic devices \(≠arei\)\/battery bank\.svg$/i,
    spec: {
      viewBox: { width: 120, height: 70 }, oneWireScale: 2, onlyWithBattery: true,
      left: { x: 8, y: 36 }, right: { x: 112, y: 36 }
    }
  },
  {
    match: /consumption appliances\/kwh meter\.svg$/i,
    spec: {
      viewBox: { width: 17.5861, height: 17.2479 },
      oneWireScale: ONE_WIRE_METER_SCALE,
      top: { x: 8.8167, y: 0.12 },
      bottom: { x: 8.8167, y: 17.1279 },
      left: { x: 0.312756, y: 8.62395 },
      right: { x: 17.320656, y: 8.62395 }
    }
  },
  {
    match: /(?:Custom )?Residual-current circuit breaker\.svg$/i,
    spec: {
      viewBox: { width: 38.5625, height: 29.8893 },
      top: { x: 15.3836, y: 1.18 },
      bottom: { x: 15.3836, y: 29.5293 }
    }
  },
  {
    match: /protection devices\/automaat\.svg$/i,
    spec: {
      viewBox: { width: 28.783, height: 28.8265 },
      top: { x: 15.3836, y: 0.12 },
      bottom: { x: 15.3836, y: 28.47 }
    }
  },
  {
    match: /photovoltaic devices \(≠arei\)\/(?:(?:bidirectional )?inverter|dc converter)\.svg$/i,
    spec: {
      viewBox: { width: 17.7579, height: 17.2579 },
      sidePortsOnlyWithBattery: true,
      top: { x: 8.87895, y: 0.125 },
      bottom: { x: 8.87895, y: 17.1329 },
      left: { x: 0.375, y: 8.62895 },
      right: { x: 17.385, y: 8.62895 }
    }
  },
  {
    match: /photovoltaic devices \(≠arei\)\/solar panel\.svg$/i,
    spec: {
      viewBox: { width: 48.6079, height: 28.9659 },
      bottom: { x: 24.30395, y: 28.8459 }
    }
  },
  {
    match: /protection devices\/main earthing connection\.svg$/i,
    spec: {
      viewBox: { width: 13.5, height: 31 },
      oneWireScale: (EARTHING_HEIGHT_MM * PAPER_WORLD_UNITS_PER_MM) / 24,
      top: { x: 6.75, y: 0.25 }
    }
  },
  {
    match: /protection devices\/earth electrode\.svg$/i,
    spec: {
      viewBox: { width: 17.2479, height: 17.2479 },
      top: { x: 8.62, y: 0.12 }
    }
  },
  {
    match: /consumption appliances\/elektrische wagen ev\.svg$/i,
    spec: {
      viewBox: { width: 44, height: 34 },
      bottom: { x: 22, y: 34 }
    }
  },
  {
    match: /electrical devices\/(?:laadpaal|wallbox|snellader) ev\.svg$/i,
    spec: {
      viewBox: { width: 40, height: 40 },
      bottom: { x: 20, y: 35 }
    }
  }
]

// Rendered node radius shared by every switch on a wire; the node itself must
// stay at the same electrical width no matter how the body is scaled. This keeps
// the visual balance right without disturbing the branch connection geometry.
const TARGET_NODE_RADIUS = PAPER_WORLD_UNITS_PER_MM * ROW_SYMBOL_SCALE_FACTOR
const MAX_NODE_NORMALIZED_SCALE = 3 * ROW_SYMBOL_SCALE_FACTOR

const findSpec = (path: string): NodeSpec | null => NODE_SPECS.find(({ match }) => match.test(path))?.spec ?? null

export const oneWireSymbolBounds = (shape: { path: string; scale: number; position: Point; rotation?: number; name?: string; electrical?: SymbolShape['electrical'] }) => {
  const spec = findSpec(shape.path)
  if (!spec) return null
  const svgScale =
    (24 * renderedSymbolScale(shape.path, shape.scale)) / Math.max(spec.viewBox.width, spec.viewBox.height)
  const radians = ((shape.rotation ?? 0) * Math.PI) / 180
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))
  const offsets = isSocketSymbol({ name: shape.name ?? '', path: shape.path, electrical: shape.electrical })
    ? socketCopyOffsets(socketCount(shape), 24 * renderedSymbolScale(shape.path, shape.scale), shape.path) : [0]
  const span = (offsets.at(-1) ?? 0) - (offsets[0] ?? 0)
  const width = svgScale * (spec.viewBox.width * cos + spec.viewBox.height * sin) + span * cos
  const height = svgScale * (spec.viewBox.width * sin + spec.viewBox.height * cos) + span * sin
  return { x: shape.position.x - width / 2, y: shape.position.y - height / 2, width, height }
}

export const oneWireSocketConnector = (shape: SymbolShape): { start: Point; end: Point } | null => {
  if (!shape.groupId?.startsWith('onewire-') || !isSocketSymbol(shape)) return null
  const offsets = socketCopyOffsets(socketCount(shape), 24 * renderedSymbolScale(shape.path, shape.scale), shape.path)
  if (offsets.length < 2) return null
  const node = oneWireSymbolNodeInfo(shape.path, shape.scale)
  if (!node || node.cutHalfWidth !== null) return null
  const x = shape.position.x + node.offset.x, y = shape.position.y + node.offset.y
  return { start: { x: x + offsets[0], y }, end: { x: x + offsets[offsets.length - 1], y } }
}

const pointOffset = (viewBox: { width: number; height: number }, point: Point, scale: number): Point => {
  const size = 24 * scale
  const svgScale = size / Math.max(viewBox.width, viewBox.height)
  const xOff = (size - viewBox.width * svgScale) / 2
  const yOff = (size - viewBox.height * svgScale) / 2
  return {
    x: xOff + point.x * svgScale - size / 2,
    y: yOff + point.y * svgScale - size / 2
  }
}

// Maps the node from viewBox coordinates into the rendered 24×scale box
// (inner <svg> uses preserveAspectRatio "xMidYMid meet").
export const oneWireSymbolNodeInfo = (path: string, scale: number, rotation = 0, flipX = false, flipY = false): OneWireNodeInfo | null => {
  const spec = findSpec(path)
  if (!spec) return null
  const { viewBox, node, cutRadius } = spec
  const size = 24 * renderedSymbolScale(path, scale)
  const svgScale = size / Math.max(viewBox.width, viewBox.height)
  const xOff = (size - viewBox.width * svgScale) / 2
  const yOff = (size - viewBox.height * svgScale) / 2
  const rawOffset = {
    x: (xOff + node.x * svgScale - size / 2) * (flipX ? -1 : 1),
    y: (yOff + node.y * svgScale - size / 2) * (flipY ? -1 : 1)
  }
  const radians = (rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return {
    offset: {
      x: rawOffset.x * cos - rawOffset.y * sin,
      y: rawOffset.x * sin + rawOffset.y * cos
    },
    cutHalfWidth: cutRadius === null ? null : cutRadius * svgScale
  }
}

// Electrical terminal offsets used by generated vertical topology chains.
// Unlike visual bounds, these points land on the actual SVG conductor ends.
export const oneWireSymbolPortInfo = (path: string, scale: number, axis?: SymbolShape['oneWireConnectionAxis']): Partial<Record<'top' | 'bottom' | 'left' | 'right', Point>> | null => {
  const spec = findSpec(path)
  const ports = axis === 'crosswise' ? spec?.crosswiseConnectionPorts : spec?.connectionPorts
  if (!spec || !ports) return null
  return Object.fromEntries(Object.entries(ports).map(([side, point]) =>
    [side, pointOffset(spec.viewBox, point, renderedSymbolScale(path, scale))]
  ))
}

export const oneWireSymbolUsesExplicitPorts = (path: string): boolean =>
  findSpec(path)?.connectionPortsOnly === true

export const oneWireSymbolTerminalInfo = (path: string, scale: number, hasBattery = false): OneWireTerminalInfo | null => {
  const spec = TERMINAL_SPECS.find(({ match }) => match.test(path))?.spec
  if (!spec || (spec.onlyWithBattery && !hasBattery)) return null
  const includeSidePorts = !spec.sidePortsOnlyWithBattery || hasBattery
  return {
    ...(spec.top ? { top: pointOffset(spec.viewBox, spec.top, renderedSymbolScale(path, scale)) } : {}),
    ...(spec.bottom ? { bottom: pointOffset(spec.viewBox, spec.bottom, renderedSymbolScale(path, scale)) } : {}),
    ...(includeSidePorts && spec.left ? { left: pointOffset(spec.viewBox, spec.left, renderedSymbolScale(path, scale)) } : {}),
    ...(includeSidePorts && spec.right ? { right: pointOffset(spec.viewBox, spec.right, renderedSymbolScale(path, scale)) } : {})
  }
}

// Conducting body only: decorative RCD markers and legacy label space are
// excluded so the external protection values can sit close to the switch.
export const oneWireProtectionBodyEdges = (shape: { path: string; scale: number; position: Point }) => {
  const spec = findSpec(shape.path)
  if (!spec?.protectionBody) return null
  const scale = renderedSymbolScale(shape.path, shape.scale)
  return {
    leftX: shape.position.x + pointOffset(spec.viewBox, { x: spec.protectionBody.left, y: 0 }, scale).x,
    rightX: shape.position.x + pointOffset(spec.viewBox, { x: spec.protectionBody.right, y: 0 }, scale).x
  }
}

// Normalize switch circles independently of their source viewBox proportions.
export const oneWireSymbolScaleFor = (path: string): number | null => {
  const spec = findSpec(path)
  if (!spec) return TERMINAL_SPECS.find(({ match }) => match.test(path))?.spec.oneWireScale ?? ONE_WIRE_DEFAULT_SCALE
  const maxViewBox = Math.max(spec.viewBox.width, spec.viewBox.height)
  const scale = typeof spec.oneWireScale === 'number' ? spec.oneWireScale
    : spec.cutRadius === null ? ONE_WIRE_DEFAULT_SCALE
      : Math.min(MAX_NODE_NORMALIZED_SCALE, (TARGET_NODE_RADIUS * maxViewBox) / (24 * spec.cutRadius))
  return scale * (PUSH_BUTTON_SYMBOL.test(path) ? PUSH_BUTTON_SYMBOL_FACTOR
    : COMPACT_ROW_SYMBOL.test(path) ? COMPACT_ROW_SYMBOL_FACTOR : 1)
}

export const oneWireSymbolStrokeWidthFor = (path: string, scale: number): number => {
  const spec = findSpec(path) ?? TERMINAL_SPECS.find(({ match }) => match.test(path))?.spec
  if (!spec) return 0.65
  const size = 24 * renderedSymbolScale(path, scale)
  const svgScale = size / Math.max(spec.viewBox.width, spec.viewBox.height)
  return ONE_WIRE_RENDERED_STROKE_WIDTH / svgScale
}

// Inline placement rotation (e.g. TL bars stand upright on horizontal wires).
export const oneWireSymbolRotationFor = (path: string): number | undefined => findSpec(path)?.rotation
