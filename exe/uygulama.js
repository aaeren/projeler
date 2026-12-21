// Exe kipi: VS Code olmadan ayni panel. Yerel bir sunucu paneli Edge'in uygulama penceresinde acar ve
// istekleri cekirdege iletir. Kayitlar panelle ayni dosyalara gider (~/.sap-mcp). Pencere kapaninca kapanir.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const c = require('../cekirdek.js');
const mac = require('../mac.js');

const { MAC } = mac;
const ROOT = path.join(__dirname, '..');
const ID = `${ROOT}|${require('../package.json').version}`;   // kaynaktan calisirken guncelleme klasoru degil surumu degistirir
const DIR = process.env.PROJELER_UYGULAMA_DIR || (MAC ? mac.dataDir() : path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Projeler'));
const LOCK = path.join(DIR, 'uygulama.json');
const LOG = path.join(DIR, 'uygulama.log');
const IDLE = Number(process.env.PROJELER_UYGULAMA_BOS) || 15000;   // son pencere kapandiktan sonra bekleme
const FIRST = 120000;                                                // ilk pencere bu surede gelmezse kapanir

const STATIC = { '/panel.js': ['panel/panel.js', 'text/javascript'], '/panel.css': ['panel/panel.css', 'text/css'], '/simge.png': ['simge.png', 'image/png'] };

function log(...a) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1e6) fs.renameSync(LOG, `${LOG}.eski`);
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${a.join(' ')}\n`);
  } catch { /* gunluk yazilamazsa da calisir */ }
}

const sameToken = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const firstFile = list => list.find(p => p && fs.existsSync(p)) || null;

/** Uygulama penceresi icin Edge, yoksa Chrome (Mac'te once Chrome). */
function browser() {
  if (MAC) return mac.browser();
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  return firstFile(['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'].flatMap(rel => bases.map(b => path.join(b, rel))));
}

// PROJELER_VSCODE: denemede VS Code'suz bilgisayar ('' = yok).
const vscode = () => ('PROJELER_VSCODE' in process.env ? process.env.PROJELER_VSCODE || null : MAC ? mac.vscode() : firstFile([
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft VS Code', 'Code.exe')]));

/** GUI programi: konsolsuz, bu surece bagli olmadan. VS Code'dan miras kalan degiskenler Code.exe'yi node gibi calistirir, silinir. */
function launch(exe, args, verbatim) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(VSCODE_|ELECTRON_)/i.test(k)) delete env[k];
  const p = spawn(exe, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: !!verbatim, env });
  p.on('error', e => log('acilamadi', exe, e.message));
  p.unref();
  return p;
}

// Mac'te son pencere kapaninca tarayici kapanmaz, Dock'ta bos kalir: uygulama kapanirken kendi actiklarini kapatir.
const windows = new Set();

/** Pencerenin ayri tarayici profili: kullanicinin tarayicisindan bagimsiz, kendi gorev cubugu simgesiyle acilir. Tarayici yazilan sifreyi
 *  kaydetmeyi onermesin. "pencere" 1.5.0'in profiliydi: Edge onu Windows'taki Microsoft hesabiyla esitliyordu. */
function profile() {
  const dir = path.join(DIR, 'pencere2'), prefs = path.join(dir, 'Default', 'Preferences');
  if (!fs.existsSync(prefs)) {
    fs.mkdirSync(path.dirname(prefs), { recursive: true });
    fs.writeFileSync(prefs, JSON.stringify({ credentials_enable_service: false }));
  }
  return dir;
}

function openWindow(url) {
  const b = browser();
  if (b) {
    const p = launch(b, [`--app=${url}`, `--user-data-dir=${profile()}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions', '--window-size=1280,860']);
    if (MAC) { windows.add(p); p.on('exit', () => windows.delete(p)); }
  } else if (MAC) mac.open(url).catch(e => log('tarayici acilamadi', e.message));
  else launch('explorer.exe', [url]);
}

function html(token, nonce, code) {
  return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>Projeler</title>
<link rel="icon" href="/simge.png"><link rel="stylesheet" href="/panel.css">
<style>@media (prefers-color-scheme: dark) { :root { --vscode-editor-background: #1f2326; --vscode-foreground: #d5d9db; --vscode-editorWidget-background: #272c2f; --vscode-input-background: #191d1f; --vscode-dropdown-background: #272c2f; --vscode-menu-background: #272c2f; } }</style>
</head><body><div id="app"></div>
<script nonce="${nonce}">
window.PROJELER_UYGULAMA = { code: ${code}, mac: ${MAC} };
(() => {
  const T = ${JSON.stringify(token)};
  const post = m => window.postMessage(m, location.origin);
  window.acquireVsCodeApi = () => ({
    postMessage: async m => {
      // Duz metni sayfa beklemeden kendisi kopyalar. Sifrede panoyu hemen bosaltir: hazir olmadan yapistirilirsa sifre kutusuna eskisi gitmesin.
      if (m.cmd === 'copy') {
        const secret = m.args.secret, ok = await navigator.clipboard.writeText(secret ? '' : m.args.text).then(() => true, () => false);
        if (ok && !secret) { post({ id: m.id, result: true }); return; }
      }
      fetch('/api', { method: 'POST', headers: { 'content-type': 'application/json', 'x-projeler': T }, body: JSON.stringify(m) })
        .then(r => r.json()).then(post, () => post({ id: m.id, error: "Uygulama kapanmış. Bu pencereyi kapatıp Projeler'i yeniden aç." }));
    },
    getState: () => undefined, setState: () => {} });
  new EventSource('/olaylar?t=' + T).onmessage = e => { const m = JSON.parse(e.data); if (m.event === 'quit') window.close(); else post(m); };
  if (matchMedia('(prefers-color-scheme: dark)').matches) document.body.classList.add('vscode-dark');
})();
</script><script nonce="${nonce}" src="/panel.js"></script></body></html>`;
}

/**
 * Sunucuyu acar. opt: { vpn, copy (denemede sahteleri), window (false: pencere acma), exitWhenIdle, onStop }
 * Doner: { port, token, url, stop }
 */
function start(opt = {}) {
  const vpn = opt.vpn || require('../vpn.js');
  const token = crypto.randomBytes(24).toString('hex');
  const code = vscode();
  const clients = new Set();
  const pending = new Map();     // soru id -> cevabi alan
  let seq = 0, busy = 0, everConnected = false, idleTimer = null, port = 0, stopped = false;

  const push = m => { const s = `data: ${JSON.stringify(m)}\n\n`; for (const r of clients) r.write(s); };
  const changed = () => push({ event: 'changed' });
  const ui = m => new Promise(resolve => {
    const id = ++seq;
    pending.set(id, v => { pending.delete(id); resolve(v); });
    push({ event: 'ui', id, ...m });
  });

  async function withProgress(title, fn) {
    const id = ++seq;
    busy++;
    push({ event: 'ui', kind: 'progress', id, title });
    try { return await fn(text => push({ event: 'ui', kind: 'progress', id, title, text })); }
    finally { busy--; push({ event: 'ui', kind: 'progress', id, done: true }); checkIdle(); }
  }

  /** forti.js / checkpoint.js icin: kod kutusu acar. Kod kendiliginden okunursa (signal) kutu kapanir. */
  function askCode(question, signal, { from }) {
    const hint = from === 'app' ? 'Uygulamadaki kod' : `${{ sms: 'SMS', mail: 'E-posta' }[from] || 'SMS ya da e-posta'} gelince kendiliğinden okunur, istersen elle yaz`;
    const id = ++seq;
    return new Promise(resolve => {
      const done = v => { if (!pending.has(id)) return; pending.delete(id); resolve(v === null ? undefined : v); };
      pending.set(id, done);
      if (signal.aborted) { done(undefined); return; }
      signal.addEventListener('abort', () => { if (pending.has(id)) { done(undefined); push({ event: 'ui', kind: 'close', id }); } }, { once: true });
      push({ event: 'ui', kind: 'code', id, title: 'VPN kodu', text: question, hint });
    });
  }

  // eklenti.js'teki connect / disconnect'in aynisi; VS Code pencereleri yerine bu sayfadaki kutular.
  async function connect(name) {
    const o = { onCode: askCode };
    for (;;) {
      const r = await withProgress(`${name} VPN`, step => vpn.connect(name, { ...o, onStep: step }));
      changed();
      if (r.ok) {
        const off = r.off && r.off.length ? ` Ulaşılamayan sistem: ${r.off.join(', ')}.` : '';
        push({ event: 'ui', kind: 'info', text: `${r.name} VPN ${r.already ? 'zaten bağlı' : 'bağlandı'}.${off}` });
        return r;
      }
      if (r.reason === 'cancelled') return r;
      const again = { locked: 'Yine de dene', cert: 'Yeni sertifikayı kabul et', other: 'Onu kes ve bağlan' }[r.reason];
      // Ilk secenek Enter'in sectigidir: kilitli hesapta yanlislikla yeni deneme gitmesin.
      const choices = r.reason === 'locked' ? ['Şifreyi kontrol edeceğim', again] : again ? [again] : [];
      const picked = await ui({ kind: 'ask', title: `${r.name} VPN bağlanmadı`, text: r.error, choices });
      if (!again || picked !== again) return r;
      if (r.reason === 'locked') o.force = true;
      if (r.reason === 'cert') o.acceptCert = true;
      if (r.reason === 'other') { const d = await disconnect(r.type); if (!d.ok) return r; }
    }
  }

  async function disconnect(type) {
    const r = await withProgress('VPN kesiliyor', () => vpn.disconnect(type));
    changed();
    push(r.ok ? { event: 'ui', kind: 'info', text: r.already ? 'Bağlı bir VPN yok.' : `${r.name} VPN kesildi.` } : { event: 'ui', kind: 'error', text: r.error });
    return r;
  }

  if (!opt.copy) c.warmCopy();
  const copy = opt.copy || (a => (a.secret ? c.copySecret(a) : MAC ? mac.copy(String(a.text)) : c.powershell('$t=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())); Set-Clipboard -Value $t',
    Buffer.from(String(a.text), 'utf16le').toString('base64'))));

  async function handle(cmd, a) {
    switch (cmd) {
      case 'open':
        // VS Code kuruluysa klasoru onda acar (aciksa o pencere one gelir), yoksa Dosya Gezgini'nde.
        if (MAC) await (code ? mac.open('-a', code, a.path) : mac.open(a.path));
        else if (code) launch(code, [a.path]); else launch('explorer.exe', [a.path]);
        return true;
      case 'explorer': if (MAC) await mac.show(a.path); else launch('explorer.exe', [`/select,"${a.path}"`], true); return true;
      case 'copy': await copy(a); return true;
      case 'connect': return connect(a.name);
      case 'disconnect': return disconnect(a.type);
      case 'uiAnswer': { const f = pending.get(a.id); if (f) f(a.value); return true; }
      case 'phone': case 'phoneStart': case 'phoneStop': throw new Error('Telefon bağlantısı yalnızca VS Code panelinde var');
      default: return c.handle(cmd, a);
    }
  }

  function checkIdle() {
    clearTimeout(idleTimer);
    if (!opt.exitWhenIdle || clients.size || busy) return;
    idleTimer = setTimeout(() => { if (!clients.size && !busy) stop(); }, everConnected ? IDLE : FIRST);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(idleTimer);
    for (const r of clients) r.end();
    for (const p of windows) p.kill();
    server.close();
    try { if (c.readJson(LOCK).pid === process.pid) fs.unlinkSync(LOCK); } catch { /* yoksa da olur */ }
    log('kapandi');
    if (opt.onStop) opt.onStop();
  }

  const send = (res, status, type, body, extra) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }); res.end(body); };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    // Yalnizca bu bilgisayardan ve bu adresle: baska bir sitenin adi bu porta yonlendirilse de cevap verilmez.
    if (req.headers.host !== `127.0.0.1:${port}`) return send(res, 403, 'text/plain', '');
    if (req.method === 'GET' && STATIC[u.pathname]) {
      const [file, type] = STATIC[u.pathname];
      return fs.readFile(path.join(ROOT, file), (e, b) => (e ? send(res, 404, 'text/plain', '') : send(res, 200, type, b)));
    }
    if (!sameToken(u.searchParams.get('t') || req.headers['x-projeler'], token)) return send(res, 403, 'text/plain', '');

    if (req.method === 'GET' && u.pathname === '/') {
      const nonce = crypto.randomBytes(16).toString('base64');
      return send(res, 200, 'text/html; charset=utf-8', html(token, nonce, !!code), {
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'` });
    }
    if (req.method === 'GET' && u.pathname === '/olaylar') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.on('error', () => clients.delete(res));
      res.write(': acik\n\n');
      clients.add(res);
      everConnected = true;
      checkIdle();
      const beat = setInterval(() => res.write(': \n\n'), 25000);
      req.on('close', () => { clearInterval(beat); clients.delete(res); checkIdle(); });
      return undefined;
    }
    if (req.method === 'GET' && u.pathname === '/ping') return send(res, 200, 'text/plain', 'projeler');
    if (req.method === 'POST' && u.pathname === '/pencere') { openWindow(`http://127.0.0.1:${port}/?t=${token}`); return send(res, 200, 'text/plain', 'ok'); }
    if (req.method === 'POST' && u.pathname === '/kapan') {
      if (busy) return send(res, 409, 'text/plain', '');
      res.on('finish', () => { push({ event: 'quit' }); setTimeout(stop, 300); });
      return send(res, 200, 'text/plain', 'ok');
    }
    if (req.method === 'POST' && u.pathname === '/api') {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', d => { body += d; if (body.length > 1e6) req.destroy(); });
      req.on('end', async () => {
        let m = {};
        try { m = JSON.parse(body); } catch { return send(res, 400, 'application/json', '{}'); }
        let reply;
        try { reply = { id: m.id, result: await handle(m.cmd, m.args || {}) }; }
        catch (e) { reply = { id: m.id, error: e.message }; log('istek hatasi', m.cmd, e.message); }
        return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(reply === undefined ? { id: m.id, result: null } : reply));
      });
      return undefined;
    }
    return send(res, 404, 'text/plain', '');
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      const url = `http://127.0.0.1:${port}/?t=${token}`;
      if (opt.lock) { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, port, token, root: ID })); }
      log('acildi', `port ${port}`);
      if (opt.window !== false) openWindow(url);
      checkIdle();
      resolve({ port, token, url, stop });
    });
  });
}

/** Calisan bir kopya varsa onun adresi. */
async function running() {
  let l;
  try { l = c.readJson(LOCK); } catch { return null; }
  if (!l.pid || !l.port) return null;
  try { process.kill(l.pid, 0); } catch { return null; }
  try {
    const r = await fetch(`http://127.0.0.1:${l.port}/ping?t=${l.token}`, { signal: AbortSignal.timeout(2000) });
    return r.ok && await r.text() === 'projeler' ? l : null;
  } catch { return null; }
}

/** Calisan kopya baska bir surumse onu kapatir: yoksa yeni indirilen exe'ye cift tiklamak eskisini one getirirdi. VPN'e baglaniyorsa dokunmaz. */
async function replace(other) {
  if (other.root === ID || require('../vpn-ortak.js').connecting(other.pid)) return false;
  const status = await fetch(`http://127.0.0.1:${other.port}/kapan?t=${other.token}`, { method: 'POST', signal: AbortSignal.timeout(3000) }).then(r => r.status, () => 0);
  log('eski surum kapatiliyor', String(other.pid), String(status));
  if (status === 409) return false;
  if (status !== 200) try { process.kill(other.pid); } catch { return false; }   // 1.5.0 /kapan bilmez
  for (let i = 0; i < 50; i++) { try { process.kill(other.pid, 0); } catch { return true; } await new Promise(r => setTimeout(r, 100)); }
  return false;
}

/**
 * Exe'nin akisi. Calisan bir kopya varsa ona yeni pencere actirir. Yoksa kendini konsolsuz (--arka) yeniden baslatir:
 * cift tiklamada acilan siyah pencere bir an gorunup kapanir, sunucu arkada pencere kapanana kadar calisir.
 * relaunch: kendini yeniden baslatmak icin node'a verilecek ilk argumanlar (exe'de bos).
 */
async function main(flags, relaunch) {
  const noWindow = flags.includes('--pencere-yok');
  const other = await running();
  if (other && !await replace(other)) {
    if (!noWindow) await fetch(`http://127.0.0.1:${other.port}/pencere?t=${other.token}`, { method: 'POST' }).catch(() => {});
    return;
  }
  if (!flags.includes('--arka')) {
    spawn(process.execPath, [...relaunch, '--arka', ...flags], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return;
  }
  for (const k of ['log', 'info', 'warn', 'error']) console[k] = (...a) => log(k, ...a.map(String));
  process.on('uncaughtException', e => log('beklenmeyen hata', e && e.stack));
  process.on('unhandledRejection', e => log('beklenmeyen hata', e && e.stack));
  await start({ window: !noWindow, exitWhenIdle: true, lock: true, onStop: () => process.exit(0) });
}

module.exports = { start, main, running, DIR, LOCK, LOG };
