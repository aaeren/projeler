// Mac'te Check Point girisini programin komut satirinin taklidiyle (sahte-trac.js) dener. Gercek programa ve ayarlara dokunmaz.
//   node deneme/checkpoint-dene-mac.js [senaryo adinin bir parcasi]
// Kod akisini, kurallari ve uc birim koprusunu (checkpoint.exp) gosterir; gercek Check Point'in boyle davrandigini gostermez.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-dene-')), at = (...p) => path.join(T, ...p);
process.env.SAP_SYSTEMS_FILE = at('cfg', 'systems.json');
process.env.PROJELER_VPN_DIR = at('durum');
process.env.PROJELER_ANAHTAR_ADI = 'Projeler deneme';
process.env.PROJELER_MAC_TRAC = at('trac');
process.env.PROJELER_MAC_MESAJLAR = at('chat.db');
process.env.PROJELER_VPN_SURE = JSON.stringify({ poll: 60, page: 0, open: 10000, login: 10000, code: 3000, quiet: 0, idle: 5000, reach: 0 });
const c = require('../cekirdek.js');
const o = require('../vpn-ortak.js');
const cp = require('../checkpoint.js');
const { sms } = require('../vpn-mac.js');
if (!o.DIR.startsWith(T)) throw new Error('deneme gercek klasore bakiyor');
// Kod yalnizca sahte mesaj veritabanindan okunur: ekrandaki bildirimler icin izin istenmesin.
cp.setClient({ ...require('../checkpoint-mac.js'), messages: () => ({ close() {}, send: async (cmd, q) => (cmd === 'sms' ? sms(q) : []) }) });

const SITE = 'vpn.ornek.com', PASS = "Gizli$[x]{y}\\1 ş'&%;#~", KOD = '123456', STATE = at('durum', 'vpn-durum.json');
const did = () => { try { return fs.readFileSync(at('trac', 'is.txt'), 'utf8').trim().split('\n'); } catch { return []; } };
const free = () => !Object.keys(JSON.parse(fs.readFileSync(STATE, 'utf8')).attempts).length;
const go = (more = {}, name = 'dogru') => cp.connect(name, { onStep: s => console.log(`      ${s}`), ...more });
const cut = async p => { const r = await p; return { ...r, kesme: r.ok && await cp.disconnect() }; };
const cutOk = r => r.ok && r.kesme.ok && r.kesme.name === 'dogru' && free();

const IN = ['connect', 'giris a'], OUT = ['disconnect'], CLEAN = ['connect', 'disconnect', 'iptal'];
const tests = [
  ['kullanici ve sifre sorulur: tek giris, baglanir, kesilir', {}, [...IN, ...OUT], cutOk, () => cut(go())],
  ['yanlis sifre: tek giris, sonra kilit', {}, [...IN, 'red'], r => r.reason === 'refused' && r.sonra.reason === 'locked' && !free(), async () => ({ ...await go({}, 'yanlis'), sonra: await go({}, 'yanlis') })],
  ['yanlis sifreden sonra yeniden sorulur: ikinci kez yazilmaz', { red: 'sorar' }, [...IN, 'red', 'disconnect', 'iptal'], r => r.reason === 'refused' && !free(), () => go({}, 'yanlis')],
  ['bilgileri komut satirindan isteyen surum', { soru: 'yok' }, ['connect', 'connect -u', 'giris a', ...OUT], cutOk, () => cut(go())],
  ['programda kayitli kullaniciyla degil, paneldekiyle girilir', { soru: 'sifre' }, ['connect', 'disconnect', 'iptal', 'connect -u', 'giris a', ...OUT], cutOk, () => cut(go())],
  ['kod elle', { code: KOD }, [...IN, 'kod dogru', ...OUT], cutOk, () => cut(go({ onCode: async q => { if (!/SMS OTP/.test(q)) throw new Error(q); return KOD; } }))],
  ['kod SMS\'ten okunur, gonderen ogrenilir', { code: KOD }, [...IN, 'kod dogru', ...OUT], r => cutOk(r) && JSON.stringify(JSON.parse(fs.readFileSync(STATE, 'utf8')).senders) === `{"${SITE}|a":"+900000000000"}`, () => {
    let asked; const wait = new Promise(ok => { asked = ok; });
    wait.then(() => { message(2, 'Kampanya kodu: 555555'); message(1, `Your token code is ${KOD}`); });
    message(1, 'Token code: 999999', 60000);
    return cut(go({ onCode: () => { asked(); return new Promise(() => {}); } }));
  }],
  ['kod yanlis: tek kod, sonra kilit', { code: KOD }, [...IN, 'kod yanlis', 'red', ...CLEAN], r => r.reason === 'code' && !free(), () => go({ onCode: async () => '999999' })],
  ['kod gelmezse vazgecilir, program kendi basina yeniden girmesin diye temizlenir', { code: KOD }, [...IN, 'disconnect', 'iptal'], r => r.reason === 'timeout' && free(), () => go({ onCode: () => new Promise(() => {}) })],
  ['sunucuya ulasilamaz: sifre gitmez', { hata: 'Failed to connect to the site' }, ['connect', 'connect', ...Array(5).fill('disconnect')], r => r.reason === 'unreachable' && !r.sent && free(), () => go()],
  ['sunucunun kimligi degismis: sifre gitmez, onaylaninca girer', { parmak: 'ABLE BAKER CHAR' }, ['connect', 'onaylanmadi', 'connect', 'onaylandi', 'giris a', ...OUT], r => cutOk(r) && r.once.reason === 'cert' && !r.once.sent && /ABLE BAKER CHAR/.test(r.once.error), async () => { const once = await go(); return { once, ...await cut(go({ acceptCert: true })) }; }],
];

const sql = q => { const r = spawnSync('/usr/bin/sqlite3', [at('chat.db'), q], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
const message = (who, text, ago = 0) => sql(`insert into message (text, handle_id, is_from_me, date) values ('${text}', ${who}, 0, ${BigInt(Date.now() - ago - 978307200000) * 1000000n})`);

(async () => {
  fs.mkdirSync(at('cfg', 'vpn'), { recursive: true }); fs.mkdirSync(at('trac'));
  fs.copyFileSync(path.join(__dirname, 'sahte-trac.js'), at('trac', 'trac')); fs.chmodSync(at('trac', 'trac'), 0o755);
  fs.writeFileSync(process.env.SAP_SYSTEMS_FILE, JSON.stringify({ systems: {} }));
  const v = async pass => ({ type: 'checkpoint', site: SITE, user: 'a', otp: 'sms', passwordEnc: await c.protect(pass), sap_systems: [] });
  fs.writeFileSync(c.P.vpn, JSON.stringify({ dogru: await v(PASS), yanlis: await v('yanlis') }));
  sql("create table message (ROWID integer primary key, text text, attributedBody blob, handle_id integer, is_from_me integer, date integer); create table handle (ROWID integer primary key, id text); insert into handle values (1, '+900000000000'), (2, 'DEPO')");
  let bad = 0;
  for (const [name, set, want, good, run] of tests.filter(t => !process.argv[2] || new RegExp(process.argv[2]).test(t[0]))) {
    for (const f of [STATE, at('trac', 'is.txt'), at('trac', 'durum.txt')]) fs.rmSync(f, { force: true });
    fs.writeFileSync(at('trac', 'ayar.json'), JSON.stringify({ site: SITE, pass: PASS, ...set }));
    console.log(`\n${name}`);
    const t0 = Date.now();
    let r; try { r = await run(); } catch (e) { r = { hata: e.stack }; }
    const got = did(), ok = !r.hata && JSON.stringify(got) === JSON.stringify(want) && !!good(r);
    if (!ok) bad++;
    console.log(`  ${ok ? 'GECTI' : 'KALDI'}  ${((Date.now() - t0) / 1000).toFixed(1)}s  ${got.join(' > ')}  ${r.hata || JSON.stringify(r)}`);
  }
  spawnSync('/usr/bin/security', ['delete-generic-password', '-a', 'projeler', '-s', process.env.PROJELER_ANAHTAR_ADI]);
  fs.rmSync(T, { recursive: true, force: true });
  console.log(bad ? `\n${bad} senaryo kaldi` : '\nhepsi gecti');
  process.exit(bad ? 1 : 0);
})();
