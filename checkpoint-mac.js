// Check Point'in Mac surucusu: checkpoint.js'e Windows'taki pencere surucusuyle ayni komutlari sunar. Pencere kullanmaz,
// programin kendi komut satirini (trac) calistirip sorularina cevap verir. Butun kararlar checkpoint.js icindedir.
//
// Gercek programla DENENMEDI, kurulumu yalnizca musterilere lisansli. Dayanagi: trac'in metinleri ve onu Mac'te kullanan
// acik kaynak araclar. Taninmayan bir soruda sifre gonderilmez.
//  - Sifre sorulursa oraya yazilir. Sormadan kapanan surumde -u ve -p ile verilir, o sirada "ps" ciktisinda gorunur.
//  - Sorulardan sonrasi Windows'taki gunlugun satirlarina cevrilir, checkpoint.js sonucu oradan okur.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const mac = require('./mac.js');
const o = require('./vpn-ortak.js');
const { Messages } = require('./vpn-mac.js');

const DIR = process.env.PROJELER_MAC_TRAC || '/Library/Application Support/Checkpoint/Endpoint Connect';
const TRAC = path.join(DIR, 'trac');
const T = { password: 15000, leave: 3000, ...JSON.parse(process.env.PROJELER_VPN_SURE || '{}') };

let journal = 'x', login = null;   // journal bos olmaz: since(0) programin kendi gunlugu demektir

/** Bir "trac connect" calismasi. sent: sifre verildi. byArgs: bu surum bilgileri sormuyor, komut satirindan istiyor. */
class Login {
  constructor(site) { Object.assign(this, { site, user: '', pass: '', sent: false }); this.run(['connect', '-s', site]); }
  run(args) {
    Object.assign(this, { out: '', seen: 0, alive: true, ended: false, byArgs: false });
    const p = this.p = spawn('/usr/bin/expect', ['-f', path.join(__dirname, 'checkpoint.exp')], { stdio: ['pipe', 'pipe', 'ignore'] });
    p.stdin.on('error', () => {});
    p.stdin.write([TRAC, ...args, '', ''].join('\n'));
    p.stdout.on('data', d => { this.out += d; if (this.p === p) this.scan(); });
    p.on('error', () => { if (this.p === p) this.alive = false; });
    p.on('close', () => {
      if (this.p !== p) return;
      this.alive = false;
      if (this.ended) return;
      // Hicbir sey sormadan kapandiysa bu surum bilgileri komut satirindan istiyordur.
      if (!this.sent) this.byArgs = true;
      else this.end(`] Failed to connect\nReason: ${this.out.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/\.{5}$/.test(l)).pop() || 'trac sonuç yazmadan kapandı'}\n`);
    });
  }
  end(line) { if (this.ended) return; this.ended = true; journal += `\n${line}`; }
  scan() {
    const t = this.out.slice(this.seen), fail = /(?:Connection could not be established|Client is disconnected)\s*[:-]\s*([^\r\n]+)\r?\n/.exec(t);
    if (/Connection was successfully established|Client is already connected/.test(t)) this.end('Connection was successfully established');
    else if (/Connection was cancell?ed/.test(t)) this.end('User cancelled the connection');
    else if (fail) this.end(`] Failed to connect\nReason: ${fail[1]}\n`);
    // Sifre verildikten sonra kullanici ya da sifre yeniden soruluyorsa kabul edilmemistir. Ikinci kez yazilmaz.
    else if (this.sent && LOGIN.test(this.question)) { this.end('] Failed to connect\nReason: Access denied\n'); mac.run(TRAC, ['disconnect']).then(() => this.leave()); }
    // Programin yeni surumu ya da eski rotalar: giris sirasinda kurulum baslatilmaz.
    else if (/Would you like to (?:upgrade|update)\?[^\r\n]*$/.test(t)) this.type('n');
  }
  /** Cevap bekleyen "Enter ...:" sorusu. */
  get question() { const m = /Enter ([^:\r\n]+):\s*$/.exec(this.out.slice(this.seen)); return m ? m[1].trim() : ''; }
  /** Sunucunun kimligi degistiyse yeni parmak izi. */
  get changed() { const t = this.out.slice(this.seen); return /Do you (?:want to )?approve[^\r\n]*$/i.test(t) ? ((/New fingerprint is:?\s*([^\r\n]+)/i.exec(t) || [])[1] || 'bilinmiyor').trim() : ''; }
  type(text) { this.seen = this.out.length; this.p.stdin.write(`${text}\n`); }
  stop() { if (this.alive) this.p.kill(); this.alive = false; }
  /** Iptal edilen giris: kendi kapanmasi beklenir, kapanmazsa durdurulur. */
  async leave() {
    for (const t0 = Date.now(); this.alive && Date.now() - t0 < T.leave;) await o.sleep(50);
    this.end('User cancelled the connection');
    this.stop();
  }
}

const LOGIN = /^(user ?name|password)$/i;
const NOT_HERE = /Multiple authentication methods is not supported|Identity Provider authentication is not supported/;

/** checkpoint.js'in pencere komutlari. */
const steps = {
  gui: async () => true,
  read: async () => {
    if (!login) return { Open: false, Login: false, Site: '', User: '', PassLength: 0, Code: false, Text: '', Changed: '' };
    const l = login, q = l.question;
    if (NOT_HERE.test(l.out)) throw new o.Stop('type', 'Bu bağlantı girişi komut satırından desteklemiyor (tarayıcıyla ya da birden çok yöntemle giriş). Check Point penceresinden elle bağlan.');
    const ready = !l.sent && !l.ended && (l.byArgs || LOGIN.test(q));
    if (ready && !l.ready) { l.ready = true; journal += '\nNo need to upgrade client'; }
    const code = l.sent && l.alive && !l.ended && !l.answered && q ? (/Challenge:\s*([^\r\n]+)/.exec(l.out.slice(l.seen)) || [])[1] || q : '';
    l.answered = false;   // kod gonderildikten sonra bir kez "soru yok" denir: hemen ardindan gelen ikinci soru ayri gorulsun
    return { Open: l.alive, Login: ready, Site: l.site, User: l.user, PassLength: l.pass.length, Code: !!code, Text: code, Changed: l.changed };
  },
  fill: async ({ user, pass }) => { Object.assign(login, { user, pass }); return true; },
  async connect({ site, user, length }) {
    const l = login;
    if (!l || l.sent || l.site !== site || l.user !== user || l.pass.length !== length || !(l.alive || l.byArgs)) throw new Error('Ekrandaki bilgiler beklenenle ayni degil');
    if (l.byArgs || !/^user ?name$/i.test(l.question)) {
      // Kullaniciyi sormadan sifreyi soruyorsa programda baska bir kullanici kayitli olabilir: ikisi birlikte verilir.
      if (l.alive) { l.ended = true; await mac.run(TRAC, ['disconnect']); await l.leave(); }
      l.sent = true;
      l.run(['connect', '-s', site, '-u', user, '-p', l.pass]);
      return true;
    }
    l.type(user);
    for (const t0 = Date.now(); !/^password$/i.test(l.question); await o.sleep(100)) if (!l.alive || Date.now() - t0 > T.password) throw new Error('Ekrandaki bilgiler beklenenle ayni degil');
    l.sent = true;
    l.type(l.pass);
    return true;
  },
  answer: async ({ code }) => { login.answered = true; login.type(code); return true; },
  trust: async () => { login.type('y'); return true; },
  async cancel() { if (login && login.alive) { if (login.changed) login.type('n'); await login.leave(); } return true; },
};

async function trac(cmd, ...args) {
  if (cmd === 'connectgui') {
    if (login) login.stop();
    const l = login = new Login(args[1]);
    // Iptal, giris programa ulasmadan gelirse bir isi durdurmaz: ilk yazisi beklenir.
    for (const t0 = Date.now(); l.alive && !l.out && Date.now() - t0 < T.leave;) await o.sleep(50);
    return '';
  }
  const r = await mac.run(TRAC, [cmd, ...args]);
  if (cmd === 'disconnect' && login && login.alive) await login.leave();
  if (/Service is not started/i.test(r.out + r.err)) throw new o.Stop('profile', 'Check Point servisi çalışmıyor. Endpoint Security VPN programını aç, olmazsa Mac\'i yeniden başlat.');
  return r.out;
}

module.exports = {
  installed: () => fs.existsSync(TRAC),
  trac,
  window: () => ({ dead: false, send: (cmd, q) => steps[cmd](q || {}), close() { if (login) login.stop(); login = null; } }),
  messages: otp => new Messages(otp),
  size: () => journal.length,
  since: n => { if (n) return journal.slice(n); try { return fs.readFileSync(path.join(DIR, 'helpdesk.log'), 'latin1'); } catch { return ''; } },
};
