import type { Project } from '../types.js'
import { electricalSettingsPageKey, linkedGroundplanPageKeys } from '../data/page-operations.js'

export const circuitScheduleProject = (project: Project, settingsKey?: string): Project => {
  if (!settingsKey) return project
  const settings = project.pages[settingsKey]
  if (!settings) throw new Error('De installatie van het kringenoverzicht bestaat niet meer.')
  const legacy = settings.pageType === 'onewire'
    ? linkedGroundplanPageKeys(project, settingsKey).map((key) => project.pages[key])
      .find((page) => page.electricalProfile || page.circuitSpecifications || page.oneWireTopology)
    : undefined
  return {
    ...project,
    electricalProfile: settings.electricalProfile ?? legacy?.electricalProfile ?? project.electricalProfile,
    circuitSpecifications: settings.circuitSpecifications ?? legacy?.circuitSpecifications ?? project.circuitSpecifications,
    oneWireTopology: settings.oneWireTopology ?? legacy?.oneWireTopology ?? project.oneWireTopology,
    circuitScheduleLayout: settings.circuitScheduleLayout,
    pages: Object.fromEntries(Object.entries(project.pages).filter(([key, page]) =>
      key === settingsKey || page.circuitScheduleOf === settingsKey || electricalSettingsPageKey(project, key) === settingsKey))
  }
}

export const legacyCircuitScheduleProject = (project: Project, scopedKeys: ReadonlySet<string>): Project => ({
  ...project,
  pages: Object.fromEntries(Object.entries(project.pages).filter(([key, page]) =>
    !page.circuitScheduleOf && !scopedKeys.has(electricalSettingsPageKey(project, key) ?? '')))
})

export const mergeCircuitScheduleProject = (
  project: Project, original: Project, updated: Project, settingsKey?: string
): Project => {
  if (!settingsKey) return updated
  if (!project.pages[settingsKey]) throw new Error('De installatie van het kringenoverzicht bestaat niet meer.')
  const pages = { ...project.pages }
  for (const [key, page] of Object.entries(updated.pages)) {
    if (original.pages[key] !== page) pages[key] = page
  }
  const settings = { ...pages[settingsKey] }
  if (updated.electricalProfile !== original.electricalProfile) settings.electricalProfile = updated.electricalProfile
  if (updated.circuitSpecifications !== original.circuitSpecifications) settings.circuitSpecifications = updated.circuitSpecifications
  if (updated.oneWireTopology !== original.oneWireTopology) settings.oneWireTopology = updated.oneWireTopology
  if (updated.circuitScheduleLayout !== original.circuitScheduleLayout) settings.circuitScheduleLayout = updated.circuitScheduleLayout
  pages[settingsKey] = settings
  return { ...project, pages }
}
