// Sahte Check Point VPN sunucusu: otomatik girisi musteriye dokunmadan denemek icin.
//   node checkpoint-sunucu.js        https://127.0.0.1 (yalnizca bu bilgisayar, 443 ve 4500)
// Kullanicilar: tokensiz, tokenli (kod 123456). Sifre: SIFRE.
// Gercek programla konusur: once HTTPS uzerinden "ClientHello", sonra IKEv1 (hybrid + XAUTH). Her giris ve kod gunluge yazilir.
// Musteri sunucusu kod sorusunu ne zaman cevaplamazsa birakiyorsa burada da oyle: kod beklenirken sunucu susar, sureyi program kendisi doldurur.
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const tls = require('tls');
const dgram = require('dgram');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DIR = process.env.CP_DENEME_DIR || path.join(os.tmpdir(), 'checkpoint-deneme');
const HOST = '127.0.0.1', PORT = 443, NATT = 4500;
const LOG = path.join(DIR, 'sunucu.log');
// Cift tirnak bilerek yok: Check Point programi sifreyi ilk cift tirnakta kesip gonderiyor (denendi).
const SIFRE = 'Deneme\\1 {+^%~}&=#<a>$;,\x27!';
const KOD = '123456';
const USERS = { tokensiz: false, tokenli: true };

fs.mkdirSync(DIR, { recursive: true });
const keyFile = path.join(DIR, 'key.pem'), certFile = path.join(DIR, 'cert.pem');
if (!fs.existsSync(certFile)) {
  const openssl = ['C:/Program Files/Git/mingw64/bin/openssl.exe', 'openssl'].find(p => p === 'openssl' || fs.existsSync(p));
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '3650', '-subj', '/O=checkpoint-deneme/CN=checkpoint-deneme', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
}
const KEY = fs.readFileSync(keyFile), CERT = fs.readFileSync(certFile), DER = new crypto.X509Certificate(CERT).raw;
const log = o => { const l = JSON.stringify({ t: new Date().toISOString(), ...o }); fs.appendFileSync(LOG, l + '\n'); console.log(l); };
const debug = process.env.CP_DENEME_AYRINTI ? (...a) => console.error(...a) : () => {};

// ------------------------------------------------------------------ HTTPS: ClientHello, ClientSettings

/** Parmak izi 12 Ingilizce kelime olarak yazilir (RFC 1751). */
const WORDS = fs.readFileSync(path.join(__dirname, 'rfc1751.txt'), 'utf8').trim().split(/\s+/);
function words(buf16) {
  const out = [];
  for (const half of [buf16.subarray(0, 8), buf16.subarray(8, 16)]) {
    let bits = [...half].map(b => b.toString(2).padStart(8, '0')).join('');
    let sum = 0; for (let i = 0; i < 64; i += 2) sum += parseInt(bits.slice(i, i + 2), 2);
    bits += (sum & 3).toString(2).padStart(2, '0');
    for (let i = 0; i < 66; i += 11) out.push(WORDS[parseInt(bits.slice(i, i + 11), 2)]);
  }
  return out.join(' ');
}
const PRINT = words(crypto.createHash('sha1').update(DER).digest().subarray(0, 16));
/** Check Point metinleri sabit bir tabloyla karartir. */
const XOR = Buffer.from('-ODIFIED&W0ROPERTY3HEET7ITH/+4HE3HEET)$3?,$!0?!5?02/0%24)%3.5,,\x10&7?70?/"*%#43', 'latin1');
const obscure = s => Buffer.from([...Buffer.from(s)].map((c, i) => ((c % 255) ^ XOR[i % XOR.length]) || 255).reverse()).toString('hex');

const md5 = s => crypto.createHash('md5').update(s).digest('hex');
const LOGIN_MD5 = md5('deneme');
function hello(id) {
  return `(CCCserverResponse
\t:ResponseHeader (
\t\t:id (${id})
\t\t:type (ClientHello)
\t\t:session_id ()
\t\t:return_code (600)
\t)
\t:ResponseData (
\t\t:protocol_version (
\t\t\t:protocol_version (100)
\t\t\t:features (0x1)
\t\t)
\t\t:upgrade_configuration (
\t\t\t:available_client_version (835000022)
\t\t\t:client_upgrade_url ("/CSHELL/")
\t\t\t:upgrade_mode (ask_user)
\t\t)
\t\t:connectivity_info (
\t\t\t:default_authentication_method (client_decide)
\t\t\t:client_enabled (true)
\t\t\t:supported_data_tunnel_protocols (
\t\t\t\t: (IPSec)
\t\t\t)
\t\t\t:connectivity_type (IPSec)
\t\t\t:server_ip (${HOST})
\t\t\t:ipsec_transport (auto_detect)
\t\t\t:tcpt_port (${PORT})
\t\t\t:natt_port (${NATT})
\t\t\t:connect_with_certificate_url ("/clients/cert/")
\t\t\t:cookie_name (CPCVPN_SESSION_ID)
\t\t\t:internal_ca_fingerprint (
\t\t\t\t:1 (${obscure(PRINT)})
\t\t\t)
\t\t)
\t\t:end_point_security (
\t\t\t:ics (
\t\t\t\t:run_ics (false)
\t\t\t)
\t\t)
\t\t:login_options_data (
\t\t\t:login_options_list (
\t\t\t\t:0 (
\t\t\t\t\t:id (vpn_Username_Password)
\t\t\t\t\t:secondary_realm_hash (${'0'.repeat(32)})
\t\t\t\t\t:display_name (Authentication)
\t\t\t\t\t:show_realm (1)
\t\t\t\t\t:factors (
\t\t\t\t\t\t:0 (
\t\t\t\t\t\t\t:factor_type (password)
\t\t\t\t\t\t\t:securid_card_type ()
\t\t\t\t\t\t\t:certificate_storage_type ()
\t\t\t\t\t\t\t:custom_display_labels (
\t\t\t\t\t\t\t\t:username ("User name")
\t\t\t\t\t\t\t)
\t\t\t\t\t\t)
\t\t\t\t\t)
\t\t\t\t)
\t\t\t)
\t\t\t:login_options_md5 (${LOGIN_MD5})
\t\t)
\t)
)
`;
}
// Istenen ayarlarin hicbiri yok. Erisilecek ag yalnizca belge icin ayrilmis 192.0.2.0/24, gercek trafige dokunmaz.
const settings = (id, session) => `(CCCserverResponse
\t:ResponseHeader (
\t\t:id (${id})
\t\t:type (ClientSettings)
\t\t:session_id (${session})
\t\t:return_code (600)
\t)
\t:ResponseData (
\t\t:updated_policies (
\t\t\t:range (
\t\t\t\t:settings (
\t\t\t\t\t: (
\t\t\t\t\t\t:from (192.0.2.0)
\t\t\t\t\t\t:to (192.0.2.255)
\t\t\t\t\t)
\t\t\t\t)
\t\t\t\t:expiry (0)
\t\t\t\t:id (${md5('range')})
\t\t\t\t:name (range)
\t\t\t)
\t\t\t:trac_client_1 (
\t\t\t\t:settings (
\t\t\t\t\t:neo_always_connected (true)
\t\t\t\t\t:neo_always_connected_retry (1)
\t\t\t\t\t:neo_user_re_auth_timeout (480)
\t\t\t\t\t:neo_keep_alive_timeout (20)
\t\t\t\t\t:neo_remember_user_password (false)
\t\t\t\t)
\t\t\t\t:expiry (0)
\t\t\t\t:id (${md5('trac_client_1')})
\t\t\t\t:name (trac_client_1)
\t\t\t)
\t\t)
\t\t:unchanged_policies (
\t\t\t:user_groups ()
\t\t)
\t\t:unsupported_policies (
\t\t\t:extended_ranges ()
\t\t\t:desktop ()
\t\t\t:scv ()
\t\t\t:mep ()
\t\t\t:dns ()
\t\t)
\t\t:gateway_policy_version (1)
\t\t:gw_internal_ip (${HOST})
\t)
)
`;

const ctx = tls.createSecureContext({ key: KEY, cert: CERT, minVersion: 'TLSv1', ciphers: 'DEFAULT@SECLEVEL=0' });
function https(raw) {
  const s = new tls.TLSSocket(raw, { isServer: true, secureContext: ctx });
  let buf = Buffer.alloc(0);
  s.on('error', e => log({ olay: 'TLS hatasi', hata: e.code || e.message }));
  s.on('data', d => {
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf('\r\n\r\n');
    if (i < 0) return;
    const head = buf.subarray(0, i).toString('latin1');
    const n = Number((/content-length:\s*(\d+)/i.exec(head) || [])[1] || 0);
    if (buf.length < i + 4 + n) return;
    const body = buf.subarray(i + 4, i + 4 + n).toString('latin1');
    buf = Buffer.alloc(0);
    const type = (/:type \(([^)]*)\)/.exec(body) || [])[1] || '', id = (/:id \(([^)]*)\)/.exec(body) || [])[1] || '1';
    debug(head, body);
    log({ istek: head.split('\r\n')[0], tur: type });
    const out = type === 'ClientHello' ? hello(id) : type === 'ClientSettings' ? settings(id, (/:session_id \(([^)]*)\)/.exec(body) || [])[1] || '') : `(CCCserverResponse\n\t:ResponseHeader (\n\t\t:id (${id})\n\t\t:type (${type})\n\t\t:session_id ()\n\t\t:return_code (600)\n\t)\n\t:ResponseData ()\n)\n`;
    s.end(`HTTP/1.0 200 OK\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(out)}\r\n\r\n${out}`);
  });
}

// ------------------------------------------------------------------ IKEv1

const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const PL = { SA: 1, KE: 4, ID: 5, CERT: 6, CR: 7, HASH: 8, SIG: 9, NONCE: 10, NOTIFY: 11, DEL: 12, VID: 13, ATTR: 14, NATD: 20 };
const EX = { MAIN: 2, INFO: 5, CFG: 6, QUICK: 32 };
const pad128 = b => Buffer.concat([Buffer.alloc(Math.max(0, 128 - b.length)), b]);

/** [[tur, veri], ...] -> zincir */
const chain = list => Buffer.concat(list.map(([, data], i) => Buffer.concat([Buffer.from([i + 1 < list.length ? list[i + 1][0] : 0, 0]), u16(data.length + 4), data])));
function unchain(type, buf) {
  const out = [];
  for (let at = 0; type && at + 4 <= buf.length;) {
    const next = buf[at], len = buf.readUInt16BE(at + 2);
    if (len < 4 || at + len > buf.length) break;
    out.push([type, buf.subarray(at + 4, at + len), buf.subarray(at, at + len)]);
    type = next; at += len;
  }
  return out;
}
const attrs = buf => {
  const out = [];
  for (let at = 0; at + 4 <= buf.length;) {
    const t = buf.readUInt16BE(at);
    if (t & 0x8000) { out.push([t & 0x7fff, buf.readUInt16BE(at + 2)]); at += 4; } else { const n = buf.readUInt16BE(at + 2); out.push([t, buf.subarray(at + 4, at + 4 + n)]); at += 4 + n; }
  }
  return out;
};
const short = (t, v) => Buffer.concat([u16(0x8000 | t), u16(v)]);
const long = (t, v) => Buffer.concat([u16(t), u16(v.length), v]);
const text = s => Buffer.from(`${s}\0`, 'latin1');
const A = { TYPE: 13, USER: 14, PASS: 15, MESSAGE: 17, CHALLENGE: 18, STATUS: 20 };
const ask = (q, state) => `${q}\0(msg_obj\n\t:format (1.0)\n\t:id (VPN_CUMULATE_PROMPT)\n\t:def_msg ("${q}")\n\t:arguments (\n\t\t:0 (\n\t\t\t:type (msg_obj)\n\t\t\t:val (msg_obj\n\t\t\t\t:format (1.0)\n${state.id ? `\t\t\t\t:id (${state.id})\n` : ''}\t\t\t\t:def_msg ("${q}")\n\t\t\t\t:arguments ()\n\t\t\t)\n\t\t\t:def_text ("${q}")\n\t\t)\n\t)\n${state.challenge ? '\t:authentication_state (challenge)\n' : ''})\n`;
const CP_VID = Buffer.from('f4ed19e0c114eb516faaac0ee37daf2807b4381f', 'hex');

const sessions = new Map();   // baslatanin cerezi -> oturum
class Session {
  constructor(i, send) { this.i = i; this.r = crypto.randomBytes(8); this.send = send; this.iv = new Map(); this.step = 'SA'; this.last = new Map(); }
  hash(...d) { return crypto.createHash('sha1').update(Buffer.concat(d)).digest(); }
  prf(k, ...d) { return crypto.createHmac('sha1', k).update(Buffer.concat(d)).digest(); }
  ivFor(id) { return this.iv.get(id) || this.hash(this.iv.get(0), u32(id)).subarray(0, 16); }
  decrypt(id, data) {
    const c = crypto.createDecipheriv('aes-256-cbc', this.key, this.ivFor(id)); c.setAutoPadding(false);
    const out = Buffer.concat([c.update(data), c.final()]);
    this.iv.set(id, Buffer.from(data.subarray(-16)));
    return out;
  }
  out(exchange, id, list, plain) {
    let body = chain(list);
    if (!plain) {
      const n = 16 - body.length % 16, pad = Buffer.alloc(n); pad[n - 1] = n - 1;   // son bayt dolgu uzunlugu
      body = Buffer.concat([body, pad]);
      const c = crypto.createCipheriv('aes-256-cbc', this.key, this.ivFor(id)); c.setAutoPadding(false);
      body = Buffer.concat([c.update(body), c.final()]);
      this.iv.set(id, Buffer.from(body.subarray(-16)));
    }
    this.send(Buffer.concat([this.i, this.r, Buffer.from([list[0][0], 0x10, exchange, plain ? 0 : 1]), u32(id), u32(28 + body.length), body]));
  }
  /** Sunucunun soru ya da sonuc paketi. kind: 1 soru, 3 sonuc. */
  cfg(kind, ...a) {
    // Butun sorular ayni ileti numarasiyla gider, program baska numarali soruyu islemez.
    this.cfgId = this.cfgId || crypto.randomBytes(4).readUInt32BE() || 1; this.ident = this.ident || crypto.randomBytes(2);
    this.cfgOut(this.cfgId, kind, this.ident, ...a);
  }
  cfgOut(id, kind, ident, ...a) {
    const p = [PL.ATTR, Buffer.concat([Buffer.from([kind, 0]), ident, ...a])];
    this.out(EX.CFG, id, [[PL.HASH, this.prf(this.ska, u32(id), chain([p]))], p]);
  }
  question(q, state = {}) { this.cfg(1, short(A.TYPE, 0), long(A.CHALLENGE, Buffer.from(ask(q, state) + '\0', 'latin1')), long(A.PASS, Buffer.alloc(0))); }
  result(good) {
    const m = good ? `User ${this.user} authenticated by Radius authentication\n` : 'Access denied - wrong user name or password \n';
    this.step = good ? 'TAMAM' : 'RED';
    this.cfg(3, short(A.STATUS, good ? 1 : 0), long(A.MESSAGE, Buffer.from(ask(m, { id: good ? 'CPSC_RADIUS_USER_AUTHENTICATED' : 'CPSC_RADIUS_ACCESS_DENIED' }) + '\0', 'latin1')));
  }

  receive(msg) {
    const exchange = msg[18], enc = msg[19] & 1, id = msg.readUInt32BE(20);
    let body = msg.subarray(28, msg.readUInt32BE(24));
    const mark = this.hash(msg).toString('hex');
    if (this.last.has(mark)) return debug('tekrar paketi');
    this.last.set(mark, 1);
    if (enc) { if (!this.key) return; body = this.decrypt(id, body); }
    const list = unchain(msg[16], body), find = t => (list.find(p => p[0] === t) || [])[1];
    debug('<-', this.step, 'exchange', exchange, 'id', id.toString(16), list.map(p => `${p[0]}:${p[1].length}`).join(' '));
    if (exchange === EX.MAIN && find(PL.SA)) return this.sa(find(PL.SA), list);
    if (exchange === EX.MAIN && find(PL.KE)) return this.ke(find(PL.KE), find(PL.NONCE));
    if (exchange === EX.MAIN && find(PL.ID)) return this.id(list);
    if (exchange === EX.CFG && find(PL.ATTR)) return this.config(id, find(PL.ATTR));
    if (exchange === EX.QUICK) return this.quick(id, list);
    if (exchange === EX.INFO) return log({ olay: 'bildirim', ayrinti: list.map(p => `${p[0]}:${p[1].toString('hex').slice(0, 60)}`).join(' ') });
  }
  sa(sa, list) {
    this.saI = Buffer.from(sa);
    // Teklifler arasindan musteri sunucusunun sectigi: AES-256, SHA1, grup 2, hybrid.
    const prop = sa.subarray(8), spi = prop[6];
    const pick = unchain(3, prop.subarray(8 + spi)).find(([, t]) => { const a = new Map(attrs(t.subarray(4))); return a.get(1) === 7 && a.get(14) === 256 && a.get(2) === 2 && a.get(4) === 2; });
    if (!pick) return log({ olay: 'uygun teklif yok' });
    const t = Buffer.concat([Buffer.from([0, 0]), u16(pick[1].length + 4), pick[1]]);
    const p = Buffer.concat([Buffer.from([0, 0]), u16(8 + t.length), Buffer.from([prop[4], 1, 0, 1]), t]);
    const mine = list.filter(x => x[0] === PL.VID && x[1].subarray(0, 20).equals(CP_VID)).map(x => x[1]);
    debug('VID', list.filter(x => x[0] === PL.VID).map(x => x[1].toString('hex')));
    // Ayar surumu ve giris secenekleri gelmezse program "Policy changed" deyip baglantiyi birakir.
    const note = (type, v) => [PL.NOTIFY, Buffer.concat([u32(1), Buffer.from([1, 0]), u16(type), Buffer.from(v)])];
    const vids = [...mine, Buffer.from('90cb80913ebb696e086381b5ec427b1f', 'hex'), Buffer.from('4a131c81070358455c5728f20e95452f', 'hex')];
    this.out(EX.MAIN, 0, [[PL.SA, Buffer.concat([sa.subarray(0, 8), p])], ...vids.map(v => [PL.VID, v]), note(32771, '1'), note(32773, LOGIN_MD5)], true);
  }
  ke(gi, ni) {
    const dh = crypto.getDiffieHellman('modp2'); dh.generateKeys();
    const gr = pad128(dh.getPublicKey()), nr = crypto.randomBytes(20), g = pad128(dh.computeSecret(gi)), ck = Buffer.concat([this.i, this.r]);
    this.gi = Buffer.from(gi); this.gr = gr;
    this.skeyid = this.prf(Buffer.concat([ni, nr]), g);
    this.skd = this.prf(this.skeyid, g, ck, Buffer.from([0]));
    this.ska = this.prf(this.skeyid, this.skd, g, ck, Buffer.from([1]));
    const ske = this.prf(this.skeyid, this.ska, g, ck, Buffer.from([2]));
    const k1 = this.prf(ske, Buffer.from([0])), k2 = this.prf(ske, k1);
    this.key = Buffer.concat([k1, k2]).subarray(0, 32);
    this.iv.set(0, this.hash(this.gi, gr).subarray(0, 16));
    const natd = port => this.hash(this.i, this.r, Buffer.alloc(4), u16(port));
    this.out(EX.MAIN, 0, [[PL.KE, gr], [PL.NONCE, nr], [PL.NATD, natd(NATT)], [PL.NATD, natd(0)]], true);
  }
  id(list) {
    for (const [t, d] of list) if (t === PL.NOTIFY) debug('bildirim', d.readUInt16BE(6).toString(16), d.subarray(8 + d[5]).toString('latin1'));
    const id = Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.from(HOST.split('.').map(Number))]);
    const h = this.prf(this.skeyid, this.gr, this.gi, this.r, this.i, this.saI, id);
    const sig = crypto.privateEncrypt({ key: KEY, padding: crypto.constants.RSA_PKCS1_PADDING }, h);
    this.out(EX.MAIN, 0, [[PL.ID, id], [PL.CERT, Buffer.concat([Buffer.from([4]), DER])], [PL.SIG, sig]]);
    this.step = 'KULLANICI';
    this.cfg(1, short(A.TYPE, 0), long(A.USER, Buffer.alloc(0)));
  }
  config(id, p) {
    const kind = p[0], ident = p.subarray(2, 4), a = new Map(attrs(p.subarray(4)));
    if (kind === 4) return debug('onay');
    if (kind === 1) return this.officeMode(id, ident);
    if (kind !== 2) return;
    const val = t => (Buffer.isBuffer(a.get(t)) ? a.get(t).toString('latin1').replace(/\0+$/, '') : '');
    if (this.step === 'KULLANICI') { this.user = val(A.USER); this.step = 'SIFRE'; return this.question('password: ', { id: 'CPSC_RADIUS_ENTER_PASSWORD', challenge: true }); }
    if (this.step === 'SIFRE') {
      debug('GELEN SIFRE', JSON.stringify(val(A.PASS)));
      const right = val(A.PASS) === SIFRE, good = right && this.user in USERS, code = good && USERS[this.user];
      log({ olay: 'GIRIS', user: this.user, sifre: right ? 'dogru' : 'yanlis', sonuc: !good ? 'red' : code ? 'kod istendi' : 'kabul' });
      if (!code) return setTimeout(() => this.result(good), 300);
      this.step = 'KOD';
      log({ olay: 'SMS' });
      return this.question('Please enter SecurifyID SMS OTP: ', { challenge: true });
    }
    if (this.step === 'KOD') {
      const good = val(A.PASS) === KOD;
      log({ olay: 'KOD', user: this.user, dogru: good });
      return setTimeout(() => this.result(good), 300);
    }
  }
  officeMode(id, ident) {
    const ip = s => Buffer.from(s.split('.').map(Number));
    this.session = crypto.randomBytes(16).toString('hex');
    this.cfgOut(id, 2, ident, long(1, ip('198.51.100.10')), long(2, ip('255.255.255.0')), long(5, u32(120)), long(0x4005, u32(0)),
      long(0x4047, text('yes entitled')), long(0x4048, text('false')), long(0x4049, text('CCC session establishment finished successfully')), long(0x404a, u32(1003)), long(0x404b, u32(30)), long(0x404c, text('true')), long(0x4045, Buffer.concat([text(this.session), Buffer.alloc(8)])));
  }
  quick(id, list) {
    const find = t => (list.find(p => p[0] === t) || [])[1], sa = find(PL.SA), ni = find(PL.NONCE);
    if (!sa) return log({ olay: 'TUNEL', user: this.user });   // QM3: anlasma bitti
    const prop = sa.subarray(8), n = prop[6], first = unchain(3, prop.subarray(8 + n))[0];
    debug('ESP', prop.subarray(0, 8 + n).toString('hex'), first[1].toString('hex'));
    const t = Buffer.concat([Buffer.from([0, 0]), u16(first[1].length + 4), first[1]]);
    const p = Buffer.concat([Buffer.from([0, 0]), u16(8 + 4 + t.length), Buffer.from([prop[4], prop[5], 4, 1]), crypto.randomBytes(4), t]);
    const rest = [[PL.SA, Buffer.concat([sa.subarray(0, 8), p])], [PL.NONCE, crypto.randomBytes(20)], ...list.filter(x => x[0] === PL.ID).map(x => [PL.ID, x[1]])];
    this.out(EX.QUICK, id, [[PL.HASH, this.prf(this.ska, u32(id), ni, chain(rest))], ...rest]);
  }
}
function ike(msg, send) {
  if (msg.length < 28) return;
  const i = Buffer.from(msg.subarray(0, 8)), k = i.toString('hex');
  let s = sessions.get(k);
  if (!s) { if (!msg.subarray(8, 16).equals(Buffer.alloc(8))) return; sessions.set(k, s = new Session(i, send)); }
  s.send = send;
  try { s.receive(msg); } catch (e) { log({ olay: 'IKE hatasi', adim: s.step, hata: e.stack }); }
}

/** TCP uzerinden IKE: 4 bayt uzunluk, 4 bayt tur (1 komut, 2 IKE, 4 ESP). */
function tcpt(sock) {
  let buf = Buffer.alloc(0);
  const send = (type, d) => sock.writable && sock.write(Buffer.concat([u32(d.length), u32(type), d]));
  sock.on('data', d => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 8 && buf.length >= 8 + buf.readUInt32BE(0)) {
      const n = buf.readUInt32BE(0), type = buf.readUInt32BE(4), data = buf.subarray(8, 8 + n);
      buf = buf.subarray(8 + n);
      debug('tcpt', type, n);
      if (type === 1) send(1, Buffer.concat([u32(0), u32(1)])); else if (type === 2) ike(data, m => send(2, m));
    }
  });
}

const server = net.createServer(sock => {
  sock.on('error', () => {});
  sock.once('data', d => { sock.pause(); sock.unshift(d); if (d[0] === 0x16) https(sock); else tcpt(sock); process.nextTick(() => sock.resume()); });
});
const udp = dgram.createSocket('udp4');
udp.on('message', (m, from) => {
  const send = d => udp.send(d, from.port, from.address);
  // Once UDP yolu acik mi diye yoklar: 16 sifir, 16 rastgele bayt. Cevapta ayni rastgele deger beklenir.
  if (m.length === 32 && m.subarray(0, 16).equals(Buffer.alloc(16))) return send(Buffer.concat([Buffer.alloc(8), u32(from.port), u32(NATT), m.subarray(16)]));
  if (m.length > 32 && m.readUInt32BE(0) === 0) ike(m.subarray(4), d => send(Buffer.concat([Buffer.alloc(4), d])));
});
udp.on('error', e => log({ olay: 'UDP hatasi', hata: e.code || e.message }));
if (require.main === module) udp.bind(NATT, HOST, () => server.listen(PORT, HOST, () => log({ olay: 'HAZIR', parmakizi: PRINT })));
module.exports = { SIFRE, KOD, LOG, HOST };
