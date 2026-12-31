import { parseImportedProject, type ImportedProject } from '../data/project-import.js'

export type SharedProject = ImportedProject
export type ProjectShareLink = { hash: string; key: string }
export const MAX_SHARED_PROJECT_BYTES = 20 * 1024 * 1024
export const MAX_ENCRYPTED_PROJECT_BYTES = MAX_SHARED_PROJECT_BYTES + 28 // 12-byte IV + 16-byte GCM tag

const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const decode = (value: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid share key')
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (char) => char.charCodeAt(0))
}

export const makeProjectShareUrl = (base: string, link: ProjectShareLink) => {
  const url = new URL(base)
  url.hash = `!/share?hash=${encodeURIComponent(link.hash)}&key=${link.key}`
  return url.toString()
}

export const parseProjectShareHash = (hash: string): ProjectShareLink => {
  const query = hash.startsWith('#!/share?') ? hash.slice('#!/share?'.length) : ''
  const params = new URLSearchParams(query)
  const address = params.get('hash') ?? ''
  const key = params.get('key') ?? ''
  if (!/^[A-Za-z0-9]{10,256}$/.test(address) || decode(key).length !== 32) throw new Error('Invalid project share link')
  return { hash: address, key }
}

export const encryptSharedProject = async (project: SharedProject) => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const rawKey = new Uint8Array(await crypto.subtle.exportKey('raw', key))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(JSON.stringify(project))
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext))
  const content = new Uint8Array(iv.length + encrypted.length)
  content.set(iv)
  content.set(encrypted, iv.length)
  return { key: encode(rawKey), content }
}

export const decryptSharedProject = async (content: Uint8Array, encodedKey: string): Promise<SharedProject> => {
  if (content.length < 29 || content.length > MAX_ENCRYPTED_PROJECT_BYTES) throw new Error('Invalid shared project size')
  const rawKey = decode(encodedKey)
  if (rawKey.length !== 32) throw new Error('Invalid share key')
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt'])
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: content.slice(0, 12) }, key, content.slice(12))
  return parseImportedProject(JSON.parse(new TextDecoder().decode(plaintext)))
}

/** The transport may receive ciphertext and a neutral path, never plaintext or the capability key. */
export const broadcastEncryptedProject = async (
  project: SharedProject,
  broadcast: (path: string, value: { content: Uint8Array; chunkSize: number }) => Promise<string>
): Promise<ProjectShareLink> => {
  parseImportedProject(project)
  if (new TextEncoder().encode(JSON.stringify(project)).length > MAX_SHARED_PROJECT_BYTES) {
    throw new RangeError('Project is too large to share')
  }
  const { content, key } = await encryptSharedProject(project)
  const hash = await broadcast('cadle-project', { content, chunkSize: 64 * 1024 })
  return { hash, key }
}
