import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
const {Parcel,schema}=await import('../examples/parcel/rules.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND') return {};throw e})
test('Z/X/Y: timed reveal, no duplicate, recover, rollback',()=>{
 assert.equal(typeof Parcel,'function','missing parcel session')
 for (const [mode,ticks] of [['Z',5],['X',3],['Y',4]]) {
  let p=new Parcel(mode)
  assert.throws(()=>p.act('next'))
  assert.throws(()=>p.act(mode==='Y'?'bring':'open'))
  assert.equal(p.view().cash,0)
  if(mode!=='Y')p.act('bring')
  if(mode!=='X')p.act('open')
  assert.deepEqual(p.view(),{ticks,cash:5,phase:'paid'})
  assert.throws(()=>p.act('open'))
  p.act('next')
  assert.equal(p.view().cash,5)
 }
 assert.equal(new Parcel().view().phase,'waiting')
})
const probes={bring:['Z','bring','ticks'],open:['Y','open','ticks'],robot:['X','bring','ticks'],reward:['Y','open','cash']}
test('parameter inventory',()=>assert.deepEqual(Object.keys(schema).sort(),Object.keys(probes).sort()))
for(const [key,[mode,cmd,metric]] of Object.entries(probes))test('effect '+key,()=>{
 const {min,max,value}=schema[key]
 function result(v){return new Parcel(mode,{[key]:v}).act(cmd)[metric]}
 for(const v of [min,value,value+1,max])assert.equal(result(v)-result(value),v-value,key+' effect')
 for(const v of [min-1,max+1,2.5,'1',null])assert.throws(()=>result(v),new RegExp(key))
})
test('atomic load and combinations',()=>{
 const p=new Parcel('Y',{robot:2,open:5,reward:3})
 assert.throws(()=>new Parcel('Q'))
 assert.throws(()=>new Parcel('Z',{speed:3}),/speed/)
 assert.deepEqual(p.act('open'),{ticks:7,cash:3,phase:'paid'})
})
test('playable CLI: help, recovery and optional hint',()=>{
 const run=(...args)=>spawnSync(process.execPath,['examples/parcel/play.mjs',...args],{input:'help\nopen\nopen\nquit\n',encoding:'utf8'})
 assert.match(run('Y').stdout,/Подсказка/)
 const plain=run('Y','--plain')
 assert.equal(plain.status,0)
 assert.doesNotMatch(plain.stdout,/Подсказка/)
 assert.match(plain.stdout,/Находка.*5/)
 assert.match(plain.stdout,/Нельзя/)
 assert.notEqual(run('W').status,0)
})
import {spawn} from 'node:child_process'
test('quit exits while input remains open',async t=>{
 const child=spawn(process.execPath,['examples/parcel/play.mjs','Y'])
 t.after(()=>child.kill())
 const done=new Promise(resolve=>child.on('exit',resolve))
 child.stdin.write('open\nquit\n')
 const timer=setTimeout(()=>child.kill(),2500)
 assert.equal(await done,0,'quit must not wait for EOF')
 clearTimeout(timer)
})
