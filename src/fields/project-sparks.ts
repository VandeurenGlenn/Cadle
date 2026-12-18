export type ProjectSpark = Readonly<{
  setup: string
  punchline: string
}>

import { uiText } from '../preferences/language.js'

export const projectSparks = (): readonly ProjectSpark[] => [
  { setup: uiText('Why did the circuit break up with the wire?', 'Waarom liep het mis tussen de kring en de draad?'), punchline: uiText('Too much resistance.', 'Te veel weerstand.') },
  { setup: uiText('What did the socket say to the plug?', 'Wat zei het stopcontact tegen de stekker?'), punchline: uiText('You complete my circuit.', 'Jij maakt mijn kring compleet.') },
  { setup: uiText('Why was the one-wire diagram so calm?', 'Waarom bleef het eendraadschema zo kalm?'), punchline: uiText('Everything was well grounded.', 'Alles was goed geaard.') },
  { setup: uiText('Why did the breaker leave the meeting?', 'Waarom verliet de automaat de vergadering?'), punchline: uiText('The discussion was overloaded.', 'De discussie raakte overbelast.') },
  { setup: uiText('An electrician opened the newspaper.', 'Een elektricien leest de krant.'), punchline: uiText('He only read the current events.', 'Hij volgt vooral de stroom aan nieuws.') },
  { setup: uiText('Why are good schematics trustworthy?', 'Waarom kun je op een goed schema rekenen?'), punchline: uiText('They never cross their wires.', 'Alle verbindingen kloppen.') },
  { setup: uiText('The lamp passed inspection.', 'De lamp is goedgekeurd.'), punchline: uiText('Its future looked bright.', 'Ze heeft een stralende toekomst.') },
  { setup: uiText('What did L1 say to neutral?', 'Wat zei L1 tegen de nulgeleider?'), punchline: uiText('Thanks for bringing me back.', 'Bedankt voor de terugweg.') },
  { setup: uiText('The cable changed careers.', 'De kabel zocht ander werk.'), punchline: uiText('It wanted better connections.', 'Hij wilde betere contacten.') },
  { setup: uiText('Why was the cabinet so organised?', 'Waarom was de kast zo netjes?'), punchline: uiText('It had everything under control.', 'Alles stond op een rij.') },
  { setup: uiText('What makes a CAD plan laugh?', 'Waar lacht een tekenaar om?'), punchline: uiText('A perfectly timed snap.', 'Een punt dat precies op zijn plaats valt.') },
  { setup: uiText('The electrician hated surprises.', 'De elektricien hield niet van verrassingen.'), punchline: uiText('So he kept everything transparent.', 'Hij bracht alles in kaart.') },
  { setup: uiText('Why did the symbol join the wall?', 'Waarom ging het symbool bij de muur staan?'), punchline: uiText('It felt an instant connection.', 'Het voelde meteen een klik.') },
  { setup: uiText('The fuse applied for early retirement.', 'De zekering vroeg vervroegd pensioen aan.'), punchline: uiText('It was burned out.', 'Ze was opgebrand.') },
  { setup: uiText('Why did the drawing pass first time?', 'Waarom slaagde de tekening meteen?'), punchline: uiText('It had no loose ends.', 'Geen losse eindjes.') },
  { setup: uiText('The volt and amp walked into a bar.', 'Een volt en een ampère stapten een café binnen.'), punchline: uiText('The atmosphere had real power.', 'Samen hadden ze heel wat vermogen.') },
  { setup: uiText('Why was the multimeter so popular?', 'Waarom was de multimeter zo populair?'), punchline: uiText('It knew how everyone felt.', 'Hij voelde de spanning goed aan.') },
  { setup: uiText('A phase walked into the wrong room.', 'Een fase liep de verkeerde kamer in.'), punchline: uiText('The atmosphere shifted.', 'De sfeer sloeg om.') },
  { setup: uiText('Why did the wire avoid drama?', 'Waarom vermeed de draad drama?'), punchline: uiText('It preferred a direct connection.', 'Hij hield van een directe verbinding.') },
  { setup: uiText('The floor plan challenged the one-wire.', 'Het grondplan daagde het eendraadschema uit.'), punchline: uiText('Meet me on neutral ground.', 'Spreken we af op neutraal terrein?') },
  { setup: uiText('Why did the circuit bring ID?', 'Waarom bracht de kring zijn identiteitskaart mee?'), punchline: uiText('The inspector checked every connection.', 'De keurder controleerde elk contact.') },
  { setup: uiText('The switch finally made a decision.', 'De schakelaar nam eindelijk een besluit.'), punchline: uiText('It was a real turning point.', 'Een echt keerpunt.') },
  { setup: uiText('Why did the plan use grid snapping?', 'Waarom tekende het plan op een raster?'), punchline: uiText('It liked keeping things in line.', 'Het hield alles graag op één lijn.') },
  { setup: uiText('The resistor joined the debate.', 'De weerstand deed mee aan het debat.'), punchline: uiText('It opposed every current idea.', 'Hij ging tegen de stroom in.') }
]

export const PROJECT_SPARKS = projectSparks()

export const chooseProjectSparkIndex = (previousIndex: number | null, random: () => number = Math.random): number => {
  if (PROJECT_SPARKS.length < 2) return 0
  const previous =
    previousIndex != null && previousIndex >= 0 && previousIndex < PROJECT_SPARKS.length ? previousIndex : null
  const available = PROJECT_SPARKS.length - (previous == null ? 0 : 1)
  let index = Math.min(available - 1, Math.floor(Math.max(0, Math.min(0.999999, random())) * available))
  if (previous != null && index >= previous) index += 1
  return index
}
