import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decryptSharedProject,
  broadcastEncryptedProject,
  MAX_ENCRYPTED_PROJECT_BYTES,
  encryptSharedProject,
  makeProjectShareUrl,
  parseProjectShareHash,
  type SharedProject
} from '../src/sharing/project-share-link.ts'

const project: SharedProject = {
  projectKey: '00000000-0000-4000-8000-000000000001',
  uuid: '00000000-0000-4000-8000-000000000001',
  creationTime: 1,
  name: 'Private project',
  customer: { name: '', lastname: '' },
  installer: { name: '', lastname: '' },
  company: '',
  address: { street: '', number: '', postalCode: '', city: '' },
  pages: {
    '00000000-0000-4000-8000-000000000002': {
      creationTime: 1, name: 'Plan', schema: { version: '6.0.0', objects: [] }
    }
  }
}

test('share links round-trip encrypted projects without putting project data in the link', async () => {
  const { content, key } = await encryptSharedProject(project)
  const url = makeProjectShareUrl('https://cadle.example/app/#!/editor', { hash: 'HG4AASBH4G2CAYQTD5MWNC72', key })
  assert.ok(!url.includes(project.name))
  assert.ok(!new TextDecoder().decode(content).includes(project.name))
  const parsed = parseProjectShareHash(new URL(url).hash)
  assert.deepEqual(await decryptSharedProject(content, parsed.key), project)
})

test('rejects altered data, wrong keys and invalid links or project pages', async () => {
  const { content, key } = await encryptSharedProject(project)
  const other = await encryptSharedProject(project)
  await assert.rejects(decryptSharedProject(content, other.key))
  content[content.length - 1] ^= 1
  await assert.rejects(decryptSharedProject(content, key))
  assert.throws(() => parseProjectShareHash('#!/share?hash=bad&key=bad'))
  const malformed = await encryptSharedProject({ ...project, pages: {} })
  await assert.rejects(decryptSharedProject(malformed.content, malformed.key))
})

test('the actual transport callback receives only ciphertext and never the project or capability key', async () => {
  const confidential = { ...project, customer: { name: 'CONFIDENTIAL CLIENT', lastname: 'Confidential name' } }
  let packet: { content: Uint8Array; chunkSize: number } | undefined
  let route: string | undefined
  const link = await broadcastEncryptedProject(confidential, async (path, value) => {
    packet = value; route = path
    return 'HG4AASBH4G2CAYQTD5MWNC72'
  })
  assert.equal(route, 'cadle-project')
  assert.deepEqual(Object.keys(packet!).sort(), ['chunkSize', 'content'])
  assert.ok(!new TextDecoder().decode(packet!.content).includes(confidential.customer.name))
  assert.ok(!JSON.stringify(packet).includes(link.key))
  assert.deepEqual(await decryptSharedProject(packet!.content, link.key), confidential)
  await assert.rejects(broadcastEncryptedProject({ ...project, pages: {} }, async () => {
    assert.fail('an invalid project must not start a transport')
  }))
  await assert.rejects(decryptSharedProject(new Uint8Array(MAX_ENCRYPTED_PROJECT_BYTES + 1), link.key), /size/)
})
