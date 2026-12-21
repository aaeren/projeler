// Yalnizca GitHub'in Mac makinesi icin: kodu ekrandaki bildirimden okumayi gercek Bildirim Merkezi ile dener.
//   node deneme/bildirim-dene-mac.js
// Kendi bilgisayarinda calistirma: bildirim gonderen kucuk bir program kurar ve ekrana deneme bildirimleri cikarir. Gercek mesajlara bakmaz.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
if (process.env.GITHUB_ACTIONS !== 'true') { console.error('Yalnızca GitHub makinesinde çalışır'); process.exit(1); }
process.env.PROJELER_MAC_MESAJLAR = '/dev/null';
const { Messages } = require('../vpn-mac.js');
const { pickCode, fileTime } = require('../vpn-ortak.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sh = (exe, ...a) => { const r = spawnSync(exe, a, { encoding: 'utf8' }); if (r.status) throw new Error(`${exe}: ${r.stderr || r.error}`); return r.stdout.trim(); };

// osascript'in "display notification" komutunu macOS 15 gostermiyor. Bu program bir uygulama gibi izin ister, izni asagida verilir.
const APP = path.join(os.homedir(), 'Applications', 'Bildirim Deneme.app');
function install() {
  const bin = path.join(APP, 'Contents', 'MacOS', 'bildirim'), src = path.join(os.tmpdir(), 'bildirim.swift');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  const info = { CFBundleIdentifier: 'dene.projeler.bildirim', CFBundleName: 'Bildirim Deneme', CFBundleExecutable: 'bildirim', CFBundlePackageType: 'APPL' };
  fs.writeFileSync(path.join(APP, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${Object.entries(info).map(([k, v]) => `<key>${k}</key><string>${v}</string>`).join('')}<key>LSUIElement</key><true/></dict></plist>`);
  fs.writeFileSync(src, `import Foundation
import UserNotifications
let a = CommandLine.arguments, c = UNUserNotificationCenter.current()
c.requestAuthorization(options: [.alert]) { ok, _ in
  if !ok || a.count < 3 { exit(ok ? 0 : 1) }
  let n = UNMutableNotificationContent(); n.title = a[1]; n.body = a[2]
  c.add(UNNotificationRequest(identifier: UUID().uuidString, content: n, trigger: nil)) { _ in exit(0) }
}
RunLoop.main.run(until: Date(timeIntervalSinceNow: 60))
`);
  sh('/usr/bin/swiftc', '-o', bin, src);
  sh('/usr/bin/codesign', '-s', '-', '--force', APP);
  sh('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', '-f', APP);
}
const say = (...a) => sh('/usr/bin/open', '-n', APP, '--args', ...a);
/** macOS'un "Bildirim Deneme bildirim gonderebilsin mi" sorusuna izin verir. */
const allow = () => sh('/usr/bin/osascript', '-l', 'JavaScript', '-e', `
ObjC.import('AppKit'); ObjC.import('ApplicationServices');
ObjC.bindFunction('AXUIElementCreateApplication', ['id', ['int']]);
ObjC.bindFunction('AXUIElementCopyAttributeValue', ['int', ['id', 'id', 'id *']]);
ObjC.bindFunction('AXUIElementCopyActionNames', ['int', ['id', 'id *']]);
ObjC.bindFunction('AXUIElementPerformAction', ['int', ['id', 'id']]);
const attr = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
const kids = (el, n) => { const l = attr(el, n || 'AXChildren'), out = []; for (let i = 0; l && i < Number(l.count); i++) out.push(l.objectAtIndex(i)); return out; };
function find(el) {
  if (kids(el).some(k => /Bildirim Deneme/.test(String(ObjC.unwrap(attr(k, 'AXValue')))))) {
    const r = Ref(); $.AXUIElementCopyActionNames(el, r);
    const name = (ObjC.deepUnwrap(r[0]) || []).find(n => n.startsWith('Name:Allow\\n'));
    if (name) return $.AXUIElementPerformAction(el, $(name)) === 0;
  }
  return kids(el).some(find);
}
const l = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.apple.notificationcenterui');
Number(l.count) && kids($.AXUIElementCreateApplication(l.objectAtIndex(0).processIdentifier), 'AXWindows').some(find) ? 'izin verildi' : ''`);

(async () => {
  spawnSync('/bin/launchctl', ['load', '-w', '/System/Library/LaunchAgents/com.apple.notificationcenterui.plist']);   // GitHub'in goruntusunde kapali
  install();
  let asked = true;   // program, izin sorusu cevaplaninca kapanir
  spawn('/usr/bin/open', ['-n', '-W', APP]).on('exit', () => { asked = false; });
  for (let i = 0; i < 40 && asked; i++) { await sleep(500); allow(); }
  if (asked) throw new Error('macOS bildirim izni verilemedi');
  say('+90 000 000 00 00', 'Token code: 999999'); await sleep(2000);
  const m = new Messages('sms'), after = fileTime(Date.now());
  await m.started;   // ekranda duran eski kod buradan sonra sayilmaz
  say('DEPO', 'Kampanya kodu: 555555'); say('+90 000 000 00 00', 'Doğrulama kodunuz: 123456');
  let all = [], hit = null;
  for (let i = 0; i < 40 && !hit; i++) { await sleep(300); all = await m.send('sms', { after }); hit = pickCode(all, ''); }
  m.close();
  const good = hit && hit.code === '123456' && hit.sender === '+900000000000';
  console.log(good ? 'GECTI' : 'KALDI', JSON.stringify({ hit, all }));
  process.exit(good ? 0 : 1);
})().catch(e => { console.log('KALDI', e.message); process.exit(1); });
