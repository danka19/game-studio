function field(value,unit='такт'){
 return Object.freeze({value,min:1,max:100,unit,type:'integer',apply:'new session'})
}
export const schema=Object.freeze({bring:field(2),open:field(3),robot:field(1),reward:field(5,'монета')})
function load(input){
 const out={}
 for(const k of Object.keys(input))if(!Object.hasOwn(schema,k))throw Error(k)
 for(const [k,{min,max,value}] of Object.entries(schema)){
  const v=Object.hasOwn(input,k)?input[k]:value
  if(!Number.isInteger(v)||v<min||v>max)throw Error(k)
  out[k]=v
 }
 return Object.freeze(out)
}
export class Parcel{
 #mode; #config; #ticks=0; #cash=0; #phase
 constructor(mode='Z',input={}){
  if(!['X','Y','Z'].includes(mode))throw Error('Режим X, Y или Z')
  this.#mode=mode
  this.#config=load(input)
  this.#start()
 }
 #start(){
  this.#phase='waiting'
  if(this.#mode==='Y'){
   this.#ticks+=this.#config.robot
   this.#phase='closed'
  }
 }
 view(){return {ticks:this.#ticks,cash:this.#cash,phase:this.#phase}}
 #reveal(duration){
  this.#ticks+=duration
  this.#cash+=this.#config.reward
  this.#phase='paid'
 }
 act(cmd){
  if(cmd==='bring'&&this.#phase==='waiting'){
   this.#ticks+=this.#config.bring
   this.#phase='closed'
   if(this.#mode==='X')this.#reveal(this.#config.robot)
  }else if(cmd==='open'&&this.#phase==='closed')this.#reveal(this.#config.open)
  else if(cmd==='next'&&this.#phase==='paid')this.#start()
  else throw Error('Нельзя выполнить действие')
  return this.view()
 }
}
