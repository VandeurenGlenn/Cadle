import { language, setLanguage, uiText } from '../preferences/language.js'
import { LiteElement, html, customElement } from '@vandeurenglenn/lite'
import styles from './settings.css' with { type: 'css' }
import pubsub from '../pubsub.js'
import {
  chooseBackupDirectory,
  downloadProjectBackup,
  forgetBackupDirectory,
  getBackupDirectory,
  parseProjectBackup,
  readLastBackupAt,
  restoreProjectBackup,
  writeBackupToDirectory,
  type DirectoryHandleLike
} from '../data/project-backup.js'
import {
  backupToGoogleDrive,
  connectGoogleDrive,
  disconnectGoogleDrive,
  googleDriveIsConfigured,
  googleDriveWasConnected,
  installGoogleDriveExitBackup,
  readBackupFromGoogleDrive,
  readGoogleDriveExitBackup,
  readGoogleDriveRetention,
  writeGoogleDriveExitBackup,
  writeGoogleDriveRetention,
  type GoogleDriveRetention
} from '../data/google-drive-backup.js'
import {
  DEFAULT_SYMBOL_STROKE_WIDTH,
  normalizeSymbolStrokeWidth,
  readSymbolStrokeWidth
} from '../preferences/symbol-stroke-width.js'

@customElement('settings-field')
export class SettingsField extends LiteElement {
  static styles = [styles]
  #symbolStrokeWidth = DEFAULT_SYMBOL_STROKE_WIDTH
  #directory?: DirectoryHandleLike
  #busy = false
  #message = ''
  #error = false
  #lastBackup: Date | null = null
  #driveConnected = false
  #driveConfigured = false
  #driveRetention: GoogleDriveRetention = 3
  #driveBackupOnExit = true

  async connectedCallback(): Promise<void> {
    super.connectedCallback()
    this.#symbolStrokeWidth = readSymbolStrokeWidth()
    this.#lastBackup = readLastBackupAt()
    this.#driveConnected = googleDriveWasConnected()
    this.#driveConfigured = googleDriveIsConfigured()
    this.#driveRetention = readGoogleDriveRetention()
    this.#driveBackupOnExit = readGoogleDriveExitBackup()
    installGoogleDriveExitBackup()
    try {
      this.#directory = await getBackupDirectory()
    } catch {
      // IndexedDB or stored file handles may be unavailable in privacy mode.
    }
    this.requestRender()
  }

  #onLanguageChange = (event: Event) => {
    const saved = setLanguage((event.target as HTMLSelectElement).value)
    this.#error = !saved
    this.#message = saved ? '' : uiText('Language changed for this session only.', 'De taal is alleen voor deze sessie gewijzigd.')
    this.requestRender()
    this.dispatchEvent(new CustomEvent('language-change', { bubbles: true, composed: true }))
  }

  #onStrokeWidthChange = (event: Event) => {
    const target = event.target as HTMLInputElement
    const value = Number(target.value)
    if (!Number.isFinite(value)) return
    this.#symbolStrokeWidth = normalizeSymbolStrokeWidth(value)
    pubsub.publish('native.symbol-stroke-width.update', this.#symbolStrokeWidth)
  }

  #run = async (action: () => Promise<string>) => {
    this.#busy = true
    this.#message = ''
    this.#error = false
    this.requestRender()
    try {
      this.#message = await action()
      this.#lastBackup = readLastBackupAt()
    } catch (error) {
      if ((error as DOMException)?.name !== 'AbortError') {
        this.#error = true
        this.#message = error instanceof Error ? error.message : uiText('Backup failed.', 'De back-upactie is mislukt.')
      }
    } finally {
      this.#busy = false
      this.requestRender()
    }
  }

  #connectDirectory = () => this.#run(async () => {
    this.#directory = await chooseBackupDirectory()
    await writeBackupToDirectory(this.#directory)
    return uiText(`Folder “${this.#directory.name}” connected. First backup saved.`, `Map “${this.#directory.name}” is gekoppeld en de eerste back-up is opgeslagen.`)
  })

  #backupNow = () => this.#run(async () => {
    if (!this.#directory) throw new Error(uiText('Connect a backup folder first.', 'Koppel eerst een back-upmap.'))
    await writeBackupToDirectory(this.#directory)
    return uiText(`Backup updated in “${this.#directory.name}”.`, `Back-up bijgewerkt in “${this.#directory.name}”.`)
  })

  #disconnectDirectory = () => this.#run(async () => {
    await forgetBackupDirectory()
    this.#directory = undefined
    return uiText('Backup folder disconnected. Existing files are unchanged.', 'De back-upmap is losgekoppeld. Bestaande bestanden zijn niet verwijderd.')
  })

  #download = () => this.#run(async () => {
    const backup = await downloadProjectBackup()
    return uiText(`${backup.projects.length} project${backup.projects.length === 1 ? "" : "s"} exported.`, `${backup.projects.length} project${backup.projects.length === 1 ? '' : 'en'} geëxporteerd.`)
  })

  #connectDrive = () => this.#run(async () => {
    await connectGoogleDrive()
    this.#driveConnected = true
    return uiText('Google Drive connected. Choose whether to back up or restore.', 'Google Drive is gekoppeld. Kies nu of je wilt back-uppen of herstellen.')
  })

  #backupDrive = () => this.#run(async () => {
    const backup = await backupToGoogleDrive()
    this.#driveConnected = true
    return uiText(`Google Drive backup updated with ${backup.projects.length} project${backup.projects.length === 1 ? "" : "s"}.`, `Google Drive-back-up bijgewerkt met ${backup.projects.length} project${backup.projects.length === 1 ? '' : 'en'}.`)
  })

  #restoreDrive = () => this.#run(async () => {
    const backup = await readBackupFromGoogleDrive()
    const confirmed = globalThis.confirm(
      uiText(`The Google Drive backup contains ${backup.projects.length} project${backup.projects.length === 1 ? "" : "s"}. Projects with matching IDs will be replaced. Continue?`, `De Google Drive-back-up bevat ${backup.projects.length} project${backup.projects.length === 1 ? '' : 'en'}. Projecten met hetzelfde ID worden vervangen. Doorgaan?`)
    )
    if (!confirmed) return uiText('Restore cancelled.', 'Herstellen geannuleerd.')
    const count = await restoreProjectBackup(backup)
    globalThis.cadleShell.projects = await (await import('../api/project.js')).getProjects()
    return uiText(`${count} project${count === 1 ? "" : "s"} restored from Google Drive.`, `${count} project${count === 1 ? '' : 'en'} vanuit Google Drive hersteld.`)
  })

  #disconnectDrive = () => this.#run(async () => {
    await disconnectGoogleDrive()
    this.#driveConnected = false
    return uiText('Google Drive disconnected. The existing backup remains in Drive.', 'Google Drive is losgekoppeld. De bestaande back-up blijft in Drive staan.')
  })

  #restore = (event: Event) => {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    void this.#run(async () => {
      const backup = parseProjectBackup(JSON.parse(await file.text()))
      const confirmed = globalThis.confirm(uiText(`This backup contains ${backup.projects.length} project${backup.projects.length === 1 ? "" : "s"}. Projects with matching IDs will be replaced. Continue?`, `Deze back-up bevat ${backup.projects.length} project${backup.projects.length === 1 ? '' : 'en'}. Projecten met hetzelfde ID worden vervangen. Doorgaan?`))
      if (!confirmed) return uiText('Restore cancelled.', 'Herstellen geannuleerd.')
      const count = await restoreProjectBackup(backup)
      globalThis.cadleShell.projects = await (await import('../api/project.js')).getProjects()
      return uiText(`${count} project${count === 1 ? "" : "s"} restored.`, `${count} project${count === 1 ? '' : 'en'} hersteld.`)
    })
    input.value = ''
  }

  #onDriveRetentionChange = (event: Event) => {
    const value = Number((event.target as HTMLSelectElement).value)
    if (value !== 0 && value !== 3 && value !== 5 && value !== 10) return
    this.#driveRetention = value
    writeGoogleDriveRetention(value)
    this.#message = value === 0
      ? uiText('All future Drive backups will be kept.', 'Alle toekomstige Drive-back-ups worden bewaard.')
      : uiText(`Only the latest ${value} versions will be kept after the next Drive backup.`, `Na de volgende Drive-back-up worden alleen de laatste ${value} versies bewaard.`)
    this.#error = false
    this.requestRender()
  }

  #onDriveExitBackupChange = (event: Event) => {
    this.#driveBackupOnExit = (event.target as HTMLInputElement).checked
    writeGoogleDriveExitBackup(this.#driveBackupOnExit)
    this.#message = this.#driveBackupOnExit
      ? uiText('Automatic Drive backup enabled.', 'Automatische Drive-back-up is ingeschakeld.')
      : uiText('Automatic Drive backup disabled.', 'Automatische Drive-back-up is uitgeschakeld.')
    this.#error = false
    this.requestRender()
  }

  #lastBackupLabel() {
    if (!this.#lastBackup) return uiText('No backups yet', 'Nog geen back-up gemaakt')
    return `${uiText('Last backup', 'Laatste back-up')}: ${new Intl.DateTimeFormat(uiText('en-GB', 'nl-BE'), { dateStyle: 'medium', timeStyle: 'short' }).format(this.#lastBackup)}`
  }

  render() {
    return html`
      <div class="settings-shell">
        <button class="back-button" @click=${() => history.back()} aria-label="${uiText('Go back to the previous screen', 'Terug naar het vorige scherm')}">${uiText('← Back', '← Terug')}</button>
        <h1>${uiText('Settings', 'Instellingen')}</h1>
        <p class="lead">${uiText('Manage display preferences and keep an extra copy of all your Cadle projects.', 'Beheer de weergave en houd een extra kopie van al je Cadle-projecten bij.')}</p>
        <section class="section" aria-labelledby="language-title">
          <div class="section-heading"><h2 id="language-title">${uiText('Language', 'Taal')}</h2></div>
          <div class="card">
            <label class="setting-row">
              <span class="setting-copy"><strong>${uiText('App language', 'App-taal')}</strong>
                <span>${uiText('Applies to this browser. Drawings and project data stay unchanged.', 'Geldt voor deze browser. Tekeningen en projectgegevens blijven ongewijzigd.')}</span>
              </span>
              <select name="language" aria-label=${uiText('App language', 'App-taal')} ?disabled=${this.#busy} @change=${this.#onLanguageChange}>
                <option value="en" lang="en" ?selected=${language === 'en'}>English</option>
                <option value="nl" lang="nl" ?selected=${language === 'nl'}>Nederlands</option>
              </select>
            </label>
          </div>
        </section>
        <section class="section" aria-labelledby="backup-title">
          <div class="section-heading"><h2 id="backup-title">${uiText('Backup', 'Back-up')}</h2><span>${this.#lastBackupLabel()}</span></div>
          <div class="card">
            <div class="setting-row">
              <div class="provider-logo drive-logo" aria-hidden="true">G</div>
              <div class="setting-copy">
                <strong>Google Drive</strong>
                <span>${this.#driveConnected ? uiText('Connected directly to Google Drive', 'Rechtstreeks gekoppeld met Google Drive') : this.#driveConfigured ? uiText('Save backups directly to Drive without the desktop app.', 'Bewaar de back-up rechtstreeks in je Drive, zonder desktop-app.') : uiText('The Cadle configuration is missing the OAuth client ID.', 'OAuth Client ID ontbreekt in de Cadle-configuratie.')}</span>
              </div>
              <div class="actions">
                ${this.#driveConnected
                  ? html`<button class="primary" ?disabled=${this.#busy} @click=${this.#backupDrive}>${uiText('Back up now', 'Nu back-uppen')}</button><button ?disabled=${this.#busy} @click=${this.#restoreDrive}>${uiText('Restore from Drive', 'Herstellen uit Drive')}</button><button class="danger" ?disabled=${this.#busy} @click=${this.#disconnectDrive}>${uiText('Disconnect', 'Loskoppelen')}</button>`
                  : html`<button class="primary" ?disabled=${this.#busy || !this.#driveConfigured} @click=${this.#connectDrive}>${uiText('Connect to Drive', 'Koppelen met Drive')}</button>`}
              </div>
            </div>
            <label class="setting-row retention-row">
              <div class="setting-copy"><strong>${uiText('Drive retention', 'Drive-versies bewaren')}</strong><span>${uiText('Older versions are only deleted after a new backup succeeds.', 'Oudere versies worden pas verwijderd nadat een nieuwe back-up geslaagd is.')}</span></div>
              <select @change=${this.#onDriveRetentionChange} aria-label="${uiText('Number of Drive backups to keep', 'Aantal Drive-back-ups bewaren')}">
                <option value="3" ?selected=${this.#driveRetention === 3}>${uiText('Latest 3', 'Laatste 3')}</option>
                <option value="5" ?selected=${this.#driveRetention === 5}>${uiText('Latest 5', 'Laatste 5')}</option>
                <option value="10" ?selected=${this.#driveRetention === 10}>${uiText('Latest 10', 'Laatste 10')}</option>
                <option value="0" ?selected=${this.#driveRetention === 0}>${uiText('Keep all', 'Alles bewaren')}</option>
              </select>
            </label>
            <label class="setting-row">
              <div class="setting-copy"><strong>${uiText('Automatic Drive backup', 'Automatische Drive-back-up')}</strong><span>${uiText('Starts one minute after the first change or sooner if Cadle moves to the background. Requires an active Google session.', 'Start één minuut na de eerste wijziging of eerder wanneer Cadle naar de achtergrond gaat. Vereist een actieve Google-sessie.')}</span></div>
              <input type="checkbox" role="switch" .checked=${this.#driveBackupOnExit} @change=${this.#onDriveExitBackupChange} />
            </label>
            <div class="setting-row">
              <div class="setting-copy">
                <strong>${uiText('Cloud or local folder', 'Cloud- of lokale map')}</strong>
                <span>${this.#directory ? uiText(`Connected to “${this.#directory.name}”`, `Gekoppeld met “${this.#directory.name}”`) : uiText('Choose a folder synced by your cloud app.', 'Kies een map die door je cloud-app wordt gesynchroniseerd.')}</span>
                <div class="provider-list" aria-label="${uiText('Supported sync folders', 'Ondersteunde synchronisatiemappen')}"><span class="provider">OneDrive</span><span class="provider">Dropbox</span><span class="provider">${uiText('Local folder', 'Lokale map')}</span></div>
              </div>
              <div class="actions">
                ${this.#directory
                  ? html`<button class="primary" ?disabled=${this.#busy} @click=${this.#backupNow}>${uiText('Back up now', 'Nu back-uppen')}</button><button class="danger" ?disabled=${this.#busy} @click=${this.#disconnectDirectory}>${uiText('Disconnect', 'Loskoppelen')}</button>`
                  : html`<button class="primary" ?disabled=${this.#busy} @click=${this.#connectDirectory}>${uiText('Connect folder', 'Map koppelen')}</button>`}
              </div>
            </div>
            <div class="setting-row">
              <div class="setting-copy"><strong>${uiText('Backup file', 'Back-upbestand')}</strong><span>${uiText('Download all projects or restore them on another device.', 'Download alle projecten of herstel ze op een ander apparaat.')}</span></div>
              <div class="actions">
                <button ?disabled=${this.#busy} @click=${this.#download}>${uiText('Download all', 'Alles downloaden')}</button>
                <button ?disabled=${this.#busy} @click=${() => this.shadowRoot?.querySelector<HTMLInputElement>('#restore-file')?.click()}>${uiText('Restore backup', 'Back-up herstellen')}</button>
                <input id="restore-file" type="file" accept="application/json,.json" @change=${this.#restore} />
              </div>
            </div>
          </div>
          <p class="hint">${uiText('Drive backups are saved in', 'Drive-back-ups worden bewaard in de map')} <strong>Cadle Projects</strong>${uiText('. Each filename includes the date, time and a short unique ID. Restore automatically uses the latest version.', '. Elke back-up krijgt een bestandsnaam met datum, tijd en een korte unieke ID; herstellen gebruikt automatisch de nieuwste versie.')}</p>
          <p class="message" data-error=${String(this.#error)} role="status">${this.#message}</p>
        </section>
        <section class="section" aria-labelledby="display-title">
          <div class="section-heading"><h2 id="display-title">${uiText('Display', 'Weergave')}</h2></div>
          <div class="card"><label class="setting-row"><div class="setting-copy"><strong>${uiText('Symbol stroke width', 'Lijndikte symbolen')}</strong><span>${uiText('Adjust the line thickness of symbols in drawings.', 'Pas de visuele lijndikte in tekeningen aan.')}</span></div><input type="range" min="0.1" max="3" step="0.1" value=${this.#symbolStrokeWidth} @change=${this.#onStrokeWidthChange} /><output>${this.#symbolStrokeWidth.toFixed(2)}</output></label></div>
        </section>
      </div>
    `
  }
}
