// VPN'e baglanma ve kesme: profilin programina gore dogru surucuyu secer. Panel, soldaki liste ve komut satiri bunu kullanir.
'use strict';
const c = require('./cekirdek.js');
const { giveCode } = require('./vpn-ortak.js');
const { MAC } = require('./mac.js');

const APPS = { forticlient: require('./forti.js'), checkpoint: require('./checkpoint.js') };

function typeOf(name) {
  const hit = Object.entries(c.readJson(c.P.vpn)).find(([k]) => c.norm(k) === c.norm(name));
  return hit ? hit[1].type : 'forticlient';   // profil yoksa hatayi surucu soyler
}

async function connect(name, opt) {
  const type = typeOf(name);
  if (MAC) return { ok: false, name, sent: false, reason: 'type', error: 'Mac\'te otomatik giriş yok, VPN programından bağlan' };
  if (!APPS[type]) return { ok: false, name, sent: false, reason: 'type', error: `${c.VPN_TYPES[type] || type} için otomatik giriş yok` };
  return { type, ...await APPS[type].connect(name, opt) };
}

/** type verilmezse bagli olan her VPN kesilir. */
async function disconnect(type) {
  if (MAC) return { ok: false, error: 'Mac\'te VPN programından kes' };
  const cut = [];
  for (const t of type ? [type] : Object.keys(APPS)) {
    const r = await APPS[t].disconnect();
    if (!r.ok) return r;
    if (!r.already) cut.push(r.name);
  }
  return cut.length ? { ok: true, name: cut.join(', ') } : { ok: true, already: true };
}

module.exports = { connect, disconnect, giveCode };
