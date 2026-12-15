import fs from 'node:fs';
import * as Wire from './wire.mjs';
import { decodeVendorSell, decodePushItems, decodeContactExchange, decodeOrderBook, decodeMyOrders, decodeQuote, decodeBuyStackRes } from './arena.mjs';
const ITEMS=new Map(JSON.parse(fs.readFileSync('bot/items.json','utf8')).filter(i=>i?.id).map(i=>[i.id,i.nameTh||i.name]));
const nm=id=>`${id}${ITEMS.get(id)?' '+ITEMS.get(id):''}`;
function fields(b){try{return Wire.fields(b)}catch{return[]}}
// helper: print nested
function dump(b,ind='  '){let s='';
  for(const x of fields(b)){
    if(x.wire===2){let sub=null;try{sub=fields(x.bytes);if(!sub.length||sub.some(q=>q.number>200))sub=null}catch{}
      if(sub)s+=`${ind}f${x.number}{\n${dump(x.bytes,ind+'  ')}${ind}}\n`;
      else s+=`${ind}f${x.number}=hex:${x.bytes.toString('hex').slice(0,100)}\n`;}
    else s+=`${ind}f${x.number}=${x.value}\n`;}
  return s;}
for(const ser of process.argv.slice(2)){
  for(const dir of ['C','S']){
    const f=`/tmp/pl_${ser}_${dir}.bin`;
    if(!fs.existsSync(f))continue;
    const b=fs.readFileSync(f);
    console.log(`\n══ s=${ser} ${dir==='C'?'C→S req':'S→C res'} ${b.length}B`);
    process.stdout.write(dump(b));
  }
}
