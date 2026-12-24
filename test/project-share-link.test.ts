import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decryptSharedProject,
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
