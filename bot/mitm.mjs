// TCP MITM relay for the Arena Breakout lobby — forwards bytes between a
// client and prod-lobby, writes a classic pcap so pcap_decode.mjs can decode
// the TGCP frames offline.
//
// usage: node bot/mitm.mjs [--listen 127.0.0.1:20001] [--target host:port] [--out /tmp/cap.pcap]
// then: AB_LOBBY_HOST=127.0.0.1 node bot/arena.mjs run <email> <pass>
// or point a phone/emulator game at this machine's IP (same port).
import net from 'node:net';
import fs from 'node:fs';
import dns from 'node:dns/promises';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const [LH, LP] = arg('listen', '0.0.0.0:20001').split(':');
const [TH, TP] = arg('target', 'prod-lobby.arenabreakout.com:20001').split(':');
const out = arg('out', '/tmp/lobby-mitm.pcap');

const { address: targetIp } = await dns.lookup(TH).catch(() => ({ address: '0.0.0.0' }));
console.log(`[mitm] listening ${LH}:${LP} → ${TH}:${TP} (${targetIp})  pcap → ${out}`);

const fd = fs.openSync(out, 'w');
const gh = Buffer.alloc(24);
gh.writeUInt32LE(0xa1b2c3d4, 0); gh.writeUInt16LE(2, 4); gh.writeUInt16LE(4, 6);
gh.writeInt32LE(0, 8); gh.writeUInt32LE(0, 12); gh.writeUInt32LE(65535, 16); gh.writeUInt32LE(101, 20); // RAW_IP
fs.writeSync(fd, gh);

function fakePacket(srcIp, dstIp, srcPort, dstPort, seq, payload, ts) {
  const ip = Buffer.alloc(20 + 20 + payload.length);
  ip[0] = 0x45; ip.writeUInt16BE(ip.length, 2);
  ip.writeUInt32BE(0x1234, 4); ip[8] = 64; ip[9] = 6;
  srcIp.split('.').forEach((o, i) => ip[12 + i] = +o);
  dstIp.split('.').forEach((o, i) => ip[16 + i] = +o);
  ip.writeUInt16BE(srcPort, 20); ip.writeUInt16BE(dstPort, 22);
  ip.writeUInt32BE(seq >>> 0, 24); ip.writeUInt32BE(0, 28);
  ip[32] = 0x50; ip[33] = 0x18; ip.writeUInt16BE(8192, 34);
  payload.copy(ip, 40);
  const ph = Buffer.alloc(16);
  ph.writeUInt32LE(Math.floor(ts), 0); ph.writeUInt32LE(Math.floor(ts % 1 * 1e6), 4);
  ph.writeUInt32LE(ip.length, 8); ph.writeUInt32LE(ip.length, 12);
  fs.writeSync(fd, Buffer.concat([ph, ip]));
}

net.createServer((cli) => {
  const ca = cli.remoteAddress, cp = cli.remotePort;
  const srv = net.createConnection({ host: TH, port: +TP });
  let cseq = 1, sseq = 1;
  console.log(`[mitm] ${ca}:${cp} connected`);
  cli.on('data', (d) => { fakePacket(ca, targetIp, cp, +TP, cseq, d, Date.now() / 1e3); cseq += d.length; srv.write(d); });
  srv.on('data', (d) => { fakePacket(targetIp, ca, +TP, cp, sseq, d, Date.now() / 1e3); sseq += d.length; cli.write(d); });
  const bye = (w) => { try { cli.destroy(); srv.destroy(); } catch {} };
  cli.on('error', bye); srv.on('error', bye);
  cli.on('close', bye); srv.on('close', bye);
}).listen(+LP, LH);
