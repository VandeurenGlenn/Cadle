import { uiText } from '../../preferences/language.js'
import { LiteElement, customElement, html, property } from '@vandeurenglenn/lite'
import styles from './input-form-dialog.css' with { type: 'css' }
import settingsStyle from './settings-style.css' with { type: 'css' }
import { nothing } from 'lit'

export type InputFormField = {
  name: string
  label: string
  value?: string
  placeholder?: string
  description?: string
  type?: 'text' | 'number' | 'textarea'
  preserveWhitespace?: boolean
  step?: number | 'any'
  required?: boolean
  min?: number
  max?: number
  maxLength?: number
  options?: ReadonlyArray<{ label: string; value: string }>
}

export type InputFormRequest = {
  title: string
  description?: string
  submitLabel?: string
  fields: ReadonlyArray<InputFormField>
  validate?: (values: Record<string, string>) => string | null
}

@customElement('input-form-dialog')
export class InputFormDialog extends LiteElement {
  @property({ type: Boolean }) accessor open = false
  @property({ attribute: false }) accessor request: InputFormRequest | null = null
  @property({ type: String }) accessor error = ''

  static styles = [styles, settingsStyle]
  #resolve: ((values: Record<string, string> | null) => void) | null = null

  show(request: InputFormRequest): Promise<Record<string, string> | null> {
    this.#resolve?.(null)
    this.request = request
    this.error = ''
    this.open = true
    this.toggleAttribute('data-open', true)
    this.setAttribute('aria-hidden', 'false')
    requestAnimationFrame(() => {
      if (!this.open || this.request !== request) return
      // A quick click or fill in another field must take priority over the
      // delayed initial focus. Otherwise text intended for the room name can
      // end up appended to the room ID during the same animation frame.
      if (this.shadowRoot?.activeElement instanceof HTMLElement) return
      const first = this.shadowRoot?.querySelector<HTMLElement>('input, select, textarea') ??
        this.shadowRoot?.querySelector<HTMLElement>('button[type="button"]')
      first?.focus()
    })
    return new Promise((resolve) => {
      this.#resolve = resolve
    })
  }

  #close(values: Record<string, string> | null) {
    this.open = false
    this.toggleAttribute('data-open', false)
    this.setAttribute('aria-hidden', 'true')
    this.#resolve?.(values)
    this.#resolve = null
  }

  #submit = (event: SubmitEvent) => {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    if (!form.reportValidity()) return
    const values: Record<string, string> = {}
    for (const field of this.request?.fields ?? []) {
      const control = form.elements.namedItem(field.name)
      if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
        values[field.name] = field.preserveWhitespace ? control.value : control.value.trim()
      }
    }
    this.error = this.request?.validate?.(values) ?? ''
    if (!this.error) this.#close(values)
  }

  render() {
    const request = this.request
    if (!this.open || !request) return html``
    return html`
      <form @submit=${this.#submit}>
        <div>
          <h2>${request.title}</h2>
          ${request.description ? html`<p>${request.description}</p>` : ''}
        </div>
        <div class="fields">
          ${request.fields.map(
            (field) => html`
              <label>
                <span>${field.label}</span>
                ${field.options
                  ? html`<select
                      name=${field.name}
                      ?required=${field.required}>
                      ${field.options.map(
                        (option) =>
                          html`<option
                            value=${option.value}
                            ?selected=${option.value === field.value}>
                            ${option.label}
                          </option>`
                      )}
                    </select>`
                  : field.type === 'textarea'
                    ? html`<textarea
                        name=${field.name}
                        rows="3"
                        .value=${field.value ?? ''}
                        placeholder=${field.placeholder ?? ''}
                        ?required=${field.required}
                        maxlength=${field.maxLength ?? nothing}></textarea>`
                    : html`<input
                        name=${field.name}
                        type=${field.type ?? 'text'}
                        step=${field.step ?? 1}
                        .value=${field.value ?? ''}
                        placeholder=${field.placeholder ?? ''}
                        ?required=${field.required}
                        min=${field.min ?? ''}
                        max=${field.max ?? ''}
                        maxlength=${field.maxLength ?? nothing} />`}
                ${field.description ? html`<small>${field.description}</small>` : ''}
              </label>
            `
          )}
        </div>
        ${this.error
          ? html`<div
              class="error"
              role="alert">
              ${this.error}
            </div>`
          : ''}
        <div class="actions">
          <button
            type="button"
            @click=${() => this.#close(null)}>
            ${uiText('Cancel', 'Annuleren')}
          </button>
          <button
            class="primary"
            type="submit">
            ${request.submitLabel ?? uiText('Save', 'Opslaan')}
          </button>
        </div>
      </form>
    `
  }
}
