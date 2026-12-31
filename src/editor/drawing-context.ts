import type { PageType } from '../types.js'
import type { Tool } from './model/types.js'

export type DrawingContext = 'groundplan' | 'onewire' | 'heating-plan' | 'heating-schedule' | 'circuit-schedule'

type ContextPage = { pageType?: PageType; heatingPlanOf?: string; heatingScheduleOf?: string }

export const drawingContextForPage = (page?: ContextPage | null): DrawingContext => {
  if (page?.pageType === 'circuit-schedule') return 'circuit-schedule'
  if (page?.pageType === 'onewire') return 'onewire'
  if (page?.heatingScheduleOf) return 'heating-schedule'
  if (page?.heatingPlanOf) return 'heating-plan'
  return 'groundplan'
}

const annotations = ['select','draw-line','draw-square','draw-circle','draw-arc','draw-text'] as const
const architecture = ['draw-wall','draw-room','draw-room-label','draw-roof-left','draw-roof-straight','draw-roof-right',
  'draw-door','draw-sliding-door','draw-window','draw-sliding-window','draw-gate','draw-built-in-cabinet','draw-stairs-route',
  'draw-stairs','draw-stairs-quarter-turn','draw-stairs-double-quarter-turn','draw-stairs-spiral','draw-driveway'] as const
const heating = ['draw-heating-auto','draw-heating-exclusion','draw-heating-zone','draw-heating-pipe','draw-heating-manifold'] as const
/** Single source of truth for visible drawing actions. Each command is surfaced
 * once; the symbol picker is a separate, shared editor control. */
const drawingActions: Record<DrawingContext, ReadonlySet<string>> = {
  groundplan: new Set([...annotations,...architecture,'draw-differential','draw-access-point','draw-heat-pump','draw-heating-auto','draw-heating-exclusion']),
  onewire: new Set(annotations),
  'heating-plan': new Set([...annotations,...heating,'draw-room-label']),
  'heating-schedule': new Set(['select','draw-text']),
  'circuit-schedule': new Set()
}

export const drawingActionVisible = (context: DrawingContext, action: string) => drawingActions[context].has(action)

export const primaryArchitecturalActions = ['draw-wall','draw-room','draw-room-label','draw-door','draw-window'] as const

const common = ['select','line','rect','circle','arc','text'] as const
const architecturalTools: Tool[] = ['wall','room','room-label','door','sliding-door','window','sliding-window','gate',
  'built-in-cabinet','stairs-route','stairs-straight','stairs-quarter-turn','stairs-double-quarter-turn','stairs-spiral',
  'driveway-route','roof-left','roof-straight','roof-right']
const heatingTools: Tool[] = ['heating-zone','heating-exclusion','heating-pipe','heating-manifold']

/** Also protect shortcuts and tool state on page switches. Native heating
 * generation and legacy embedded heating plans may still invoke their tools
 * programmatically on a ground plan. */
const toolsByContext: Record<DrawingContext, ReadonlySet<Tool>> = {
  groundplan: new Set([...common,...architecturalTools,...heatingTools,'symbol']),
  onewire: new Set([...common,'symbol','onewire']),
  'heating-plan': new Set([...common,...heatingTools,'room-label','symbol']),
  'heating-schedule': new Set(['select','text']),
  'circuit-schedule': new Set(['select'])
}
export const drawingToolAllowed = (context: DrawingContext, tool: Tool) => toolsByContext[context].has(tool)

const extras: Record<DrawingContext, ReadonlySet<string>> = {
  groundplan: new Set(['water-plan','auto-name-electrical','validate-bindings','generate-one-wire','toggle-history-panel','showShortcuts']),
  onewire: new Set(['keepit-electrical','describe-one-wire','validate-bindings','generate-one-wire','edit-circuit-schedule','toggle-history-panel','showShortcuts']),
  'heating-plan': new Set(['toggle-history-panel','showShortcuts']),
  'heating-schedule': new Set(['toggle-history-panel','showShortcuts']),
  'circuit-schedule': new Set(['keepit-electrical','toggle-history-panel'])
}
export const moreActionVisible = (context: DrawingContext, action: string) => extras[context].has(action)

export const fileActionVisible = (context: DrawingContext, action: string) => {
  if (action === 'import-roomplan') return context === 'groundplan'
  // PDF import creates separate pages; drawing JSON / RoomPlan modifies the current page.
  if (action === 'import-json') return context === 'groundplan' || context === 'onewire'
  if (action === 'export-bom') return context === 'groundplan' || context === 'onewire' || context === 'circuit-schedule'
  if (action === 'export-json' || action === 'print-svg') return context !== 'circuit-schedule'
  return true
}
