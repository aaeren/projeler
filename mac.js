// Panelin Mac'e ozel parcalari: sifre (Anahtar Zinciri), pano, klasor acma, SAP GUI for Java, VPN programlari, tarayici.
// Windows karsiliklari cekirdek.js ve exe/uygulama.js icinde. Saf fonksiyonlar (guiRoute, guiParams, guessEntry) her yerde sinanir.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');

const env = process.env;
const MAC = process.platform === 'darwin';
const home = (...p) => path.join(os.homedir(), ...p);

const dataDir = () => home('Library', 'Application Support', 'Projeler');

/** SAP GUI for Java'nin baglanti dosyasi. */
const landscape = () => {
  const list = ['SAPGUILandscape.xml', 'SAPUILandscape.xml'].map(f => home('Library', 'Preferences', 'SAP', f));
  return list.find(f => fs.existsSync(f)) || list[0];
};

/** Programi calistirir, bitmesini bekler. input stdin'den gider: sifre komut satirinda gorunmesin. */
function run(exe, args, input = '') {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { env: { ...env, LC_CTYPE: 'UTF-8' } });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => resolve({ code, out, err }));
    p.stdin.on('error', () => {});   // program girdiyi okumadan kapanirsa sonuc cikis kodundan anlasilir
    p.stdin.end(input);
  });
}

async function must(exe, args, input) {
  const r = await run(exe, args, input);
  if (r.code !== 0) throw new Error(r.err.trim().split('\n')[0] || `${path.basename(exe)} ${r.code}`);
  return r.out;
}

// ------------------------------------------------------------------ sifre
// vpn.json'da AES-256-GCM ile sifreli durur, anahtari Anahtar Zinciri'ndeki tek kayittir.

const SECURITY = '/usr/bin/security';
const PREFIX = 'mac1:';
const ACCOUNT = 'projeler';
const service = () => env.PROJELER_ANAHTAR_ADI || 'Projeler VPN';   // degisken yalnizca denemeler icin
let key = null;

async function readKey() {
  const r = await run(SECURITY, ['find-generic-password', '-a', ACCOUNT, '-s', service(), '-w']);
  if (r.code === 44) return null;   // kayit yok
  const hex = r.out.trim();
  if (r.code !== 0 || !/^[0-9a-f]{64}$/.test(hex)) throw new Error(`Anahtar Zinciri okunamadı: ${r.err.trim().split('\n')[0] || 'kayıt beklenen biçimde değil'}`);
  return Buffer.from(hex, 'hex');
}

async function masterKey(create) {
  if (key) return key;
  let k = await readKey();
  if (!k && create) {
    // -U yok: ayni anda iki kopya yazarsa ikincisi birincinin anahtarini ezmez, ikisi de kayitli olani okur.
    const r = await run(SECURITY, ['-i'], `add-generic-password -a ${ACCOUNT} -s "${service()}" -w ${crypto.randomBytes(32).toString('hex')}\n`);
    k = await readKey();
    if (!k) throw new Error(`Anahtar Zinciri'ne yazılamadı: ${r.err.trim().split('\n')[0] || r.code}`);
  }
  key = k;
  return k;
}

async function protect(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await masterKey(true), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

async function unprotect(enc) {
  if (!enc.startsWith(PREFIX)) throw new Error('Bu şifre Windows\'ta kaydedilmiş, Mac\'te açılamaz. Şifreyi yeniden gir.');
  const b = Buffer.from(enc.slice(PREFIX.length), 'base64');
  const k = await masterKey(false);
  if (!k) throw new Error('Şifrenin anahtarı bu Mac\'in Anahtar Zinciri\'nde yok. Şifreyi yeniden gir.');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { throw new Error('Şifre bu Mac\'in anahtarıyla açılamadı. Şifreyi yeniden gir.'); }
}

// ------------------------------------------------------------------ pano ve Finder

const copy = text => must('/usr/bin/pbcopy', [], text);
const open = (...args) => must('/usr/bin/open', args);
const show = p => open('-R', p);

// ------------------------------------------------------------------ programlar

/** Programlar klasorundeki .app paketleri, iki alt klasor dahil ("SAP Clients/SAPGUI 7.80/SAPGUI 7.80.app"). */
function apps(bases = env.PROJELER_MAC_UYGULAMALAR ? [env.PROJELER_MAC_UYGULAMALAR] : ['/Applications', home('Applications')], depth = 2) {
  return bases.flatMap(b => {
    let list;
    try { list = fs.readdirSync(b, { withFileTypes: true }).filter(d => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith('.')).map(d => path.join(b, d.name)); }
    catch { return []; }
    return [...list.filter(p => p.endsWith('.app')), ...(depth ? apps(list.filter(p => !p.endsWith('.app')), depth - 1) : [])];
  });
}

const VPN_APP = { forticlient: /^forticlient/i, globalprotect: /^globalprotect/i, checkpoint: /^(check ?point|endpoint security)/i };
const vpnApp = type => (VPN_APP[type] && apps().find(p => VPN_APP[type].test(path.basename(p)) && !/uninstall/i.test(path.basename(p)))) || null;

/** FortiClient'in baglanti dosyasi: once bilinen yeri, yoksa Fortinet klasorlerindeki en yeni vpn.plist. Bulunamazsa null. */
function fortiFile() {
  const known = '/Library/Application Support/Fortinet/FortiClient/conf/vpn.plist';
  if (env.PROJELER_FORTI_PLIST) return fs.existsSync(env.PROJELER_FORTI_PLIST) ? env.PROJELER_FORTI_PLIST : null;
  if (fs.existsSync(known)) return known;
  const find = (dir, depth) => {
    let l; try { l = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
    return l.flatMap(d => (d.isDirectory() ? (depth ? find(path.join(dir, d.name), depth - 1) : []) : d.name === 'vpn.plist' ? [path.join(dir, d.name)] : []));
  };
  const time = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  return ['/Library/Application Support/Fortinet', home('Library', 'Application Support', 'Fortinet'), home('Library', 'Application Support', 'FortiClient')]
    .flatMap(d => find(d, 3)).sort((a, b) => time(b) - time(a))[0] || null;
}

/** FortiClient'ta tanimli baglantilar: [{ name, server, port, type, sso }] */
async function fortiProfiles(file = fortiFile()) {
  if (!file) return [];
  try { fs.accessSync(file, fs.constants.R_OK); } catch (e) { throw new Error(`FortiClient'ın bağlantı listesi okunamadı (${e.code}): ${file}`); }
  const r = await run('/usr/bin/osascript', ['-l', 'JavaScript', path.join(__dirname, 'forti.jxa')], `${JSON.stringify({ cmd: 'profiles', file })}\n`);
  let a; try { a = JSON.parse(r.out.trim().split('\n').pop()); } catch { a = {}; }
  if (!a.ok) throw new Error(`FortiClient'ın bağlantı listesi okunamadı. ${a.error || r.err.trim().split('\n')[0]}`);
  return a.result;
}

/** SAP GUI for Java'nin calisan dosyasi; birden cok surum varsa en yenisi. */
function sapGui() {
  const list = apps().filter(p => /^SAPGUI\b/i.test(path.basename(p)) && !/install/i.test(path.basename(p)))
    .sort((a, b) => path.basename(b).localeCompare(path.basename(a), 'en', { numeric: true }));
  return list.map(p => path.join(p, 'Contents', 'MacOS', 'SAPGUI')).find(p => fs.existsSync(p)) || null;
}

const browser = () => ['Google Chrome', 'Microsoft Edge'].flatMap(n => ['/Applications', home('Applications')].map(b => path.join(b, `${n}.app`, 'Contents', 'MacOS', n))).find(p => fs.existsSync(p)) || null;
const vscode = () => ['/Applications', home('Applications')].map(b => path.join(b, 'Visual Studio Code.app')).find(p => fs.existsSync(p)) || null;

// ------------------------------------------------------------------ SAP GUI for Java

/** SAP Logon kaydi yoksa adresin portundan: 443NN ve 80NN -> 32NN. Baska portta tahmin edilmez, sifre yanlis sisteme gitmesin. */
function guessEntry(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const m = u.port.match(/^(?:443|80)(\d\d)$/);
  return m ? { name: 'adrese göre', sid: '', server: `${u.hostname}:32${m[1]}`, router: false, type: 'SAPGUI', guessed: true } : null;
}

/** Kaydin SAP GUI for Java baglanti dizgisi: [router]/H/sunucu/S/32NN ya da [router]/M/mesaj sunucusu/S/port/G/grup. */
function guiRoute(entry) {
  const router = (entry.routerPath || '').replace(/\/H?\/?$/i, '');
  if (entry.ms) return `${router}/M/${entry.ms.host}/S/${entry.ms.port || `sapms${entry.sid}`}/G/${entry.server}`;
  const [host, port = '3200'] = entry.server.split(':');
  return `${router}/H/${host}/S/${port.replace(/^sapdp(\d\d)$/i, '32$1')}`;
}

// Alanlar & ile ayrilir ve kacis karakteri belgelenmemis. Bozulabilecek sifre gonderilmez: yanlis giris hesabi kilitler.
const SAFE = /^[A-Za-z0-9!#$()*,.:;?@^_~-]+$/;

/** SAP GUI'nin -o secenegine verilecek dizgi. passwordSent false ise kullanici sifreyi kendisi yazar. */
function guiParams(entry, { client, user, language, password }) {
  const passwordSent = SAFE.test(password) && SAFE.test(user);
  const p = [`conn=${guiRoute(entry)}`, `clnt=${client}`, SAFE.test(user) && `user=${user}`, `lang=${language}`, passwordSent && `pass=${password}`];
  return { params: p.filter(Boolean).join('&'), passwordSent };
}

/**
 * SAP'tan tek seferlik giris bileti (Eclipse'in SAP GUI'yi sifre sormadan acarken kullandigi servis).
 * Doner: { ticket } | { denied: true } (sifre kabul edilmedi) | {} (sistemde ADT kapali ya da adrese ulasilamiyor).
 */
function ticket(url, { client, user, language, password, insecureTls }, ms = 8000) {
  return new Promise(resolve => {
    let u;
    try { u = new URL(`/sap/bc/adt/security/reentranceticket?sap-client=${client}&sap-language=${language}`, url); } catch { resolve({}); return; }
    const req = (u.protocol === 'https:' ? https : http).request(u, { headers: { authorization: `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`, accept: 'text/plain' }, rejectUnauthorized: !insecureTls, timeout: ms }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', d => { body += d; if (body.length > 20000) req.destroy(); });
      res.on('error', () => resolve({}));
      res.on('end', () => {
        const session = (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).filter(c => /^(SAP_SESSIONID|sap-usercontext)/.test(c)).join('; ');
        if (session) logoff(u, session, insecureTls);
        const t = body.trim();
        resolve(res.statusCode === 401 ? { denied: true } : res.statusCode === 200 && /^[A-Za-z0-9+/=!%*_-]{20,}$/.test(t) ? { ticket: t } : {});
      });
    });
    req.on('timeout', () => req.destroy(new Error('sure doldu')));
    req.on('error', () => resolve({}));
    req.end();
  });
}

/** Bilet icin acilan oturum sistemde acik kalmasin. */
function logoff(u, cookie, insecureTls) {
  const r = (u.protocol === 'https:' ? https : http).get(new URL('/sap/public/bc/icf/logoff', u), { headers: { cookie }, rejectUnauthorized: !insecureTls, timeout: 5000 }, x => x.resume());
  r.on('timeout', () => r.destroy());
  r.on('error', () => {});
}

/** SAP kisayol dosyasi (.sap): sifre yerine bilet tasir. */
function shortcut(entry, { client, user, language, name }, t) {
  const line = v => String(v).replace(/[\r\n"]/g, '');
  return ['[System]', `guiparm="${line(guiRoute(entry))}"`, `Name=${line(entry.sid || name)}`, `Client=${line(client)}`,
    '[User]', `Name=${line(user)}`, `at="MYSAPSSO2=${line(t)}"`, `Language=${line(language)}`,
    '[Function]', 'Type=Transaction', 'Command=SESSION_MANAGER', '[Configuration]', 'GuiSize=Maximized', '[Options]', 'Reuse=0', ''].join('\n');
}

/** Kisayolu SAP GUI ile acar. Dosyada bilet var: yalnizca bu kullanici okur, bir dakika sonra silinir. */
async function openShortcut(exe, text, keep = 60) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projeler-gui-'));   // 0700
  const file = path.join(dir, 'giris.sap');
  fs.writeFileSync(file, text, { mode: 0o600 });
  // Ayri surec siler: komut satirindan acilinca bu surec SAP GUI dosyayi okumadan biter.
  spawn('/bin/sh', ['-c', 'sleep "$1"; rm -rf "$2"', 'sh', String(keep), dir], { detached: true, stdio: 'ignore' }).unref();
  try { await open('-a', path.join(exe, '..', '..', '..'), file); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error(`SAP GUI açılamadı: ${e.message}`); }
}

/** SAP GUI'yi baglanti dizgisiyle acar (bilet alinamayan sistem). Acilir acilmaz hatayla kapanirsa soyler. */
function startGui(exe, params, ms = 2000) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, ['-n', '-o', params], { detached: true, stdio: 'ignore', cwd: os.homedir() });
    const t = setTimeout(() => { p.unref(); resolve(); }, ms);
    p.on('error', e => { clearTimeout(t); reject(new Error(`SAP GUI açılamadı: ${e.message}`)); });
    p.on('exit', code => { clearTimeout(t); if (code) reject(new Error(`SAP GUI açılır açılmaz kapandı (kod ${code}). Ayrıntı ~/Library/Logs/sapgui.log dosyasında.`)); else resolve(); });
  });
}

module.exports = { MAC, dataDir, landscape, run, protect, unprotect, copy, open, show, vpnApp, fortiFile, fortiProfiles, sapGui, browser, vscode, guessEntry, guiRoute, guiParams, startGui, ticket, shortcut, openShortcut, PREFIX };
