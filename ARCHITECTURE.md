# Cadle architecture

Cadle is organized around a thin UI layer and framework-independent drawing logic. New behavior should move toward the
domain modules below instead of increasing the responsibilities of `editor/cadle-app.ts` or `shell/app-shell.ts`.

## Runtime boundaries

- `src/editor/cadle-app.ts` — `<cadle-app>` composition root for the SVG editor. It connects controllers to rendering,
  persistence, and browser events; its public custom-element API must remain stable.
  Committed SVG content and wall masks are revision-guarded: pointer previews, panning, zooming and panel resizing
  update the viewport/overlay without repeating document layout or symbol parsing. Document/selection changes and
  completed SVG loads invalidate the scene. Both outer drawing entries and group members are keyed by stable identity
  so insertion, deletion and undo retain unrelated SVG nodes instead of replacing their contents.
  Keyed lists use `repeat` from `@vandeurenglenn/lite`; callbacks return `html`/`svg` templates even for nested
  lists or hidden shapes, so Lite retains keyed rendering rather than falling back to plain value mapping.
- `src/shell/app-shell.ts` — application shell composition root and project/page orchestration.
  Only the active application route is mounted; the editor does not instantiate hidden settings/project-list routes.
  Both lightweight routes and the editor mount the shared icon registry so project actions and app notices render icons.
  Linked-page context is derived once per shell render. Visited sidebar views remain mounted and hidden rather than
  re-created when switching tabs, preserving search, scroll and category state without repeating initialization.
  `src/editor/drawing-context.ts` defines the action and shortcut policy for floor plans, one-wire diagrams,
  underfloor heating layouts, and generated schedules. Primary actions are not repeated in secondary menus;
  incompatible tools cannot be activated by old shortcuts, and page switching resets active tool state.
  Narrow toolbars wrap individual touch targets rather than whole action groups. Captured touch cancellation
  discards drafts/placements and restores moved geometry instead of committing an undo entry.
- `src/sw.ts` — network-first SVG/OCR asset caching with offline fallback. A deterministic app-bundle fingerprint
  added by `rollup/service-worker-version.js` makes app releases detectable without changing the asset cache name.
  The shell checks on startup/focus and shows a persistent, route-independent reload notice when an existing
  controller is replaced (not on first installation). Reloading is explicit and flushes circuit updates and saves;
  failed persistence keeps the current document open and displays an error. App and Drive notices share a responsive stack.
- `src/elements/catalog/symbol-list.ts` — shared LiteElement for category, recent and picker symbol lists, keyed by
  section and symbol identity. Catalog filtering, overrides and counts are derived once per catalog render.
  Catalog SVG previews share in-flight loading and a bounded cache of raw markup and measured full/compact previews.
  Cards do not start a second image request while SVG markup is loading; failed loads are not cached and can be retried.
  The catalog management form is only constructed while open.
  Applying catalog overrides preserves unchanged section and symbol identities, so editing one entry does not
  redraw unrelated cards.
- `src/editor/symbol-svg-cache.ts` — bounded shared symbol markup and text-override results for editor and export.
  Text variants include the override values and validate the original SVG content before reuse. Editable-field
  descriptions are weakly cached per sanitized SVG, with fresh copies returned to consumers.
- `src/editor/model/` — canonical shape types, document-state validation, geometry, normalization, and legacy migration.
  Modules here must not depend on UI components or persistence.
- Binding-ID edits remain local while typing and commit once on Enter or leaving the field, before pointer selection changes.
  Bulk numbering counts grouped assemblies as one point and orders points by distance from the assigned cabinet on the same
  floor plan. Without a unique cabinet position it retains the existing order. Selected lights keep their shared point ID.
- `src/editor/controllers/` — stateful editor controllers for history, tools, the viewport, and ordered persistence.
- Ordered persistence reports saving/saved/error from actual writes. A failed operation and all successors remain queued
  until an explicit retry; the status bar offers retry and an in-memory project download without requiring a successful save.
- `src/data/project-recovery.ts` — bounded, non-recursive full-project recovery points stored atomically with the project.
  The History panel restores all pages and circuit metadata, retains the pre-restore state, and keeps the last ten points.
  A restored source fingerprint preserves the chosen state across reopening; subsequent source changes resume synchronization.
  Ordinary opening and PDF export preserve saved page geometry, including older layouts. Layout migration is explicit
  through drawing import or one-wire regeneration, both protected by a recovery point.
  Source synchronization updates affected linked circuits without globally repacking rails or redistributing pages.
  Known generated legacy contacts are repaired against actual symbol ports without moving devices; orphaned
  automatic rail feeders are removed. These load-time repairs share the synchronization recovery point.
  Appliance branch conductors stop at the SVG contact-dot edges instead of passing through their centers.
  Circuit packing never treats an upstream differential as an outgoing breaker or owns its supply branch.
  Stationary rail taps remain covered when the outgoing circuits are packed; the rail keeps its own center.
  Overflow pagination belongs to explicit import/generation, never generic history recording or a single-rail insertion.
  Automatic generation uses the full printable width at the existing symbol scale. Regeneration reconciles source
  identities and connection-label overrides across its numbered sheets before removing redundant continuations.
  Sheet planning measures generated circuit ink and uses the same overlap-aware family packing as the final drawing,
  rather than reserving estimated column widths. Circuit busbars sit as low as the printable area and their labels allow;
  multi-column families compare balanced and height-filled columns using overlapping ink, without shrinking symbols.
  Pairwise family gaps follow measured ink: crowded neighbors get extra clearance balanced by tighter quiet gaps,
  preserving the overall width.
  Circuit-row switches and loads use a modestly reduced optical size; breaker and protection symbols keep their rated scale.
  If measured family ink narrowly exceeds printable width, the inter-family gap contracts in small steps before a
  continuation sheet is added; symbol scale and non-overlap constraints are preserved.
  Horizontal packing uses the printable width directly rather than adding a second inset inside the print margins.
  automatic layout centers horizontally, never vertically. Generated sheet-reference captions are omitted.
  Cleanup requires every generated object to be represented on a used sheet; manual, locked or unrecognized
  content is retained. Cabinet destinations remain separate, and generation creates a recovery point first.
  When no complete main differential is configured, automatic generation first opens the topology review instead
  of silently generating only outgoing circuits. The description is an editable local draft: a clearly marked
  example for a new installation, or saved text/settings for an existing one. Closing discards draft changes;
  applying requires the main differential's A/mA ratings, saves the confirmed topology, and then generates the
  supply sheet. The incoming grid annotation uses the net configuration from project details. Reopening retains
  accepted JSON corrections until the description is changed.
  An explicit re-analysis action refreshes an older interpretation without requiring a text edit; it replaces local JSON corrections.
  The review preview shows ordered supply steps, separate parallel PV/consumer branches and downstream differentials
  nested under the consumer rail, with a stacked layout on narrow screens.
  A saved interpretation missing downstream differentials explicitly recognized in the description is flagged in the preview;
  opening alone still preserves the accepted JSON until the user explicitly re-analyzes and applies it.
  Singular downstream differentials are recognized without an explicit count, with A/mA ratings in either order.
  The limited rail is explicitly labelled for consumers; downstream differentials branch from that rail after the remautomaat.
  The incoming EXVB cable and its caption belong to the grid feeder before the main breaker, not the
  meter-to-main-differential link. That link has its own optional `meterCable` specification, separate `meter` caption
  ownership and editable cable properties. Missing meter-cable data is explicitly labelled as still to be supplied,
  never copied from the upstream EXVB. Descriptions can specify it as “Kabel van kWh-meter naar kast: 4x10 mm² XVB”.
  Protection current selectors offer standard ampere ratings and retain any nonstandard saved rating as an existing-value option.
  Loading an older supply drawing moves the EXVB cable metadata and caption
  without moving its devices or changing their identities; wrapped captions extend only the incoming feeder.
  Recovery creation drains pending editor writes and adopts the shell's current project metadata before capturing
  the active drawing, so settings just saved by the shell cannot be overwritten by the editor's older project copy.
- The `Installatie` selector groups multiple situation-plan floors and one-wire sheets under a canonical one-wire
  root. Ground plans use `linkedOneWirePageKey`; manual one-wire membership uses `oneWireInstallationOf`, separate
  from generated `oneWireOverflowOf` continuations. All members share the root's electrical settings and floor-plan
  sources; unrelated installations remain isolated. Regeneration only owns the root and its automatic continuations,
  not manually grouped sheets. Detaching a sheet copies inherited settings, and comparison view offers every
  opposite-kind sheet in the installation.
  Circuit overviews created from explicitly grouped sheets are scoped to that root, including installations that
  still inherit legacy project settings. Opening independent diagrams can repair generated cable contacts, empty
  circuit trunks and redundant rail tails without synchronizing devices from unrelated floor plans. Recovery
  fingerprints include installation links and scoped electrical settings; legacy recovery baselines upgrade without
  regenerating the restored drawing. Meter-to-cabinet cable captions use the same measured wrapping as other
  generated cable text, with the connected meter and supply conductors spaced accordingly.
- The labelled `Diff` shortcut places a differential symbol on a situation plan. On one-wire sheets the distinct
  shield-icon `Diff` action inserts directly on a rail or conductor, retaining an accessible name even when its visible label is hidden on phones.
- `src/editor/cable-estimate.ts` estimates cable route metres per circuit, board and cable designation for the circuit overview.
  It uses a rectilinear minimum spanning tree of labelled floor-plan devices and the selected board symbol at the page scale.
  Board locations are stable page/shape references, so moving a symbol or reassigning a circuit recalculates the estimate.
  Schematic geometry, heating-plan copies and arbitrary inter-page offsets never contribute physical metres.
  Missing positions/scales and unmeasured pages are explicit; partial totals exclude unknown lengths.
  The estimate excludes vertical runs, wall-routing detours, spare cable and inter-board feeds; VOB totals are route metres, not conductor metres.
- The circuit overview combines configured and schematic-only differentials, shows main/row protection chains and
  their supplied circuits, and flags missing or ambiguous assignments. Manual differentials follow actual conductor
  contacts to their outgoing rails, scoped to each schematic page; bare crossings never establish an assignment.
  Schematic copies share a stable source identity across topology geometry versions. Known cabinet assignments take
  precedence over unassigned copies, and supplied circuits are combined across continuation sheets. Conflicting
  schematic-only destinations and distinct devices with identical ratings remain separate; reconciliation never edits drawings.
  Configured and source-tagged schematic residual breakers appear separately as `REM`/`Remautomaat`, with their
  current rating, curve and pole-count module width in the overview, cabinet planner and PDF/SVG schedule.
  They are feeding protections, not differentials or extra circuits, and their inclusion never regenerates wiring.
  Each cabinet exposes its own saved 18/24-module row width, falling back to the existing global width.
  Cabinet headers can add configured differentials; new devices remain separate from existing topology/schematic
  devices with identical ratings (`matchExistingSources: false`). Existing differentials can be assigned to a cabinet
  and electrical rail, updating their profile/topology and all saved schematic copies without moving geometry.
  Cabinet-dependent planner IDs are remapped so existing order and reserved gaps survive reassignment.
  Adding a configured protection does not draw wiring. The cabinet planner reuses these widths, module order and reserved gaps. Pole-count widths are
  indicative, and changing the physical module arrangement does not change electrical connections or schematic geometry.
  Physical cabinet rows are numbered bottom-up: row 1 is the lowest row, without reversing saved module order within rows.
  Toggling a connection caption updates visibility only, without invoking circuit presentation spacing or rail packing.
  Empty circuits retain a real outgoing cable section sized for the complete cable caption, with clearance at both ends.
  Missing empty-circuit sections are repaired locally on opening without moving breakers, rails or populated circuits.
  Inspector cable edits never repack rails; circuit annotation spacing is restricted to the edited circuit.
  Manual breaker insertion keeps alphabetical order on its own rail. Earlier circuits and unrelated rails stay fixed;
  following circuits move right only as needed for clearance. The rail extends outward without shrinking or recentering.
  Global packing belongs to explicit layout generation, never ordinary property edits.
  Generated multiplicity counts sit above their own symbol, clear of conductors. Saved count labels are repaired locally
  without moving devices; compact vertical stacks reserve room for those annotations.
  One-wire catalog and compose tools can insert a symbol into a conductor at the clicked position. Actual electrical
  contacts determine alignment and local wire cuts. When inserting vertically, connected rows above the clicked
  point move upward only as far as required to clear the symbol by 3 mm, including their labels and routed bends.
  Breakers, rails, lower rows and other circuits stay fixed; the intervening conductor extends to keep contacts intact.
  Inline-edited circuits retain their manual geometry during property updates. Locked wires/rows, occupied junctions
  and insufficient conductor space produce an explicit message instead of repacking surrounding equipment.
  The one-wire toolbar's Diff action places a differential directly on a rail or inline in a conductor,
  without adding a breaker first. It reuses the protection symbol scale, electrical contacts and editable RCD fields.
  Manual differentials retain their own ratings independently of the circuits they supply.
  Circuit source synchronization restores inline clearance and re-cuts regenerated conductors around existing devices,
  retaining continuation-wire identities instead of leaving a bypass through the symbol.
- `src/editor/keyboard/` — editor hotkey definitions, resolution, and command descriptors.
- `src/editor/interaction/` — keyboard, pointer, selection, and shape-transform use cases.
- Stairs are editable rectangle shapes (`stairs-straight`, `stairs-quarter-turn`, `stairs-double-quarter-turn`,
  `stairs-spiral`, `stairs-route`), not fixed-size
  catalog placements. For preset stairs, dragging defines width and length with a live preview; Shift constrains the footprint
  to a square. `src/editor/model/stair-geometry.ts` supplies the shared tread, outline, and direction paths for the
  editor and SVG export. Double-quarter-turn stairs have three flights, two winding corners and a narrow open centre
  (at most 1 mm on paper when the footprint allows it), without squeezing extra treads between adjacent corners.
  Existing catalog stair symbols remain supported.
  The "Traptraject tekenen" tool accepts successive orthogonal centreline clicks, starting at the lowest tread.
  Stair width is set in centimetres while drawing; Enter, double-click or "Trap bewaren" commits the complete route,
  Backspace removes the last point and Escape cancels. Normalized route points and width scale with the rectangle.
  `src/editor/model/stair-route.ts` generates flights, winding treads and the direction arrow. Both editor and export
  stop visible geometry at the near face of the first crossed visible wall, retaining the complete route in storage.
  This also applies to the existing straight and quarter-turn rectangle stairs; spiral and catalog symbols are unchanged.
  "Trapweergave" in Object properties can show the complete stair instead. Adjacent walls, hidden walls and endpoint
  touches do not cut stairs. Moving a wall or stair recalculates visibility without deleting or splitting the saved route.
- `src/editor/layout/` — catalog, symbol, title-block, and one-wire layout generation.
- Driveway paving is a background surface, not an obstacle for automatic circuit-label placement.
  Labels retain their positions above the paving in both the editor and export.
  The driveway tool offers a width-based route or a filled polygon. Filled areas use the clicked boundary
  without a width offset; Enter, double-click or clicking the first corner closes the surface. Crossing or
  degenerate boundaries are rejected. The material remains editable and the closed boundary persists with the shape.
  Driveway outlines are painted together beneath all paving surfaces, so overlapping routes and areas join
  without internal border lines in both editor and export, while retaining individually editable shapes.
- The one-wire “Omvormer / PV” action adds or edits an inverter, panel array, or complete connected PV branch
  through a reviewable equipment form. Each component has its own manufacturer, model, datasheet PDF/image/text
  import and variant selection; importing one component never replaces the other component's specifications.
  `src/editor/solar-installation.ts` parses aligned STC datasheet columns without mixing in BNPI/NOCT values;
  the inverter parser reads nominal AC output, never recommended PV input or maximum/apparent output.
  Ambiguous or incomplete columns remain explicit for correction. Image recognition reuses the local OCR worker,
  normalizes light-on-grey table headers and leaves recognized text editable; ambiguous O/0 model suffixes are
  flagged instead of silently corrected. Multiple variants require an explicit choice.
  `src/editor/solar-datasheet-import.ts` reads PDF pages locally with PDF.js, preserving text-column positions.
  Pages with no or very sparse selectable text reuse the image OCR path, with bounded raster dimensions and released page/canvas/worker resources.
  Panel quantity, per-string panel counts and inverter/protection ratings are entered separately, never inferred
  from a panel datasheet. Reviewed specifications live in electrical metadata and ordinary schema text, preserving
  them across history, reopening and SVG/PDF export. Optional `panelsPerString` metadata supports unequal strings
  whose positive integer counts must sum to the panel total; legacy equal-string data remains editable.
  Changing the total or string count proposes a balanced distribution, after which each string is independently editable.
  Legacy complete installations remain editable. Inverters
  connect through their breaker to the selected AC kamrail; standalone panels have no automatic AC connection
  and can be linked to an inverter's DC terminal using the connection tool. Placement uses actual terminals and free space without moving
  existing circuits; insufficient space is reported rather than silently placing equipment outside the print area.
- The access-point and heat-pump drawing actions place catalog SVGs from `www/symbols/General/` and
  `www/symbols/Consumption appliances/`. The shared SVG loader defaults all symbol ink to black, independent
  of source colors and UI text color, while retaining transparent parts, white cutouts, and explicit object color overrides.
- `src/editor/layout/onewire-circuit-presentation.ts` — pure resolution of circuit inspector values and generated
  one-wire labels/symbol presentation. It receives shapes and project-domain inputs and returns transformed shapes;
  it does not render, mutate editor state, or persist data.
- Breaker ratings share `breakerCurrentLabel` for curve/current text (for example `C20A`), including manual devices,
  generated labels, and annotation bounds. Curve-only edits retain the existing current; RCD ratings have no curve.
- Generated circuit headings move beside a continuous vertical feed instead of printing across it. The existing
  label-position controls also place these headings; explicit offsets survive regeneration, and duplicate automatic
  binding labels for the same circuit heading are suppressed.
- One-wire rail packing orders manual and generated circuit protections together using their actual terminal contacts.
  Unlabelled protections retain their relative order after named circuits; each rail keeps its own center, and manual
  circuit groups and attached conductors follow their protection without moving independent rail-to-rail feeders.
  Ungrouped devices and wires connected to exactly one circuit move rigidly with that branch. Ownership follows actual
  terminal contacts and wire junctions, never crossings, proximity, or continuity through a busbar or a shared circuit.
- The automatic heating planner reserves a complete, disjoint supply/return approach bundle before packing leg fields.
    Automatic collector orientation starts towards an included doorway and, after an unsuccessful or incomplete first search, may try the opposite side in a fresh resumable worker session. Explicit orientation, retained circuits and installed manifolds are never changed by that fallback. Before a replacement is applied, the editor checks the audited result, asks before replacing an existing plan with a draft, and creates a complete project recovery point including its schedule sheets. Nothing is replaced on a failed or cancelled calculation. The active drawing and generated schedule pages commit together as one complete project revision, also when undoing or redoing multi-page changes; an interrupted write leaves the previous complete revision recoverable.
    Failed or incompletely covered open-tail drafts compare bounded nearby five-centimetre positions on free space in the same room, preserving the best audited candidate and the original position if no alternative improves it. Any shift is reported; existing or retained systems are never moved. The application boundary rejects absent/duplicate circuit shapes and inconsistent schedule rows, and flags safety-relevant review findings before replacing an existing plan.
    Narrow exterior inlets of single spiral fields may use a nested shelf approach in the wall-side strip if the diagonal approach conflicts with the outer winding. The existing rounded-tube audit, coverage tolerance and circuit-length limit are applied to every alternative. Invalid grid geometry and invalid worker responses stop with a clear error before replacing the document.
  Measured feeder detours contribute to circuit length budgets. Additional fields trigger renewed pair reservations;
  final rounded routes still require geometry and continuity checks before any result replaces the existing plan.
  Heating schedules and generic material CSVs are explicitly concept estimates with their checks. Both Keepit actions
  use a shared preflight that rejects open manifold ends, stale or incomplete coverage, missing audits, errors and
  incompatible circuit data; a linked schedule resolves its live source before either supplier action. Normal design
  reviews remain visible in the proposal and do not imply installation approval.
  Door leaves and swing arcs are above-floor geometry, never pipe obstacles, including legacy obstacle flags on doors.
  The actual threshold defines the room boundary and passage; walls, jambs and fixed furnishings still constrain routes.
  New automatic loops return to the same entry area: their ends face the same approach and are at most two laying
  intervals apart, plus one raster cell. Field merging must preserve this before the physical connections are routed.
  Inaccessible rectangular field entries can change axes rather than only mirror, including previously door-aligned fields.
  Interior-mounted sources may route directly through recognised internal partitions from the initial feeder reservation,
  including the source-room wall and partitions whose sides connect elsewhere. Facades, shafts, furnishings and door jambs remain unavailable for new passages.
  Open tails then stay near the source rather than being forced toward its door. All used wall crossings, including
  joined loops and retained circuits, are marked from the rendered curves and require construction/protection review.
  `test/fixtures/heating-cadle-project.json` preserves the supplied complete version-2 Cadle export, separately from
  the older `heating-floor-12.json` shape fixture. Its regressions use normal shape sanitization without altering the input.
- `src/editor/export/` — SVG/PDF/download concerns and export commands. Shared editor policies remain directly in
  `src/editor/`.
- `src/api/` — persistence gateways for projects and catalogs.
- `src/data/` — project document persistence, page schema transformations, and persisted page operations.
- `src/catalog/` — custom catalog structure, symbols, and per-symbol defaults.
- `src/sharing/` — project sharing, presence, and multi-user transports.
  Link sharing publishes an encrypted project snapshot via Peernet; the decryption key stays in the URL fragment. The supported file alternative flushes the current project and shares/downloads the complete JSON snapshot. The former plaintext named-device pubsub protocol is deliberately not exposed; a recipient filter cannot provide confidentiality.
  Anyone with the link can receive it, and the sender must keep Cadle open while the recipient downloads.
  The recipient sees discovery and transfer progress, confirms replacement of an existing project, and opens it after import.
- `src/ui/` — application-wide presentation primitives such as icon registration and context menus.
- `src/preferences/` — validated application preferences and their storage adapters.
- `src/elements/`, `src/fields/` — custom elements grouped by UI role. Complex panes keep models and configuration in
  a same-named subfolder (for example, `elements/panes/object-pane/`).
- `src/shell/` — the application shell component, its styles, and routing.
- `test/` — Node tests for pure domain modules and controllers.

## Dependency direction

```text
UI elements / editor app / shell
          ↓
controllers and use cases (`editor`)
          ↓
shape and electrical domain (`editor/model`)
          ↓
           types
```

Persistence is invoked by the composition roots after a controller changes state. Pure controllers should not import
custom elements, browser storage, or rendering code.

## Change guidelines

1. Extract one responsibility at a time from `editor/cadle-app.ts` or `shell/app-shell.ts` behind a small typed API.
2. Add unit tests for the extracted behavior before moving the next responsibility.
3. Keep state cloning and invariants at controller boundaries so callers cannot mutate stored state accidentally.
4. Keep generated files in `www/` out of source refactors; `npm run build` recreates them.
5. Run `npm run check` before submitting a change.

`CadleApp` may coordinate a domain transformation with history, rendering, and persistence, but it must not duplicate
the transformation itself. The next useful boundaries are pointer-session orchestration, project persistence queues,
and export-session state; see `IMPROVEMENT_ROADMAP.md` for the product sequence.
