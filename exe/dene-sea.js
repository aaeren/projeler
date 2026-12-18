// node exe/dene-sea.js — exe'nin icindeki akisi Node ile taklit eder (bu bilgisayar imzasiz exe calistirmiyor):
// node:sea sahtesiyle dosyalar gecici bir LOCALAPPDATA'ya acilir, uygulama oradan yuklenir, sunucu cevap verir, pencere gidince kapanir.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { spawn } = require('child_process');

if (process.argv[2] === '--cocuk') {
  // Exe'nin yerine gecen surec: node:sea sahte, varliklar kaynak klasorden okunur.
  const { FILES } = require('./derle.js');
  const ROOT = path.join(__dirname, '..');
  const Module = require('module');
  const assets = { 'manifest.json': JSON.stringify({ version: 'dene', hash: 'dene-1', files: FILES }) };
  const fake = { isSea: () => true, getAsset: (k, enc) => { const v = assets[k] !== undefined ? Buffer.from(assets[k]) : fs.readFileSync(path.join(ROOT, k)); const ab = v.buffer.slice(v.byteOffset, v.byteOffset + v.length); return enc ? Buffer.from(ab).toString(enc) : ab; } };
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'node:sea' ? fake : load.call(this, req, ...rest); };
  process.argv = [process.execPath, process.execPath, '--arka', '--pencere-yok'];
  // baslat.js exe'de kaynak klasorde degil: kopyasi baska yerden calistirilir ki yerel require'lar kaynaktan gelmesin
  const tmp = path.join(process.env.LOCALAPPDATA, 'baslat-kopya.js');
  fs.copyFileSync(path.join(__dirname, 'baslat.js'), tmp);
  require(tmp);
  return;
}

(async () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'projeler-sea-'));
  const env = { ...process.env, LOCALAPPDATA: path.join(T, 'local'), PROJELER_UYGULAMA_DIR: path.join(T, 'durum'), PROJELER_UYGULAMA_BOS: '1500', SAP_SYSTEMS_FILE: path.join(T, 'cfg', 'systems.json') };
  fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });
  const p = spawn(process.execPath, [__filename, '--cocuk'], { env, stdio: 'inherit' });
  const lockFile = path.join(env.PROJELER_UYGULAMA_DIR, 'uygulama.json');
  let lock = {};
  for (let i = 0; i < 150 && !lock.port; i++) { await new Promise(r => setTimeout(r, 100)); try { lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { /* bekle */ } }
  try {
    assert(lock.port, 'sunucu acilmadi');
    const dir = path.join(env.LOCALAPPDATA, 'Projeler', 'uygulama', 'dene-1');
    assert(fs.existsSync(path.join(dir, '.tamam')), 'dosyalar acilmadi');
    for (const f of ['cekirdek.js', 'forti.ps1', 'checkpoint.ps1', 'panel/panel.js', 'exe/uygulama.js']) assert(fs.existsSync(path.join(dir, f)), `${f} yok`);
    const get = p2 => new Promise(ok => http.get({ host: '127.0.0.1', port: lock.port, path: p2 }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => ok([r.statusCode, b])); }));
    const [s1, html] = await get(`/?t=${lock.token}`);
    assert.strictEqual(s1, 200); assert.match(html, /PROJELER_UYGULAMA/);
    const [s2, js] = await get('/panel.js');
    assert.strictEqual(s2, 200); assert.strictEqual(js, fs.readFileSync(path.join(dir, 'panel', 'panel.js'), 'utf8'));
    // istek: cekirdek acilan klasorden calisiyor
    const state = await new Promise(ok => { const r = http.request({ host: '127.0.0.1', port: lock.port, path: '/api', method: 'POST', headers: { 'x-projeler': lock.token, 'content-type': 'application/json' } }, res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => ok(JSON.parse(b))); }); r.end(JSON.stringify({ id: 1, cmd: 'state' })); });
    assert(state.result && Array.isArray(state.result.systems), `state: ${JSON.stringify(state).slice(0, 200)}`);
    // pencere gibi baglan ve kop: kapanmali
    await new Promise(ok => { const req = http.get({ host: '127.0.0.1', port: lock.port, path: `/olaylar?t=${lock.token}` }, res => res.once('data', () => setTimeout(() => { req.destroy(); ok(); }, 300))); });
    const code = await new Promise(ok => { const t = setTimeout(() => ok('acik kaldi'), 8000); p.on('exit', c => { clearTimeout(t); ok(c); }); });
    assert.strictEqual(code, 0, 'pencere kapaninca cikmali');
    console.log('SEA AKISI TAMAM');
  } catch (e) { console.error('HATA:', e.message); p.kill(); process.exitCode = 1; }
  finally { try { fs.rmSync(T, { recursive: true, force: true }); } catch { /* yok */ } }
})();
