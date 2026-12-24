import type { Project } from '../types.js'

export type SharedProject = Project & { projectKey: string }
export type ProjectShareLink = { hash: string; key: string }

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
  if (content.length < 29) throw new Error('Invalid shared project')
  const rawKey = decode(encodedKey)
  if (rawKey.length !== 32) throw new Error('Invalid share key')
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt'])
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: content.slice(0, 12) }, key, content.slice(12))
  const project: unknown = JSON.parse(new TextDecoder().decode(plaintext))
  if (!project || typeof project !== 'object' || Array.isArray(project)) throw new Error('Invalid shared project')
  const candidate = project as Partial<SharedProject>
  if (typeof candidate.projectKey !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(candidate.projectKey) || typeof candidate.name !== 'string' ||
      !candidate.name || !candidate.pages || typeof candidate.pages !== 'object' || Array.isArray(candidate.pages) ||
      Object.keys(candidate.pages).length === 0) throw new Error('Invalid shared project')
  for (const page of Object.values(candidate.pages)) {
    if (!page || typeof page !== 'object' || typeof page.name !== 'string' ||
        !page.schema || typeof page.schema.version !== 'string' || !Array.isArray(page.schema.objects)) {
      throw new Error('Invalid shared project page')
    }
  }
  return candidate as SharedProject
}
