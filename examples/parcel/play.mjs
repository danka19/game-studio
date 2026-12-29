import {createInterface} from 'node:readline'
import {Parcel} from './rules.mjs'
const args=process.argv.slice(2)
const help='bring — поднести, open — вскрыть, next — следующая, quit — выход'
function display({phase,cash,ticks}){
 const [label,action]={waiting:['Коробка на полке','bring'],closed:['Закрытая коробка на столе','open'],paid:['Находка — значок!','next']}[phase]
 console.log(label+' | Монеты '+cash+' | Такт '+ticks)
 if(!args.includes('--plain'))console.log('Подсказка → '+action)
}
try{
 const game=new Parcel(args.find(a=>a!=='--plain'))
 console.log(help)
 display(game.view())
 for await(const line of createInterface({input:process.stdin})){
  const cmd=line.trim()
  if(cmd==='quit'){process.stdin.destroy();break}
  if(cmd==='help'){console.log(help);continue}
  try{display(game.act(cmd))}catch(e){console.log(e.message)}
 }
}catch(e){console.error(e.message);process.exitCode=1}

