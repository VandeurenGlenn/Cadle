import menuStyle from '../ui/menu.css' with { type: 'css' }
import { uiText } from '../preferences/language.js'
import { LiteElement, html, customElement, property, query, listen } from '@vandeurenglenn/lite'
import styles from './projects.css' with { type: 'css' }
import { Projects, type Project, type UUID } from './../types.js'
import '@vandeurenglenn/flex-elements/it.js'
import '@vandeurenglenn/flex-elements/column.js'
import '@vandeurenglenn/lite-elements/button.js'
import '@vandeurenglenn/lite-elements/dropdown.js'
import '@vandeurenglenn/lite-elements/list-item.js'
import '@vandeurenglenn/lite-elements/icon-button.js'
import '@vandeurenglenn/flex-elements/container.js'
import { CustomDropdown } from '@vandeurenglenn/lite-elements/dropdown.js'
import { missingProjects } from '../data/project-safety.js'
import { del, getProjects, projectPersistence, renameProject, upload } from '../api/project.js'
import { ensureVisualTestProject } from '../data/visual-test-project.js'
import pubsub from '../pubsub.js'
import { chooseProjectSparkIndex, projectSparks } from './project-sparks.js'

const SPARK_STORAGE_KEY = 'cadle.last-project-spark'

@customElement('projects-field')
export class ProjectsField extends LiteElement {
  @property({ attribute: false })
  accessor projects: Projects = []

  @property({ type: Boolean, attribute: false })
  accessor projectsLoaded = false

  @property({ type: Boolean })
  accessor showReopenPreviousProjectPrompt = false

  @property({ type: String })
  accessor previousProjectName = ''

  @query('.contextmenu')
  accessor contextmenu!: CustomDropdown

  @property({ attribute: false })
  accessor storageWarning = ''

  _currentSelected
  _transitionEnd?: () => void
  _reopenPromptFocusedButton: 'open' | 'dismiss' = 'open'
  _sparkIndex = 0
  static styles = [styles, menuStyle]

  @listen('click', { target: (host: ProjectsField) => host.shadowRoot })
  onShadowClick(event: Event) {
    this._click(event)
  }

  async connectedCallback(): Promise<void> {
    super.connectedCallback()
    try {
      const stored = Number.parseInt(localStorage.getItem(SPARK_STORAGE_KEY) ?? '', 10)
      this._sparkIndex = chooseProjectSparkIndex(Number.isFinite(stored) ? stored : null)
      localStorage.setItem(SPARK_STORAGE_KEY, String(this._sparkIndex))
    } catch {
      this._sparkIndex = chooseProjectSparkIndex(null)
    }
    // Projects render before the deferred shell on first load. Subscribe
    // immediately so shell state emitted while project storage is loading is not lost.
    pubsub.subscribe('shell.reopen-previous-project-prompt', this.#onReopenPreviousProjectPrompt)
    try {
      await ensureVisualTestProject().catch(error => console.warn(uiText('Preview unavailable', 'Voorbeeld niet beschikbaar'), error))
      this.projects = await getProjects()
      const missing = missingProjects(this.projects.map(([key]) => key))
      if (missing.length) {
        this.storageWarning = uiText('Local projects are missing. Automatic Drive backups are paused. Check your backups in Settings.', 'Er ontbreken lokale projecten. Automatische Drive-back-ups zijn gepauzeerd. Controleer je back-ups in Instellingen.')
      } else if (!(await projectPersistence)) {
        this.storageWarning = uiText('The browser may remove local projects if space runs low. Keep a backup outside the browser too.', 'De browser kan lokale projecten opruimen bij ruimtegebrek. Bewaar ook een back-up buiten de browser.')
      }
    } catch (error) {
      console.error(uiText('Failed to load projects', 'Projecten laden mislukt'), error)
      this.storageWarning = uiText('Cadle cannot read the local project list. Do not clear site data.', 'Cadle kan de lokale projectlijst niet lezen. Wis geen sitegegevens.')
      this.projects = []
    } finally {
      this.projectsLoaded = true
    }
    const shell = globalThis.cadleShell as unknown as
      | {
          showReopenPreviousProjectPrompt?: boolean
          previousProjectName?: string
        }
      | undefined
    if (shell) {
      this.showReopenPreviousProjectPrompt = Boolean(shell.showReopenPreviousProjectPrompt)
      this.previousProjectName = String(shell.previousProjectName ?? '')
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    pubsub.unsubscribe('shell.reopen-previous-project-prompt', this.#onReopenPreviousProjectPrompt)
    const dropdown = this.shadowRoot?.querySelector('custom-dropdown') as CustomDropdown | null
    if (this._transitionEnd) {
      dropdown?.removeEventListener('transitionend', this._transitionEnd)
      this._transitionEnd = undefined
    }
  }

  _actionTarget(event: Event): HTMLElement | null {
    const path = event.composedPath()
    for (const node of path) {
      if (!(node instanceof HTMLElement)) continue
      if (node.hasAttribute('data-action')) return node
    }
    return null
  }

  _pathAttribute(event: Event, attribute: string): string | null {
    const path = event.composedPath()
    for (const node of path) {
      if (!(node instanceof HTMLElement)) continue
      const value = node.getAttribute(attribute)
      if (value) return value
    }
    return null
  }

  #onReopenPreviousProjectPrompt = (payload: { open?: boolean; projectName?: string }) => {
    this.showReopenPreviousProjectPrompt = Boolean(payload?.open)
    this.previousProjectName = String(payload?.projectName ?? '')
    if (payload?.open) {
      // Reset focus when prompt opens
      this._reopenPromptFocusedButton = 'open'
      // Set up keyboard listener for the prompt
      setTimeout(() => {
        const openBtn = this.shadowRoot?.querySelector('.projects-reopen-actions custom-button') as HTMLElement | null
        openBtn?.focus()
      }, 0)
    }
  }

  #handleReopenPromptKeydown = (event: KeyboardEvent) => {
    if (!this.showReopenPreviousProjectPrompt) return

    if (event.key === 'Tab') {
      event.preventDefault()
      // Toggle between open and dismiss buttons
      this._reopenPromptFocusedButton = this._reopenPromptFocusedButton === 'open' ? 'dismiss' : 'open'
      // Move focus to the newly selected button
      setTimeout(() => {
        const selector =
          this._reopenPromptFocusedButton === 'open'
            ? '.projects-reopen-actions custom-button[type="filled"]'
            : '.projects-reopen-actions custom-button[type="outlined"]'
        const btn = this.shadowRoot?.querySelector(selector) as HTMLElement | null
        btn?.focus()
      }, 0)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      // Activate the focused button
      if (this._reopenPromptFocusedButton === 'open') {
        void this.#openPreviousProjectFromPrompt()
      } else {
        this.#dismissPreviousProjectPrompt()
      }
    }
  }

  #openPreviousProjectFromPrompt = async () => {
    const shell = globalThis.cadleShell as unknown as { openPreviousProjectFromPrompt?: () => Promise<void> | void }
    await shell.openPreviousProjectFromPrompt?.()
  }

  #dismissPreviousProjectPrompt = () => {
    const shell = globalThis.cadleShell as unknown as { dismissReopenPreviousProjectPrompt?: () => void }
    shell.dismissReopenPreviousProjectPrompt?.()
  }

  _loadProject(key: string, projectName: string) {
    globalThis.cadleShell.loadProject(key as unknown as UUID, projectName)
  }

  _selectedProject() {
    if (typeof this._currentSelected !== 'string') return null
    const selected = this.projects.find(([projectId]) => projectId === this._currentSelected)
    return selected ? { id: selected[0], name: selected[1] } : null
  }

  _onProjectRowClick(id: string, name: string) {
    this._loadProject(id, name)
  }

  _onProjectMenuTriggerClick(event: Event, id: string) {
    event.stopPropagation()
    const dropdown = this.shadowRoot?.querySelector('custom-dropdown') as CustomDropdown | null
    if (this._transitionEnd) dropdown?.removeEventListener('transitionend', this._transitionEnd)
    if (this._currentSelected !== undefined && id !== this._currentSelected) {
      this._transitionEnd = () => {
        this._showContextMenu(id)
        this._currentSelected = id
        dropdown?.removeEventListener('transitionend', this._transitionEnd)
      }

      dropdown?.addEventListener('transitionend', this._transitionEnd)
      if (this._currentSelected) this._showContextMenu(this._currentSelected)
    } else {
      this._showContextMenu(id)
      if (!this.contextmenu.open) this._currentSelected = undefined
      else this._currentSelected = id
    }
  }

  _onContextActionClick(event: Event, action: 'edit' | 'rename' | 'delete') {
    event.stopPropagation()
    const selected = this._selectedProject()
    if (!selected) return

    if (action === 'edit') {
      this._loadProject(selected.id, selected.name)
      this.contextmenu.open = false
      return
    }

    if (action === 'rename') {
      void this._rename(selected.id, selected.name)
      return
    }

    void this._delete(selected.id)
  }

  _click(event: Event) {
    const actionTarget = this._actionTarget(event)
    if (!actionTarget) return

    const action = actionTarget.getAttribute('data-action')
    const selectedId =
      this._pathAttribute(event, 'data-id') ??
      actionTarget.getAttribute('data-id') ??
      (typeof this._currentSelected === 'string' ? this._currentSelected : null)
    const selectedProject = selectedId ? this.projects.find(([projectId]) => projectId === selectedId) : undefined
    const id = selectedId
    const name =
      this._pathAttribute(event, 'data-name') ?? actionTarget.getAttribute('data-name') ?? selectedProject?.[1] ?? null
    const dropdown = this.shadowRoot?.querySelector('custom-dropdown') as CustomDropdown | null

    if (action === 'showContextMenu') {
      if (!id) return
      if (this._transitionEnd) dropdown?.removeEventListener('transitionend', this._transitionEnd)
      if (this._currentSelected !== undefined && id !== this._currentSelected) {
        this._transitionEnd = () => {
          this._showContextMenu(id)
          this._currentSelected = id
          dropdown?.removeEventListener('transitionend', this._transitionEnd)
        }

        dropdown?.addEventListener('transitionend', this._transitionEnd)
        if (this._currentSelected) this._showContextMenu(this._currentSelected)
      } else {
        this._showContextMenu(id)
        if (!this.contextmenu.open) this._currentSelected = undefined
        else this._currentSelected = id
      }
      return
    }

    if (action === 'loadProject') {
      if (!id || !name) return
      this._loadProject(id, name)
      return
    }

    if (action === 'editProjectDetails') {
      if (!id || !name) return
      this._loadProject(id, name)
      return
    }

    if (action === 'rename') {
      if (!id) return
      void this._rename(id, name)
      return
    }

    if (action === 'delete') {
      if (!id) return
      void this._delete(id)
      return
    }
  }

  async _rename(id: string, currentName: string | null) {
    const fallback = this.projects.find(([projectId]) => projectId === id)?.[1] ?? ''
    const values = await globalThis.cadleShell.requestInput({
      title: uiText('Rename project', 'Project hernoemen'),
      submitLabel: uiText('Rename project', 'Project hernoemen'),
      fields: [{ name: 'name', label: uiText('Project name', 'Projectnaam'), value: currentName ?? fallback, required: true }]
    })
    const nextName = values?.name
    if (!nextName || nextName === fallback) return

    await renameProject(id, nextName)
    const projects = await getProjects()
    this.projects = projects
    const shell = globalThis.cadleShell
    shell.projects = projects
    if (shell.projectKey === (id as unknown as UUID) && shell.project) {
      shell.project.name = nextName
      shell.projectName = nextName
    }
    this._currentSelected = id
    this.contextmenu.open = false
  }

  async _delete(id: string) {
    const shell = globalThis.cadleShell
    const deletingActiveProject = shell.projectKey === (id as UUID)
    await del(id)
    const projects: Projects = []
    for (const [key, value] of await getProjects()) {
      projects.push([key, value])
    }

    const dropdown = this.shadowRoot?.querySelector('custom-dropdown') as CustomDropdown | null
    this.projects = projects
    shell.projects = projects

    if (deletingActiveProject) {
      shell.projectKey = '' as UUID
      shell.loadedPage = ''
      shell.projectName = ''
      shell.project = {} as Project
      shell.previousProjectKey = ''
      shell.previousPageKey = ''
      shell.previousProjectName = ''
      shell.showReopenPreviousProjectPrompt = false
      localStorage.removeItem('cadle.lastOpenProjectKey')
      localStorage.removeItem('cadle.lastOpenPageKey')
      location.hash = '#!/projects'
    }

    this._currentSelected = undefined
    if (dropdown) {
      dropdown.open = false
      ;(dropdown as CustomDropdown & { shown?: boolean }).shown = false
    }
  }

  __showContextMenu(projectName: string) {
    const target = this.shadowRoot.querySelector(`[data-id="${projectName}"]`) as HTMLElement | null
    if (!target) return
    const { top, height, width, right } = target.getBoundingClientRect()
    this.contextmenu.style.top = `${top - height / 2}px`
    this.contextmenu.style.left = `${right - width}px`
  }

  _showContextMenu(projectName) {
    this.contextmenu.open = !this.contextmenu.open
    if (this.contextmenu.open) this.__showContextMenu(projectName)
  }

  get #projectsTemplate() {
    return html`<div class="list">
      ${this.projects.map(
        ([key, name]) =>
          html` <custom-list-item
            type="one-line"
            data-id=${key}
            data-name=${name}
            data-action="loadProject"
            @click=${() => this._onProjectRowClick(key, name)}
            tabindex="0">
            <span>${name}</span>
            <custom-icon-button
              icon="more_vert"
              data-id=${key}
              data-action="showContextMenu"
              @click=${(event: Event) => this._onProjectMenuTriggerClick(event, key)}
              slot="end"></custom-icon-button>
          </custom-list-item>`
      )}
    </div> `
  }

  render() {
    const spark = projectSparks()[this._sparkIndex]
    return html`
      <custom-dropdown class="contextmenu">
        <custom-list-item
          data-action="editProjectDetails"
          @click=${(event: Event) => this._onContextActionClick(event, 'edit')}>
          <span>${uiText('Project details', 'Projectgegevens')}</span>
          <custom-icon
            icon="edit"
            slot="end"></custom-icon>
        </custom-list-item>
        <custom-list-item
          data-action="rename"
          @click=${(event: Event) => this._onContextActionClick(event, 'rename')}>
          <span>${uiText('Rename', 'Hernoemen')}</span>
          <custom-icon
            icon="abc"
            slot="end"></custom-icon>
        </custom-list-item>
        <custom-list-item
          data-action="delete"
          @click=${(event: Event) => this._onContextActionClick(event, 'delete')}>
          <span>${uiText('Delete', 'Verwijderen')}</span>
          <custom-icon
            icon="delete"
            slot="end"></custom-icon>
        </custom-list-item>
      </custom-dropdown>
      <div class="projects-landing">
        <section
          class="projects-hero"
          aria-labelledby="projects-hero-title">
          <div class="hero-eyebrow"><span></span> ${uiText('Built for Belgian electrical plans', 'Voor Belgische elektrische installaties')}</div>
          <div
            class="mobile-brand"
            aria-label="Cadle">
            <svg
              viewBox="0 0 72 72"
              aria-hidden="true">
              <path
                class="brand-plan"
                d="M54 18H28c-8 0-12 4-12 12v12c0 8 4 12 12 12h26"></path>
              <path
                class="brand-circuit"
                d="M25 36h30"></path>
              <circle
                class="brand-node"
                cx="25"
                cy="36"
                r="4"></circle>
              <circle
                class="brand-terminal"
                cx="55"
                cy="36"
                r="5"></circle>
              <path
                class="brand-terminal-mark"
                d="M52.5 36h5M55 33.5v5"></path>
            </svg>
            <span>Cadle</span>
          </div>
          <div class="hero-copy">
            <h2 id="projects-hero-title">${uiText('From ground plan', 'Van grondplan')}<br />${uiText('to one-wire.', 'tot eendraadschema.')}</h2>
            <p>${uiText('Draw naturally, connect your circuits, and let Cadle keep the technical structure clear.', 'Teken je installatie en verbind de kringen. Cadle houdt de technische opbouw overzichtelijk.')}</p>
          </div>
          <div
            class="groundplan-scene"
            aria-hidden="true">
            <svg
              viewBox="0 0 520 390"
              role="img">
              <defs>
                <linearGradient
                  id="plan-glow"
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="1">
                  <stop
                    offset="0"
                    stop-color="var(--md-sys-color-primary)"
                    stop-opacity=".28"></stop>
                  <stop
                    offset="1"
                    stop-color="var(--md-sys-color-tertiary)"
                    stop-opacity=".04"></stop>
                </linearGradient>
                <filter
                  id="soft-shadow"
                  x="-20%"
                  y="-20%"
                  width="140%"
                  height="140%">
                  <feDropShadow
                    dx="0"
                    dy="12"
                    stdDeviation="12"
                    flood-opacity=".14"></feDropShadow>
                </filter>
              </defs>
              <rect
                class="plan-paper"
                x="42"
                y="28"
                width="436"
                height="326"
                rx="20"></rect>
              <rect
                class="plan-wash"
                x="42"
                y="28"
                width="436"
                height="326"
                rx="20"></rect>
              <g
                class="plan-lines"
                filter="url(#soft-shadow)">
                <path
                  class="plan-stroke s1"
                  pathLength="1"
                  d="M92 82H270V202H92Z"></path>
                <path
                  class="plan-stroke s2"
                  pathLength="1"
                  d="M270 82H426V164H270"></path>
                <path
                  class="plan-stroke s3"
                  pathLength="1"
                  d="M92 202V304H226V202"></path>
                <path
                  class="plan-stroke s4"
                  pathLength="1"
                  d="M226 304H426V164"></path>
                <path
                  class="plan-stroke s5"
                  pathLength="1"
                  d="M270 164H346V304"></path>
                <path
                  class="plan-door s6"
                  pathLength="1"
                  d="M270 120h32m-32 0a32 32 0 0 1 32 32"></path>
                <path
                  class="plan-door s7"
                  pathLength="1"
                  d="M226 246h-28m28 0a28 28 0 0 0-28 28"></path>
                <path
                  class="plan-door s8"
                  pathLength="1"
                  d="M346 224h28m-28 0a28 28 0 0 1 28 28"></path>
              </g>
              <g class="circuit">
                <path
                  class="circuit-wire"
                  pathLength="1"
                  d="M128 122H224V164H310V264H390"></path>
                <g
                  class="device d1"
                  transform="translate(128 122)">
                  <circle r="10"></circle>
                  <path d="M-4 0h8M0-4v8"></path>
                </g>
                <g
                  class="device d2"
                  transform="translate(224 164)">
                  <circle r="10"></circle>
                  <path d="M-4 0h8M0-4v8"></path>
                </g>
                <g
                  class="device d3"
                  transform="translate(310 264)">
                  <circle r="10"></circle>
                  <path d="M-4 0h8M0-4v8"></path>
                </g>
                <g
                  class="device d4"
                  transform="translate(390 264)">
                  <circle r="10"></circle>
                  <path d="M-4 0h8M0-4v8"></path>
                </g>
                <circle
                  class="current-dot"
                  r="5">
                  <animateMotion
                    dur="4s"
                    repeatCount="indefinite"
                    path="M128 122H224V164H310V264H390"></animateMotion>
                </circle>
              </g>
              <g class="plan-labels">
                <text
                  x="108"
                  y="104">
                  ${uiText('LIVING', 'WOONKAMER')}
                </text>
                <text
                  x="292"
                  y="106">
                  ${uiText('KITCHEN', 'KEUKEN')}
                </text>
                <text
                  x="112"
                  y="226">
                  ${uiText('HALL', 'GANG')}
                </text>
                <text
                  x="272"
                  y="328">
                  ${uiText('TECHNICAL PLAN', 'TECHNISCH PLAN')}
                </text>
              </g>
            </svg>
            <div class="scene-status"><span></span> ${uiText('Circuit A1 connected', 'Kring A1 verbonden')}</div>
          </div>
        </section>

        <div class="projects-panel">
          ${this.storageWarning ? html`<section class="welcome-bubble" role="alert">
            <p>${this.storageWarning}</p><a href="#!/settings" style="color:inherit">${uiText('Manage backups', 'Back-ups beheren')}</a>
          </section>` : ''}
          ${!this.storageWarning && this.projectsLoaded && this.projects?.length === 0
            ? html`<section class="welcome-bubble">
                <h3>${uiText('Welcome to Cadle', 'Welkom bij Cadle')}</h3>
                <p>${uiText('Start by creating a project or uploading an existing one.', 'Maak een project aan of upload een bestaand project.')}</p>
                <p>
                  ${uiText('Projects save your pages, symbols, and one-line mappings so you can continue exactly where you left off.', 'Je bladen, symbolen en kringkoppelingen blijven bewaard zodat je later verder kunt werken.')}
                </p>
              </section>`
            : ''}
          <flex-container>
            <header class="header">
              <div class="projects-heading">
                <h1>${uiText('Projects', 'Projecten')}</h1>
                <a href="#!/settings">${uiText('Settings', 'Instellingen')}</a>
              </div>
              <p>${uiText('Pick up where you left off, or start something new.', 'Werk verder aan een project of start een nieuw project.')}</p>
            </header>
            <div class="actions-row">
              <custom-button
                type="outlined"
                label="${uiText('Upload', 'Uploaden')}"
                @click=${() => upload()}></custom-button>
              <flex-it></flex-it>
              <custom-button
                type="filled"
                label="${uiText('Create', 'Aanmaken')}"
                @click=${() => (location.hash = '#!/create-project')}></custom-button>
            </div>
            ${this.showReopenPreviousProjectPrompt
              ? html`
                  <section
                    class="projects-reopen-bubble"
                    @keydown=${this.#handleReopenPromptKeydown}>
                    <div class="projects-reopen-title">${uiText('Open previous project?', 'Vorig project openen?')}</div>
                    <div class="projects-reopen-name">${this.previousProjectName || uiText('Previous project', 'Vorig project')}</div>
                    <div class="projects-reopen-actions">
                      <custom-button
                        type="filled"
                        label="${uiText('Open', 'Openen')}"
                        @click=${this.#openPreviousProjectFromPrompt}
                        ?data-focused=${this._reopenPromptFocusedButton === 'open'}></custom-button>
                      <custom-button
                        type="outlined"
                        label="${uiText('Dismiss', 'Sluiten')}"
                        @click=${this.#dismissPreviousProjectPrompt}
                        ?data-focused=${this._reopenPromptFocusedButton === 'dismiss'}></custom-button>
                    </div>
                  </section>
                `
              : ''}
            ${this.projects?.length > 0 ? this.#projectsTemplate : ''}
          </flex-container>
          ${this.projectsLoaded
            ? html`<aside
                class="welcome-spark"
                aria-label="${uiText('Cadle spark', 'Een vonkje Cadle')}">
                <span
                  class="spark-icon"
                  aria-hidden="true"
                  >✦</span
                >
                <div>
                  <strong>${uiText('A little spark', 'Een vonkje humor')}</strong>
                  <p><span>${spark.setup}</span> ${spark.punchline}</p>
                </div>
              </aside>`
            : ''}
        </div>
      </div>
    `
  }
}
