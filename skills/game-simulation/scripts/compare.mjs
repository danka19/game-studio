export function compare(strategies,seeds,run){
 if(!seeds.length||!seeds.every(Number.isSafeInteger)||new Set(seeds).size!==seeds.length)throw Error('unique integer seeds required')
 if(strategies.length<2||new Set(strategies).size!==strategies.length)throw Error('distinct strategies required')
 let keys
 return strategies.map(strategy=>{
  const samples=seeds.map(seed=>{
   const values={...run(strategy,seed)}
   const fields=Object.keys(values).sort()
   keys??=fields
   if(!keys.length||fields.length!==keys.length||keys.some(k=>!Object.hasOwn(values,k)||!Number.isFinite(values[k])))throw Error('invalid metrics '+strategy+' seed '+seed)
   return {seed,values}
  })
  const metrics=Object.fromEntries(keys.map(k=>{
   let min=Infinity,max=-Infinity,mean=0
   for(const {values} of samples){
    min=Math.min(min,values[k]); max=Math.max(max,values[k])
    mean+=values[k]/samples.length
   }
   if(!Number.isFinite(mean))throw Error('overflow in metric '+k)
   return [k,{min,mean,max}]
  }))
  return {strategy,samples,metrics}
 })
}
