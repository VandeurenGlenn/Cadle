import type { Shape } from '../model/types.js'

// AREI Boek 1, table 2.23. Classify the drawing, not the folder: the old
// photovoltaic folder also contains standard panels and converters.
const standard = new Set([
  'Alternating current', 'Single phase alternating current', 'Three phase alternating current',
  'Amount of cables', 'Amount of wires in a cable', 'Cable in conduit recessed in wall', 'Cable in conduit',
  'Cable on wall', 'Cable recessed in wall', 'Cable without conduit', 'Underground cable',
  'Wall outlet with grounding and integrated safety shutter', 'Wall outlet with grounding',
  'Wall outlet with integrated safety shutter',
  'Distribution board', 'Electrical box', 'Junction box', 'Junction box small', 'Main earth terminal',
  'Laadpaal EV', 'Snellader EV', 'Wallbox EV', 'Solar panel', 'Inverter', 'Bidirectional inverter', 'DC converter',
  'Automaat', 'Earth electrode', 'Fuse', 'Main earthing connection', 'Residual-current circuit breaker',
  'Ballast', 'Boiler with heat accumulation', 'Boiler', 'Buzzer', 'Clock', 'Dishwasher', 'Door bell', 'Dryer',
  'Electric door lock', 'Electric oven', 'Electric stove', 'Emergency lighting connected to a dedicated circuit',
  'Fan', 'Fluorescent lamp', 'Freezer', 'General symbol for a domestic appliance',
  'Heating device with heat accumulation and built-in fan', 'Heating device with heat accumulation', 'Heating device',
  'Horn', 'Independent emergency lighting', 'Lighting luminaire with built-in switch', 'Lighting', 'Master clock',
  'Microwave oven', 'Motor', 'Projector with divergent beam', 'Projector with little divergent beam', 'Projector',
  'Refrigerator', 'Sirene', 'Transformer', 'Wall light', 'Washing machine', 'kWh meter',
  'Dimmer switch', 'Double pole change over switch', 'Double pole switch', 'Dual switch, single casing',
  'Electric lock or guard tour control device', 'Illuminated push button', 'Impulse relay', 'Intermediate switch',
  'Push button', 'Push switch with safety cover', 'Single pole change over switch', 'Single pole delayed switch',
  'Single pole illuminated switch', 'Single pole pull switch', 'Single pole switch with indicator light',
  'Switch general symbol', 'Thermostat', 'Time switch', 'Timer', 'Triple pole switch'
].map(name => name.toLowerCase()))

const captions = new Map(Object.entries({
  'alarm klavier': 'Alarmklavier',
  'elektrische wagen ev': 'Elektrische wagen',
  'heat pump': 'Warmtepomp',
  'heat pump indoor unit air-air': 'Airco (lucht-lucht)',
  'heat pump indoor unit air-water': 'Warmtepomp lucht-water',
  'heat pump water-water': 'Warmtepomp water-water',
  'jacuzzi': 'Jacuzzi',
  'videofoon touchscreen': 'Videofoon',
  'spot': 'Spot',
  'recessed spotlight': 'Inbouwspot',
  'utp rj45': 'UTP-aansluiting (RJ45)',
  'access point': 'Wifi-toegangspunt',
  'camera': 'Bewakingscamera',
  'existing electrical installation': 'Bestaande installatie',
  'battery bank': 'Batterij',
  'dc combiner': 'DC-verzamelkast',
  'dc disconnect': 'DC-scheider',
  'double change over switch (wissel-wissel)': 'Dubbele wisselschakelaar',
  'double pole illuminated switch': 'Verlichte tweepolige schakelaar',
  'double push button': 'Dubbele drukknop',
  'niko home control dimmer': 'Niko Home Control-dimmer'
}))

export const symbolLegendEntries = (shapes: readonly Shape[]) => {
  const entries = new Map<string, { path: string; caption: string }>()
  for (const shape of shapes) {
    if (shape.kind !== 'symbol' || shape.hidden || !shape.path) continue
    const path = shape.path
    const key = /^data:/.test(path) ? path : path.replace(/^\.\//, '').toLowerCase()
    if (entries.has(key) || /^symbols\/(floor plan)\//.test(key)) continue
    const name = key.startsWith('symbols/') ? key.split('/').pop()!.replace(/(?: for floorplan)?\.svg$/, '') : ''
    if (standard.has(name)) continue
    entries.set(key, { path, caption: captions.get(name) || shape.name?.trim() || name || 'Eigen symbool' })
  }
  return [...entries.values()].sort((a, b) => a.caption.localeCompare(b.caption, 'nl'))
}
