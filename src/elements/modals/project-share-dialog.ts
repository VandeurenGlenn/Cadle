import settingsStyle from './settings-style.css' with { type: 'css' }
import { uiText } from '../../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/button.js'
import styles from './project-share-dialog.css' with { type: 'css' }
import type { Project } from '../../types.js'
import { peernetProjectShare } from '../../sharing/peernet-project-share.js'
import { importProjectPayload } from '../../api/project.js'
import { makeProjectShareUrl, type ProjectShareLink, type SharedProject } from '../../sharing/project-share-link.js'
import type { UUID } from '../../types.js'
import { downloadTextFile } from '../../editor/export/downloads.js'
import { safeExportName } from '../../helpers/export-name.js'

@customElement('project-share-dialog')
export class ProjectShareDialog extends LiteElement {
  static styles = [styles, settingsStyle]

  @property({ type: Boolean }) accessor open = false
  @property({ attribute: false }) accessor project: Project | undefined = undefined
  @property({ type: String }) accessor projectKey = ''
  @property({ type: String }) accessor status = ''
  @property({ attribute: false }) accessor receiveLink: ProjectShareLink | undefined = undefined
  @property({ attribute: false }) accessor prepareProject: (() => Promise<SharedProject>) | undefined = undefined
  @property({ type: String }) accessor shareUrl = ''
  @property({ type: Boolean }) accessor busy = false
  @property({ type: Number }) accessor progress = -1
  @property({ type: Boolean }) accessor received = false


  onChange(property: string) {
    if (property !== 'open') return

    this.toggleAttribute('data-open', this.open)
    this.setAttribute('aria-hidden', String(!this.open))
    if (this.open) {
      if (this.receiveLink) void this.#downloadLink()
      else {
        this.shareUrl = ''
        this.status = ''
      }
    }
  }

  #nativeShare = async () => {
    if (!this.project || !this.projectKey || this.busy) return
    this.busy = true
    try {
      // Save and take the same snapshot used for an encrypted link. Never
      // present a title-only system share as a successful project transfer.
      const project = this.prepareProject
        ? await this.prepareProject()
        : { ...this.project, projectKey: this.projectKey }
      const filename = `${safeExportName(project.name)}-${project.projectKey}.json`
      const content = JSON.stringify(project, null, 2)
      const file = new File([content], filename, { type: 'application/json' })
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ title: project.name, files: [file] })
          this.status = uiText('Project shared via system.', 'Project gedeeld via systeem.')
          return
        } catch (error) {
          if ((error as DOMException)?.name === 'AbortError') return
          // The user gesture may have expired while saving; offer the
          // actual project as a downloadable JSON file instead.
        }
      }
      downloadTextFile(filename, content, 'application/json')
      this.status = uiText('Saved the editable project file. Share it privately.', 'Het bewerkbare projectbestand is gedownload. Deel het privé.')
    } catch (error) {
      console.error('Unable to prepare project file for sharing', error)
      this.status = uiText('Could not save the project to share. Try again.', 'Het project kon niet worden opgeslagen om te delen. Probeer opnieuw.')
    } finally {
      this.busy = false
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
            <p>${uiText('Create an encrypted project link or share the editable project file privately.', 'Maak een versleutelde projectlink of deel het bewerkbare projectbestand privé.')}</p>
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
          <p class="share-explainer">${uiText('Your project contains installation details. Only send the encrypted link or file to people you trust.', 'Je project bevat installatiegegevens. Stuur de versleutelde link of het bestand alleen naar mensen die je vertrouwt.')}</p>
          ${this.status ? html`<p class="status" role="status">${this.status}</p>` : ''}
        </main>
        <footer>
          <span class="privacy-note"><i aria-hidden="true"></i>${uiText('Anyone with the encrypted link can open the project. JSON files are not encrypted.', 'Iedereen met de versleutelde link kan het project openen. JSON-bestanden zijn niet versleuteld.')}</span>
          <custom-button type="outlined" label="${uiText('Share project file', 'Projectbestand delen')}" ?disabled=${this.busy} @click=${this.#nativeShare}></custom-button>
        </footer>
      </section>
    `
  }
}
