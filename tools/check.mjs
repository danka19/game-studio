import {spawnSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const suite=readdirSync('tests').filter(p=>p.endsWith('.test.mjs')).map(p=>'tests/'+p)
for(const [bin,...args] of [
 [process.execPath,'evidence/docs-acceptance.mjs'],
 ['python','-B','-X','utf8','tests/deploy_test.py'],
 [process.execPath,'--test','--test-reporter=spec',...suite]
]){
 const r=spawnSync(bin,args,{stdio:'inherit'})
 if(r.error)throw r.error
 if(r.status!==0)process.exit(r.status??1)
}
console.log('Game Studio checks passed')

