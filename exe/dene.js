// node exe/dene.js — exe kipini gercek ayarlara ve VPN'e dokunmadan dener: gecici klasor, sahte VPN,
// gorunmez Edge, Mac'te Chrome (DevTools protokolu). Ekran goruntuleri PROJELER_DENE_RESIM klasorune (verilirse).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { spawn } = require('child_process');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'projeler-exe-'));
const w = (p, v) => { const f = path.join(T, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); return f; };
Object.assign(process.env, {
  SAP_SYSTEMS_FILE: path.join(T, 'cfg', 'systems.json'), SAP_PANEL_KOK: path.join(T, 'kok'), SAP_PANEL_LOGON: path.join(T, 'logon.xml'),
  SAP_PANEL_SAPSHCUT: process.execPath, SAP_PANEL_VPN_LISTE: '[]', PROJELER_VPN_DIR: path.join(T, 'vpn-durum'), PROJELER_MAC_UYGULAMALAR: path.join(T, 'uygulamalar'), PROJELER_ANAHTAR_ADI: `Projeler deneme ${process.pid}`, PROJELER_UYGULAMA_DIR: path.join(T, 'uygulama'),
});
w('cfg/systems.json', { defaultSystem: 'dev', systems: {
  dev: { url: 'https://10.255.0.1:44300', client: '100', user: 'DEVUSER', password: 'p1', language: 'TR' },
  qa: { url: 'https://10.255.0.2:44300', client: '100', user: 'DEVUSER', password: 'p1', readOnly: true } } });
w('kok/musteri/acme/genel/.mcp.json', '{ "mcpServers": { "sap": { "env": { "SAP_SYSTEM": "dev" } } } }');
fs.mkdirSync(path.join(T, 'kok', 'urun', 'abc', '.git'), { recursive: true });
const shots = process.env.PROJELER_DENE_RESIM;

const c = require('../cekirdek.js');
const mac = require('../mac.js');
const app = require('./uygulama.js');
const { MAC } = mac;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Sahte VPN: 1. deneme kod ister ve "kilitli" doner; 2. deneme kod ister, kod kendiliginden okunmus gibi soruyu kapatir, baglanir.
const calls = [];
const fakeVpn = {
  async connect(name, o) {
    const call = { name, force: !!o.force };
    calls.push(call);
    o.onStep('Bağlanıyor');
    if (calls.length === 1) {
      call.code = await o.onCode('Telefona gelen kodu yaz', new AbortController().signal, { from: 'sms' });
      return { ok: false, name, sent: true, reason: 'locked', error: 'Son deneme başarısız oldu' };
    }
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 1500);
    call.code = await o.onCode('Telefona gelen kodu yaz', ac.signal, { from: 'sms' });
    return { ok: true, name, on: ['dev'], off: [] };
  },
  async disconnect() { return { ok: true, name: 'deneme' }; },
};

const quit = srv => fetch(`http://127.0.0.1:${srv.port}/kapan?t=${srv.token}`, { method: 'POST' }).then(r => r.status);

// Sahte pano: denemeyi calistiranin panosu degismesin (gercegi deneme/pano-dene.js dener).
const copied = [];
const start = () => app.start({ vpn: fakeVpn, window: false, copy: async a => {
  copied.push(a);
  if (a.name === 'qa') throw new Error('Pano dolu');
} });

// ---------------------------------------------------------------- gorunmez Edge (DevTools protokolu)
let edges = 0;
async function edge() {
  const exe = MAC ? mac.browser() : ['ProgramFiles(x86)', 'ProgramFiles'].map(k => process.env[k] && path.join(process.env[k], 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(p => p && fs.existsSync(p));
  assert(exe, 'tarayici yok');
  const prof = path.join(T, `edge-${++edges}`);
  const p = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', ...(MAC ? ['--use-mock-keychain'] : []), '--window-size=1280,860', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n'); } catch { /* bekle */ } }
  assert(port, 'Edge acilmadi');
  const ws = new WebSocket(`ws://127.0.0.1:${port[0].trim()}${port[1].trim()}`);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let id = 0;
  const wait = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const i = ++id; wait.set(i, m => (m.error ? no(new Error(m.error.message)) : ok(m.result))); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  return { p, send };
}

async function page(b, url) {
  const { targetId } = await b.send('Target.createTarget', { url });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
  const ev = async expr => {
    const r = await b.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expr, what, ms = 20000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (await ev(expr)) return;
    throw new Error(`gelmedi: ${what}. Ekranda: ${await ev('[...document.querySelectorAll("dialog[open], #toast, .notice")].map(x => x.textContent).join(" | ")')}`);
  };
  const shot = async name => { if (!shots) return; const { data } = await b.send('Page.captureScreenshot', { format: 'png' }, sessionId); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64')); };
  return { ev, until, shot };
}

const click = text => `(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(text)} && x.offsetParent !== null); if (!b) return false; b.click(); return true; })()`;
const openDialog = 'document.querySelector("dialog[open]")';

async function arayuz() {
  w('cfg/vpn/vpn.json', { deneme: { type: 'forticlient', tunnel: 'Deneme', site: '10.255.0.9:443', user: 'u1', passwordEnc: await c.protect('gizli'), sap_systems: ['dev'] } });
  const srv = await start();
  const b = await edge();
  try {
    const p = await page(b, srv.url);
    await p.until('document.querySelectorAll(".columns .row").length >= 2', 'klasorler');
    assert.strictEqual(await p.ev('document.querySelector(".phone").hidden'), true, 'telefon dugmesi gizli olmali');
    assert.strictEqual(await p.ev('getComputedStyle(document.querySelector(".phone")).display'), 'none');
    assert.match(await p.ev('document.querySelector(".columns").textContent'), /acme.*genel.*dev.*abc/s);
    await p.shot('1-klasorler');

    await p.ev('document.querySelector("[data-tab=sap]").click()');
    await p.until('document.querySelector(".split h1") && document.querySelector(".split h1").textContent === "dev"', 'SAP sayfasi');
    // Kayit: panelle ayni dosyaya (SAP_SYSTEMS_FILE) yazilir.
    await p.ev('(() => { const i = document.querySelector("[data-key=description]"); i.value = "exe ile"; i.dispatchEvent(new Event("input")); })()');
    assert(await p.ev(click('Kaydet')), 'Kaydet dugmesi');
    await p.until('document.querySelector("#toast.on") && /kaydedildi/.test(document.querySelector("#toast").textContent)', 'kaydedildi');
    assert.strictEqual(c.readJson(process.env.SAP_SYSTEMS_FILE).systems.dev.description, 'exe ile');
    assert.strictEqual(await c.reveal('sap', 'dev'), 'p1', 'sifre korunmali');
    const clear = () => /"p1"/.test(fs.readFileSync(process.env.SAP_SYSTEMS_FILE, 'utf8'));
    assert.deepStrictEqual([clear(), await p.ev('!!document.querySelector(".notice")')], [true, true], 'eski dosya istenmeden cevrilmez, uyari cikar');
    await p.shot('2-sap');

    // Satirdan kopyalama: acik kaydi degistirmez, sonucu soyler, hatayi gosterir. Kullaniciyi sayfa kendisi kopyalar, sifrede panoyu
    // hemen bosaltip gerisini sunucuya birakir. Tarayicinin panosu da sahte.
    await p.ev('window.yazilan = []; window.istek = []; navigator.clipboard.writeText = async t => { yazilan.push(t); }; const f = fetch; window.fetch = (u, o) => { istek.push(JSON.parse(o.body).cmd); return f(u, o); }; true');
    const row = name => `[...document.querySelectorAll(".list .row")].find(x => x.querySelector(".main").getAttribute("aria-label") === "${name}")`;
    const toast = text => p.until(`document.querySelector("#toast.on") && document.querySelector("#toast").textContent === ${JSON.stringify(text)}`, text);
    await p.ev(`${row('dev')}.querySelectorAll(".hov .mini")[0].click()`);
    await toast('dev kullanıcısı kopyalandı');
    await p.ev(`${row('dev')}.querySelectorAll(".hov .mini")[1].click()`);
    await toast('dev SAP şifresi kopyalandı');
    await p.ev(`${row('qa')}.querySelectorAll(".hov .mini")[1].click()`);
    await p.until(`${openDialog} && /Şifre kopyalanamadı.*Pano dolu/.test(${openDialog}.textContent)`, 'kopyalama hatasi');
    assert(await p.ev(click('Tamam')));
    assert.strictEqual(await p.ev('document.querySelector(".split h1").textContent'), 'dev', 'satirdaki dugme kaydi acmamali');
    // Sifre kopyalanirken kullaniciya basilirsa o sonra kopyalanir. Ust uste basista simge geri gelir, klavyenin odagi dugmede kalir.
    const [keyIcon, order] = [`${row('dev')}.querySelectorAll(".hov .mini")[1]`, 'document.querySelector("#toast").textContent'];
    const face = await p.ev(`${keyIcon}.innerHTML`);
    assert.deepStrictEqual(await p.ev(`(async () => { const b = ${keyIcon}, log = []; b.focus(); b.click(); b.click(); b.previousSibling.click();
      for (let i = 0; i < 40; i++) { const t = ${order}; if (log.at(-1) !== t) log.push(t); await new Promise(r => setTimeout(r, 25)); } log.push(document.activeElement === b); b.click(); return log.slice(-3); })()`), ['dev SAP şifresi kopyalandı', 'dev kullanıcısı kopyalandı', true]);
    await p.until(`${keyIcon}.innerHTML === ${JSON.stringify(face)}`, 'simge geri gelmeli');
    assert.deepStrictEqual([copied.splice(2).length, await p.ev('yazilan.splice(3)')], [2, ['', 'DEVUSER', '']]);
    assert.deepStrictEqual([copied.splice(0), await p.ev('yazilan.splice(0)')], [[{ secret: true, kind: 'sap', name: 'dev' }, { secret: true, kind: 'sap', name: 'qa' }], ['DEVUSER', '', '']]);
    await p.ev('navigator.clipboard.writeText = async () => { throw new Error("izin yok"); }; true');
    await p.ev('document.querySelector("[aria-label=\'Kullanıcı kopyala\']").click()');
    await toast('Kullanıcı kopyalandı');
    assert.deepStrictEqual(copied.splice(0), [{ text: 'DEVUSER' }], 'sayfa kopyalayamazsa sunucu kopyalar');

    assert(await p.ev(click('Şifrele')));
    await p.until(`${openDialog} && /şifrelensin mi/.test(${openDialog}.textContent)`, 'sifreleme sorusu');
    assert(clear(), 'cevap verilmeden cevrilmemeli');
    await p.ev(`[...${openDialog}.querySelectorAll("button")].find(x => x.textContent === "Şifrele").click()`);
    await p.until('document.querySelector(".detail").inert', 'sifrelenirken form bekler');
    await p.until('!document.querySelector(".notice")', 'uyari kalkar');
    assert.deepStrictEqual([clear(), await c.reveal('sap', 'dev'), await c.reveal('sap', 'qa')], [false, 'p1', 'p1']);

    // Yazilmis ama kaydedilmemis sifre: satirdaki dugme kayitliyi kopyalar ve bunu soyler. Kaydet'e iki kez basmak bir kez kaydeder.
    await p.ev('(() => { const i = document.querySelector("[data-key=password]"); i.value = "yeni 2"; i.dispatchEvent(new Event("input")); })()');
    await p.ev(`${row('dev')}.querySelectorAll(".hov .mini")[1].click()`);
    await toast('dev için kayıtlı şifre kopyalandı. Yazdığın yeni şifre henüz kaydedilmedi.');
    await p.ev('document.querySelector("[aria-label=\'Şifreyi kopyala\']").click()');
    await toast('Yazdığın şifre kopyalandı, henüz kaydedilmedi');
    assert.deepStrictEqual(copied.splice(0), [{ secret: true, kind: 'sap', name: 'dev' }, { secret: true, text: 'yeni 2' }]);
    const save = '[...document.querySelectorAll(".savebar button")].find(x => x.textContent === "Kaydet").click()';
    assert.deepStrictEqual(await p.ev(`istek.length = 0; ${save}; ${save}; [document.querySelector(".savebar").textContent, document.querySelector(".detail").inert]`), ['KaydediliyorVazgeçKaydet', true]);
    await toast('dev kaydedildi');
    assert.deepStrictEqual([await p.ev('istek.filter(x => x === "saveSystem").length'), await p.ev('document.querySelector(".detail").inert'), await c.reveal('sap', 'dev'), await c.reveal('sap', 'qa')], [1, false, 'yeni 2', 'p1']);

    await p.ev('document.querySelector("[data-tab=vpn]").click()');
    if (MAC) {
      await p.until('document.querySelector(".split h1") && document.querySelector(".split h1").textContent === "deneme"', 'VPN sayfasi');
      assert.match(await p.ev('document.querySelector(".info").textContent'), /Anahtar Zinciri/);
      await p.ev('document.querySelector("[aria-label=\'Şifreyi göster\']").click()');
      await p.until('document.querySelector("#f-password").placeholder === "gizli"', 'sifre Anahtar Zinciri ile acilir');
      assert(await p.ev(click('FortiClient aç')));
      await p.until('/FortiClient bu bilgisayarda bulunamadı/.test(document.querySelector("#toast").textContent)', 'program yok bildirimi');
      const chip = v => p.ev(`document.querySelector('.chips [data-v="${v}"]').click()`);
      await chip('sms');
      assert.match(await p.ev('document.querySelector(".info.full").textContent'), /Metin Mesajı İletme/);
      await p.shot('3-vpn');
      await chip('');
      assert.strictEqual(await p.ev('!!document.querySelector(".info.full")'), false, 'yonerge yalnizca SMS secilince');
    }
    await p.until('document.querySelector(".connect")', 'Baglan dugmesi');
    await p.ev('document.querySelector(".connect").click()');
    await p.until(`${openDialog} && ${openDialog}.querySelector("input")`, 'kod sorusu');
    assert(await p.ev('!document.querySelector("#progress").hidden && /deneme VPN/.test(document.querySelector("#progress").textContent)'), 'ilerleme kutusu');
    assert.match(await p.ev(`${openDialog}.textContent`), /Telefona gelen kodu yaz/);
    assert.strictEqual(await quit(srv), 409, 'VPN\'e baglanirken kapatilamaz');
    assert.strictEqual(await p.ev('document.activeElement.tagName'), 'INPUT', 'odak kod kutusunda');
    await p.shot('3-kod');
    assert(await p.ev(click('Gönder')));
    assert.strictEqual(await p.ev(`!!${openDialog}`), true, 'bos kodla kapanmamali');
    await p.ev(`(() => { const i = ${openDialog}.querySelector("input"); i.value = " 123456 "; })()`);
    assert(await p.ev(click('Gönder')));

    await p.until(`${openDialog} && /bağlanmadı/.test(${openDialog}.textContent)`, 'kilit sorusu');
    assert.strictEqual(await p.ev('document.activeElement.textContent'), 'Şifreyi kontrol edeceğim', 'Enter guvenli secenekte');
    await p.shot('4-kilit');
    assert(await p.ev(click('Yine de dene')));

    await p.until(`${openDialog} && ${openDialog}.querySelector("input")`, 'ikinci kod sorusu');
    await p.until(`!${openDialog}`, 'kod kendiliginden okununca soru kapanir', 4000);
    await p.until('document.querySelector("#toast.on") && /bağlandı/.test(document.querySelector("#toast").textContent)', 'baglandi bildirimi');
    await p.until('document.querySelector("#progress").hidden', 'ilerleme kutusu kapanir');
    await p.shot('5-baglandi');

    assert.deepStrictEqual(calls, [{ name: 'deneme', force: false, code: '123456' }, { name: 'deneme', force: true, code: undefined }]);
    console.log('arayuz: tamam');
  } finally {
    await b.send('Browser.close').catch(() => b.p.kill());
    srv.stop();
  }
}

// ---------------------------------------------------------------- VS Code'suz ve projects klasorsuz bilgisayar
async function klasorler() {
  process.env.PROJELER_VSCODE = '';
  const srv = await start();
  const b = await edge();
  const kok = process.env.SAP_PANEL_KOK;
  try {
    let p = await page(b, srv.url);
    await p.until('document.querySelectorAll(".columns .row").length >= 2', 'klasorler');
    assert.strictEqual(await p.ev('window.PROJELER_UYGULAMA.code'), false);
    await p.ev('document.querySelector(".columns .row .more").click()');
    await p.until('document.querySelector(".menu")', 'menu');
    const items = await p.ev('[...document.querySelectorAll(".menu button")].map(x => x.textContent)');
    assert.deepStrictEqual(items, ['Aç', 'SAP GUI aç', 'SAP kullanıcısını kopyala', 'SAP şifresini kopyala', 'VPN şifresini kopyala', MAC ? 'Finder\'da göster' : 'Dosya Gezgini\'nde göster', 'SAP sistemini değiştir']);
    await p.shot('6-vscodesuz');
    assert(await p.ev(click('VPN şifresini kopyala')));
    await p.until('/deneme VPN şifresi kopyalandı/.test(document.querySelector("#toast").textContent)', 'menuden kopyalama');
    assert.deepStrictEqual(copied.splice(0), [{ secret: true, kind: 'vpn', name: 'deneme' }]);

    process.env.SAP_PANEL_KOK = path.join(T, 'yok');
    p = await page(b, srv.url);
    await p.until('document.querySelector(".split h1")', 'SAP sayfasi');
    assert.strictEqual(await p.ev('document.querySelector("[data-tab=folders]").hidden'), true, 'Klasorler sekmesi gizli');
    assert.strictEqual(await p.ev('document.querySelector("[data-tab=sap]").getAttribute("aria-selected")'), 'true');
    await p.shot('7-klasorsuz');

    // Yeni surum bunun yerine gecerken: sayfalar da kapanir.
    const open = async () => (await b.send('Target.getTargets')).targetInfos.filter(t => t.url.startsWith('http://127.0.0.1')).length;
    assert.deepStrictEqual([await open(), await quit(srv)], [2, 200]);
    for (let i = 0; i < 50 && await open(); i++) await sleep(100);
    assert.strictEqual(await open(), 0, 'pencereler kapanmali');
    console.log('klasorler: tamam');
  } finally {
    process.env.SAP_PANEL_KOK = kok;
    delete process.env.PROJELER_VSCODE;
    await b.send('Browser.close').catch(() => b.p.kill());
    srv.stop();
  }
}

// ---------------------------------------------------------------- tek kopya ve pencere kapaninca kapanma
async function omur() {
  const env = { ...process.env, PROJELER_UYGULAMA_BOS: '1500' };
  const run = () => new Promise(ok => spawn(process.execPath, [path.join(__dirname, 'baslat.js'), '--pencere-yok'], { env, stdio: 'ignore' }).on('exit', ok));
  await run();                                  // ilk: kendini arkada yeniden baslatir ve cikar
  let lock;
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  /** Kilidi eskisinden baska bir surec alana kadar bekler. */
  const next = async old => {
    for (let i = 0; i < 150; i++) { await sleep(100); try { lock = c.readJson(app.LOCK); if (lock.port && lock.pid !== old) return; } catch { /* bekle */ } }
    throw new Error(`arkadaki kopya acilmadi. Gunluk: ${fs.existsSync(app.LOG) ? fs.readFileSync(app.LOG, 'utf8') : 'yok'}`);
  };
  await next();
  await run();                                  // ikinci: calisani gorur, yenisini acmaz
  await sleep(500);
  assert.strictEqual(c.readJson(app.LOCK).pid, lock.pid, 'ikinci kopya acilmamali');

  // Calisan kopya baska bir surum: VPN'e baglaniyorsa kalir, yoksa kapanir ve yerine yenisi gecer. /kapan bilmeyen eskisi zorla kapatilir.
  const { RUN } = require('../vpn-ortak.js'), first = lock.pid;
  assert.strictEqual(lock.root, `${path.join(__dirname, '..')}|${require('../package.json').version}`);
  w('uygulama/uygulama.json', { ...lock, root: `${path.join(__dirname, '..')}|0.0.1` });
  fs.mkdirSync(path.dirname(RUN), { recursive: true });
  fs.writeFileSync(RUN, JSON.stringify({ pid: first }));
  await run();
  assert(alive(first), 'VPN\'e baglanan kopya kapatilmamali');
  fs.rmSync(RUN);
  await run();
  await next(first);
  assert(!alive(first), 'eski surum kapanmali');
  const second = lock.pid;
  process.kill(second);
  const old = spawn(process.execPath, ['-e', `require('http').createServer((q, s) => { if (!q.url.startsWith('/ping?t=x')) s.statusCode = 404; s.end('projeler'); }).listen(0, '127.0.0.1', function () {
    require('fs').writeFileSync(process.argv[1], JSON.stringify({ pid: process.pid, port: this.address().port, token: 'x' })); })`, app.LOCK], { stdio: 'ignore' });
  await next(second);
  assert.strictEqual(lock.pid, old.pid);
  await run();
  await next(old.pid);
  assert(!alive(old.pid), '1.5.0 kapatilmali');

  // Pencere gibi olaylara baglan, sonra kopar: uygulama kapanmali.
  await new Promise(ok => {
    const req = http.get({ host: '127.0.0.1', port: lock.port, path: `/olaylar?t=${lock.token}`, headers: { host: `127.0.0.1:${lock.port}` } }, res => { res.once('data', () => { setTimeout(() => { req.destroy(); ok(); }, 300); }); });
  });
  for (let i = 0; i < 60 && alive(lock.pid); i++) await sleep(100);
  assert(!alive(lock.pid), 'pencere kapaninca kapanmali');
  assert(!fs.existsSync(app.LOCK), 'kilit dosyasi silinmeli');

  // Yabanci adres ve anahtarsiz istek reddedilir.
  const srv = await start();
  const get = (headers, p) => new Promise(ok => http.get({ host: '127.0.0.1', port: srv.port, path: p, headers }, r => { r.resume(); ok(r.statusCode); }));
  assert.strictEqual(await get({ host: `evil.example:${srv.port}` }, `/?t=${srv.token}`), 403);
  assert.strictEqual(await get({}, '/?t=yanlis'), 403);
  assert.strictEqual(await get({}, `/?t=${srv.token}`), 200);
  srv.stop();
  console.log('omur: tamam');
}

(async () => {
  try { await arayuz(); await klasorler(); await omur(); console.log('HEPSI TAMAM'); }
  catch (e) { console.error('HATA:', e.stack || e); process.exitCode = 1; }
  finally {
    if (MAC) await mac.run('/usr/bin/security', ['delete-generic-password', '-s', process.env.PROJELER_ANAHTAR_ADI]);
    try { fs.rmSync(T, { recursive: true, force: true }); } catch { /* Edge dosyasi kilitli kalabilir */ }
  }
})();
