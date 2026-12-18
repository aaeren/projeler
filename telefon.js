// Telefon baglantisi: projects klasorunde "claude remote-control" calistirir ve acik tutar.
//   node telefon.js        arka plandaki bekci (panel baslatir, VS Code kapansa da surer)
//   node telefon.js giris  Windows oturumu acilinca bekciyi baslatir (Baslangic klasorundeki kisayol, bkz. giris.ps1)
//   node telefon.js onay   Claude'un bir kerelik onay sorusunu terminalde kullaniciya sorar
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const DIR = process.env.PROJELER_TELEFON_DIR || path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Projeler');
const STATE = path.join(DIR, 'telefon.json');
const LOG = path.join(DIR, 'telefon.log');
const CONFIG = process.env.PROJELER_CLAUDE_AYAR || path.join(os.homedir(), '.claude.json');
const TICK = Number(process.env.PROJELER_TIK) || 10000;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const account = () => { const a = readJson(CONFIG).oauthAccount || {}; return { id: a.accountUuid || '', mail: a.emailAddress || '' }; };
/** Onay verildiginde Claude bu alani yaziyor gibi gorunuyor. Yalnizca onay penceresini kendiliginden kapatmak icin kullanilir;
 *  onay gerekip gerekmedigine Claude'un kendi cevabi karar verir (bkz. guard). */
const consented = () => readJson(CONFIG).remoteDialogSeen === true;

function claudeExe() {
  if (process.env.PROJELER_CLAUDE) return process.env.PROJELER_CLAUDE;
  const ext = path.join(os.homedir(), '.vscode', 'extensions');
  const found = fs.readdirSync(ext).filter(f => /^anthropic\.claude-code-[\d.]+-win32-x64$/.test(f))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map(f => path.join(ext, f, 'resources', 'native-binary', 'claude.exe')).find(p => fs.existsSync(p));
  if (!found) throw new Error('Claude Code eklentisi bulunamadı');
  return found;
}

// Claude'un icinden ya da VS Code'dan baslatilsa da temiz bir oturum gibi baslasin.
function cleanEnv() {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^(VSCODE_|ELECTRON_|CLAUDE|AI_AGENT)/i.test(k)) delete e[k];
  return e;
}
const ARGS = ['remote-control', '--name', 'Projeler', '--permission-mode', 'default'];

/** phase: kapali, basliyor, acik, hata, onay (Claude bir kerelik onay bekliyor). */
function status() {
  const s = readJson(STATE);
  const age = Date.now() - (s.at || 0);
  // Bilgisayar yeniden baslayinca eski bekcinin numarasi baska bir programa verilmis olabilir.
  const running = !!s.pid && s.at > Date.now() - os.uptime() * 1000 && alive(s.pid) && age < 90000;
  const phase = running ? s.phase : s.off ? 'kapali' : s.phase === 'onay' ? 'onay' : s.phase === 'basliyor' && age < 20000 ? 'basliyor' : 'kapali';
  return { running, phase, off: !!s.off, error: s.error || '', account: s.account || '' };
}

function write(v) {
  const tmp = `${STATE}.${process.pid}`, text = JSON.stringify(v);
  fs.mkdirSync(DIR, { recursive: true });
  // Panel o anda okuyorsa Windows yer degistirmeyi reddedebilir.
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, STATE); } catch { try { fs.writeFileSync(STATE, text); fs.rmSync(tmp, { force: true }); } catch { /* bir sonraki turda yazilir */ } }
}

/** Bekci calismiyorsa baslatir. node: calistirilacak node.exe, root: oturumlarin acilacagi klasor. */
function start(root) {
  if (status().running) return;
  const node = (process.env.PATH || '').split(';').map(d => path.join(d.replace(/"/g, ''), 'node.exe')).find(p => { try { return fs.existsSync(p); } catch { return false; } });
  if (!node) throw new Error('node.exe bulunamadı');
  write({ phase: 'basliyor', at: Date.now() });
  // Bekci konsolsuz ve bagimsiz; claude.exe ise ona bagli ve gizli konsollu, boylece ekranda pencere acilmaz.
  const c = spawn(node, [__filename, 'bekci', root], { detached: true, stdio: 'ignore', cwd: os.homedir(), env: cleanEnv() });
  c.on('error', () => {});
  c.unref();
}

/** Bekciyi, claude.exe'yi ve onun actigi oturumlari kapatir. */
const killTree = pid => spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' });
function stop() {
  const pid = status().running && readJson(STATE).pid;
  write({ off: true });
  if (pid) killTree(pid);
  write({ off: true });
}

function guard(root) {
  if (status().running) return;
  let child = null, who = account(), phase = 'basliyor', error = '', tail = '', tries = 0, next = 0;
  const save = () => write({ pid: process.pid, child: child && child.pid, at: Date.now(), phase, error, account: who.mail });
  const log = t => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${t}\n`); } catch { /* onemsiz */ } };
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(LOG, '');

  function run() {
    phase = 'basliyor'; tail = '';
    const c = spawn(claudeExe(), ARGS, { cwd: root, env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child = c;
    const started = Date.now();
    log(`basladi pid=${c.pid}`);
    const keep = d => { tail = (tail + d).slice(-4000); };
    c.stdout.on('data', keep);
    c.stderr.on('data', keep);
    const ready = setTimeout(() => { if (child === c) { phase = 'acik'; error = ''; save(); } }, TICK * 0.8);
    const ended = why => {
      clearTimeout(ready);
      if (child !== c) return;
      child = null;
      const text = tail.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').trim();
      error = text.split('\n').map(l => l.trim()).filter(Boolean).pop() || why;
      log(`durdu (${why}): ${error}`);
      if (/Enable Remote Control\?|answer y once/i.test(text)) { write({ phase: 'onay' }); process.exit(0); }
      phase = 'hata';
      // Uzun sure calistiysa hemen, ust uste dusuyorsa gittikce seyrek dene.
      tries = Date.now() - started > 120000 ? 0 : tries + 1;
      next = Date.now() + Math.min(300000, 5000 * 2 ** tries);
      save();
    };
    c.on('error', e => ended(e.message));
    c.on('exit', code => ended(`kod ${code}`));
    save();
  }

  run();
  setInterval(() => {
    // Kapatildiysa ya da (uykudan donuste) baska bir bekci devraldiysa cekil.
    const s = readJson(STATE);
    if (s.off || (s.pid && s.pid !== process.pid && alive(s.pid))) { if (child) killTree(child.pid); process.exit(0); }
    const now = account();
    // VS Code'da hesap degisince telefon baglantisi da yeni hesaba gecsin.
    if (now.id && now.id !== who.id) {
      log('hesap degisti');
      who = now; tries = 0; next = 0;
      const old = child; child = null;
      if (old) killTree(old.pid);
    }
    if (!child && Date.now() >= next) { try { run(); } catch (e) { phase = 'hata'; error = e.message; next = Date.now() + 300000; } }
    save();
  }, TICK);
}

function ask(root) {
  console.log('\nBu pencere yalnızca bir kez açılır. Onaylarsan, aynı Claude hesabıyla girdiğin telefondan');
  console.log('bu bilgisayarda Claude\'a iş yaptırabilirsin. Aşağıdaki soruya y yazıp Enter\'a bas.');
  console.log('Pencere ardından kendiliğinden kapanmazsa sen kapat, bağlantı arka planda sürer.\n');
  const c = spawn(claudeExe(), ARGS, { cwd: root, env: cleanEnv(), stdio: 'inherit' });
  c.on('exit', code => process.exit(consented() ? 0 : code || 1));
  // Onay kaydedilince bu pencereye gerek kalmaz, baglantiyi arka plandaki bekci surdurur.
  if (!consented()) setInterval(() => { if (consented()) killTree(c.pid); }, 500);
}

module.exports = { status, start, stop };

if (require.main === module) {
  const root = process.argv[3] || path.join(os.homedir(), 'projects');
  if (process.argv[2] === 'onay') ask(root);
  else if (process.argv[2] !== 'giris') guard(root);
  else if (!status().off) start(root);           // panelden kapatildiysa kapali kalir
}
