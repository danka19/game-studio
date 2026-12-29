import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {homedir} from 'node:os'
test('migration helpers resolve the game relative to the current user',()=>{
 for(const name of ['prepare-stamper','acceptance']){
  const script=readFileSync('evidence/docs-'+name+'.mjs','utf8')
  assert.ok(!script.includes(homedir().replaceAll('\\','/')))
  assert.match(script,/homedir\(\)/)
 }
})
