import fs from 'node:fs';
import zlib from 'node:zlib';
import * as Wire from './wire.mjs';
for(const ser of process.argv.slice(2)){
  const b=fs.readFileSync(`/tmp/pl_${ser}_C.bin`);
  console.log(`── ${ser} ${b.length}B`);
  for(let off=14;off<b.length;off++){
    const tail=b.subarray(off);
    for(const [name,fn] of [['inflate',(x)=>zlib.inflateSync(x)],['inflateRaw',(x)=>zlib.inflateRawSync(x)],['gunzip',(x)=>zlib.gunzipSync(x)],['lz4',(x)=>Wire.lz4(x)]]){
      try{const out=fn(tail);if(out.length>4){console.log(`  off=${off} ${name} → ${out.length}B: ${out.subarray(0,80).toString('hex')}`);console.log('     '+JSON.stringify(out.toString('utf8').replace(/[^\x20-\x7e\u0e00-\u0e7f]/g,'·').slice(0,100)));}}catch{}
    }
  }
}
