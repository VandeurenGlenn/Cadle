import type { Project, ProjectRecoveryEntry, UUID } from '../types.js'

const MAX_RECOVERY_ENTRIES = 10

const sourceDigest = async (content: unknown) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content)))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// Existing recovery snapshots must not be unexpectedly regenerated after upgrading.
export const legacyOneWireSourceFingerprint = async (project: Project) => {
  const pages = Object.entries(project.pages).filter(([, page]) =>
    page.pageType !== 'onewire' && page.pageType !== 'circuit-schedule' && !page.heatingPlanOf && !page.heatingScheduleOf)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, page]) => [key, page.schema])
  return sourceDigest([pages, project.electricalProfile, project.circuitSpecifications])
}

export const oneWireSourceFingerprint = async (project: Project): Promise<string> => {
  const pages = Object.entries(project.pages).filter(([, page]) =>
    page.pageType !== 'circuit-schedule' && !page.heatingPlanOf && !page.heatingScheduleOf &&
    (page.pageType !== 'onewire' || !page.oneWireOverflowOf || page.oneWireInstallationOf))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, page]) => [
      key, page.pageType, page.pageType === 'onewire' ? null : page.schema,
      page.linkedOneWirePageKey, page.oneWireInstallationOf,
      page.electricalProfile, page.circuitSpecifications, page.mainFuseA, page.oneWirePrompt, page.oneWireTopology
    ])
  return `v2:${await sourceDigest([pages, project.electricalProfile, project.circuitSpecifications,
    project.mainFuseA, project.oneWirePrompt, project.oneWireTopology])}`
}

export const revalidateOneWireRecoveryBaseline = async (project: Project): Promise<boolean> => {
  const baseline = project.oneWireSyncBaseline
  if (!baseline) return false
  const fingerprint = await oneWireSourceFingerprint(project)
  if (baseline === fingerprint) return true
  if (!baseline.startsWith('v2:') && baseline === await legacyOneWireSourceFingerprint(project)) {
    project.oneWireSyncBaseline = fingerprint
    return true
  }
  delete project.oneWireSyncBaseline
  return false
}

export const projectWithRecoveryPoint = (
  project: Project,
  pageKey: UUID,
  label: string
): Project => {
  const { recovery = [], ...snapshot } = project
  const entry: ProjectRecoveryEntry = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    label,
    pageKey,
    project: structuredClone(snapshot)
  }
  return { ...project, recovery: [entry, ...recovery].slice(0, MAX_RECOVERY_ENTRIES) }
}

export const projectFromRecoveryPoint = (project: Project, id: string): { project: Project; pageKey: UUID } => {
  const entry = project.recovery?.find((candidate) => candidate.id === id)
  if (!entry || !entry.project.pages[entry.pageKey]) throw new Error('Dit herstelpunt is niet meer beschikbaar.')
  return {
    project: { ...structuredClone(entry.project), recovery: structuredClone(project.recovery) },
    pageKey: entry.pageKey
  }
}
