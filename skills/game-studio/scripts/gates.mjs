import {readdirSync,readFileSync} from 'node:fs'
import {posix} from 'node:path'
import {spawnSync} from 'node:child_process'
import {isBuiltin} from 'node:module'

function prohibited(target,rule){
 if(target===rule)return true
 if(!isBuiltin(rule)||!isBuiltin(target))return false
 const name=target.replace(/^node:/,''), parent=rule.replace(/^node:/,'')
 return name===parent||name.startsWith(parent+'/')
}

// Static ESM graph. Parse without executing game code.
export function audit(root,forbidden=[]){
 const files=readdirSync(root,{recursive:true,withFileTypes:true})
    .filter(e=>e.isFile()&&e.name.endsWith('.mjs'))
 const sources=Object.fromEntries(files.map(f=>{
  const name=posix.join(f.parentPath.replaceAll('\\','/'),f.name)
  return [posix.relative(root.replaceAll('\\','/'),name),readFileSync(name,'utf8')]
 }))
 if(!files.length)throw Error('no .mjs modules')
 const parse=`const vm=require('node:vm'), src=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
 console.log(JSON.stringify(Object.entries(src).map(([k,v])=>[k,new vm.SourceTextModule(v).dependencySpecifiers])))`
 const r=spawnSync(process.execPath,['--experimental-vm-modules','-e',parse],{input:JSON.stringify(sources),encoding:'utf8',maxBuffer:16777216})
 if(r.status!==0)throw r.error??Error(r.stderr)
 const graph=new Map(JSON.parse(r.stdout)),seen=new Set(),path=new Set()
 function walk(name){
  if(path.has(name))throw Error('cycle '+[...path,name].join(' → '))
  if(seen.has(name))return
  if(!graph.has(name))throw Error('missing '+name)
  path.add(name)
  for(const spec of graph.get(name)){
   const local=spec.startsWith('.')
   const target=local?posix.join(posix.dirname(name),spec):spec
   if(forbidden.some(([from,to])=>name===from&&prohibited(target,to)))throw Error('forbidden '+name+' → '+target)
   if(local)walk(target)
  }
  seen.add(name)
  path.delete(name)
 }
 for(const name of graph.keys())walk(name)
 return graph
}
export function coverage(fields,probes){
 for(const k of Object.keys(fields))if(!Object.hasOwn(probes,k)||!probes[k])throw Error('uncovered '+k)
 for(const k of Object.keys(probes))if(!Object.hasOwn(fields,k))throw Error('stale '+k)
}
export function replaceOnce(src,needle,replacement){
 if(!needle||needle===replacement||src.split(needle).length!==2)throw Error('expected unique mutation '+needle)
 return src.replace(needle,()=>replacement)
}
