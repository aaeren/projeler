// Panelin (eklenti.js) ve komut satirinin (sap.js) ortak cekirdegi.
// Ayar dosyalari: ~/.sap-mcp/systems.json (MCP sunucusu da bunu okur) ve ~/.sap-mcp/vpn/vpn.json.
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const dns = require('dns');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const mac = require('./mac.js');

const env = process.env;
const { MAC } = mac;
const P = {
  get root() { return env.SAP_PANEL_KOK || P.setting || path.join(os.homedir(), 'projects'); },
  setting: '',
  get systems() { return env.SAP_SYSTEMS_FILE || path.join(os.homedir(), '.sap-mcp', 'systems.json'); },
  get vpn() { return path.join(path.dirname(P.systems), 'vpn', 'vpn.json'); },
  get backup() { return path.join(path.dirname(P.systems), 'backup'); },
  get landscape() { return env.SAP_PANEL_LOGON || (MAC ? mac.landscape() : path.join(env.APPDATA || '', 'SAP', 'Common', 'SAPUILandscape.xml')); },
};

// ------------------------------------------------------------------ dosya okuma ve yazma

function readJson(file) {
  if (!fs.existsSync(file)) return {};
  let v;
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try { v = JSON.parse(text); } catch (e) {
    // Node'un mesaji hatanin cevresindeki metni de yazar, orada sifre olabilir: yalnizca yeri soylenir.
    const at = /position (\d+)/.exec(e.message), before = at && text.slice(0, at[1]).split('\n');
    throw new Error(`${path.basename(file)} okunamadı, JSON biçimi bozuk${at ? ` (satır ${before.length}, sütun ${before.at(-1).length + 1})` : ''}. Eksik tırnak ya da virgül olabilir.`);
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${path.basename(file)} beklenen biçimde değil`);
  return v;
}

/** Bu programin aldigi yedekler, en yenisi once. */
function backups(prefix) {
  const mine = new RegExp(`^${prefix}-\\d{8}-\\d{6}-\\d{3}\\.json$`);
  return fs.existsSync(P.backup) ? fs.readdirSync(P.backup).filter(f => mine.test(f)).sort().reverse().map(f => path.join(P.backup, f)) : [];
}

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Dosyayi ayni anda tek surec yazar (exe, VS Code pencereleri, sap.js): yoksa birinin kaydettigi sifre oburunun yazdigiyla silinirdi. */
function alone(file, fn) {
  const lock = `${file}.kilit`;
  for (const t0 = Date.now(); ;) {
    try { fs.closeSync(fs.openSync(lock, 'wx')); break; } catch (e) {
      if (!['EEXIST', 'EPERM', 'EBUSY'].includes(e.code)) throw e;
      if (Date.now() - t0 > 5000) throw new Error(`${path.basename(file)} yazılamadı, başka bir pencere kullanıyor. Yeniden dene.`);
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.unlinkSync(lock); } catch { /* sahibi sildi */ }   // yarida kalan surecin kilidi
      pause(20);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { force: true, maxRetries: 5 }); }
}

/** Dosyayi yeniden okur, degisikligi uygular, eskisini yedekler, tek hamlede yazar. change bos donerse dosyaya dokunulmaz. */
function updateJson(file, change, backup = true) {
  // Dosyalarda sifre var: Mac'te yalnizca bu kullanici okuyabilsin (Windows'ta klasor izinleri zaten boyle, mode etkisiz).
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  alone(file, () => {
    const root = change(readJson(file));
    if (!root) return;
    // Gecici ad surece ozel: 1.5.0 kilidi bilmez ve ".yeni" adini kullanir. Yarida kalmis olanlar burada silinir.
    const dir = path.dirname(file), base = path.basename(file);
    for (const f of fs.readdirSync(dir)) if (f.startsWith(`${base}.`) && /\.\d+\.yeni$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
    const tmp = `${file}.${process.pid}.yeni`;
    // flush: elektrik kesilirse ad degismis ama icerik diske inmemis olmasin.
    fs.writeFileSync(tmp, JSON.stringify(root, null, 2), { mode: 0o600, flush: true });
    if (backup && fs.existsSync(file)) {
      const prefix = path.basename(file, '.json');
      const d = new Date(), p = (n, l = 2) => String(n).padStart(l, '0');
      const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
      fs.mkdirSync(P.backup, { recursive: true, mode: 0o700 });
      const copy = path.join(P.backup, `${prefix}-${stamp}.json`);
      fs.copyFileSync(file, copy);
      if (MAC) fs.chmodSync(copy, 0o600);
      backups(prefix).slice(10).forEach(f => fs.rmSync(f, { force: true }));   // son 10 tanesi kalir
    }
    // Windows: dosyayi o an okuyan bir program (MCP sunucusu, virus tarayici) varsa degistirmeye izin verilmez, kisa surer.
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); return; } catch (e) {
        if (i === 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
        pause(25);
      }
    }
  });
}

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const version = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const renameKey = (o, from, to) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));
const norm = s => String(s || '').trim().toLowerCase();
const str = v => (v === undefined || v === null ? '' : String(v));
const systemMap = () => readJson(P.systems).systems || {};

// "Işıklı" ile "isikli" ayni sayilir.
const fold = s => str(s).replace(/[İIı]/g, 'i').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

function setText(o, key, value) { if (value === '') delete o[key]; else if (str(o[key]) !== value) o[key] = value; }

// ------------------------------------------------------------------ PowerShell (sifreleme, kayit defteri)

/** Doner: { child, run }. Betik girdisini bekler, run girdiyi verir ve ciktiyi doner. */
function startPowershell(script) {
  const exe = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // PSModulePath: PowerShell 7'den acilan programa kalan yol, Windows PowerShell'e yanlis moduller yukletir ve hicbir sifre acilmaz.
  let child, out = '', err = '', late = false;
  const blocked = e => new Error(`Windows PowerShell açılamadı (${e.code || e.message})`);
  // Sirketin kurali PowerShell'i engelliyorsa spawn olay gondermez, hata firlatir.
  try { child = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, env: { ...env, PSModulePath: undefined } }); } catch (e) { throw blocked(e); }
  const done = new Promise((resolve, reject) => {
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => reject(blocked(e)));
    child.on('close', code => (code === 0 ? resolve(out.trim()) : reject(new Error(late ? 'Windows PowerShell 30 saniyede cevap vermedi. Yeniden dene.' : err.trim().split('\n')[0] || `PowerShell ${code}`))));
  });
  done.catch(() => {});                 // onceden acilan surec kullanilmadan biterse
  child.stdin.on('error', () => {});    // acilamadiysa nedenini done soyler
  return { child, run(input) {
    const timer = setTimeout(() => { late = true; child.kill(); }, 30000);
    child.stdin.end(input);
    return done.finally(() => clearTimeout(timer));
  } };
}
const powershell = async (script, input = '') => startPowershell(script).run(input);

// Dosyadaki sifreyi yalnizca bu Windows hesabi acabilir (DPAPI). Bicim ConvertFrom-SecureString ile ayni, MCP sunucusu da oyle okur.
// Mac'te Anahtar Zinciri (mac.js). PowerShell'in acilmasi yarim saniye surer, o yuzden sifreler liste olarak tek seferde islenir.
const DPAPI = /^01000000d08c9ddf[0-9a-f]+$/i;
const utf16 = s => Buffer.from(s, 'utf16le').toString('base64');
// Sifre PowerShell'de komut parametresi ya da boru hatti ciktisi olmaz: sirket bilgisayarlarinda ikisi de kayda gecebilir.
const PS_TEXT = '[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($v))';        // $v: utf16() ile giden metin
const PS_OPEN = '[Net.NetworkCredential]::new("",(ConvertTo-SecureString $v)).Password';      // $v: sifreli deger
const PS_SEAL = '([Net.NetworkCredential]::new("",$p).SecurePassword | ConvertFrom-SecureString)';

/** Listedeki her deger icin body'yi calistirir ($v), her birinin $r cevabini doner. */
async function psEach(list, body) {
  if (!list.length) return [];
  const out = (await powershell(`$ErrorActionPreference="Stop"; foreach ($v in [Console]::In.ReadToEnd() -split "\\s+") { if ($v) { ${body}; [Console]::Out.WriteLine($r) } }`, list.join('\n'))).split(/\s+/);
  if (out.length !== list.length) throw new Error('PowerShell beklenen cevabı vermedi');
  return out;
}
const inTurn = async (list, fn) => { const out = []; for (const x of list) out.push(await fn(x)); return out; };

/** Sifreler. Windows'ta her deger ayni anda geri acilip karsilastirilir: acilamayacak bir sey duz metnin yerine gecmesin. */
const protectAll = MAC ? list => inTurn(list, mac.protect)
  : list => psEach(list.map(utf16), `$p=${PS_TEXT}; $r=$v=${PS_SEAL}; if (-not $p.Equals(${PS_OPEN})) { throw "sifre geri acilamadi" }`);
/** Acar, acilamayan null olur. */
const unprotectAll = MAC ? list => inTurn(list, e => mac.unprotect(e).catch(() => null)) : async list => {
  const mine = list.filter(e => DPAPI.test(e));
  // Ilk komut modulu yukler: yuklenemezse bu "acilamadi" sayilmasin, hata verilsin.
  const out = mine.length ? await psEach(mine, `$null=Get-Command ConvertTo-SecureString; try { $r="+" + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes(${PS_OPEN})) } catch { $r="-" }`) : [];
  const text = new Map(mine.map((e, i) => [e, out[i][0] === '+' ? Buffer.from(out[i].slice(1), 'base64').toString('utf16le') : null]));
  return list.map(e => (text.has(e) ? text.get(e) : null));
};
const cannotOpen = enc => new Error(`${enc.startsWith(mac.PREFIX) ? 'Bu şifre Mac\'te kaydedilmiş, Windows\'ta açılamaz' : 'Şifre bu Windows hesabıyla açılamadı, başka bir hesapta ya da bilgisayarda kaydedilmiş'}. Şifreyi yeniden gir.`);
const protect = async plain => (await protectAll([plain]))[0];
const unprotect = MAC ? mac.unprotect : async enc => {
  const [p] = await unprotectAll([enc]);
  if (p === null) throw cannotOpen(enc);
  return p;
};

// ------------------------------------------------------------------ SAP sifresi
// Sifreli hali ayri alandadir (passwordEnc): "password" alaninda olsaydi eski bir MCP sunucusu sifreli metni SAP'a yollar, hesap kilitlenirdi.

const hasPassword = s => !!(s && (s.password || s.passwordEnc));
const isRef = v => str(v).startsWith('env:');   // sifrenin kendisi degil, okunacagi ortam degiskeni
const isEnc = v => DPAPI.test(str(v)) || str(v).startsWith(mac.PREFIX);
/** Kaydin sifresi, biri dolu: { plain } ya da { enc }. Elle "password" alanina tasinmis sifreli metin de sifrelidir, SAP'a sifre diye gitmesin. */
const secretOf = s => (s.password && !isEnc(s.password) ? { plain: str(s.password), enc: '' } : { plain: '', enc: str(s.password || s.passwordEnc) });
/** Kayitta duz metin duran gizli alanlar: sifre ve icinde sifre gecen SAProuter adresi (/H/sunucu/S/3299/W/sifre). Sifrelisi "<alan>Enc" olur. */
const clearFields = s => (isObj(s) ? ['password', 'saprouter'].filter(k => s[k] && ['string', 'number'].includes(typeof s[k]) && (k === 'password' ? !isRef(s[k]) && !isEnc(s[k]) : /\/[WP]\/[^/]/i.test(s[k]))) : []);

/** Yeni sifre bu dosyaya sifreli mi yazilir? Dosyayi MCP sunucusu da okur, eski surumu sifreliyi acamaz ve Claude SAP'a baglanamaz olur.
 *  Bu yuzden icinde sifresiz kayit olan dosya, kullanici "Şifrele" deyip isaretletmeden cevrilmez. Yeni dosya bastan sifrelidir. */
const isSealed = root => root.sifreli === true || !Object.values(root.systems || {}).some(s => hasPassword(s) && !secretOf(s).enc);

/** Kayitta yazan sifre. Sifreli olan acilamazsa hata verir. */
const savedPassword = async s => { const { plain, enc } = secretOf(s); return enc ? unprotect(enc) : plain; };

/** Sifreyi kayda yazacak islev. Sifreleme beklettigi icin dosya acilmadan once hazirlanir. */
async function passwordWriter(plain) {
  const enc = isRef(plain) || !isSealed(readJson(P.systems)) ? '' : await protect(plain);
  return s => { if (enc) { delete s.password; s.passwordEnc = enc; } else { delete s.passwordEnc; s.password = plain; } };
}

/** Ayni hesabin (sunucu, client, kullanici) ayni sifreyle kayitli obur adlari. */
async function twinsOf(systems, name) {
  const s = systems[name];
  if (!isObj(s)) return [];
  const names = Object.keys(systems).filter(k => k !== name && isObj(systems[k]) && hostOf(systems[k].url) === hostOf(s.url) && str(systems[k].client) === str(s.client) && norm(systems[k].user) === norm(s.user));
  if (!names.length) return [];
  const all = [s, ...names.map(k => systems[k])].map(secretOf), closed = all.filter(x => x.enc);
  const opened = await unprotectAll(closed.map(x => x.enc));
  const [mine, ...rest] = all.map(x => (x.enc ? opened[closed.indexOf(x)] : x.plain));
  return mine ? names.filter((_, i) => rest[i] === mine) : [];
}

/** Duz metin duran SAP sifrelerini (eski surumden kalan, elle yazilan, baska bilgisayardan gelen) sifreler. Panelin yedekleri de
 *  cevrilir, yoksa ayni sifreler orada okunur kalirdi. asked: kullanici "Şifrele" dedi. Yoksa yalnizca isaretli dosyada calisir. */
async function sealSystems(asked) {
  if (!asked && readJson(P.systems).sifreli !== true) return;
  const clear = [];   // [dosya, kayit, alan, duz metin]
  for (const file of [P.systems, ...backups('systems')]) {
    let map;
    try { map = readJson(file).systems || {}; } catch (e) { if (file === P.systems) throw e; continue; }   // bozuk yedek kalir
    for (const [k, s] of Object.entries(map)) for (const f of clearFields(s)) clear.push([file, k, f, str(s[f])]);
  }
  const texts = [...new Set(clear.map(x => x[3]))], enc = await protectAll(texts);
  for (const file of new Set([...(asked ? [P.systems] : []), ...clear.map(x => x[0])])) {
    updateJson(file, root => {
      if (!isObj(root.systems)) return null;   // yedek bu arada silinmis
      let n = root.sifreli === true ? 0 : 1;
      root.sifreli = true;
      for (const [from, k, f, old] of clear) {
        const s = from === file && root.systems[k];
        if (clearFields(s).includes(f) && str(s[f]) === old) { delete s[f]; s[`${f}Enc`] = enc[texts.indexOf(old)]; n++; }
      }
      return n ? root : null;   // baska bir pencere bizden once cevirmis olabilir
    }, false);
  }
  if (asked) fs.rmSync(`${P.systems}.yeni`, { force: true });   // 1.5.0'in yarida kalmis kaydi, sifreler icinde duz metin
}

// ------------------------------------------------------------------ klasorler

const MARKS = ['.git', '.mcp.json', '.claude', 'CLAUDE.md', 'package.json', 'webapp', 'src'];
const SYSTEM_RX = /("SAP_SYSTEM"\s*:\s*")([^"]*)(")/g;

function dirs(p) {
  try {
    return fs.readdirSync(p, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
      .map(d => path.join(p, d.name))
      .sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'tr'));
  } catch { return []; }
}

function folderSystem(folder) {
  try {
    const m = [...fs.readFileSync(path.join(folder, '.mcp.json'), 'utf8').matchAll(SYSTEM_RX)];
    return m.length === 1 ? m[0][2].trim() : '';
  } catch { return ''; }
}

function folders() {
  const make = (group, parent, p) => ({ group, parent, name: path.basename(p), label: parent ? `${parent} / ${path.basename(p)}` : path.basename(p), path: p, system: folderSystem(p) });
  const list = [];
  for (const customer of dirs(path.join(P.root, 'musteri'))) {
    const projects = dirs(customer).filter(d => MARKS.some(m => fs.existsSync(path.join(d, m))));
    if (!projects.length) list.push(make('musteri', '', customer));
    for (const p of projects) list.push(make('musteri', path.basename(customer), p));
  }
  for (const g of ['urun', 'kisisel']) for (const d of dirs(path.join(P.root, g))) list.push(make(g, '', d));
  if (fs.existsSync(P.root)) list.push(make('ortak', '', P.root));
  for (const d of dirs(P.root)) if (!['musteri', 'urun', 'kisisel'].includes(path.basename(d).toLowerCase())) list.push(make('ortak', '', d));
  return list;
}

/** .mcp.json icinde yalnizca SAP_SYSTEM degerini degistirir. */
function setFolderSystem(folder, system) {
  const f = path.join(folder, '.mcp.json');
  const text = fs.readFileSync(f, 'utf8');
  if ([...text.matchAll(SYSTEM_RX)].length !== 1) throw new Error('.mcp.json içinde tek bir SAP_SYSTEM satırı bulunamadı');
  fs.writeFileSync(f, text.replace(SYSTEM_RX, (_, a, __, c) => a + system + c));
}

// ------------------------------------------------------------------ SAP Logon kayitlari

let logonCache = { stamp: 0, list: [] };

function logonEntries() {
  let stamp;
  try { stamp = fs.statSync(P.landscape).mtimeMs; } catch { return []; }
  if (stamp === logonCache.stamp) return logonCache.list;
  const xml = fs.readFileSync(P.landscape, 'utf8');
  const decode = s => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const attr = (tag, k) => { const m = tag.match(new RegExp(`\\s${k}="([^"]*)"`)); return m ? decode(m[1]) : ''; };
  const byId = (tag, make) => new Map([...xml.matchAll(new RegExp(`<${tag}\\s[^>]*>`, 'g'))].map(m => [attr(m[0], 'uuid'), make(m[0])]));
  // Yalnizca Mac'te gerekir: orada baglanti kayit adiyla degil tam yoluyla acilir.
  const routers = MAC ? byId('Router', t => attr(t, 'router')) : new Map();
  const ms = MAC ? byId('Messageserver', t => ({ host: attr(t, 'host'), port: attr(t, 'port') })) : new Map();
  const seen = new Set();
  const list = [...xml.matchAll(/<Service\s[^>]*>/g)].map(m => m[0])
    .map(t => ({ name: attr(t, 'name'), sid: attr(t, 'systemid'), server: attr(t, 'server'), router: !!attr(t, 'routerid'), type: attr(t, 'type'),
      ...(MAC && { routerPath: routers.get(attr(t, 'routerid')) || '', ms: ms.get(attr(t, 'msid')) || null }) }))
    .filter(e => e.type === 'SAPGUI' && e.name && e.server && !seen.has(e.name) && seen.add(e.name));
  logonCache = { stamp, list };
  return list;
}

const hostOf = url => { try { return new URL(url).hostname; } catch { return ''; } };
const serverHost = server => server.split(':')[0].toLowerCase();
const ips = new Map();

/** Sistemin SAP Logon kaydi: elle secilen > ayni sunucu > adresin cozuldugu IP. */
async function guiEntry(sys) {
  const all = logonEntries();
  if (sys.gui) return all.find(e => e.name === sys.gui) || null;
  const host = hostOf(sys.url).toLowerCase();
  if (!host) return null;
  let hits = all.filter(e => serverHost(e.server) === host);
  if (!hits.length && !net.isIP(host)) {
    if (!ips.has(host)) ips.set(host, await dns.promises.lookup(host, 4).then(r => r.address, () => ''));
    hits = all.filter(e => ips.get(host) && serverHost(e.server) === ips.get(host));
  }
  // Ayni sunucuda birden cok kayit varsa: SID'i aciklamada (ya da ayni adresli sistemin aciklamasinda) gecen, yoksa en kucuk port.
  const notes = [sys, ...Object.values(systemMap()).filter(o => isObj(o) && o.url === sys.url)].map(o => str(o.description));
  const bySid = notes.map(n => hits.find(e => e.sid && new RegExp(`\\b${e.sid}\\b`).test(n))).find(Boolean);
  return bySid || hits.sort((a, b) => (+a.server.split(':')[1] || 0) - (+b.server.split(':')[1] || 0))[0] || (MAC ? mac.guessEntry(sys.url) : null);
}

function reachable(host, port, ms = 2000) {
  return new Promise(resolve => {
    const c = net.connect({ host, port });
    const done = v => { c.destroy(); resolve(v); };
    c.setTimeout(ms, () => done(false));
    c.on('connect', () => done(true));
    c.on('error', () => done(false));
  });
}

function systemReachable(sys) {
  let u;
  try { u = new URL(sys.url); } catch { return Promise.resolve(false); }
  return reachable(u.hostname, +(u.port || (u.protocol === 'https:' ? 443 : 80)));
}

/** Hangi sistemlere su an ulasiliyor: { ad: true/false } */
async function reachability() {
  const m = systemMap();
  return Object.fromEntries(await Promise.all(Object.keys(m).filter(k => isObj(m[k])).map(async k => [k, await systemReachable(m[k])])));
}

// SAP_PANEL_SAPSHCUT yalnizca testler icin: verilirse gercek SAP GUI hic calismaz.
const sapshcut = () => (env.SAP_PANEL_SAPSHCUT ? [env.SAP_PANEL_SAPSHCUT] : ['C:\\Program Files\\SAP\\FrontEnd\\SAPgui\\sapshcut.exe', 'C:\\Program Files (x86)\\SAP\\FrontEnd\\SAPgui\\sapshcut.exe']).find(p => fs.existsSync(p));

function launch(exe, args, verbatim) {
  return new Promise((resolve, reject) => {
    const e = { ...env };
    for (const k of Object.keys(e)) if (/^(VSCODE_|ELECTRON_)/i.test(k)) delete e[k];
    const c = spawn(exe, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: !!verbatim, cwd: os.homedir(), env: e });
    c.on('error', reject);
    c.on('spawn', () => { c.unref(); resolve(); });
  });
}

/** SAP GUI'yi MCP listesindeki kullanici ve sifreyle acar. Ulasilamiyorsa giris denemez. */
async function openGui(name) {
  const key = Object.keys(systemMap()).find(k => norm(k) === norm(name));
  if (!key) return { ok: false, error: `${name} adında bir sistem yok` };
  const s = systemMap()[key];
  const vpns = vpnsOf(key);
  const entry = await guiEntry(s);
  if (!entry) return { ok: false, error: `${key} için SAP Logon kaydı bulunamadı, sistemin ayarından seç` };
  const [host, port] = entry.ms ? [entry.ms.host, entry.ms.port] : entry.server.split(':');
  // Mesaj sunucusunun portu kayitta yoksa denetlenecek bir sey yok, SAP GUI kendisi soyler.
  if (!entry.router && !(entry.ms && !+port) && !(await reachable(host, +port || 3200))) return { ok: false, unreachable: true, vpns, error: `${key} sunucusuna ulaşılamıyor, VPN bağlı olmayabilir` };
  let password;
  try { password = await savedPassword(s); } catch (e) { return { ok: false, error: `${key}: ${e.message}` }; }
  if (isRef(password)) password = str(env[password.slice(4)]);
  if (!password) return { ok: false, error: `${key} için şifre kayıtlı değil` };
  if (MAC) {
    if (entry.router && !entry.routerPath) return { ok: false, error: `${key} için SAP Logon kaydındaki SAProuter adresi okunamadı` };
    const gui = mac.sapGui();
    if (!gui) return { ok: false, error: 'SAP GUI for Java bulunamadı (Programlar / SAP Clients)' };
    const login = { client: str(s.client) || '100', user: str(s.user), language: str(s.language) || 'TR', password, insecureTls: s.insecureTls === true, name: key };
    const t = await mac.ticket(s.url, login);
    // Sifre reddedildiyse SAP GUI'ye de gonderilmez: ikinci yanlis giris olurdu.
    if (t.denied) return { ok: false, error: `${key} kullanıcı adını ya da şifreyi kabul etmedi. Hesap kilitlenmesin diye SAP GUI açılmadı, şifreyi kontrol et.` };
    if (t.ticket) {
      await mac.openShortcut(gui, mac.shortcut(entry, login, t.ticket));
      return { ok: true, name: key, entry: entry.name };
    }
    const { params, passwordSent } = mac.guiParams(entry, login);
    await mac.startGui(gui, params);
    return { ok: true, name: key, entry: entry.name, ...(!passwordSent && { note: 'Şifredeki bir işaret Mac\'te aktarılamıyor. Şifreyi panelden kopyalayıp SAP GUI\'ye yapıştır.' }) };
  }
  const exe = sapshcut();
  if (!exe) return { ok: false, error: 'SAP GUI bulunamadı' };
  const q = v => `"${v.replace(/"/g, '\\"')}"`;
  await launch(exe, [`-sysname=${q(entry.name)}`, `-client=${str(s.client) || '100'}`, `-user=${q(str(s.user))}`, `-pw=${q(password)}`, `-language=${str(s.language) || 'TR'}`, '-maxgui'], true);
  return { ok: true, name: key, entry: entry.name };
}

// ------------------------------------------------------------------ VPN

const VPN_TYPES = { forticlient: 'FortiClient', globalprotect: 'GlobalProtect', checkpoint: 'Check Point', other: 'Diğer' };

/** Sistemin VPN profilleri. withPassword: yalnizca sifresi kayitli olanlar. */
const vpnsOf = (system, withPassword) => {
  try { return Object.entries(readJson(P.vpn)).filter(([, v]) => isObj(v) && (v.sap_systems || []).some(s => norm(s) === norm(system)) && (!withPassword || v.passwordEnc)).map(([k]) => k); }
  catch { return []; }
};

/** Programin kendisi baglanabilir mi: FortiClient ya da Check Point ve sifresi kayitli. */
const canConnect = v => ['forticlient', 'checkpoint'].includes(v.type) && !!v.hasPassword && !!v.user;

const slug = s => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

let clientCache = null;
let macClients = { key: null };

/** Mac: FortiClient'in dosyasi degistikce yeniden okunur. Doner: { list, note }, note listenin neden bos oldugunu soyler. */
async function macVpnClients() {
  const file = mac.fortiFile();
  if (!file) return { list: [], note: mac.vpnApp('forticlient') ? 'FortiClient kurulu ama kayıtlı bağlantı dosyası (vpn.plist) bulunamadı. Bağlantıyı elle ekleyebilirsin.' : '' };
  let key = file; try { key += `|${fs.statSync(file).mtimeMs}`; } catch { /* okuma hatasi asagida soylenir */ }
  if (macClients.key !== key) {
    macClients = { key, result: mac.fortiProfiles(file).then(
      l => ({ list: l.map(p => ({ type: 'forticlient', tunnel: p.name, site: `${p.server}:${p.port}` })), note: l.length ? '' : `FortiClient'ın dosyasında kayıtlı bağlantı yok: ${file}` }),
      e => { macClients = { key: null }; return { list: [], note: e.message }; }) };
  }
  return macClients.result;
}

/** FortiClient ve GlobalProtect'te zaten tanimli baglantilar (Mac'te yalnizca FortiClient). */
async function vpnClients() {
  if (env.SAP_PANEL_VPN_LISTE) return JSON.parse(env.SAP_PANEL_VPN_LISTE);
  if (MAC) return (await macVpnClients()).list;
  const failed = () => { clientCache = null; return []; };
  if (!clientCache) {
    clientCache = powershell(`
$l = @()
Get-ChildItem 'HKLM:\\SOFTWARE\\Fortinet\\FortiClient\\Sslvpn\\Tunnels','HKLM:\\SOFTWARE\\Fortinet\\FortiClient\\IPSec\\Tunnels' -ErrorAction SilentlyContinue | ForEach-Object { $l += @{ type='forticlient'; tunnel=$_.PSChildName; site=[string]$_.GetValue('Server') } }
Get-ChildItem 'HKCU:\\Software\\Palo Alto Networks\\GlobalProtect\\Settings' -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '\\.' } | ForEach-Object { $l += @{ type='globalprotect'; tunnel=''; site=$_.PSChildName } }
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json @($l) -Compress)))
exit 0`).then(b => JSON.parse(Buffer.from(b, 'base64').toString('utf8') || '[]'), failed);
  }
  return clientCache;
}

/** Programda duran ama vpn.json'a girilmemis baglantilar, SAP sistemleri isimden tahmin edilir. */
async function detectedVpns(saved, systems) {
  const known = Object.values(saved).filter(isObj);
  const out = [];
  for (const c of await vpnClients()) {
    if (c.site === '127.0.0.1:10443') continue;   // deneme/forti-sunucu.js icin acilan TEST baglantisi
    if (known.some(v => v.type === c.type && (c.type === 'forticlient' ? str(v.tunnel) === c.tunnel : str(v.site) === c.site))) continue;
    const words = slug(c.tunnel || c.site).split('-');
    let name = c.tunnel ? slug(c.tunnel) : words.filter(w => !/^(vpn.*|www|com|net|org|gov|tr)$/.test(w)).join('-') || slug(c.site);
    while (saved[name] || out.some(o => o.name === name)) name += '-2';
    // Sistem adinin ilk parcasi ya da aciklamasindaki bir kelime baglanti adinda geciyorsa o VPN'e aittir.
    const own = words.filter(w => w.length > 2 && !/^(vpn.*|com|net|org|gov)$/.test(w));
    const owned = Object.keys(systems).filter(k => isObj(systems[k]) && [norm(k).split('-')[0], ...slug(systems[k].description).split('-')].some(w => own.includes(w)));
    out.push({ ...c, name, systems: owned });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const VPN_EXE = {
  forticlient: ['C:\\Program Files\\Fortinet\\FortiClient\\FortiClient.exe'],
  globalprotect: ['C:\\Program Files\\Palo Alto Networks\\GlobalProtect\\PanGPA.exe'],
  checkpoint: ['C:\\Program Files (x86)\\CheckPoint\\Endpoint Connect\\TrGUI.exe'],
};

/** VPN programinin penceresini acar. Otomatik giris vpn.js icinde. */
async function openVpn(type) {
  const exe = MAC ? mac.vpnApp(type) : (VPN_EXE[type] || []).find(p => fs.existsSync(p));
  if (!exe) return { ok: false, error: `${VPN_TYPES[type] || type} bu bilgisayarda bulunamadı` };
  if (MAC) await mac.open(exe); else await launch(exe, []);
  return { ok: true, program: VPN_TYPES[type] };
}

// ------------------------------------------------------------------ panelin gosterdigi her sey (sifreler haric)

async function state() {
  const st = { root: P.root, folders: folders(), systems: [], vpns: [], detected: [], logon: [], errors: [] };
  let root = {}, vpns = {};
  try {
    root = readJson(P.systems);
    try { await sealSystems(); root = readJson(P.systems); } catch (e) { st.errors.push(`SAP şifreleri şifrelenemedi, dosyada düz metin duruyor: ${e.message}`); }
  } catch (e) { st.errors.push(e.message); }
  try { vpns = readJson(P.vpn); } catch (e) { st.errors.push(e.message); }
  const systems = root.systems || {};
  st.sealed = isSealed(root);
  st.clear = Object.values(systems).some(s => clearFields(s).length > 0);
  st.logon = logonEntries().map(e => ({ name: e.name, server: e.server, sid: e.sid })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));

  const names = Object.keys(systems).filter(k => isObj(systems[k]));
  for (const k of names) {
    const s = systems[k];
    const auto = await guiEntry({ ...s, gui: '' });
    st.systems.push({
      name: k, url: str(s.url), host: hostOf(str(s.url)), client: str(s.client), user: str(s.user), language: str(s.language),
      insecureTls: s.insecureTls === true, readOnly: s.readOnly === true, description: str(s.description), gui: str(s.gui),
      auto: auto ? `${auto.name} (${auto.server})` : '', hasPassword: hasPassword(s), version: version(s),
      folders: st.folders.filter(f => norm(f.system) === norm(k)).map(f => f.label),
      vpns: vpnsOf(k),
    });
  }
  st.systems.sort((a, b) => a.name.localeCompare(b.name));
  for (const [k, v] of Object.entries(vpns)) {
    if (!isObj(v)) continue;
    st.vpns.push({ name: k, type: str(v.type), tunnel: str(v.tunnel), site: str(v.site), user: str(v.user), otp: str(v.otp), note: str(v.note), systems: v.sap_systems || [], hasPassword: !!v.passwordEnc, version: version(v) });
  }
  st.vpns.sort((a, b) => a.name.localeCompare(b.name));
  st.detected = await detectedVpns(vpns, systems);
  st.vpnNote = MAC && !env.SAP_PANEL_VPN_LISTE ? (await macVpnClients()).note : '';
  return st;
}

const entryOf = (kind, name) => (kind === 'sap' ? systemMap() : readJson(P.vpn))[name] || {};
const reveal = (kind, name) => savedPassword(entryOf(kind, name));

/** Girdi "acik <utf16()>" ya da "enc <sifreli deger>". Once panoyu bosaltir: olmazsa sifre kutusuna eskisi yapistirilmasin.
 *  Isaret, Windows'un sifreyi pano gecmisinde (Win+V) tutmasini ve hesabin obur cihazlarina yollamasini onler. */
const PS_COPY = `$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.Windows.Forms; $null=ConvertTo-SecureString "x" -AsPlainText -Force; $d=New-Object Windows.Forms.DataObject
  $k,$v=[Console]::In.ReadToEnd().Trim() -split " "; if (-not $v) { exit }   # kullanilmadan kapatildi
  try { [Windows.Forms.Clipboard]::Clear() } catch { "dolu"; exit }
  try { if ($k -eq "acik") { $p=${PS_TEXT} } else { $p=${PS_OPEN} } } catch { "kapali"; exit }
  $d.SetText($p); $d.SetData("ExcludeClipboardContentFromMonitorProcessing",$false,(New-Object IO.MemoryStream(,[byte[]](0,0,0,0))))
  try { [Windows.Forms.Clipboard]::SetDataObject($d,$true,10,100); "tamam" } catch { "dolu" }`;
let spare = null;   // siradaki kopyalama icin girdisini bekleyen PowerShell
/** PowerShell'in acilmasi ucte bir saniye, mesgul bilgisayarda birkac saniye surer; hazir bekleyeni 50 ms'de kopyalar.
 *  Bir kopyalama yapip biter. Bu program kapaninca girdisi kapanir, o da kendiliginden biter. */
function warmCopy() {
  if (MAC || (spare && spare.child.exitCode === null && spare.child.signalCode === null)) return;
  spare = null;
  try { spare = startPowershell(PS_COPY); } catch { return; }   // engelliyse panel yine acilir, neden kopyalarken soylenir
  for (const s of [spare.child, ...spare.child.stdio]) s.unref();   // program bunu beklemeden bitebilsin
}

let copying = Promise.resolve();
/** Sifreyi panoya koyar: a.text formda yazilan, yoksa kayitli olan. Sirayla: en son istenen panoda kalir. */
const copySecret = a => (copying = copying.catch(() => {}).then(() => copyNow(a)));
async function copyNow(a) {
  let { plain, enc } = a.text ? { plain: a.text, enc: '' } : secretOf(entryOf(a.kind, a.name));
  if (!a.text && isRef(plain)) {
    const name = plain.slice(4);
    if (!(plain = str(env[name]))) throw new Error(`${a.name} şifresi ${name} ortam değişkeninde tutuluyor, o da boş`);
  }
  if (!plain && !enc) throw new Error(`${a.name} için kayıtlı şifre yok`);
  if (MAC) return mac.copy(plain || await unprotect(enc));
  if (enc && !DPAPI.test(enc)) throw cannotOpen(enc);
  warmCopy();
  const p = spare || startPowershell(PS_COPY);
  spare = null;
  for (const s of [p.child, ...p.child.stdio]) s.ref();
  const r = await p.run(enc ? `enc ${enc}` : `acik ${utf16(plain)}`).finally(warmCopy);
  if (r === 'kapali') throw cannotOpen(enc);
  if (r !== 'tamam') throw new Error('Pano şu an başka bir program tarafından kullanılıyor. Yeniden dene.');
  return undefined;
}

// ------------------------------------------------------------------ kaydetme ve silme

const NAME_RX = /^[a-z0-9][a-z0-9_-]*$/;

function checkEntry(map, req) {
  if (!NAME_RX.test(req.name)) return { ok: false, field: 'name', error: 'Ad sadece a-z, 0-9, - ve _ içerebilir' };
  if (Object.keys(map).some(k => norm(k) === req.name && k !== req.old)) return { ok: false, field: 'name', error: `${req.name} adında bir kayıt zaten var` };
  if (req.old && !req.force && (!map[req.old] || version(map[req.old]) !== req.version)) return { ok: false, conflict: true, error: 'Bu kayıt dosyada başka bir yerden değiştirilmiş' };
  return null;
}

/** req: { old, name, version, force, syncPassword, form:{ url, client, user, password, language, insecureTls, readOnly, description, gui } }
 *  form.password bossa kayitli sifre korunur. */
async function saveSystem(req) {
  const f = req.form;
  req.name = norm(req.name);
  const bad = checkEntry(systemMap(), req);
  if (bad) return bad;
  const fail = (field, error) => ({ ok: false, field, error });
  if (!f.user) return fail('user', 'Kullanıcı boş olamaz');
  if (!f.password && !(req.old && hasPassword(systemMap()[req.old]))) return fail('password', 'Şifre boş olamaz');
  if (!/^https?:\/\//i.test(f.url) || !hostOf(f.url)) return fail('url', 'Adres http:// ya da https:// ile başlamalı');
  if (!/^\d{3}$/.test(f.client)) return fail('client', 'Client 3 haneli olmalı');

  const all = systemMap();
  const twins = req.syncPassword && f.password && isObj(all[req.old]) ? await twinsOf(all, req.old) : [];
  const write = f.password ? await passwordWriter(f.password) : null;
  let late = null;
  updateJson(P.systems, root => {
    if (isSealed(root)) root.sifreli = true;
    root.systems = root.systems || {};
    if ((late = checkEntry(root.systems, req))) return null;   // sifrelenirken baska bir pencere yazmis
    if (req.old && req.old !== req.name) {
      root.systems = renameKey(root.systems, req.old, req.name);
      if (root.defaultSystem === req.old) root.defaultSystem = req.name;
    }
    const s = isObj(root.systems[req.name]) ? root.systems[req.name] : (root.systems[req.name] = {});
    for (const k of ['url', 'client', 'user']) setText(s, k, f[k]);
    if (write) write(s);
    setText(s, 'language', f.language.toUpperCase());
    for (const k of ['insecureTls', 'readOnly']) if (s[k] !== !!f[k]) s[k] = !!f[k];
    setText(s, 'description', f.description);
    setText(s, 'gui', f.gui);
    for (const k of twins) if (isObj(root.systems[k])) write(root.systems[k]);
    return root;
  });
  if (late) return late;
  if (req.old && req.old !== req.name) relink(req.old, req.name);
  return { ok: true, name: req.name, also: twins };
}

/** Sistem adi degisince ya da silinince klasorlerdeki ve VPN'lerdeki baglantilari duzeltir. */
function relink(from, to) {
  if (to) for (const d of folders().filter(d => norm(d.system) === norm(from))) setFolderSystem(d.path, to);
  if (vpnsOf(from).length) {
    updateJson(P.vpn, root => {
      for (const v of Object.values(root)) if (isObj(v) && Array.isArray(v.sap_systems)) v.sap_systems = v.sap_systems.map(s => (norm(s) === norm(from) ? to : s)).filter(Boolean);
      return root;
    });
  }
}

function deleteSystem(name) {
  updateJson(P.systems, root => {
    delete root.systems[name];
    if (root.defaultSystem === name) delete root.defaultSystem;
    return root;
  });
  relink(name, null);
  return { ok: true };
}

/** req.form: { type, tunnel, site, user, password, otp, systems[], note } */
async function saveVpn(req) {
  const f = req.form;
  req.name = norm(req.name);
  const bad = checkEntry(readJson(P.vpn), req);
  if (bad) return bad;
  const enc = f.password ? await protect(f.password) : '';
  let late = null;
  updateJson(P.vpn, root => {
    if ((late = checkEntry(root, req))) return null;
    if (req.old && req.old !== req.name) root = renameKey(root, req.old, req.name);
    const v = isObj(root[req.name]) ? root[req.name] : (root[req.name] = {});
    for (const k of ['type', 'tunnel', 'site', 'user']) setText(v, k, f[k]);
    if (enc) { delete v.password; v.passwordEnc = enc; }
    setText(v, 'otp', f.otp);
    if (JSON.stringify(v.sap_systems || []) !== JSON.stringify(f.systems)) v.sap_systems = f.systems;
    setText(v, 'note', f.note);
    return root;
  });
  return late || { ok: true, name: req.name };
}

function deleteVpn(name) {
  updateJson(P.vpn, root => { delete root[name]; return root; });
  return { ok: true };
}

/** Panelin cagirabildigi isler. VS Code'a ozel olanlar eklenti.js icinde. */
async function handle(cmd, a) {
  switch (cmd) {
    case 'state': return state();
    case 'reach': return reachability();
    case 'reveal': return reveal(a.kind, a.name);
    case 'twins': return twinsOf(systemMap(), a.name);
    case 'seal': await sealSystems(true); return true;
    case 'gui': return openGui(a.name);
    case 'vpn': return openVpn(a.type);
    case 'folderSystem': setFolderSystem(a.path, a.system); return true;
    case 'saveSystem': return saveSystem(a);
    case 'deleteSystem': return deleteSystem(a.name);
    case 'saveVpn': return saveVpn(a);
    case 'deleteVpn': return deleteVpn(a.name);
    default: throw new Error(`Bilinmeyen istek: ${cmd}`);
  }
}

module.exports = {
  P, handle, state, folders, powershell, setFolderSystem, reachability, systemReachable, systemMap, guiEntry, openGui, openVpn, vpnsOf, hasPassword, reveal, copySecret, warmCopy,
  saveSystem, deleteSystem, saveVpn, deleteVpn, protect, protectAll, unprotect, updateJson, readJson, fold, slug, norm, canConnect, VPN_TYPES,
};
