// node --test test.js   (gercek ayarlara dokunmaz, gecici klasorde calisir)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sap-panel-'));
const w = (p, v) => { const f = path.join(T, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); return f; };
const r = p => JSON.parse(fs.readFileSync(path.join(T, p), 'utf8'));

const MAC = process.platform === 'darwin';
const winTest = (name, fn) => test(name, { skip: process.platform !== 'win32' && 'yalnizca Windows' }, fn);
const macTest = (name, fn) => test(name, { skip: !MAC && 'yalnizca Mac' }, fn);

process.env.SAP_SYSTEMS_FILE = path.join(T, 'cfg', 'systems.json');
process.env.SAP_PANEL_SAPSHCUT = process.execPath;   // gercek SAP GUI yerine zararsiz bir program
process.env.SAP_PANEL_KOK = path.join(T, 'kok');
process.env.SAP_PANEL_LOGON = path.join(T, 'logon.xml');
process.env.SAP_PANEL_VPN_LISTE = JSON.stringify([
  { type: 'forticlient', tunnel: 'Ornek', site: '1.1.1.1:443' }, { type: 'forticlient', tunnel: 'Yalın VPN', site: '2.2.2.2' },
  { type: 'globalprotect', tunnel: '', site: 'vpn.firma.net' }]);
// Mac: gercek programlar yerine sahte Programlar klasoru, Anahtar Zinciri'nde ayri bir kayit (sonda silinir).
process.env.PROJELER_MAC_UYGULAMALAR = path.join(T, 'uygulamalar');
process.env.PROJELER_ANAHTAR_ADI = `Projeler deneme ${process.pid}`;
const c = require('./cekirdek.js');
const mac = require('./mac.js');
// Telefon: claude.exe yerine node, node da kok klasordeki "remote-control" dosyasini calistirir.
process.env.PROJELER_TELEFON_DIR = path.join(T, 'telefon');
process.env.PROJELER_CLAUDE = process.execPath;
process.env.PROJELER_CLAUDE_AYAR = path.join(T, 'claude.json');
process.env.PROJELER_TIK = '300';
const phone = require('./telefon.js');
process.env.PROJELER_VPN_DIR = path.join(T, 'vpn-durum');
process.env.PROJELER_VPN_SURE = JSON.stringify({ poll: 5, open: 100, login: 300, code: 300, idle: 60, blind: 20, busy: 20, reach: 0, alert: 30, back: 60, quiet: 1500, page: 0, outlook: 1500, permission: 2000 });
const forti = require('./forti.js');
const vpn = require('./vpn.js');
const ortak = require('./vpn-ortak.js');
const cp = require('./checkpoint.js');
// Klasorler yuklenirken okunur. Sira bozulursa testler gercek VPN kayitlarina yazar: hic baslamasin.
assert.ok(ortak.DIR.startsWith(T) && process.env.PROJELER_TELEFON_DIR.startsWith(T), 'testler gercek klasore bakiyor');

const mcp = s => `{\r\n  "mcpServers": { "sap": { "env": { "SAP_SYSTEM": "${s}" } } }\r\n}\r\n`;
function reset() {
  w('cfg/systems.json', { defaultSystem: 'ornek', systems: {
    ornek: { url: 'https://10.0.0.1:44300', client: '200', user: 'U', password: 'p1', language: 'TR', readOnly: false, ekstra: 5 },
    'ornek-http': { url: 'http://10.0.0.1:8000', client: '200', user: 'u', password: 'p1' },
    'ornek-qa': { url: 'https://10.0.0.2', client: '200', user: 'U', password: 'p1', readOnly: true },
    yalin: { url: 'https://10.0.0.3/', client: '100', user: 'H', password: 'p2', description: 'Yeni (PRD)' } } });
  w('cfg/vpn/vpn.json', { ornek: { type: 'forticlient', tunnel: 'Ornek', user: 'a', sap_systems: ['ornek', 'ornek-qa'] } });
  w('kok/musteri/ornek/app/.mcp.json', mcp('ornek'));
  w('kok/musteri/sirket/not.txt', 'x');
  w('kok/urun/urun_x/CLAUDE.md', 'x');
  w('logon.xml', '<Service type="SAPGUI" name="DEV" systemid="DEV" server="10.0.0.1:3200"/><Service type="SAPGUI" name="Y Shadow" systemid="XXX" server="10.0.0.3:3200"/>'
    + '<Service type="SAPGUI" name="Y&amp;Z &#x131;" systemid="PRD" server="10.0.0.3:3210"/><Service type="Reference" name="R"/>');
}
const form = o => ({ url: 'https://10.0.0.1:44300', client: '200', user: 'U', password: '', language: 'tr', insecureTls: true, readOnly: false, description: '', gui: '', ...o });
test.beforeEach(reset);
test.after(async () => {
  if (MAC) await mac.run('/usr/bin/security', ['delete-generic-password', '-s', process.env.PROJELER_ANAHTAR_ADI]);
  else phone.stop();
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Sahte SAP GUI for Java: aldigi argumanlari satir satir yazar. */
function fakeSapGui(version, body) {
  const exe = w(`uygulamalar/SAP Clients/SAPGUI ${version}/SAPGUI ${version}.app/Contents/MacOS/SAPGUI`, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(exe, 0o755);
}

test('durum: klasor, eslesme, ayni hesap, sifre sizmaz', async () => {
  const s = await c.state();
  assert.deepEqual(s.folders.map(f => f.group + ':' + f.label), ['musteri:ornek / app', 'musteri:sirket', 'urun:urun_x', 'ortak:kok']);
  const d = s.systems.find(x => x.name === 'ornek');
  assert.deepEqual([d.auto, d.folders, d.vpns], ['DEV (10.0.0.1:3200)', ['ornek / app'], ['ornek']]);
  assert.deepEqual([await c.handle('twins', { name: 'ornek' }), await c.handle('twins', { name: 'yalin' }), await c.handle('twins', { name: 'yok' })], [['ornek-http'], [], []]);
  assert.equal(s.systems.find(x => x.name === 'yalin').auto, 'Y&Z ı (10.0.0.3:3210)');
  assert.deepEqual(s.detected.map(x => [x.name, x.systems]), [['firma', []], ['yalin-vpn', ['yalin']]]);
  assert.ok(!/"p1"|"p2"/.test(JSON.stringify(s)));
});

test('sifre degisimi: bos birakilan korunur, istenirse ikiz kayit da degisir, bilinmeyen alan kalir', async () => {
  let v = (await c.state()).systems.find(x => x.name === 'ornek').version;
  assert.equal((await c.saveSystem({ old: 'ornek', name: 'ornek', version: v, form: form({ user: 'U2' }) })).ok, true);
  assert.deepEqual([await c.reveal('sap', 'ornek'), r('cfg/systems.json').systems.ornek.ekstra], ['p1', 5]);
  reset();
  v = (await c.state()).systems.find(x => x.name === 'ornek').version;
  assert.deepEqual((await c.saveSystem({ old: 'ornek', name: 'ornek', version: v, syncPassword: true, form: form({ password: 'yeni"ş' }) })).also, ['ornek-http']);
  assert.deepEqual(await Promise.all(['ornek', 'ornek-http', 'ornek-qa'].map(k => c.reveal('sap', k))), ['yeni"ş', 'yeni"ş', 'p1']);
  // Icinde duz metin sifre olan dosya kullanici istemeden cevrilmez
  assert.equal(r('cfg/systems.json').systems.ornek.password, 'yeni"ş');
});

test('ad degisimi klasoru, VPN\'i ve varsayilani da duzeltir, sira korunur', async () => {
  const v = (await c.state()).systems.find(x => x.name === 'ornek').version;
  assert.equal((await c.saveSystem({ old: 'ornek', name: 'Ornek-Dev', version: v, form: form() })).ok, true);
  assert.deepEqual([Object.keys(r('cfg/systems.json').systems)[0], r('cfg/systems.json').defaultSystem], ['ornek-dev', 'ornek-dev']);
  assert.equal(fs.readFileSync(path.join(T, 'kok/musteri/ornek/app/.mcp.json'), 'utf8'), mcp('ornek-dev'));
  assert.deepEqual(r('cfg/vpn/vpn.json').ornek.sap_systems, ['ornek-dev', 'ornek-qa']);
});

test('hatali giris ve cakisma yazmaz', async () => {
  const v = (await c.state()).systems.find(x => x.name === 'ornek').version;
  const before = fs.readFileSync(process.env.SAP_SYSTEMS_FILE, 'utf8');
  const t = (name, f, extra) => c.saveSystem({ old: 'ornek', name, version: v, form: form(f), ...extra });
  assert.equal((await t('satıcı')).field, 'name');
  assert.equal((await t('yalin')).field, 'name');
  assert.equal((await t('ornek', { url: '10.0.0.1' })).field, 'url');
  assert.equal((await t('ornek', { client: '1' })).field, 'client');
  assert.equal((await t('ornek', { user: '' })).field, 'user');
  assert.equal((await c.saveSystem({ old: null, name: 'yeni', form: form() })).field, 'password');
  assert.equal((await t('ornek', {}, { version: 'eski' })).conflict, true);
  assert.equal(fs.readFileSync(process.env.SAP_SYSTEMS_FILE, 'utf8'), before);
});

test('dosyayi ayni anda tek pencere yazar, yarida kalan kilit takilmaz', () => {
  const lock = `${c.P.systems}.kilit`, old = new Date(Date.now() - 60000);
  fs.writeFileSync(lock, '');
  fs.utimesSync(lock, old, old);
  c.updateJson(c.P.systems, x => { assert.ok(fs.existsSync(lock)); x.systems.ornek.user = 'U3'; return x; });
  assert.throws(() => c.updateJson(c.P.systems, () => { throw new Error('dur'); }), /dur/);
  const before = fs.statSync(c.P.systems).mtimeMs;
  c.updateJson(c.P.systems, () => null);
  assert.deepEqual([r('cfg/systems.json').systems.ornek.user, fs.statSync(c.P.systems).mtimeMs, fs.readdirSync(path.join(T, 'cfg')).filter(f => /kilit|yeni/.test(f))], ['U3', before, []]);
});

test('silme, yedek siniri, bozuk dosya', () => {
  c.deleteSystem('ornek');
  assert.ok(!r('cfg/systems.json').systems.ornek && !r('cfg/systems.json').defaultSystem);
  assert.deepEqual(r('cfg/vpn/vpn.json').ornek.sap_systems, ['ornek-qa']);
  w('cfg/backup/systems-elle.json', 'x');
  for (let i = 0; i < 13; i++) { c.updateJson(c.P.systems, x => x); const t = Date.now(); while (Date.now() - t < 3); }
  const b = fs.readdirSync(path.join(T, 'cfg/backup')).filter(f => f.startsWith('systems-'));
  assert.equal(b.length, 11);
  assert.ok(b.includes('systems-elle.json'));
  w('cfg/systems.json', '{bozuk');
  assert.throws(() => c.deleteSystem('yalin'), /okunamadı/);
  assert.equal(fs.readFileSync(process.env.SAP_SYSTEMS_FILE, 'utf8'), '{bozuk');
});

test('VPN sifresi sifreli durur ve geri acilir', async () => {
  const f = { type: 'forticlient', tunnel: 'Yalın VPN', site: '2.2.2.2', user: 'ali', password: 'Şif"re\\1 €$', otp: 'sms', systems: ['yalin'], note: '' };
  assert.equal((await c.saveVpn({ old: null, name: 'yalin-vpn', form: f })).ok, true);
  const raw = fs.readFileSync(c.P.vpn, 'utf8');
  assert.ok(!raw.includes('re\\\\1'));
  assert.equal(await c.reveal('vpn', 'yalin-vpn'), 'Şif"re\\1 €$');
  const enc = r('cfg/vpn/vpn.json')['yalin-vpn'].passwordEnc;
  const v = (await c.state()).vpns.find(x => x.name === 'yalin-vpn');
  await c.saveVpn({ old: 'yalin-vpn', name: 'yalin-vpn', version: v.version, form: { ...f, password: '', user: 'veli' } });
  assert.deepEqual([r('cfg/vpn/vpn.json')['yalin-vpn'].user, r('cfg/vpn/vpn.json')['yalin-vpn'].passwordEnc], ['veli', enc]);
  // Dosyaya elle duz metin yazilmis sifre: panelden yenisi girilince gider, gosterilen ve kopyalanan da yenisidir
  c.updateJson(c.P.vpn, x => { x['yalin-vpn'].password = 'elle'; return x; });
  assert.equal((await c.saveVpn({ old: 'yalin-vpn', name: 'yalin-vpn', force: true, form: { ...f, password: 'Yeni=1' } })).ok, true);
  assert.deepEqual([await c.reveal('vpn', 'yalin-vpn'), r('cfg/vpn/vpn.json')['yalin-vpn'].password], ['Yeni=1', undefined]);
});

test('GUI: ulasilamayan sistemde giris denenmez, ulasilanda dogru komut gider', async () => {
  if (MAC) fakeSapGui('7.80rev5', 'exit 0');
  const un = await c.openGui('yok');
  assert.match(un.error, /yok/);
  const srv = net.createServer(s => s.destroy()).listen(0, '127.0.0.1');
  await new Promise(x => srv.on('listening', x));
  srv.unref();   // test yarida duserse surec acik kalmasin
  const port = srv.address().port;
  // sapshcut yerine zararsiz bir program
  w('logon.xml', `<Service type="SAPGUI" name="HR  Dev ı" systemid="X" server="127.0.0.1:${port}"/><Service type="SAPGUI" name="Kapali" systemid="X" server="127.0.0.1:1"/>`);
  w('cfg/systems.json', { systems: { a: { url: 'https://x', user: 'U', password: 'p"1 2', client: '100', gui: 'HR  Dev ı' }, b: { url: 'https://x', user: 'U', password: 'p', gui: 'Kapali' } } });
  w('cfg/vpn/vpn.json', { dv: { type: 'forticlient', sap_systems: ['b'] } });
  const b = await c.openGui('b');
  assert.deepEqual([b.ok, b.unreachable, b.vpns], [false, true, ['dv']]);
  const { note, ...a } = await c.openGui('A');
  assert.deepEqual(a, { ok: true, name: 'a', entry: 'HR  Dev ı' });
  assert.equal(!!note, MAC);   // sifredeki tirnak ve bosluk Mac'te aktarilmaz, kullaniciya soylenir
  srv.close();
});

test('mac: baglanti dizgisi', () => {
  const e = (server, more) => ({ server, sid: 'ABC', routerPath: '', ms: null, ...more });
  assert.equal(mac.guiRoute(e('10.0.0.1:3210')), '/H/10.0.0.1/S/3210');
  assert.equal(mac.guiRoute(e('host:sapdp05')), '/H/host/S/3205');
  assert.equal(mac.guiRoute(e('host')), '/H/host/S/3200');
  for (const r of ['/H/r.example/S/3299/W/gizli', '/H/r.example/S/3299/W/gizli/', '/H/r.example/S/3299/W/gizli/H/']) assert.equal(mac.guiRoute(e('10.0.0.1:3200', { routerPath: r })), '/H/r.example/S/3299/W/gizli/H/10.0.0.1/S/3200');
  assert.equal(mac.guiRoute(e('PUBLIC', { ms: { host: 'ms', port: '3601' } })), '/M/ms/S/3601/G/PUBLIC');
  assert.equal(mac.guiRoute(e('PUBLIC', { ms: { host: 'ms', port: '' } })), '/M/ms/S/sapmsABC/G/PUBLIC');
  const g = password => mac.guiParams(e('h:3200'), { client: '100', user: 'U', language: 'TR', password });
  assert.deepEqual(g('Ab1!x#'), { params: 'conn=/H/h/S/3200&clnt=100&user=U&lang=TR&pass=Ab1!x#', passwordSent: true });
  // Bozulabilecek sifre hic gonderilmez: yanlis giris hesabi kilitler.
  for (const p of ['a&b', 'a%41', 'a+b', 'a b', 'a=b', 'şifre', 'a"b', 'a/b', 'a\\b']) assert.deepEqual(g(p), { params: 'conn=/H/h/S/3200&clnt=100&user=U&lang=TR', passwordSent: false }, p);
  assert.deepEqual(['https://a.example:44312/x', 'http://a.example:8001', 'https://a.example', 'https://a.example:8443', 'bozuk'].map(u => (mac.guessEntry(u) || {}).server), ['a.example:3212', 'a.example:3201', undefined, undefined, undefined]);
});

/** Sahte SAP: bilet servisi verilen cevabi doner, gelen istekleri yazar. */
async function fakeSap(status, body) {
  const seen = [];
  const srv = http.createServer((q, a) => {
    seen.push(`${q.url} ${Buffer.from((q.headers.authorization || '').slice(6), 'base64')} ${q.headers.cookie || ''}`.trim());
    const t = q.url.startsWith('/sap/bc/adt/security/reentranceticket');
    a.writeHead(t ? status : 200, t && status === 200 ? { 'set-cookie': ['SAP_SESSIONID_X_100=abc; path=/', 'MYSAPSSO2=gizli; path=/'] } : {});
    a.end(t ? body : '');
  }).listen(0, '127.0.0.1');
  await new Promise(x => srv.on('listening', x));
  srv.unref();
  return { url: `http://127.0.0.1:${srv.address().port}`, port: srv.address().port, seen, close: () => srv.close() };
}

test('mac: giris bileti ve kisayol dosyasi', async () => {
  const login = { client: '100', user: 'U', language: 'TR', password: 'ş&%1' };
  const t = 'AjExMDAgAA9wb3J0YWw6dGVzdA==/+x1';
  const ok = await fakeSap(200, `${t}\n`);
  assert.deepEqual(await mac.ticket(ok.url, login), { ticket: t });
  for (let i = 0; i < 50 && ok.seen.length < 2; i++) await new Promise(x => setTimeout(x, 20));
  assert.deepEqual(ok.seen, ['/sap/bc/adt/security/reentranceticket?sap-client=100&sap-language=TR U:ş&%1', '/sap/public/bc/icf/logoff  SAP_SESSIONID_X_100=abc']);
  ok.close();
  for (const [status, body, want] of [[401, '', { denied: true }], [403, 'x', {}], [404, 'x', {}], [200, '<html>giris sayfasi</html>', {}]]) {
    const s = await fakeSap(status, body);
    assert.deepEqual(await mac.ticket(s.url, login), want, String(status));
    assert.equal(s.seen.filter(x => x.includes('reentranceticket')).length, 1, 'tek istek');
    s.close();
  }
  assert.deepEqual(await mac.ticket('http://127.0.0.1:1', login), {});
  const text = mac.shortcut({ server: '10.0.0.1:3201', sid: 'ABC', routerPath: '/H/r/S/3299', ms: null }, { ...login, name: 'dev' }, t);
  assert.ok(text.includes(`guiparm="/H/r/S/3299/H/10.0.0.1/S/3201"\nName=ABC\nClient=100\n[User]\nName=U\nat="MYSAPSSO2=${t}"\nLanguage=TR\n`), text);
  assert.ok(!text.includes(login.password));
});

macTest('mac: SAP GUI biletle acilir, sifre reddedilince hic acilmaz', async () => {
  // Gercek Mac programi: dosyayi Finder'in verdigi yoldan alir ve icerigini yazar.
  const out = path.join(T, 'sap.txt'), app = path.join(T, 'uygulamalar', 'SAPGUI 8.10.app');
  fs.rmSync(path.join(T, 'uygulamalar'), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(app));
  const src = w('sahte.applescript', `on open f\n  do shell script "stat -f %Lp " & quoted form of POSIX path of (item 1 of f) & " > ${out}.y; cat " & quoted form of POSIX path of (item 1 of f) & " >> ${out}.y; mv ${out}.y ${out}"\nend open`);
  assert.equal((await mac.run('/usr/bin/osacompile', ['-o', app, src])).code, 0);
  const bin = path.join(app, 'Contents', 'MacOS');
  fs.copyFileSync(path.join(bin, fs.readdirSync(bin)[0]), path.join(bin, 'SAPGUI'));
  const s = await fakeSap(200, 'AjExMDAgAA9wb3J0YWw6dGVzdA==');
  w('logon.xml', `<Service type="SAPGUI" name="Dev" systemid="ABC" server="127.0.0.1:${s.port}"/>`);
  w('cfg/systems.json', { systems: { a: { url: s.url, user: 'U', password: 'a&b ş', client: '100' } } });
  await c.handle('seal');
  assert.match(r('cfg/systems.json').systems.a.passwordEnc, /^mac1:/);
  assert.deepEqual(await c.openGui('a'), { ok: true, name: 'a', entry: 'Dev' });
  assert.match(s.seen[0], / U:a&b ş$/);
  for (let i = 0; i < 150 && !fs.existsSync(out); i++) await new Promise(x => setTimeout(x, 100));
  const got = fs.readFileSync(out, 'utf8');
  assert.match(got, /^600\n\[System\]/);
  assert.match(got, /at="MYSAPSSO2=AjEx/);
  assert.ok(!got.includes('a&b'));
  fs.rmSync(out);
  // Acilamayan sifre: SAP'a hicbir sey gonderilmez.
  const asked = s.seen.filter(x => x.includes('reentranceticket')).length;
  w('cfg/systems.json', { systems: { a: { url: s.url, user: 'U', passwordEnc: 'mac1:AAAA', client: '100' } } });
  assert.match((await c.openGui('a')).error, /yeniden gir/);
  assert.equal(s.seen.filter(x => x.includes('reentranceticket')).length, asked);
  s.close();
  const no = await fakeSap(401, '');
  w('logon.xml', `<Service type="SAPGUI" name="Dev" systemid="ABC" server="127.0.0.1:${no.port}"/> `);
  w('cfg/systems.json', { systems: { a: { url: no.url, user: 'U', password: 'x', client: '100' } } });
  assert.match((await c.openGui('a')).error, /kabul etmedi/);
  await new Promise(x => setTimeout(x, 1500));
  assert.ok(!fs.existsSync(out), 'SAP GUI acilmamali');
  no.close();
  fs.rmSync(path.join(T, 'uygulamalar'), { recursive: true });   // sonraki test bunu en yeni surum sanmasin
});

macTest('mac: SAP GUI for Java dogru dizgiyle acilir, router ve en yeni surum kullanilir', async () => {
  const out = path.join(T, 'gui.txt');
  fakeSapGui('7.70rev9', `echo eski > '${out}'`);
  fakeSapGui('7.80rev10', `printf '%s\\n' "$@" > '${out}.yeni'; mv '${out}.yeni' '${out}'; sleep 3`);
  fakeSapGui('7.80rev5', `echo eski > '${out}'`);
  w('logon.xml', '<Landscape><Services><Service type="SAPGUI" uuid="s1" name="R Dev" systemid="X" server="10.9.9.9:3201" routerid="r1"/></Services><Routers><Router uuid="r1" name="r" router="/H/r.example/S/3299"/></Routers></Landscape>');
  // Bilet alinamayan sistem (adrese ulasilmiyor, yalnizca router): sifre baglanti dizgisinde.
  w('cfg/systems.json', { systems: { a: { url: 'https://127.0.0.1:1', user: 'KULLANICI', password: 'Gizli1!', client: '200', gui: 'R Dev' }, b: { gui: 'R Dev', url: 'https://127.0.0.1:1', user: 'KULLANICI', password: 'a&b', client: '200' } } });
  assert.deepEqual(await c.openGui('a'), { ok: true, name: 'a', entry: 'R Dev' });
  assert.deepEqual(fs.readFileSync(out, 'utf8').trim().split('\n'), ['-n', '-o', 'conn=/H/r.example/S/3299/H/10.9.9.9/S/3201&clnt=200&user=KULLANICI&lang=TR&pass=Gizli1!']);
  assert.match((await c.openGui('b')).note, /yapıştır/);
  assert.ok(!fs.readFileSync(out, 'utf8').includes('pass='));
  assert.ok(!JSON.stringify(await c.state()).includes('r.example'), 'router yolu (parolasi olabilir) panele gitmemeli');
  fakeSapGui('7.80rev10', 'exit 3');
  await assert.rejects(c.openGui('a'), /kod 3/);
  fs.rmSync(path.join(T, 'uygulamalar'), { recursive: true });
  assert.match((await c.openGui('a')).error, /SAP GUI for Java bulunamadı/);
});

test('SAP sifreleri sifreli durur, duz yazilmis olanlar ve yedekler cevrilir', async () => {
  const files = () => [c.P.systems, ...fs.readdirSync(c.P.backup).filter(f => /^systems-\d/.test(f)).map(f => path.join(c.P.backup, f))];
  const plain = () => files().filter(f => /Gizli|baska|Yeni=1/.test(fs.readFileSync(f, 'utf8')));
  const e = { url: 'https://h', client: '100', user: 'U' };
  w('cfg/systems.json', { systems: { a: { ...e, password: 'Gizli&ş1', not: 1 }, b: { ...e, url: 'http://h:8000', password: 'Gizli&ş1' }, c: { ...e, password: 'baska' }, d: { ...e, password: 'env:SIFREM' } } });
  c.updateJson(c.P.systems, x => x);   // eski surumun biraktigi gibi duz metinli bir yedek
  // Dosyayi okuyan eski bir MCP sunucusu olabilir: "Şifrele" denene kadar her sey eskisi gibi, icinde sifrelisi olsa da
  c.updateJson(c.P.systems, x => { x.systems.z = { ...e, passwordEnc: 'x' }; return x; });
  let s = await c.state();
  assert.deepEqual([s.clear, s.sealed, plain().length >= 2, r('cfg/systems.json').systems.a.password], [true, false, true, 'Gizli&ş1']);
  c.updateJson(c.P.systems, x => { delete x.systems.z; return x; });
  fs.copyFileSync(c.P.systems, `${c.P.systems}.yeni`);   // 1.5.0 kaydederken yarida kalmis
  await c.handle('seal');
  assert.equal(fs.existsSync(`${c.P.systems}.yeni`), false);
  s = await c.state();
  assert.deepEqual([s.errors, s.clear, s.sealed, s.systems.map(x => [x.name, x.hasPassword])], [[], false, true, [['a', true], ['b', true], ['c', true], ['d', true]]]);
  assert.deepEqual([await c.handle('twins', { name: 'a' }), await c.handle('twins', { name: 'c' })], [['b'], []]);
  assert.deepEqual(plain(), []);
  if (MAC) for (const f of files()) assert.equal(fs.statSync(f).mode & 0o077, 0, f);
  const now = r('cfg/systems.json').systems;
  assert.match(now.a.passwordEnc, MAC ? /^mac1:/ : /^01000000d08c9ddf0115d1118c7a00c04fc297eb[0-9a-f]+$/);
  assert.deepEqual([now.a.password, now.a.not, now.d.password, now.d.passwordEnc], [undefined, 1, 'env:SIFREM', undefined]);
  assert.deepEqual(await Promise.all(['a', 'c', 'd'].map(k => c.reveal('sap', k))), ['Gizli&ş1', 'baska', 'env:SIFREM']);
  const before = fs.readFileSync(c.P.systems, 'utf8');
  await c.state();
  assert.equal(fs.readFileSync(c.P.systems, 'utf8'), before, 'cevrilecek bir sey yokken dosyaya dokunulmaz');
  // Panelden degistirme
  const save = (password, extra) => c.saveSystem({ old: 'a', name: 'a', force: true, form: form({ ...e, password }), ...extra });
  assert.deepEqual((await save('Yeni=1', { syncPassword: true })).also, ['b']);
  assert.deepEqual([await Promise.all(['a', 'b', 'c'].map(k => c.reveal('sap', k))), plain()], [['Yeni=1', 'Yeni=1', 'baska'], []]);
  await save('');
  assert.equal(await c.reveal('sap', 'a'), 'Yeni=1');
  await save('env:SIFREM');
  assert.deepEqual([r('cfg/systems.json').systems.a.password, r('cfg/systems.json').systems.a.passwordEnc], ['env:SIFREM', undefined]);
  // Cevrilmis dosyaya sonradan elle yazilan (ya da eski surumun kaydettigi) sifre kendiliginden cevrilir, yeni yazilan gecerlidir
  c.updateJson(c.P.systems, x => { x.systems.b.password = 'Yeni=1x'; return x; });
  assert.deepEqual([(await c.state()).errors, await c.reveal('sap', 'b'), plain(), r('cfg/systems.json').systems.b.password], [[], 'Yeni=1x', [], undefined]);
  // Elle "password" alanina tasinan sifreli metin de sifredir: acilir, SAP'a oldugu gibi gitmez, ikinci kez sifrelenmez
  c.updateJson(c.P.systems, x => { x.systems.b.password = x.systems.b.passwordEnc; delete x.systems.b.passwordEnc; return x; });
  const moved = r('cfg/systems.json').systems.b.password;
  assert.deepEqual([(await c.state()).clear, await c.reveal('sap', 'b'), r('cfg/systems.json').systems.b.password], [false, 'Yeni=1x', moved]);
  // SAProuter adresinin icindeki sifre de cevrilir, sifresiz adres oldugu gibi kalir
  const route = '/H/r1/S/3299/W/Gizli r/H/r2';
  c.updateJson(c.P.systems, x => { x.systems.b.saprouter = route; x.systems.c.saprouter = '/H/r1/S/3299'; return x; });
  assert.deepEqual((await c.state()).errors, []);
  const routed = r('cfg/systems.json').systems;
  assert.deepEqual([plain(), routed.b.saprouter, await c.unprotect(routed.b.saprouterEnc), routed.c.saprouter, routed.c.saprouterEnc], [[], undefined, route, '/H/r1/S/3299', undefined]);
  // Bos ya da hepsi elle sifrelenmis dosyada yeni sifre de sifreli yazilir
  for (const systems of [undefined, { elle: { ...e, passwordEnc: now.a.passwordEnc } }]) {
    w('cfg/systems.json', { systems });
    assert.equal((await c.saveSystem({ old: null, name: 'ilk', form: form({ password: 'Gizli' }) })).ok, true);
    assert.deepEqual([plain(), await c.reveal('sap', 'ilk'), r('cfg/systems.json').sifreli], [[], 'Gizli', true]);
  }
  // Bozuk dosyaya dokunulmaz, hata iletisinde dosyadan parca (sifre olabilir) gecmez
  w('cfg/systems.json', '{ "systems": { "a": { "password": "Gizli" "user": 1 } } }');
  s = await c.state();
  assert.match(s.errors.join(), /systems\.json okunamadı, JSON biçimi bozuk \(satır 1, sütun \d+\)/);
  assert.doesNotMatch(s.errors.join(), /Gizli/);
});

winTest('acilamayan sifre: neden soylenir, SAP GUI acilmaz, dosya bozulmaz', async () => {
  const [good] = await c.protectAll(['Gizli']);
  const e = { url: 'https://h', client: '100', user: 'U' };
  w('cfg/systems.json', { systems: { a: { ...e, passwordEnc: good.slice(0, -8) }, b: { ...e, passwordEnc: 'mac1:AAAA' }, c: { ...e, passwordEnc: good } } });
  await assert.rejects(c.reveal('sap', 'a'), /Windows hesabıyla açılamadı.*yeniden gir/);
  await assert.rejects(c.reveal('sap', 'b'), /Mac'te kaydedilmiş.*yeniden gir/);
  assert.deepEqual([await c.reveal('sap', 'c'), await c.handle('twins', { name: 'c' }), await c.handle('twins', { name: 'a' })], ['Gizli', [], []]);
  const srv = net.createServer(s => s.destroy()).listen(0, '127.0.0.1');
  await new Promise(x => srv.on('listening', x));
  srv.unref();
  w('logon.xml', `<Service type="SAPGUI" name="Dev" systemid="X" server="127.0.0.1:${srv.address().port}"/>`);
  c.updateJson(c.P.systems, x => { x.systems.a.gui = 'Dev'; return x; });
  assert.match((await c.openGui('a')).error, /^a: .*yeniden gir/);
  srv.close();
  // Zor sifreler: tirnak, bosluk, Turkce harf, emoji, cok uzun
  const hard = [' "a b" ', "'$x`n%PATH%", 'ğüşıöçİ€', '😀', 'x'.repeat(5000), 'env', '\\'];
  const enc = await c.protectAll(hard);
  w('cfg/systems.json', { systems: Object.fromEntries(enc.map((p, i) => [`s${i}`, { ...e, user: `U${i}`, passwordEnc: p }])) });
  assert.deepEqual(await Promise.all(hard.map((_, i) => c.reveal('sap', `s${i}`))), hard);
});

winTest('PowerShell engelliyse panel yine acilir, sifre isleri nedenini soyler', async () => {
  const [enc] = await c.protectAll(['Gizli']);
  w('cfg/systems.json', { sifreli: true, systems: { a: { url: 'https://h', client: '100', user: 'U', passwordEnc: enc } } });
  w('bozuk/System32/WindowsPowerShell/v1.0/powershell.exe', 'exe degil');   // Windows bunu baslatmayi reddeder
  const { env } = process, keep = [env.SystemRoot, env.SAP_PANEL_VPN_LISTE];
  env.SystemRoot = path.join(T, 'bozuk');
  delete env.SAP_PANEL_VPN_LISTE;
  try {
    c.warmCopy();
    const s = await c.state();
    assert.deepEqual([s.errors, s.systems.map(x => x.name)], [[], ['a']]);
    for (const f of [() => c.copySecret({ kind: 'sap', name: 'a' }), () => c.reveal('sap', 'a')]) await assert.rejects(f(), /Windows PowerShell açılamadı \(/);
  } finally { [env.SystemRoot, env.SAP_PANEL_VPN_LISTE] = keep; }
});

winTest('sifre panoya kopyalanir, Windows pano gecmisine girmez', async () => {
  const x = await mac.run(process.execPath, [path.join(__dirname, 'deneme', 'pano-dene.js')]);
  assert.equal(x.code, 0, x.out + x.err);
});

test('VS Code listesi: sag tik menusu kayda gore degisir, kopyalama komutlari dogru seyi ister', async () => {
  const Module = require('module'), load = Module._load, ran = [], shown = [], cmds = {}, none = () => ({ dispose() {} });
  let tree;
  const vscode = {
    EventEmitter: class { event = none; fire() {} }, ThemeIcon: class {}, TreeItem: class { constructor(label) { this.label = label; } }, TreeItemCollapsibleState: {}, ProgressLocation: {},
    workspace: { onDidChangeWorkspaceFolders: none }, commands: { registerCommand: (id, fn) => { cmds[id] = fn; } },
    window: { createTreeView: (_, o) => { tree = o.treeDataProvider; return { visible: true, onDidChangeVisibility: none }; }, withProgress: (_, fn) => fn(), setStatusBarMessage: t => shown.push(t), showErrorMessage: t => shown.push(t), showQuickPick: async l => l[1] },
  };
  Module._load = (id, ...a) => (id === 'vscode' ? vscode : load(id, ...a));
  let view;
  try { view = require('./liste.js').register(async (cmd, a) => { ran.push([cmd, a]); if (a.name === 'yalin') throw new Error('olmadi'); }); } finally { Module._load = load; }
  const { menus, commands } = require('./package.json').contributes;
  assert.deepEqual(menus['view/item/context'].map(m => m.command).filter(id => !cmds[id]), []);
  const item = label => { const el = tree.getChildren().flatMap(g => tree.getChildren(g)).find(f => f.label === label); return { el, value: tree.getTreeItem(el).contextValue }; };
  const titles = (label, inline) => menus['view/item/context'].filter(m => m.group.startsWith('inline') === inline && new RegExp(m.when.match(/viewItem =~ \/(.+)\/$/)[1]).test(item(label).value))
    .map(m => commands.find(x => x.command === m.command).title);
  const base = ['Aç', 'Bu pencerede aç'], end = 'Dosya Gezgini\'nde göster';
  assert.deepEqual([titles('ornek / app', true), titles('ornek / app', false), titles('sirket', true), titles('sirket', false)],
    [['SAP şifresini kopyala', 'SAP GUI aç'], [...base, 'SAP GUI aç', 'SAP kullanıcısını kopyala', 'SAP şifresini kopyala', end], [], [...base, end]]);
  c.updateJson(c.P.vpn, x => { x.ornek.passwordEnc = 'x'; x.iki = { type: 'checkpoint', passwordEnc: 'x', sap_systems: ['ornek'] }; return x; });
  c.updateJson(c.P.systems, x => { delete x.systems.ornek.password; return x; });
  view.refresh();
  assert.deepEqual([titles('ornek / app', true), titles('ornek / app', false)], [['SAP GUI aç'], [...base, 'SAP GUI aç', 'SAP kullanıcısını kopyala', 'VPN şifresini kopyala', end]]);
  const { el } = item('ornek / app');
  for (const k of ['Kullanici', 'Sifre', 'VpnSifre']) await cmds[`projeler.klasor${k}`](el);
  assert.deepEqual(ran, [['copy', { text: 'U' }], ['copy', { secret: true, kind: 'sap', name: 'ornek' }], ['copy', { secret: true, kind: 'vpn', name: 'iki' }]]);
  await cmds['projeler.klasorSifre']({ ...el, system: 'yalin' });
  assert.deepEqual(shown, ['$(check) ornek kullanıcısı kopyalandı', '$(check) ornek SAP şifresi kopyalandı', '$(check) iki VPN şifresi kopyalandı', 'olmadi']);
});

macTest('mac: sifre dosyasi korumali, baska anahtarla ve Windows sifresiyle acilmaz', async () => {
  const f = { type: 'forticlient', tunnel: 'X', site: 's', user: 'u', password: 'Gizli', otp: '', systems: [], note: '' };
  assert.equal((await c.saveVpn({ old: null, name: 'x', form: f })).ok, true);
  for (const p of [c.P.vpn, ...fs.readdirSync(c.P.backup).filter(x => x !== 'systems-elle.json').map(x => path.join(c.P.backup, x))]) assert.equal(fs.statSync(p).mode & 0o077, 0, p);
  const enc = r('cfg/vpn/vpn.json').x.passwordEnc;
  assert.notEqual(await c.protect('Gizli'), enc);
  // Baska bir surec de ayni kaydi okuyabilmeli: anahtar bellekte degil, Anahtar Zinciri'nde.
  const other = await mac.run(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, 'cekirdek.js'))}).unprotect(${JSON.stringify(enc)}).then(x => process.stdout.write(x))`]);
  assert.deepEqual([other.code, other.out], [0, 'Gizli']);
  const bad = Buffer.from(enc.slice(5), 'base64'); bad[bad.length - 1] ^= 1;
  await assert.rejects(c.unprotect('mac1:' + bad.toString('base64')), /yeniden gir/);
  await assert.rejects(c.unprotect('01000000d08c'), /Windows/);
});

test('mac: ekrandaki bildirimden ve Mesajlar metninden kod', async () => {
  const { Notes, bodyText } = require('./vpn-mac.js');
  let shown = [{ title: '+90 000 000 00 00', text: 'Token code: 111111' }];
  const win = { send: async () => shown }, n = new Notes();
  await n.reset(win);
  await n.look(win);
  assert.deepEqual(n.with([]), [], 'girişten önce duran bildirim sayılmaz');
  shown = [...shown, { title: '+90 000 000 00 00', text: 'Token code: 222222' }];
  await n.look(win);
  shown = [];   // bildirim birkac saniyede kaybolur, gorulen unutulmaz
  await n.look(win);
  const hit = { sender: '+900000000000', text: 'Token code: 222222' };
  assert.deepEqual([n.with([]), n.with([hit])], [[hit], [hit]]);
  await n.reset({ send: async () => { throw new Error('izin yok'); } });
  assert.deepEqual(n.with([]), []);
  // Gercek bir Mac'te uretildi. Uzun yazida uzunluk 0x81 ya da 0x82 ile baslar.
  const b = Buffer.from('BAtzdHJlYW10eXBlZIHoA4QBQISEhBlOU011dGFibGVBdHRyaWJ1dGVkU3RyaW5nAISEEk5TQXR0cmlidXRlZFN0cmluZwCEhAhOU09iamVjdACFkoSEhA9OU011dGFibGVTdHJpbmcBhIQITlNTdHJpbmcBlYQBKxlZb3VyIHRva2VuIGNvZGUgaXMgMTIzNDU2hoQCaUkBGZKEhIQMTlNEaWN0aW9uYXJ5AJWEAWkBkoSYmB1fX2tJTU1lc3NhZ2VQYXJ0QXR0cmlidXRlTmFtZYaShISECE5TTnVtYmVyAISEB05TVmFsdWUAlYQBKoSbmwCGhoY=', 'base64');
  assert.equal(bodyText(b), 'Your token code is 123456');
  const head = b.subarray(0, b.indexOf(0x2b, b.indexOf('NSString', 90)) + 1), long = 'Doğrulama kodunuz: 654321. '.repeat(20), u = Buffer.from(long);
  assert.equal(bodyText(Buffer.concat([head, Buffer.from([0x81, u.length & 255, u.length >> 8]), u, Buffer.from('son')])), long);
  assert.deepEqual([bodyText(Buffer.alloc(0)), bodyText(Buffer.from('NSString')), bodyText(Buffer.from('baska bir sey'))], ['', '', '']);
});

macTest('mac: Mesajlar veritabanindan yalnizca giristen sonra gelenler okunur', async () => {
  const { sms } = require('./vpn-mac.js'), db = path.join(T, 'chat.db'), now = Date.now(), after = ortak.fileTime(now);
  const sql = async q => { const x = await mac.run('/usr/bin/sqlite3', [db, q]); assert.equal(x.code, 0, x.err); };
  const at = ms => `${BigInt(now + ms - 978307200000) * 1000000n}`;
  await sql("create table message (ROWID integer primary key, text text, attributedBody blob, handle_id integer, is_from_me integer, date integer); create table handle (ROWID integer primary key, id text); insert into handle values (1, '+900000000000')");
  const body = Buffer.concat([Buffer.from('....NSString'), Buffer.from([1, 0x95, 0x84, 1, 0x2b, 18]), Buffer.from('Token code: 222222')]);
  await sql(`insert into message (text, attributedBody, handle_id, is_from_me, date) values ('Token code: 111111', null, 1, 0, ${at(-60000)}), (null, X'${body.toString('hex')}', 1, 0, ${at(1000)}), ('kendi, mesajim' || char(10) || '333333', null, 1, 1, ${at(2000)}), ('virgullu, ğş' || char(10) || '444444', null, null, 0, ${at(3000)})`);
  process.env.PROJELER_MAC_MESAJLAR = db;
  assert.deepEqual(await sms({ after }), [{ sender: '', text: 'virgullu, ğş\n444444' }, { sender: '+900000000000', text: 'Token code: 222222' }]);
  process.env.PROJELER_MAC_MESAJLAR = path.join(T, 'yok', 'chat.db');   // Tam Disk Erisimi yoksa da okunamaz
  assert.deepEqual(await sms({ after }), []);
  delete process.env.PROJELER_MAC_MESAJLAR;
});

macTest('mac: FortiClient baglantilari ve izinleri', async () => {
  const { FortiMac } = require('./vpn-mac.js');
  const p = (name, port, more = '') => `<key>${name}</key><dict><key>Name</key><string>${name}</string><key>Server</key><string>vpn.x.com</string><key>ServerPort</key><integer>${port}</integer>${more}</dict>`;
  const f = process.env.PROJELER_FORTI_PLIST = w('vpn.plist', `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Profiles</key><dict>${p('Işık VPN ğş', 10443)}${p('Tarayici', 443, '<key>SSOEnabled</key><integer>1</integer>')}${p('Ipsec', 443, '<key>VpnType</key><integer>1</integer>')}</dict></dict></plist>`);
  assert.deepEqual((await mac.fortiProfiles(f)).sort((a, b) => b.port - a.port)[0], { name: 'Işık VPN ğş', server: 'vpn.x.com', port: 10443, type: 0, sso: false });
  // Panel acikken eklenen baglanti da gorunur, okunamayan dosyanin nedeni soylenir
  const list = process.env.SAP_PANEL_VPN_LISTE, plist = names => `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Profiles</key><dict>${names.map(n => p(n, 443)).join('')}</dict></dict></plist>`;
  const look = async () => { const s = await c.state(); return [s.detected.map(x => x.tunnel), s.vpnNote]; };
  delete process.env.SAP_PANEL_VPN_LISTE;
  try {
    const g = process.env.PROJELER_FORTI_PLIST = path.join(T, 'sonradan.plist');
    assert.deepEqual((await look())[0], []);
    w('sonradan.plist', plist([])); fs.utimesSync(g, 1, 1);
    assert.match((await look())[1], /kayıtlı bağlantı yok/);
    w('sonradan.plist', plist(['Yeni'])); fs.utimesSync(g, 2, 2);
    assert.deepEqual(await look(), [['Yeni'], '']);
    fs.chmodSync(g, 0); fs.utimesSync(g, 3, 3);
    assert.match((await look())[1], /okunamadı \(EACCES\)/);
  } finally { process.env.SAP_PANEL_VPN_LISTE = list; process.env.PROJELER_FORTI_PLIST = f; }
  // trust: pencereyi okuma izninin sirayla verilen cevaplari
  let trust, made = 0;
  class Fake extends FortiMac { start() { made++; this.win = { close() {}, send: async () => ({ trusted: trust.length > 1 ? trust.shift() : trust[0], pid: process.pid, who: 'Terminal' }) }; } }
  const d = new Fake(), steps = [], stop = x => e => e.reason === 'permission' && x.test(e.message);
  assert.deepEqual([await d.send('tunnel', { name: 'Işık VPN ğş' }), await d.send('tunnel', { name: 'yok' })], [{ found: true, server: 'vpn.x.com:10443' }, { found: false, server: '' }]);
  await assert.rejects(d.send('tunnel', { name: 'Tarayici' }), /SSO/);
  await assert.rejects(d.send('tunnel', { name: 'Ipsec' }), /IPsec/);
  trust = [false];
  await assert.rejects(d.prepare(s => steps.push(s)), stop(/Erişilebilirlik listesinde "Terminal"/));
  assert.ok(steps.length === 1 && /izin istiyor/.test(steps[0]) && made > 2, 'her bakışta yeni süreç');
  const t0 = Date.now();
  await assert.rejects(d.prepare(), stop(/Terminal/));
  assert.ok(Date.now() - t0 < 1000, 'bağlantı kesilirken beklenmez');
  trust = [false, true];   // izin beklerken verildi: sonraki denetimlere gecilir
  await d.prepare(() => {}).catch(e => assert.ok(stop(/ağ uzantısına|henüz hiç bağlanılmamış/)(e), e.message));
  delete process.env.PROJELER_FORTI_PLIST;
});

macTest('mac: Check Point girisi (programin taklidiyle)', async () => {
  const x = await mac.run(process.execPath, [path.join(__dirname, 'deneme', 'checkpoint-dene-mac.js')]);
  assert.equal(x.code, 0, x.out + x.err);
});

macTest('mac: VPN programi bulunur, kaldirici secilmez', () => {
  for (const a of ['FortiClientUninstaller', 'FortiClient', 'GlobalProtect', 'Endpoint Security VPN']) fs.mkdirSync(path.join(T, 'uygulamalar', `${a}.app`), { recursive: true });
  assert.deepEqual(['forticlient', 'globalprotect', 'checkpoint', 'other'].map(t => { const p = mac.vpnApp(t); return p && path.basename(p); }), ['FortiClient.app', 'GlobalProtect.app', 'Endpoint Security VPN.app', null]);
});

test('arama Turkce harf ayirmaz', () => {
  assert.equal(c.fold('SATICI İzmir Çağ'), c.fold('satıcı izmir çağ'));
  assert.equal(c.slug('Yalın VPN'), 'yalin-vpn');
});

winTest('telefon: onay bekler, baglanir, duserse yeniden dener, hesap degisince yenilenir, kapanir', async () => {
  const root = path.join(T, 'kok');
  const until = async (what, fn) => { for (let i = 0; i < 300; i++) { if (fn()) return; await new Promise(x => setTimeout(x, 100)); } assert.fail(`${what}: ${JSON.stringify(phone.status())}`); };
  const runs = () => { try { return fs.readFileSync(path.join(T, 'runs.txt'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  w('claude.json', { oauthAccount: { accountUuid: 'a1', emailAddress: 'a@x' } });
  w('kok/remote-control', `const fs = require('fs');
    const mode = fs.readFileSync(${JSON.stringify(path.join(T, 'mode.txt'))}, 'utf8');
    fs.appendFileSync(${JSON.stringify(path.join(T, 'runs.txt'))}, JSON.stringify({ pid: process.pid, cwd: process.cwd(), args: process.argv.slice(2), env: Object.keys(process.env).filter(k => /^(CLAUDE|VSCODE_)/.test(k)) }) + '\\n');
    if (mode === 'onay') { console.error('\\x1b[1mEnable Remote Control? (y/n)\\x1b[0m answer y once'); process.exit(1); }
    if (mode === 'hata') { console.error('baglanti yok'); process.exit(1); }
    setInterval(() => {}, 1000);`);

  process.env.CLAUDECODE = '1';
  w('mode.txt', 'onay');
  phone.start(root);
  await until('onay', () => phone.status().phase === 'onay');
  assert.equal(phone.status().running, false);

  w('mode.txt', 'ac');
  phone.start(root);
  await until('acik', () => phone.status().phase === 'acik' && runs().length === 2);   // 'acik' sureye bagli, kayit sonra gelebilir
  delete process.env.CLAUDECODE;
  const last = runs().at(-1);
  assert.deepEqual([fs.realpathSync.native(last.cwd), last.args, last.env], [fs.realpathSync.native(root), ['--name', 'Projeler', '--permission-mode', 'default'], []]);
  assert.equal(phone.status().account, 'a@x');
  const n = runs().length;
  phone.start(root);                                  // ikinci kez baslatmak ikinci baglanti acmaz
  await new Promise(x => setTimeout(x, 900));
  assert.equal(runs().length, n);

  w('claude.json', { oauthAccount: { accountUuid: 'b2', emailAddress: 'b@x' } });
  await until('hesap', () => runs().length === n + 1 && phone.status().phase === 'acik' && phone.status().account === 'b@x');
  assert.equal(alive(last.pid), false);

  w('mode.txt', 'hata');
  process.kill(runs().at(-1).pid);
  await until('hata', () => phone.status().phase === 'hata');
  assert.equal(phone.status().running, true);

  w('mode.txt', 'ac');
  await until('yeniden', () => phone.status().phase === 'acik' && alive(runs().at(-1).pid));
  const pid = runs().at(-1).pid;
  phone.stop();
  await until('kapali', () => !alive(pid));
  await new Promise(x => setTimeout(x, 700));
  assert.deepEqual([phone.status().running, phone.status().phase, phone.status().off], [false, 'kapali', true]);

  // Windows oturum acilisi: panelden kapatildiysa baslamaz, kapatilmadiysa baslar.
  const login = () => require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'telefon.js'), 'giris', root]);
  const before = runs().length;
  login();
  await new Promise(x => setTimeout(x, 900));
  assert.deepEqual([runs().length, phone.status().off], [before, true]);
  // Eski bekcinin numarasi yeniden baslamadan sonra baska bir programdaysa calisiyor sayilmaz.
  w('telefon/telefon.json', { pid: process.pid, at: Date.now() - 20000, phase: 'acik' });
  const uptime = os.uptime;
  assert.equal(phone.status().running, true);
  os.uptime = () => 5;
  assert.equal(phone.status().running, false);
  os.uptime = uptime;
  w('telefon/telefon.json', { pid: 0, at: Date.now() - 600000, phase: 'acik' });
  login();
  await until('giris', () => phone.status().phase === 'acik' && runs().length > before);
  assert.equal(runs().length, before + 1);
  phone.stop();
  await until('giris kapali', () => !alive(runs().at(-1).pid));
});

test('forti: adres ve gunlukteki bozuk Turkce adlar', () => {
  assert.deepEqual([forti.address('a.b.com:10443'), forti.address('https://a.b.com:4443/x'), forti.address('a.b')], [{ host: 'a.b.com', port: 10443 }, { host: 'a.b.com', port: 4443 }, { host: 'a.b', port: 443 }]);
  assert.ok(forti.sameTunnel('vpnstate=connected vpntunnel="YalÄ±n VPN"', 'Yalın VPN'));
  assert.ok(forti.sameTunnel('vpntunnel=BETA vpnuser=x', 'BETA'));
  assert.ok(!forti.sameTunnel('vpntunnel=BETA2', 'BETA') && !forti.sameTunnel('vpntunnel="Yalxn VPN"', 'Yalın VPN'));
});

/** FortiClient yerine gecen surucu. log: Connect'ten sonra gunluge dusecek satirlar. */
function fakeForti(o = {}) {
  const sent = [], view = { Open: true, Page: !o.blind, Login: true, Busy: false, Tunnel: 'BETA', User: '', PassLength: 0, Prompt: '', Notice: '', Cert: false, Up: false };
  let clicked = false;
  forti.setDriver(() => ({ close() {}, async send(cmd, a) {
    if (['connect', 'answer', 'cert', 'stop', 'close'].includes(cmd)) sent.push(cmd);
    if (cmd === 'outlook') sent.push(`outlook:${a.start}`);
    switch (cmd) {
      case 'outlook': return o.outlook ? o.outlook.length > 1 ? o.outlook.shift() : o.outlook[0] : 'hazir';
      case 'open': { const fresh = !view.Open; if (fresh && o.blind !== 'hep') view.Page = true; view.Open = true; return fresh; }
      case 'close': view.Open = false; return true;
      case 'tunnel': return { found: true, server: 'vpn.x.com:443' };
      case 'probe': return { print: o.print || 'aa', valid: false, subject: 'x', until: '' };
      case 'up': return !!o.up;
      case 'last': return { id: 1, text: 'vpnstate=connected vpntunnel=' + o.up };
      case 'select': view.Tunnel = o.stuck || a.name; return view.Tunnel;
      case 'sms': assert.match(a.after, /^13\d{16}$/); return o.sms || [];
      case 'mailmark': return ['eski'];
      case 'mail': assert.deepEqual(a.skip, ['eski']); assert.ok(Math.abs(a.after - Date.now()) < 60000); return o.mail || [];
      case 'fill':
        if (o.redraw-- > 0) { view.Tunnel = 'BETA'; view.User = ''; view.PassLength = 0; throw new Error('Kullanici ve sifre alana yazilamadi'); }
        view.User = a.user; view.PassLength = a.pass.length; return true;
      case 'mark': return o.mark || { log: 10, alert: 5 };
      case 'read': return { ...view, ...(clicked && o.after ? o.after(sent) : {}) };
      case 'connect': assert.deepEqual(a, { tunnel: 'Ornek', user: 'a', length: 6 }); clicked = true; return true;
      case 'events': return { log: clicked && (!o.logAfter || sent.includes(o.logAfter)) ? (o.log || []).map(text => ({ id: 11, text })) : [], alert: [] };
      default: return true;
    }
  } }));
  return sent;
}
async function vpnProfile(password = 'sifre1', more = {}) {
  fs.rmSync(path.join(T, 'vpn-durum'), { recursive: true, force: true });
  w('cfg/vpn/vpn.json', { ornek: { type: 'forticlient', tunnel: 'Ornek', user: 'a', passwordEnc: await c.protect(password), sap_systems: [], ...more } });
}

test('forti: basari yalnizca bu baglantinin gunluk satirindan anlasilir', async () => {
  await vpnProfile();
  let sent = fakeForti({ log: ['vpnstate=connected vpntunnel=Ornek'] });
  const r = await forti.connect('ornek');
  assert.deepEqual([r.ok, sent], [true, ['close', 'connect']]);
  sent = fakeForti({ log: ['vpnstate=connected vpntunnel=BETA'], after: () => ({ Login: false, Busy: true }) });
  assert.deepEqual([(await forti.connect('ornek')).reason, sent.filter(x => x === 'connect').length], ['timeout', 1]);
  assert.equal((await forti.connect('ornek')).reason, 'locked');
});

test('forti: supheli durumda Connect\'e hic basilmaz', async () => {
  for (const [o, reason] of [[{ stuck: 'BETA' }, 'window'], [{ mark: { log: null, alert: 1 } }, 'window'], [{ up: 'BETA' }, 'other']]) {
    await vpnProfile();
    const sent = fakeForti(o), r = await forti.connect('ornek');
    assert.deepEqual([r.ok, r.reason, r.sent, sent.includes('connect')], [false, reason, false, false]);
  }
  await vpnProfile('şifre1');   // Windows'taki FortiClient bu harfleri bozuyor, Mac'teki bozmuyor
  assert.equal((await forti.connect('ornek')).reason, MAC ? 'other' : 'letters');
  await vpnProfile();
  fakeForti({ log: ['vpnstate=connected vpntunnel=Ornek'] }); await forti.connect('ornek');
  const sent = fakeForti({ print: 'bb' });
  assert.deepEqual([(await forti.connect('ornek')).reason, sent], ['cert', []]);
});

test('forti: ekran yazarken bastan cizilirse yeniden secilip yazilir, Connect yine bir kez', async () => {
  await vpnProfile();
  let sent = fakeForti({ redraw: 2, log: ['vpnstate=connected vpntunnel=Ornek'] });
  assert.deepEqual([(await forti.connect('ornek')).ok, sent], [true, ['close', 'connect']]);
  sent = fakeForti({ redraw: 99 });
  const r = await forti.connect('ornek');
  assert.deepEqual([r.reason, r.sent, sent], ['window', false, ['close']]);
});

test('forti: pencere yeniden acilir, yine okunamazsa giris yapilmaz', async () => {
  await vpnProfile();
  let sent = fakeForti({ blind: true, log: ['vpnstate=connected vpntunnel=Ornek'] });
  assert.deepEqual([(await forti.connect('ornek')).ok, sent], [true, ['close', 'connect']]);
  sent = fakeForti({ blind: 'hep' });
  assert.deepEqual([(await forti.connect('ornek')).reason, sent], ['window', ['close']]);
});

test('forti: kod SMS bildiriminden okunur, gonderen ogrenilir, emin olunmayan mesaj kullanilmaz', async () => {
  assert.deepEqual(['User name: ali.2026\nToken code: 123456 B001', 'Tek kullanımlık şifreniz: 4821', '778899 VPN doğrulama kodunuzdur', 'Kampanya kodu 1234, son gün 2026', 'Bakiyeniz 1500 TL', 'Saat 13:45 kod bekleniyor', 'AuthCode: 654321\nYour authentication token code is 654321.'].map(ortak.smsCode),
    ['123456', '4821', '778899', '1234', '', '', '654321']);
  assert.equal(ortak.pickCode([{ sender: 'BANKA', text: 'Tek kullanımlık şifre: 111111' }, { sender: 'VPN', text: 'Token code: 222222' }], ''), null);
  assert.equal(ortak.pickCode([{ sender: 'MAGAZA', text: 'Kampanya kodu 1234' }], ''), null);
  assert.equal(ortak.pickCode([{ sender: 'BANKA', text: 'Şifre: 111111' }, { sender: 'VPN', text: 'Token code: 222222' }], 'VPN').code, '222222');
  assert.equal(ortak.pickCode([{ sender: 'BANKA', text: '111111' }, { sender: 'Satıcı ', text: 'Giris icin 333333' }], 'SATICI').code, '333333');
  assert.equal(ortak.pickCode([{ sender: 'SATICI', text: '333333 ya da 444444' }], 'SATICI'), null);
  await vpnProfile();
  const go = () => forti.connect('ornek', { onCode: () => new Promise(() => {}) });
  const ask = s => ({ Login: false, Busy: true, Prompt: s.includes('answer') ? '' : 'Enter token' });
  let sent = fakeForti({ after: ask, sms: [{ sender: 'VPN', text: 'Token code: 222222 B001' }], logAfter: 'answer', log: ['vpnstate=connected vpntunnel=Ornek'] });
  assert.deepEqual([(await go()).ok, sent.filter(x => x === 'answer').length], [true, 1]);
  assert.deepEqual(r('vpn-durum/vpn-durum.json').senders, { 'vpn.x.com:443|a': 'VPN' });
  sent = fakeForti({ after: ask, mail: [{ sender: 'baska@x.com', text: 'AuthCode: 111111' }] });
  assert.deepEqual([(await go()).reason, sent.includes('answer')], ['cancelled', false]);
  await vpnProfile();
  sent = fakeForti({ after: ask, mail: [{ sender: 'vpn@x.com', text: 'AuthCode: 333333\nYour authentication token code is 333333.' }], logAfter: 'answer', log: ['vpnstate=connected vpntunnel=Ornek'] });
  assert.deepEqual([(await go()).ok, r('vpn-durum/vpn-durum.json').senders], [true, { 'vpn.x.com:443|a': 'vpn@x.com' }]);
});

test('forti: kod e-postayla gelecekse kapali Outlook Connect\'ten once acilir', async () => {
  const ask = s => ({ Login: false, Busy: true, Prompt: s.includes('answer') ? '' : 'Enter token' });
  const mail = [{ sender: 'vpn@x.com', text: 'AuthCode: 333333' }], ok = { logAfter: 'answer', log: ['vpnstate=connected vpntunnel=Ornek'] };
  const go = async (o, more = { otp: 'mail' }) => {
    await vpnProfile('sifre1', more);
    const steps = [], sent = fakeForti({ after: ask, mail, ...ok, ...o });
    const res = await forti.connect('ornek', { onStep: x => steps.push(x), onCode: () => new Promise(() => {}) });
    return { res, steps, sent };
  };
  // Kapali: erken acilir, Connect'ten once hazir olmasi beklenir, kod mailden okunur.
  let { res, steps, sent } = await go({ outlook: ['aciliyor', 'aciliyor', 'aciliyor', 'hazir'] });
  assert.deepEqual([res.ok, sent.slice(0, 5)], [true, ['outlook:true', 'close', 'outlook:true', 'outlook:false', 'outlook:false']]);
  assert.ok(sent.indexOf('connect') > sent.lastIndexOf('outlook:false') && steps.includes('Outlook açılıyor, kod e-postayla gelecek'));
  // Acik: beklenmez.
  ({ res, sent } = await go({}));
  assert.deepEqual([res.ok, sent.filter(x => x.startsWith('outlook'))], [true, ['outlook:true', 'outlook:true']]);
  // Acilmazsa yine baglanilir, kod elle girilir.
  ({ res, steps, sent } = await go({ outlook: ['aciliyor'], mail: [] }));
  assert.deepEqual([res.reason, sent.includes('connect')], ['cancelled', true]);
  assert.ok(steps.some(x => /Outlook zamanında açılmadı/.test(x)));
  ({ steps } = await go({ outlook: ['yok'], mail: [] }));
  assert.ok(steps.some(x => /Klasik Outlook bulunamadı/.test(x)));
  // Kod SMS ile ya da hic gelmeyecekse Outlook'a dokunulmaz.
  for (const otp of ['sms', '', 'app']) assert.ok(!(await go({ mail: [] }, { otp })).sent.some(x => x.startsWith('outlook')));
});

test('forti: kilit yeni sifreyle acilir, kod ikinci kez gonderilmez', async () => {
  await vpnProfile();
  fakeForti({ log: ['msg="SSLVPN tunnel connection failed" vpntunnel=Ornek'] });
  assert.equal((await forti.connect('ornek')).reason, 'refused');
  assert.equal((await forti.connect('ornek')).reason, 'locked');
  const keep = r('vpn-durum/vpn-durum.json');
  await vpnProfile('sifre2');
  w('vpn-durum/vpn-durum.json', keep);
  let n = 0;
  const sent = fakeForti({ after: s => ({ Login: false, Busy: true, Prompt: s.includes('answer') && n++ < 1 ? '' : 'Enter token' }) });
  const a = await forti.connect('ornek', { onCode: async () => '123456' });
  assert.deepEqual([a.reason, sent.filter(x => x === 'answer').length, sent.filter(x => x === 'connect').length], ['code', 1, 1]);
});

const INFO = s => `\nTrac connections:\n\nConn 1.1.1.1:\n\tgw: 1.1.1.1\n\tstatus: ${s}\n\tactive site: true\n\tgateway list: \n\t (Idle)\tx\n\n\nConn vpn.baska.com:\n\tgw: 2.2.2.2\n\tstatus: ${'Idle'}\n\n`;
const stamp = (d = new Date()) => `[${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]} ${[d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, '0')).join(':')}]`;
const ONCE = 'No need to upgrade client, client version is 1';
/** Check Point yerine gecen program. after(sent): Connect'ten sonraki ekran, log: sonrasinda gunluge dusen satirlar. */
function fakeCp(o = {}) {
  const sent = [], view = { Open: true, Site: '1.1.1.1', Login: true, User: '', PassLength: 0, Code: false, Text: '', Changed: o.changed || '' };
  let log = o.old || '', status = o.status || 'Idle';
  const add = l => { for (const x of l) log += `${stamp()} ${x}\n`; };
  cp.setClient({
    installed: () => true, size: () => log.length, since: n => log.slice(n),
    trac: async (cmd) => {
      if (cmd === 'info') return INFO(status);
      sent.push(cmd);
      if (cmd === 'connectgui') { status = 'Connecting'; add(o.open || [ONCE]); }
      if (cmd === 'disconnect') { if (status !== 'Idle') add(['User cancelled the connection']); status = 'Idle'; }
      return '';
    },
    messages: () => ({ close() {}, async send(cmd, a) {
      if (cmd === 'outlook') { sent.push(`outlook:${a.start}`); return o.outlook ? o.outlook.length > 1 ? o.outlook.shift() : o.outlook[0] : 'hazir'; }
      if (cmd === 'mail') assert.ok(Math.abs(a.after - Date.now()) < 60000);
      return cmd === 'sms' ? o.sms || [] : cmd === 'mail' ? o.mail || [] : [];
    } }),
    window: () => ({ close() {}, async send(cmd, a) {
      if (['connect', 'answer', 'trust'].includes(cmd)) sent.push(cmd);
      if (cmd === 'fill') { view.User = a.user; view.PassLength = a.pass.length; }
      if (cmd === 'trust') view.Changed = '';
      if (cmd === 'connect') assert.deepEqual(a, { site: '1.1.1.1', user: 'a', length: 6 });
      if (cmd === (o.logAfter || 'connect') && o.log) { status = 'Idle'; add(o.log); }
      if (cmd === 'cancel') { view.Open = false; if (view.Changed) { view.Changed = ''; status = 'Idle'; } }
      if (cmd === 'read') return { ...view, ...(sent.includes('connect') && o.after ? o.after(sent) : {}) };
      return true;
    } }),
  });
  return sent;
}
async function cpProfile(password = 'sifre1', more = {}) {
  fs.rmSync(path.join(T, 'vpn-durum'), { recursive: true, force: true });
  w('cfg/vpn/vpn.json', { satis: { type: 'checkpoint', site: '1.1.1.1', user: 'a', otp: 'sms', otp_sender: 'SATICI', passwordEnc: await c.protect(password), sap_systems: [], ...more }, gp: { type: 'globalprotect', site: 'x' } });
}
const DENIED = ['IKE connection failed, error code=-1000. Reason: Access denied - wrong user name or password ', 'Failed to connect (1)'];

test('checkpoint: durum ve gunluk okuma', () => {
  assert.deepEqual(cp.sites(INFO('Connected')), [{ site: '1.1.1.1', status: 'Connected' }, { site: 'vpn.baska.com', status: 'Idle' }]);
  const now = new Date(2026, 11, 14, 14, 0, 30), l = s => `[14 Dec 14:00:00] Starting new connection (1)\n[14 Dec 14:00:09] ${s}\n`;
  assert.deepEqual([cp.sinceLogin(l('Failed to connect (1)'), now), cp.sinceLogin(l('Connection was successfully established (1)'), now), cp.sinceLogin('', now)], [30000, Infinity, Infinity]);
  assert.equal(cp.sinceLogin('[31 Dec 23:59:30] Starting new connection (1)\n', new Date(2027, 0, 1, 0, 0, 0)), 30000);
  assert.match(cp.reasonText('x Reason: Negotiation with site failed.\n'), /Negotiation with site failed$/);
});

test('checkpoint: giris, kod ve kendi kendine yeniden girmeyi onleme', async () => {
  await cpProfile();
  const code = s => ({ Login: false, Code: !s.includes('answer'), Text: 'Site: | Please enter SMS OTP: | Response:' }), never = { onCode: () => new Promise(() => {}) };
  let sent = fakeCp({ after: code, sms: [{ sender: 'SATICI', text: '222222' }], logAfter: 'answer', log: ['Connection was successfully established (1)'] });
  assert.deepEqual([(await cp.connect('satis', never)).ok, sent], [true, ['connectgui', 'connect', 'answer']]);
  // Kod gelmezse ya da baglanti koparsa planli yeniden deneme iptal edilir, kilit konmaz.
  sent = fakeCp({ after: code });
  let a = await cp.connect('satis', never);
  assert.deepEqual([a.reason, sent, r('vpn-durum/vpn-durum.json').attempts], ['timeout', ['connectgui', 'connect', 'disconnect'], {}]);
  sent = fakeCp({ log: ['Failed to connect (1)', 'Always connect scheduled to start in 60 seconds'] });
  a = await cp.connect('satis');
  assert.deepEqual([a.reason, sent, r('vpn-durum/vpn-durum.json').attempts], ['unreachable', ['connectgui', 'connect', 'connectgui', 'disconnect'], {}]);
  // Yanlis sifrede program zaten susar, yeniden dokunulmaz.
  sent = fakeCp({ log: DENIED });
  assert.deepEqual([(await cp.connect('satis')).reason, (await cp.connect('satis')).reason, sent], ['refused', 'locked', ['connectgui', 'connect']]);
  // Kod e-postayla gelecekse kapali Outlook giristen once acilir.
  await cpProfile('sifre1', { otp: 'mail', otp_sender: 'vpn@x.com' });
  sent = fakeCp({ after: code, outlook: ['aciliyor', 'aciliyor', 'hazir'], mail: [{ sender: 'vpn@x.com', text: 'Token code: 444444' }], logAfter: 'answer', log: ['Connection was successfully established (1)'] });
  assert.deepEqual([(await cp.connect('satis', never)).ok, sent], [true, ['outlook:true', 'outlook:true', 'outlook:false', 'connectgui', 'connect', 'answer']]);
});

test('checkpoint: supheli durumda giris yapilmaz, onceki giristen sonra beklenir', async () => {
  for (const [o, reason, want] of [[{ status: 'Connected' }, undefined, []], [{ changed: 'ABC DEF' }, 'cert', ['connectgui']], [{ open: ['Failed to connect (1)'] }, 'unreachable', ['connectgui', 'disconnect']], [{ open: [] }, 'window', ['connectgui', 'disconnect']]]) {
    await cpProfile();
    const sent = fakeCp(o), x = await cp.connect('satis');
    assert.deepEqual([x.reason, x.sent, sent], [reason, reason && false, want]);
  }
  await cpProfile('sif"re');
  assert.equal((await cp.connect('satis')).reason, 'letters');
  await cpProfile();
  const steps = [], at = stamp(new Date(Date.now() + 2000));   // mesgul bilgisayarda sifrenin acilmasi bekleme suresini gecmesin
  fakeCp({ old: `${at} Starting new connection (1)\n${at} Failed to connect (1)\n`, log: ['Connection was successfully established (1)'] });
  assert.ok((await cp.connect('satis', { onStep: s => steps.push(s) })).ok && steps.some(s => /bekleniyor/.test(s) && /SMS/.test(s)));
  const sent = fakeCp({ changed: 'ABC DEF', log: ['Connection was successfully established (1)'] });
  assert.deepEqual([(await cp.connect('satis', { acceptCert: true })).ok, sent], [true, ['connectgui', 'trust', 'connect']]);
  assert.equal((await vpn.connect('gp')).reason, 'type');
});
