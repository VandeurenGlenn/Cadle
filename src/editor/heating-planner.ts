import { HEATING_PLANNING_SLICE_MS, HeatingPlanningPaused } from './heating-planning-session.js'
import type { AutomaticHeatingResult } from './automatic-heating-plan.js'
import { HeatingPlanningFailure } from './heating-diagnostics.js'
import type { HeatingPlannerInput, HeatingPlannerResponse, HeatingPlanningProgress } from './heating-planner-protocol.js'

export type HeatingPlannerWorker = {
  onmessage: ((event: MessageEvent<HeatingPlannerResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent) => void) | null
  postMessage(message: unknown): void
  terminate(): void
}

/** Never run the synchronous solver on the UI thread, including as a fallback. */
export const runHeatingPlanner = (input: HeatingPlannerInput, options: {
  signal?: AbortSignal
  onProgress?: (progress: HeatingPlanningProgress) => void
  createWorker?: () => HeatingPlannerWorker
  timeoutMs?: number
  timeSliceMs?: number
  onPaused?: (resume: () => void, message: string) => void
} = {}): Promise<AutomaticHeatingResult> => new Promise((resolve, reject) => {
  const aborted = () => new DOMException('Berekening geannuleerd.', 'AbortError')
  if (options.signal?.aborted) { reject(aborted()); return }
  let worker: HeatingPlannerWorker, timer: ReturnType<typeof setTimeout>, settled = false
  const cleanup = () => {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', cancel)
    if (worker) { worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null; worker.terminate() }
  }
  const finish = (error?: Error, result?: AutomaticHeatingResult) => {
    if (settled) return
    settled = true; cleanup()
    if (error) reject(error)
    else resolve(result!)
  }
  const cancel = () => finish(aborted())
  const id = crypto.randomUUID(), timeSliceMs = options.timeSliceMs ?? HEATING_PLANNING_SLICE_MS
  let paused = false
  // This watchdog covers an unresponsive worker, not a cooperative pause.
  const armWatchdog = () => { clearTimeout(timer); timer = setTimeout(() => finish(new Error('De achtergrondplanner reageert niet meer; de berekening is gestopt omdat ze te lang duurde. Het bestaande plan is behouden.')), options.timeoutMs ?? timeSliceMs + 10000) }
  const resume = () => {
    if (settled || !paused) return
    paused = false; armWatchdog()
    try { worker.postMessage({ type: 'resume', id, timeSliceMs }) } catch { finish(new Error('De achtergrondplanner kon niet hervatten.')) }
  }
  try {
    worker = options.createWorker?.() ?? new Worker(new URL('./heating-planner-worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      if (settled) return
      const invalid = () => finish(new Error('De achtergrondplanner gaf een ongeldig antwoord. Het bestaande plan is behouden.'))
      if (!data || typeof data !== 'object') { invalid(); return }
      if (data.type === 'result') {
        if (!data.result || !Array.isArray(data.result.shapes) || !Array.isArray(data.result.rows)) { invalid(); return }
        finish(undefined, data.result)
      }
      else if (data.type === 'error') {
        const message = typeof data.message === 'string' && data.message ? data.message : 'Het legplan kon niet worden berekend.'
        finish(data.diagnostics ? new HeatingPlanningFailure(message, data.diagnostics) : new Error(message))
      }
      else if (data.type === 'paused') {
        if (paused) return
        clearTimeout(timer); paused = true
        const message = data.message || new HeatingPlanningPaused().message
        try { if (options.onPaused) options.onPaused(resume, message); else finish(new Error(message)) } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
      }
      else if (data.type === 'progress') {
        if (!data.progress || !['rooms','feeds','circuits','connections','checks'].includes(data.progress.phase)) { invalid(); return }
        try { options.onProgress?.(data.progress) } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
      } else invalid()
    }
    worker.onerror = () => finish(new Error('De achtergrondplanner kon niet starten. Herlaad de app en probeer opnieuw.'))
    worker.onmessageerror = () => finish(new Error('Het resultaat van de achtergrondplanner kon niet worden gelezen.'))
    options.signal?.addEventListener('abort', cancel, { once: true })
    if (options.signal?.aborted) { cancel(); return }
    armWatchdog()
    worker.postMessage({ ...input, id, timeSliceMs })
  } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
})
