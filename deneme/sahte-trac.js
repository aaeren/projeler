#!/usr/bin/env node
// Check Point'in Mac'teki komut satiri programinin (trac) taklidi, test.js kullanir. Yazilari gercek programin metinleri, sirasi
// belgesindeki gibi. Gercek programin her surumde boyle davrandigini gostermez: checkpoint-mac.js gercek trac ile denenmedi.
// Kopyalandigi klasordeki ayar.json: { site, pass, code, soru, hata, parmak }
//   soru: 'hepsi' (kullanici ve sifre), 'sifre' (kullanici programda kayitli), 'yok' (bilgileri yalnizca komut satirindan alir)
//   red: 'biter' ya da 'sorar' (yanlis sifrede sifreyi yeniden sorar), hata: sunucuya ulasilamadi yazisi, parmak: yeni parmak izi
// Yaptigi isleri is.txt'ye yazar. Sifreyi yazmaz.
'use strict';
const fs = require('fs');
const path = require('path');
const at = f => path.join(__dirname, f), set = JSON.parse(fs.readFileSync(at('ayar.json'), 'utf8'));
const [cmd, ...rest] = process.argv.slice(2), arg = k => { const i = rest.indexOf(k); return i < 0 ? '' : rest[i + 1]; };
const did = s => fs.appendFileSync(at('is.txt'), `${s}\n`);
const status = s => { if (s) fs.writeFileSync(at('durum.txt'), s); try { return fs.readFileSync(at('durum.txt'), 'utf8'); } catch { return 'Idle'; } };
const say = s => fs.writeSync(1, s);
const end = (s, st) => { say(s); if (st) status(st); process.exit(0); };
const denied = () => { did('red'); end('Connection could not be established: Access denied - wrong user name or password \n', 'Idle'); };

/** Uc birimden bir satir okur. hide: yazilan gorunmez. */
function line(hide) {
  process.stdin.setRawMode(hide);
  return new Promise(ok => {
    let s = '';
    const on = d => { s += d; if (!/[\r\n]/.test(s)) return; process.stdin.off('data', on).pause(); process.stdin.setRawMode(false); if (hide) say('\n'); ok(s.replace(/[\r\n]+$/, '')); };
    process.stdin.on('data', on).resume();
  });
}
const ask = (what, hide) => { const l = line(hide); say(`\tEnter ${what}:`); return l; };

async function connect() {
  if (status() !== 'Idle') end('Connection could not be established - A previous connection is currently on progress\n');
  did(`connect${arg('-u') ? ' -u' : ''}`);
  if (!process.stdout.isTTY) did('uc birim yok');
  status('Connecting');
  setInterval(() => { if (status() === 'Idle') { did('iptal'); end('\nConnection was canceled.\n'); } }, 50);
  say(`Connecting to ${arg('-s')}...............\n`);
  if (set.hata) end(`Connection could not be established: ${set.hata}\n`, 'Idle');
  if (set.parmak) {
    const l = line(false);
    say(`(*) The site's fingerprint has changed from the original one.\n    New fingerprint is:\n    ${set.parmak}\n\nBy clicking 'Y' you are confirming the connection to the site. Do you approve?`);
    if (!/^y$/i.test(await l)) { did('onaylanmadi'); end('\nConnection was canceled.\n', 'Idle'); }
    did('onaylandi');
  }
  let user = arg('-u'), pass = arg('-p');
  if (!user && set.soru === 'yok') end('Username and password are missing\n', 'Idle');
  if (!user) { user = set.soru === 'sifre' ? 'kayitli' : await ask('username', false); pass = await ask('password', true); }
  did(`giris ${user}`);
  if (pass !== set.pass) { if (set.red === 'sorar') { did('red'); await ask('password', true); did('ikinci sifre'); } denied(); }
  if (set.code) {
    say('\tChallenge: Please enter SMS OTP\n');
    const ok = await ask('response', false) === set.code;
    did(`kod ${ok ? 'dogru' : 'yanlis'}`);
    if (!ok) denied();
  }
  end('Authentication done\nConnection was successfully established\n', 'Connected');
}

if (cmd === 'info') end(`\nTrac connections:\n\nConn ${set.site}:\n\tgw: gw\n\tstatus: ${status()}\n\tactive site: true\n\tgateway list: \n\n`);
else if (cmd === 'disconnect') { did('disconnect'); end(status() === 'Connected' ? 'Connection was successfully disconnected\n' : '', 'Idle'); }
else if (cmd === 'connect') connect();
else end('Failed to parse arguments\n');
