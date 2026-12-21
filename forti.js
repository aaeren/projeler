// FortiClient ile otomatik baglanma. Pencereyi Windows'ta forti.ps1, Mac'te vpn-mac.js ve forti.jxa kullanir, butun kararlar buradadir.
//
// Musteri hesabini kilitlememek icin kurallar:
//  - Bir calismada Connect'e en fazla bir kez basilir, sifre ve kod birer kez gider. Kendiliginden tekrar yoktur.
//  - Connect'ten once "deneme yapildi" diye yazilir. Sonuc basarili degilse ayni sifreyle yeni deneme ancak force ile olur.
//  - Secili baglanti, kullanici ve sifre uzunlugu ekrandan okunup dogrulanmadan Connect'e basilmaz.
//  - Sunucunun sertifikasi giristen once okunur. Daha once gorulenden farkli ve gecersizse sifre gonderilmez.
'use strict';
const c = require('./cekirdek.js');
const o = require('./vpn-ortak.js');
const { MAC } = require('./mac.js');
const { sleep, read, write, update, list, Stop, RUN, CODE, lock, unlock, messages, pickCode, goodCode } = o;

const T = { poll: 400, open: 30000, blind: 3000, busy: 3000, login: 60000, code: 180000, idle: 12000, alert: 5000, back: 8000, reach: 12000, outlook: 60000, ...JSON.parse(process.env.PROJELER_VPN_SURE || '{}') };

// ------------------------------------------------------------------ surucu

/** Mac surucusunun prepare() adimi da var: macOS'un izinleri. */
let makeDriver = () => (MAC ? new (require('./vpn-mac.js').FortiMac)() : new o.Driver('forti.ps1', 'FortiClient'));

// ------------------------------------------------------------------ yardimcilar

/** "https://a.b:443/yol" ya da "a.b:443" -> { host, port } */
function address(server) {
  const m = /^(?:https?:\/\/)?(\[[^\]]+\]|[^:/;]+)(?::(\d+))?/i.exec(String(server || '').trim());
  return m ? { host: m[1].replace(/^\[|\]$/g, ''), port: Number(m[2]) || 443 } : null;
}

/** Gunluk Turkce harfleri bozuk yazar (Işık -> IÅŸÄ±k), o yuzden ASCII olmayan yerler joker sayilir. */
function sameTunnel(text, name) {
  const m = /vpntunnel=(?:"([^"]*)"|(\S+))/.exec(text);
  const rx = name.split(/[^\x00-\x7f]+/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\x00-\\x7f]+');
  return !!m && new RegExp(`^${rx}$`).test(m[1] !== undefined ? m[1] : m[2]);
}
const isUp = t => /vpnstate=connected/.test(t);
const isFail = t => /connection failed/i.test(t);

function reasonText(msg) {
  const code = (/\((-?\d+)\)\s*$/.exec(msg) || [])[1];
  if (code === '-12' || /user name or password|permission denied|insufficient credential/i.test(msg)) return 'Sunucu kullanıcı adını ya da şifreyi kabul etmedi';
  if (code === '-14' || code === '1' || /unreachable/i.test(msg)) return `Sunucu bağlantıyı reddetti ya da cevap vermedi (FortiClient: ${code || msg})`;
  return msg ? `FortiClient: ${msg}` : 'FortiClient bağlanamadığını bildirdi';
}

/** FortiClient'i okunabilir halde acar. Acik duran pencere okunamiyorsa bir kez kapatip dogru bayrakla yeniden acar.
 *  Pencereyi kapatmak kurulu baglantiyi kesmez. good(w): aranan ekran geldi mi. */
async function openWindow(d, good, missing) {
  let ours = await d.send('open'), blind = 0;
  for (const t0 = Date.now(); ; await sleep(T.poll)) {
    const w = await d.send('read');
    if (w.Notice) { await d.send('dismiss'); continue; }   // eski bir denemeden kalan hata kutusu
    if (w.Page && await good(w, Date.now() - t0)) return w;
    if (!w.Open) ours = await d.send('open') || ours;
    blind = w.Open && !w.Page ? blind || Date.now() : 0;
    if (blind && !ours && Date.now() - blind > T.blind) { await d.send('close'); ours = await d.send('open'); blind = 0; }
    if (Date.now() - t0 > T.open) throw new Stop('window', w.Open && !w.Page ? 'FortiClient penceresi açıldı ama içi okunamadı. Şifre gönderilmedi.' : missing);
  }
}

/** Baglantiyi secer, kullaniciyi ve sifreyi yazar, ekrandan okuyup dogrular. FortiClient ekranini bastan cizebiliyor (yeni acilan
 *  pencerede, bir de baglanti kesildikten bir iki saniye sonra): yazilan silinir, alan tam yazarken ortadan kalkar. O yuzden en cok
 *  dort kez dener. Connect'e basilmadikca sunucuya bir sey gitmez. Tutmazsa sifreyi ekranda birakmaz. */
async function fillIn(d, v, pass) {
  let picked = v.tunnel, why = '';
  for (let i = 0; i < 4; i++) {
    await sleep(T.poll * i);
    try {
      picked = await d.send('select', { name: v.tunnel });
      if (picked !== v.tunnel) continue;
      await d.send('fill', { user: v.user, pass });
      await sleep(T.poll);
      const w = await d.send('read');
      if (w.Tunnel === v.tunnel && w.User === v.user && w.PassLength === pass.length) return;
    } catch (e) { if (d.dead) throw e; why = ` (${e.message})`; }
  }
  await d.send('fill', { user: v.user, pass: '' }).catch(() => {});
  throw new Stop('window', picked === v.tunnel ? `FortiClient ekranındaki bilgiler doğrulanamadı, bağlanılmadı${why}` : `FortiClient'ta "${v.tunnel}" seçilemedi, "${picked}" seçili kaldı`);
}

/** Giristen once sunucunun sertifikasi. Donen: ilk kez mi goruldu. */
async function checkCert(d, server, accept) {
  const a = address(server);
  if (!a) throw new Stop('profile', `FortiClient'taki sunucu adresi anlaşılamadı: ${server}`);
  let p;
  try { p = await d.send('probe', a); } catch (e) {
    throw new Stop('unreachable', /ULASILAMADI/.test(e.message) ? `VPN sunucusuna ulaşılamıyor (${a.host}:${a.port}). Şifre gönderilmedi.` : `VPN sunucusunun sertifikası okunamadı, şifre gönderilmedi. ${e.message}`);
  }
  const key = `${a.host}:${a.port}`.toLowerCase();
  return update(s => {
    const old = s.certs[key];
    if (old && old.print !== p.print && !p.valid && !accept) {
      throw new Stop('cert', `${a.host} sunucusunun sertifikası değişmiş ve yenisi doğrulanamıyor. Şifre gönderilmedi. Müşteri sertifikasını yenilediyse normaldir.`, { cert: p });
    }
    if (!old || old.print !== p.print) s.certs[key] = { print: p.print, subject: p.subject, until: p.until, valid: p.valid, at: new Date().toISOString() };
    return !old;
  });
}

/** FortiClient'ta su an bagli olan baglantinin adi; bagli degilse ''. */
async function current(d) {
  if (!await d.send('up')) return '';
  const l = list(await d.send('last'))[0];
  const m = l && /vpntunnel=(?:"([^"]*)"|(\S+))/.exec(l.text);
  return { text: l ? l.text : '', name: m ? Buffer.from(m[1] || m[2], 'latin1').toString('utf8') : 'bilinmeyen' };
}

// ------------------------------------------------------------------ baglanma

/** opt: { force, acceptCert, code, onStep(metin), onCode(soru, signal) -> kod | null }
 *  Donen: { ok, name, sent, ... } ya da { ok:false, reason, error, sent }. sent: sifre sunucuya gitmis olabilir. */
async function connect(name, opt = {}) {
  const step = opt.onStep || (() => {});
  let d = null, sent = false, locked = false, v = null;
  try {
    v = o.profile(name, 'forticlient');
    const pass = await c.unprotect(v.passwordEnc);
    // Mac'teki FortiClient bu harfleri dogru yolluyor.
    if (!MAC) for (const [what, s] of [['Kullanıcı adında', v.user], ['Şifrede', pass]]) {
      if (!/^[\x20-\x7e]+$/.test(s)) throw new Stop('letters', `${what} ğ, ş, ı, € gibi harfler var. FortiClient bunları otomatik girişte bozuyor, yanlış şifre gitmesin diye gönderilmedi. Bu bağlantıya elle girmen gerekiyor.`);
    }
    lock(v.name); locked = true;
    d = makeDriver();

    step('FortiClient hazırlanıyor');
    if (d.prepare) await d.prepare(step);
    const t = await d.send('tunnel', { name: v.tunnel });
    if (!t.found) throw new Stop('profile', `FortiClient'ta "${v.tunnel}" adında bir bağlantı yok`);
    const up = await current(d);
    if (up) {
      if (sameTunnel(up.text, v.tunnel)) return { ok: true, already: true, name: v.name, ...await o.reach(v.sap_systems, T.reach) };
      throw new Stop('other', `FortiClient'ta başka bir VPN bağlı: ${up.name}. Önce onu kesmek gerekiyor.`, { current: up.name });
    }
    const key = o.attemptKey(t.server, v.user), enc = o.secretId(v.passwordEnc);
    const last = update(s => s.attempts[key]);
    if (last && last.enc === enc && !opt.force) {
      throw new Stop('locked', o.lockedText(last));
    }
    // Kod e-postayla gelecek: Outlook kapaliysa simdiden acilmaya baslasin, Connect'ten once hazir olmasi beklenir.
    if (v.otp === 'mail') await o.outlookState(d, true);

    step('Sunucu kontrol ediliyor');
    const newCert = await checkCert(d, t.server, opt.acceptCert);

    // Pencere
    let w = await d.send('read');
    // Her baglanti temiz pencereyle baslar: yarida kalan bir kod sorusundan sonra FortiClient giris ekranina donse bile
    // bir sonraki baglantida kodu sormuyor. Mesgul gorunen pencereye yalnizca force ile (kullanici onayladi) dokunulur.
    if (w.Open && (!w.Busy || opt.force)) { if (w.Notice) await d.send('dismiss'); await d.send('close'); }
    await openWindow(d, (x, ms) => {
      if (x.Busy && ms > T.busy) throw new Stop('window', 'FortiClient şu an başka bir bağlantıyla uğraşıyor. Penceresini kontrol et.');
      return x.Login;
    }, 'FortiClient penceresinde bağlantı ekranı bulunamadı. Şifre gönderilmedi.');
    await fillIn(d, v, pass);

    // Bundan sonrasi: deneme kullanilmis sayilir.
    if (v.otp === 'mail') await o.outlook(d, T.outlook, step);
    const base = await d.send('mark');
    // Bu numaralar bilinmezse gunlukteki eski bir "connected" satiri yeni sonuc sanilabilir.
    if (!Number.isInteger(base.log) || !Number.isInteger(base.alert)) throw new Stop('window', 'FortiClient günlüğü okunamadı, bağlanılmadı');
    const note = message => update(s => { s.attempts[key] = { enc, at: new Date().toISOString(), message }; });
    const clear = () => update(s => { delete s.attempts[key]; });
    if (['', 'mail'].includes(v.otp || '')) base.mails = list(await d.send('mailmark').catch(() => []));
    base.since = Date.now();
    base.after = o.fileTime(base.since);
    base.sender = update(s => (s.senders || {})[key]) || v.otp_sender || '';
    note('sonuç alınamadan yarıda kaldı');
    step('Bağlanıyor');
    sent = true;
    for (let again = 2; ; again--) {
      try { await d.send('connect', { tunnel: v.tunnel, user: v.user, length: pass.length }); break; } catch (e) {
        if (!/Ekrandaki bilgiler/.test(e.message)) throw e;
        // Dugmeye basilmadi: alanlar yeniden doldurulabilir.
        if (again && await fillIn(d, v, pass).then(() => true, () => false)) continue;
        sent = false;
        update(s => { if (last) s.attempts[key] = last; else delete s.attempts[key]; });
        throw new Stop('window', 'FortiClient ekranı son anda değişti, bağlanılmadı');
      }
    }

    const r = await watch(d, v, base, opt, step);
    if (r.ok) {
      clear();
      if (r.code) await o.learnSender(d, v, base, key, r.code);
      step('Bağlandı, SAP sistemleri deneniyor');
      return { ok: true, name: v.name, sent, newCert, ...await o.reach(v.sap_systems, T.reach) };
    }
    // Kod istendiyse sifre dogruydu. Yanlis kod gitmediyse hesap icin bir sakinca yok.
    if (r.harmless) clear(); else note(r.error);
    return { ok: false, name: v.name, sent, reason: r.reason, error: r.error };
  } catch (e) {
    return { ok: false, name: v ? v.name : name, sent, reason: e.reason || 'error', error: e.message, ...(e.cert && { cert: e.cert }), ...(e.current && { current: e.current }) };
  } finally {
    if (d) d.close();
    if (locked) unlock();
  }
}

/** Connect'ten sonra sonucu bekler. Sonuc ekrandan degil FortiClient'in gunlugunden okunur. */
async function watch(d, v, base, opt, step) {
  const abort = new AbortController();
  let until = Date.now() + T.login, asked = null, code = null, sentCode = false, promptGone = false, certs = 0, errors = 0, idle = 0;
  let said = '';   // FortiClient'in hata kutusunda yazan
  /** Giris ekranina doner. FortiClient bazen baglantiyi kestigi halde ekranda takili kalir, o zaman pencere kapatilir. */
  const back = async () => {
    for (const t0 = Date.now(); Date.now() - t0 < T.back; await sleep(T.poll)) {
      const w = await d.send('read');
      if (w.Notice) { said = w.Notice; await d.send('dismiss'); } else if (w.Login || !w.Open) return; else if (w.Busy && Date.now() - t0 > T.poll * 4) await d.send('stop');
    }
    if (!await d.send('up')) await d.send('close');
  };
  const giveUp = async r => { await d.send('stop').catch(() => {}); await back().catch(() => {}); return { ok: false, ...r }; };
  try {
    for (;;) {
      await sleep(T.poll);
      let w, ev;
      try { ev = await d.send('events', base); w = await d.send('read'); errors = 0; } catch (e) { if (d.dead || ++errors > 10) throw e; continue; }
      const mine = list(ev.log).map(x => x.text).filter(x => sameTunnel(x, v.tunnel));
      if (mine.some(isUp)) return { ok: true, code };
      if (mine.some(isFail)) {
        // Aciklama biraz sonra, hata kutusunda gelir.
        for (const t0 = Date.now(); !said && Date.now() - t0 < T.alert; await sleep(T.poll)) said = (await d.send('read')).Notice;
        const msg = said || list((await d.send('events', base)).alert).map(x => x.text).pop() || '';
        await back().catch(() => {});
        if (sentCode) return { ok: false, reason: 'code', error: `Şifre kabul edildi, koddan sonra bağlantı kurulamadı. Kod yanlış ya da süresi geçmiş olabilir. ${reasonText(msg)}` };
        if (asked) return { ok: false, reason: 'code', harmless: true, error: 'Kod girilmeden süre doldu' };
        return { ok: false, reason: 'refused', error: reasonText(msg) };
      }
      if (w.Notice) { said = w.Notice; await d.send('dismiss'); continue; }   // sonucu yine gunluk belirler
      if (w.Cert) {
        // Sertifika giristen once dogrulandi, uyari bu yuzden onaylanabilir.
        if (++certs > 4) return giveUp({ reason: 'cert', error: 'Sertifika uyarısı kapanmadı' });
        await d.send('cert'); await sleep(T.poll * 2); continue;
      }
      if (sentCode && !w.Prompt) promptGone = true;
      if (w.Prompt && sentCode && promptGone) return giveUp({ reason: 'code', error: `Sunucu kodu kabul etmedi ve yeniden sordu: ${w.Prompt}` });
      if (w.Prompt && !asked) {
        step(`Sunucu kod istiyor: ${w.Prompt}`);
        until = Date.now() + T.code;
        asked = true;
        const ready = opt.code && /token|code|kod|otp|pin/i.test(w.Prompt) ? opt.code : null;
        if (ready) code = ready;
        else {
          write(RUN, { pid: process.pid, name: v.name, waiting: w.Prompt });
          if (opt.onCode) Promise.resolve(opt.onCode(w.Prompt, abort.signal, { from: v.otp || '' })).then(x => { code = x === null || x === undefined ? false : String(x).trim(); }, () => { code = false; });
        }
      }
      if (asked && !sentCode) {
        const f = read(CODE).code;
        if (f) code = f;
        if (!code && code !== false && v.otp !== 'app') {
          const m = pickCode(await messages(d, v, base), base.sender);
          if (m && !code) { code = m.code; step(`Kod kendiliğinden okundu (${m.sender})`); }
        }
        if (code === false) return giveUp({ reason: 'cancelled', harmless: true, error: 'Kod girilmedi, vazgeçildi' });
        if (code && !goodCode(code)) return giveUp({ reason: 'code', harmless: true, error: 'Kod bu biçimde olamaz, gönderilmedi' });
        if (code) {
          abort.abort();
          write(RUN, { pid: process.pid, name: v.name });
          step('Kod gönderiliyor');
          sentCode = true;
          await d.send('answer', { code });
          until = Date.now() + T.login;
        }
      }
      // Giris ekranina sonuc yazilmadan donulduyse deneme elle kesilmistir.
      idle = w.Login && !w.Busy && !w.Cert ? idle || Date.now() : 0;
      if (idle && Date.now() - idle > T.idle) return { ok: false, reason: 'ended', harmless: !!asked && !sentCode, error: said ? reasonText(said) : 'FortiClient denemeyi sonuç bildirmeden bıraktı' };
      if (Date.now() > until) {
        if (asked && !sentCode) return giveUp({ reason: 'cancelled', harmless: true, error: 'Kod zamanında girilmedi, vazgeçildi' });
        return giveUp({ reason: 'timeout', error: said ? reasonText(said) : 'Süre doldu, FortiClient sonuç bildirmedi' });
      }
    }
  } finally { abort.abort(); }
}

/** FortiClient'taki baglantiyi keser. */
async function disconnect() {
  let d = null, locked = false;
  try {
    lock('VPN kesme'); locked = true;
    d = makeDriver();
    if (!await d.send('up')) return { ok: true, already: true };
    if (d.prepare) await d.prepare();
    const up = await current(d);
    if (!up) return { ok: true, already: true };
    await openWindow(d, async () => await d.send('stop') === 'Disconnect', 'FortiClient penceresinde Disconnect düğmesi bulunamadı');
    for (const t0 = Date.now(); await d.send('up'); await sleep(T.poll)) if (Date.now() - t0 > T.open) throw new Stop('timeout', `${up.name} kesilemedi`);
    return { ok: true, name: up.name };
  } catch (e) { return { ok: false, reason: e.reason || 'error', error: e.message }; } finally {
    if (d) d.close();
    if (locked) unlock();
  }
}

module.exports = { connect, disconnect, address, sameTunnel, reasonText, setDriver: f => { makeDriver = f; } };
