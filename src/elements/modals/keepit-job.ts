import { LiteElement, customElement, html, css } from '@vandeurenglenn/lite'
import { loadIdentityServices } from '../../data/google-drive-backup.js'
import { keepitSession, type Item } from '../../data/keepit.js'
import { uiText as t } from '../../preferences/language.js'

type Session = ReturnType<typeof keepitSession>
type GoogleId = {
  initialize(options: { client_id: string; callback: (response: { credential: string }) => void }): void
  renderButton(target: HTMLElement, options: object): void
}

@customElement('keepit-job')
class KeepitJob extends LiteElement {
  static styles = css`
    dialog { width:min(540px,85vw); max-height:80dvh; padding:22px; background:var(--md-sys-color-surface,#211d1c);
      color:var(--md-sys-color-on-surface,#fff); border:1px solid #8886; border-radius:20px; font:14px/1.5 system-ui }
    dialog::backdrop { background:#0009 }
    h2 { margin:0; font-size:20px }
    p { margin:10px 0; overflow-wrap:anywhere }
    small { display:block; opacity:.8 }
    select,button { font:inherit; border:1px solid #8887; border-radius:12px; padding:10px; background:transparent; color:inherit }
    select { width:100%; margin-top:10px; background:var(--md-sys-color-surface,#211d1c) }
    button { cursor:pointer }
    button:disabled { opacity:.6; cursor:default }
    .save { background:var(--md-sys-color-primary,#ffb68f); color:var(--md-sys-color-on-primary,#321400) }
    footer,.line { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-top:14px }
    .line { border-top:1px solid #8885; padding-top:10px; font-size:13px }
    strong { white-space:nowrap; font-size:17px }
  `
  items: Item[] = []
  titleText = 'Desco'
  description = t('D-Floor 16×2 mm · Pipe, manifold and bend guides. Check compatibility. Fittings and fixings excluded.',
    'D-Floor 16×2 mm · Buis, collector en geleidingsbochten. Controleer compatibiliteit. Zonder koppelingen en bevestiging.')
  review: string[] = []
  projectKey = ''
  #linked = ''
  #selected = ''
  #extras = new Set<string>()
  #link(id: string) {
    const key = 'cadle.keepit.job.' + this.projectKey
    try {
      if (id) localStorage.setItem(key,id)
      else localStorage.removeItem(key)
      this.#linked = id
    } catch { this.#status = t('Local storage unavailable.', 'Lokale opslag niet beschikbaar.') }
    this.requestRender()
  }
  #session?: Session
  #jobs: Awaited<ReturnType<Session['jobs']>> = []
  #preview?: Awaited<ReturnType<Session['preview']>>
  #status = ''
  #busy = false
  #saving = false
  #finished = false
  #dialog() { return this.shadowRoot!.querySelector('dialog')! }

  async firstRender() {
    this.#dialog().showModal()
    if (!this.items.length) return
    try {
      await loadIdentityServices()
      if (!this.isConnected) return
      const google = (window.google!.accounts as unknown as { id: GoogleId }).id
      const ref = new WeakRef(this)
      google.initialize({ client_id: '108028336132-s1j25jmsu1d222ovrabdk2kcbvkie474.apps.googleusercontent.com',
        callback: ({credential}) => ref.deref()?.signIn(credential) })
      google.renderButton(this.shadowRoot!.querySelector<HTMLElement>('.login')!, { theme: 'outline', size: 'large' })
    } catch {
      this.#status = t('Google sign-in unavailable.', 'Google-aanmelding niet beschikbaar.')
      this.requestRender()
    }
  }
  async #run(task: () => Promise<void>) {
    if (this.#busy || !this.isConnected) return
    this.#busy = true
    this.#status = t('Connecting to Keepit…', 'Verbinden met Keepit…')
    this.requestRender()
    try {
      await task()
    } catch (e) {
      this.#status = e instanceof Error ? e.message : 'Keepit'
      if (this.#saving) {
        this.#finished = true
        this.#status += t(' Not confirmed. Check Keepit before trying again.', ' Niet bevestigd. Controleer Keepit vóór je opnieuw probeert.')
      }
    } finally {
      this.#busy = this.#saving = false
      this.requestRender()
    }
  }
  signIn(credential: string) {
    if (this.#session || !credential) return
    void this.#run(async () => {
      const session = keepitSession(credential)
      this.#jobs = await session.jobs()
      this.#session = session
      this.#status = this.#jobs.length ? '' : t('No active jobs.', 'Geen actieve werven.')
      if (this.projectKey) {
        try { this.#linked = localStorage.getItem('cadle.keepit.job.' + this.projectKey) ?? '' } catch {}
        if (this.#jobs.some(j => j.id === this.#linked)) {
          await this.#loadPreview(this.#linked)
        }
      }
    })
  }
  #select(id: string) {
    void this.#run(() => this.#loadPreview(id))
  }
  async #loadPreview(id: string) {
    this.#extras.clear()
    this.#selected = id
    this.#preview = undefined
    const preview = await this.#session!.preview(id, this.items)
    if (preview.label !== this.#jobs.find(j => j.id === id)?.label) throw new Error(t('Job changed.', 'Werf gewijzigd.'))
    this.#preview = preview
    this.#status = preview.rows.some(r => r.line.quantity) ? '' : t('All quantities already listed.', 'Alle aantallen staan al op de werf.')
  }
  #save() {
    if (!this.#preview || this.#busy || this.#finished) return
    this.#saving = true
    void this.#run(async () => {
      await this.#preview!.save(this.#extras)
      this.#finished = true
      this.#status = t('Materials added to ', 'Materialen toegevoegd aan ') + this.#preview!.label
    })
  }
  render() {
    return html`<dialog aria-labelledby="keepit-title" @close=${() => this.remove()}
      @cancel=${(e: Event) => { if (this.#saving) e.preventDefault() }}>
      <h2 id="keepit-title">Keepit · ${this.titleText}</h2>
      <p>${this.description}</p>
      ${this.review.length ? html`<details ?open=${!this.items.length}><summary>${t('Not included · review','Niet opgenomen · controleren')} (${this.review.length})</summary>
        ${this.review.map(line => html`<small>${line}</small>`)}</details>` : ''}
      <div ?hidden=${!!this.#session || !this.items.length}>
        <p>${t('Sign in with your Keepit Google account.', 'Meld aan met je Google-account van Keepit.')}</p>
        <div class="login"></div>
      </div>
      ${this.#jobs.length ? html`<select aria-label=${t('Job','Werf')} ?disabled=${this.#busy || this.#finished}
        @change=${(event: Event) => this.#select((event.target as HTMLSelectElement).value)}>
        <option value="" disabled ?selected=${!this.#selected}>${t('Select job…','Kies een werf…')}</option>
        ${this.#jobs.map(j => html`<option value=${j.id} ?selected=${this.#selected === j.id}>${j.label}</option>`)}
      </select>` : ''}
      ${this.projectKey && this.#selected && !this.#finished ? html`<p><button ?disabled=${this.#busy}
        @click=${() => this.#link(this.#linked === this.#selected ? '' : this.#selected)}>
        ${this.#linked === this.#selected ? t('Unlink project','Werf ontkoppelen') : t('Remember job for this project locally','Werf lokaal onthouden voor dit project')}</button></p>` : ''}
      ${this.#preview && !this.#finished ? html`
        <p>${this.#preview.label}</p>
        ${this.#preview.rows.map(({line,have,required,optional,metres}) => html`<div class="line"><div>
          ${optional && line.quantity ? html`<label><input type="checkbox" ?disabled=${this.#busy} .checked=${this.#extras.has(line.articleNumber)}
            @change=${(e:Event)=>{if((e.target as HTMLInputElement).checked) this.#extras.add(line.articleNumber)
              else this.#extras.delete(line.articleNumber)
              this.requestRender()}}>${t('Include proposal','Voorstel opnemen')} · ${line.name}</label>` : line.name}
          <small>${line.articleNumber} · ${required} ${t('needed','nodig')} · ${have} ${t('listed','op de werf')}</small>
        </div><strong>+${Number(line.quantity.toFixed(3))}${metres?' m':''}</strong></div>`)}
        <p>${t('Only missing quantities will be added. No order will be placed.', 'Alleen de ontbrekende aantallen worden toegevoegd. Dit is geen bestelling.')}</p>` : ''}
      <p role="status">${this.#status}</p>
      <footer><button ?disabled=${this.#saving} @click=${() => this.#dialog().close()}>${t('Close','Sluiten')}</button>
      ${!this.#finished && this.#preview?.rows.some(r => r.line.quantity && (!r.optional || this.#extras.has(r.line.articleNumber))) ? html`
        <button class="save" ?disabled=${this.#busy} @click=${() => this.#save()}>${t('Add to job','Toevoegen aan werf')}</button>` : ''}
      </footer></dialog>`
  }
}

export function chooseKeepitJob(items: Item[], options?: {titleText:string;description:string;review:string[]}) {
  if (document.querySelector('keepit-job')) return
  const modal = document.createElement('keepit-job') as KeepitJob
  modal.items = items
  modal.projectKey = globalThis.cadleShell?.projectKey ?? ''
  if (options) Object.assign(modal,options)
  document.body.append(modal)
}
