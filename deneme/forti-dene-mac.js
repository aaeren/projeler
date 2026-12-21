// Mac'te otomatik girisi gercek FortiClient ile ama yalnizca sahte sunucuya karsi dener.
//   node deneme/forti-dene-mac.js [senaryo adinin bir parcasi]
// Hazirlik: deneme/forti-kur-mac.sh. FortiClient'ta 127.0.0.1:10443 adresli "TEST" ve "Işık VPN ğş" baglantilari olmali.
// Gercek VPN ve SAP ayarlarina dokunmaz.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'forti-dene-'));
process.env.SAP_SYSTEMS_FILE = path.join(T, 'cfg', 'systems.json');
process.env.PROJELER_VPN_DIR = path.join(T, 'durum');
process.env.PROJELER_ANAHTAR_ADI = 'Projeler deneme';
const c = require('../cekirdek.js');
const forti = require('../forti.js');
const { giveCode } = require('../vpn-ortak.js');
const { SIFRE, TURKCE_SIFRE, KOD } = require('./forti-sunucu.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sh = (exe, ...a) => spawnSync(exe, a, { encoding: 'utf8' }).stdout;
const STATE = path.join(T, 'durum', 'vpn-durum.json');
const TURKCE = 'Işık VPN ğş';

let server = null, log = '';
async function serve(cert = 'a') {
  if (server) { server.kill(); await sleep(400); }
  const dir = path.join(T, `sunucu-${cert}`);
  log = path.join(dir, 'sunucu.log');
  server = spawn(process.execPath, [path.join(__dirname, 'forti-sunucu.js')], { env: { ...process.env, FORTI_DENEME_DIR: dir, FORTI_DENEME_TUNEL: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => server.stdout.once('data', r));
}
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const state = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const free = () => !Object.keys(state().attempts).length;
const clean = () => fs.rmSync(STATE, { force: true });
const opt = o => ({ onStep: s => console.log(`      ${s}`), ...o });

async function setup() {
  fs.mkdirSync(path.join(T, 'cfg', 'vpn'), { recursive: true });
  fs.writeFileSync(process.env.SAP_SYSTEMS_FILE, JSON.stringify({ systems: {} }));
  const v = async (user, pass, tunnel = 'TEST', more) => ({ type: 'forticlient', tunnel, user, passwordEnc: await c.protect(pass), sap_systems: [], ...more });
  fs.writeFileSync(c.P.vpn, JSON.stringify({
    dogru: await v('tokensiz', SIFRE), yanlis: await v('tokensiz', 'yanlis-sifre'), kodlu: await v('tokenli', SIFRE), isik: await v('tokensiz', SIFRE, TURKCE),
    turkce: await v('turkce', TURKCE_SIFRE), olmayan: await v('tokensiz', SIFRE, 'Boyle Bir Baglanti Yok'),
  }));
}

const up = () => /\(Connected\)[^\n]*fortinet/.test(sh('/usr/sbin/scutil', '--nc', 'list'));
/** Baglaninca keser, sonuca kesme sonucunu da ekler. */
async function andCut(p) {
  const r = await p, was = up();
  return { ...r, bagliydi: was, kesme: r.ok ? await forti.disconnect() : null, sonra: up() };
}
const cutOk = r => r.ok && r.bagliydi && r.kesme.ok && !r.kesme.already && !r.sonra;
const seen = async (what, ms = 60000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (lines().some(l => l.olay === what)) return true; return false; };

const tests = [
  ['dogru sifre: tek giris, baglanir, kesilir', { GIRIS: 1 }, r => cutOk(r) && r.kesme.name === 'TEST' && free(), () => andCut(forti.connect('dogru', opt()))],
  // FortiClient baglanti kesildikten bir iki saniye sonra ekranini bastan ciziyor, yeni giris o ana denk gelebilir.
  ['kesilir kesilmez yeniden baglanma: her seferinde tek giris', { GIRIS: 5 }, r => r.hepsi.every(cutOk) && free(), async () => {
    const hepsi = [];
    for (const wait of [0, 400, 800, 1200, 1600]) { hepsi.push(await andCut(forti.connect('dogru', opt()))); await sleep(wait); }
    return { hepsi };
  }],
  ['yanlis sifre: tek giris, sonra kilit', { GIRIS: 1 }, r => r.reason === 'refused' && /kabul etmedi/.test(r.error) && !free(), () => forti.connect('yanlis', opt())],
  ['ayni yanlis sifre tekrar: sunucuya hic gidilmez', {}, r => r.reason === 'locked' && !r.sent, () => forti.connect('yanlis', opt()), true],
  ['kod dogru: bir giris, bir kod', { GIRIS: 1, KOD: 1 }, r => cutOk(r) && free(), () => andCut(forti.connect('kodlu', opt({ onCode: async () => { await sleep(1500); return KOD; } })))],
  ['kod yanlis: bir giris, bir kod, sonra kilit', { GIRIS: 1, KOD: 1 }, r => r.reason === 'code' && !free(), () => forti.connect('kodlu', opt({ onCode: async () => '999999' }))],
  ['kod girmekten vazgecme: kilit yok', { GIRIS: 1 }, r => r.reason === 'cancelled' && free(), () => forti.connect('kodlu', opt({ onCode: async () => null }))],
  ['vazgectikten sonra yeniden: kodu sorar, baska surecten (telefon) gelir', { GIRIS: 1, KOD: 1 }, r => cutOk(r), async () => {
    const p = forti.connect('kodlu', opt({ onCode: () => new Promise(() => {}) }));
    for (let i = 0; i < 100 && !giveCode('kodlu', KOD).ok; i++) await sleep(300);
    return andCut(p);
  }],
  ['Turkce adli baglanti listeden secilir', { GIRIS: 1 }, r => cutOk(r) && r.kesme.name === TURKCE, () => andCut(forti.connect('isik', opt()))],
  ['Turkce harfli sifre bozulmadan gider', { GIRIS: 1 }, cutOk, () => andCut(forti.connect('turkce', opt()))],
  ['baska VPN bagliyken: dokunmaz', { GIRIS: 1 }, r => r.ok && r.ikinci.already && r.oburu.reason === 'other' && r.oburu.current === 'TEST' && r.bagliydi && r.kesme.ok, async () => {
    const r = await forti.connect('dogru', opt());
    return { ikinci: await forti.connect('dogru', opt()), oburu: await forti.connect('isik', opt()), ...await andCut(Promise.resolve(r)) };
  }],
  ['sertifika degisti: sifre gitmez', {}, r => r.reason === 'cert' && !r.sent, async () => {
    clean(); fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ certs: { '127.0.0.1:10443': { print: 'baska' } } }));
    return forti.connect('dogru', opt());
  }],
  ['yeni sertifika onaylandi: girer', { GIRIS: 1 }, cutOk, () => andCut(forti.connect('dogru', opt({ acceptCert: true }))), true],
  ['FortiClient\'ta olmayan baglanti: gitmez', {}, r => r.reason === 'profile' && !r.sent, () => forti.connect('olmayan', opt())],
  ['sunucu kapali: sifre gitmez', {}, r => r.reason === 'unreachable' && !r.sent, async () => { server.kill(); await sleep(400); const r = await forti.connect('dogru', opt()); await serve(); return r; }],
  ['FortiClient kapaliyken ve kucultulmusken: acilir, tek giris', { GIRIS: 2 }, r => cutOk(r) && cutOk(r.kucuk), async () => {
    sh('/usr/bin/osascript', '-e', 'quit app "FortiClient"'); await sleep(2500);
    const r = await andCut(forti.connect('dogru', opt()));
    sh('/usr/bin/osascript', '-e', 'tell application "System Events" to tell process "FortiClient" to set value of attribute "AXMinimized" of window 1 to true'); await sleep(1000);
    return { ...r, kucuk: await andCut(forti.connect('dogru', opt())) };
  }],
  ['kod SMS\'ten okunur', { GIRIS: 1, KOD: 1 }, cutOk, sms],
  ['kod ekrandaki bildirimden okunur, gonderen ogrenilir', { GIRIS: 1, KOD: 1 }, r => cutOk(r) && state().senders['127.0.0.1:10443|tokenli'] === '+900000000000', banner],
  ['kod beklerken program coker: deneme kullanilmis sayilir', { GIRIS: 1 }, r => r.reason === 'locked', async () => {
    const p = spawn(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, '..', 'forti.js'))}).connect('kodlu', { onCode: () => new Promise(() => {}) })`], { env: process.env, stdio: 'ignore' });
    await seen('GIRIS'); await sleep(1500);
    p.kill('SIGKILL');
    await sleep(1000);
    return forti.connect('kodlu', opt());
  }],
  ['cokmeden sonra force: takili ekran temizlenir, kodu yeniden sorar', { GIRIS: 1, KOD: 1 }, cutOk, () => andCut(forti.connect('kodlu', opt({ force: true, onCode: async () => KOD }))), true],
];

/** Mesajlar programinin veritabaninin gercek semasiyla kopyasi: biri eski, biri giristen sonra gelen iki SMS. */
async function sms() {
  const f = path.join(T, 'chat.db'), q = s => { const r = spawnSync('/usr/bin/sqlite3', [f, s], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout; };
  q(sh('/usr/bin/sqlite3', '-readonly', path.join(os.homedir(), 'Library', 'Messages', 'chat.db'), '.schema message', '.schema handle').split('\n').filter(l => /^CREATE TABLE (message|handle) /.test(l)).join('\n'));
  q("insert into handle (ROWID, id, service) values (1, '+900000000000', 'SMS'), (2, 'DEPO', 'SMS')");
  const add = (who, text) => q(`insert into message (guid, text, handle_id, is_from_me, date) values ('${Math.random()}', '${text}', ${who}, 0, ${BigInt(Date.now() - 978307200000) * 1000000n})`);
  add(1, 'Token code: 999999');
  process.env.PROJELER_MAC_MESAJLAR = f;
  const p = forti.connect('kodlu', opt({ onCode: () => new Promise(() => {}) }));
  if (await seen('GIRIS')) { await sleep(2500); add(2, 'Kampanya kodu: 555555'); add(1, `Your token code is ${KOD}`); }
  const r = await andCut(p);
  delete process.env.PROJELER_MAC_MESAJLAR;
  return r;
}

/** iPhone'dan Mac'e iletilen SMS'in bildirimi gibi: baslikta numara, altinda metin. */
async function banner() {
  const say = (title, text) => sh('/usr/bin/osascript', '-e', `display notification ${JSON.stringify(text)} with title ${JSON.stringify(title)}`);
  say('+90 000 000 00 00', 'Token code: 999999');
  const p = forti.connect('kodlu', opt({ onCode: () => new Promise(() => {}) }));
  if (await seen('GIRIS')) { await sleep(2500); say('DEPO', 'Kampanya kodu: 555555'); await sleep(1500); say('+90 000 000 00 00', `Your token code is ${KOD}`); }
  return andCut(p);
}

/** Dusen senaryodan geriye ekran goruntusu, sahte sunucunun ve FortiClient'in o sirada yazdiklari kalir. */
function keepLogs(n, since) {
  const dir = process.env.PROJELER_DENE_RESIM;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  sh('/usr/sbin/screencapture', '-x', path.join(dir, `forti-${n}.png`));
  if (fs.existsSync(log)) fs.copyFileSync(log, path.join(dir, `forti-${n}-sunucu.log`));
  for (const d of ['/Library/Application Support/Fortinet/FortiClient/Logs', path.join(os.homedir(), 'Library', 'Logs', 'FortiClient')]) {
    for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) {
      const p = path.join(d, f), st = fs.statSync(p);
      if (st.isFile() && st.mtimeMs >= since) fs.writeFileSync(path.join(dir, `forti-${n}-${f}`), fs.readFileSync(p).subarray(-60000));
    }
  }
}

(async () => {
  await setup(); await serve();
  let bad = 0;
  for (const [name, want, good, run, keep] of tests.filter(t => !process.argv[2] || new RegExp(process.argv[2]).test(t[0]))) {
    if (!keep) clean();
    fs.rmSync(log, { force: true });
    console.log(`\n${name}`);
    const t0 = Date.now();
    let r; try { r = await run(); } catch (e) { r = { hata: e.stack }; }
    const got = {}; for (const l of lines()) if (['GIRIS', 'KOD'].includes(l.olay)) got[l.olay] = (got[l.olay] || 0) + 1;
    const ok = !r.hata && JSON.stringify(got) === JSON.stringify(want) && !!good(r);
    if (!ok) { bad++; keepLogs(bad, t0); if (up()) await forti.disconnect(); }
    console.log(`  ${ok ? 'GECTI' : 'KALDI'}  ${((Date.now() - t0) / 1000).toFixed(1)}s  sunucuya giden: ${JSON.stringify(got)}  ${r.hata || JSON.stringify(r)}`);
  }
  server.kill();
  sh('/usr/bin/security', 'delete-generic-password', '-a', 'projeler', '-s', process.env.PROJELER_ANAHTAR_ADI);
  fs.rmSync(T, { recursive: true, force: true });
  console.log(bad ? `\n${bad} senaryo kaldi` : '\nhepsi gecti');
  process.exit(bad ? 1 : 0);
})();
