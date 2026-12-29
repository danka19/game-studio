import test from 'node:test'
import assert from 'node:assert/strict'
import {Parcel} from '../examples/parcel/rules.mjs'
const {compare}=await import('../skills/game-simulation/scripts/compare.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return {};throw e})
function play(mode,settings){
 const p=new Parcel(mode,settings),before=p.view()
 if(mode!=='Y')p.act('bring')
 if(mode!=='X')p.act('open')
 const {ticks,cash}=p.view()
 return {ticks,cash,manualOpen:mode!=='X'?1:0}
}
test('same game operation across strategies and paired seeds',()=>{
 assert.equal(typeof compare,'function','missing comparison')
 const seen=[]
 const rows=compare(['Z','Y','X'],[1,2],(mode,seed)=>{seen.push([mode,seed]);return play(mode,{reward:seed*2})})
 assert.deepEqual(rows[1].metrics,{ticks:{min:4,mean:4,max:4},cash:{min:2,mean:3,max:4},manualOpen:{min:1,mean:1,max:1}})
 assert.deepEqual(rows.map(r=>r.metrics.ticks.mean),[5,4,3])
 assert.deepEqual(rows.map(r=>r.metrics.manualOpen.mean),[1,1,0])
 assert.equal(seen.length,6)
 assert.deepEqual(seen.filter(([mode])=>mode==='X'),[['X',1],['X',2]])
})
test('invalid scenarios cannot masquerade as zero',()=>{
 for(const seeds of [[],[1,1],[NaN]])assert.throws(()=>compare(['X','Y'],seeds,()=>({x:1})),/seed/)
 for(const result of [{x:NaN},{x:'5'},{}])assert.throws(()=>compare(['Z','Y'],[2],()=>result),/metric/)
 assert.throws(()=>compare(['Z','Y'],[1],m=>({[m]:2})),/metric/)
})
