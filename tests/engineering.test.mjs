import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,cpSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {schema} from '../examples/parcel/rules.mjs'
const {audit,coverage,replaceOnce}=await import('../skills/game-studio/scripts/gates.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return {};throw e})
test('reject dependency cycles, disallowed edges and missing imports',t=>{
 assert.equal(typeof audit,'function','missing module audit')
 const dir=mkdtempSync(join(tmpdir(),'gs-mod-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const write=(name,src)=>writeFileSync(join(dir,name+'.mjs'),src)
 write('a',"import './b.mjs'")
 assert.throws(()=>audit(dir,[]),/b.mjs/)
 write('b','export const n=2')
 audit(dir,[])
 assert.throws(()=>audit(dir,[['a.mjs','b.mjs']]),/forbidden/)
 write('b',"export * from './a.mjs'")
 assert.throws(()=>audit(dir,[]),/cycle/)
})
test('real module boundaries',()=>audit('examples/parcel',[['rules.mjs','play.mjs'],['rules.mjs','node:readline']]))
const fixed={bring:'this.#config.bring',open:'this.#config.open',reward:'this.#config.reward',robot:'this.#ticks+=this.#config.robot'}
test('uncovered, stale and ambiguous mutations block acceptance',()=>{
 assert.throws(()=>coverage({...schema,hidden:{}},fixed),/hidden/)
 assert.throws(()=>coverage(schema,{...fixed,stale:1}),/stale/)
 assert.throws(()=>replaceOnce('a a','a','b'),/unique/)
 assert.throws(()=>replaceOnce('abc','d','b'),/unique/)
})
test('every parcel setting is killed by its own behavioral test',t=>{
 coverage(schema,fixed)
 const dir=mkdtempSync(join(tmpdir(),'gs-mut-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 cpSync('examples/parcel',join(dir,'examples/parcel'),{recursive:true})
 cpSync('tests/parcel.test.mjs',join(dir,'tests/parcel.test.mjs'))
 const path=join(dir,'examples/parcel/rules.mjs'), src=readFileSync(path,'utf8')
 for(const [k,{value}] of Object.entries(schema)){
  // Freeze the X branch where the robot opens the box.
  const target=k==='robot'?'this.#reveal(this.#config.robot)':fixed[k]
  writeFileSync(path,replaceOnce(src,target,k==='robot'?'this.#reveal('+value+')':String(value)))
  const env={...process.env}; delete env.NODE_TEST_CONTEXT; const r=spawnSync(process.execPath,['--test','--test-name-pattern=^effect '+k+'$','tests/parcel.test.mjs'],{cwd:dir,env,encoding:'utf8'})
  assert.equal(r.status,1,k)
  assert.ok(r.stdout.includes(k+' effect')&&r.stdout.includes('AssertionError'),r.stdout)
  t.diagnostic(k+' → effect '+k+' failed as expected')
 }
})


test('built-in import aliases cannot bypass a module boundary',t=>{
 const dir=mkdtempSync(join(tmpdir(),'gs-deps-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 for(const spec of ['fs','fs/promises','node:fs/promises']){
  writeFileSync(join(dir,'rules.mjs'),"import '"+spec+"'")
  assert.throws(()=>audit(dir,[['rules.mjs','node:fs']]),/forbidden/,spec)
 }
})
