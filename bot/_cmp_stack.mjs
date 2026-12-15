import fs from 'node:fs';
import * as Wire from './wire.mjs';
import { marketSellStackPayload } from './arena.mjs';
const pcap = fs.readFileSync('/tmp/pl_162_C.bin');
console.log('pcap hex:', pcap.toString('hex'));
// pcap: ammo 202100002 ×30 @28 fee24 instId 744046574073545739
const mine = marketSellStackPayload(744046574073545739n, 202100002, 30, 28, 30, 1, 0, 403010001, 24);
console.log('mine hex:', mine.toString('hex'));
