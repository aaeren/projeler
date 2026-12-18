#!/usr/bin/env node
// Panelin yaptigi islerin komut satiri hali. Claude uzaktan istendiginde bunu kullanir. Sifre hicbir zaman yazdirilmaz.
'use strict';
const c = require('./cekirdek.js');
const vpn = require('./vpn.js');

const HELP = `Kullanım:
  node sap.js                 sistemler: ulaşılıyor mu, SAP Logon kaydı, VPN
  node sap.js gui <sistem>    SAP GUI'yi kayıtlı kullanıcıyla açar
  node sap.js vpn             VPN profilleri
  node sap.js vpn <profil> [kod]        FortiClient ve Check Point'te bağlanır, öbürlerinde programı açar
  node sap.js vpn-kod <profil> <kod>    kod bekleyen bağlantıya kodu verir
  node sap.js vpn-kes                   bağlı VPN'i keser
  Mac'te VPN'e otomatik giriş yok: vpn <profil> yalnızca programı açar

  vpn --yine         başarısız denemeden sonra aynı şifreyle bir kez daha dener (yalnızca kullanıcı onaylarsa)
  vpn --sertifika    değişen sunucu sertifikasını kabul eder (yalnızca kullanıcı onaylarsa)`;

/** VPN'e baglanir. Kod gerekirse "vpn-kod" ile baska bir komuttan verilmesini bekler. */
async function connect(name, code, flags) {
  const r = await vpn.connect(name, {
    code, force: flags.includes('--yine'), acceptCert: flags.includes('--sertifika'), onStep: s => console.log(s),
    onCode: (_, __, { from, seconds }) => { console.log(`KOD BEKLENİYOR. ${from !== 'app' ? 'SMS ya da e-posta bilgisayara düşerse kendiliğinden okunur. ' : ''}${seconds ? `${seconds} saniye beklenir` : 'Sunucu 30 saniye içinde kapatabilir'}, vermek için: node sap.js vpn-kod ${name} <kod>`); return new Promise(() => {}); },
  });
  if (!r.ok) {
    console.log(`BAĞLANMADI: ${r.error}`);
    if (r.reason === 'locked') console.log('Yeniden denemek için kullanıcıya sor, onaylarsa --yine ekle.');
    if (r.reason === 'cert') console.log('Kullanıcıya sor, onaylarsa --sertifika ekle.');
    if (r.reason === 'other') console.log('Kullanıcıya sor, onaylarsa önce: node sap.js vpn-kes');
    return 1;
  }
  console.log(`${r.already ? 'ZATEN BAĞLI' : 'BAĞLANDI'}: ${r.name}`);
  if (r.on.length) console.log(`Ulaşılıyor: ${r.on.join(', ')}`);
  if (r.off.length) console.log(`Ulaşılamıyor: ${r.off.join(', ')}`);
  return 0;
}

async function main(argv) {
  const flags = argv.filter(a => a.startsWith('--')), [cmd, arg, extra] = argv.filter(a => !a.startsWith('--'));
  if (flags.some(f => !['--yine', '--sertifika'].includes(f))) { console.log(HELP); return 1; }
  if (cmd === 'vpn-kod' && arg && extra) {
    const r = vpn.giveCode(c.fold(arg), extra);
    console.log(r.ok ? 'KOD VERİLDİ, sonuç bağlantıyı başlatan komutta görünecek' : `OLMADI: ${r.error}`);
    return r.ok ? 0 : 1;
  }
  if (cmd === 'vpn-kes') {
    const r = await vpn.disconnect();
    console.log(!r.ok ? `KESİLMEDİ: ${r.error}` : r.already ? 'Bağlı bir VPN yok' : `KESİLDİ: ${r.name}`);
    return r.ok ? 0 : 1;
  }
  if (cmd === 'gui' && arg) {
    const r = await c.openGui(c.fold(arg));
    if (r.ok) { console.log(`AÇILDI: ${r.name} (${r.entry})${r.note ? `. ${r.note}` : ''}`); return 0; }
    console.log(`AÇILMADI: ${r.error}`);
    if (r.unreachable) {
      const s = await c.state();
      const name = c.norm(c.fold(arg));
      const v = [...s.vpns, ...s.detected].filter(x => x.systems.includes(name)).map(x => `${x.name} (${c.VPN_TYPES[x.type] || x.type})`);
      if (v.length) console.log(`VPN: ${v.join(', ')}`);
    }
    return 1;
  }
  const s = await c.state();
  if (s.errors.length) { console.log(`HATA: ${s.errors.join('; ')}`); return 1; }
  if (cmd === 'vpn') {
    const all = [...s.vpns, ...s.detected.map(d => ({ ...d, fresh: true }))];
    if (arg) {
      const v = all.find(x => x.name === c.fold(arg));
      if (!v) { console.log(`${arg} adında bir VPN yok. Olanlar: ${all.map(x => x.name).join(', ')}`); return 1; }
      if (c.canConnect(v)) return connect(v.name, extra, flags);
      const r = await c.openVpn(v.type);
      console.log(r.ok ? `AÇILDI: ${r.program}, bağlantı: ${v.tunnel || v.site}. Giriş otomatik değil${process.platform === 'darwin' ? '' : ['forticlient', 'checkpoint'].includes(v.type) ? ', panelde kullanıcı ve şifre kayıtlı değil' : ''}.` : `AÇILMADI: ${r.error}`);
      return r.ok ? 0 : 1;
    }
    const on = await c.reachability();
    for (const v of all) {
      console.log([v.name.padEnd(18), (c.VPN_TYPES[v.type] || v.type).padEnd(14), (v.systems.some(x => on[x]) ? 'bağlı görünüyor' : 'bağlı değil').padEnd(16),
        v.fresh ? 'bilgisi girilmemiş' : v.hasPassword ? 'şifre kayıtlı' : 'şifre yok', v.systems.join(',')].join('  '));
    }
    return 0;
  }
  if (cmd) { console.log(HELP); return 1; }
  const on = await c.reachability();
  for (const x of s.systems) {
    const v = [...s.vpns, ...s.detected].filter(y => y.systems.includes(x.name)).map(y => y.name);
    console.log([x.name.padEnd(14), (on[x.name] ? 'ulaşılıyor' : 'ulaşılamıyor').padEnd(13), (x.readOnly ? 'salt okunur' : 'yazılabilir').padEnd(12), (x.gui || x.auto || 'SAP Logon kaydı yok').padEnd(42), v.length ? `VPN: ${v.join(', ')}` : ''].join('  '));
  }
  return 0;
}

main(process.argv.slice(2)).then(code => process.exit(code), e => { console.log(`HATA: ${e.message}`); process.exit(1); });
