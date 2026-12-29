import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {audit} from '../skills/game-studio/scripts/gates.mjs'
test('approved plan and QA match delivered game',()=>{
 const hash=f=>createHash('sha256').update(readFileSync(f)).digest('hex').toUpperCase()
 assert.equal(hash('docs/game-studio-decisions.md'),'91CFC1C032BF061AC2DF902DBBB7654D8688DAFF2C28B97876454260F7F76EAA')
 const qa=readFileSync('evidence/parcel-qa.md','utf8')
 for(const p of ['play','rules'])assert.ok(qa.includes(hash('examples/parcel/'+p+'.mjs')),p)
})
test('source package: ESM dependencies, Python and YAML',()=>{
 audit('skills',[
  ['game-studio/scripts/profile-journal.mjs','game-studio/scripts/profile-git.mjs'],
  ['game-studio/scripts/profile-journal.mjs','node:child_process'],
  ['game-studio/scripts/profile-journal.mjs','node:fs'],
  ['game-studio/scripts/profile-git.mjs','game-studio/scripts/profile.mjs'],
  ['game-simulation/scripts/compare.mjs','node:fs']
 ])
 const validator=join(homedir(),'.codex/skills/.system/skill-creator/scripts/quick_validate.py')
 const root=process.env.STUDIO_SKILLS||'skills'
 for(const name of readdirSync('skills')){
  const r=spawnSync('python',['-B','-X','utf8',validator,join(root,name)],{encoding:'utf8'})
  assert.equal(r.status,0,name+' '+r.stdout+r.stderr)
 }
})
test('local and automatic checks cover the same release',()=>{
 const pkg=JSON.parse(readFileSync('package.json','utf8'))
 assert.equal(pkg.scripts.test,'node tools/check.mjs')
 assert.ok(pkg.scripts.watch.endsWith(' tools/check.mjs'))
 assert.match(readFileSync('tools/check.mjs','utf8'),/deploy_test\.py/)
})
test('on the copied Stamper the two rules must actually differ',()=>{
 const docs=join(process.env.STUDIO_SKILLS||'skills','game-docs/scripts/docs.mjs')
 const resolveRule=version=>{
  const r=spawnSync(process.execPath,[docs,'resolve','.local/stamper',version,'zones'],{encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
  return r.stdout
 }
 assert.match(resolveRule('browser'),/обязательных координат и отдельной шкалы качества нет/i)
 assert.match(resolveRule('godot'),/working zones/i)
})
