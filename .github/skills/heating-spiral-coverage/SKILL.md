---
name: heating-spiral-coverage
description: Gebruik bij het verbeteren van slakkenhuisvelden voor automatische vloerverwarming, met geometrische en dekkingscontroles.
---

# Zoveel mogelijk veilige slakkenhuisvelden

## Werkwijze

- Onderzoek `src/editor/heating-spiral.ts`, `src/editor/heating-area-fields.ts` en `src/editor/automatic-heating-plan.ts`. Vergelijk haalbare veldindelingen en ingangen; optimaliseer niet op aantal slakkenhuizen ten koste van veiligheid of dekking. De bestaande planscore vergelijkt eerst auditfouten en ongedekte vloer, daarna niet-slakkenhuisvelden.
- Behoud een geldig slakkenhuis als eerste keuze. Een meander of gemengd patroon is een expliciete terugval wanneer nodig; registreer het werkelijke patroon. Wijs een veld af als ook de terugval geen veilige doorlopende geometrie oplevert.
- Controleer de werkelijke veldgrens, obstakels, muurafstand, aansluitruimte en beide ingangen, niet alleen de rechthoekige omhulling of controlepunten. Toets de gerenderde bochten en buisafstand met `src/editor/heating-geometry.ts` en `src/editor/heating-checks.ts`. Bij de geteste 16 mm-buis en 100 mm-legafstand geldt minimaal R80, met testtolerantie 0,1 mm.
- Meet vloer per ruimte met `measureHeatingCoverage` in `src/editor/heating-coverage.ts`: eligible, covered en gap in m², op vrije rastercellen met ingestelde randafstand en werkelijke leidinggeometrie. Het is een steekproef op een raster, geen bewijs van volledige fysieke dekking; de opgeslagen gap-overlay is begrensd, maar de oppervlaktetelling niet. Vergelijk ook kleine ruimtes afzonderlijk.
- Bij herstel via `src/editor/heating-coverage-repair.ts`: controleer dat de gemeten gap afneemt, kring en vaste aansluitpunten behouden blijven, buigradius, botsingscontrole en maximale kringlengte geldig blijven, en vergrendelde kringen ongemoeid blijven.

## Gerichte regressie

```sh
node --import tsx --test test/heating-spiral.test.ts test/heating-pattern-fallback.test.ts test/heating-area-fields.test.ts test/heating-field-planning.test.ts test/heating-coverage-repair.test.ts
```

Voeg voor nieuwe gevallen gerichte tests toe, bijvoorbeeld voor concave ruimtes, smalle toegangen, unieke ongedekte vloer en behouden aansluitingen.
