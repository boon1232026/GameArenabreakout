# AB Bot — auto-login Arena Breakout

ส่วน automation ของโปรเจกต์ มี 2 วิธีใช้งาน:

## วิธี A — สั่งจาก Mac ผ่าน ADB (แนะนำก่อน)

มือถือต้องเปิด **USB debugging** และเชื่อมด้วยสาย data (ไม่ใช่สายชาร์จล้วน)

```bash
# เช็กว่าเห็นเครื่อง
npm run bot -- devices

# ดูหน้าจอ UI ปัจจุบัน (เก็บ xml + screenshot + node list ลง bot/run-artifacts/)
npm run bot -- dump

# เปิดเกมเฉย ๆ
npm run bot -- launch

# auto-login เต็มขั้นตอน
npm run bot -- login
```

### ตั้งค่า

แก้ `bot/config.local.json` (สร้างจาก `config.example.json` แล้ว ไฟล์นี้ gitignore ไว้แล้ว):

```json
{
  "deviceSerial": "",          // ว่างไว้ถ้ามีเครื่องเดียว
  "credentials": {
    "method": "google",        // google | email | facebook | guest
    "account": "you@gmail.com",// ชื่อบัญชีที่โชว์ใน Google account chooser
    "email": "",               // สำหรับ method email
    "password": ""
  }
}
```

ถ้าหน้าจอเกมไม่ตรง keyword ใน config ให้รัน `npm run bot -- dump` แล้วเปิด
`bot/run-artifacts/nodes.txt` ดูข้อความจริงบนจอ เอาไปเติมใน `ui.*` ของ config
หรือเติม `fallbackTaps` เป็นพิกัด [x, y] ให้แตะเมื่อหาข้อความไม่เจอนาน 30 วิ

## วิธี B — แอพ Android (overlay ลอยครอบเกม)

ซอร์สอยู่ใน `android/` — Kotlin + Accessibility Service + window overlay

**APK build ไว้แล้ว**: `android/app/build/outputs/apk/debug/app-debug.apk`
ติดตั้งเลย: `tools/platform-tools/adb install android/app/build/outputs/apk/debug/app-debug.apk`

ถ้าจะ build เอง (JDK/SDK/Gradle อยู่ใน `tools/` ซึ่ง symlink ไป /tmp ด้วย):

```bash
cd android
JAVA_HOME=/tmp/ab-tools/jdk/Contents/Home ./gradlew assembleDebug
```

บนมือถือ:

1. เปิดแอพ AB Bot → กรอก method + credentials → บันทึก
2. กด "1. เปิด Accessibility Service" → เลือก AB Bot → เปิด
3. กด "2. อนุญาต overlay" → อนุญาต
4. กด "3. เปิดปุ่มลอยครอบเกม" → จะมีแผงลอยอยู่เหนือทุกแอพ รวมถึงตัวเกม
5. กดปุ่ม "Login" บนแผงลอย → bot เปิดเกมและ login ให้เอง

## วิธี C — farm วนหลายบัญชี (Mac สั่งมือถือผ่าน WiFi)

แอพ v2 มี HTTP control server อยู่ในเครื่องมือถือ (พอร์ต 8765) + MediaProjection จับภาพหน้าจอ — Mac เป็นสมองสั่งงานผ่านเครือข่ายเดียวกัน ไม่ต้องใช้สาย USB

บนมือถือ: เปิด AB Bot → เปิด accessibility + overlay ตามปุ่ม 1-3 → กดปุ่ม **"4. เปิด remote"** → อนุญาตจับภาพหน้าจอ → แอพจะโชว์ IP เช่น `192.168.43.1:8765`

บน Mac:

```bash
# ตั้ง IP มือถือใน bot/farm.config.local.json -> "phoneHost"
npm run farm -- status          # เช็กว่าเชื่อมได้
npm run farm -- shot test       # ดึง screenshot มาดู (bot/captures/)
npm run farm -- login-test      # เทส login บัญชีแรกใน accounts.local.json
npm run farm -- run             # วนลูปทุกบัญชี: login -> buy -> logout -> ถัดไป
```

- `bot/accounts.local.json` — ลิสต์บัญชี (แปลงจาก xlsx แล้ว 80 บัญชี)
- `bot/farm.config.local.json` — buyRules (item + ราคาเพดาน), steps พิกัดปุ่ม market/logout, priceRegion
- `bot/farm-progress.json` — ความคืบหน้า บัญชีที่เสร็จจะข้ามอัตโนมัติ
- อ่านราคาได้ต้องมี `bot/templates/digits/0.png..9.png` — ถ้าไม่มีจะข้ามการซื้อ (ปลอดภัย) เว้นแต่ตั้ง `enforceProfitCheck: false`

พิกัดปุ่มใน `steps` เป็นค่าตัวอย่าง — ต้อง calibrate กับหน้าจอจริง: รัน `npm run farm -- shot market` แล้วดูพิกัดจากภาพใน `bot/captures/`

## หมายเหตุ

- ทำงานเฉพาะเครื่องตัวเอง — credentials เก็บ local (config.local.json / SharedPreferences)
- auto-login อาจขัดเงื่อนไขการให้บริการของเกม ใช้กับบัญชีของตัวเองเท่านั้น
- เกมใช้ WebView สำหรับบางหน้า login — uiautomator อ่าน node ใน webview ได้
  แต่ถ้าแตะไม่ติดให้ใช้ `dump` ดูพิกัดแล้วเติม `fallbackTaps`
