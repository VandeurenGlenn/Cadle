import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { createStandaloneServer, standaloneAsset } from '../scripts/standalone.mjs'

test('standalone serves only files inside the static root and survives malformed URLs', async () => {
  const directory=mkdtempSync(join(tmpdir(),'cadle-static-')), root=join(directory,'www')
  mkdirSync(root); mkdirSync(join(root,'sub')); mkdirSync(join(directory,'www-elsewhere'))
  writeFileSync(join(root,'index.html'),'index'); writeFileSync(join(root,'sub','index.html'),'sub')
  writeFileSync(join(root,'a b.svg'),'<svg/>'); writeFileSync(join(directory,'www-elsewhere','private.txt'),'hidden')
  symlinkSync(join(directory,'www-elsewhere'),join(root,'external'))
  symlinkSync(join(root,'a b.svg'),join(root,'internal.svg'))
  const server=createStandaloneServer(root)
  try {
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
    const port=(server.address() as {port:number}).port
    const response=(path:string,method='GET')=>new Promise<{status:number,body:string,length:string|undefined}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path,method},res=>{let body='';res.setEncoding('utf8');res.on('data',d=>body+=d);res.on('end',()=>resolve({status:res.statusCode!,body,length:res.headers['content-length']}))});req.on('error',reject);req.end()
    })
    assert.equal((await response('/')).body,'index')
    assert.equal((await response('/sub/')).body,'sub')
    assert.equal((await response('/a%20b.svg?ignored=true')).body,'<svg/>')
    assert.equal((await response('/internal.svg')).status,200)
    for (const path of ['/%','/%ZZ','/%00','/../www-elsewhere/private.txt','/%2e%2e/www-elsewhere/private.txt','/external/private.txt','/%5c..%5c']) {
      assert.equal(standaloneAsset(root,path),null,path)
      assert.equal((await response(path)).status,404,path)
    }
    const head=await response('/','HEAD');assert.equal(head.body,'');assert.equal(head.length,'5')
    assert.equal((await response('/','POST')).status,405)
    assert.equal((await response('/')).body,'index')
  } finally { await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));rmSync(directory,{recursive:true,force:true}) }
})
