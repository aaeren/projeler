// Yalnizca GitHub'in Mac makinesi icin: kodu ekrandaki bildirimden okumayi gercek Bildirim Merkezi ile dener.
//   node deneme/bildirim-dene-mac.js
// Kendi bilgisayarinda calistirma: ekrana deneme bildirimleri cikarir. Gercek mesajlara bakmaz.
'use strict';
const { spawnSync } = require('child_process');
if (process.env.GITHUB_ACTIONS !== 'true') { console.error('Yalnızca GitHub makinesinde çalışır'); process.exit(1); }
process.env.PROJELER_MAC_MESAJLAR = '/dev/null';
const { Messages } = require('../vpn-mac.js');
const { pickCode, fileTime } = require('../vpn-ortak.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = (title, text) => spawnSync('/usr/bin/osascript', ['-e', `display notification ${JSON.stringify(text)} with title ${JSON.stringify(title)}`]);

(async () => {
  // GitHub'in goruntusunde bildirimler kapali. Ilk bildirim hic gosterilmiyor, o burada harcanir.
  spawnSync('/bin/launchctl', ['load', '-w', '/System/Library/LaunchAgents/com.apple.notificationcenterui.plist']);
  await sleep(3000); say('deneme', 'deneme'); await sleep(2000);
  say('+90 000 000 00 00', 'Token code: 999999'); await sleep(1500);
  const m = new Messages('sms'), after = fileTime(Date.now());
  await m.started;   // ekranda duran eski kod buradan sonra sayilmaz
  say('DEPO', 'Kampanya kodu: 555555'); say('+90 000 000 00 00', 'Doğrulama kodunuz: 123456');
  let all = [], hit = null;
  for (let i = 0; i < 40 && !hit; i++) { await sleep(300); all = await m.send('sms', { after }); hit = pickCode(all, ''); }
  m.close();
  const ok = hit && hit.code === '123456' && hit.sender === '+900000000000';
  console.log(ok ? 'GECTI' : 'KALDI', JSON.stringify({ hit, all }));
  process.exit(ok ? 0 : 1);
})();
