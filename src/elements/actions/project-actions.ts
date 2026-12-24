import menuStyle from '../../ui/menu.css' with { type: 'css' }
import { uiText } from '../../preferences/language.js'
import { LiteElement, html, customElement, query } from '@vandeurenglenn/lite'
import styles from './project-actions.css' with { type: 'css' }
import '@vandeurenglenn/lite-elements/dropdown.js'
import '@vandeurenglenn/lite-elements/menu.js'
import '@vandeurenglenn/lite-elements/icon.js'
import '@vandeurenglenn/lite-elements/list-item.js'

import { CustomDropdown } from '@vandeurenglenn/lite-elements/dropdown.js'
import { download, share, upload, importPlan } from '../../api/project.js'
import { map } from '@vandeurenglenn/lite/map.js'
import { render } from 'lit-html'
import pubsub from '../../pubsub.js'
import { PROJECT_MENU_GROUPS, PROJECT_MENU_PRIMARY_ACTIONS, type ProjectMenuGroupId } from './project-menu.js'
@customElement('project-actions')
export class ProjectActions extends LiteElement {
  lastAction: string = ''
  #menuZIndex = 12040
  #expandedFileGroup: ProjectMenuGroupId | '' = ''
  actions = {
    draw: [
      { title: uiText('A4 portrait', 'A4 staand'), action: 'draw-paper-a4-portrait', icon: 'height' },
      { title: uiText('A4 landscape', 'A4 liggend'), action: 'draw-paper-a4-landscape', icon: 'width' },
      { title: uiText('A3 portrait', 'A3 staand'), action: 'draw-paper-a3-portrait', icon: 'height' },
      { title: uiText('A3 landscape', 'A3 liggend'), action: 'draw-paper-a3-landscape', icon: 'width' },
      { title: uiText('Margin +1 mm', 'Marge +1 mm'), action: 'draw-margin-inc', icon: 'swap-horiz' },
      { title: uiText('Margin -1 mm', 'Marge -1 mm'), action: 'draw-margin-dec', icon: 'swap-horiz' },
      { title: uiText('Clear drawing', 'Tekening wissen'), action: 'draw-clear', icon: 'delete' }
    ],
    catalog: [
      { title: uiText('Import custom symbol', 'Eigen symbool importeren'), action: 'import-custom-symbol', icon: 'upload_file' },
      { title: uiText('Manage catalog', 'Catalogus beheren'), action: 'manage-catalog', icon: 'settings' }
    ],
    more: [
      { title: uiText('Plumbing Autoplan', 'Sanitair Autoplan'), action: 'water-plan', icon: 'water_drop' },
      { title: uiText('Keepit · Electrical materials', 'Keepit · Elektrische materialen'), action: 'keepit-electrical', icon: 'table_view' },
      { title: uiText('New underfloor heating layout', 'Nieuw legplan vloerverwarming'), action: 'create-heating-plan', icon: 'grid_on' },
      { title: uiText('Set distribution structure', 'Verdeelstructuur instellen'), action: 'describe-one-wire', icon: 'account_tree' },
      { title: uiText('Auto-number circuits', 'Kringen automatisch nummeren'), action: 'auto-name-electrical', icon: 'format_list_numbered' },
      { title: uiText('Check circuit data', 'Kringgegevens controleren'), action: 'validate-bindings', icon: 'check' },
      { title: uiText('Create one-wire diagram', 'Eendraadschema maken'), action: 'generate-one-wire', icon: 'output' },
      { title: uiText('Edit circuit overview', 'Kringenoverzicht bewerken'), action: 'edit-circuit-schedule', icon: 'table_view' },
      { title: uiText('History', 'Geschiedenis'), action: 'toggle-history-panel', icon: 'menu' },
      { title: uiText('Keyboard shortcuts', 'Sneltoetsen'), action: 'showShortcuts', icon: 'keyboard' }
    ]
  }

  #menuLabels = new Map([
    ['Open project', uiText('Open project', 'Project openen')],
    ['Project details', uiText('Project details', 'Projectgegevens')],
    ['New', uiText('New', 'Nieuw')],
    ['New from template', uiText('New from template', 'Nieuw vanuit sjabloon')],
    ['Import', uiText('Import', 'Importeren')],
    ['Import RoomPlan-scan', uiText('Import RoomPlan-scan', 'RoomPlan-scan importeren')],
    ['Import old plan from PDF', uiText('Import old plan from PDF', 'Oud plan uit PDF importeren')],
    ['Upload project', uiText('Upload project', 'Project uploaden')],
    ['Import drawing JSON', uiText('Import drawing JSON', 'Tekening uit JSON importeren')],
    ['Export & share', uiText('Export & share', 'Exporteren en delen')],
    ['Download project', uiText('Download project', 'Project downloaden')],
    ['Export PDF', uiText('Export PDF', 'PDF exporteren')],
    ['Export JSON', uiText('Export JSON', 'JSON exporteren')],
    ['Print drawing', uiText('Print drawing', 'Tekening afdrukken')],
    ['Export BOM', uiText('Export BOM', 'Materiaallijst exporteren')],
    ['Share project', uiText('Share project', 'Project delen')],
    ['Create project', uiText('Create project', 'Project aanmaken')],
  ])

  static styles = [styles, menuStyle]

  @query('custom-dropdown') accessor dropdown!: CustomDropdown

  #openMenu(kind: 'file' | 'draw' | 'catalog' | 'more', target: HTMLElement) {
    const { left, bottom } = target.getBoundingClientRect()
    this.dropdown.style.position = 'fixed'
    this.dropdown.style.left = `${Math.max(8, Math.min(left, window.innerWidth - 328))}px`
    this.dropdown.style.top = `${bottom}px`
    this.dropdown.style.zIndex = String(this.#menuZIndex)
    if (kind === 'file') {
      this.#expandedFileGroup = ''
      render(this._fileDropDownTemplate(), this.dropdown)
    } else if (kind === 'draw') {
      render(this._drawDropDownTemplate(), this.dropdown)
    } else if (kind === 'catalog') {
      render(this._actionMenuTemplate(this.actions.catalog), this.dropdown)
    } else {
      render(this._actionMenuTemplate(this.actions.more), this.dropdown)
    }

    this.dropdown.open = true
    this.lastAction = kind
  }

  #handleMenuAction(action: string) {
    switch (action) {
      case 'create-heating-plan':
        void cadleShell.createUnderfloorHeatingPlan()
        break
      case 'import-pdf':
        importPlan()
        break
      case 'new-from-template':
        cadleShell.openTemplateLibrary()
        break
      case 'import-custom-symbol':
        cadleShell.openCustomSymbolImport()
        break
      case 'manage-catalog':
        cadleShell.openCatalogEditor()
        break
      case 'validate-bindings':
        cadleShell.validateBindingsForOneWire()
        break
      case 'auto-name-electrical':
        cadleShell.autoNameElectricalCircuits()
        break
      case 'export-bom':
        cadleShell.generateBOM()
        break
      case 'export-json':
      case 'keepit-electrical':
      case 'water-plan':
      case 'export-pdf':
      case 'print-svg':
      case 'import-json':
        pubsub.publish('editor.controls.command', { action })
        break
      case 'import-roomplan':
        pubsub.publish('editor.controls.command', { action: 'import-json' })
        break
      case 'generate-one-wire':
        cadleShell.generateAutoOneWireSchema()
        break
      case 'describe-one-wire':
        cadleShell.openOneWirePromptDialog()
        break
      case 'upload':
        upload()
        break
      case 'download':
        download()
        break
      case 'share':
        share()
        break
      case 'edit-project-details':
        cadleShell.openProjectDetailsDialog()
        break
      case 'edit-circuit-schedule':
        cadleShell.openCircuitScheduleDialog()
        break
      case 'toggle-history-panel':
        cadleShell.toggleHistoryPanel()
        break
      case 'open-onewire-training-data':
        cadleShell.openOneWireTrainingData()
        break
      case 'draw-paper-a4-portrait':
        pubsub.publish('editor.controls.command', { paper: 'a4-portrait' })
        break
      case 'draw-paper-a4-landscape':
        pubsub.publish('editor.controls.command', { paper: 'a4-landscape' })
        break
      case 'draw-paper-a3-portrait':
        pubsub.publish('editor.controls.command', { paper: 'a3-portrait' })
        break
      case 'draw-paper-a3-landscape':
        pubsub.publish('editor.controls.command', { paper: 'a3-landscape' })
        break
      case 'draw-margin-inc':
        pubsub.publish('editor.controls.command', { action: 'margin-inc' })
        break
      case 'draw-margin-dec':
        pubsub.publish('editor.controls.command', { action: 'margin-dec' })
        break
      case 'draw-onewire-compose-breaker':
        pubsub.publish('editor.controls.command', { onewireCompose: 'breaker' })
        break
      case 'draw-onewire-compose-switch':
        pubsub.publish('editor.controls.command', { onewireCompose: 'switch' })
        break
      case 'draw-onewire-compose-kamrail':
        pubsub.publish('editor.controls.command', { onewireCompose: 'kamrail' })
        break
      case 'draw-onewire-compose-load':
        pubsub.publish('editor.controls.command', { onewireCompose: 'load' })
        break
      case 'draw-clear':
        pubsub.publish('editor.controls.command', { action: 'clear' })
        break
      case 'create':
        location.hash = '#!/create-project'
        break
      case 'showShortcuts':
        cadleShell.showShortcuts.call(this)
        break
      case 'open':
        location.hash = '#!/projects'
        break
      default:
        break
    }
  }

  #toggleMenu = (event: Event) => {
    const target = event.currentTarget as HTMLElement | null
    const action = target?.getAttribute('data-action') as 'file' | 'draw' | 'catalog' | 'more' | null
    if (!target || !action) return
    if (this.dropdown.open && this.lastAction === action) {
      this.dropdown.open = false
      this.lastAction = ''
      return
    }

    this.#openMenu(action, target)
  }

  #onMenuItemClick = (event: Event) => {
    event.stopPropagation()
    const target = event.currentTarget as HTMLElement | null
    const action = target?.getAttribute('data-action')
    if (!action) return
    this.#handleMenuAction(action)
    this.dropdown.open = false
    this.lastAction = ''
  }

  #onFileGroupClick = (event: Event) => {
    event.stopPropagation()
    const target = event.currentTarget as HTMLElement | null
    const group = target?.dataset.group as ProjectMenuGroupId | undefined
    if (!group) return
    this.#expandedFileGroup = this.#expandedFileGroup === group ? '' : group
    render(this._fileDropDownTemplate(), this.dropdown)
  }

  #fileGroupIcon(group: ProjectMenuGroupId) {
    switch (group) {
      case 'new':
        return html`<custom-icon
          slot="start"
          icon="create_new_folder"></custom-icon>`
      case 'import':
        return html`<custom-icon
          slot="start"
          icon="upload_file"></custom-icon>`
      case 'export':
        return html`<custom-icon
          slot="start"
          icon="download"></custom-icon>`
    }
  }

  _fileDropDownTemplate() {
    return html`
      <custom-menu class="file-menu">
        ${map(
          PROJECT_MENU_PRIMARY_ACTIONS,
          (action) => html`
            <custom-list-item
              class="primary-menu-item"
              title=${this.#menuLabels.get(action.title) ?? action.title}
              data-action=${action.action}
              @click=${this.#onMenuItemClick}
              tabindex="0">
              <custom-icon
                slot="start"
                .icon=${action.icon}></custom-icon>
              <span>${this.#menuLabels.get(action.title) ?? action.title}</span>
            </custom-list-item>
          `
        )}
        ${PROJECT_MENU_GROUPS.map((group) => {
          const expanded = this.#expandedFileGroup === group.id
          return html`
            <custom-list-item
              class="submenu-toggle"
              title=${this.#menuLabels.get(group.title) ?? group.title}
              data-group=${group.id}
              role="menuitem"
              aria-expanded=${String(expanded)}
              @click=${this.#onFileGroupClick}
              tabindex="0">
              ${this.#fileGroupIcon(group.id)}
              <span>${this.#menuLabels.get(group.title) ?? group.title}</span>
              <span
                slot="end"
                class="submenu-chevron ${expanded ? 'expanded' : ''}"
                aria-hidden="true"
                >›</span
              >
            </custom-list-item>
            ${expanded
              ? group.items.map(
                  (action) => html`
                    <custom-list-item
                      class="submenu-item"
                      title=${this.#menuLabels.get(action.title) ?? action.title}
                      data-action=${action.action}
                      @click=${this.#onMenuItemClick}
                      tabindex="0">
                      <custom-icon
                        slot="start"
                        .icon=${action.icon}></custom-icon>
                      <span>${this.#menuLabels.get(action.title) ?? action.title}</span>
                    </custom-list-item>
                  `
                )
              : ''}
          `
        })}
      </custom-menu>
    `
  }

  _actionMenuTemplate(actions: Array<{ title: string; action: string; icon: string }>) {
    return html`
      <custom-menu>
        ${map(
          actions,
          (action, i) => html`
            <custom-list-item
              title=${this.#menuLabels.get(action.title) ?? action.title}
              data-action=${action.action}
              @click=${this.#onMenuItemClick}
              tabindex=${i + 1}>
              <custom-icon
                slot="start"
                .icon=${action.icon}></custom-icon>
              <span>${this.#menuLabels.get(action.title) ?? action.title}</span>
            </custom-list-item>
          `
        )}
      </custom-menu>
    `
  }

  _drawDropDownTemplate() {
    const groups = [
      {
        label: uiText('Paper', 'Papier'),
        items: this.actions.draw.filter(
          (entry) => entry.action.startsWith('draw-paper') || entry.action.startsWith('draw-margin')
        )
      },
      {
        label: uiText('Drawing', 'Tekening'),
        items: this.actions.draw.filter((entry) => entry.action === 'draw-clear')
      }
    ]
    let tabindex = 1
    return html`
      <custom-menu class="draw-menu">
        ${groups.map(
          (group) => html`
            <div class="menu-group-label">${group.label}</div>
            ${map(
              group.items,
              (action) => html`
                <custom-list-item
                  title=${this.#menuLabels.get(action.title) ?? action.title}
                  data-action=${action.action}
                  @click=${this.#onMenuItemClick}
                  tabindex=${tabindex++}>
                  <custom-icon
                    slot="start"
                    .icon=${action.icon}></custom-icon>
                  <span>${this.#menuLabels.get(action.title) ?? action.title}</span>
                </custom-list-item>
              `
            )}
          `
        )}
      </custom-menu>
    `
  }

  render() {
    return html`
      <nav
        class="menu-actions"
        aria-label="${uiText('Project menus', 'Projectmenu’s')}">
        <button
          type="button"
          title="${uiText('File', 'Bestand')}"
          aria-label="${uiText('File', 'Bestand')}"
          data-action="file"
          @click=${this.#toggleMenu}>
          <custom-icon icon="folder_open"></custom-icon>
        </button>
        <button
          type="button"
          title="${uiText('Drawing settings', 'Tekeninstellingen')}"
          aria-label="${uiText('Drawing settings', 'Tekeninstellingen')}"
          data-action="draw"
          @click=${this.#toggleMenu}>
          <custom-icon icon="draw"></custom-icon>
        </button>
        <button
          type="button"
          title="${uiText('Catalog', 'Catalogus')}"
          aria-label="${uiText('Catalog', 'Catalogus')}"
          data-action="catalog"
          @click=${this.#toggleMenu}>
          <custom-icon icon="format_shapes"></custom-icon>
        </button>
        <button
          type="button"
          title="${uiText('More', 'Meer')}"
          aria-label="${uiText('More', 'Meer')}"
          data-action="more"
          @click=${this.#toggleMenu}>
          <custom-icon icon="more_vert"></custom-icon>
        </button>
      </nav>
      <custom-dropdown>
        <custom-elevation level="1"></custom-elevation>
      </custom-dropdown>
    `
  }
}
