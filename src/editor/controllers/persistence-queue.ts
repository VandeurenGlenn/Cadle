export type PersistenceOperation = () => Promise<unknown>
export type PersistenceState =
  | { status: 'idle' | 'saving' | 'saved' }
  | { status: 'error'; error: unknown }

export class PersistenceQueue {
  #pending: Promise<void> = Promise.resolve()
  #error: unknown = null
  #failed = false
  #operations: PersistenceOperation[] = []
  #running = false
  #state: PersistenceState = { status: 'idle' }

  constructor(private readonly onStateChange?: (state: PersistenceState) => void) {}

  get state(): PersistenceState { return this.#state }

  #setState(state: PersistenceState): void {
    this.#state = state
    // Rendering/notification failures must not change the outcome of storage.
    try { this.onStateChange?.(state) }
    catch (error) { console.error('Persistence state observer failed.', error) }
  }

  enqueue(operation: PersistenceOperation): Promise<void> {
    this.#operations.push(operation)
    this.#start()
    return this.#pending
  }

  #start(): void {
    if (this.#running || this.#failed || !this.#operations.length) return
    this.#running = true
    this.#pending = this.#pending.then(async () => {
      try {
        while (this.#operations.length) {
          await this.#operations[0]()
          this.#operations.shift()
        }
      } catch (error) {
        // Keep the failed write and its successors in order until an explicit retry.
        this.#failed = true
        this.#error = error
        this.#setState({ status: 'error', error })
      } finally {
        this.#running = false
      }
      // Set running=false before notifying: a listener may synchronously queue
      // another save. It then starts a new batch rather than stranding the write.
      if (!this.#failed) this.#setState({ status: 'saved' })
    })
    this.#setState({ status: 'saving' })
  }

  async retry(): Promise<void> {
    await this.#pending
    this.#failed = false
    this.#error = null
    this.#start()
    await this.flush()
  }

  async flush(): Promise<void> {
    // A saved-state observer can enqueue a new batch while this promise
    // resolves; wait until the current queue really is drained.
    let pending: Promise<void>
    do {
      pending = this.#pending
      await pending
      if (this.#failed) throw this.#error
    } while (pending !== this.#pending)
  }
}
