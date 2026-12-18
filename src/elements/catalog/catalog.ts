import { uiText } from '../../preferences/language.js'
import { LiteElement, html, customElement, property, repeat } from '@vandeurenglenn/lite'
import styles from './styles/catalog.css' with { type: 'css' }
import './category.js'
import './catalog-editor.js'
import '@vandeurenglenn/lite-elements/icon.js'
import type { Catalog } from '../../types.js'
import {
  ensureCustomCatalogLoaded,
  moveCustomCatalogCategory,
  moveCustomCatalogSymbol
} from '../../catalog/custom-symbols.js'
import { applyCatalogSymbolOverrides, ensureCatalogSymbolOverridesLoaded } from '../../catalog/symbol-overrides.js'
import pubsub from '../../pubsub.js'
import './../search.js'

const RECENT_SYMBOLS_KEY = 'cadle.catalog.recentSymbols'
const MAX_RECENT_SYMBOLS = 10

// Keep storage keys and symbol paths stable when localising the library.
const categoryLabels = new Map([
  ['Recent symbols', 'Recent gebruikt'],
  ['Consumption appliances', 'Verbruikstoestellen'],
  ['Data and communication', 'Data en communicatie'],
  ['Electrical devices', 'Elektrische toestellen'],
  ['Floor plan', 'Grondplan'],
  ['General', 'Algemeen'],
  ['One-wire', 'Eendraadschema'],
  ['Photovoltaic devices (≠AREI)', 'Zonne-energie (≠AREI)'],
  ['Protection devices', 'Beveiligingen'],
  ['Socket outlets', 'Stopcontacten'],
  ['Switches', 'Schakelaars'],
  ['Wires', 'Leidingen']
])
const categoryLabel = (key: string) => uiText(key, categoryLabels.get(key) ?? key)

type CatalogSymbol = Catalog[number]['symbols'][number]
type CatalogSection = Catalog[number]

type FolderGroup = {
  folder: string
  sections: CatalogSection[]
}

type RecentSymbolEntry = {
  category: string
  folder?: string
  symbol: CatalogSymbol
}

const uniqueRecentSymbols = (entries: RecentSymbolEntry[]): RecentSymbolEntry[] => {
  const seen = new Set<string>()
  return entries.filter(({ symbol }) => {
    if (seen.has(symbol.path)) return false
    seen.add(symbol.path)
    return true
  }).slice(0, MAX_RECENT_SYMBOLS)
}

declare global {
  interface HTMLElementTagNameMap {
    'catalog-element': CatalogElement
  }
}
@customElement('catalog-element')
export class CatalogElement extends LiteElement {
  @property({ attribute: false, consumes: 'catalog' })
  accessor catalog: Catalog = []

  @property({ type: Boolean, attribute: 'browse-mode' })
  accessor browseMode = false

  @property()
  private accessor _searchQuery = ''

  @property({ type: Array })
  private accessor _recentSymbols: RecentSymbolEntry[] = []

  @property({ type: Boolean })
  private accessor _editorOpen = false

  @property({ type: String })
  private accessor _browsedCategoryKey = ''

  static styles = [styles]

  connectedCallback() {
    super.connectedCallback()
    pubsub.subscribe('catalog.open-editor', this.#openEditor)
  }

  async firstRender() {
    await Promise.all([ensureCustomCatalogLoaded(), ensureCatalogSymbolOverridesLoaded()])
    this._recentSymbols = this.#readRecentSymbols()
    this.#writeRecentSymbols()
    this.addListener('dragover', this.#dragover)
    this.addListener('dragleave', () => this.removeAttribute('show-drop'))
    this.addListener('drop', this.#drop)
    this.addListener('catalog-move-request', this.#onCatalogMoveRequest as EventListener)
    this.addListener('catalog-symbol-picked', this.#onSymbolPicked as EventListener)
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    pubsub.unsubscribe('catalog.open-editor', this.#openEditor)
  }

  #readRecentSymbols(): RecentSymbolEntry[] {
    try {
      const raw = localStorage.getItem(RECENT_SYMBOLS_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return []
      return uniqueRecentSymbols(parsed
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return null
          const candidate = entry as Record<string, unknown>
          const category = typeof candidate.category === 'string' ? candidate.category : ''
          const symbolCandidate = candidate.symbol as CatalogSymbol | undefined
          const name = typeof symbolCandidate?.name === 'string' ? symbolCandidate.name : ''
          const path = typeof symbolCandidate?.path === 'string' ? symbolCandidate.path : ''
          if (!category || !name || !path) return null
          return {
            category,
            folder: typeof candidate.folder === 'string' ? candidate.folder : undefined,
            symbol: {
              kind: typeof symbolCandidate.kind === 'string' ? symbolCandidate.kind : category,
              name,
              path,
              folder: typeof symbolCandidate.folder === 'string' ? symbolCandidate.folder : undefined,
              metadata:
                symbolCandidate.metadata && typeof symbolCandidate.metadata === 'object'
                  ? symbolCandidate.metadata
                  : undefined
            }
          } as RecentSymbolEntry
        })
        .filter((entry): entry is RecentSymbolEntry => Boolean(entry)))
    } catch {
      return []
    }
  }

  #writeRecentSymbols() {
    try {
      localStorage.setItem(RECENT_SYMBOLS_KEY, JSON.stringify(this._recentSymbols))
    } catch {
      // Recent symbols remain usable when browser storage is unavailable.
    }
  }

  #rememberRecentSymbol(entry: RecentSymbolEntry) {
    const previous = this._recentSymbols.find((item) => item.symbol.path === entry.symbol.path)
    if (entry.category === 'Recent symbols' && previous) {
      entry = { ...entry, category: previous.category, folder: previous.folder }
    }
    this._recentSymbols = uniqueRecentSymbols([entry, ...this._recentSymbols])
    this.#writeRecentSymbols()
  }

  #onSymbolPicked = (event: CustomEvent) => {
    const detail = event.detail as { category?: string; folder?: string; symbol?: CatalogSymbol } | undefined
    if (!detail?.symbol || !detail?.category) return
    const symbol = detail.symbol
    if (!symbol.name || !symbol.path) return
    this.#rememberRecentSymbol({
      category: detail.category,
      folder: detail.folder,
      symbol
    })
  }

  #dispatchCatalogUpdated = () => {
    this.dispatchEvent(
      new CustomEvent('catalog-structure-updated', {
        bubbles: true,
        composed: true
      })
    )
  }

  #catalogTemplate(catalog: Catalog) {
    const { rootSections, folderGroups } = this.#groupedCatalog(catalog)
    const searchActive = Boolean(this._searchQuery)
    return [
      repeat(rootSections, (item) => this.#categoryKey(item), (item) => this.#renderCatalogSection(item)),
      repeat(folderGroups, (group) => group.folder,
        (group) => html`
          <catalog-category
            .category=${group.folder}
            .symbols=${[]}
            .searchActive=${searchActive}
            .matchCount=${group.sections.reduce((count, section) => count + section.symbols.length, 0)}
            .open=${searchActive}
            .openedOnce=${searchActive}
            .hideFolderChip=${true}
            .draggableCategory=${false}
            .acceptDrops=${false}
            .childrenOnly=${true}>
            ${repeat(group.sections, (section) => this.#categoryKey(section), (section) => this.#renderCatalogSection(section, true))}
          </catalog-category>
        `
      )
    ]
  }

  #renderCatalogSection(item: CatalogSection, hideFolderChip = false) {
    return html`
      <catalog-category
        .folder=${item.folder}
        .category=${item.category}
        .label=${categoryLabel(item.category)}
        .symbols=${item.symbols}
        .searchActive=${Boolean(this._searchQuery)}
        .matchCount=${item.symbols.length}
        .hideFolderChip=${hideFolderChip}></catalog-category>
    `
  }

  #groupedCatalog(catalog: Catalog): { rootSections: CatalogSection[]; folderGroups: FolderGroup[] } {
    const rootSections: CatalogSection[] = []
    const folderMap = new Map<string, CatalogSection[]>()

    for (const section of catalog) {
      const folder = section.folder?.trim()
      if (!folder) {
        rootSections.push(section)
        continue
      }

      const bucket = folderMap.get(folder) ?? []
      bucket.push(section)
      folderMap.set(folder, bucket)
    }

    const folderGroups: FolderGroup[] = [...folderMap.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([folder, sections]) => ({
        folder,
        sections: sections.sort((left, right) => left.category.localeCompare(right.category))
      }))

    return {
      rootSections,
      folderGroups
    }
  }

  #filterCatalog(catalog: Catalog) {
    const query = this._searchQuery.trim().toLowerCase()
    if (!query) return catalog
    return catalog
      .map((item) => {
        const categoryMatch = [item.category, categoryLabels.get(item.category) ?? ''].some(name => name.toLowerCase().includes(query))
        const symbols = categoryMatch
          ? item.symbols
          : item.symbols.filter((symbol) => {
              const haystack =
                `${item.folder ?? ''} ${symbol.folder ?? ''} ${symbol.name} ${symbol.path} ${JSON.stringify(symbol.metadata ?? {})}`.toLowerCase()
              return haystack.includes(query)
            })
        return {
          ...item,
          symbols
        }
      })
      .filter((item) => item.symbols.length > 0)
  }

  #categoryKey(section: CatalogSection) {
    return `${section.folder ?? ''}::${section.category}`
  }

  #openBrowseCategory = (event: Event) => {
    this._browsedCategoryKey = (event.currentTarget as HTMLElement).dataset.categoryKey ?? ''
  }

  #closeBrowseCategory = () => {
    this._browsedCategoryKey = ''
  }

  #renderSymbolGrid(sections: CatalogSection[]) {
    return html`
      <div class="browse-symbol-grid">
        <catalog-symbol-list .sections=${sections}></catalog-symbol-list>
      </div>
    `
  }

  #renderBrowseCatalog(browseSections: Catalog, filtered: Catalog, recent: CatalogSymbol[]) {
    if (this._searchQuery) return this.#renderSymbolGrid(filtered)

    const activeSection = browseSections.find(
      (section) => this.#categoryKey(section) === this._browsedCategoryKey
    )
    if (activeSection) {
      return html`
        <div class="browse-header">
          <button
            class="browse-back"
            type="button"
            @click=${this.#closeBrowseCategory}>
            <span aria-hidden="true">&larr;</span>
            ${uiText('Back', 'Terug')}
          </button>
          <div>
            <strong>${categoryLabel(activeSection.category)}</strong>
            <span>${activeSection.symbols.length} ${uiText('symbols', 'symbolen')}</span>
          </div>
        </div>
        ${this.#renderSymbolGrid([activeSection])}
      `
    }

    return html`
      ${recent.length > 0
        ? html`
            <section class="browse-recent">
              <div class="browse-section-title">
                <strong>${uiText('Recent symbols', 'Recent gebruikt')}</strong>
                <span>${recent.length}</span>
              </div>
              ${this.#renderSymbolGrid([{ category: 'Recent symbols', symbols: recent }])}
            </section>
          `
        : ''}
      <div class="browse-categories">
        ${repeat(browseSections, (section) => this.#categoryKey(section),
          (section) => html`
            <button
              class="browse-category"
              type="button"
              data-category-key=${this.#categoryKey(section)}
              @click=${this.#openBrowseCategory}>
              <span class="browse-category-copy">
                <strong>${categoryLabel(section.category)}</strong>
                ${section.folder ? html`<span>${section.folder}</span>` : ''}
              </span>
              <span class="browse-category-count">${section.symbols.length}</span>
              <custom-icon icon="tree_closed"></custom-icon>
            </button>
          `
        )}
      </div>
    `
  }

  get #filteredRecentSymbols() {
    const query = this._searchQuery.trim().toLowerCase()
    const recentEntries = query
      ? this._recentSymbols.filter((entry) => {
          const haystack =
            `${entry.category} ${entry.folder ?? ''} ${entry.symbol.name} ${entry.symbol.path}`.toLowerCase()
          return haystack.includes(query)
        })
      : this._recentSymbols
    const [recentSection] = applyCatalogSymbolOverrides([
      {
        category: 'Recent symbols',
        symbols: recentEntries.map((entry) => ({
          ...entry.symbol,
          folder: entry.folder ?? entry.symbol.folder
        }))
      }
    ])
    return recentSection?.symbols ?? []
  }

  #dragover = (event) => {
    event.preventDefault()
    this.setAttribute('show-drop', '')
  }

  #drop = (event) => {
    event.preventDefault()
    this.removeAttribute('show-drop')

    const payload = event.dataTransfer?.getData('application/x-cadle-catalog-dnd')
    if (!payload) return
    try {
      const source = JSON.parse(payload) as Record<string, string>
      if (source.kind === 'category' && source.category) {
        void moveCustomCatalogCategory(source.category, source.fromFolder, undefined).then(() => {
          this.#dispatchCatalogUpdated()
        })
      }
    } catch {
      // Ignore malformed drag payloads.
    }
  }

  #onCatalogMoveRequest = async (event: CustomEvent) => {
    const detail = event.detail as {
      source?: Record<string, string>
      target?: { category?: string; folder?: string }
    }
    const source = detail?.source
    const target = detail?.target
    if (!source || !target?.category) return

    if (source.kind === 'category' && source.category) {
      if (source.category === target.category && (source.fromFolder ?? '') === (target.folder ?? '')) return
      await moveCustomCatalogCategory(source.category, source.fromFolder, target.folder)
      this.#dispatchCatalogUpdated()
      return
    }

    if (source.kind === 'symbol' && source.name && source.path && source.fromCategory) {
      await moveCustomCatalogSymbol(
        source.name,
        source.path,
        source.fromCategory,
        source.fromFolder,
        target.category,
        target.folder
      )
      this.#dispatchCatalogUpdated()
    }
  }

  #openEditor = () => {
    this._editorOpen = true
  }

  #closeEditor = () => {
    this._editorOpen = false
  }

  #onEditorUpdated = () => {
    this.#dispatchCatalogUpdated()
    this.requestRender()
  }

  #search = (event: CustomEvent) => {
    this._searchQuery = String(event.detail ?? '')
  }

  render() {
    const visible = applyCatalogSymbolOverrides(this.catalog ?? [])
    const filtered = this.#filterCatalog(visible)
    const recent = this.#filteredRecentSymbols
    const browseSections = visible.filter((section) => section.symbols.length > 0)
    const categoryCount = this.browseMode ? browseSections.length : visible.length
    const symbolCount = visible.reduce((count, section) => count + section.symbols.length, 0)
    const resultCount = filtered.reduce((count, section) => count + section.symbols.length, 0)
    return html`
      <div class="catalog-tools">
        <div class="catalog-header-row">
          <strong>${uiText('Library', 'Bibliotheek')}</strong>
          <span title="${categoryCount} ${uiText('categories', 'categorieën')}">${symbolCount} ${uiText('symbols', 'symbolen')}</span>
        </div>
        <search-element
          @search=${this.#search}
          name="search_catalog"
          placeholder="${uiText('Search symbols', 'Zoek een symbool')}"></search-element>
        ${this._searchQuery
          ? html`<div class="search-status">
              ${resultCount} ${resultCount === 1 ? uiText('result', 'resultaat') : uiText('results', 'resultaten')} ${uiText('for "', 'voor "')}${this._searchQuery}"
            </div>`
          : ''}
      </div>
      ${this.browseMode
        ? this.#renderBrowseCatalog(browseSections, filtered, recent)
        : html`
            ${recent.length > 0
              ? html`<catalog-category
                  .category=${'Recent symbols'}
                  .label=${categoryLabel('Recent symbols')}
                  .symbols=${recent}
                  .searchActive=${Boolean(this._searchQuery)}
                  .matchCount=${recent.length}
                  .open=${true}
                  .openedOnce=${true}></catalog-category>`
              : ''}
            <flex-column class="category-list">${this.#catalogTemplate(filtered)}</flex-column>
          `}
      <catalog-editor
        .catalog=${this.catalog ?? []}
        .open=${this._editorOpen}
        @close=${this.#closeEditor}
        @catalog-editor-updated=${this.#onEditorUpdated}></catalog-editor>
    `
  }
}
