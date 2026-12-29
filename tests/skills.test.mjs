import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync,readdirSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
const root=process.env.STUDIO_SKILLS||'skills'
const read=p=>readFileSync(p,'utf8')
const names=['studio','docs','concept','market','idea-review','design-workshop','simulation','qa','playtest'].map(n=>'game-'+n)
for(const name of names)test(name+' discoverable, shared protocol and working links',()=>{
 const dir=join(root,name)
 const s=read(join(dir,'SKILL.md'))
 assert.equal(s.split('\n')[0].trim(),'---')
 assert.ok(s.includes('name: '+name)&&/^description: .+/m.test(s))
 assert.match(s,/references\/protocol.md/)
 for(const file of readdirSync(dir,{recursive:true}).filter(f=>f.endsWith('.md'))){
  const path=join(dir,file)
  for(const [,link] of read(path).replace(/\x60{3}[^]*?\x60{3}/g,'').matchAll(/\]\(([^ )]+)\)/g)){
   if(!link.includes('://'))assert.ok(existsSync(resolve(dirname(path),link.split('#')[0])),path+' → '+link)
  }
 }
})
test('all commands routed, dependencies visible',()=>{
 const studio=read(join(root,'game-studio/SKILL.md'))
 for(const n of names.slice(1))assert.ok(studio.includes('$'+n),n)
 for(const [doc,dep] of [['game-concept/SKILL.md','lplan'],['game-qa/SKILL.md','chaos-testing'],['game-studio/references/engineering.md','test-driven-development'],['game-design-workshop/SKILL.md','критик'],['game-playtest/SKILL.md','наблюд'],['game-simulation/SKILL.md','стратег']])assert.ok(read(join(root,doc)).includes(dep),dep)
})
test('example navigation',()=>{
 const dir='examples/parcel'
 for(const file of readdirSync(dir,{recursive:true}).filter(f=>f.endsWith('.md'))){
  const path=join(dir,file)
  for(const [,link] of read(path).replace(/\x60{3}[^]*?\x60{3}/g,'').matchAll(/\]\(([^ )]+)\)/g))assert.ok(existsSync(resolve(dirname(path),link)),path+' → '+link)
 }
})

