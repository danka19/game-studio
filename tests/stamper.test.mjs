import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {tmpdir,homedir} from 'node:os'
import {readFileSync,writeFileSync,mkdtempSync,rmSync,cpSync} from 'node:fs'
import {replaceOnce} from '../skills/game-studio/scripts/gates.mjs'
test('The Stamper: isolated real loader and four fixed-value mutants',t=>{
 const dir=mkdtempSync(join(tmpdir(),'studio-balance-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const browser=join(dir,'browser-prototype')
 cpSync(join(process.env.STAMPER_ROOT||join(homedir(),'Documents/stamp-room'),'browser-prototype'),browser,{recursive:true})
 const env={...process.env};delete env.NODE_TEST_CONTEXT
 const run=()=>spawnSync(process.execPath,['--test','--test-reporter=spec',resolve('tests/fixtures/dynamic-balance.mjs')],{cwd:dir,encoding:'utf8',env})
 const base=run()
 assert.equal(base.status,0,base.stdout+base.stderr)
 assert.match(base.stdout,/pass 4/)
 for(const [file,field,expr,value] of [
  ['calculation','pressure.dismissal','balance.pressure.dismissal','5'],
  ['game','pressure.relief','balance.pressure.relief','2'],
  ['finance','finance.cut_at','config.cut_at',"'60'"],
  ['finance','finance.minimum','config.minimum',"'30'"]
 ]){
  const path=join(browser,file+'.mjs'),src=readFileSync(path,'utf8')
  writeFileSync(path,replaceOnce(src,expr,value))
  const r=run()
  writeFileSync(path,src)
  assert.equal(r.status,1,r.stdout)
  assert.match(r.stdout,/fail 1/)
  assert.match(r.stdout,/pass 3/)
  assert.ok(r.stdout.includes('✖ '+field+' ')&&r.stdout.includes('AssertionError'),r.stdout)
  t.diagnostic(file+' → '+field+' fixed at '+value+' → '+r.stdout.split('AssertionError')[1].split('\n')[0]+' (1 failed, 3 passed)')
 }
 assert.equal(run().status,0)
})
