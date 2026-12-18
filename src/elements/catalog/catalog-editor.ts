import settingsStyle from '../modals/settings-style.css' with { type: 'css' }
import { uiText } from '../../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './catalog-editor.css' with { type: 'css' }
import type { Catalog } from '../../types.js'
import {
  createCustomCatalogCategory,
  createCustomCatalogFolder,
  deleteCustomCatalogCategory,
  deleteCustomCatalogFolder,
  ensureCustomCatalogLoaded,
  getStoredCustomCategories,
  getStoredCustomFolders,
  renameCustomCatalogCategory,
  renameCustomCatalogFolder,
  type CustomCatalogCategory
} from '../../catalog/custom-symbols.js'
import {
  ensureCatalogSymbolOverridesLoaded,
  getStoredCatalogSymbolOverrides,
  setStoredCatalogSymbolOverride,
  type CatalogSymbolOverride
} from '../../catalog/symbol-overrides.js'

const symbolKey = (symbol: Catalog[number]['symbols'][number]) => symbol.path

@customElement('catalog-editor')
export class CatalogEditor extends LiteElement {
  @property({ type: Boolean, reflect: true }) accessor open = false
  @property({ attribute: false }) accessor catalog: Catalog = []
  @property({ type: String }) private accessor _selectedFolder = ''
  @property({ type: String }) private accessor _selectedCategoryKey = ''
  @property({ type: String }) private accessor _symbolQuery = ''
  @property({ type: Array }) private accessor _folders: string[] = []
  @property({ type: Array }) private accessor _categories: CustomCatalogCategory[] = []
  @property({ type: Array }) private accessor _overrides: CatalogSymbolOverride[] = []

  static styles = [styles, settingsStyle]

  async firstRender() {
    await Promise.all([ensureCustomCatalogLoaded(), ensureCatalogSymbolOverridesLoaded()])
    this.#refreshState()
  }

  #categoryKey = (category: CustomCatalogCategory) => `${category.folder ?? ''}::${category.name}`

  #parseCategoryKey = (key: string) => {
    const [folder, ...rest] = key.split('::')
    return {
      folder: folder || undefined,
      name: rest.join('::')
    }
  }

  #refreshState() {
    this._folders = getStoredCustomFolders()
    this._categories = getStoredCustomCategories().sort((left, right) => {
      const leftFolder = left.folder ?? ''
      const rightFolder = right.folder ?? ''
      if (leftFolder !== rightFolder) return leftFolder.localeCompare(rightFolder)
      return left.name.localeCompare(right.name)
    })
    this._overrides = getStoredCatalogSymbolOverrides()

    if (this._selectedFolder && !this._folders.includes(this._selectedFolder)) this._selectedFolder = ''
    if (this._selectedCategoryKey) {
      const selectedExists = this._categories.some(
        (category) => this.#categoryKey(category) === this._selectedCategoryKey
      )
      if (!selectedExists) this._selectedCategoryKey = ''
    }
  }

  #dispatchUpdated() {
    this.#refreshState()
    this.dispatchEvent(new CustomEvent('catalog-editor-updated', { bubbles: true, composed: true }))
  }

  #close = () => {
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }))
  }

  #createFolder = async () => {
    const values = await globalThis.cadleShell.requestInput({
      title: uiText('Create catalog folder', 'Catalogusmap maken'),
      submitLabel: uiText('Create folder', 'Map maken'),
      fields: [{ name: 'name', label: uiText('Folder name', 'Mapnaam'), value: this._selectedFolder, required: true }]
    })
    const name = values?.name
    if (!name) return
    await createCustomCatalogFolder(name)
    this._selectedFolder = name
    this.#dispatchUpdated()
  }

  #renameFolder = async () => {
    if (!this._selectedFolder) return
    const values = await globalThis.cadleShell.requestInput({
      title: uiText('Rename catalog folder', 'Catalogusmap hernoemen'),
      submitLabel: uiText('Rename folder', 'Map hernoemen'),
      fields: [{ name: 'name', label: uiText('Folder name', 'Mapnaam'), value: this._selectedFolder, required: true }]
    })
    const nextName = values?.name
    if (!nextName || nextName === this._selectedFolder) return
    await renameCustomCatalogFolder(this._selectedFolder, nextName)
    this._selectedFolder = nextName
    this.#dispatchUpdated()
  }

  #deleteFolder = async () => {
    if (!this._selectedFolder) return
    const accepted = globalThis.confirm(
      uiText(`Delete folder "${this._selectedFolder}"? Categories and symbols will move to the root catalog.`, `Map "${this._selectedFolder}" verwijderen? Categorieën en symbolen gaan naar de hoofdmap.`)
    )
    if (!accepted) return
    await deleteCustomCatalogFolder(this._selectedFolder)
    this._selectedFolder = ''
    this.#dispatchUpdated()
  }

  #createCategory = async () => {
    const values = await globalThis.cadleShell.requestInput({
      title: uiText('Create symbol category', 'Symboolcategorie maken'),
      submitLabel: uiText('Create category', 'Categorie maken'),
      fields: [{ name: 'name', label: uiText('Category name', 'Categorienaam'), required: true }]
    })
    const name = values?.name
    if (!name) return
    await createCustomCatalogCategory(name, this._selectedFolder || undefined)
    this._selectedCategoryKey = `${this._selectedFolder || ''}::${name}`
    this.#dispatchUpdated()
  }

  #renameCategory = async () => {
    if (!this._selectedCategoryKey) return
    const category = this.#parseCategoryKey(this._selectedCategoryKey)
    if (!category.name) return
    const values = await globalThis.cadleShell.requestInput({
      title: uiText('Rename symbol category', 'Symboolcategorie hernoemen'),
      submitLabel: uiText('Rename category', 'Categorie hernoemen'),
      fields: [{ name: 'name', label: uiText('Category name', 'Categorienaam'), value: category.name, required: true }]
    })
    const nextName = values?.name
    if (!nextName || nextName === category.name) return
    await renameCustomCatalogCategory(category.name, nextName, category.folder)
    this._selectedCategoryKey = `${category.folder ?? ''}::${nextName}`
    this.#dispatchUpdated()
  }

  #deleteCategory = async () => {
    if (!this._selectedCategoryKey) return
    const category = this.#parseCategoryKey(this._selectedCategoryKey)
    if (!category.name) return
    const accepted = globalThis.confirm(uiText(`Delete category "${category.name}"? Symbols in it will move to "My Symbols".`, `Categorie "${category.name}" verwijderen? De symbolen gaan naar "My Symbols".`))
    if (!accepted) return
    await deleteCustomCatalogCategory(category.name, category.folder)
    this._selectedCategoryKey = ''
    this.#dispatchUpdated()
  }

  #overrideFor(path: string) {
    return this._overrides.find((override) => override.path === path)
  }

  #allSymbols() {
    return this.catalog.flatMap((section) =>
      section.symbols.map((symbol) => ({
        section,
        symbol,
        key: symbolKey(symbol)
      }))
    )
  }

  #filteredSymbols() {
    const query = this._symbolQuery.trim().toLowerCase()
    const seen = new Set<string>()
    return this.#allSymbols().filter((entry) => {
      if (seen.has(entry.key)) return false
      seen.add(entry.key)
      if (!query) return true
      const override = this.#overrideFor(entry.key)
      const haystack =
        `${entry.section.folder ?? ''} ${entry.section.category} ${entry.symbol.name} ${override?.name ?? ''} ${entry.symbol.path}`.toLowerCase()
      return haystack.includes(query)
    })
  }

  #setSymbolName = async (path: string, baseName: string, value: string) => {
    const override = this.#overrideFor(path)
    const name = value.trim()
    await setStoredCatalogSymbolOverride(path, {
      name: name && name !== baseName ? name : undefined,
      disabled: override?.disabled
    })
    this.#dispatchUpdated()
  }

  #setSymbolDisabled = async (path: string, disabled: boolean) => {
    const override = this.#overrideFor(path)
    await setStoredCatalogSymbolOverride(path, {
      name: override?.name,
      disabled
    })
    this.#dispatchUpdated()
  }

  render() {
    if (!this.open) return html``
    const filteredSymbols = this.#filteredSymbols()
    return html`
      <div
        class="panel"
        @click=${(event: Event) => event.stopPropagation()}>
        <header class="header">
          <div>
            <h2>${uiText('Catalog editor', 'Catalogus bewerken')}</h2>
            <p>${uiText('Manage custom folders and categories, rename symbols, or hide symbols from the drawer.', 'Beheer eigen mappen en categorieën, hernoem symbolen of verberg ze in de zijbalk.')}</p>
          </div>
          <button
            type="button"
            class="close-button"
            @click=${this.#close}>
            ${uiText('Close', 'Sluiten')}
          </button>
        </header>
        <div class="content">
          <section class="structure">
            <div class="group">
              <h3 class="group-title">${uiText('Folders', 'Mappen')}</h3>
              <label>
                ${uiText('Folder', 'Map')}
                <select
                  .value=${this._selectedFolder}
                  @change=${(event: Event) => {
                    this._selectedFolder = (event.currentTarget as HTMLSelectElement).value
                  }}>
                  <option value="">${uiText('Root', 'Hoofdmap')}</option>
                  ${this._folders.map((folder) => html`<option value=${folder}>${folder}</option>`)}
                </select>
              </label>
              <div class="editor-row">
                <button
                  type="button"
                  @click=${this.#createFolder}>
                  ${uiText('New folder', 'Nieuwe map')}
                </button>
                <button
                  type="button"
                  @click=${this.#renameFolder}
                  ?disabled=${!this._selectedFolder}>
                  ${uiText('Rename', 'Hernoemen')}
                </button>
              </div>
              <button
                type="button"
                @click=${this.#deleteFolder}
                ?disabled=${!this._selectedFolder}>
                ${uiText('Delete selected folder', 'Geselecteerde map verwijderen')}
              </button>
            </div>
            <div class="group">
              <h3 class="group-title">${uiText('Categories', 'Categorieën')}</h3>
              <label>
                ${uiText('Category', 'Categorie')}
                <select
                  .value=${this._selectedCategoryKey}
                  @change=${(event: Event) => {
                    this._selectedCategoryKey = (event.currentTarget as HTMLSelectElement).value
                  }}>
                  <option value="">${uiText('Select category', 'Kies een categorie')}</option>
                  ${this._categories.map((category) => {
                    const key = this.#categoryKey(category)
                    const label = category.folder ? `${category.folder} / ${category.name}` : category.name
                    return html`<option value=${key}>${label}</option>`
                  })}
                </select>
              </label>
              <div class="editor-row">
                <button
                  type="button"
                  @click=${this.#createCategory}>
                  ${uiText('New category', 'Nieuwe categorie')}
                </button>
                <button
                  type="button"
                  @click=${this.#renameCategory}
                  ?disabled=${!this._selectedCategoryKey}>
                  ${uiText('Rename', 'Hernoemen')}
                </button>
              </div>
              <button
                type="button"
                @click=${this.#deleteCategory}
                ?disabled=${!this._selectedCategoryKey}>
                ${uiText('Delete selected category', 'Geselecteerde categorie verwijderen')}
              </button>
            </div>
          </section>
          <section class="symbols">
            <div class="symbol-toolbar">
              <label>
                ${uiText('Search symbols', 'Symbolen zoeken')}
                <input
                  type="search"
                  .value=${this._symbolQuery}
                  @input=${(event: Event) => {
                    this._symbolQuery = (event.currentTarget as HTMLInputElement).value
                  }} />
              </label>
              <h3 class="symbols-title">${filteredSymbols.length} ${uiText('symbols', 'symbolen')}</h3>
            </div>
            <div class="symbol-list">
              ${filteredSymbols.length
                ? filteredSymbols.map(({ section, symbol, key }) => {
                    const override = this.#overrideFor(key)
                    const disabled = override?.disabled === true
                    return html`
                      <article
                        class="symbol-row"
                        aria-disabled=${disabled ? 'true' : 'false'}>
                        <div class="preview">
                          <img
                            src=${symbol.path}
                            alt="" />
                        </div>
                        <div class="symbol-main">
                          <div class="symbol-name">${override?.name ?? symbol.name}</div>
                          <div class="symbol-meta">
                            ${section.folder ? `${section.folder} / ` : ''}${section.category}
                          </div>
                          <label>
                            ${uiText('Drawer name', 'Naam in zijbalk')}
                            <input
                              type="text"
                              .value=${override?.name ?? symbol.name}
                              @change=${(event: Event) => {
                                void this.#setSymbolName(
                                  key,
                                  symbol.name,
                                  (event.currentTarget as HTMLInputElement).value
                                )
                              }} />
                          </label>
                        </div>
                        <div class="symbol-actions">
                          <label class="checkbox-label">
                            <input
                              type="checkbox"
                              .checked=${disabled}
                              @change=${(event: Event) => {
                                void this.#setSymbolDisabled(key, (event.currentTarget as HTMLInputElement).checked)
                              }} />
                            ${uiText('Hidden', 'Verborgen')}
                          </label>
                        </div>
                      </article>
                    `
                  })
                : html`<p class="empty">${uiText('No symbols match the current search.', 'Geen symbolen gevonden.')}</p>`}
            </div>
          </section>
        </div>
      </div>
    `
  }
}
