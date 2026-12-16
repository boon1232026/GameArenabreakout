# Arena Breakout bot — notes for agents

- Git repo → github.com/boon1232026/GameArenabreakout. Push to main triggers CI build (Windows + mac) → release `latest`.
- After editing run `node --check bot/arena.mjs`, then restart the dashboard:
  `pkill -f bot/dashboard.mjs; nohup node bot/dashboard.mjs > /tmp/dash.log 2>&1 &` (http://localhost:8780).
- Decode a PCAPdroid capture in time order: `node bot/_tl.mjs <pcap> [--full=msgHex,..] [--dump=serial,..] [--max=N]`
  (scripts that import `./wire.mjs` must live in `bot/`).
- Reference capture for the contact barter flow: `~/Downloads/PCAPdroid_15_ธ.ค._12_38_11.pcap`.

## Protocol facts proven from pcaps
- Contact (สายข่าว) id 3 = ดิค วินสัน (barter shop). `0x80000d3` CONTACT_DETAIL is the real buy/exchange command, never a "detail" query.
- `0x8f40111` quote (multi-item order book incl. durability), `0x8f40112` quick-buy materials: the client must send the
  grid position of every unit; items land in the stash immediately. The position must fit the item's REAL footprint —
  a 1x1 cell at the grid edge fails with -80061 when the item is larger. Because true sizes are unknown, the bot fills
  barter mats via normal market buys (BUY_STACK/MARKET_BUY) instead: items arrive in market mail (box 3) and MAIL_CLAIM
  auto-places them server-side — no positions needed.
- Stash grid is 8 columns wide; stash size lives in the login payload `f4.f39` ({f2:itemCount, f3:4000, f4:8 cols,
  f5:totalCells} → rows = f5/8). The server only reports item anchors, not sizes — free space is computed conservatively
  in `bot/stash.mjs`; `learnFromAnchors` tightens size bounds from gaps between anchors, persisted to bot/item-sizes.json.
- Stash full: mail claim returns no items + push `0x8100004 {f1:70}`; exchange returns `-80061`.
- `0x800001f` STASH_ARRANGE = ปุ่ม "จัดระเบียบคลัง" / ย้ายของ (pcap 17_ธ.ค._05_15_55 s=82, LZ4 extra=`01000300`):
  client computes the layout itself and commits positions. **Send ONLY records of moved items**
  ({f3:flag=0, f4:{f1:col,f2:row}, f5:0, f6:1, f1:instId, f2:qty}) — sending the whole grid (incl. unmoved
  items) gets `-80052` (= destination occupied/invalid). Empty res = success; `{f1:{f1:code}}` = an item
  failed. Positions confirmed via INV_PUSH `op=3` + col/row. `f3[]` at top level = instIds leaving the grid
  (op=2 in push) — leave empty for plain moves.
- Grid col 8 is unusable: no item ever sits there and moves to col 8 → `-80052`. Usable columns are 1-7
  (`USABLE_W` in `bot/stash.mjs`); the reported cell count 400 = 8×50 still includes it.
  -80061 = generic placement rejection on quickBuy AND exchange — seen in a real pcap where the game client's own
  exchange right after a successful quickBuy returned -80061 (no room for the reward).
  Durability lives in slot-meta `slm.f6` (current) / `slm.f7` (max) — sending the wrong durability on sell = -89101,
  bound item with correct durability = -81204.
- NPC sell = `0x80000d4` by instId with `f2:2`. `0x8f40bb1` is a ping report, not a sale.
- Market listing fee (`f8`) is based on npc table `f5` (base); order-book tick = ceil(base/50). See `listingFee` in `bot/arena.mjs`;
  the formula for price > base is a fit, so the sell code retries nearby values on `-80001`.
- `0x8f20040` SELL_STACK for a loose stack on the stash grid requires `f1.f5{f1{instId, 0, 1, f4{col,row}, 0}}`
  = the stack's grid anchor (pcap s=151). Without it → `-80001` on every fee. `f1.f6{containerType,1,instId}`
  is only for stacks inside a container, e.g. ammo loaded in a magazine (pcap s=162).
- Bound/market-lock is per-INSTANCE (instId), never per type. Most Dick Winson barter rewards are marketable,
  but SOME OFFERS yield bound rewards (-81204/-89113 on the fresh reward) — bound-ness is a property of the
  offer, not the account, so rejected reward types are shared globally in `bot/no-market-reward.json` and
  deal eval prices them at NPC value. Rejected instIds persist in `bot/no-market-inst.json`. -81204/-89113 = bound,
  -89120 = wishlist-locked, -80001 = param error (not a level lock — everything sells from lv 3),
  -89122 = price over ceiling (halve and retry), -81206 = sell slots full (~8/account) → keep items pending.
- Ammo (item 202xxx) needs >10 rounds per market listing; smaller stacks go to NPC. Meds/first-aid CAN list
  on market when unbound — no drug-type restriction exists.
- Barter offer material specs ROTATE server-side (same shopId keeps reward but changes cost item/qty —
  proven: 401050003 needed โน๊ตบุ๊ค×1 at 04:26 then ×4 an hour later). Exchanging with a stale spec → -80001;
  sending too few units of the current spec → -80608. On those codes the bot re-fetches the offer and retries
  once with the fresh costs. Other exchange codes: -80600 = daily quota exhausted, -80061 = no reward space.
- Buying mats for a barter goes through normal market buys → items land in market mail box 3; claimMailBox(3)
  polls ~4.5s because the server creates the mail asynchronously.
