import fs from 'node:fs';
import * as Wire from '/Users/a007/Documents/บอทซื้อ Item เกม Arena breakout/bot/wire.mjs';
function show(b,ind='',depth=0){let s='';let fs_;
  try{fs_=Wire.fields(b);}catch{return ind+'<raw '+b.length+'>\n';}
  for(const x of fs_){
    if(x.wire===2){let sub=null;try{sub=Wire.fields(x.bytes);if(!sub.length||sub.some(q=>q.number===0||q.number>200))sub=null;}catch{}
      if(sub&&depth<8)s+=`${ind}f${x.number}{\n${show(x.bytes,ind+'  ',depth+1)}${ind}}\n`;
      else{const t=x.bytes.toString('utf8');s+=`${ind}f${x.number}=${/^[\x20-\x7e]*$/.test(t)&&t.length?JSON.stringify(t):'hex:'+x.bytes.toString('hex').slice(0,120)}\n`;}}
    else s+=`${ind}f${x.number}=${x.value}\n`;}
  return s;}
for(const ser of process.argv.slice(2)){
  const f=`/tmp/pl_${ser}_C.bin`;
  if(!fs.existsSync(f)){console.log(ser+': missing');continue;}
  const b=fs.readFileSync(f);
  console.log(`── serial ${ser} (${b.length}B) hex: ${b.toString('hex').slice(0,160)}`);
  process.stdout.write(show(b,'  '));
}
