// node exe/derle.js  →  dist/Projeler.exe
// Node'un "single executable application" ozelligiyle tek dosya: icinde Node, panel ve VPN betikleri var,
// calistiran bilgisayarda Node, VS Code ya da baska bir kurulum gerekmez. Once bir kez: cd exe && npm install
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');
const WORK = path.join(OUT, 'yapim');
const EXE = path.join(OUT, 'Projeler.exe');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
// Exe'ye girenler. telefon.js, liste.js ve eklenti.js VS Code'a ozel, girmez. Adinda mac olanlar yalnizca istendikleri icin var, calismazlar.
const FILES = ['cekirdek.js', 'mac.js', 'vpn.js', 'vpn-ortak.js', 'vpn-mac.js', 'forti.js', 'forti.ps1', 'checkpoint.js', 'checkpoint-mac.js', 'checkpoint.ps1',
  'panel/panel.js', 'panel/panel.css', 'simge.png', 'package.json', 'exe/uygulama.js', 'exe/baslat.js'];
const version = require('../package.json').version;
/** Projeler.app'e girenler (exe/derle-mac.sh). */
const macFiles = () => { checkRequires(); return [...FILES.filter(f => !f.endsWith('.ps1')), 'forti.jxa', 'checkpoint.exp']; };

/** Exe'ye giren her dosyanin require ettigi yerel dosya da exe'de olmali. */
function checkRequires() {
  for (const f of FILES.filter(x => x.endsWith('.js') && !x.startsWith('panel/'))) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const [, rel] of text.matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) {
      const dep = path.relative(ROOT, path.join(ROOT, path.dirname(f), rel)).replace(/\\/g, '/');
      if (!FILES.includes(dep)) throw new Error(`${f} ${rel} dosyasini istiyor ama exe'ye girmiyor`);
    }
  }
}

/** PE basligi: bolumler ust uste binmiyor, SizeOfImage dogru, veri dizinleri bolum icinde, relocation bloklari okunuyor. */
function checkPe(b) {
  const errs = [];
  const pe = b.readUInt32LE(0x3c), nsec = b.readUInt16LE(pe + 6), optSize = b.readUInt16LE(pe + 20), opt = pe + 24;
  if (b.readUInt32LE(pe) !== 0x4550 || b.readUInt16LE(opt) !== 0x20b) return ['PE32+ degil'];
  const align = b.readUInt32LE(opt + 32), image = b.readUInt32LE(opt + 56);
  const dd = i => ({ rva: b.readUInt32LE(opt + 112 + i * 8), size: b.readUInt32LE(opt + 116 + i * 8) });
  const secs = [...Array(nsec)].map((_, i) => { const s = pe + 24 + optSize + i * 40; return { name: b.toString('latin1', s, s + 8).replace(/\0+$/, ''), vsize: b.readUInt32LE(s + 8), va: b.readUInt32LE(s + 12), rawSize: b.readUInt32LE(s + 16), raw: b.readUInt32LE(s + 20) }; });
  const last = secs[secs.length - 1];
  if (Math.ceil((last.va + last.vsize) / align) * align !== image) errs.push('SizeOfImage');
  secs.forEach((s, i) => { if (i && s.va < secs[i - 1].va + secs[i - 1].vsize) errs.push(`${s.name} ust uste`); if (s.raw + s.rawSize > b.length) errs.push(`${s.name} dosyayi asiyor`); });
  const at = (rva, size) => secs.find(x => rva >= x.va && rva + size <= x.va + Math.max(x.vsize, x.rawSize));
  for (const i of [0, 1, 2, 3, 5, 6, 9, 10, 12]) { const d = dd(i); if (d.rva && d.size && !at(d.rva, d.size)) errs.push(`veri dizini ${i} bolum disinda`); }
  const r = dd(5), s = at(r.rva, r.size);
  if (!s) return [...errs, 'relocation dizini yok'];
  for (let off = r.rva - s.va + s.raw, end = off + r.size, n = 0; off < end; n++) {
    const va = b.readUInt32LE(off), size = b.readUInt32LE(off + 4);
    if (size < 8 || off + size > end || va >= image) { errs.push(`relocation blogu ${n} bozuk`); break; }
    off += size;
  }
  return errs;
}

async function main() {
  if (process.platform !== 'win32') throw new Error('Tek dosyalik exe yalnizca Windows icin. Mac\'te: bash exe/derle-mac.sh');
  checkRequires();
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });

  // Surum klasoru: icerik degisince exe dosyalari yeni bir klasore acar, eskisinin uzerine yazmaz.
  const h = crypto.createHash('sha256');
  for (const f of FILES) h.update(f).update(fs.readFileSync(path.join(ROOT, f)));
  const hash = `${version}-${h.digest('hex').slice(0, 10)}`;
  fs.writeFileSync(path.join(WORK, 'manifest.json'), JSON.stringify({ version, hash, files: FILES }));

  const assets = { 'manifest.json': path.join(WORK, 'manifest.json') };
  for (const f of FILES) assets[f] = path.join(ROOT, f);
  const blob = path.join(WORK, 'sea.blob');
  fs.writeFileSync(path.join(WORK, 'sea.json'), JSON.stringify({
    main: path.join(ROOT, 'exe', 'baslat.js'), output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, assets }, null, 2));
  execFileSync(process.execPath, ['--experimental-sea-config', path.join(WORK, 'sea.json')], { stdio: 'inherit' });

  const exe = path.join(WORK, 'Projeler.exe');
  fs.copyFileSync(process.execPath, exe);

  // Sira onemli: once blob. postject (LIEF) kaynak bolumunu dosyanin sonuna tasir; resedit ancak ondan sonra
  // yalnizca o bolume dokunur. Ters sirada resedit node.exe'nin .reloc bolumunu bozuyor, exe acilmiyordu.
  // "The signature seems corrupted" uyarisi beklenir: Node'un imzasi degisen dosyada gecersiz kalir.
  await require('postject').inject(exe, 'NODE_SEA_BLOB', fs.readFileSync(blob), { sentinelFuse: FUSE, overwrite: true });

  // Simge ve dosya bilgisi. Gecersiz kalan imza silinir.
  const R = await require('resedit/cjs').load();
  const pe = R.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true });
  const res = R.NtExecutableResource.from(pe);
  const icon = R.Data.IconFile.from(fs.readFileSync(path.join(ROOT, 'simge.ico')));
  const group = R.Resource.IconGroupEntry.fromEntries(res.entries)[0];
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group ? group.id : 1, group ? group.lang : 1033, icon.icons.map(i => i.data));
  const vi = R.Resource.VersionInfo.fromEntries(res.entries)[0];
  const [a, b, c] = version.split('.').map(Number);
  vi.setFileVersion(a, b, c, 0);
  vi.setProductVersion(a, b, c, 0);
  for (const lang of vi.getAllLanguagesForStringValues()) {
    vi.setStringValues(lang, { ProductName: 'Projeler', FileDescription: 'Projeler: SAP GUI ve VPN', InternalName: 'Projeler', OriginalFilename: 'Projeler.exe', FileVersion: version, ProductVersion: version });
    vi.removeStringValue(lang, 'CompanyName');
  }
  vi.outputToResourceEntries(res.entries);
  res.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));

  // Denetim (Akilli Uygulama Denetimi imzasiz exe'yi engellerse exe ancak boyle sinanir):
  // blob ve acilmis sigorta yerinde mi, PE yapisi ve relocation bloklari tutarli mi.
  const bin = fs.readFileSync(exe);
  if (!bin.includes(Buffer.from(`${FUSE}:1`))) throw new Error('SEA sigortasi acilmamis');
  const check = R.NtExecutableResource.from(R.NtExecutable.from(bin, { ignoreCert: true }));
  if (!check.entries.some(e => e.id === 'NODE_SEA_BLOB')) throw new Error('NODE_SEA_BLOB kaynagi yok');
  const bad = checkPe(bin);
  if (bad.length) throw new Error(`PE yapisi bozuk: ${bad.join('; ')}`);

  fs.copyFileSync(exe, EXE);
  fs.rmSync(WORK, { recursive: true, force: true });
  console.log(`${EXE}  ${(fs.statSync(EXE).size / 1048576).toFixed(1)} MB  surum ${hash}`);
}

if (require.main === module) main().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
module.exports = { FILES, macFiles, checkPe };
