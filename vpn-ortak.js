// VPN surucularinin (forti.js, checkpoint.js) ortak parcalari: deneme kaydi, tek baglanti kilidi, kod okuma, pencere surucusu.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const c = require('./cekirdek.js');
const mac = require('./mac.js');

const DIR = process.env.PROJELER_VPN_DIR || (mac.MAC ? mac.dataDir() : path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Projeler'));
const STATE = path.join(DIR, 'vpn-durum.json');   // { certs: { sunucu: {...} }, attempts: { "sunucu|kullanici": {...} } }
const RUN = path.join(DIR, 'vpn-calisan.json');   // su an baglanan surec, iki baglanti ayni anda baslamasin diye
const CODE = path.join(DIR, 'vpn-kod.json');      // "node sap.js vpn-kod" ile verilen kod

const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
function write(f, v) { fs.mkdirSync(DIR, { recursive: true }); const tmp = `${f}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(v, null, 2)); fs.renameSync(tmp, f); }
function update(change) {
  // Bozuk dosya "hic deneme yok" sayilmasin: okunamiyorsa hata verir, baglanti baslamaz.
  const s = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
  s.certs = s.certs || {}; s.attempts = s.attempts || {};
  const r = change(s);
  write(STATE, s);
  return r;
}

const list = v => [].concat(v || []);

/** Baglanti disindaki sebeplerle vazgecme. reason panelin ne soracagini belirler. */
class Stop extends Error { constructor(reason, message, more) { super(message); this.reason = reason; Object.assign(this, more); } }

/** Pencereyi kullanan surucu: Windows'ta PowerShell (.ps1), Mac'te osascript (.jxa). Satir satir JSON konusur. label: hata metinlerindeki program adi. */
class Driver {
  constructor(script, label) {
    this.label = label;
    const env = { ...process.env };
    // FortiClient da bir Electron programi: VS Code'un degiskenleri kalirsa pencere yerine node gibi acilir.
    // PSModulePath: PowerShell 7'den kalan yol, Windows PowerShell'e yanlis moduller yukletir.
    for (const k of Object.keys(env)) if (/^(VSCODE_|ELECTRON_|NODE_OPTIONS|PSModulePath)/i.test(k)) delete env[k];
    const file = path.join(__dirname, script);
    this.p = script.endsWith('.jxa') ? spawn('/usr/bin/osascript', ['-l', 'JavaScript', file], { env })
      : spawn(path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, env });
    this.queue = [];
    this.err = '';
    let buf = '';
    this.p.stdout.on('data', d => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        const w = line && this.queue.shift();
        if (!w) continue;
        let r; try { r = JSON.parse(line); } catch { r = { ok: false, error: `${label} sürücüsü anlaşılmayan cevap verdi` }; }
        if (r.ok || r.ready) w.ok(r.result); else w.fail(new Error(r.error));
      }
    });
    this.p.stderr.on('data', d => { this.err += d; });
    this.p.stdin.on('error', () => {});
    const end = () => { this.dead = true; for (const w of this.queue.splice(0)) w.fail(new Error(`${label} sürücüsü durdu. ${this.err.trim().split('\n')[0]}`)); };
    this.p.on('error', end); this.p.on('close', end);
    this.ready = this.wait(30000);
    this.ready.catch(() => {});
  }
  wait(ms) {
    return new Promise((ok, fail) => {
      const t = setTimeout(() => { this.close(); fail(new Error(`${this.label} sürücüsü cevap vermedi`)); }, ms);
      this.queue.push({ ok: v => { clearTimeout(t); ok(v); }, fail: e => { clearTimeout(t); fail(e); } });
    });
  }
  async send(cmd, args) {
    await this.ready;
    if (this.dead) throw new Error(`${this.label} sürücüsü durdu`);
    const r = this.wait(25000);
    this.p.stdin.write(`${JSON.stringify({ cmd, ...args }).replace(/[^\x20-\x7e]/g, x => `\\u${x.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`);
    return r;
  }
  close() { try { this.p.stdin.end(); } catch { /* zaten kapali */ } setTimeout(() => { if (!this.dead) this.p.kill(); }, 1500).unref(); }
}

const attemptKey = (server, user) => `${server}|${user}`.toLowerCase();
const secretId = enc => crypto.createHash('sha256').update(enc).digest('hex').slice(0, 16);

function profile(name, type) {
  const all = c.readJson(c.P.vpn);
  const key = Object.keys(all).find(k => c.norm(k) === c.norm(name));
  if (!key) throw new Stop('profile', `${name} için VPN bilgisi girilmemiş`);
  const v = all[key];
  if (v.type !== type) throw new Stop('type', `${key} ${c.VPN_TYPES[type]} bağlantısı değil`);
  if (type === 'forticlient' && !v.tunnel) throw new Stop('profile', `${key} için FortiClient'taki bağlantı adı boş`);
  if (type === 'checkpoint' && !v.site) throw new Stop('profile', `${key} için sunucu adresi boş`);
  if (!v.user || !v.passwordEnc) throw new Stop('profile', `${key} için kullanıcı ve şifre kayıtlı değil`);
  return { ...v, name: key };
}

function lock(name) {
  fs.mkdirSync(DIR, { recursive: true });
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(RUN, JSON.stringify({ pid: process.pid, name }), { flag: 'wx' }); fs.rmSync(CODE, { force: true }); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const r = read(RUN);
    if (r.pid && alive(r.pid)) throw new Stop('busy', `Şu an ${r.name} için bağlantı sürüyor`);
    fs.rmSync(RUN, { force: true });   // yarida kalmis
  }
  throw new Stop('busy', 'Başka bir bağlantı sürüyor');
}
const connecting = pid => read(RUN).pid === pid;
const unlock = () => { if (read(RUN).pid === process.pid) fs.rmSync(RUN, { force: true }); fs.rmSync(CODE, { force: true }); };

/** SMS ya da maildeki kod. Once "Token code: 123456" gibi adi yazan sayi, yoksa metindeki tek 4-8 haneli sayi. Emin degilse ''. */
function smsCode(text) {
  const s = c.fold(text), word = '(?:kod[a-z]*|(?:auth)?code|token|otp|pin|passcode|parola[a-z]*|sifre[a-z]*)';
  if (!new RegExp(`\\b${word}\\b`).test(s)) return '';
  const named = [...s.matchAll(new RegExp(`\\b${word}\\b[^0-9]{0,12}?\\b(\\d{4,8})\\b`, 'g'))].map(m => m[1]);
  const all = named.length ? named : [...s.matchAll(/(?<![\d.,:/-])\b(\d{4,8})\b(?![.,:/-]\d)/g)].map(m => m[1]);
  return new Set(all).size === 1 ? all[0] : '';
}

/** Bilinen gonderenin mesajinda kod kelimesi olmayabilir: metindeki tek 4-8 haneli sayi yeter. */
function onlyNumber(text) { const all = new Set([...String(text || '').matchAll(/(?<![\d.,:/-])\b(\d{4,8})\b(?![.,:/-]\d)/g)].map(m => m[1])); return all.size === 1 ? [...all][0] : ''; }

/** Connect'ten sonra gelen SMS ve mailler arasindan VPN kodu. Gonderen biliniyorsa yalnizca o kabul edilir;
 *  bilinmiyorsa metin acikca giris kodu olmali (kampanya kodu degil) ve tek gonderenden gelmeli. */
const LOGIN = /authcode|token ?code|authentication|verification|one[- ]time|passcode|\botp\b|\bvpn\b|dogrulama|tek kullanimlik/;
function pickCode(messages, sender) {
  const same = m => c.fold(m.sender).trim() === c.fold(sender).trim();
  const hits = messages.map(m => ({ sender: m.sender, code: smsCode(m.text) || (sender && same(m) ? onlyNumber(m.text) : ''), login: LOGIN.test(c.fold(m.text)) })).filter(m => m.code && (sender ? same(m) : m.login));
  return sender ? hits[0] || null : new Set(hits.map(h => h.sender)).size === 1 ? hits[0] : null;
}
/** Kodun gelebilecegi yerler. otp bos ise ikisine de bakilir. */
async function messages(d, v, base) {
  const get = (cmd, args) => d.send(cmd, args).then(list, () => []);   // okunamazsa kod elle girilir
  return [...(['', 'sms'].includes(v.otp || '') ? await get('sms', { after: base.after }) : []), ...(['', 'mail'].includes(v.otp || '') ? await get('mail', { skip: base.mails, after: base.since }) : [])];
}

/** Klasik Outlook'un durumu: 'hazir', 'aciliyor', 'kapali', 'yok', 'mac' (orada mail okunmuyor). start: kapaliysa simge durumunda acar. */
const outlookState = (d, start) => d.send('outlook', { start }).then(r => typeof r === 'string' ? r : 'yok', () => 'yok');
/** Kod e-postayla gelecekse Outlook acik olmali: kapaliysa acar ve okunabilir olmasini en cok ms bekler.
 *  Acilamazsa baglanma yine surer, kod elle girilir. Donen: mailler okunabiliyor mu. */
async function outlook(d, ms, step) {
  let r = await outlookState(d, true);
  if (r === 'aciliyor') step('Outlook açılıyor, kod e-postayla gelecek');
  for (const t0 = Date.now(); r === 'aciliyor' && Date.now() - t0 < ms;) { await sleep(1000); r = await outlookState(d, false); }
  if (r === 'mac') step('Kod e-postayla gelecek. Bildirimi ekranda görünürse kendiliğinden okunur, yoksa elle gir');
  else if (r !== 'hazir') step(`${r === 'yok' ? 'Klasik Outlook bulunamadı' : 'Outlook zamanında açılmadı'}, e-postadaki kodu elle girmen gerekebilir`);
  return r === 'hazir';
}
const fileTime = ms => String((BigInt(ms) + 11644473600000n) * 10000n);

const goodCode = v => /^[\x21-\x7e]{3,16}$/.test(v);

/** Baska bir surecten (telefon, komut satiri) bekleyen baglantiya kod verir. */
function giveCode(name, code) {
  const r = read(RUN);
  if (!r.pid || !alive(r.pid) || !r.waiting || c.norm(r.name) !== c.norm(name)) return { ok: false, error: `${name} için kod bekleyen bir bağlantı yok` };
  if (!goodCode(code)) return { ok: false, error: 'Kod bu biçimde olamaz' };
  write(CODE, { code });
  return { ok: true };
}

async function reach(systems, ms) {
  const map = c.systemMap(), mine = (systems || []).filter(s => map[s]);
  for (const t0 = Date.now(); mine.length;) {
    const on = [];
    for (const s of mine) if (await c.systemReachable(map[s])) on.push(s);
    if (on.length === mine.length || Date.now() - t0 > ms) return { on, off: mine.filter(s => !on.includes(s)) };
    await sleep(1000);
  }
  return { on: [], off: [] };
}

/** Giris tuttuktan sonra: kod hangi numaradan geldiyse bir dahaki sefere yalnizca ondan kabul edilir. */
async function learnSender(d, v, base, key, code) {
  const from = (await messages(d, v, base)).find(m => smsCode(m.text) === code || onlyNumber(m.text) === code);
  if (from) update(s => { s.senders = { ...s.senders, [key]: from.sender }; });
}

const lockedText = last => `Bu şifreyle son deneme başarısız oldu (${new Date(last.at).toLocaleString('tr-TR')}): ${last.message}. Hesap kilitlenmesin diye kendiliğinden yeniden denenmiyor.`;

module.exports = { DIR, RUN, CODE, sleep, read, write, update, list, Stop, Driver, attemptKey, secretId, profile, lock, unlock, connecting, smsCode, pickCode, messages, outlookState, outlook, fileTime, goodCode, giveCode, reach, learnSender, lockedText };
