import type { Project } from '../types.js'

export type ImportedProject = Project & { projectKey: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Validate before asking to overwrite, regardless of how the project arrived. */
export function parseImportedProject(value: unknown): ImportedProject {
  if (!isRecord(value) || typeof value.projectKey !== 'string' ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.projectKey) ||
    typeof value.name !== 'string' || !value.name.trim() || !isRecord(value.pages)) {
    throw new Error('Invalid Cadle project')
  }
  const pages = Object.values(value.pages)
  if (!pages.length || pages.some(page => !isRecord(page) || typeof page.name !== 'string' ||
    !isRecord(page.schema) || typeof page.schema.version !== 'string' || !Array.isArray(page.schema.objects))) {
    throw new Error('Invalid Cadle project pages')
  }
  return value as unknown as ImportedProject
}
