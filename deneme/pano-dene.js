// node deneme/pano-dene.js — sifre kopyalamayi gercek Windows panosuyla dener. Ayri bir pencere istasyonunda calisir
// (ayri-pano.ps1), kullanicinin panosuna dokunmaz. Sifreler uydurma, ayarlar gecici klasorde.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const INNER = process.env.PROJELER_PANO_DENE;
if (!INNER) {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'projeler-pano-')), out = path.join(T, 'cikti.txt');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'ayri-pano.ps1'), '-Command', `"${process.execPath}" "${__filename}"`, '-Out', out],
    { env: { ...process.env, PROJELER_PANO_DENE: T, SAP_SYSTEMS_FILE: path.join(T, 'systems.json') }, encoding: 'utf8', windowsHide: true });
  console.log(((fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '') + r.stderr).trim());
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  process.exitCode = r.status === 0 ? 0 : 1;
} else {
  const c = require('../cekirdek.js');
  /** Panodaki metin ve bicim adlari, baska bir surecten okunur: kopyalayan PowerShell o sirada bitmistir. */
  const read = async () => JSON.parse(Buffer.from(await c.powershell(`Add-Type -AssemblyName System.Windows.Forms
    $o=[Windows.Forms.Clipboard]::GetDataObject()
    [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -Compress @{ text=[Windows.Forms.Clipboard]::GetText(); formats=@($o.GetFormats($false)) })))`), 'base64').toString('utf8'));
  (async () => {
    const hard = ' Şif"re\\1 €$`%&\' ğ😀 ';
    const [enc, enc2] = await c.protectAll([hard, 'vpn şifresi']);
    c.updateJson(c.P.systems, () => ({ systems: { a: { url: 'https://10.0.0.1', user: 'U', passwordEnc: enc }, duz: { user: 'U', password: 'Düz 1' }, ref: { user: 'U', password: 'env:PANO_DENE' }, yok: { user: 'U' },
      bozuk: { user: 'U', passwordEnc: enc.slice(0, -8) }, mac: { user: 'U', passwordEnc: 'mac1:AAAA' } } }));
    c.updateJson(c.P.vpn, () => ({ v: { user: 'u', passwordEnc: enc2 } }));
    const timed = async () => { const t0 = Date.now(); await c.copySecret({ kind: 'sap', name: 'a' }); return Date.now() - t0; };
    const first = await timed();
    await new Promise(ok => setTimeout(ok, 2000));   // siradaki PowerShell acilsin
    const next = await timed();
    assert.deepStrictEqual(await read(), { text: hard, formats: ['ExcludeClipboardContentFromMonitorProcessing', 'UnicodeText'] });
    process.env.PANO_DENE = 'ortamdan';
    for (const [a, want] of [[{ kind: 'sap', name: 'duz' }, 'Düz 1'], [{ kind: 'sap', name: 'ref' }, 'ortamdan'], [{ kind: 'vpn', name: 'v' }, 'vpn şifresi'], [{ text: 'formda yazılan' }, 'formda yazılan']]) {
      await c.copySecret(a);
      assert.strictEqual((await read()).text, want);
    }
    // Ayni anda istenenler sirayla yapilir, sonuncusu kalir.
    await Promise.all([{ kind: 'sap', name: 'a' }, { kind: 'vpn', name: 'v' }, { text: 'sonuncu' }].map(c.copySecret));
    assert.strictEqual((await read()).text, 'sonuncu');
    // Olmayinca nedeni soylenir. Acilamayan sifrede pano bosalir, onceki sifre yapistirilmaz.
    delete process.env.PANO_DENE;
    for (const [name, why] of [['yok', /kayıtlı şifre yok/], ['ref', /PANO_DENE/], ['mac', /Mac'te kaydedilmiş/], ['olmayan', /kayıtlı şifre yok/], ['bozuk', /Windows hesabıyla açılamadı/]]) await assert.rejects(c.copySecret({ kind: 'sap', name }), why);
    assert.strictEqual((await read()).text, '');
    // Bekleyen PowerShell disaridan kapatilmissa yenisi acilir.
    await c.powershell(`Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} and Name='powershell.exe'" | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`);
    await new Promise(ok => setTimeout(ok, 1000));   // bittigi buraya da haber gelsin
    await c.copySecret({ kind: 'sap', name: 'a' });
    assert.strictEqual((await read()).text, hard);
    console.log(`pano: tamam (ilk kopyalama ${first} ms, sonraki ${next} ms)`);
  })().catch(e => { console.log(e.stack); process.exitCode = 1; });
}
