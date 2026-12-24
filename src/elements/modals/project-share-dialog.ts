import settingsStyle from './settings-style.css' with { type: 'css' }
import { uiText } from '../../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/button.js'
import styles from './project-share-dialog.css' with { type: 'css' }
import type { Project } from '../../types.js'
import {
  peernetProjectShare,
  type CadlePeer,
  type ProjectOffer,
  type ProjectTransfer
} from '../../sharing/peernet-project-share.js'
import { importProjectPayload } from '../../api/project.js'
import { makeProjectShareUrl, type ProjectShareLink, type SharedProject } from '../../sharing/project-share-link.js'
import type { UUID } from '../../types.js'

type PendingSend = { peer: CadlePeer; transferId: string; project: Project & { projectKey: string } }
const encoder = new TextEncoder()

const projectChecksum = async (project: Project & { projectKey: string }) => {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(project)))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

@customElement('project-share-dialog')
export class ProjectShareDialog extends LiteElement {
  static styles = [styles, settingsStyle]

  @property({ type: Boolean }) accessor open = false
  @property({ attribute: false }) accessor project: Project | undefined = undefined
  @property({ type: String }) accessor projectKey = ''
  @property({ type: String }) accessor status = ''
  @property({ type: Array }) accessor peers: CadlePeer[] = []
  @property({ attribute: false }) accessor incomingOffer: ProjectOffer | undefined = undefined
  @property({ attribute: false }) accessor receiveLink: ProjectShareLink | undefined = undefined
  @property({ attribute: false }) accessor prepareProject: (() => Promise<SharedProject>) | undefined = undefined
  @property({ type: String }) accessor shareUrl = ''
  @property({ type: Boolean }) accessor busy = false
  @property({ type: Number }) accessor progress = -1
  @property({ type: Boolean }) accessor received = false

  #pendingSend?: PendingSend
  #acceptedOffer?: ProjectOffer
  #connected = false

  onChange(property: string) {
    if (property !== 'open') return

    this.toggleAttribute('data-open', this.open)
    this.setAttribute('aria-hidden', String(!this.open))
    if (this.open) {
      if (this.receiveLink) void this.#downloadLink()
      else {
        this.shareUrl = ''
        this.status = ''
        void this.#connect()
      }
    }
  }

  disconnectedCallback() {
    this.#removeListeners()
    super.disconnectedCallback()
  }

  async #connect() {
    if (this.#connected) {
      await peernetProjectShare.announce()
      this.#updatePeers()
      return
    }
    this.status = uiText('Searching for Cadle devices…', 'Andere Cadle-apparaten zoeken…')
    try {
      await peernetProjectShare.start()
      this.#connected = true
      peernetProjectShare.addEventListener('peers-changed', this.#updatePeers)
      peernetProjectShare.addEventListener('offer', this.#receiveOffer)
      peernetProjectShare.addEventListener('accept', this.#acceptSend)
      peernetProjectShare.addEventListener('decline', this.#declineSend)
      peernetProjectShare.addEventListener('project', this.#receiveProject)
      this.#updatePeers()
      this.status = ''
    } catch (error) {
      console.error(uiText('Unable to start Cadle peer sharing', 'Delen met Cadle starten mislukt'), error)
      this.status = uiText('Peer sharing could not start. Use system sharing instead.', 'P2P delen kon niet worden gestart. Gebruik de systeemdeelknop als alternatief.')
    }
  }

  #removeListeners() {
    if (!this.#connected) return
    peernetProjectShare.removeEventListener('peers-changed', this.#updatePeers)
    peernetProjectShare.removeEventListener('offer', this.#receiveOffer)
    peernetProjectShare.removeEventListener('accept', this.#acceptSend)
    peernetProjectShare.removeEventListener('decline', this.#declineSend)
    peernetProjectShare.removeEventListener('project', this.#receiveProject)
    this.#connected = false
  }

  #updatePeers = () => {
    this.peers = peernetProjectShare.peers
  }

  #receiveOffer = (event: Event) => {
    this.incomingOffer = (event as CustomEvent<ProjectOffer>).detail
  }

  #acceptSend = (event: Event) => {
    const message = (event as CustomEvent<{ senderId: string; transferId: string }>).detail
    const pending = this.#pendingSend
    if (!pending || pending.transferId !== message.transferId || pending.peer.id !== message.senderId) return
    void peernetProjectShare.sendProject(pending.peer.id, pending.transferId, pending.project).then(() => {
      this.status = uiText(`${pending.project.name} was sent to ${pending.peer.name}.`, `${pending.project.name} is verstuurd naar ${pending.peer.name}.`)
      this.#pendingSend = undefined
    })
  }

  #declineSend = (event: Event) => {
    const message = (event as CustomEvent<{ transferId: string }>).detail
    if (this.#pendingSend?.transferId !== message.transferId) return
    this.status = uiText('The recipient declined the transfer.', 'De ontvanger heeft de overdracht geweigerd.')
    this.#pendingSend = undefined
  }

  #receiveProject = async (event: Event) => {
    const transfer = (event as CustomEvent<ProjectTransfer>).detail
    try {
      const accepted = this.#acceptedOffer
      if (!accepted || accepted.transferId !== transfer.transferId || accepted.senderId !== transfer.senderId) {
        throw new Error(uiText('Shared project was not accepted', 'Gedeeld project geweigerd'))
      }
      if (transfer.checksum !== accepted.checksum || await projectChecksum(transfer.project) !== transfer.checksum) {
        throw new Error(uiText('Shared project checksum does not match', 'Controlegetal van het gedeelde project klopt niet'))
      }
      if (!await importProjectPayload(transfer.project)) {
        this.status = uiText('Import cancelled.', 'Importeren geannuleerd.')
        return
      }
      this.status = uiText(`${transfer.project.name} was received and added to your projects.`, `${transfer.project.name} is ontvangen en aan je projecten toegevoegd.`)
      this.incomingOffer = undefined
      this.#acceptedOffer = undefined
      this.dispatchEvent(new CustomEvent('project-received', { bubbles: true, composed: true }))
    } catch (error) {
      console.error(uiText('Unable to import shared Cadle project', 'Gedeeld Cadle-project importeren mislukt'), error)
      this.status = uiText('The received project is invalid and was not imported.', 'Het ontvangen project is ongeldig en werd niet geïmporteerd.')
    }
  }

  #send = async (peer: CadlePeer) => {
    if (!this.project || !this.projectKey) return
    const project = { ...this.project, projectKey: this.projectKey }
    const transferId = await peernetProjectShare.offer(peer.id, project)
    this.#pendingSend = { peer, transferId, project }
    this.status = uiText(`Waiting for ${peer.name} to accept…`, `Wachten op bevestiging van ${peer.name}…`)
  }

  #answerOffer = async (accept: boolean) => {
    if (!this.incomingOffer) return
    if (accept) this.#acceptedOffer = this.incomingOffer
    await peernetProjectShare.respond(this.incomingOffer, accept)
    if (accept) this.status = uiText(`Receiving ${this.incomingOffer.projectName}…`, `${this.incomingOffer.projectName} ontvangen…`)
    this.incomingOffer = undefined
  }

  #nativeShare = async () => {
    if (!this.project) return
    const file = new File(
      [JSON.stringify({ ...this.project, projectKey: this.projectKey }, null, 2)],
      `${this.project.name || 'cadle-project'}.json`,
      { type: 'application/json' }
    )
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: this.project.name, files: [file] })
      } else {
        await navigator.share({ title: this.project.name, text: 'Cadle project' })
      }
    } catch (error) {
      if ((error as DOMException)?.name !== 'AbortError') this.status = uiText('System sharing is unavailable.', 'Systeemdelen is niet beschikbaar.')
    }
  }

  #createLink = async () => {
    if (!this.project || !this.projectKey || this.busy) return
    this.busy = true
    this.status = uiText('Preparing share link…', 'Deellink voorbereiden…')
    try {
      const project = this.prepareProject
        ? await this.prepareProject()
        : { ...this.project, projectKey: this.projectKey }
      const link = await peernetProjectShare.createLink(project)
      this.shareUrl = makeProjectShareUrl(location.href, link)
      this.status = uiText('Link ready. Keep Cadle open while the recipient downloads.', 'Link klaar. Laat Cadle open terwijl de ontvanger downloadt.')
    } catch (error) {
      console.error('Unable to create project share link', error)
      this.status = uiText('Could not create the link. Please try again.', 'De link kon niet worden gemaakt. Probeer opnieuw.')
    } finally {
      this.busy = false
    }
  }

  #copyLink = async () => {
    try {
      await navigator.clipboard.writeText(this.shareUrl)
      this.status = uiText('Link copied. Keep Cadle open while the recipient downloads.', 'Link gekopieerd. Laat Cadle open terwijl de ontvanger downloadt.')
    } catch (error) {
      console.error('Unable to copy share link', error)
      this.status = uiText('Could not copy the link. Select and copy it manually.', 'Kopiëren mislukt. Selecteer en kopieer de link zelf.')
    }
  }

  #downloadLink = async () => {
    if (!this.receiveLink || this.busy) return
    this.busy = true
    this.progress = -1
    this.status = uiText('Searching for the peer…', 'Peer zoeken…')
    try {
      const project = await peernetProjectShare.downloadLink(this.receiveLink, (done, total) => {
        if (total > 0) {
          this.progress = Math.min(100, Math.round(done / total * 100))
          this.status = uiText('Downloading project…', 'Project downloaden…')
        }
      })
      this.status = uiText('Saving project…', 'Project opslaan…')
      await cadleShell.savePage()
      if (!await importProjectPayload(project)) {
        this.status = uiText('Import cancelled.', 'Importeren geannuleerd.')
        return
      }
      await cadleShell.loadProject(project.projectKey as UUID, project.name)
      this.received = true
      this.status = uiText(`“${project.name}” was received and opened.`, `“${project.name}” is ontvangen en geopend.`)
    } catch (error) {
      console.error('Unable to receive shared project', error)
      this.status = uiText('The project could not be received. Check that the sender has Cadle open and try again.', 'Het project kon niet worden ontvangen. Controleer of de verzender Cadle open heeft en probeer opnieuw.')
    } finally {
      this.busy = false
    }
  }

  #close = () => this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))

  render() {
    if (!this.open) return html``

    if (this.receiveLink) return html`
      <section class="panel" role="dialog" aria-modal="true" aria-labelledby="receive-project-title">
        <header>
          <div class="heading-copy">
            <span class="eyebrow">P2P</span>
            <h3 id="receive-project-title">${uiText('Receive project', 'Project ontvangen')}</h3>
          </div>
          ${!this.busy ? html`<custom-button type="text" label="${uiText('Close', 'Sluiten')}" @click=${this.#close}></custom-button>` : ''}
        </header>
        <main>
          <p class="status" role="status">${this.status}</p>
          ${this.busy ? this.progress < 0
            ? html`<progress aria-label="${uiText('Searching for peer', 'Peer zoeken')}"></progress>`
            : html`<progress max="100" .value=${this.progress}
                aria-label="${uiText('Project download progress', 'Voortgang projectdownload')}"></progress>` : ''}
          ${!this.busy && !this.received ? html`
            <custom-button type="filled" label="${uiText('Try again', 'Opnieuw proberen')}" @click=${this.#downloadLink}></custom-button>
          ` : ''}
        </main>
      </section>
    `

    return html`
      <section class="panel" role="dialog" aria-modal="true" aria-labelledby="project-share-title">
        <header>
          <div class="hero-mark" aria-hidden="true">
            <span class="hero-node node-left"></span>
            <span class="hero-node node-right"></span>
            <span class="hero-path"></span>
          </div>
          <div class="heading-copy">
            <span class="eyebrow">${uiText('P2P · no cloud upload', 'P2P · zonder cloudupload')}</span>
            <h3 id="project-share-title">${uiText('Share with Cadle', 'Delen met Cadle')}</h3>
            <p>${uiText('Choose a device to send your project directly.', 'Kies een apparaat en stuur je project rechtstreeks door.')}</p>
          </div>
          <custom-button type="text" label="${uiText('Close', 'Sluiten')}" @click=${this.#close}></custom-button>
        </header>
        <main>
          <section class="project-summary" aria-label="${uiText('Project to share', 'Project dat wordt gedeeld')}">
            <span class="project-glyph" aria-hidden="true"></span>
            <span>
              <small>${uiText('Selected project', 'Geselecteerd project')}</small>
              <strong>${this.project?.name || 'Cadle project'}</strong>
            </span>
            <span class="ready-badge"><i></i>${uiText('Ready to share', 'Klaar om te delen')}</span>
          </section>
          <section class="share-link">
            <custom-button type="outlined" label="${uiText('Create share link', 'Deellink maken')}" ?disabled=${this.busy} @click=${this.#createLink}></custom-button>
            ${this.shareUrl ? html`
              <input aria-label="${uiText('Project share link', 'Projectdeellink')}" readonly .value=${this.shareUrl} @focus=${(event: FocusEvent) => (event.currentTarget as HTMLInputElement).select()}>
              <custom-button type="text" label="${uiText('Copy link', 'Link kopiëren')}" @click=${this.#copyLink}></custom-button>
              <small>${uiText('Anyone with this link can download this project.', 'Iedereen met deze link kan dit project downloaden.')}</small>
            ` : ''}
          </section>
          ${this.incomingOffer ? html`
            <section class="offer">
              <span class="offer-symbol" aria-hidden="true">↓</span>
              <span class="offer-copy">
                <strong>${this.incomingOffer.senderName} ${uiText('wants to share “', 'wil “')}${this.incomingOffer.projectName}${uiText('” with you', '” delen')}</strong>
                <small>${Math.max(1, Math.ceil(this.incomingOffer.byteLength / 1024))} ${uiText('kB · import only after confirmation', 'kB · alleen importeren na jouw bevestiging')}</small>
              </span>
              <div class="offer-actions">
                <custom-button type="text" label="${uiText('Decline', 'Weigeren')}" @click=${() => this.#answerOffer(false)}></custom-button>
                <custom-button type="filled" label="${uiText('Receive', 'Ontvangen')}" @click=${() => this.#answerOffer(true)}></custom-button>
              </div>
            </section>
          ` : ''}
          <section class="devices" aria-label="${uiText('Available devices', 'Beschikbare apparaten')}">
            ${this.peers.length ? this.peers.map((peer) => html`
              <button class="device" type="button" @click=${() => this.#send(peer)}>
                <span class="device-icon">${peer.name.slice(0, 1).toUpperCase()}</span>
                <span class="device-copy"><strong>${peer.name}</strong><small>${uiText('Available via Cadle', 'Beschikbaar via Cadle')}</small></span>
                <span class="send-label">${uiText('Send', 'Stuur')} <b aria-hidden="true">→</b></span>
              </button>
            `) : html`
              <div class="empty">
                <span class="radar" aria-hidden="true"><i></i></span>
                <div>
                  <strong>${uiText('Searching for devices…', 'Op zoek naar apparaten…')}</strong>
                  <span>${uiText('Open this sharing screen on the receiving device too.', 'Open deze deelweergave ook op het ontvangende apparaat.')}</span>
                </div>
              </div>
            `}
          </section>
          ${this.status ? html`<p class="status" role="status">${this.status}</p>` : ''}
        </main>
        <footer>
          <span class="privacy-note"><i aria-hidden="true"></i>${uiText('Device transfers require confirmation; links grant access to the project.', 'Overdracht naar apparaten vereist bevestiging; een link geeft toegang tot het project.')}</span>
          <custom-button type="outlined" label="${uiText('Share via system', 'Delen via systeem')}" @click=${this.#nativeShare}></custom-button>
        </footer>
      </section>
    `
  }
}
