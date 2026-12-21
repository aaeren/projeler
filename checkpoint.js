// Check Point ile otomatik baglanma. Pencereyi Windows'ta checkpoint.ps1 kullanir, Mac'te checkpoint-mac.js programin komut satirini.
// Butun kararlar buradadir.
//
// Kurallar programin huylarindan cikar (hepsi gercek programla, deneme/checkpoint-sunucu.js'e karsi gorulmustur):
//  - Kod 70 saniyede girilmezse ya da sunucu koparsa program her 60 saniyede bir KENDISI yeniden girer. Her giris yeni SMS demektir
//    ve onceki kodu gecersiz kilar. Bu yuzden kod 60 saniyede gelmezse vazgecilir ve her calisma sonunda settle() cagrilir.
//  - Yanlis koddan sonra sifreyi 2 dakika saklar, pencere acilir acilmaz onunla girer.
//  - Bostayken "trac disconnect" bunlari durdurmaz, yalnizca baglanirken verilen iptal durdurur.
//  - Sifreyi ilk cift tirnakta kesip gonderir.
//  - Sonuc pencereden degil helpdesk.log'dan okunur.
// FortiClient'taki kurallar burada da gecerli: bir calismada bir giris ve bir kod, kendiliginden tekrar yok.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const c = require('./cekirdek.js');
const o = require('./vpn-ortak.js');
const { MAC } = require('./mac.js');
const { sleep, update, Stop } = o;

const DIR = 'C:\\Program Files (x86)\\CheckPoint\\Endpoint Connect';
const LOG = path.join(DIR, 'helpdesk.log');
const T = { poll: 300, page: 400, open: 25000, login: 60000, code: 60000, quiet: 90000, idle: 10000, reach: 12000, outlook: 60000, ...JSON.parse(process.env.PROJELER_VPN_SURE || '{}') };

/** Disariyla tek temas noktasi, testte degistirilir. */
const real = {
  installed: () => fs.existsSync(path.join(DIR, 'trac.exe')),
  trac: (...a) => new Promise(ok => execFile(path.join(DIR, 'trac.exe'), a, { windowsHide: true, timeout: 20000 }, (_, out) => ok(String(out || '')))),
  window: () => new o.Driver('checkpoint.ps1', 'Check Point'),
  messages: () => new o.Driver('forti.ps1', 'Mesaj'),   // yalnizca sms ve mail komutlari kullanilir
  size: () => fs.statSync(LOG).size,
  since: n => { const b = fs.readFileSync(LOG); return b.subarray(b.length < n ? 0 : n).toString('latin1'); },   // kuculduyse gunluk yenilenmistir
};
let cp = MAC ? require('./checkpoint-mac.js') : real;

// ------------------------------------------------------------------ yardimcilar

/** "trac info" -> [{ site, status }] */
function sites(text) {
  return [...text.matchAll(/^Conn (.+):\s*$([\s\S]*?)(?=^Conn |(?![\s\S]))/gm)].map(m => ({ site: m[1].trim(), status: ((/^\s*status: (.*)$/m.exec(m[2]) || [])[1] || '').trim() }));
}
const info = async () => sites(await cp.trac('info'));

const isUp = t => /Connection was successfully established/.test(t);
const isFail = t => /\] Failed to connect/.test(t);
const isStopped = t => /User cancelled the connection|Disconnect initiated by user/.test(t);
const isLogin = t => /\] Starting new connection/.test(t);
const isDenied = t => /Reason: *(Access denied|.*wrong user name or password)/i.test(t);

function reasonText(t) {
  if (isDenied(t)) return 'Sunucu kullanıcı adını ya da şifreyi kabul etmedi';
  const m = [...t.matchAll(/Reason: *([^\r\n]+?)\.*\s*$/gm)].map(x => x[1]).pop() || [...t.matchAll(/\] ERROR: ([^\r\n]+)/g)].map(x => x[1]).pop();
  return m ? `Check Point: ${m}` : 'Sunucuya ulaşılamadı ya da sunucu cevap vermedi';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Sonucu basarili olmayan son girisin uzerinden gecen ms; yoksa Infinity. Elle yapilan girisleri de sayar. */
function sinceLogin(text, now = new Date()) {
  const i = text.lastIndexOf('] Starting new connection');
  if (i < 0 || isUp(text.slice(i))) return Infinity;
  const m = /\[ *(\d+) (\w{3}) (\d+):(\d+):(\d+)$/.exec(text.slice(0, i));
  if (!m) return Infinity;
  const at = new Date(now.getFullYear(), MONTHS.indexOf(m[2]), +m[1], +m[3], +m[4], +m[5]);
  if (at - now > 86400000) at.setFullYear(at.getFullYear() - 1);
  return Math.max(0, now - at);
}

/** Kod ekranindaki soru: sabit etiketler atilinca kalan yazi. */
const question = text => text.split(' | ').filter(x => !/^(Site:|Response:|Authentication|Selected Login Option.*|Change Login Option.*|Settings)$/.test(x.trim())).join(' ') || 'Doğrulama kodu';

async function idle() {
  for (const t0 = Date.now(); Date.now() - t0 < T.idle; await sleep(T.poll)) if ((await info()).every(s => s.status === 'Idle')) return true;
  return false;
}

/** Programi sessiz birakir: suren girisi, planli yeniden denemeyi ve saklanan sifreyi temizler, kalan pencereyi kapatir.
 *  pending: program kendi basina yeniden girebilir (yanlis sifrede girmez, orada yalnizca pencere kapanir). */
async function settle(d, site, pending) {
  // Kimlik uyarisi aciksa once onun kendi Cancel'i: disaridan kesilirse program bir sonraki onayi gormezden geliyor.
  if ((await d.send('read')).Changed) { await d.send('cancel'); if (await idle()) return; }
  if ((await info()).some(s => /^(Connecting|Reconnecting)/.test(s.status))) await cp.trac('disconnect');
  else if (pending) {
    // Baslat ve hemen iptal et. Iptal, sunucuya daha hicbir sey gitmeden yetisir.
    const mark = cp.size();
    await cp.trac('connectgui', '-s', site);
    for (let i = 0; i < 5; i++) { await cp.trac('disconnect'); if (isStopped(cp.since(mark))) break; }
  }
  for (let i = 0; i < 3; i++) { const w = await d.send('read'); if (!w.Open && !w.Changed) break; await d.send('cancel'); await sleep(T.poll); }
}

// ------------------------------------------------------------------ baglanma

/** opt ve donen deger forti.js'teki connect ile aynidir. */
async function connect(name, opt = {}) {
  const step = opt.onStep || (() => {});
  let d = null, m = null, v = null, sent = false, locked = false, touched = false, pending = true;
  try {
    v = o.profile(name, 'checkpoint');
    const pass = await c.unprotect(v.passwordEnc);
    if (/["\x00-\x1f]/.test(pass)) throw new Stop('letters', 'Şifrede çift tırnak (") var. Check Point şifreyi o işarette kesip gönderiyor, yanlış şifre gitmesin diye bağlanılmadı.');
    if (!cp.installed()) throw new Stop('profile', 'Check Point bu bilgisayarda bulunamadı');
    o.lock(v.name); locked = true;

    step('Check Point hazırlanıyor');
    const all = await info(), mine = all.find(s => s.site === v.site);
    if (!mine) throw new Stop('profile', `Check Point'te "${v.site}" adında bir bağlantı yok`);
    if (mine.status === 'Connected') return { ok: true, already: true, name: v.name, ...await o.reach(v.sap_systems, T.reach) };
    const other = all.find(s => s.status === 'Connected');
    if (other) throw new Stop('other', `Check Point'te başka bir VPN bağlı: ${other.site}. Önce onu kesmek gerekiyor.`, { current: other.site });

    const key = o.attemptKey(v.site, v.user), enc = o.secretId(v.passwordEnc);
    const last = update(s => s.attempts[key]);
    if (last && last.enc === enc && !opt.force) throw new Stop('locked', o.lockedText(last));

    m = cp.messages(v.otp);
    // Kod e-postayla gelecek: Outlook kapaliysa simdiden acilmaya baslasin, giristen once hazir olmasi beklenir.
    if (v.otp === 'mail') await o.outlookState(m, true);
    d = cp.window();
    await d.send('gui', { exe: path.join(DIR, 'TrGUI.exe') });
    if (all.some(s => s.status !== 'Idle')) {
      if ((await d.send('read')).Code) throw new Stop('busy', 'Check Point şu an kod bekleyen başka bir girişte. Bir iki dakika sonra yeniden dene.');
      // Uykudan sonra kendiliginden acilan sifre penceresi ya da kopan baglantiyi toparlama cabasi.
      await cp.trac('disconnect');
      if (!await idle()) throw new Stop('busy', 'Check Point başka bir bağlantıyla uğraşıyor, bırakmadı');
    }
    const rest = T.quiet - sinceLogin(cp.since(0));
    if (rest > 0) {
      step(`Önceki girişin SMS'i bununkiyle karışmasın diye ${Math.ceil(rest / 1000)} saniye bekleniyor`);
      await sleep(rest);
    }

    if (v.otp === 'mail') await o.outlook(m, T.outlook, step);
    const since = Date.now();
    const base = { mark: cp.size(), since, after: o.fileTime(since), sender: update(s => (s.senders || {})[key]) || v.otp_sender || '' };
    if (['', 'mail'].includes(v.otp || '')) base.mails = o.list(await m.send('mailmark').catch(() => []));
    const note = message => update(s => { s.attempts[key] = { enc, at: new Date().toISOString(), message }; });
    const clear = () => update(s => { delete s.attempts[key]; });

    step('Giriş ekranı bekleniyor');
    touched = true;
    await cp.trac('connectgui', '-s', v.site);
    if (await loginPage(d, v, base, opt)) {
      await d.send('fill', { site: v.site, user: v.user, pass });
      await sleep(T.poll);
      const w = await d.send('read');
      if (w.Site !== v.site || w.User !== v.user || w.PassLength !== pass.length) throw new Stop('window', 'Check Point ekranındaki bilgiler doğrulanamadı, bağlanılmadı');
      // Bundan sonrasi: deneme kullanilmis sayilir.
      note('sonuç alınamadan yarıda kaldı');
      step('Bağlanıyor');
      sent = true;
      try { await d.send('connect', { site: v.site, user: v.user, length: pass.length }); } catch (e) {
        if (!/Ekrandaki bilgiler/.test(e.message)) throw e;
        sent = false;   // dugmeye basilmadi
        update(s => { if (last) s.attempts[key] = last; else delete s.attempts[key]; });
        throw new Stop('window', 'Check Point ekranı son anda değişti, bağlanılmadı');
      }
    } else {
      // Program elle yapilmis bir giristen sifreyi hatirliyordu ve kendisi girdi: bu calismanin girisi odur.
      sent = true;
      note('sonuç alınamadan yarıda kaldı');
      step('Bağlanıyor');
    }

    const r = await watch(d, m, v, base, opt, step);
    if (r.ok) {
      touched = false;
      clear();
      if (r.code) await o.learnSender(m, v, base, key, r.code);
      step('Bağlandı, SAP sistemleri deneniyor');
      return { ok: true, name: v.name, sent, ...await o.reach(v.sap_systems, T.reach) };
    }
    pending = r.reason !== 'refused';
    if (r.harmless) clear(); else note(r.error);
    return { ok: false, name: v.name, sent, reason: r.reason, error: r.error };
  } catch (e) {
    return { ok: false, name: v ? v.name : name, sent, reason: e.reason || 'error', error: e.message, ...(e.cert && { cert: e.cert }), ...(e.current && { current: e.current }) };
  } finally {
    // Basarisiz biten her calismadan sonra program kendi basina yeniden girmesin.
    if (touched) await settle(d, v.site, pending).catch(() => {});
    if (d) d.close();
    if (m) m.close();
    if (locked) o.unlock();
  }
}

/** Sifre ekranini bekler. false: program beklemeden kendisi giris yapmaya basladi. */
async function loginPage(d, v, base, opt) {
  let trusted = false;
  for (const t0 = Date.now(); Date.now() - t0 < T.open; await sleep(T.poll)) {
    const t = cp.since(base.mark), w = await d.send('read');
    if (isLogin(t)) return false;
    if (w.Changed && !trusted) {
      if (!opt.acceptCert) throw new Stop('cert', `${v.site} sunucusunun güvenlik kimliği değişmiş. Şifre gönderilmedi. Müşteri sertifikasını yenilediyse normaldir. Yeni parmak izi: ${w.Changed}`, { cert: { print: w.Changed } });
      await d.send('trust', { print: w.Changed }); trusted = true; continue;
    }
    if (isStopped(t)) throw new Stop('ended', 'Bağlantı Check Point tarafında iptal edildi');
    if (isFail(t)) throw new Stop('unreachable', `VPN sunucusuna ulaşılamıyor (${v.site}). Şifre gönderilmedi.`);
    // Pencere, sunucuyla ilk konusma bitmeden de gorunur. Bu satirdan once basilan Connect kabul edilmez.
    if (w.Login && w.Site === v.site && /No need to upgrade client/.test(t)) { await sleep(T.page); return true; }
  }
  throw new Stop('window', 'Check Point giriş ekranı gelmedi. Şifre gönderilmedi.');
}

/** Connect'ten sonra sonucu bekler. */
async function watch(d, m, v, base, opt, step) {
  const abort = new AbortController();
  let until = Date.now() + T.login, asked = false, code = null, sentCode = false, gone = false, errors = 0;
  try {
    for (;;) {
      await sleep(T.poll);
      const t = cp.since(base.mark);
      if (isUp(t)) return { ok: true, code };
      if (isFail(t)) {
        if (sentCode) return { ok: false, reason: 'code', error: isDenied(t) ? 'Şifre kabul edildi ama kod kabul edilmedi. Kod yanlış ya da süresi geçmiş olabilir' : `Koddan sonra bağlantı kurulamadı. ${reasonText(t)}` };
        if (asked) return { ok: false, reason: 'code', harmless: true, error: `Kod girilmeden bağlantı kapandı. ${reasonText(t)}` };
        return { ok: false, reason: isDenied(t) ? 'refused' : 'unreachable', harmless: !isDenied(t), error: reasonText(t) };
      }
      if (isStopped(t)) return { ok: false, reason: 'ended', harmless: !sentCode, error: 'Giriş Check Point tarafında iptal edildi' };
      let w;
      try { w = await d.send('read'); errors = 0; } catch (e) { if (d.dead || ++errors > 10) throw e; continue; }
      if (sentCode && !w.Code) gone = true;
      if (sentCode && gone && w.Code) return { ok: false, reason: 'code', error: 'Sunucu kodu kabul etmedi ve yeniden sordu' };
      if (w.Code && !asked) {
        const q = question(w.Text);
        asked = true;
        step(`Sunucu kod istiyor: ${q}`);
        until = Date.now() + T.code;
        if (opt.code) code = opt.code;
        else {
          o.write(o.RUN, { pid: process.pid, name: v.name, waiting: q });
          if (opt.onCode) Promise.resolve(opt.onCode(q, abort.signal, { from: v.otp || '', seconds: Math.round(T.code / 1000) })).then(x => { code = x === null || x === undefined ? false : String(x).trim(); }, () => { code = false; });
        }
      }
      if (asked && !sentCode) {
        const f = o.read(o.CODE).code;
        if (f) code = f;
        if (!code && code !== false && v.otp !== 'app') {
          const hit = o.pickCode(await o.messages(m, v, base), base.sender);
          if (hit && !code) { code = hit.code; step(`Kod kendiliğinden okundu (${hit.sender})`); }
        }
        if (code === false) return { ok: false, reason: 'cancelled', harmless: true, error: 'Kod girilmedi, vazgeçildi' };
        if (code && !o.goodCode(code)) return { ok: false, reason: 'code', harmless: true, error: 'Kod bu biçimde olamaz, gönderilmedi' };
        if (code) {
          abort.abort();
          o.write(o.RUN, { pid: process.pid, name: v.name });
          step('Kod gönderiliyor');
          sentCode = true;
          await d.send('answer', { site: v.site, code });
          until = Date.now() + T.login;
        }
      }
      if (Date.now() > until) {
        if (asked && !sentCode) return { ok: false, reason: 'timeout', harmless: true, error: `Kod ${Math.round(T.code / 1000)} saniyede gelmedi, vazgeçildi. Daha uzun beklenirse Check Point kendisi yeniden giriyor ve ikinci bir SMS geliyor` };
        return { ok: false, reason: 'timeout', error: 'Süre doldu, Check Point sonuç bildirmedi' };
      }
    }
  } finally { abort.abort(); }
}

/** Check Point baglantisini keser. */
async function disconnect() {
  let locked = false;
  try {
    if (!cp.installed()) return { ok: true, already: true };
    o.lock('VPN kesme'); locked = true;
    const up = (await info()).find(s => /^(Connected|Reconnecting)/.test(s.status));
    if (!up) return { ok: true, already: true };
    const name = (Object.entries(c.readJson(c.P.vpn)).find(([, v]) => v && v.type === 'checkpoint' && v.site === up.site) || [up.site])[0];
    await cp.trac('disconnect');
    if (!await idle()) throw new Stop('timeout', `${name} kesilemedi`);
    return { ok: true, name };
  } catch (e) { return { ok: false, reason: e.reason || 'error', error: e.message }; } finally { if (locked) o.unlock(); }
}

module.exports = { connect, disconnect, sites, sinceLogin, reasonText, question, setClient: x => { cp = { ...real, ...x }; } };
