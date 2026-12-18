// Otomatik girisi gercek FortiClient ile ama yalnizca sahte sunucuya karsi dener.
//   node deneme/forti-dene.js [senaryo adinin bir parcasi]
// FortiClient'ta 127.0.0.1:10443 adresli "TEST" baglantisi olmali. Gercek VPN ve SAP ayarlarina dokunmaz.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'forti-dene-'));
process.env.SAP_SYSTEMS_FILE = path.join(T, 'cfg', 'systems.json');
process.env.PROJELER_VPN_DIR = path.join(T, 'durum');
const c = require('../cekirdek.js');
const forti = require('../forti.js');
const { giveCode } = require('../vpn-ortak.js');
const { SIFRE, KOD } = require('./forti-sunucu.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const STATE = path.join(T, 'durum', 'vpn-durum.json');

let server = null, log = '';
async function serve(cert = 'a') {
  if (server) { server.kill(); await sleep(400); }
  const dir = path.join(T, `sunucu-${cert}`);
  log = path.join(dir, 'sunucu.log');
  server = spawn(process.execPath, [path.join(__dirname, 'forti-sunucu.js')], { env: { ...process.env, FORTI_DENEME_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => server.stdout.once('data', r));
}
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);

async function setup() {
  fs.mkdirSync(path.join(T, 'cfg', 'vpn'), { recursive: true });
  fs.writeFileSync(process.env.SAP_SYSTEMS_FILE, JSON.stringify({ systems: {} }));
  const v = async (user, pass, tunnel = 'TEST') => ({ type: 'forticlient', tunnel, user, passwordEnc: await c.protect(pass), sap_systems: [] });
  fs.writeFileSync(c.P.vpn, JSON.stringify({ dogru: await v('tokensiz', SIFRE), yanlis: await v('tokensiz', 'yanlis-sifre'), kodlu: await v('tokenli', SIFRE), turkce: await v('tokensiz', 'Şifreğ1'), olmayan: await v('tokensiz', SIFRE, 'Boyle Bir Baglanti Yok') }));
}
const clean = () => fs.rmSync(STATE, { force: true });

const tests = [
  ['FortiClient kapaliyken: acilir, tek giris', { GIRIS: 1 }, r => r.reason === 'refused', () => from(false)],
  ['FortiClient elle acilmis ve kucultulmusken: tek giris', { GIRIS: 1 }, r => r.reason === 'refused', () => from(true)],
  ['dogru sifre: tek giris, sunucu kabul eder (tunel sahte sunucuda acilmaz)', { GIRIS: 1 }, r => r.reason === 'refused', () => forti.connect('dogru', opt())],
  ['yanlis sifre: tek giris, sonra kilit', { GIRIS: 1 }, r => r.reason === 'refused', () => forti.connect('yanlis', opt())],
  ['ayni yanlis sifre tekrar: sunucuya hic gidilmez', {}, r => r.reason === 'locked' && !r.sent, () => forti.connect('yanlis', opt()), true],
  ['force ile: bir giris daha', { GIRIS: 1 }, r => r.reason === 'refused', () => forti.connect('yanlis', opt({ force: true })), true],
  ['kod dogru: bir giris, bir kod', { GIRIS: 1, KOD: 1 }, () => lines().some(l => l.olay === 'KOD' && l.dogru), () => forti.connect('kodlu', opt({ onCode: async () => { await sleep(1500); return KOD; } }))],
  ['kod yanlis: bir giris, bir kod, sonra kilit', { GIRIS: 1, KOD: 1 }, r => r.reason === 'code', () => forti.connect('kodlu', opt({ onCode: async () => '999999' }))],
  ['kod yanlis tekrar: hic gidilmez', {}, r => r.reason === 'locked', () => forti.connect('kodlu', opt()), true],
  ['kod bastan verilmis', { GIRIS: 1, KOD: 1 }, () => lines().some(l => l.olay === 'KOD' && l.dogru), () => forti.connect('kodlu', opt({ code: KOD }))],
  ['kod baska surecten (telefon)', { GIRIS: 1, KOD: 1 }, () => lines().some(l => l.olay === 'KOD' && l.dogru), async () => { const p = forti.connect('kodlu', opt({ onCode: () => new Promise(() => {}) })); for (let i = 0; i < 100 && !giveCode('kodlu', KOD).ok; i++) await sleep(300); return p; }],
  ['kod SMS bildiriminden: bir giris, bir kod', { GIRIS: 1, KOD: 1 }, () => lines().some(l => l.olay === 'KOD' && l.dogru), sms],
  ['kod cok gec kaldi: kilit yok', { GIRIS: 1 }, r => !r.ok && !Object.keys(state().attempts).length, () => forti.connect('kodlu', opt({ onCode: () => new Promise(() => {}) }))],
  ['kod gec kaldiktan sonra yeniden: kodu sorar', { GIRIS: 1, KOD: 1 }, () => lines().some(l => l.olay === 'KOD' && l.dogru), () => forti.connect('kodlu', opt({ onCode: async () => KOD }))],
  ['kod girmekten vazgecme: kilit yok', { GIRIS: 1 }, r => r.reason === 'cancelled' && !Object.keys(state().attempts).length, () => forti.connect('kodlu', opt({ onCode: async () => null }))],
  ['sertifika degisti: sifre gitmez', {}, r => r.reason === 'cert' && !r.sent, async () => { await forti.connect('olmayan'); await pin(); await serve('b'); return forti.connect('dogru', opt()); }],
  ['yeni sertifika onaylandi: girer', { GIRIS: 1 }, r => r.reason === 'refused', () => forti.connect('dogru', opt({ acceptCert: true })), true],
  ['Turkce harfli sifre: gitmez', {}, r => r.reason === 'letters' && !r.sent, () => forti.connect('turkce', opt())],
  ['FortiClient\'ta olmayan baglanti: gitmez', {}, r => r.reason === 'profile' && !r.sent, () => forti.connect('olmayan', opt())],
  ['sunucu kapali: sifre gitmez', {}, r => r.reason === 'unreachable' && !r.sent, async () => { server.kill(); await sleep(400); const r = await forti.connect('dogru', opt()); await serve(); return r; }],
  ['ayni anda iki baglanti: ikincisi baslamaz', { GIRIS: 1 }, r => r[1].reason === 'busy' && r[0].sent, () => Promise.all([forti.connect('dogru', opt()), sleep(300).then(() => forti.connect('dogru', opt()))])],
  ['basari gunlukten okunur', { GIRIS: 1 }, r => r.ok && !Object.keys(state().attempts).length, success],
  ['baglanti ortasinda program coker: deneme kullanilmis sayilir', { GIRIS: 1 }, r => r.reason === 'locked', crash],
  ['cokmeden sonra force: takili ekran temizlenir, bir giris', { GIRIS: 1 }, r => r.reason === 'refused', () => forti.connect('yanlis', opt({ force: true })), true],
];
const FC = 'C:/Program Files/Fortinet/FortiClient/FortiClient.exe';
const ps = s => spawnSync('powershell.exe', ['-NoProfile', '-Command', s], { encoding: 'utf8' });
/** FortiClient kapaliyken ya da programin okuyamadigi sekilde acik ve kucultulmusken. */
async function from(open) {
  ps(`Get-Process FortiClient -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | ForEach-Object { [void]$_.CloseMainWindow() }; Start-Sleep 3`);
  if (open) ps(`Start-Process '${FC}' -WindowStyle Minimized; Start-Sleep 5; Add-Type 'using System; using System.Runtime.InteropServices; public static class K { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n); }'; Get-Process FortiClient | Where-Object MainWindowHandle -ne 0 | ForEach-Object { [void][K]::ShowWindow($_.MainWindowHandle, 6) }; Start-Sleep 1`);
  return forti.connect('dogru', opt());
}
const state = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const opt = o => ({ onStep: s => console.log(`      ${s}`), ...o });
async function pin() { clean(); fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ certs: { '127.0.0.1:10443': { print: 'baska' } } })); }

const seen = async ms => { for (let i = 0; i < 30000 / ms; i++) { if (lines().some(l => l.olay === 'GIRIS')) return true; await sleep(ms); } return false; };

/** Windows bildirim listesinin ornegi: biri eski, biri giristen sonra gelen iki SMS. */
async function sms() {
  const f = path.join(T, 'bildirim.db'), ft = () => (BigInt(Date.now()) + 11644473600000n) * 10000n;
  fs.rmSync(f, { force: true });
  const db = new DatabaseSync(f);
  db.exec("pragma journal_mode=wal; create table NotificationHandler (RecordId integer primary key, PrimaryId text); create table Notification (Id integer primary key, HandlerId integer, Type text, Payload blob, ArrivalTime int64); insert into NotificationHandler values (1, 'Microsoft.YourPhone_x!YourPhoneMessages_y')");
  const add = code => db.prepare("insert into Notification (HandlerId, Type, Payload, ArrivalTime) values (1, 'toast', ?, ?)").run(Buffer.from(`<toast><visual><binding><text id="1">VPN</text><text id="2">User name: a&amp;b\nToken code: ${code} B001</text></binding></visual></toast>`), ft());
  add('999999');
  process.env.PROJELER_BILDIRIM = f;
  const p = forti.connect('kodlu', opt({ onCode: () => new Promise(() => {}) }));
  if (await seen(100)) { await sleep(2500); add(KOD); }
  const r = await p;
  db.close(); delete process.env.PROJELER_BILDIRIM;
  return r;
}

/** Gunlugun kopyasina, giris kabul edilince FortiClient'in gercek baglantida yazdigi satiri ekler. */
async function success() {
  const copy = path.join(T, 'gunluk.db');
  fs.copyFileSync('C:/Program Files/Fortinet/FortiClient/logs/fclog.dat', copy);
  process.env.PROJELER_FORTI_GUNLUK = copy;
  const p = forti.connect('dogru', opt());
  if (!await seen(200)) return p;
  const db = new DatabaseSync(copy);
  db.prepare('insert into LogTable (Source, Type, DateTime, Text) values (16, 3, ?, ?)').run(Math.floor(Date.now() / 1000), 'type=securityevent subtype=sslvpn eventtype=status level=info msg="SSLVPN tunnel status" vpnstate=connected vpntunnel=TEST');
  db.close();
  const r = await p;
  delete process.env.PROJELER_FORTI_GUNLUK;
  await sleep(4000);
  return r;
}
async function crash() {
  const p = spawn(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, '..', 'forti.js'))}).connect('yanlis')`], { env: process.env, stdio: 'ignore' });
  await seen(50);
  p.kill();
  await sleep(2000);
  return forti.connect('yanlis', opt());
}

(async () => {
  await setup(); await serve();
  let bad = 0;
  for (const [name, want, good, run, keep] of tests.filter(t => !process.argv[2] || t[0].includes(process.argv[2]))) {
    if (!keep) clean();
    if (!/sertifika onay/.test(name) && !log.includes('sunucu-a')) await serve('a');
    fs.rmSync(log, { force: true });
    console.log(`\n${name}`);
    const t0 = Date.now();
    let r; try { r = await run(); } catch (e) { r = { hata: e.stack }; }
    const got = {}; for (const l of lines()) if (['GIRIS', 'KOD'].includes(l.olay)) got[l.olay] = (got[l.olay] || 0) + 1;
    const ok = !r.hata && JSON.stringify(got) === JSON.stringify(want) && !!good(r);
    if (!ok) bad++;
    console.log(`  ${ok ? 'GECTI' : 'KALDI'}  ${((Date.now() - t0) / 1000).toFixed(1)}s  sunucuya giden: ${JSON.stringify(got)}  ${r.hata || JSON.stringify(r)}`);
  }
  server.kill();
  await sleep(300);
  try { fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* gecici klasor */ }
  console.log(bad ? `\n${bad} senaryo kaldi` : '\nhepsi gecti');
  process.exit(bad ? 1 : 0);
})();
