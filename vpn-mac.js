// FortiClient'in Mac surucusu: forti.js'e Windows'taki forti.ps1 ile ayni komutlari sunar.
// Pencereyi forti.jxa okur ve kullanir. Pencereden okunmayan her sey burada: macOS izinleri, profil dosyasi, baglanti durumu,
// sunucu sertifikasi ve telefona gelen kod.
'use strict';
const net = require('net');
const os = require('os');
const path = require('path');
const tls = require('tls');
const mac = require('./mac.js');
const o = require('./vpn-ortak.js');

const T = { permission: 180000, name: 15000, start: 10000, ...JSON.parse(process.env.PROJELER_VPN_SURE || '{}') };

class FortiMac {
  constructor() { this.tunnel = ''; this.failed = ''; this.view = {}; this.opened = 0; this.notes = new Notes(); this.start(); }
  start() { this.win = new o.Driver('forti.jxa', 'FortiClient'); }
  get dead() { return this.win.dead; }
  close() { this.win.close(); }
  send(cmd, args = {}) { return own[cmd] ? own[cmd](this, args) : this.win.send(cmd, args); }

  /** macOS'un izinleri. Pencereyi okuma izni yoksa ister ve verilmesini bekler; step yoksa (baglanti kesilirken) beklemeden vazgecer. */
  async prepare(step) {
    let t = await this.win.send('trust', { ask: true });
    if (!t.trusted) {
      const who = t.who || path.basename((await mac.run('/bin/ps', ['-o', 'comm=', '-p', String(t.pid)])).out.trim()) || 'osascript';
      const how = `Sistem Ayarları > Gizlilik ve Güvenlik > Erişilebilirlik listesinde "${who}" anahtarını aç`;
      if (step) step(`macOS izin istiyor. ${how}, bağlantı kendiliğinden sürer`);
      for (const t0 = Date.now(); !t.trusted;) {
        if (!step || Date.now() - t0 > T.permission) throw new o.Stop('permission', `Panelin FortiClient penceresini kullanmasına macOS izin vermiyor. ${how}, sonra yeniden dene.`);
        await o.sleep(1500);
        this.win.close(); this.start();   // calisan surec yeni verilen izni gormeyebilir
        t = await this.win.send('trust');
      }
    }
    // Bu ikisi eksikken Connect sunucuya hic gitmeden duser.
    const ext = [...(await mac.run('/usr/bin/systemextensionsctl', ['list'])).out.matchAll(/com\.fortinet\.[^\n]*\[([^\]]+)\]/g)].map(m => m[1]);
    if (ext.length && !ext.includes('activated enabled')) throw new o.Stop('permission', 'macOS, FortiClient\'ın ağ uzantısına henüz izin vermemiş. Sistem Ayarları > Genel > Giriş Öğeleri ve Uzantılar > Ağ Uzantıları\'nda FortiTray\'i aç, sonra yeniden bağlan. Şifre gönderilmedi.');
    if (!/com\.fortinet\.forticlient/.test(await services())) throw new o.Stop('permission', 'Bu Mac\'te FortiClient ile henüz hiç bağlanılmamış. İlk bağlantıyı FortiClient\'tan elle yap ve macOS\'un sorduğu izinleri ver, sonrakileri panel yapar. Şifre gönderilmedi.');
  }
}

const services = async () => (await mac.run('/usr/sbin/scutil', ['--nc', 'list'])).out;
const raw = name => Buffer.from(name, 'utf8').toString('latin1');   // forti.js adi Windows gunlugundeki gibi bekler
const upLine = name => ({ id: 1, text: `vpnstate=connected vpntunnel="${raw(name)}"` });
const known = name => (name && name !== '?' ? name : '');

/** Pencerede yapilmayan komutlar. d: FortiMac */
const own = {
  async tunnel(d, { name }) {
    const p = (await mac.fortiProfiles()).find(x => x.name === name);
    if (p && p.sso) throw new o.Stop('type', `"${name}" tarayıcıdan (SSO) giriş yapıyor, panel bu bağlantıya kendiliğinden giremez`);
    if (p && p.type) throw new o.Stop('type', `"${name}" bir IPsec bağlantısı, otomatik giriş yalnızca SSL VPN'de var`);
    return { found: !!p, server: p ? `${p.server}:${p.port}` : '' };
  },
  up: async () => /\(Connected\)[^\n]*com\.fortinet\.forticlient/.test(await services()),
  /** Bagli olan baglantinin adini yalnizca pencere gosterir. */
  async last(d) {
    for (const t0 = Date.now(); Date.now() - t0 < T.name; await o.sleep(300)) {
      await own.open(d);
      const name = known((await own.read(d)).Connected);
      if (name) return [upLine(name)];
    }
    return [];
  },
  async open(d) {
    if (await d.win.send('window')) return false;
    // Acilirken yeniden acma istegi gonderilmez: program her istekte penceresini bastan kuruyor.
    if (Date.now() - d.opened < T.start) return false;
    d.opened = Date.now();
    const app = mac.vpnApp('forticlient');
    if (!app) throw new o.Stop('profile', 'FortiClient bu Mac\'te bulunamadı');
    await mac.open('-g', app);
    return true;
  },
  close: d => { d.opened = 0; return d.win.send('close'); },
  async read(d) {
    d.view = await d.win.send('read');
    if (d.tunnel) await d.notes.look(d.win);   // bildirim ekranda birkac saniye kalir, kod sorusundan once de gelebilir
    if (d.tunnel && d.view.Notice) d.failed = d.view.Notice;
    return d.view;
  },
  async connect(d, q) {
    if (await own.up()) throw new Error('Ekrandaki bilgiler beklenenle ayni degil');
    d.tunnel = q.tunnel;
    return d.win.send('connect', q);
  },
  async mark(d) { await d.notes.reset(d.win); return { log: 0, alert: 0 }; },
  /** Connect'ten sonraki sonuc: macOS'un baglanti durumu ya da FortiClient'in hata kutusu. */
  async events(d) {
    if (await own.up()) return { log: [upLine(known(d.view.Connected) || d.tunnel)], alert: [] };
    // Kutu kapaninca giris ekrani geri gelir; gelmediyse deneme hala suruyordur.
    if (d.failed && (d.view.Login || !d.view.Open)) return { log: [{ id: 1, text: `connection failed vpntunnel="${raw(d.tunnel)}"` }], alert: [{ id: 1, text: d.failed }] };
    return { log: [], alert: [] };
  },
  probe: (d, a) => probe(a),
  sms: async (d, q) => d.notes.with(await sms(q)),
  mail: async d => d.notes.with([]),
  mailmark: async () => [],
  outlook: async () => 'mac',
};

/** Giris yapmadan yalnizca TLS kurup sunucunun sertifikasini okur. Eski sunucular icin eski surumler de acik. */
function probe({ host, port }) {
  return new Promise((resolve, reject) => {
    let reached = false;
    const s = tls.connect({ host, port, ...(!net.isIP(host) && { servername: host }), rejectUnauthorized: false, minVersion: 'TLSv1', ciphers: 'DEFAULT@SECLEVEL=0', timeout: 8000 });
    s.on('connect', () => { reached = true; });
    s.on('secureConnect', () => {
      const c = s.getPeerCertificate(), valid = s.authorized;
      s.destroy();
      if (!c || !c.fingerprint256) { reject(new Error('sunucu sertifika göstermedi')); return; }
      resolve({ print: c.fingerprint256.replace(/:/g, '').toLowerCase(), valid, subject: (c.subject && c.subject.CN) || '', until: new Date(c.valid_to).toISOString().slice(0, 10) });
    });
    s.on('timeout', () => s.destroy(new Error('sunucu cevap vermedi')));
    s.on('error', e => reject(new Error(reached ? e.message : 'ULASILAMADI')));
  });
}

// ------------------------------------------------------------------ telefona gelen kod
// iPhone'a gelen SMS, "Metin Mesaji Iletme" acikken Mac'te de gorunur. Iki yerden okunur:
//  - ekranda beliren bildirim: ek izin istemez. iPhone Yansitma'nin ve Mail'in bildirimleri de boyle okunur.
//  - Mesajlar programinin veritabani: yalnizca panele "Tam Disk Erisimi" verildiyse. Bildirimler kapaliyken de calisir.
// Ikisi de yoksa kod elle girilir.

const number = s => (/^[+\d\s().-]{5,}$/.test(s) ? s.replace(/[^+\d]/g, '') : s);   // bildirimde "+90 555 ..." diye bosluklu yazar

/** Baglanirken ekranda gorulen bildirimler. reset'ten once duranlar sayilmaz. */
class Notes {
  constructor() { this.old = new Set(); this.seen = new Map(); }
  async list(win) { return (await win.send('banners').catch(() => [])).map(b => ({ sender: number(b.title.trim()), text: b.text })); }
  async reset(win) { this.old = new Set((await this.list(win)).map(m => JSON.stringify(m))); this.seen.clear(); }
  async look(win) { for (const m of await this.list(win)) { const k = JSON.stringify(m); if (!this.old.has(k)) this.seen.set(k, m); } }
  /** Veritabanindan okunan mesajlara, onlarda olmayan bildirimleri ekler. */
  with(messages) {
    const flat = s => s.replace(/\s+/g, ' ').trim().slice(0, 40);
    return [...messages, ...[...this.seen.values()].filter(n => !messages.some(m => flat(m.text) && flat(n.text).includes(flat(m.text))))];
  }
}

let asked = false;
/** Yalnizca gelen kodu okuyan surucu (Check Point icin, orada pencere surucusu yok). Izin zorunlu degil: yalnizca kod gelecekse ve bir kez istenir. */
class Messages {
  constructor(otp) {
    if (otp === 'app') return;   // kod telefondaki uygulamada: okunacak bir sey yok, izin de istenmez
    this.win = new o.Driver('forti.jxa', 'Mesaj');
    this.notes = new Notes();
    const ask = !asked && ['sms', 'mail'].includes(otp);
    if (ask) asked = true;
    this.started = this.win.send('trust', { ask }).then(() => this.notes.reset(this.win)).catch(() => {});   // izin yoksa kod elle girilir
  }
  async send(cmd, q) {
    if (cmd === 'outlook') return 'mac';
    await this.started;
    if (cmd !== 'sms' && cmd !== 'mail') return [];
    await this.notes.look(this.win);
    return this.notes.with(cmd === 'sms' ? await sms(q) : []);
  }
  close() { if (this.win) this.win.close(); }
}

/** attributedBody alanindaki metin: "NSString"den sonra + isareti, uzunluk (0x81: 2 bayt, 0x82: 4 bayt) ve UTF-8 yazi. */
function bodyText(b) {
  const i = b.indexOf('NSString'), j = i < 0 ? -1 : b.indexOf(0x2b, i + 8);
  if (j < 0 || j > i + 20 || j + 6 > b.length) return '';
  const n = b[j + 1], at = j + 2;
  if (n === 0x81) return b.subarray(at + 2, at + 2 + b.readUInt16LE(at)).toString('utf8');
  if (n === 0x82) return b.subarray(at + 4, at + 4 + b.readUInt32LE(at)).toString('utf8');
  return b.subarray(at, at + n).toString('utf8');
}

const APPLE = 978307200000n;   // Mesajlar zamani 2001'den beri nanosaniye sayar
/** after: Windows zamani (1601'den beri 100 ns), forti.js iki sistemde de bunu verir. */
async function sms({ after }) {
  const from = (BigInt(after) / 10000n - 11644473600000n - APPLE) * 1000000n;
  const db = process.env.PROJELER_MAC_MESAJLAR || path.join(os.homedir(), 'Library', 'Messages', 'chat.db');
  const sql = `select hex(coalesce(h.id,'')), hex(coalesce(m.text,'')), hex(coalesce(m.attributedBody,'')) from message m left join handle h on h.ROWID = m.handle_id where m.is_from_me = 0 and m.date > ${from} order by m.date desc limit 5`;
  const r = await mac.run('/usr/bin/sqlite3', ['-readonly', '-separator', ',', db, sql]);
  if (r.code) return [];
  return r.out.split('\n').filter(Boolean).map(l => l.trim().split(',').map(h => Buffer.from(h, 'hex'))).map(([who, text, body]) => ({ sender: number(who.toString('utf8')), text: text.toString('utf8') || bodyText(body) }));
}

module.exports = { FortiMac, Messages, Notes, probe, sms, bodyText };
