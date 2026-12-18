export const SAMPLE_KEY = '00000000-0000-4000-8000-000000000101'
const knownPrefix = 'cadle.known-project.'
const pendingKey = 'cadle.drive.pending'

export const requestProjectPersistence = async () => {
  try {
    const storage = navigator.storage
    return (await storage?.persisted?.()) || Boolean(await storage?.persist?.())
  } catch {
    return false
  }
}

// Keep independent markers so a missing directory cannot silently reset the baseline.
export const rememberProject = (key: string) => {
  if (key === SAMPLE_KEY) return
  try {
    localStorage.setItem(knownPrefix + key, '1')
  } catch (error) {
    console.warn('Projectregistratie mislukt', error)
  }
}

export const forgetProject = (key: string) => {
  localStorage.removeItem(knownPrefix + key)
  if (localStorage.getItem('cadle.lastOpenProjectKey') === key) {
    localStorage.removeItem('cadle.lastOpenProjectKey')
    localStorage.removeItem('cadle.lastOpenPageKey')
  }
}

export const missingProjects = (keys: string[]) => {
  const available = new Set(keys)
  const expected = new Set(Object.keys(localStorage).filter(k => k.startsWith(knownPrefix)).map(k => k.slice(knownPrefix.length)))
  const last = localStorage.getItem('cadle.lastOpenProjectKey')
  if (last) expected.add(last)
  return [...expected].filter(key => key !== SAMPLE_KEY && !available.has(key))
}

export const projectSaved = (key: string) => {
  if (key === SAMPLE_KEY) return
  rememberProject(key)
  try {
    localStorage.setItem(pendingKey, crypto.randomUUID())
    window.dispatchEvent(new Event('cadle-project-saved'))
  } catch (error) {
    console.warn('Drive-back-up kon niet worden ingepland', error)
  }
}

export const pendingRevision = () => localStorage.getItem(pendingKey)
export const finishRevision = (revision: string | null) => {
  if (revision && revision === pendingRevision()) localStorage.removeItem(pendingKey)
}

export const checkDriveProjects = (keys: string[]) => {
  if (!keys.some(key => key !== SAMPLE_KEY) || missingProjects(keys).length) {
    throw new Error('Drive-back-up gestopt omdat projecten ontbreken. Controleer je vorige back-up in Instellingen.')
  }
}
