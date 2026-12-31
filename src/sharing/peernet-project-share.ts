import { decryptSharedProject, broadcastEncryptedProject, MAX_ENCRYPTED_PROJECT_BYTES, type ProjectShareLink, type SharedProject } from './project-share-link.js'
import pubsub from '../pubsub.js'
import '../shims/process.js'

const NETWORK = 'leofcoin:peach'
const NETWORK_VERSION = 'peach'
// Matches @leofcoin/networks' current peach rendezvous configuration.
const STAR = 'wss://star.leofcoin.org'
const IDENTITY_SECRET_KEY = 'cadle.peernet.identity-secret'
const START_TIMEOUT_MS = 30_000

type PeernetNode = {
  broadcast(path: string, data: { content: Uint8Array; chunkSize?: number }): Promise<string>
  download(hash: string, options?: { autoStart?: boolean }): {
    result: Promise<Uint8Array>
    start(): void
    cancel(): void
    onProgress(listener: (progress: { transferredBytes: number; totalBytes: number }) => void): () => void
  }
}

const identitySecret = () => {
  let secret = localStorage.getItem(IDENTITY_SECRET_KEY)
  if (!secret) {
    secret = `${crypto.randomUUID()}-${crypto.randomUUID()}`
    localStorage.setItem(IDENTITY_SECRET_KEY, secret)
  }
  return secret
}

export class PeernetProjectShare {
  #node?: PeernetNode
  #starting?: Promise<void>
  #rendezvousReady?: Promise<void>
  async start() {
    this.#starting ??= this.#start().catch((error) => {
      this.#starting = undefined
      throw error
    })
    let timeout: ReturnType<typeof setTimeout>
    await Promise.race([
      this.#starting,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Peer network startup timed out')), START_TIMEOUT_MS)
      })
    ]).finally(() => clearTimeout(timeout))
    this.#rendezvousReady ??= this.#waitForRendezvous().catch((error) => {
      this.#rendezvousReady = undefined
      throw error
    })
    try { await this.#rendezvousReady }
    finally { this.#rendezvousReady = undefined }
  }

  #waitForRendezvous() {
    if (pubsub.getValue('star:connected') === STAR) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timeout)
        pubsub.unsubscribe('star:connected', connected, { keepValue: true })
        if (error) reject(error)
        else resolve()
      }
      const connected = (star: string) => {
        if (star === STAR) finish()
      }
      const timeout = setTimeout(() => finish(new Error('Peer discovery server is unavailable')), START_TIMEOUT_MS)
      pubsub.subscribe('star:connected', connected)
    })
  }

  async #start() {
    const { default: Peernet } = await import('@leofcoin/peernet/browser')
    this.#node = (await new Peernet(
      {
        network: NETWORK,
        networkVersion: NETWORK_VERSION,
        version: '0.1.1',
        stars: [STAR],
        storePrefix: 'cadle-share',
        root: '.cadle/share',
        autoStart: true
      },
      identitySecret()
    )) as unknown as PeernetNode
  }

  // Never publish project data or an encryption key on a public pubsub topic.
  // The key leaves Cadle only in the capability URL chosen by the user.
  async createLink(project: SharedProject): Promise<ProjectShareLink> {
    return broadcastEncryptedProject(project, async (path, value) => {
      await this.start()
      return this.#node!.broadcast(path, value)
    })
  }

  async downloadLink(link: ProjectShareLink, onProgress: (done: number, total: number) => void): Promise<SharedProject> {
    await this.start()
    const deadline = Date.now() + 60_000
    let lastError: unknown
    while (Date.now() < deadline) {
      const transfer = this.#node!.download(link.hash, { autoStart: false })
      let rejectOversized!: (error: Error) => void
      const oversized = new Promise<never>((_, reject) => { rejectOversized = reject })
      // Reject before completing transfer whenever the sender's announced
      // size already exceeds the permitted encrypted payload.
      const unsubscribe = transfer.onProgress(({ transferredBytes, totalBytes }) => {
        if (totalBytes > MAX_ENCRYPTED_PROJECT_BYTES || transferredBytes > MAX_ENCRYPTED_PROJECT_BYTES) {
          rejectOversized(new RangeError('Project is too large to import'))
          return
        }
        onProgress(transferredBytes, totalBytes)
      })
      const remaining = deadline - Date.now()
      let timeout: ReturnType<typeof setTimeout> | undefined
      let content: Uint8Array
      try {
        transfer.start()
        content = await Promise.race([
          transfer.result,
          oversized,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Project download timed out')), remaining)
          })
        ])
      } catch (error) {
        lastError = error
        transfer.cancel()
        if (error instanceof RangeError) throw error
        if (Date.now() >= deadline) break
        await new Promise((resolve) => setTimeout(resolve, 2_000))
      } finally {
        if (timeout) clearTimeout(timeout)
        unsubscribe()
      }
      if (content) {
        if (content.length > MAX_ENCRYPTED_PROJECT_BYTES) throw new Error('Project is too large to import')
        return decryptSharedProject(content, link.key)
      }
    }
    throw new Error('Project could not be downloaded from the peer', { cause: lastError })
  }
}

export const peernetProjectShare = new PeernetProjectShare()
