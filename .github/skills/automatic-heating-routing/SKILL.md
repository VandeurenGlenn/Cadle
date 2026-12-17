---
name: automatic-heating-routing
description: Gebruik bij wijzigingen aan automatische vloerverwarmingsplanning, aansluitingen en gezamenlijke aanvoer- en retourrouting.
---

# Veilige automatische planning en routing

## Werkwijze

- Onderzoek `src/editor/automatic-heating-plan.ts`, `src/editor/heating-routing.ts` en `src/editor/heating-paired-route.ts`. Houd rekening met bestaande instellingen, bronpositie, toegestane muurdoorvoeren en obstakels.
- Reserveer voor elk gepland extra veld een aanvoer-/retourpaar voordat het veld wordt aanvaard. Controleer dat elke volledige kring een `loop`, `supply` en `return` heeft, met aansluitingen op de werkelijke uiteinden en correcte lengtes.
- Behandel de twee leidingen als een samenhangende corridor: afzonderlijk vrije routes kunnen langs verschillende kanten van een ruimte lopen en een andere toegang afsluiten. Controleer beide routes samen met bestaande leidingen en alle veldgeometrie.
- Bij een te krappe gedeelde route kan het volledige paar als corridor worden verschoven met behoud van de veldaansluitingen; accepteer dit alleen na controle van de complete fysieke leidingen en hun omgeving.
- Controleer de gerenderde lijnen én bochten via `src/editor/heating-geometry.ts`, `src/editor/heating-checks.ts` en de muurcontrole in `src/editor/heating-routing.ts`: geen ongeoorloofde muurdoorgangen, obstakelbotsingen of buiskruisingen; respecteer de ingestelde minimale buigradius en maximale kniplengte. Meld ook `review`-bevindingen: de aansluitzone bij de verdeler kent uitzonderingen op foutclassificatie.
- Bewaar onderbreekbaarheid en zoekbudgetten; presenteer een onvoltooide of mislukte berekening niet als volledig plan. Verzin geen buizen bij mislukking.

## Gerichte regressie

Voer bij relevante wijzigingen uit:

```sh
node --import tsx --test test/automatic-heating-plan.test.ts test/heating-paired-route.test.ts test/heating-routing.test.ts test/heating-checks.test.ts
```

Breid tests uit voor gewijzigde randgevallen, zoals een gedeelde doorgang, botsing met bestaande buizen, exacte veldverbindingen, capaciteit en hervatten na onderbreking.
