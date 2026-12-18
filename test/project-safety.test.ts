import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SAMPLE_KEY, checkDriveProjects, finishRevision, forgetProject, missingProjects, pendingRevision, projectSaved, rememberProject } from '../src/data/project-safety.js'

test('lost folders and partial sets cannot displace Drive backups, intentional deletion can', () => {
  const values = Object.create(null)
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value: Object.defineProperties(values, {
    getItem: {value:(key:string)=>values[key]??null},
    setItem: {value:(key:string,v:string)=>values[key]=v},
    removeItem: {value:(key:string)=>delete values[key]}
  }) })
  Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()})
  localStorage.setItem('cadle.lastOpenProjectKey','a')
  assert.throws(()=>checkDriveProjects([SAMPLE_KEY]))
  assert.throws(()=>checkDriveProjects(['b']))
  rememberProject('b')
  assert.deepEqual(missingProjects(['a']),['b'])
  assert.throws(()=>checkDriveProjects(['a']))
  forgetProject('a')
  checkDriveProjects(['b'])
  projectSaved('b')
  const first = pendingRevision()
  projectSaved('b')
  finishRevision(first)
  assert.ok(pendingRevision())
  finishRevision(pendingRevision())
  assert.equal(pendingRevision(),null)
})
