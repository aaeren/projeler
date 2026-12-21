// Projeler.exe'nin giris noktasi (Node "single executable application", exe/derle.js uretir).
// Exe'nin icindeki dosyalari %LOCALAPPDATA%\Projeler\uygulama\<surum> altina acar ve oradan calistirir:
// PowerShell betikleri diskte olmali. Mac'te dosyalar Projeler.app'in icinde acik durur (exe/derle-mac.sh). Kaynak klasorden de calisir: node exe/baslat.js (Mac'te Projeler.command bunu yapar)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

let sea = null;
try { sea = require('node:sea'); } catch { /* eski node */ }
const inSea = !!(sea && sea.isSea());

function unpack() {
  const man = JSON.parse(sea.getAsset('manifest.json', 'utf8'));
  const dir = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Projeler', 'uygulama', man.hash);
  if (!fs.existsSync(path.join(dir, '.tamam'))) {
    for (const f of man.files) {
      const to = path.join(dir, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, Buffer.from(sea.getAsset(f)));
    }
    fs.writeFileSync(path.join(dir, '.tamam'), man.version);
  }
  return dir;
}

const files = () => (process.platform === 'darwin' ? path.join(path.dirname(process.execPath), '..', 'Resources', 'app') : unpack());
const load = inSea ? require('node:module').createRequire(path.join(files(), 'exe', 'baslat.js')) : require;
const flags = process.argv.slice(1).filter(a => a.startsWith('--'));
load('./uygulama.js').main(flags, inSea ? [] : [__filename]).catch(e => {
  const base = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : process.env.LOCALAPPDATA || os.tmpdir();
  try { fs.mkdirSync(path.join(base, 'Projeler'), { recursive: true }); fs.appendFileSync(path.join(base, 'Projeler', 'uygulama.log'), `${new Date().toISOString()} baslamadi ${e.stack}\n`); } catch { /* yok */ }
  process.exitCode = 1;
});
