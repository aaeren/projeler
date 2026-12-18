// Otomatik girisi gercek Check Point programiyla ama yalnizca sahte sunucuya karsi dener.
//   node deneme/checkpoint-dene.js [senaryo adinin bir parcasi]
// Programa 127.0.0.1 baglantisini kendisi ekler, bitince siler. Musteri baglantilarina ve gercek ayarlara dokunmaz, bagli VPN varsa baslamaz.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-dene-'));
process.env.SAP_SYSTEMS_FILE = path.join(T, 'cfg', 'systems.json');
process.env.PROJELER_VPN_DIR = path.join(T, 'durum');
process.env.PROJELER_BILDIRIM = path.join(T, 'bildirim.db');      // gercek SMS'lere bakilmasin
process.env.PROJELER_VPN_SURE = JSON.stringify({ quiet: 3000 });   // giristen girise bekleme burada kisa, kendisi test.js'te denenir
const c = require('../cekirdek.js');
const cp = require('../checkpoint.js');
const { giveCode } = require('../vpn-ortak.js');
const { SIFRE, KOD, HOST } = require('./checkpoint-sunucu.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const STATE = path.join(T, 'durum', 'vpn-durum.json');
const HELPDESK = 'C:/Program Files (x86)/CheckPoint/Endpoint Connect/helpdesk.log';
const trac = (...a) => { try { return execFileSync('C:/Program Files (x86)/CheckPoint/Endpoint Connect/trac.exe', a, { encoding: 'utf8', windowsHide: true }); } catch (e) { return String(e.stdout); } };

let server = null, log = '', print = '';
async function stop() { if (server) { const s = server; server = null; const end = new Promise(r => s.once('close', r)); s.kill(); await end; } }
async function serve(cert = 'a') {
  await stop();
  const dir = path.join(T, `sunucu-${cert}`);
  log = path.join(dir, 'sunucu.log');
  server = spawn(process.execPath, [path.join(__dirname, 'checkpoint-sunucu.js')], { env: { ...process.env, CP_DENEME_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  print = JSON.parse(await new Promise(r => server.stdout.once('data', d => r(String(d).split('\n')[0])))).parmakizi;
}
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const count = () => { const n = {}; for (const l of lines()) if (['GIRIS', 'KOD'].includes(l.olay)) n[l.olay] = (n[l.olay] || 0) + 1; return n; };
const seen = async what => { for (let i = 0; i < 300; i++) { if (lines().some(l => l.olay === what)) return true; await sleep(100); } return false; };

let db;
const ft = () => (BigInt(Date.now()) + 11644473600000n) * 10000n;
/** Windows bildirim listesine SMS. */
const sms = (sender, text) => db.prepare("insert into Notification (HandlerId, Type, Payload, ArrivalTime) values (1, 'toast', ?, ?)").run(Buffer.from(`<toast><visual><binding><text id="1">${sender}</text><text id="2">${text}</text></binding></visual></toast>`), ft());

async function setup() {
  if (/status: (?!Idle)/.test(trac('info'))) throw new Error('Check Point su an bosta degil, once baglantiyi kes');
  fs.mkdirSync(path.join(T, 'cfg', 'vpn'), { recursive: true });
  fs.writeFileSync(process.env.SAP_SYSTEMS_FILE, JSON.stringify({ systems: {} }));
  const v = async (user, pass, site = HOST) => ({ type: 'checkpoint', site, user, otp: 'sms', otp_sender: 'SATICI', passwordEnc: await c.protect(pass), sap_systems: [] });
  fs.writeFileSync(c.P.vpn, JSON.stringify({ dogru: await v('tokensiz', SIFRE), yanlis: await v('tokensiz', 'yanlis-sifre'), kodlu: await v('tokenli', SIFRE), tirnak: await v('tokensiz', 'a"b'), olmayan: await v('tokensiz', SIFRE, '192.0.2.1') }));
  db = new DatabaseSync(process.env.PROJELER_BILDIRIM);
  db.exec("pragma journal_mode=wal; create table NotificationHandler (RecordId integer primary key, PrimaryId text); create table Notification (Id integer primary key, HandlerId integer, Type text, Payload blob, ArrivalTime int64); insert into NotificationHandler values (1, 'Microsoft.YourPhone_x!YourPhoneMessages_y')");
  await serve();
  trac('delete', '-s', HOST);
  if (!/successfully created/.test(trac('create', '-s', HOST, '-lo', 'Authentication', '-f', print))) throw new Error('127.0.0.1 baglantisi eklenemedi');
}
const clean = () => fs.rmSync(STATE, { force: true });
const state = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return { attempts: {} }; } };
const free = () => !Object.keys(state().attempts).length;
const opt = o => ({ onStep: s => console.log(`      ${s}`), ...o });
const never = { onCode: () => new Promise(() => {}) };
const go = (name, o) => cp.connect(name, opt(o));
/** Baglanti bittikten sonra programin kendi basina yeniden girip girmedigini gormek icin. */
const silent = async r => { console.log('      80 saniye izleniyor'); await sleep(80000); return r; };
const idle = () => !/status: (?!Idle)/.test(trac('info'));

const tests = [
  ['dogru sifre, kod yok: baglanir', { GIRIS: 1 }, r => r.ok && free(), () => go('dogru')],
  ['bagliyken: yeniden girmez', { GIRIS: 1 }, r => r.ok && r.already, async () => { await go('dogru'); return go('dogru'); }],
  ['kesme: kendiliginden geri baglanmaz', { GIRIS: 1 }, r => r.ok && r.name === 'dogru' && idle(), async () => { await go('dogru'); return silent(await cp.disconnect()); }],
  ['yanlis sifre: tek giris, sonra kilit', { GIRIS: 1 }, r => r.reason === 'refused' && idle(), () => go('yanlis')],
  ['ayni yanlis sifre tekrar: sunucuya hic gidilmez', {}, r => r.reason === 'locked' && !r.sent, () => go('yanlis'), true],
  ['force ile: bir giris daha', { GIRIS: 1 }, r => r.reason === 'refused', () => go('yanlis', { force: true }), true],
  ['kod dogru: bir giris, bir kod', { GIRIS: 1, KOD: 1 }, r => r.ok && free(), () => go('kodlu', { onCode: async () => { await sleep(1500); return KOD; } })],
  ['kod SMS bildiriminden, eski SMS kullanilmaz', { GIRIS: 1, KOD: 1 }, r => r.ok && Object.values(state().senders)[0] === 'SATICI', async () => { sms('SATICI', '999999'); const p = go('kodlu', never); if (await seen('SMS')) { await sleep(2500); sms('BANKA', 'Tek kullanimlik sifre 888888'); sms('SATICI', KOD); } return p; }],
  ['kod baska surecten (telefon)', { GIRIS: 1, KOD: 1 }, r => r.ok, async () => { const p = go('kodlu', never); for (let i = 0; i < 100 && !giveCode('kodlu', KOD).ok; i++) await sleep(300); return p; }],
  ['kod yanlis: bir giris, bir kod, sessizlik', { GIRIS: 1, KOD: 1 }, r => r.reason === 'code' && !free() && idle(), async () => silent(await go('kodlu', { onCode: async () => '999999' }))],
  ['kod yanlis tekrar: hic gidilmez', {}, r => r.reason === 'locked', () => go('kodlu'), true],
  ['force ile yeniden: yeni SMS\'in koduyla baglanir', { GIRIS: 2, KOD: 2 }, r => r.ok && free(), async () => { await go('kodlu', { onCode: async () => '999999', force: true }); return go('kodlu', { onCode: async () => KOD, force: true }); }, true],
  ['kod hic gelmez: program ikinci kez girmez', { GIRIS: 1 }, r => r.reason === 'timeout' && free() && idle(), async () => silent(await go('kodlu', never))],
  ['kod girmekten vazgecme: kilit yok', { GIRIS: 1 }, r => r.reason === 'cancelled' && free() && idle(), () => go('kodlu', { onCode: async () => null })],
  ['sunucu kod beklerken kopar: program yeniden girmez', { GIRIS: 1 }, r => !r.ok && free() && idle(), async () => { const p = go('kodlu', never); await seen('SMS'); await sleep(1500); await stop(); const r = await p; await serve(); return silent(r); }],
  ['sunucu kapali: sifre gitmez, sonra da girmez', {}, r => r.reason === 'unreachable' && !r.sent, async () => { await stop(); const r = await go('dogru'); await serve(); return silent(r); }],
  ['pencere onceden acilmis: tek giris', { GIRIS: 1 }, r => r.ok, async () => { trac('connectgui', '-s', HOST); await sleep(4000); return go('dogru'); }],
  ['elle yapilan yanlis kodlu giristen hemen sonra: tek yeni giris', { GIRIS: 2, KOD: 2 }, r => r.ok, async () => { await manual(); return go('kodlu', { onCode: async () => KOD }); }],
  ['ayni anda iki baglanti: ikincisi baslamaz', { GIRIS: 1 }, r => r[1].reason === 'busy' && r[0].ok, () => Promise.all([go('dogru'), sleep(300).then(() => go('dogru'))])],
  ['cift tirnakli sifre: gitmez', {}, r => r.reason === 'letters' && !r.sent, () => go('tirnak')],
  ['programda olmayan baglanti: gitmez', {}, r => r.reason === 'profile' && !r.sent, () => go('olmayan')],
  ['sunucu kimligi degisti: sifre gitmez', {}, r => r.reason === 'cert' && !r.sent && idle(), async () => { await serve('b'); return go('dogru'); }],
  ['yeni kimlik onaylandi: girer', { GIRIS: 1 }, r => r.ok, () => go('dogru', { acceptCert: true }), true],
];

/** Kullanicinin Check Point penceresinden kendisi girip kodu yanlis yazmasi: program sifreyi bir sure saklar. */
async function manual() {
  const { Driver } = require('../vpn-ortak.js');
  const d = new Driver('checkpoint.ps1', 'Elle'), from = fs.statSync(HELPDESK).size;
  const until = async f => { for (let i = 0; i < 100; i++) { const w = await d.send('read'); if (f(w)) return; await sleep(200); } throw new Error('elle giris olmadi'); };
  trac('connectgui', '-s', HOST);
  await until(w => w.Login && /No need to upgrade/.test(fs.readFileSync(HELPDESK).subarray(from).toString('latin1')));
  await sleep(400);
  await d.send('fill', { site: HOST, user: 'tokenli', pass: SIFRE });
  await d.send('connect', { site: HOST, user: 'tokenli', length: SIFRE.length });
  await until(w => w.Code);
  await d.send('answer', { site: HOST, code: '999999' });
  await until(w => w.Login);
  d.close();
}

(async () => {
  let bad = 0;
  try {
    await setup();
    for (const [name, want, good, run, keep] of tests.filter(t => !process.argv[2] || t[0].includes(process.argv[2]))) {
      if (!keep) clean();
      if (!/yeni kimlik/.test(name) && !log.includes('sunucu-a')) await serve('a');
      fs.rmSync(log, { force: true });
      console.log(`\n${name}`);
      const t0 = Date.now();
      let r; try { r = await run(); } catch (e) { r = { hata: e.stack }; }
      const got = count(), ok = !r.hata && JSON.stringify(got) === JSON.stringify(want) && !!good(r);
      if (!ok) bad++;
      console.log(`  ${ok ? 'GECTI' : 'KALDI'}  ${((Date.now() - t0) / 1000).toFixed(1)}s  sunucuya giden: ${JSON.stringify(got)}  ${r.hata || JSON.stringify(r)}`);
      trac('disconnect');
      await sleep(1500);
    }
  } catch (e) { bad++; console.log(e.message); }
  trac('disconnect'); trac('delete', '-s', HOST);
  await stop();
  if (db) db.close();
  await sleep(1000);
  try { fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* gecici klasor */ }
  console.log(bad ? `\n${bad} senaryo kaldi` : '\nhepsi gecti');
  process.exit(bad ? 1 : 0);
})();
