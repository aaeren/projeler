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
  try { v = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { throw new Error(`${path.basename(file)} okunamadı: ${e.message}`); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${path.basename(file)} beklenen biçimde değil`);
  return v;
}

/** Bu programin aldigi yedekler, en yenisi once. */
function backups(prefix) {
  const mine = new RegExp(`^${prefix}-\\d{8}-\\d{6}-\\d{3}\\.json$`);
  return fs.existsSync(P.backup) ? fs.readdirSync(P.backup).filter(f => mine.test(f)).sort().reverse().map(f => path.join(P.backup, f)) : [];
}

/** Dosyayi yeniden okur, degisikligi uygular, eskisini yedekler, tek hamlede yazar. */
function updateJson(file, change, backup = true) {
  const root = change(readJson(file));
  // Dosyalarda sifre var: Mac'te yalnizca bu kullanici okuyabilsin (Windows'ta klasor izinleri zaten boyle, mode etkisiz).
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.yeni`;
  fs.writeFileSync(tmp, JSON.stringify(root, null, 2), { mode: 0o600 });
  if (backup && fs.existsSync(file)) {
    const prefix = path.basename(file, '.json');
    const d = new Date(), p = (n, l = 2) => String(n).padStart(l, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
    fs.mkdirSync(P.backup, { recursive: true, mode: 0o700 });
    const copy = path.join(P.backup, `${prefix}-${stamp}.json`);
    fs.copyFileSync(file, copy);
    if (MAC) fs.chmodSync(copy, 0o600);
    backups(prefix).slice(10).forEach(f => fs.unlinkSync(f));   // son 10 tanesi kalir
  }
  fs.renameSync(tmp, file);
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

function powershell(script, input = '') {
  return new Promise((resolve, reject) => {
    const exe = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const c = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    let out = '', err = '';
    c.stdout.on('data', d => { out += d; });
    c.stderr.on('data', d => { err += d; });
    c.on('error', reject);
    c.on('close', code => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim().split('\n')[0] || `PowerShell ${code}`))));
    c.stdin.end(input);
  });
}

// VPN sifresi yalnizca bu Windows hesabinin acabilecegi bicimde saklanir (DPAPI).
// Bicim ConvertFrom-SecureString ile ayni: baglanma betikleri ConvertTo-SecureString ile okur. Mac'te Anahtar Zinciri (mac.js).
const dpapiProtect = plain => powershell(
  '$ErrorActionPreference="Stop"; $p=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())); ConvertTo-SecureString $p -AsPlainText -Force | ConvertFrom-SecureString',
  Buffer.from(plain, 'utf16le').toString('base64'));
const dpapiUnprotect = async enc => Buffer.from(await powershell(
  '$ErrorActionPreference="Stop"; $s=ConvertTo-SecureString ([Console]::In.ReadToEnd().Trim()); [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes((New-Object Net.NetworkCredential("",$s)).Password))',
  enc), 'base64').toString('utf16le');
const protect = MAC ? mac.protect : dpapiProtect;
const unprotect = MAC ? mac.unprotect : async enc => {
  if (enc.startsWith(mac.PREFIX)) throw new Error('Bu şifre Mac\'te kaydedilmiş, Windows\'ta açılamaz. Şifreyi yeniden gir.');
  return dpapiUnprotect(enc);
};

// ------------------------------------------------------------------ SAP sifresi
// Windows'ta systems.json icinde duz metindir, cunku MCP sunucusu da oradan okur. Mac'te VPN sifresi gibi sifreli durur, ama ayri alanda
// (passwordEnc): "password" alaninda olsaydi eski bir MCP sunucusu sifreli metni SAP'a yollar, hesap kilitlenirdi.

const hasPassword = s => !!(s && (s.password || s.passwordEnc));
const isRef = v => str(v).startsWith('env:');   // sifrenin kendisi degil, okunacagi ortam degiskeni

/** Kayitta yazan sifre. Sifreli olan acilamazsa hata verir. */
const savedPassword = async s => (s.password ? str(s.password) : s.passwordEnc ? unprotect(str(s.passwordEnc)) : '');

/** Sifreyi kayda yazacak islev. Sifreleme beklettigi icin dosya acilmadan once hazirlanir. */
async function passwordWriter(plain) {
  const enc = MAC && !isRef(plain) ? await protect(plain) : '';
  return s => { if (enc) { delete s.password; s.passwordEnc = enc; } else { delete s.passwordEnc; s.password = plain; } };
}

/** Ayni hesabin (sunucu, client, kullanici) ayni sifreyle kayitli obur adlari. */
async function twinsOf(systems, name) {
  const s = systems[name], pass = x => savedPassword(x).catch(() => null), out = [];
  const others = Object.keys(systems).filter(k => k !== name && isObj(systems[k]) && hostOf(systems[k].url) === hostOf(s.url) && str(systems[k].client) === str(s.client) && norm(systems[k].user) === norm(s.user));
  const mine = others.length ? await pass(s) : null;
  if (mine !== null) for (const k of others) if (await pass(systems[k]) === mine) out.push(k);
  return out;
}

/** Mac'te duz metin yazilmis SAP sifrelerini (elle, eski surumle ya da baska bilgisayardan) sifreler. Panelin yedekleri de cevrilir,
 *  yoksa ayni sifreler orada okunur kalirdi. */
async function sealSystems() {
  if (!MAC) return;
  for (const file of [P.systems, ...backups('systems')]) {
    let map;
    try { map = readJson(file).systems; } catch { continue; }   // bozuk dosyayi state() bildirir
    const plain = [];
    for (const [k, s] of Object.entries(map || {})) if (isObj(s) && s.password && !isRef(s.password)) plain.push([k, s.password, await passwordWriter(str(s.password))]);
    if (plain.length) updateJson(file, root => { for (const [k, old, write] of plain) if (isObj(root.systems[k]) && root.systems[k].password === old) write(root.systems[k]); return root; }, false);
  }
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

const vpnsOf = system => {
  try { return Object.entries(readJson(P.vpn)).filter(([, v]) => isObj(v) && (v.sap_systems || []).some(s => norm(s) === norm(system))).map(([k]) => k); }
  catch { return []; }
};

/** Programin kendisi baglanabilir mi: FortiClient ya da Check Point ve sifresi kayitli. */
const canConnect = v => ['forticlient', 'checkpoint'].includes(v.type) && !!v.hasPassword && !!v.user;

const slug = s => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

let clientCache = null;

/** FortiClient ve GlobalProtect'te zaten tanimli baglantilar (Mac'te yalnizca FortiClient). */
async function vpnClients() {
  if (env.SAP_PANEL_VPN_LISTE) return JSON.parse(env.SAP_PANEL_VPN_LISTE);
  const failed = () => { clientCache = null; return []; };
  if (!clientCache && MAC) clientCache = mac.fortiProfiles().then(l => l.map(p => ({ type: 'forticlient', tunnel: p.name, site: `${p.server}:${p.port}` })), failed);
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
  let systems = {}, vpns = {};
  try { await sealSystems(); } catch (e) { st.errors.push(`SAP şifreleri şifrelenemedi, dosyada düz metin duruyor: ${e.message}`); }
  try { systems = systemMap(); } catch (e) { st.errors.push(e.message); }
  try { vpns = readJson(P.vpn); } catch (e) { st.errors.push(e.message); }
  st.logon = logonEntries().map(e => ({ name: e.name, server: e.server, sid: e.sid })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));

  const names = Object.keys(systems).filter(k => isObj(systems[k]));
  for (const k of names) {
    const s = systems[k];
    const auto = await guiEntry({ ...s, gui: '' });
    st.systems.push({
      name: k, url: str(s.url), host: hostOf(str(s.url)), client: str(s.client), user: str(s.user), language: str(s.language),
      insecureTls: s.insecureTls === true, readOnly: s.readOnly === true, description: str(s.description), gui: str(s.gui),
      auto: auto ? `${auto.name} (${auto.server})` : '', hasPassword: hasPassword(s), version: version(s),
      same: await twinsOf(systems, k),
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
  return st;
}

async function reveal(kind, name) {
  if (kind === 'sap') return savedPassword(systemMap()[name] || {});
  const enc = (readJson(P.vpn)[name] || {}).passwordEnc;
  return enc ? unprotect(enc) : '';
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
  updateJson(P.systems, root => {
    root.systems = root.systems || {};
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
  updateJson(P.vpn, root => {
    if (req.old && req.old !== req.name) root = renameKey(root, req.old, req.name);
    const v = isObj(root[req.name]) ? root[req.name] : (root[req.name] = {});
    for (const k of ['type', 'tunnel', 'site', 'user']) setText(v, k, f[k]);
    if (enc) v.passwordEnc = enc;
    setText(v, 'otp', f.otp);
    if (JSON.stringify(v.sap_systems || []) !== JSON.stringify(f.systems)) v.sap_systems = f.systems;
    setText(v, 'note', f.note);
    return root;
  });
  return { ok: true, name: req.name };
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
  P, handle, state, folders, powershell, setFolderSystem, reachability, systemReachable, systemMap, guiEntry, openGui, openVpn, vpnsOf, reveal,
  saveSystem, deleteSystem, saveVpn, deleteVpn, protect, unprotect, updateJson, readJson, fold, slug, norm, canConnect, VPN_TYPES,
};
