export type Language = 'en' | 'nl'
const storageKey = 'cadle.language'

export const parseLanguage = (value: unknown): Language => value === 'nl' ? 'nl' : 'en'

function initialLanguage(): Language {
  try {
    return parseLanguage(globalThis.localStorage?.getItem(storageKey))
  } catch {
    return 'en'
  }
}

export let language = initialLanguage()
if (typeof document !== 'undefined') document.documentElement.lang = language

export const uiText = (english: string, dutch: string): string => language === 'nl' ? dutch : english

export function setLanguage(value: string): boolean {
  language = parseLanguage(value)
  document.documentElement.lang = language
  try {
    localStorage.setItem(storageKey, language)
    return true
  } catch {
    return false
  }
}
