// Sahte FortiGate SSL VPN sunucusu: otomatik girisi musteriye dokunmadan denemek icin.
//   node forti-sunucu.js        https://127.0.0.1:10443 (yalnizca bu bilgisayar)
// Kullanicilar: tokensiz, tokenli (kod 123456). Sifre: SIFRE. Tunel acilmaz: dogru giris FortiClient tarafinda -14 ile biter.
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
const SIFRE = 'Dene"me\\1 {+^%~}&=#<a>$;,\x27!';   // FortiClient Turkce harfleri bozuyor, o yuzden yalnizca ASCII
const KOD = '123456';

fs.mkdirSync(DIR, { recursive: true });
const key = path.join(DIR, 'key.pem'), cert = path.join(DIR, 'cert.pem');
if (!fs.existsSync(cert)) {
  const openssl = ['C:/Program Files/Git/mingw64/bin/openssl.exe', 'openssl'].find(p => p === 'openssl' || fs.existsSync(p));
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=forti-deneme', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
}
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
    const good = f.get('credential') === SIFRE && ['tokensiz', 'tokenli'].includes(user);
    log({ olay: 'GIRIS', user, sifre: f.get('credential') === SIFRE ? 'dogru' : 'yanlis', sonuc: !good ? 'red' : user === 'tokenli' ? 'kod istendi' : 'kabul', ...(f.get('credential') === SIFRE ? {} : { gelen: f.get('credential') }) });
    if (!good) return text(200, 'ret=0,redir=/remote/login?&err=sslvpn_login_permission_denied&lang=en');
    if (user === 'tokensiz') return ok();
    const id = String(Date.now() % 1e8); pending.set(id, user);
    // FortiClient kod sorusunu yalnizca bu HTML formundan anliyor, "ret=2,..." metnini taniyamiyor.
    const hidden = { magic: `1-${id}`, username: user, reqid: id, grpid: '0,1,1' };
    return { code: 200, headers: { 'Content-Type': 'text/html' }, body: `<html><body><FORM ACTION="/remote/logincheck" method="POST"><TABLE><TR align=center valign=middle><TD colspan=2><b>Please enter your token code</b></TD></TR>${Object.entries(hidden).map(([k, v]) => `<INPUT TYPE="hidden" NAME="${k}" VALUE="${v}">`).join('')}<INPUT TYPE="password" NAME="credential"></TABLE></FORM></body></html>` };
  }
  if (u.pathname === '/remote/info') return { code: 200, headers: { 'Content-Type': 'text/xml' }, body: "<?xml version='1.0' encoding='utf-8'?><info><api encmethod='0' salt='" + SALT + "' remoteauthtimeout='60' f='4df' /></info>" };
  if (u.pathname === '/remote/login') return { code: 200, headers: { 'Content-Type': 'text/html' }, body: '<html><body><form action="/remote/logincheck" method="post"><input name="username"><input name="credential" type="password"></form></body></html>' };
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
module.exports = { SIFRE, KOD, LOG, PORT };
