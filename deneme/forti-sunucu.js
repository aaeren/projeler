// Sahte FortiGate SSL VPN sunucusu: otomatik girisi musteriye dokunmadan denemek icin.
//   node forti-sunucu.js        https://127.0.0.1:10443 (yalnizca bu bilgisayar)
// Kullanicilar: tokensiz, tokenli (kod 123456), turkce. Sifreler: SIFRE, turkce icin TURKCE_SIFRE. Tunel acilmaz: dogru giris FortiClient tarafinda -14 ile biter.
// FORTI_DENEME_TUNEL=1 verilirse tunel de kurulur: FortiClient "baglandi" der, 10.99.0.0/16 aglarina giden paketler yutulur.
// Her istek gunluk dosyasina yazilir, giris denemesi sayisi oradan kesin gorulur.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DIR = process.env.FORTI_DENEME_DIR || path.join(os.tmpdir(), 'forti-deneme');
const PORT = Number(process.env.FORTI_DENEME_PORT) || 10443;
const LOG = path.join(DIR, 'sunucu.log');
const SIFRE = 'Dene"me\\1 {+^%~}&=#<a>$;,\x27!';
const TURKCE_SIFRE = 'Şifre ğıİöü€1';   // Windows'taki FortiClient otomatik giriste bunu bozuyor, Mac'teki bozmuyor
const KISI = { tokensiz: SIFRE, tokenli: SIFRE, turkce: TURKCE_SIFRE };
const KOD = '123456';

fs.mkdirSync(DIR, { recursive: true });
const key = path.join(DIR, 'key.pem'), cert = path.join(DIR, 'cert.pem');
if (!fs.existsSync(cert)) {
  const openssl = ['C:/Program Files/Git/mingw64/bin/openssl.exe', 'openssl'].find(p => p === 'openssl' || fs.existsSync(p));
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=forti-deneme', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
}
const TUNEL = process.env.FORTI_DENEME_TUNEL === '1';
const log = o => { const l = JSON.stringify({ t: new Date().toISOString(), ...o }); fs.appendFileSync(LOG, l + '\n'); console.log(l); };

const SALT = '5f3a9c1e';
/** FortiClient istegi "enc=" ile karartir: 8 karakter tohum, sonra MD5 zinciriyle XOR'lanmis uzunluk ve veri. */
function plain(body) {
  const m = /^enc=([0-9a-f]+)/i.exec(body);
  if (!m) return body;
  const data = Buffer.from(m[1].slice(8), 'hex');
  let k = crypto.createHash('md5').update(SALT + m[1].slice(0, 8) + 'GCC is the GNU Compiler Collection.').digest(), keys = k;
  while (keys.length < data.length) { k = crypto.createHash('md5').update(k).digest(); keys = Buffer.concat([keys, k]); }
  const p = Buffer.from(data.map((x, i) => x ^ keys[i]));
  return p.subarray(2, 2 + p.readUInt16LE(0)).toString('latin1');
}

// ------------------------------------------------------------------ tunel (PPP, TLS icinde)

const IP = { client: [10, 99, 1, 2], server: [10, 99, 1, 1], dns: [10, 99, 1, 1] };
const AYAR = `<?xml version='1.0' encoding='utf-8'?><sslvpn-tunnel ver='2' dtls='0' patch='1'><tunnel-method value='ppp' /><fos platform='FG100E' major='6' minor='04' patch='9' build='1966' branch='1966' /><client-config save-password='off' keep-alive='off' auto-connect='off' /><ipv4><dns ip='${IP.dns.join('.')}' domain='deneme.yerel' /><assigned-addr ipv4='${IP.client.join('.')}' /><split-tunnel-info><addr ip='10.99.0.0' mask='255.255.0.0' /></split-tunnel-info></ipv4><idle-timeout val='300' /><auth-timeout val='28800' /></sslvpn-tunnel>`;

/** FortiGate cercevesi: toplam uzunluk, 0x5050, icerik uzunlugu, PPP paketi. Yalnizca LCP ve IPCP konusur. */
function tunnel(sock, first) {
  let buf = first, up = false;
  const LCP = 0xc021, IPCP = 0x8021;
  const send = (proto, code, id, data = Buffer.alloc(0)) => {
    const p = Buffer.alloc(12 + data.length);
    p.writeUInt16BE(p.length, 0); p.writeUInt16BE(0x5050, 2); p.writeUInt16BE(p.length - 6, 4);
    p.writeUInt16BE(proto, 6); p[8] = code; p[9] = id; p.writeUInt16BE(4 + data.length, 10); data.copy(p, 12);
    sock.write(p);
  };
  const options = d => { const l = []; for (let i = 0; i + 1 < d.length && d[i + 1] >= 2; i += d[i + 1]) l.push(d.subarray(i, i + d[i + 1])); return l; };
  const packet = p => {
    if (p.readUInt16BE(0) === 0xff03) p = p.subarray(2);
    const proto = p.readUInt16BE(0), code = p[2], id = p[3], data = p.subarray(6, 2 + p.readUInt16BE(4));
    if (proto === 0x21) return;
    if (process.env.FORTI_DENEME_AYRINTI) log({ ppp: p.toString('hex').slice(0, 120) });
    if (proto === LCP) {
      if (code === 1) { send(LCP, 2, id, data); send(IPCP, 1, 1, Buffer.from([3, 6, ...IP.server])); }
      if (code === 9) send(LCP, 10, id, Buffer.concat([Buffer.from([1, 2, 3, 4]), data.subarray(4)]));
      if (code === 5) { send(LCP, 6, id); sock.end(); }
    } else if (proto === IPCP) {
      if (code === 4) return send(IPCP, 1, 2);   // sunucu adresini istemeyen program bos istegi kabul eder
      if (code !== 1) return;
      // Adres ve DNS'ler bizim verdigimiz gibi istenene kadar dogrusu soylenir.
      const want = { 3: IP.client, 129: IP.dns, 131: IP.dns }, opts = options(data);
      const reject = opts.filter(o => !want[o[0]]), wrong = opts.filter(o => want[o[0]] && !o.subarray(2).equals(Buffer.from(want[o[0]])));
      if (reject.length) return send(IPCP, 4, id, Buffer.concat(reject));
      if (wrong.length) return send(IPCP, 3, id, Buffer.concat(wrong.map(o => Buffer.from([o[0], 6, ...want[o[0]]]))));
      send(IPCP, 2, id, data);
      if (!up) { up = true; log({ olay: 'TUNEL', durum: 'acik' }); }
    } else send(LCP, 8, id, p);   // baska protokol yok
  };
  const read = () => { while (buf.length >= 6 && buf.length >= buf.readUInt16BE(0) && buf.readUInt16BE(0) > 6) { const n = buf.readUInt16BE(0); packet(buf.subarray(6, n)); buf = buf.subarray(n); } };
  sock.on('data', d => { buf = Buffer.concat([buf, d]); read(); });
  sock.on('close', () => log({ olay: 'TUNEL', durum: 'kapandi' }));
  send(LCP, 1, 1, Buffer.from([1, 4, 0x05, 0x4a, 5, 6, 1, 2, 3, 4]));
  read();
}

const pending = new Map();
function answer(req) {
  const u = new URL(req.path, 'https://x'), f = new URLSearchParams(plain(req.body));
  const text = (code, body, headers = {}) => ({ code, body, headers: { 'Content-Type': 'text/plain', ...headers } });
  const ok = () => text(200, 'ret=1,redir=/remote/hostcheck_install?auth_type=1&user=64656E656D65&&grpname=64656E656D65&portal=full-access&&rip=127.0.0.1&realm=', { 'Set-Cookie': `SVPNCOOKIE=${crypto.randomBytes(48).toString('base64')}; path=/; secure; httponly; SameSite=Strict;` });
  if (u.pathname === '/remote/logincheck') {
    const user = f.get('username');
    if (f.has('magic')) {   // FortiClient kodu da "credential" alaninda yollar
      const good = f.get('credential') === KOD && pending.delete(f.get('reqid'));
      log({ olay: 'KOD', user, dogru: good });
      return good ? ok() : text(200, 'ret=0,redir=/remote/login?&err=sslvpn_login_permission_denied&lang=en');
    }
    const good = !!KISI[user] && f.get('credential') === KISI[user];
    log({ olay: 'GIRIS', user, sifre: good ? 'dogru' : 'yanlis', sonuc: !good ? 'red' : user === 'tokenli' ? 'kod istendi' : 'kabul', ...(!good && { gelen: f.get('credential') }) });
    if (!good) return text(200, 'ret=0,redir=/remote/login?&err=sslvpn_login_permission_denied&lang=en');
    if (user !== 'tokenli') return ok();
    const id = String(Date.now() % 1e8); pending.set(id, user);
    // FortiClient kod sorusunu yalnizca bu HTML formundan anliyor, "ret=2,..." metnini taniyamiyor.
    const hidden = { magic: `1-${id}`, username: user, reqid: id, grpid: '0,1,1' };
    return { code: 200, headers: { 'Content-Type': 'text/html' }, body: `<html><body><FORM ACTION="/remote/logincheck" method="POST"><TABLE><TR align=center valign=middle><TD colspan=2><b>Please enter your token code</b></TD></TR>${Object.entries(hidden).map(([k, v]) => `<INPUT TYPE="hidden" NAME="${k}" VALUE="${v}">`).join('')}<INPUT TYPE="password" NAME="credential"></TABLE></FORM></body></html>` };
  }
  if (u.pathname === '/remote/info') return { code: 200, headers: { 'Content-Type': 'text/xml' }, body: "<?xml version='1.0' encoding='utf-8'?><info><api encmethod='0' salt='" + SALT + "' remoteauthtimeout='60' f='4df' /></info>" };
  if (u.pathname === '/remote/login') return { code: 200, headers: { 'Content-Type': 'text/html' }, body: '<html><body><form action="/remote/logincheck" method="post"><input name="username"><input name="credential" type="password"></form></body></html>' };
  if (TUNEL && u.pathname === '/remote/fortisslvpn_xml') return { code: 200, headers: { 'Content-Type': 'text/xml' }, body: AYAR };
  // FortiClient tunelden once bu sayfadaki gizli alanlardan surumu ve rotalari okur.
  if (u.pathname === '/remote/fortisslvpn') return { code: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: '<!-- SSL-VPN protocol version:\nfortisslvpn.FGTversion = 1\n-->\n<input type="hidden" NAME="text6" VALUE="">' };
  if (/^\/remote\/(fortisslvpn|logout|index|hostcheck)/.test(u.pathname)) return text(200, 'ok');
  return text(404, 'yok');
}

const server = tls.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), minVersion: 'TLSv1' }, sock => {
  let buf = Buffer.alloc(0);
  sock.on('error', e => log({ olay: 'baglanti hatasi', hata: e.code || e.message }));
  const onData = d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const i = buf.indexOf('\r\n\r\n');
      if (i < 0) return;
      const [first, ...rest] = buf.subarray(0, i).toString('latin1').split('\r\n');
      const headers = Object.fromEntries(rest.map(l => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
      const n = Number(headers['content-length'] || 0);
      if (buf.length < i + 4 + n) return;
      const body = buf.subarray(i + 4, i + 4 + n).toString('utf8');
      buf = buf.subarray(i + 4 + n);
      const [method, p] = first.split(' ');
      log({ istek: `${method} ${p}`, ...(body && { govde: plain(body) }), ...(headers.cookie && { cerez: headers.cookie }) });
      if (TUNEL && p.startsWith('/remote/sslvpn-tunnel')) { sock.off('data', onData); return tunnel(sock, buf); }
      const r = answer({ path: p, body });
      const out = Buffer.from(r.body, 'utf8');
      sock.write(`HTTP/1.1 ${r.code} OK\r\n${Object.entries({ ...r.headers, 'Content-Length': out.length, Connection: 'keep-alive' }).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      sock.write(out);
    }
  };
  sock.on('data', onData);
});
server.on('tlsClientError', e => log({ olay: 'TLS hatasi', hata: e.code || e.message }));
if (require.main === module) server.listen(PORT, '127.0.0.1', () => log({ olay: 'HAZIR', port: PORT }));
module.exports = { SIFRE, TURKCE_SIFRE, KOD, LOG, PORT };
