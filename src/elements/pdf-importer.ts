import settingsStyle from './modals/settings-style.css' with { type: 'css' }
import { uiText } from '../preferences/language.js'
import { LiteElement, html, customElement, property } from '@vandeurenglenn/lite'
import styles from './pdf-importer.css' with { type: 'css' }
import '@vandeurenglenn/lite-elements/button.js'
import './header.js'
import * as pdfjsLib from 'pdfjs-dist'
import type { Project, UUID } from '../types.js'
import type { NativeDocumentState } from '../data/project-document.js'
import type { ImageShape } from '../editor/model/types.js'
import {
  convertPdfVectorPageToCadle,
  extractPdfVectorPage,
  classifyPdfVectorText,
  type PdfConversionSummary,
  type PdfRecognizedSymbolKind,
  type PdfReviewLineKind,
  type PdfVectorPage
} from '../editor/pdf-vector-conversion.js'
import {
  fitPdfPageToPaper,
  importedPlanPageName,
  paperPresetForPdfPage,
  pdfPreviewRenderScale
} from '../editor/pdf-plan-import.js'
import {
  createPdfScanOcrSession,
  type PdfScanOcrSession
} from '../editor/pdf-scan-ocr.js'
import { detectPdfScanCanvasGeometry } from '../editor/pdf-scan-geometry.js'
import { detectPdfScanCanvasSymbols } from '../editor/pdf-scan-symbols.js'
import { detectPdfScanOpenings } from '../editor/pdf-scan-openings.js'
import { preparePdfScanCanvas, type PdfScanQuality } from '../editor/pdf-scan-preprocess.js'
import {
  PDF_THUMBNAIL_DIMENSION,
  PDF_THUMBNAIL_PIXELS,
  PdfImportCancelledError,
  pdfImportFileError,
  pdfImportPageCountError,
  releasePdfCanvas
} from '../editor/pdf-import-limits.js'
import {
  applyPdfImportCorrections,
  confirmPdfReviewSuggestions,
  pdfReviewCounts,
  pdfReviewStatus,
  parsePdfImportCorrections,
  serializePdfImportCorrections,
  setPdfReviewLineKind,
  setPdfReviewTextKind,
  setPdfReviewTextValue,
  type PdfImportCorrection
} from '../editor/pdf-import-review.js'
import pubsub from '../pubsub.js'
async function getPdfjsLib() {
  // Set up worker with a data URL approach that doesn't require external fetch
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    // Use worker from node_modules if available
    const pdfWorkerPath = new URL('pdf.worker.min.mjs', import.meta.url)
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerPath.href
  }
  return pdfjsLib
}

interface PDFPage {
  pageNumber: number
  previewImage?: string
  selected: boolean
  width: number
  height: number
  pdfWidth: number
  pdfHeight: number
  vector: PdfVectorPage
  analysis?: PDFPageAnalysis
}

interface PDFPageAnalysis {
  vector: PdfVectorPage
  detectedVector: PdfVectorPage
  history: PdfVectorPage[]
  summary: PdfConversionSummary
  usedOcr: boolean
  usedRasterGeometry: boolean
  rasterSymbols: number
  scanQuality?: PdfScanQuality
  processedPreviewImage?: string
}

interface PdfPageProxy {
  getViewport(options: { scale: number }): {
    width: number
    height: number
    transform: number[]
  }
  getTextContent(): Promise<{ items: Array<unknown> }>
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>
  render(options: {
    canvasContext: CanvasRenderingContext2D
    canvas: HTMLCanvasElement | null
    viewport: { width: number; height: number }
  }): {
    promise: Promise<void>
  }
  cleanup?(): void
}

interface PdfDocumentProxy {
  numPages: number
  getPage(pageNumber: number): Promise<PdfPageProxy>
  destroy?(): Promise<void>
}
declare global {
  interface HTMLElementTagNameMap {
    'pdf-importer': PDFImporter
  }
}
@customElement('pdf-importer')
export class PDFImporter extends LiteElement {
  #sourceFileName = 'Old plan.pdf'
  #correctionStorageKey = 'cadle.pdf-import-corrections.v1'
  #operationId = 0
  #activeCanvas?: HTMLCanvasElement
  @property({ type: Object })
  accessor pdfDocument: PdfDocumentProxy | null = null

  @property()
  accessor pages: PDFPage[] = []

  @property({ attribute: false, consumes: 'projectKey' })
  accessor projectKey: UUID = '' as UUID

  @property({ attribute: false, consumes: 'project' })
  accessor project: Project | null = null

  @property()
  accessor isLoading = false

  @property()
  accessor error: string | null = null

  @property({ type: String })
  accessor importMode: 'background' | 'convert' = 'convert'

  @property({ type: Boolean })
  accessor keepBackground = true

  @property({ type: Boolean })
  accessor scanOcr = true

  @property({ type: Boolean })
  accessor scanGeometry = true

  @property({ type: Boolean })
  accessor scanSymbols = true

  @property({ type: Boolean })
  accessor enhanceScan = true

  @property({ type: String })
  accessor ocrStatus = ''

  @property({ type: Number })
  accessor operationProgress = 0

  @property({ type: Number })
  accessor operationTotal = 0

  @property({ type: Number })
  accessor activeReviewPage = 0

  @property({ type: Number })
  accessor reviewZoom = 1

  @property({ type: Boolean })
  accessor showReviewOverlay = true

  static styles = [styles, settingsStyle]

  private beginOperation(): number {
    this.#operationId += 1
    return this.#operationId
  }

  private assertOperation(operationId: number): void {
    if (operationId !== this.#operationId) throw new PdfImportCancelledError()
  }

  private releaseActiveCanvas(): void {
    releasePdfCanvas(this.#activeCanvas)
    this.#activeCanvas = undefined
  }

  private async renderPageCanvas(
    pageData: Pick<PDFPage, 'pageNumber' | 'pdfWidth' | 'pdfHeight'>,
    preferredScale = 1.5,
    maximumPixels = 3_000_000,
    maximumDimension = 2400
  ): Promise<HTMLCanvasElement> {
    if (!this.pdfDocument) throw new Error(uiText('The PDF document is no longer available.', 'Het PDF-document is niet meer beschikbaar.'))
    const page = await this.pdfDocument.getPage(pageData.pageNumber)
    const scale = pdfPreviewRenderScale(pageData.pdfWidth, pageData.pdfHeight, preferredScale, maximumPixels, maximumDimension)
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))
    this.#activeCanvas = canvas
    const context = canvas.getContext('2d')
    if (!context) throw new Error(uiText('Canvas rendering is unavailable.', 'Het tekenvlak is niet beschikbaar.'))
    await page.render({ canvasContext: context, viewport, canvas }).promise
    page.cleanup?.()
    return canvas
  }

  private thumbnailDataUrl(canvas: HTMLCanvasElement): string {
    const scale = pdfPreviewRenderScale(
      canvas.width,
      canvas.height,
      1,
      PDF_THUMBNAIL_PIXELS,
      PDF_THUMBNAIL_DIMENSION
    )
    if (scale >= 1) return canvas.toDataURL('image/png')
    const thumbnail = document.createElement('canvas')
    thumbnail.width = Math.max(1, Math.floor(canvas.width * scale))
    thumbnail.height = Math.max(1, Math.floor(canvas.height * scale))
    const context = thumbnail.getContext('2d')
    if (!context) throw new Error(uiText('Canvas rendering is unavailable.', 'Het tekenvlak is niet beschikbaar.'))
    context.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height)
    const result = thumbnail.toDataURL('image/png')
    releasePdfCanvas(thumbnail)
    return result
  }

  async loadPDF(file: File): Promise<void> {
    const operationId = this.beginOperation()
    try {
      const fileError = pdfImportFileError(file.size)
      if (fileError) throw new Error(fileError)
      this.#sourceFileName = file.name
      this.isLoading = true
      this.error = null
      this.ocrStatus = uiText('Opening PDF…', 'PDF openen…')
      const pdfjs = await getPdfjsLib()
      const arrayBuffer = await file.arrayBuffer()
      this.assertOperation(operationId)
      this.pdfDocument = (await pdfjs.getDocument({ data: arrayBuffer }).promise) as unknown as PdfDocumentProxy
      const pageError = pdfImportPageCountError(this.pdfDocument.numPages)
      if (pageError) throw new Error(pageError)
      this.operationTotal = this.pdfDocument.numPages
      await this.renderPages(operationId)
    } catch (err) {
      if (operationId === this.#operationId && !(err instanceof PdfImportCancelledError)) {
        this.error = `Failed to load PDF: ${err instanceof Error ? err.message : String(err)}`
        console.error(err)
      }
      await this.pdfDocument?.destroy?.()
      this.pdfDocument = null
      this.pages = []
    } finally {
      this.releaseActiveCanvas()
      this.ocrStatus = ''
      this.operationProgress = 0
      this.operationTotal = 0
      this.isLoading = false
    }
  }

  private async renderPages(operationId: number): Promise<void> {
    if (!this.pdfDocument) return
    const pages: PDFPage[] = []
    for (let i = 1; i <= this.pdfDocument.numPages; i++) {
      this.assertOperation(operationId)
      this.ocrStatus = `Preparing page ${i} of ${this.pdfDocument.numPages}…`
      const page = await this.pdfDocument.getPage(i)
      const pdfViewport = page.getViewport({ scale: 1 })
      const vector = await extractPdfVectorPage(
        page,
        pdfViewport.transform,
        pdfViewport.width,
        pdfViewport.height,
        pdfjsLib.OPS
      )
      this.assertOperation(operationId)
      const thumbnailScale = pdfPreviewRenderScale(
        pdfViewport.width,
        pdfViewport.height,
        1,
        PDF_THUMBNAIL_PIXELS,
        PDF_THUMBNAIL_DIMENSION
      )
      const viewport = page.getViewport({ scale: thumbnailScale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      this.#activeCanvas = canvas
      const context = canvas.getContext('2d')
      if (!context) throw new Error(uiText('Canvas rendering is unavailable.', 'Het tekenvlak is niet beschikbaar.'))
      await page.render({ canvasContext: context, viewport, canvas }).promise
      this.assertOperation(operationId)
      const previewImage = canvas.toDataURL('image/png')
      pages.push({
        pageNumber: i,
        previewImage,
        selected: true, // Select all pages by default
        width: viewport.width,
        height: viewport.height,
        pdfWidth: pdfViewport.width,
        pdfHeight: pdfViewport.height,
        vector
      })
      page.cleanup?.()
      this.releaseActiveCanvas()
      this.pages = [...pages]
      this.operationProgress = i
    }
  }

  private togglePageSelection(pageNumber: number): void {
    const page = this.pages.find((p) => p.pageNumber === pageNumber)
    if (page) {
      page.selected = !page.selected
      this.requestRender()
    }
  }

  private toggleAllPages(): void {
    const allSelected = this.pages.every((p) => p.selected)
    this.pages.forEach((p) => {
      p.selected = !allSelected
    })
    this.requestRender()
  }

  private invalidateAnalysis(): void {
    this.pages = this.pages.map((page) => ({ ...page, analysis: undefined }))
  }

  private readCorrections(): PdfImportCorrection[] {
    try {
      return parsePdfImportCorrections(localStorage.getItem(this.#correctionStorageKey) ?? '[]')
    } catch {
      return []
    }
  }

  private exportCorrections(): void {
    const blob = new Blob([serializePdfImportCorrections(this.readCorrections())], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'cadle-pdf-corrections.json'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  private async importCorrections(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    try {
      const imported = parsePdfImportCorrections(await file.text())
      const merged = new Map(this.readCorrections().map((correction) => [correction.source.toLocaleLowerCase().trim(), correction]))
      for (const correction of imported) merged.set(correction.source.toLocaleLowerCase().trim(), correction)
      localStorage.setItem(this.#correctionStorageKey, serializePdfImportCorrections([...merged.values()]))
      this.invalidateAnalysis()
      this.error = null
      pubsub.publish('show-notification', { message: `Imported ${imported.length} PDF correction${imported.length === 1 ? '' : 's'}. Analyze again to apply them.` })
    } catch (err) {
      this.error = `Could not import corrections: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  private saveCorrection(source: string, kind: PdfRecognizedSymbolKind, correctedText?: string): void {
    if (!source.trim()) return
    const corrections = this.readCorrections().filter(
      (item) => item.source.toLocaleLowerCase().trim() !== source.toLocaleLowerCase().trim()
    )
    corrections.push({ source, kind, ...(correctedText && correctedText !== source ? { correctedText } : {}) })
    try {
      localStorage.setItem(this.#correctionStorageKey, JSON.stringify(corrections.slice(-500)))
    } catch {
      // Import must still succeed if browser storage is unavailable or full.
    }
  }

  private async analyzeSelectedPages(): Promise<void> {
    const selectedPages = this.pages.filter((page) => page.selected)
    if (!selectedPages.length) return
    const operationId = this.beginOperation()
    let ocrSession: PdfScanOcrSession | null = null
    try {
      this.isLoading = true
      this.error = null
      this.operationProgress = 0
      this.operationTotal = selectedPages.length
      const needsOcr = this.scanOcr && selectedPages.some((page) => page.vector.texts.length === 0)
      if (needsOcr) {
        this.ocrStatus = uiText('Starting local text recognition…', 'Lokale tekstherkenning starten…')
        ocrSession = await createPdfScanOcrSession((status, progress) => {
          if (operationId === this.#operationId) this.ocrStatus = `${status} · ${Math.round(progress * 100)}%`
        })
        this.assertOperation(operationId)
      }
      const corrections = this.readCorrections()
      for (const [pageIndex, page] of selectedPages.entries()) {
        this.assertOperation(operationId)
        this.ocrStatus = `Rendering page ${pageIndex + 1} of ${selectedPages.length}…`
        const sourceCanvas = await this.renderPageCanvas(page)
        this.assertOperation(operationId)
        const rasterPage = page.vector.lines.length === 0 && page.vector.texts.length === 0
        const prepared = rasterPage && this.enhanceScan
          ? preparePdfScanCanvas(sourceCanvas)
          : { canvas: sourceCanvas, quality: undefined }
        const analysisCanvas = prepared.canvas
        if (analysisCanvas !== sourceCanvas) {
          this.releaseActiveCanvas()
          this.#activeCanvas = analysisCanvas
        }
        let sourceVector: PdfVectorPage = {
          ...page.vector,
          lines: page.vector.lines.map((line) => ({ ...line })),
          texts: page.vector.texts.map((text) => ({ ...text }))
        }
        let usedRasterGeometry = false
        let usedOcr = false
        let rasterSymbols = 0
        if (this.scanGeometry && analysisCanvas && sourceVector.lines.length === 0) {
          this.ocrStatus = `Detecting walls and lines on page ${page.pageNumber}…`
          const lines = detectPdfScanCanvasGeometry(analysisCanvas, { width: page.pdfWidth, height: page.pdfHeight })
          const detailed = detectPdfScanCanvasGeometry(
            analysisCanvas,
            { width: page.pdfWidth, height: page.pdfHeight },
            { minimumLengthRatio: 0.018, maximumGap: 3, mergeGapRatio: 0.002 }
          )
          const openings = detectPdfScanOpenings(detailed, lines, { width: page.pdfWidth, height: page.pdfHeight })
          sourceVector = { ...sourceVector, lines: [...lines, ...openings] }
          usedRasterGeometry = lines.length > 0
          this.assertOperation(operationId)
        }
        if (ocrSession && analysisCanvas && sourceVector.texts.length === 0) {
          this.ocrStatus = `Recognizing text on page ${page.pageNumber} of ${selectedPages.length}…`
          const recognized = await ocrSession.recognize(analysisCanvas, { width: page.pdfWidth, height: page.pdfHeight })
          this.assertOperation(operationId)
          sourceVector = { ...sourceVector, texts: recognized.texts.map((text) => ({ ...text, originalText: text.text })) }
          usedOcr = true
        }
        if (this.scanSymbols && analysisCanvas) {
          this.ocrStatus = `Recognizing unlabelled symbols on page ${page.pageNumber}…`
          const detected = detectPdfScanCanvasSymbols(analysisCanvas, { width: page.pdfWidth, height: page.pdfHeight })
            .filter((candidate) => !sourceVector.texts.some((text) => {
              if (classifyPdfVectorText(text) !== classifyPdfVectorText(candidate)) return false
              return Math.hypot(text.x - candidate.x, text.y - candidate.y) < Math.min(page.pdfWidth, page.pdfHeight) * 0.1
            }))
            .map((text) => ({ ...text, originalText: text.text }))
          sourceVector = { ...sourceVector, texts: [...sourceVector.texts, ...detected] }
          rasterSymbols = detected.length
          this.assertOperation(operationId)
        }
        sourceVector = applyPdfImportCorrections(sourceVector, corrections)
        const conversion = convertPdfVectorPageToCadle(sourceVector, { x: 0, y: 0, width: page.pdfWidth, height: page.pdfHeight })
        page.analysis = {
          vector: sourceVector,
          detectedVector: {
            ...sourceVector,
            lines: sourceVector.lines.map((line) => ({ ...line })),
            texts: sourceVector.texts.map((text) => ({ ...text }))
          },
          history: [],
          summary: conversion.summary,
          usedOcr,
          usedRasterGeometry,
          rasterSymbols,
          scanQuality: prepared.quality,
          ...(rasterPage && analysisCanvas
            ? { processedPreviewImage: this.thumbnailDataUrl(analysisCanvas) }
            : {})
        }
        releasePdfCanvas(analysisCanvas)
        this.releaseActiveCanvas()
        this.pages = [...this.pages]
        this.operationProgress = pageIndex + 1
      }
      this.pages = [...this.pages]
      this.activeReviewPage = selectedPages[0]?.pageNumber ?? 0
    } catch (err) {
      if (operationId === this.#operationId && !(err instanceof PdfImportCancelledError)) {
        this.error = `Failed to analyze PDF: ${err instanceof Error ? err.message : String(err)}`
      }
    } finally {
      await ocrSession?.terminate()
      this.releaseActiveCanvas()
      this.ocrStatus = ''
      this.operationProgress = 0
      this.operationTotal = 0
      this.isLoading = false
    }
  }

  private refreshAnalysis(page: PDFPage, vector: PdfVectorPage, remember = true): void {
    if (!page.analysis) return
    const conversion = convertPdfVectorPageToCadle(vector, { x: 0, y: 0, width: page.pdfWidth, height: page.pdfHeight })
    const history = remember
      ? [...page.analysis.history, page.analysis.vector].slice(-20)
      : page.analysis.history
    page.analysis = { ...page.analysis, vector, summary: conversion.summary, history }
    this.error = null
    this.pages = [...this.pages]
  }

  private reviewTextValue(page: PDFPage, index: number, value: string): void {
    if (!page.analysis) return
    const vector = setPdfReviewTextValue(page.analysis.vector, index, value)
    this.refreshAnalysis(page, vector)
  }

  private reviewTextKind(page: PDFPage, index: number, kind: PdfRecognizedSymbolKind): void {
    if (!page.analysis) return
    const vector = setPdfReviewTextKind(page.analysis.vector, index, kind)
    this.refreshAnalysis(page, vector)
  }

  private reviewLineKind(page: PDFPage, index: number, kind: PdfReviewLineKind): void {
    if (!page.analysis) return
    this.refreshAnalysis(page, setPdfReviewLineKind(page.analysis.vector, index, kind))
  }

  private confirmPageSuggestions(page: PDFPage): void {
    if (!page.analysis) return
    this.refreshAnalysis(page, confirmPdfReviewSuggestions(page.analysis.vector))
  }

  private undoPageReview(page: PDFPage): void {
    if (!page.analysis?.history.length) return
    const vector = page.analysis.history[page.analysis.history.length - 1]
    page.analysis.history = page.analysis.history.slice(0, -1)
    this.refreshAnalysis(page, vector, false)
  }

  private setAllPageLines(page: PDFPage, kind: PdfReviewLineKind): void {
    if (!page.analysis) return
    this.refreshAnalysis(page, {
      ...page.analysis.vector,
      lines: page.analysis.vector.lines.map((line) => ({ ...line, reviewKind: kind, reviewPending: false }))
    })
  }

  private resetPageReview(page: PDFPage): void {
    if (!page.analysis) return
    this.refreshAnalysis(page, {
      ...page.analysis.detectedVector,
      lines: page.analysis.detectedVector.lines.map((line) => ({ ...line })),
      texts: page.analysis.detectedVector.texts.map((text) => ({ ...text }))
    }, false)
    if (page.analysis) page.analysis.history = []
  }

  private persistReviewedCorrections(pages: readonly PDFPage[]): void {
    for (const page of pages) {
      for (const text of page.analysis?.vector.texts ?? []) {
        const source = text.originalText
        if (!source || source === 'lichtpunt') continue
        const kind = text.recognizedKind
        if (!kind || kind === 'auto') continue
        this.saveCorrection(source, kind, text.text)
      }
    }
  }

  private async importSelectedPages(): Promise<void> {
    const selectedPages = this.pages.filter((p) => p.selected)
    if (selectedPages.length === 0) {
      this.error = uiText('Please select at least one page to import', 'Selecteer minstens één blad om te importeren')
      return
    }
    if (this.importMode === 'convert' && selectedPages.some((page) => !page.analysis)) {
      this.error = uiText('Analyze and review every selected page before creating the Cadle plan.', 'Analyseer en controleer elk geselecteerd blad voordat je het Cadle-plan maakt.')
      return
    }
    const unresolved = selectedPages.reduce(
      (total, page) => total + (page.analysis ? pdfReviewCounts(page.analysis.vector).unresolved : 0),
      0
    )
    if (this.importMode === 'convert' && unresolved > 0) {
      this.error = `Review the remaining ${unresolved} uncertain item(s) before creating the Cadle plan.`
      return
    }
    const originalProjectPages = this.project ? { ...(this.project.pages ?? {}) } : null
    const operationId = this.beginOperation()
    try {
      this.isLoading = true
      this.operationProgress = 0
      this.operationTotal = selectedPages.length
      const { setProjectData } = await import('../api/project.js')
      if (!this.project) throw new Error(uiText('No project is currently loaded', 'Geen project geopend'))
      const existingPageCount = Object.keys(this.project.pages ?? {}).length
      const importedPageKeys: UUID[] = []
      const summaries: PdfConversionSummary[] = []
      for (const [importIndex, pageData] of selectedPages.entries()) {
        this.assertOperation(operationId)
        this.ocrStatus = `Creating page ${importIndex + 1} of ${selectedPages.length}…`
        const pageName = importedPlanPageName(
          this.#sourceFileName,
          pageData.pageNumber,
          selectedPages.length
        )
        const pageUuid = crypto.randomUUID() as UUID
        const sourceCanvas = await this.renderPageCanvas(pageData)
        this.assertOperation(operationId)
        let importCanvas = sourceCanvas
        if (this.importMode === 'convert' && pageData.analysis?.processedPreviewImage) {
          importCanvas = preparePdfScanCanvas(sourceCanvas).canvas
          if (importCanvas !== sourceCanvas) {
            this.releaseActiveCanvas()
            this.#activeCanvas = importCanvas
          }
        }
        const dataUrl = importCanvas.toDataURL('image/png')
        releasePdfCanvas(importCanvas)
        this.releaseActiveCanvas()
        if (!dataUrl) continue
        const paperPreset = paperPresetForPdfPage(pageData.pdfWidth, pageData.pdfHeight)
        const fitted = fitPdfPageToPaper(pageData.width, pageData.height, paperPreset, 10)
        const image: ImageShape = {
          id: crypto.randomUUID(),
          kind: 'image',
          position: fitted.position,
          name: `Old plan – ${pageName}`,
          path: dataUrl,
          width: fitted.width,
          height: fitted.height,
          groupId: `old-plan-${pageUuid}`,
          locked: true
        }
        const sourceVector = this.importMode === 'convert' ? pageData.analysis!.vector : pageData.vector
        const conversion = convertPdfVectorPageToCadle(
          sourceVector,
          {
            x: fitted.position.x - fitted.width / 2,
            y: fitted.position.y - fitted.height / 2,
            width: fitted.width,
            height: fitted.height
          },
          this.importMode === 'background' || this.keepBackground ? image : undefined
        )
        const convertedContentCount = conversion.shapes.length - (conversion.shapes[0] === image ? 1 : 0)
        const shapes = this.importMode === 'convert' && convertedContentCount > 0
          ? conversion.shapes
          : [image]
        if (this.importMode === 'convert') summaries.push(conversion.summary)
        const nativeState: NativeDocumentState = {
          version: 2,
          shapes,
          selectedId: null,
          paperPreset,
          printMargin: 10,
          worldWidth: fitted.worldWidth,
          worldHeight: fitted.worldHeight
        }
        this.project.pages[pageUuid] = {
          creationTime: Date.now(),
          name: pageName,
          schema: {
            version: 'native-svg-1',
            objects: [{ kind: 'cadle-native-svg-document', payload: nativeState }]
          },
          pageType: 'groundplan',
          order: existingPageCount + importIndex
        }
        importedPageKeys.push(pageUuid)
        this.operationProgress = importIndex + 1
      }

      this.assertOperation(operationId)
      this.ocrStatus = uiText('Saving imported pages…', 'Geïmporteerde bladen opslaan…')
      await setProjectData(this.projectKey, this.project)
      if (this.importMode === 'convert') this.persistReviewedCorrections(selectedPages)
      pubsub.publish('project-updated', { projectKey: this.projectKey })
      pubsub.publish('show-notification', {
        message: this.importMode === 'convert'
          ? `Created ${importedPageKeys.length} reviewed Cadle page(s): ${summaries.reduce((sum, item) => sum + item.symbols, 0)} symbols and ${summaries.reduce((sum, item) => sum + item.vectorLines, 0)} editable lines.`
          : `Imported ${importedPageKeys.length} old-plan page(s) as drawing backgrounds.`
      })
      // Dispatch event to notify parent that import is complete
      this.dispatchEvent(new CustomEvent('import-complete', {
        detail: { pagesImported: importedPageKeys.length, pageKeys: importedPageKeys, summaries }
      }))
    } catch (err) {
      if (this.project && originalProjectPages) this.project.pages = originalProjectPages
      if (operationId === this.#operationId && !(err instanceof PdfImportCancelledError)) {
        this.error = `Failed to import pages: ${err instanceof Error ? err.message : String(err)}`
        console.error(err)
      }
    } finally {
      this.releaseActiveCanvas()
      this.ocrStatus = ''
      this.operationProgress = 0
      this.operationTotal = 0
      this.isLoading = false
    }
  }

  private cancelCurrentOperation(): void {
    this.#operationId += 1
    this.ocrStatus = uiText('Cancelling…', 'Annuleren…')
    this.releaseActiveCanvas()
  }

  private releaseDocumentResources(): void {
    this.cancelCurrentOperation()
    for (const page of this.pages) {
      page.previewImage = undefined
      if (page.analysis) page.analysis.processedPreviewImage = undefined
    }
    void this.pdfDocument?.destroy?.()
    this.pdfDocument = null
  }

  private handleCancel(): void {
    this.releaseDocumentResources()
    this.dispatchEvent(new CustomEvent('import-cancel'))
  }

  disconnectedCallback(): void {
    this.releaseDocumentResources()
  }

  private focusReviewControl(id: string): void {
    const control = this.shadowRoot?.getElementById(id) as HTMLElement | null
    const details = control?.closest('details')
    if (details) details.open = true
    control?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    control?.focus({ preventScroll: true })
  }

  private activateWithKeyboard(event: KeyboardEvent, action: () => void): void {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    action()
  }

  private renderReviewOverlay(page: PDFPage) {
    const vector = page.analysis?.vector
    if (!vector) return ''
    return html`<svg class="review-overlay" viewBox=${`0 0 ${vector.width} ${vector.height}`} aria-label="${uiText('Conversion review overlay', 'Conversievoorbeeld')}">
      ${vector.lines.map((line, index) => line.reviewKind === 'ignore' ? '' : html`<line
        class=${`review-line ${line.reviewKind === 'door' || line.reviewKind === 'window' || line.reviewKind === 'gate'
          ? 'opening'
          : line.reviewKind === 'line' || (line.reviewKind !== 'wall' && line.lineWidth < 1.5) ? 'thin' : 'wall'}`}
        x1=${String(line.x1)} y1=${String(line.y1)} x2=${String(line.x2)} y2=${String(line.y2)}
        role="button" tabindex="0" aria-label=${`Edit line ${index + 1}`}
        @click=${() => this.focusReviewControl(`review-line-${page.pageNumber}-${index}`)}
        @keydown=${(event: KeyboardEvent) => this.activateWithKeyboard(event, () => this.focusReviewControl(`review-line-${page.pageNumber}-${index}`))} />`)}
      ${vector.texts.map((text, index) => {
        const status = pdfReviewStatus(text)
        if (status === 'plain' || text.recognizedKind === 'ignore') return ''
        return html`<circle class=${`review-marker ${status}`} cx=${String(text.x)} cy=${String(text.y)} r=${String(Math.max(5, text.fontSize * 0.7))}
          role="button" tabindex="0" aria-label=${`Review ${text.text}`}
          @click=${() => this.focusReviewControl(`review-text-${page.pageNumber}-${index}`)}
          @keydown=${(event: KeyboardEvent) => this.activateWithKeyboard(event, () => this.focusReviewControl(`review-text-${page.pageNumber}-${index}`))} />`
      })}
    </svg>`
  }

  private renderPreviewSheet(page: PDFPage, overlay: boolean, label: string) {
    const preview = overlay ? page.analysis?.processedPreviewImage ?? page.previewImage : page.previewImage
    return html`<figure class="comparison-sheet">
      <figcaption>${label}</figcaption>
      <div class="preview-scroll">
        <div class="preview-sheet" style=${`aspect-ratio: ${page.width} / ${page.height}; width: ${this.reviewZoom * 100}%`}>
          <img src=${preview ?? ''} alt=${`${label}, page ${page.pageNumber}`} />
          ${overlay && this.showReviewOverlay ? this.renderReviewOverlay(page) : ''}
        </div>
      </div>
    </figure>`
  }

  private reviewCrop(page: PDFPage, x: number, y: number, label: string) {
    const positionX = Math.max(0, Math.min(100, x / Math.max(1, page.pdfWidth) * 100))
    const positionY = Math.max(0, Math.min(100, y / Math.max(1, page.pdfHeight) * 100))
    return html`<button
      class="review-crop"
      type="button"
      title=${`Locate ${label} on page`}
      aria-label=${`Locate ${label} on page`}
      style=${`background-image: url("${page.analysis?.processedPreviewImage ?? page.previewImage ?? ''}"); background-position: ${positionX}% ${positionY}%`}
      @click=${() => {
        this.reviewZoom = 2
        this.shadowRoot?.querySelector('.comparison-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }}></button>`
  }

  private renderPageReview(page: PDFPage) {
    const analysis = page.analysis
    if (!analysis) return ''
    const counts = pdfReviewCounts(analysis.vector)
    const textEntries = analysis.vector.texts.map((text, index) => ({ text, index }))
    const unresolvedTextEntries = textEntries.filter(({ text }) => {
      const status = pdfReviewStatus(text)
      return status === 'check' || status === 'unrecognized'
    })
    const resolvedTextEntries = textEntries.filter(({ text }) => {
      const status = pdfReviewStatus(text)
      return status !== 'check' && status !== 'unrecognized'
    })
    const visibleTextEntries = [
      ...unresolvedTextEntries,
      ...resolvedTextEntries.slice(0, Math.max(0, 100 - unresolvedTextEntries.length))
    ]
    const lineEntries = analysis.vector.lines.map((line, index) => ({ line, index }))
    const pendingLineEntries = lineEntries.filter(({ line }) => line.reviewPending)
    const visibleLineEntries = [
      ...pendingLineEntries,
      ...lineEntries.filter(({ line }) => !line.reviewPending).slice(0, Math.max(0, 120 - pendingLineEntries.length))
    ]
    return html`<div class="review-panel" @click=${(event: Event) => event.stopPropagation()}>
      <div class="review-heading">
        <strong>${uiText('Review before creating', 'Controleren vóór aanmaken')}</strong>
        <span>${analysis.summary.walls} ${uiText('walls ·', 'muren ·')} ${analysis.vector.lines.length - analysis.summary.walls} ${uiText('lines ·', 'lijnen ·')} ${analysis.summary.symbols} ${uiText('symbols', 'symbolen')}</span>
      </div>
      ${analysis.scanQuality?.warnings.length
        ? html`<div class="scan-quality" role="status">
            ${analysis.scanQuality.warnings.map((warning) => html`<span>${warning}</span>`)}
          </div>`
        : ''}
      <div class="review-actions">
        ${counts.check ? html`<button type="button" @click=${() => this.confirmPageSuggestions(page)}>${uiText('Confirm', 'Bevestigen')} ${counts.check} ${uiText('suggestion', 'suggestie')}${counts.check === 1 ? '' : 's'}</button>` : ''}
        <button type="button" ?disabled=${analysis.history.length === 0} @click=${() => this.undoPageReview(page)}>${uiText('Undo', 'Ongedaan maken')}</button>
        <button type="button" @click=${() => this.resetPageReview(page)}>${uiText('Reset page review', 'Bladcontrole herstellen')}</button>
      </div>
      <div class="review-legend">
        <span><i class="confirmed"></i>${uiText('Confirmed', 'Bevestigd')}</span>
        <span><i class="check"></i>${uiText('Check', 'Controleren')}</span>
        <span><i class="unrecognized"></i>${uiText('Unrecognized', 'Niet herkend')}</span>
      </div>
      ${analysis.vector.texts.length
        ? html`<div class="review-section">
            <strong>${uiText('Text and symbols', 'Tekst en symbolen')}</strong>
            ${visibleTextEntries.map(({ text, index }) => html`<div class=${`review-row ${pdfReviewStatus(text)}`}>
              <span class="status-dot" aria-hidden="true"></span>
              ${this.reviewCrop(page, text.x, text.y, text.text)}
              <input
                id=${`review-text-${page.pageNumber}-${index}`}
                class="review-text"
                .value=${text.text}
                aria-label=${`Recognized text ${index + 1}`}
                @change=${(event: Event) => this.reviewTextValue(page, index, (event.target as HTMLInputElement).value)} />
              <select
                id=${`review-line-${page.pageNumber}-${index}`}
                .value=${text.recognizedKind ?? classifyPdfVectorText(text)}
                aria-label=${`Object type for ${text.text}`}
                @change=${(event: Event) => this.reviewTextKind(page, index, (event.target as HTMLSelectElement).value as PdfRecognizedSymbolKind)}>
                <option value="text">${uiText('Text', 'Tekst')}</option>
                <option value="socket">${uiText('Wall outlet', 'Stopcontact')}</option>
                <option value="switch">${uiText('Switch', 'Schakelaar')}</option>
                <option value="lighting">${uiText('Light point', 'Lichtpunt')}</option>
                <option value="spot">Spot</option>
                <option value="breaker">${uiText('Breaker', 'Automaat')}</option>
                <option value="rcd">${uiText('RCD', 'Differentieel')}</option>
                <option value="ignore">${uiText('Ignore', 'Negeren')}</option>
              </select>
              ${pdfReviewStatus(text) === 'check' || pdfReviewStatus(text) === 'unrecognized'
                ? html`<button
                    class="confirm-row"
                    type="button"
                    title="${uiText('Confirm this choice', 'Deze keuze bevestigen')}"
                    aria-label=${`Confirm ${text.text}`}
                    @click=${() => this.reviewTextKind(page, index, text.recognizedKind ?? classifyPdfVectorText(text))}>✓</button>`
                : html`<span></span>`}
              <small>${text.confidence == null ? 'vector' : `${Math.round(text.confidence)}%`}</small>
            </div>`)}
            ${visibleTextEntries.length < analysis.vector.texts.length
              ? html`<small>${analysis.vector.texts.length - visibleTextEntries.length} ${uiText('confirmed/plain text item(s) collapsed.', 'bevestigde items of teksten ingeklapt.')}</small>`
              : ''}
          </div>`
        : ''}
      ${analysis.vector.lines.length
        ? html`<details class="review-section" .open=${pendingLineEntries.length > 0}>
            <summary>${uiText('Walls and lines (', 'Muren en lijnen (')}${analysis.vector.lines.length})</summary>
            <div class="bulk-line-actions">
              <span>${uiText('Set all:', 'Alles instellen op')}</span>
              <button type="button" @click=${() => this.setAllPageLines(page, 'auto')}>${uiText('Auto', 'Automatisch')}</button>
              <button type="button" @click=${() => this.setAllPageLines(page, 'wall')}>${uiText('Walls', 'Muren')}</button>
              <button type="button" @click=${() => this.setAllPageLines(page, 'line')}>${uiText('Lines', 'Lijnen')}</button>
            </div>
            ${visibleLineEntries.map(({ line, index }) => html`<div class=${`review-row line-review ${line.reviewPending ? 'check' : ''}`}>
              ${this.reviewCrop(page, (line.x1 + line.x2) / 2, (line.y1 + line.y2) / 2, `line ${index + 1}`)}
              <span>${uiText('Line', 'Lijn')} ${index + 1}</span>
              <select
                .value=${line.reviewKind ?? 'auto'}
                aria-label=${`Line ${index + 1} type`}
                @change=${(event: Event) => this.reviewLineKind(page, index, (event.target as HTMLSelectElement).value as PdfReviewLineKind)}>
                <option value="auto">${uiText('Auto (', 'Automatisch (')}${line.lineWidth >= 1.5 ? 'wall' : 'line'})</option>
                <option value="wall">${uiText('Wall', 'Muur')}</option>
                <option value="line">${uiText('Line', 'Lijn')}</option>
                <option value="door">${uiText('Door', 'Deur')}</option>
                <option value="window">${uiText('Window', 'Raam')}</option>
                <option value="gate">${uiText('Gate', 'Poort')}</option>
                <option value="ignore">${uiText('Remove', 'Verwijderen')}</option>
              </select>
              ${line.reviewPending
                ? html`<button
                    class="confirm-row"
                    type="button"
                    aria-label=${`Confirm ${line.reviewKind} suggestion for line ${index + 1}`}
                    @click=${() => this.reviewLineKind(page, index, line.reviewKind ?? 'auto')}>✓</button>`
                : ''}
            </div>`)}
            ${visibleLineEntries.length < analysis.vector.lines.length
              ? html`<small>${analysis.vector.lines.length - visibleLineEntries.length} ${uiText('additional lines remain visible in the overlay and keep their automatic classification.', 'extra lijnen blijven zichtbaar met hun automatische indeling.')}</small>`
              : ''}
          </details>`
        : ''}
    </div>`
  }

  render() {
    if (this.isLoading && this.pages.length === 0) {
      return html`
        <div class="container">
          <div class="loading">
            <span class="progress" role="progressbar" aria-label="${uiText('Loading PDF', 'PDF laden')}"></span>
            <span>${this.ocrStatus || uiText('Opening PDF…', 'PDF openen…')}</span>
            ${this.operationTotal
              ? html`<progress max=${String(this.operationTotal)} value=${String(this.operationProgress)}></progress>`
              : ''}
            <button type="button" @click=${() => this.handleCancel()}>${uiText('Cancel import', 'Import annuleren')}</button>
          </div>
        </div>
      `
    }

    const selectedCount = this.pages.filter((p) => p.selected).length
    const selectedPages = this.pages.filter((p) => p.selected)
    const reviewReady = selectedPages.length > 0 && selectedPages.every((page) => page.analysis)
    const unresolvedCount = reviewReady
      ? selectedPages.reduce((total, page) => total + pdfReviewCounts(page.analysis!.vector).unresolved, 0)
      : 0
    const reviewPageIndex = Math.max(0, selectedPages.findIndex((page) => page.pageNumber === this.activeReviewPage))
    const activePage = reviewReady ? selectedPages[reviewPageIndex] ?? selectedPages[0] : null
    const nextIssuePage = reviewReady && unresolvedCount
      ? [...selectedPages.slice(reviewPageIndex + 1), ...selectedPages.slice(0, reviewPageIndex + 1)]
        .find((page) => pdfReviewCounts(page.analysis!.vector).unresolved > 0)
      : null
    const visiblePages = activePage ? [activePage] : this.pages
    return html`
      <div class="container">
        <cadle-header>
          <div>
            <div class="title">${uiText('Import old plan from PDF', 'Oud plan uit PDF importeren')}</div>
            <div class="subtitle">${uiText('Convert vector content to editable Cadle objects or keep the PDF as a reference background.', 'Zet vectoren om naar bewerkbare Cadle-objecten of behoud de PDF als achtergrond.')}</div>
          </div>
          <div
            class="actions"
            slot="end">
            <custom-button
              type="text"
              label="${uiText('Cancel', 'Annuleren')}"
              @click=${() => this.handleCancel()}></custom-button>
            <custom-button
              type="filled"
              .label=${this.importMode === 'convert'
                ? reviewReady && unresolvedCount
                  ? `Review ${unresolvedCount} Item${unresolvedCount === 1 ? '' : 's'}`
                  : `${reviewReady ? uiText('Create', 'Aanmaken') : uiText('Analyze', 'Analyseren')} ${selectedCount} Page${selectedCount !== 1 ? 's' : ''}`
                : `Import ${selectedCount} Page${selectedCount !== 1 ? 's' : ''}`}
              aria-disabled=${String(selectedCount === 0 || this.isLoading || (reviewReady && unresolvedCount > 0))}
              @click=${() => {
                if (selectedCount === 0 || this.isLoading || (reviewReady && unresolvedCount > 0)) return
                if (this.importMode === 'convert' && !reviewReady) void this.analyzeSelectedPages()
                else void this.importSelectedPages()
              }}></custom-button>
          </div>
        </cadle-header>
        ${this.error ? html`<div class="error" role="alert">${this.error}</div>` : ''}
        <div class="import-options">
          <label>
            <input
              type="radio"
              name="import-mode"
              value="convert"
              .checked=${this.importMode === 'convert'}
              @change=${() => { this.importMode = 'convert'; this.invalidateAnalysis() }} />
            <span><strong>${uiText('Convert to Cadle plan', 'Omzetten naar Cadle-plan')}</strong><small>${uiText('Editable lines, text and confidently recognized current symbols', 'Bewerkbare lijnen, tekst en betrouwbaar herkende symbolen')}</small></span>
          </label>
          <label>
            <input
              type="radio"
              name="import-mode"
              value="background"
              .checked=${this.importMode === 'background'}
              @change=${() => { this.importMode = 'background'; this.invalidateAnalysis() }} />
            <span><strong>${uiText('Reference background only', 'Alleen als achtergrond')}</strong><small>${uiText('Keep each PDF page as a locked image', 'Elke PDF-pagina als vergrendelde afbeelding bewaren')}</small></span>
          </label>
          ${this.importMode === 'convert'
            ? html`<label class="scan-geometry">
                <input type="checkbox" .checked=${this.scanGeometry} @change=${(event: Event) => { this.scanGeometry = (event.target as HTMLInputElement).checked; this.invalidateAnalysis() }} />
                <span><strong>${uiText('Detect scan walls and lines', 'Muren en lijnen in scans herkennen')}</strong><small>${uiText('Long raster strokes become editable Cadle geometry; small details stay on the underlay', 'Lange lijnen worden bewerkbaar. Kleine details blijven op de achtergrond.')}</small></span>
              </label>
              <label class="scan-enhance">
                <input type="checkbox" .checked=${this.enhanceScan} @change=${(event: Event) => { this.enhanceScan = (event.target as HTMLInputElement).checked; this.invalidateAnalysis() }} />
                <span><strong>${uiText('Improve and straighten scans', 'Scans verbeteren en rechtzetten')}</strong><small>${uiText('Local contrast enhancement, quality checks and automatic correction up to 3°', 'Lokaal contrast, kwaliteitscontrole en automatische correctie tot 3°')}</small></span>
              </label>
              <label class="scan-ocr">
                <input type="checkbox" .checked=${this.scanOcr} @change=${(event: Event) => { this.scanOcr = (event.target as HTMLInputElement).checked; this.invalidateAnalysis() }} />
                <span><strong>${uiText('Recognize scan text locally', 'Scantekst lokaal herkennen')}</strong><small>${uiText('Dutch and English OCR; clear labels become editable objects and current symbols', 'Nederlandse en Engelse tekstherkenning voor bewerkbare labels en symbolen')}</small></span>
              </label>
              <label class="scan-symbols">
                <input type="checkbox" .checked=${this.scanSymbols} @change=${(event: Event) => { this.scanSymbols = (event.target as HTMLInputElement).checked; this.invalidateAnalysis() }} />
                <span><strong>${uiText('Recognize unlabelled electrical symbols', 'Elektrische symbolen zonder label herkennen')}</strong><small>${uiText('Unique light points are accepted automatically; probable switches and grounded outlets require review', 'Unieke lichtpunten worden automatisch aanvaard. Controleer schakelaars en geaarde stopcontacten.')}</small></span>
              </label>
              <label class="keep-background">
                <input type="checkbox" .checked=${this.keepBackground} @change=${(event: Event) => (this.keepBackground = (event.target as HTMLInputElement).checked)} />
                <span><strong>${uiText('Keep original underlay', 'Originele achtergrond behouden')}</strong><small>${uiText('Recommended for checking uncertain or unrecognized old symbols', 'Aanbevolen voor controle van onzekere of onbekende symbolen')}</small></span>
              </label>
              <div class="correction-tools">
                <span><strong>${uiText('Learned PDF corrections', 'Geleerde PDF-correcties')}</strong><small>${uiText('Move your reviewed OCR choices between browsers or computers.', 'Gebruik je gecontroleerde tekstherkenning op een andere computer of browser.')}</small></span>
                <button type="button" @click=${() => this.exportCorrections()}>${uiText('Export JSON', 'JSON exporteren')}</button>
                <label class="file-button">${uiText('Import JSON', 'JSON importeren')}<input type="file" accept="application/json,.json" @change=${(event: Event) => void this.importCorrections(event)} /></label>
              </div>`
            : ''}
        </div>
        ${this.ocrStatus ? html`<div class="ocr-progress" role="status" aria-live="polite">
          <span class="progress" aria-hidden="true"></span>
          <span>${this.ocrStatus}</span>
          ${this.operationTotal
            ? html`<progress max=${String(this.operationTotal)} value=${String(this.operationProgress)} aria-label="${uiText('PDF operation progress', 'Voortgang PDF-bewerking')}"></progress>`
            : ''}
          ${this.isLoading && this.ocrStatus !== uiText('Saving imported pages…', 'Geïmporteerde bladen opslaan…')
            ? html`<button type="button" @click=${() => {
                if (this.pages.length < (this.pdfDocument?.numPages ?? 0)) this.handleCancel()
                else this.cancelCurrentOperation()
              }}>${uiText('Cancel operation', 'Bewerking annuleren')}</button>`
            : ''}
        </div>` : ''}
        ${this.pages.length > 0
          ? html`
              <div class="select-all-section">
                ${activePage
                  ? html`<span>${selectedCount} ${uiText('reviewed page', 'gecontroleerd blad')}${selectedCount === 1 ? '' : 's'}</span>
                      <button type="button" @click=${() => { this.invalidateAnalysis(); this.activeReviewPage = 0 }}>${uiText('Change page selection or analysis settings', 'Bladkeuze of analyse-instellingen wijzigen')}</button>`
                  : html`<input
                      type="checkbox"
                      .checked=${this.pages.every((p) => p.selected)}
                      .indeterminate=${this.pages.some((p) => p.selected) && !this.pages.every((p) => p.selected)}
                      aria-label="${uiText('Select all pages', 'Alle bladen selecteren')}"
                      @change=${() => this.toggleAllPages()} />
                    <span>${selectedCount} ${uiText('of', 'van')} ${this.pages.length} ${uiText('pages selected', 'bladen geselecteerd')}</span>`}
              </div>
            `
          : ''}
        ${activePage
          ? html`<div class="review-navigation">
              <button
                type="button"
                ?disabled=${reviewPageIndex <= 0}
                @click=${() => (this.activeReviewPage = selectedPages[Math.max(0, reviewPageIndex - 1)]?.pageNumber ?? activePage.pageNumber)}>${uiText('← Previous', '← Vorige')}</button>
              <span>${uiText('Reviewing page', 'Blad controleren')} ${reviewPageIndex + 1} ${uiText('of', 'van')} ${selectedPages.length}${unresolvedCount ? ` · ${unresolvedCount} item${unresolvedCount === 1 ? '' : 's'} remaining` : uiText(' · ready to create', ' · klaar om aan te maken')}</span>
              <div class="review-next-actions">
                <button type="button" @click=${() => (this.reviewZoom = Math.max(0.5, this.reviewZoom - 0.25))} aria-label="${uiText('Zoom out', 'Uitzoomen')}">−</button>
                <button type="button" @click=${() => (this.reviewZoom = 1)}>${Math.round(this.reviewZoom * 100)}%</button>
                <button type="button" @click=${() => (this.reviewZoom = Math.min(3, this.reviewZoom + 0.25))} aria-label="${uiText('Zoom in', 'Inzoomen')}">+</button>
                <button type="button" aria-pressed=${String(this.showReviewOverlay)} @click=${() => (this.showReviewOverlay = !this.showReviewOverlay)}>${this.showReviewOverlay ? uiText('Hide', 'Verbergen') : uiText('Show', 'Tonen')} ${uiText('overlay', 'bovenlaag')}</button>
                ${nextIssuePage && nextIssuePage.pageNumber !== activePage.pageNumber
                  ? html`<button type="button" @click=${() => (this.activeReviewPage = nextIssuePage.pageNumber)}>${uiText('Next issue', 'Volgend probleem')}</button>`
                  : ''}
                <button
                  type="button"
                  ?disabled=${reviewPageIndex >= selectedPages.length - 1}
                  @click=${() => (this.activeReviewPage = selectedPages[Math.min(selectedPages.length - 1, reviewPageIndex + 1)]?.pageNumber ?? activePage.pageNumber)}>${uiText('Next →', 'Volgende →')}</button>
              </div>
            </div>`
          : ''}
        <div class=${`pages-container ${activePage ? 'review-mode' : ''}`}>
          ${visiblePages.map(
            (page) => html`
              <div
                class="page-item ${page.selected ? 'selected' : ''}"
                role=${activePage ? 'group' : 'checkbox'}
                tabindex=${activePage ? '-1' : '0'}
                aria-checked=${activePage ? undefined : String(page.selected)}
                @click=${() => { if (!activePage) this.togglePageSelection(page.pageNumber) }}
                @keydown=${(event: KeyboardEvent) => {
                  if (!activePage) this.activateWithKeyboard(event, () => this.togglePageSelection(page.pageNumber))
                }}>
                <div class="page-preview">
                  ${page.previewImage
                    ? activePage
                      ? html`<div class="comparison-preview">
                          ${this.renderPreviewSheet(page, false, uiText('Original', 'Origineel'))}
                          ${this.renderPreviewSheet(page, true, uiText('Cadle conversion review', 'Cadle-conversie controleren'))}
                        </div>`
                      : html`<div class="preview-sheet" style=${`aspect-ratio: ${page.width} / ${page.height}`}>
                          <img src=${page.previewImage} alt=${`Page ${page.pageNumber}`} />
                        </div>`
                    : uiText('Loading...', 'Laden...')}
                </div>
                <div class="page-footer">
                  <span class="page-number">
                    ${uiText('Page', 'Blad')} ${page.pageNumber}
                    <small>
                      ${page.vector.lines.length || page.vector.texts.length
                        ? page.analysis
                          ? `Reviewed · ${page.analysis.vector.lines.length} lines · ${page.analysis.vector.texts.length} text items`
                          : `${page.vector.lines.length} vector lines · ${page.vector.texts.length} text items`
                        : this.scanOcr && this.importMode === 'convert'
                          ? page.analysis
                            ? `Reviewed scan · ${page.analysis.vector.lines.length} lines · ${page.analysis.vector.texts.length} text items`
                            : uiText('Scan/image · analyze before conversion', 'Scan/afbeelding · analyseren vóór conversie')
                          : uiText('Scan/image · background import only', 'Scan/afbeelding · alleen als achtergrond')}
                    </small>
                  </span>
                  ${activePage ? '' : html`<input
                      type="checkbox"
                      .checked=${page.selected}
                      aria-label=${`Select page ${page.pageNumber}`}
                      @click=${(e: Event) => {
                        e.stopPropagation()
                        this.togglePageSelection(page.pageNumber)
                      }} />`}
                </div>
                ${this.renderPageReview(page)}
              </div>
            `
          )}
        </div>
      </div>
    `
  }
}
