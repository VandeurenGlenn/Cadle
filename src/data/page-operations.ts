import { addPage, getProjectData, setProjectData } from '../api/project.js'
import type { PageType, Project, UUID } from '../types.js'
import { nativeStateForProjectPage } from '../editor/model/document-state.js'
import { normalizeElectricalProfile } from '../editor/electrical-profile.js'

export const oneWireInstallationRootKey = (project: Project, pageKey: string): string | null => {
  const first = project.pages[pageKey]
  let key = first?.pageType === 'groundplan' ? first.linkedOneWirePageKey : pageKey
  const visited = new Set<string>()
  while (key && project.pages[key]?.pageType === 'onewire' && !visited.has(key)) {
    visited.add(key)
    const page = project.pages[key]
    const parent = page.oneWireInstallationOf ?? page.oneWireOverflowOf
    if (!parent) return key
    key = parent
  }
  return null
}

export const installationOneWirePageKeys = (project: Project, pageKey: string): string[] => {
  const rootKey = oneWireInstallationRootKey(project, pageKey)
  if (!rootKey) return []
  return Object.keys(project.pages).filter((key) =>
    project.pages[key].pageType === 'onewire' && oneWireInstallationRootKey(project, key) === rootKey)
}

const hasManualOneWireSheets = (project: Project, pageKey: string): boolean =>
  installationOneWirePageKeys(project, pageKey).some((key) => Boolean(project.pages[key].oneWireInstallationOf))

export const linkedGroundplanPageKeys = (project: Project, oneWirePageKey: string): string[] => {
  const rootKey = oneWireInstallationRootKey(project, oneWirePageKey)
  if (!rootKey) return []
  return Object.entries(project.pages)
    .filter(([key, page]) =>
      page.pageType === 'groundplan' && !page.heatingPlanOf && !page.heatingScheduleOf &&
      oneWireInstallationRootKey(project, key) === rootKey
    )
    .map(([key]) => key)
}

export const electricalSettingsPageKey = (project: Project, pageKey: string): string | undefined => {
  const page = project.pages[pageKey]
  if (page?.pageType === 'groundplan' && !page.heatingPlanOf && !page.heatingScheduleOf) {
    return oneWireInstallationRootKey(project, pageKey) ?? pageKey
  }
  if (page?.pageType !== 'onewire') return undefined
  const rootKey = oneWireInstallationRootKey(project, pageKey)
  if (!rootKey) return undefined
  const root = project.pages[rootKey]
  return linkedGroundplanPageKeys(project, rootKey).length || hasManualOneWireSheets(project, rootKey) ||
    root.electricalProfile || root.circuitSpecifications || root.mainFuseA !== undefined || root.oneWirePrompt || root.oneWireTopology
    ? rootKey : undefined
}

const moveCircuitSchedule = (project: Project, pages: Project['pages'], from: string, to: string) => {
  if (from === to) return
  const schedules = Object.entries(project.pages).filter(([, page]) => page.circuitScheduleOf === from)
  if (!schedules.length) return
  if (Object.values(project.pages).some((page) => page.circuitScheduleOf === to) ||
      (pages[from].circuitScheduleLayout && pages[to].circuitScheduleLayout)) {
    throw new Error('Beide installaties hebben een kastlayout. Verwijder eerst een van de kringenoverzichten voordat je ze koppelt.')
  }
  const sourceProfile = project.pages[from].electricalProfile ?? project.electricalProfile
  const targetProfile = project.pages[to].electricalProfile
  if (targetProfile && JSON.stringify(normalizeElectricalProfile(sourceProfile).boards) !==
      JSON.stringify(normalizeElectricalProfile(targetProfile).boards)) {
    throw new Error('De kasten van beide installaties verschillen. Maak de kasten eerst gelijk voordat je het kringenoverzicht verplaatst.')
  }
  const sourceCircuits = project.pages[from].circuitSpecifications ?? project.circuitSpecifications ?? {}
  const targetCircuits = project.pages[to].circuitSpecifications ?? {}
  if (Object.entries(sourceCircuits).some(([id, source]) => {
    const target = targetCircuits[id]
    return target && ((source.boardId ?? 'main') !== (target.boardId ?? 'main') ||
      (source.railId ?? 'rail-1') !== (target.railId ?? 'rail-1'))
  })) throw new Error('De kringindelingen van beide installaties verschillen. Maak ze eerst gelijk voordat je het kringenoverzicht verplaatst.')
  for (const [key, page] of schedules) pages[key] = { ...page, circuitScheduleOf: to }
  if (pages[from].circuitScheduleLayout) {
    pages[to] = { ...pages[to], circuitScheduleLayout: pages[from].circuitScheduleLayout }
    const { circuitScheduleLayout: _layout, ...source } = pages[from]
    pages[from] = source
  }
}

export const explicitLinkedPageKey = (project: Project, pageKey: string): string | null => {
  const page = project.pages[pageKey]
  if (page?.pageType === 'groundplan') {
    if (page.linkedOneWirePageKey === undefined) return null
    return oneWireInstallationRootKey(project, pageKey) ?? ''
  }
  if (page?.pageType === 'onewire') {
    return linkedGroundplanPageKeys(project, pageKey)[0] ??
      (electricalSettingsPageKey(project, pageKey) ? '' : null)
  }
  return null
}

export const oneWireGenerationPageKeys = (project: Project, rootKey: string): string[] => {
  rootKey = oneWireInstallationRootKey(project, rootKey) ?? rootKey
  const keys = new Set([rootKey])
  for (const key of keys) {
    for (const [childKey, page] of Object.entries(project.pages)) {
      if (page.pageType === 'onewire' && !page.oneWireInstallationOf && page.oneWireOverflowOf === key) keys.add(childKey)
    }
  }
  return [...keys]
}

export const redundantOneWirePageKeys = (
  project: Project, previousKeys: readonly string[], usedKeys: ReadonlySet<string>
): string[] => {
  const generatedKeys = new Set([...usedKeys].flatMap((key) =>
    nativeStateForProjectPage(project, key)?.shapes.flatMap((shape) => shape.generationKey ? [shape.generationKey] : []) ?? []))
  return previousKeys.filter((key) => {
    const page = project.pages[key]
    if (usedKeys.has(key) || page?.pageType !== 'onewire') return false
    if (page.oneWireInstallationOf) return false
    const objects = page.schema.objects
    if (!objects.length) return true
    if (objects.length !== 1 || !('kind' in objects[0]) || objects[0].kind !== 'cadle-native-svg-document' ||
      !('payload' in objects[0])) return false
    const payload = objects[0].payload
    if (!payload || typeof payload !== 'object' || !('shapes' in payload) || !Array.isArray(payload.shapes)) return false
    const shapes = nativeStateForProjectPage(project, key)?.shapes
    return Boolean(shapes && shapes.length === payload.shapes.length && shapes.every((shape) =>
      !shape.locked && (shape.sourceLink?.role === 'overflow-reference' ||
        (shape.kind === 'text' && shape.generationKey && shape.sourceLink?.role.startsWith('sheet-reference:')) ||
        Boolean(shape.generationKey && generatedKeys.has(shape.generationKey)))))
  })
}

const oneWirePageKey = (project: Project, groundPlanPageKey?: string): string | null => {
  const pages = Object.entries(project.pages ?? {})
  if (!groundPlanPageKey) {
    return pages.find(([, page]) => page.pageType === 'onewire' && !page.oneWireOverflowOf && !page.oneWireInstallationOf)?.[0] ?? null
  }
  return oneWireInstallationRootKey(project, groundPlanPageKey)
}

export const linkGroundPlanToOneWirePage = (
  project: Project, groundPlanPageKey: string, oneWirePageKey: string
): Project => {
  const rootKey = oneWireInstallationRootKey(project, oneWirePageKey)
  if (!rootKey || project.pages[groundPlanPageKey]?.pageType !== 'groundplan') throw new Error('Kies een geldig situatieblad en een geldige installatie.')
  oneWirePageKey = rootKey
  const pages = { ...project.pages }
  const previousSettingsPages = Object.entries(pages)
    .filter(([key, page]) =>
      key !== groundPlanPageKey && page.pageType === 'groundplan' &&
      oneWireInstallationRootKey(project, key) === oneWirePageKey
    )
    .map(([, page]) => page)
  previousSettingsPages.push(pages[groundPlanPageKey])
  const oneWirePage = pages[oneWirePageKey]
  pages[groundPlanPageKey] = {
    ...pages[groundPlanPageKey],
    linkedOneWirePageKey: oneWirePageKey as UUID
  }
  pages[oneWirePageKey] = {
    ...oneWirePage,
    electricalProfile: oneWirePage.electricalProfile ??
      previousSettingsPages.find((page) => page?.electricalProfile)?.electricalProfile,
    circuitSpecifications: oneWirePage.circuitSpecifications ??
      previousSettingsPages.find((page) => page?.circuitSpecifications)?.circuitSpecifications,
    mainFuseA: oneWirePage.mainFuseA ??
      previousSettingsPages.find((page) => page?.mainFuseA !== undefined)?.mainFuseA,
    oneWirePrompt: oneWirePage.oneWirePrompt ??
      previousSettingsPages.find((page) => page?.oneWirePrompt)?.oneWirePrompt,
    oneWireTopology: oneWirePage.oneWireTopology ??
      previousSettingsPages.find((page) => page?.oneWireTopology)?.oneWireTopology
  }
  if (electricalSettingsPageKey(project, groundPlanPageKey) === groundPlanPageKey) {
    moveCircuitSchedule(project, pages, groundPlanPageKey, oneWirePageKey)
  }
  return { ...project, pages }
}

export const linkOneWirePageToInstallation = (project: Project, pageKey: string, targetKey: string): Project => {
  const page = project.pages[pageKey]
  const rootKey = oneWireInstallationRootKey(project, targetKey)
  if (page?.pageType !== 'onewire' || !rootKey) throw new Error('Kies een geldig eendraadsblad en een geldige installatie.')
  const oldRoot = oneWireInstallationRootKey(project, pageKey)
  if (targetKey !== pageKey && rootKey === pageKey) throw new Error('Een installatie kan niet aan haar eigen vervolgblad worden gekoppeld.')
  const source = project.pages[oldRoot ?? pageKey]
  const { oneWireInstallationOf, oneWireOverflowOf, oneWireContinuationIndex, ...standalone } = page
  const next = targetKey === pageKey
    ? {
        ...standalone,
        electricalProfile: structuredClone(source.electricalProfile),
        circuitSpecifications: structuredClone(source.circuitSpecifications),
        mainFuseA: source.mainFuseA,
        oneWirePrompt: source.oneWirePrompt,
        oneWireTopology: structuredClone(source.oneWireTopology)
      }
    : { ...standalone, oneWireInstallationOf: rootKey as UUID }
  const target = project.pages[rootKey]
  const pages = {
    ...project.pages,
    [rootKey]: targetKey === pageKey ? target : {
      ...target,
      electricalProfile: target.electricalProfile ?? structuredClone(source.electricalProfile),
      circuitSpecifications: target.circuitSpecifications ?? structuredClone(source.circuitSpecifications),
      mainFuseA: target.mainFuseA ?? source.mainFuseA,
      oneWirePrompt: target.oneWirePrompt ?? source.oneWirePrompt,
      oneWireTopology: target.oneWireTopology ?? structuredClone(source.oneWireTopology)
    },
    [pageKey]: next
  }
  if (oldRoot === pageKey && rootKey !== pageKey) moveCircuitSchedule(project, pages, pageKey, rootKey)
  return { ...project, pages }
}

type OneWirePageOperations = {
  addPage: (
    projectKey: UUID,
    pageName: string,
    schema: { version: string; objects: object[] },
    pageType: PageType
  ) => Promise<UUID>
  getProjectData: (projectKey: UUID) => Promise<Project>
  setProjectData: (projectKey: UUID, project: Project) => Promise<unknown>
}

export const ensureOneWirePage = async (
  projectKey: UUID,
  currentProject: Project,
  operations: OneWirePageOperations = { addPage, getProjectData, setProjectData },
  groundPlanPageKey?: string
): Promise<{ project: Project; pageKey: string } | null> => {
  if (groundPlanPageKey && currentProject.pages[groundPlanPageKey]?.pageType !== 'groundplan') return null
  const existing = oneWirePageKey(currentProject, groundPlanPageKey)
  if (existing) {
    if (!groundPlanPageKey || currentProject.pages[groundPlanPageKey]?.linkedOneWirePageKey === existing) {
      return { project: currentProject, pageKey: existing }
    }
    const project = linkGroundPlanToOneWirePage(currentProject, groundPlanPageKey, existing)
    await operations.setProjectData(projectKey, project)
    return { project, pageKey: existing }
  }

  const pageName = groundPlanPageKey
    ? `One-wire diagram · ${currentProject.pages[groundPlanPageKey].name}`
    : 'One-wire diagram'
  const pageKey = await operations.addPage(
    projectKey,
    pageName,
    { version: 'native-svg-1', objects: [] },
    'onewire'
  )
  let project = await operations.getProjectData(projectKey)
  if (project.pages?.[pageKey]?.pageType !== 'onewire') return null
  if (groundPlanPageKey) {
    project = linkGroundPlanToOneWirePage(project, groundPlanPageKey, pageKey)
    await operations.setProjectData(projectKey, project)
  }
  return { project, pageKey }
}
