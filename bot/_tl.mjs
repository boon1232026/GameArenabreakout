// timeline: node bot/_tl.mjs <pcap> [--full msgHex,msgHex] [--max N]
import fs from 'node:fs';
import * as Wire from './wire.mjs';
const file=process.argv[2];
const fullArg=(process.argv.find(a=>a.startsWith('--full='))||'').slice(7);
const full=new Set(fullArg?fullArg.split(',').map(x=>parseInt(x,16)):[]);
const serArg=(process.argv.find(a=>a.startsWith('--serial='))||'').slice(9);
const serials=new Set(serArg?serArg.split(',').map(Number):[]);
const MAXB=Number((process.argv.find(a=>a.startsWith('--max='))||'--max=160').slice(6));
function parsePcap(buf){const m=buf.readUInt32LE(0);const le=m===0xa1b2c3d4;
  const u16=o=>le?buf.readUInt16LE(o):buf.readUInt16BE(o),u32=o=>le?buf.readUInt32LE(o):buf.readUInt32BE(o);
  const lt=u16(20),pk=[];let off=24;
  while(off+16<=buf.length){const c=u32(off+8);pk.push({ts:u32(off)+u32(off+4)/1e6,data:buf.subarray(off+16,off+16+c)});off+=16+c;}
  return {linktype:lt,packets:pk};}
function dissect(f,lt){let ip;
  if(lt===1)ip=f.subarray(14);else if(lt===101||lt===228)ip=f;else if(lt===113)ip=f.subarray(16);else if(lt===276)ip=f.subarray(20);else return null;
  if(ip.length<20||(ip[0]>>4)!==4||ip[9]!==6)return null;
  const tcp=ip.subarray((ip[0]&15)*4);if(tcp.length<20)return null;
  return {sport:tcp.readUInt16BE(0),dport:tcp.readUInt16BE(2),seq:tcp.readUInt32BE(4),payload:tcp.subarray((tcp[12]>>4)*4)};}
// reassemble keeping byte-offset → ts map
function reasm(segs){segs.sort((a,b)=>a.seq-b.seq);const out=[];const marks=[];let exp=null,pos=0;
  for(const s of segs){let p=s.payload;
    if(exp!==null){if(s.seq>exp){console.log('# GAP in stream');break;}const skip=exp-s.seq;if(skip>=p.length)continue;p=p.subarray(skip);}
    marks.push([pos,s.ts]);out.push(p);pos+=p.length;exp=(exp===null?s.seq:exp>s.seq?exp-0:s.seq)+0;exp=Math.max(exp??0,s.seq+s.payload.length);}
  return {data:Buffer.concat(out),marks};}
const pp=parsePcap(fs.readFileSync(file));
const conns=new Map();
for(const p of pp.packets){const d=dissect(p.data,pp.linktype);if(!d||!d.payload.length)continue;d.ts=p.ts;
  if(d.dport===20001){const c=conns.get(d.sport)||{c:[],s:[]};c.c.push(d);conns.set(d.sport,c);}
  else if(d.sport===20001){const c=conns.get(d.dport)||{c:[],s:[]};c.s.push(d);conns.set(d.dport,c);}}
const NAMES={0x8000001:'GAMEPLAY_LOGIN',0x8f20020:'MARKET_SELL',0x8f20028:'MARKET_BUY',0x8f20029:'MARKET_LIST',0x8f20032:'MARKET_BOOK',0x8f20034:'BATCH_BOOK',0x8f20040:'SELL_STACK',0x8f20037:'ORDER_PUSH',0x8f20022:'MY_ORDERS',0x8f20033:'MY_SALES',0x8f20017:'BUY_STACK',0x8f20041:'MKT_COLLECT',0x8f20014:'MKT_SETTLE',0x1d000011:'MAIL_LIST',0x1d000012:'MAIL_READ',0x8010673:'MAIL_CLAIM',0x8100001:'INV_PUSH',0x29000003:'NOTIFY_PUSH',0x80000d1:'CONTACT_LIST',0x80000d2:'CONTACT_SHOP',0x80000d3:'CONTACT_DETAIL',0x80000d4:'CONTACT_BUY',0x80000d6:'CONTACT_GET_ITEMS',0x8f40701:'NPC_PRICE_TABLE',0x800010d:'CONTACT_GIFT'};
function show(b,ind,depth=0){let s='';let fs_;try{fs_=Wire.fields(b);}catch{return ind+'<raw '+b.length+'>\n';}
  for(const x of fs_){
    if(x.wire===2){let sub=null;try{sub=Wire.fields(x.bytes);if(!sub.length||sub.some(q=>q.number===0||q.number>200))sub=null;}catch{}
      if(sub&&depth<6)s+=`${ind}f${x.number}{\n${show(x.bytes,ind+'  ',depth+1)}${ind}}\n`;
      else{const t=x.bytes.toString('utf8');s+=`${ind}f${x.number}=${/^[\x20-\x7e\u0e00-\u0e7f\u4e00-\u9fff]*$/.test(t)&&t.length?JSON.stringify(t):'hex:'+x.bytes.toString('hex').slice(0,80)}\n`;}}
    else s+=`${ind}f${x.number}=${x.value}\n`;}
  return s;}
const ev=[];
for(const [port,conn] of conns){
  const S=reasm(conn.s),C=reasm(conn.c);let key=null;
  const tsAt=(marks,off)=>{let t=marks[0]?.[1]||0;for(const [p,ts] of marks){if(p<=off)t=ts;else break;}return t;};
  for(const [dir,R] of [['S',S],['C',C]]){
    const rd=new Wire.FrameReader();let frames;try{frames=rd.push(R.data);}catch(e){console.log('# parse fail',dir,e.message);continue;}
    let off=0;
    for(const f of frames){
      const flen=(f.rawLength??0);const ts=tsAt(R.marks,off);off+=flen||(f.body.length+f.extra.length+20);
      if(f.command===4098&&f.extra.length===27&&f.extra[0]===2)key=Buffer.from(f.extra.subarray(2,18));
      if(f.command!==16403)continue;
      let b=f.body;try{if(b.length&&key)b=Wire.decrypt(b,key);if(f.extra.length&&f.extra[0]===1&&b.length)b=Wire.lz4(b);}catch{continue;}
      if(dir==='C'){if(!(b.length>=44&&b[42]===0xab))continue;ev.push({ts,port,dir,msg:b.readUInt32BE(8),serial:b.readUInt16BE(28),pl:b.subarray(44)});}
      else{if(!(b.length>=40&&b[38]===0xab))continue;ev.push({ts,port,dir,msg:b.readInt32BE(4)>>>0,result:b.readInt32BE(8),serial:b.readUInt16BE(24),pl:b.subarray(40)});}
    }}}
ev.sort((a,b)=>a.ts-b.ts);
const t0=ev[0]?.ts||0;
const dumpS=new Set((process.argv.find(a=>a.startsWith('--dump='))||'').slice(7).split(',').filter(Boolean).map(Number));
for(const e of ev)if(dumpS.has(e.serial))fs.writeFileSync(`/tmp/pl_${e.serial}_${e.dir}.bin`,e.pl);
for(const e of ev){
  const nm=NAMES[e.msg]||'';
  console.log(`${(e.ts-t0).toFixed(1).padStart(6)}s ${e.dir==='C'?'C→S':'S→C'} 0x${e.msg.toString(16)} ${nm} s=${e.serial}${e.dir==='S'?' result='+e.result:''} ${e.pl.length}B`);
  const wantFull=full.has(e.msg)||serials.has(e.serial);
  if(wantFull||e.pl.length<=MAXB){const t=show(e.pl,'      ');if(t)process.stdout.write(wantFull?t:t.split('\n').slice(0,40).join('\n')+'\n');}
}
