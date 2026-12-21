'use strict';
(() => {
  const api = acquireVsCodeApi();
  // Exe kipi (exe/uygulama.js): VS Code yok. Ilerleme, kod ve onay sorulari sunucudan 'ui' olayi olarak gelir.
  const APP = window.PROJELER_UYGULAMA || null;
  const TYPES = [['forticlient', 'FortiClient'], ['globalprotect', 'GlobalProtect'], ['checkpoint', 'Check Point'], ['other', 'Diğer']];
  const OTPS = [['', 'Hayır'], ['sms', 'SMS'], ['mail', 'E-posta'], ['app', 'Uygulama']];
  const GROUPS = [['musteri', 'Müşteri', ''], ['urun', 'Ürün', ''], ['kisisel', 'Kişisel', ''], ['ortak', 'Ortak', '']];
  const HINT = { folders: 'Klasör ara, Enter ile aç', sap: 'Sistem, kullanıcı ya da adres ara', vpn: 'VPN ara' };

  // ---------------------------------------------------------------- yardimcilar

  let seq = 0;
  const waiting = new Map();
  const call = (cmd, args) => new Promise((ok, fail) => { const id = ++seq; waiting.set(id, { ok, fail }); api.postMessage({ id, cmd, args }); });
  window.addEventListener('message', ({ data: m }) => {
    if (m.event === 'changed') { refresh(); return; }
    if (m.event === 'ui') { onUi(m); return; }
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.fail(new Error(m.error)); else w.ok(m.result);
  });
  const attempt = async (fn, title = 'İşlem yapılamadı') => { try { return await fn(); } catch (e) { await ask(title, e.message, [['Tamam', 'primary', true]]); return undefined; } };

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false));
    return el;
  }
  // Windows'ta simgeler sistemin yazi tipinden gelir. Mac'te o yazi tipi yok, ayni isaretler cizilir (16x16, cizgi).
  const MAC = !!(APP && APP.mac);
  const DRAWN = {
    e716: 'M6 7.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6M1.8 13.2c0-2.3 1.9-3.9 4.2-3.9s4.2 1.6 4.2 3.9M10.6 7.2a2 2 0 1 0-.6-3.9M11.6 9.4c1.6.3 2.7 1.6 2.7 3.4',
    e7b8: 'M8 1.8 13.8 4.8v6.4L8 14.2 2.2 11.2V4.8zM2.2 4.8 8 7.8l5.8-3M8 7.8v6.4',
    e80f: 'M2 7.6 8 2.4l6 5.2M3.6 6.4v7.2h3.2V9.8h2.4v3.8h3.2V6.4',
    e90f: 'M10.9 2.3a3.6 3.6 0 0 0-4.5 4.6L2.1 11.2a1.8 1.8 0 0 0 2.6 2.6l4.3-4.3a3.6 3.6 0 0 0 4.6-4.5l-2.2 2.2-2.1-.6-.6-2.1z',
    e721: 'M6.8 11.2a4.4 4.4 0 1 0 0-8.8 4.4 4.4 0 0 0 0 8.8M10 10l4 4',
    e712: 'M3 8h.01M8 8h.01M13 8h.01',
    e8c8: 'M5.6 5.6h7.8v7.8H5.6zM10.4 5.6v-3H2.6v7.8h3',
    e7b3: 'M1.4 8S3.8 3.6 8 3.6 14.6 8 14.6 8 12.2 12.4 8 12.4 1.4 8 1.4 8M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    e8d7: 'M10.2 9.2a3.6 3.6 0 1 0-3.4-2.4L2 11.6V14h2.4v-1.6H6v-1.6h1.6zM11.2 4.8h.01',
    e77b: 'M8 7.6a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6M2.9 13.8c0-2.6 2.3-4 5.1-4s5.1 1.4 5.1 4z',
    e73e: 'M3 8.4 6.4 11.8 13 4.8',
    ed1a: 'M1.4 8S3.8 3.6 8 3.6 14.6 8 14.6 8 12.2 12.4 8 12.4 1.4 8 1.4 8M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4M2.6 13.4 13.4 2.6',
  };
  function drawn(g) {
    const code = g && g.codePointAt(0).toString(16), NS = 'http://www.w3.org/2000/svg';
    if (!DRAWN[code]) return g;
    const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    for (const [k, v] of Object.entries({ viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', 'stroke-width': code === 'e712' ? 2 : 1.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) s.setAttribute(k, v);
    p.setAttribute('d', DRAWN[code]);
    s.append(p);
    return s;
  }
  const icon = g => h('span', { class: 'icon', 'aria-hidden': 'true' }, MAC ? drawn(g) : g);
  const fold = s => String(s || '').replace(/[İIı]/g, 'i').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const match = (q, ...f) => { const all = fold(f.join(' ')); return fold(q).split(/\s+/).every(w => all.includes(w)); };
  const typeLabel = t => (TYPES.find(x => x[0] === t) || [t, t])[1];

  const toastEl = h('div', { id: 'toast', role: 'status' });
  let toastTimer;
  function toast(text) { toastEl.textContent = text; toastEl.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('on'), 3500); }

  /** choices: [etiket, stil, deger]; Esc son secenegi verir. */
  function ask(title, text, choices, extra) {
    toastEl.classList.remove('on');
    return new Promise(resolve => {
      const last = choices[choices.length - 1][2];
      const close = v => { d.close(); d.remove(); resolve(v); };
      const d = h('dialog', { oncancel: e => { e.preventDefault(); close(last); } }, h('h2', {}, title), h('p', {}, text), extra && extra(close),
        h('div', { class: 'actions' }, [...choices].reverse().map(([label, style, value]) => h('button', { class: `btn ${style}`, onclick: () => close(value) }, label))));
      document.body.append(d);
      d.showModal();
      // Silme gibi sorularda Enter yanlislikla onaylamasin diye odak Vazgec'te baslar.
      const b = d.querySelectorAll('.actions button');
      b[choices[0][1] === 'danger' ? 0 : b.length - 1].focus();
    });
  }

  // ---------------------------------------------------------------- durum

  let S = null;                 // cekirdekten gelen durum
  let reach = {};               // sistem -> su an ulasiliyor mu
  let tab = 'folders';
  let selected = null;          // klasor sayfasinda klavyeyle secili yol
  const pages = {};

  const app = document.getElementById('app');
  const searchBox = h('input', { type: 'text', 'aria-label': 'Ara', spellcheck: 'false', oninput: () => { selected = null; draw(); } });
  const tabs = [['folders', 'Klasörler'], ['sap', 'SAP sistemleri'], ['vpn', 'VPN']].map(([id, label]) => h('button', { class: 'tab', role: 'tab', 'data-tab': id, onclick: () => go(id) }, label));
  const phoneBtn = h('button', { class: 'phone', hidden: !!APP, onclick: () => phoneDialog() });
  const main = h('main', { style: 'display:contents' });
  app.append(h('header', {}, h('div', { class: 'tabs', role: 'tablist' }, tabs), phoneBtn, h('div', { class: 'search' }, icon(''), searchBox)), main);
  document.body.append(toastEl);

  function go(id) { tab = id; searchBox.value = ''; selected = null; draw(); if (id === 'folders') searchBox.focus(); else probe(); }

  function draw() {
    tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    searchBox.placeholder = HINT[tab];
    if (!S) return;
    if (tab === 'folders') drawFolders(); else pages[tab].draw();
  }

  let refreshing = false;
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const next = await call('state');
      const same = S && JSON.stringify(S) === JSON.stringify(next);
      S = next;
      // Exe'de projects klasoru olmayan bilgisayar: Klasorler sekmesi hic gorunmez, SAP sistemleriyle acilir.
      if (APP && !same) { tabs[0].hidden = !S.folders.length; if (tabs[0].hidden && tab === 'folders') tab = 'sap'; }
      if (!same) { pages.sap.sync(); pages.vpn.sync(); draw(); }
      if (!same && S.errors.length) toast(S.errors.join('. '));
      probe();
    } catch (e) { toast(e.message); } finally { refreshing = false; }
  }

  let probedAt = 0;
  async function probe(force) {
    if (tab === 'folders' || (!force && Date.now() - probedAt < 10000)) return;
    probedAt = Date.now();
    const r = await call('reach').catch(() => ({}));
    if (JSON.stringify(r) !== JSON.stringify(reach)) { reach = r; if (tab !== 'folders') pages[tab].reach(); }
  }
  setInterval(() => { if (!document.hidden) probe(); }, 15000);

  // ---------------------------------------------------------------- telefon baglantisi

  const PHONE = { acik: 'Telefon açık', basliyor: 'Telefon bağlanıyor', onay: 'Telefonu bağla', hata: 'Telefon bağlanamadı', kapali: 'Telefon kapalı' };
  let phone = null;
  let wanted = false;           // kullanici "Bagla" dedi, onay gerekirse soru kendiliginden gelsin
  async function checkPhone() {
    phone = await call('phone').catch(() => phone);
    if (!phone) return;
    phoneBtn.replaceChildren(h('span', { class: `dot${phone.phase === 'acik' ? ' on' : ''}` }), PHONE[phone.phase]);
    phoneBtn.classList.toggle('warn', phone.phase === 'hata');
    if (wanted && phone.phase !== 'basliyor') { wanted = false; if (phone.phase === 'onay') phoneDialog(); }
  }
  if (!APP) setInterval(() => { if (!document.hidden) checkPhone(); }, 4000);

  async function phoneDialog() {
    if (!phone) return;
    if (phone.running) {
      const text = phone.phase === 'hata' ? `Claude'un verdiği hata: ${phone.error}. Kendiliğinden yeniden denenecek.`
        : `Telefondaki Claude uygulamasında Code bölümünü aç ve "Projeler"i seç. İş bu bilgisayarda, projects klasöründe yapılır.${phone.account ? ` Telefonda da aynı hesapla girmiş olmalısın: ${phone.account}` : ''}`;
      if (await ask(PHONE[phone.phase], text, [['Telefonu kapat', 'danger', true], ['Tamam', 'quiet', false]])) await attempt(() => call('phoneStop'));
    } else if (phone.phase === 'onay') {
      if (await ask('Telefonu bağla', 'Claude ilk seferde bir kez onay istiyor. Açılacak terminalde y yazıp Enter\'a bas.', [['Terminali aç', 'primary', true], ['Vazgeç', 'quiet', false]])) await attempt(() => call('phoneStart'));
    } else if (await ask('Telefonu bağla', 'Telefondaki Claude uygulamasından bu bilgisayarda, projects klasöründe iş başlatabilirsin. Bilgisayar açık kaldıkça sürer.', [['Bağla', 'primary', true], ['Vazgeç', 'quiet', false]])) {
      wanted = !!await attempt(() => call('phoneStart'));
    }
    checkPhone();
  }

  // ---------------------------------------------------------------- ortak isler

  /** Bir sistemin VPN'leri: once kaydedilenler, yoksa VPN programinda bulunan ve adi uyanlar. */
  function vpnFor(system) {
    const saved = S.vpns.filter(v => v.systems.includes(system));
    return saved.length ? saved : S.detected.filter(v => v.systems.includes(system));
  }

  async function openGui(name) {
    toast(`${name} için SAP GUI açılıyor`);
    const r = await attempt(() => call('gui', { name }));
    if (r && r.ok && r.note) await ask('SAP GUI açıldı', r.note, [['Tamam', 'primary', true]]);
    if (!r || r.ok) return;
    const vpns = vpnFor(name);
    const types = [...new Set(vpns.filter(v => !canConnect(v)).map(v => v.type))];
    if (!r.unreachable || !vpns.length) { await ask('SAP GUI açılmadı', r.error, [['Tamam', 'primary', true]]); return; }
    const t = await ask('SAP GUI açılmadı', `${r.error}. Gereken VPN: ${vpns.map(v => `${v.name} (${typeLabel(v.type)})`).join(', ')}.`,
      [...vpns.filter(canConnect).map(v => [`${v.name} VPN'ine bağlan`, 'primary', { vpn: v.name }]), ...types.map(x => [`${typeLabel(x)} aç`, 'primary', { type: x }]), ['Vazgeç', 'quiet', null]]);
    if (t && t.type) openVpn(t.type);
    if (t && t.vpn && await connectVpn(t.vpn)) openGui(name);
  }

  /** Otomatik giris yapilabilen programlar. */
  const auto = type => ['forticlient', 'checkpoint'].includes(type);
  const canConnect = v => auto(v.type) && v.hasPassword && !!v.user;
  /** Ilerleme, kod ve onay sorulari VS Code'un kendi pencerelerinde; exe kipinde onUi ile bu sayfada. */
  async function connectVpn(name) {
    const r = await attempt(() => call('connect', { name }));
    probe(true);
    return !!r && r.ok;
  }

  async function openVpn(type) {
    const r = await attempt(() => call('vpn', { type }));
    if (r) toast(r.ok ? `${r.program} açılıyor` : r.error);
  }

  let copying = Promise.resolve();
  /** Panoya kopyalar. Sifrenin acilmasi mesgul bilgisayarda uzayabilir: dugme bitene kadar doner, o sirada istenen baska kopya bunu bekler
   *  (panoda son basilan kalir). Dugme "disabled" yapilmaz, klavyeyle gelenin odagi kaybolurdu. */
  async function copy(args, done, b) {
    if (b) {
      if (b.busy) return;
      b.busy = true;
      clearTimeout(b.timer);
      b.face = b.face || [...b.childNodes];
      b.replaceChildren(h('span', { class: 'spin' }));
    }
    copying = copying.catch(() => {}).then(() => call('copy', args));
    const ok = await attempt(() => copying, args.secret ? 'Şifre kopyalanamadı' : 'Kopyalanamadı');
    if (ok) toast(done);
    if (!b) return;
    b.busy = false;
    b.replaceChildren(...(ok ? [icon('')] : b.face));
    if (ok) b.timer = setTimeout(() => b.replaceChildren(...b.face), 1500);
  }
  const passwordName = (kind, name) => `${name} ${kind === 'vpn' ? 'VPN' : 'SAP'} şifresi`;
  const copyUser = (x, b) => copy({ text: x.user }, `${x.name} kullanıcısı kopyalandı`, b);
  /** Kayitli sifreyi kopyalar. Acik formda kaydedilmemis yeni bir sifre varsa hangisinin kopyalandigini soyler. */
  function copyPassword(kind, name, b) {
    const typed = pages[kind].old === name && pages[kind].form.password;
    return copy({ secret: true, kind, name }, typed ? `${name} için kayıtlı şifre kopyalandı. Yazdığın yeni şifre henüz kaydedilmedi.` : `${passwordName(kind, name)} kopyalandı`, b);
  }
  const mini = (glyph, label, fn, cls = '') => h('button', { class: `mini ${cls}`, title: label, 'aria-label': label, onclick: e => { e.stopPropagation(); fn(e.currentTarget); } }, icon(glyph));
  /** Satirin ustune gelince cikan kopyalama dugmeleri. x: S.systems ya da S.vpns'ten bir kayit. */
  const copyTools = (kind, x, user = true) => h('div', { class: 'hov' },
    user && x.user && mini('', `${x.name} kullanıcısını kopyala: ${x.user}`, b => copyUser(x, b), 'user'),
    x.hasPassword && mini('', `${passwordName(kind, x.name)}ni kopyala`, b => copyPassword(kind, x.name, b)));

  const guiPill = name => h('button', { class: 'pill', title: `${name} sistemine SAP GUI ile gir`, 'aria-label': `${name} SAP GUI`, onclick: e => { e.stopPropagation(); openGui(name); } }, 'GUI');

  function menu(x, y, items) {
    closeMenu();
    const m = h('div', { class: 'menu', role: 'menu' }, items.map(([label, fn]) => h('button', { role: 'menuitem', onclick: () => { closeMenu(); fn(); } }, label)));
    document.body.append(m);
    m.style.left = `${Math.min(x, innerWidth - m.offsetWidth - 8)}px`;
    m.style.top = `${Math.min(y, innerHeight - m.offsetHeight - 8)}px`;
    m.firstChild.focus();
  }
  const closeMenu = () => document.querySelectorAll('.menu').forEach(m => m.remove());
  window.addEventListener('pointerdown', e => { if (!e.target.closest('.menu')) closeMenu(); });
  window.addEventListener('blur', closeMenu);

  // ---------------------------------------------------------------- exe kipi: ilerleme, kod ve sorular

  const progressEl = h('div', { id: 'progress', role: 'status', hidden: true });
  document.body.append(progressEl);
  const jobs = new Map();       // ilerleme id -> { title, text }
  const codes = new Map();      // acik kod sorusu id -> kapat
  const answer = (id, value) => call('uiAnswer', { id, value }).catch(() => {});

  function onUi(m) {
    if (m.kind === 'progress') { if (m.done) jobs.delete(m.id); else jobs.set(m.id, { title: m.title, text: m.text }); paintProgress(); }
    else if (m.kind === 'code') codeDialog(m);
    else if (m.kind === 'close') { const close = codes.get(m.id); if (close) close(); }
    // Ilk secenek odakta baslar (Enter onu secer): kilitli hesapta "Sifreyi kontrol edecegim".
    else if (m.kind === 'ask') ask(m.title, m.text, [...m.choices.map(x => [x, '', x]), [m.choices.length ? 'Vazgeç' : 'Tamam', 'quiet', null]]).then(v => answer(m.id, v));
    else if (m.kind === 'info') toast(m.text);
    else if (m.kind === 'error') ask('İşlem yapılamadı', m.text, [['Tamam', 'primary', true]]);
  }

  function paintProgress() {
    const all = [...jobs.values()];
    progressEl.hidden = !all.length;
    progressEl.replaceChildren(...all.map(j => h('div', { class: 'job' }, h('span', { class: 'spin', 'aria-hidden': 'true' }),
      h('div', {}, h('b', {}, j.title), j.text && h('div', { class: 'sub' }, j.text)))));
  }

  /** VPN kodu. SMS ya da e-postadan kendiliginden okunursa sunucu 'close' gonderir, kutu cevapsiz kapanir. */
  function codeDialog(m) {
    toastEl.classList.remove('on');
    let done = false;
    const send = () => { const v = input.value.trim(); if (v) finish(v); else input.focus(); };
    const finish = v => {
      if (done) return;
      done = true;
      codes.delete(m.id);
      d.close(); d.remove();
      if (v !== undefined) answer(m.id, v);
    };
    const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', spellcheck: 'false', 'aria-label': 'Kod', placeholder: m.hint || '',
      onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); send(); } } });
    const d = h('dialog', { oncancel: e => { e.preventDefault(); finish(null); } }, h('h2', {}, m.title || 'VPN kodu'), h('p', {}, m.text), h('div', { class: 'code' }, input),
      h('div', { class: 'actions' }, h('button', { class: 'btn quiet', onclick: () => finish(null) }, 'Vazgeç'), h('button', { class: 'btn primary', onclick: send }, 'Gönder')));
    codes.set(m.id, () => finish(undefined));
    document.body.append(d);
    d.showModal();
    input.focus();
  }

  // ---------------------------------------------------------------- klasorler

  const visible = g => S.folders.filter(f => f.group === g && match(searchBox.value, f.label, f.system));
  const flat = () => GROUPS.flatMap(([g]) => visible(g));

  function drawFolders() {
    const top = main.firstChild && main.firstChild.scrollTop;
    const rows = flat();
    if (searchBox.value.trim() && !selected && rows.length) selected = rows[0].path;
    const box = h('div', { class: 'columns' }, GROUPS.map(([g, title, glyph]) => {
      const list = visible(g);
      return h('section', {}, h('h2', {}, icon(glyph), title), list.length ? h('div', { class: 'card' }, list.map(f => {
        const sys = S.systems.find(s => s.name === f.system.toLowerCase());
        const options = () => [
          [APP && !APP.code ? 'Aç' : 'VS Code\'da aç', () => openFolder(f)],
          ...(sys ? [['SAP GUI aç', () => openGui(sys.name)], ...copyItems(sys)] : []),
          [MAC ? 'Finder\'da göster' : 'Dosya Gezgini\'nde göster', () => attempt(() => call('explorer', { path: f.path }))],
          ...(f.system ? [['SAP sistemini değiştir', () => changeSystem(f)]] : [])];
        return h('div', { class: `row${f.path === selected ? ' sel' : ''}`, oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, options()); } },
          h('button', { class: 'main', title: f.path, 'aria-label': f.label, onclick: () => openFolder(f) },
            h('div', { class: 'title' }, f.parent || f.name, f.parent && h('span', {}, ` / ${f.name}`)),
            f.system && h('div', { class: `sub${sys ? '' : ' bad'}` }, sys ? f.system : `${f.system} listede yok`)),
          sys && copyTools('sap', sys, false),
          h('button', { class: 'mini hov more', title: 'Diğer seçenekler', 'aria-label': `${f.label} seçenekleri`, onclick: e => { const r = e.currentTarget.getBoundingClientRect(); menu(r.left, r.bottom + 4, options()); } }, icon('')),
          sys && guiPill(sys.name));
      })) : null);
    }), rows.length ? null : h('p', { class: 'empty' }, 'Bu aramaya uyan klasör yok.'));
    main.replaceChildren(box);
    if (top) box.scrollTop = top;
    const sel = box.querySelector('.sel');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }

  /** Klasorun menusundeki kopyalama satirlari: SAP kullanicisi ve sifresi, ardindan sistemin VPN'leri. */
  function copyItems(s) {
    const vpns = S.vpns.filter(v => v.systems.includes(s.name) && v.hasPassword);
    return [['SAP kullanıcısını kopyala', () => copyUser(s)],
      ...(s.hasPassword ? [['SAP şifresini kopyala', () => copyPassword('sap', s.name)]] : []),
      ...vpns.map(v => [vpns.length > 1 ? `${v.name} VPN şifresini kopyala` : 'VPN şifresini kopyala', () => copyPassword('vpn', v.name)])];
  }

  async function openFolder(f) {
    toast(`${f.label} açılıyor`);
    await attempt(() => call('open', { path: f.path, keep: pages.sap.dirty() || pages.vpn.dirty() }));
  }

  async function changeSystem(f) {
    const pick = await ask(`${f.label} hangi SAP sistemine bağlansın?`, 'Klasör yeniden açılınca geçerli olur.', [['Vazgeç', 'quiet', null]],
      close => h('div', { class: 'list' }, S.systems.map(s => h('div', { class: `row${s.name === f.system ? ' sel' : ''}` },
        h('button', { class: 'main', onclick: () => close(s.name) }, h('div', { class: 'title' }, s.name), h('div', { class: 'sub' }, `${s.user}  ·  ${s.host}`))))));
    if (!pick || pick === f.system) return;
    if (await attempt(() => call('folderSystem', { path: f.path, system: pick }))) { toast(`${f.label} artık ${pick} sistemine bağlı`); refresh(); }
  }

  // ---------------------------------------------------------------- duzenleme sayfalari (SAP ve VPN)

  class Page {
    constructor() { this.name = null; this.old = null; this.form = null; this.clean = ''; this.q = ''; }

    dirty() { return !!this.form && JSON.stringify(this.form) !== this.clean; }
    /** item null ise bos kayit. fresh: dosyada henuz olmayan kayit. */
    edit(item, fresh, touched) {
      this.item = item;
      this.old = fresh || !item ? null : item.name;
      this.form = this.toForm(item);
      this.clean = touched ? '' : JSON.stringify(this.form);
      this.error = null;
      this.revealed = false;
    }
    first() { const l = this.saved(); if (l.length) this.edit(l[0]); else this.edit(null, true); }
    /** Dosya disarida degismis olabilir; kullanici yazmadiysa formu yenile. */
    sync() {
      if (this.dirty()) return;
      const now = this.old && this.saved().find(x => x.name === this.old);
      if (now) this.edit(now); else if (!this.form || this.old) this.first();
    }
    async leave() {
      if (this.saving) await this.saving;
      if (!this.dirty()) return true;
      const a = await ask('Değişiklikler kaydedilsin mi?', `${this.old || this.form.name || 'Yeni kayıt'} üzerinde kaydedilmemiş değişiklik var.`,
        [['Kaydet', 'primary', 'save'], ['Kaydetme', '', 'drop'], ['Vazgeç', 'quiet', null]]);
      return a === 'drop' || (a === 'save' && this.save());
    }
    async open(item, fresh) {
      if (!await this.leave()) return;
      // leave() kaydettiyse listedeki kayit yenilenmistir, eskisiyle acilirsa sonraki kayit "degismis" sanilirdi.
      this.edit((!fresh && this.saved().find(x => x.name === item.name)) || item, fresh);
      this.draw();
    }
    async add() { if (await this.leave()) { this.edit(null, true); this.draw(); this.input('user').focus(); } }
    input(key) { return main.querySelector(`[data-key="${key}"]`); }

    draw() {
      const list = main.querySelector('.split .list');
      const top = list ? list.scrollTop : 0;
      this.bar = h('div', { class: 'savebar' });
      main.replaceChildren(h('div', { class: 'split' },
        h('div', { class: 'card' }, h('div', { class: 'list' }, this.drawList(searchBox.value)), this.notice(), h('div', { class: 'side-foot' }, h('button', { class: 'btn', onclick: () => this.add() }, this.addLabel))),
        h('div', { class: 'card' }, h('div', { class: 'detail' }, this.drawDetail()), this.bar)));
      main.querySelector('.split .list').scrollTop = top;
      this.drawBar();
    }
    notice() { return null; }
    reach() {
      // Yazarken odagi bozmamak icin yalnizca noktalar ve bilgi satiri degisir.
      for (const d of main.querySelectorAll('.dot')) this.paintDot(d, d.dataset.systems ? d.dataset.systems.split(' ') : []);
      const info = main.querySelector('.info');
      if (info) info.replaceWith(this.drawInfo());
    }
    paintDot(d, systems) { const on = systems.some(s => reach[s]); d.classList.toggle('on', on); d.title = on ? 'Ulaşılıyor' : 'Ulaşılamıyor'; }
    dot(systems) { const d = h('span', { class: 'dot', 'data-systems': systems.join(' ') }); this.paintDot(d, systems); return d; }

    changed(key) { if (this.error && (!key || this.error.field === key || !this.error.field)) this.error = null; this.drawBar(); }
    drawBar() {
      this.bar.hidden = !this.dirty();
      if (this.bar.previousSibling) this.bar.previousSibling.inert = !!this.saving;
      for (const i of main.querySelectorAll('input.bad')) i.classList.remove('bad');
      if (this.error && this.error.field && this.input(this.error.field)) this.input(this.error.field).classList.add('bad');
      this.bar.replaceChildren(h('span', { class: this.error && !this.saving ? 'bad' : '' }, this.saving ? 'Kaydediliyor' : this.error ? this.error.text : 'Kaydedilmemiş değişiklik var'),
        h('button', { class: 'btn quiet', disabled: !!this.saving, onclick: () => { if (this.old) this.edit(this.saved().find(x => x.name === this.old)); else this.first(); this.draw(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', disabled: !!this.saving, onclick: () => this.save() }, 'Kaydet'));
    }

    // alanlar
    text(key, label, cls, opt = {}) {
      const id = `f-${key}`;
      const inp = h('input', { type: 'text', id, 'data-key': key, value: this.form[key], spellcheck: 'false', autocomplete: 'off', maxlength: opt.max, placeholder: opt.hint, oninput: e => { this.form[key] = e.target.value; this.changed(key); } });
      return h('div', { class: `f ${cls || ''}` }, h('label', { for: id }, label), opt.copy
        ? h('div', { class: 'with' }, inp, h('div', { class: 'tools' }, mini('', `${label} kopyala`, b => copy({ text: this.form[key] }, `${label} kopyalandı`, b))))
        : inp);
    }
    password() {
      const saved = this.old && this.item.hasPassword;
      const inp = h('input', { type: 'password', id: 'f-password', 'data-key': 'password', value: this.form.password, autocomplete: 'off', spellcheck: 'false', placeholder: saved ? 'Kayıtlı, değiştirmek için yaz' : '',
        oninput: e => { this.form.password = e.target.value; this.changed('password'); } });
      const eye = mini('', 'Şifreyi göster', async () => {
        const show = inp.type === 'password';
        if (show && !this.form.password && saved) {
          const p = await attempt(() => call('reveal', { kind: this.kind, name: this.old }));
          if (p === undefined) return;
          // Yalnizca gosterilen sifre degisiklik sayilmaz.
          inp.placeholder = p;
        }
        if (!show && saved) inp.placeholder = 'Kayıtlı, değiştirmek için yaz';
        inp.type = show ? 'text' : 'password';
        eye.setAttribute('aria-label', show ? 'Şifreyi gizle' : 'Şifreyi göster');
        eye.title = eye.getAttribute('aria-label');
        eye.replaceChildren(icon(show ? '' : ''));
      });
      return h('div', { class: 'f' }, h('label', { for: 'f-password' }, 'Şifre'), h('div', { class: 'with two' }, inp, h('div', { class: 'tools' },
        mini('', 'Şifreyi kopyala', b => (this.form.password ? copy({ secret: true, text: this.form.password }, 'Yazdığın şifre kopyalandı, henüz kaydedilmedi', b) : saved ? copyPassword(this.kind, this.old, b) : toast('Kayıtlı şifre yok'))), eye)));
    }
    toggle(key, label, hint) {
      const b = h('button', { class: 'switch', role: 'switch', 'aria-checked': String(this.form[key]), 'aria-label': label, onclick: () => { this.form[key] = !this.form[key]; b.setAttribute('aria-checked', String(this.form[key])); this.changed(); } },
        h('i', {}), h('span', {}, label), h('span', { class: 'muted' }, hint));
      return b;
    }
    chips(key, label, options, many) {
      const box = h('div', { class: 'chips', role: 'group', 'aria-label': label });
      const paint = () => [...box.children].forEach(b => b.setAttribute('aria-pressed', String(many ? this.form[key].includes(b.dataset.v) : this.form[key] === b.dataset.v)));
      box.append(...options.map(([v, text]) => h('button', { class: 'chip', 'data-v': v, onclick: () => {
        this.form[key] = !many ? v : this.form[key].includes(v) ? this.form[key].filter(x => x !== v) : [...this.form[key], v].sort();
        paint(); this.changed();
        if (key === 'type' || (MAC && key === 'otp')) this.draw();
      } }, text)));
      paint();
      return h('div', { class: 'f full' }, h('div', { class: 'label' }, label), box);
    }

    save() { return this.hold(() => this.store()); }
    /** Sifreleme bir saniyeyi bulabilir: ikinci basis yeni bir kayit baslatmaz, o sirada yazilan kaybolmasin diye form da bekler. */
    hold(fn) {
      if (!this.saving) {
        this.saving = fn().finally(() => {
          this.saving = null;
          this.drawBar();
          const i = this.error && this.error.field && this.input(this.error.field);
          if (i) i.focus();
        });
        this.drawBar();
      }
      return this.saving;
    }
    async store(extra) {
      const form = Object.fromEntries(Object.entries(this.form).map(([k, v]) => [k, typeof v === 'string' && k !== 'password' ? v.trim() : v]));
      const req = { old: this.old, name: form.name, version: this.old && this.item.version, form, ...extra };
      if (!extra) { const more = await this.confirm(form); if (!more) return false; Object.assign(req, more); }
      const r = await attempt(() => call(this.saveCmd, req));
      if (!r) return false;
      if (r.conflict) {
        const a = await ask('Bu kayıt sen düzenlerken değişmiş', `${this.old} dosyada başka bir yerden değiştirilmiş.`, [['Benimkini yaz', 'primary', 'mine'], ['Dosyadakini göster', '', 'file'], ['Vazgeç', 'quiet', null]]);
        if (a === 'mine') return this.store({ ...req, force: true });
        if (a === 'file') { this.clean = JSON.stringify(this.form); await refresh(); this.sync(); this.draw(); }
        return false;
      }
      if (!r.ok) { this.error = { field: r.field, text: r.error }; return false; }
      await this.reloadTo(r.name);
      toast(r.also && r.also.length ? `${r.name} kaydedildi, şifre ${r.also.join(', ')} kaydında da değişti` : `${r.name} kaydedildi`);
      return true;
    }
    async reloadTo(name) {
      S = await call('state');
      const item = name && this.saved().find(x => x.name === name);
      if (item) this.edit(item); else this.first();
      pages.sap.sync(); pages.vpn.sync();
      draw();
      probe(true);
    }
    async remove() {
      const name = this.old;
      if (!await ask(`${name} silinsin mi?`, this.removeText(), [['Sil', 'danger', true], ['Vazgeç', 'quiet', false]])) return;
      if (await attempt(() => call(this.removeCmd, { name }))) { await this.reloadTo(null); toast(`${name} silindi`); }
    }
  }

  class SapPage extends Page {
    kind = 'sap'; saveCmd = 'saveSystem'; removeCmd = 'deleteSystem'; addLabel = 'Yeni sistem ekle';
    saved() { return S.systems; }
    /** Eski surumden kalan dosya: kullanici istemeden cevrilmez, cunku ayni dosyayi okuyan eski bir MCP sunucusu olabilir. */
    notice() {
      return S.clear && h('div', { class: 'notice' }, 'Şifreler dosyada düz metin duruyor.', h('button', { class: 'btn', onclick: async e => {
        const b = e.currentTarget;
        if (!await this.leave()) return;
        if (!await ask('SAP şifreleri şifrelensin mi?', 'Şu an dosyayı açan herkes şifreleri okuyabilir. Şifrelenince yalnızca bu bilgisayardaki hesabın açabilir, yeni bilgisayara geçersen yeniden girmen gerekir, o yüzden bir şifre yöneticisinde de sakla. Claude\'u SAP\'a bağlıyorsan önce abap-mcp-unified\'ı bütün projelerde güncelle, eski sürümüyle Claude SAP\'a bağlanamaz. Eski sürümle açık kalan Projeler ve VS Code pencereleri de yenilenene kadar şifreleri silinmiş gibi görür.', [['Şifrele', 'primary', true], ['Vazgeç', 'quiet', false]])) return;
        b.disabled = true;
        b.textContent = 'Şifreleniyor';
        await this.hold(async () => { if (await attempt(() => call('seal'))) { await this.reloadTo(this.old); toast('SAP şifreleri artık şifreli'); } });
        b.disabled = false;
        b.textContent = 'Şifrele';
      } }, 'Şifrele'));
    }
    toForm(s) {
      return s ? { name: s.name, url: s.url, client: s.client, user: s.user, password: '', language: s.language, description: s.description, gui: s.gui, readOnly: s.readOnly, insecureTls: s.insecureTls }
        : { name: '', url: 'https://', client: '100', user: '', password: '', language: 'TR', description: '', gui: '', readOnly: false, insecureTls: true };
    }
    drawList(q) {
      const l = S.systems.filter(s => match(q, s.name, s.user, s.host, s.description, s.gui || s.auto));
      return l.length ? l.map(s => h('div', { class: `row${s.name === this.old ? ' sel' : ''}` }, this.dot([s.name]),
        h('button', { class: 'main', title: s.name, 'aria-label': s.name, onclick: () => { if (s.name !== this.old) this.open(s); } },
          h('div', { class: 'title' }, s.name, s.readOnly && h('span', {}, '  salt okunur')), h('div', { class: 'sub' }, `${s.user}  ·  ${s.host}`)), copyTools('sap', s), guiPill(s.name))) : h('p', { class: 'empty' }, 'Uyan sistem yok.');
    }
    drawInfo() {
      if (!this.old) return h('p', { class: 'info' }, `Kaydedince hem SAP GUI düğmesi hem Claude bu bilgiyi kullanır.${S.sealed ? ' Şifre dosyada şifreli durur, Claude\'un okuyabilmesi için abap-mcp-unified güncel olmalı.' : ''}`);
      const s = this.item, v = vpnFor(s.name).map(x => x.name);
      const parts = [reach[s.name] ? h('b', {}, 'Ulaşılıyor') : h('b', { class: 'off' }, 'Şu an ulaşılamıyor')];
      if (v.length) parts.push(`VPN: ${v.join(', ')}`);
      parts.push(s.folders.length ? `Klasör: ${s.folders.join(', ')}` : 'Bağlı klasör yok');
      return h('p', { class: 'info' }, parts.flatMap((p, i) => (i ? ['  ·  ', p] : [p])));
    }
    drawDetail() {
      const s = this.item, saved = !!this.old;
      const vpnTypes = saved ? [...new Set(vpnFor(s.name).map(v => v.type))] : [];
      const gui = h('select', { id: 'f-gui', onchange: e => { this.form.gui = e.target.value; this.changed(); } },
        h('option', { value: '' }, s && s.auto ? `Otomatik: ${s.auto}` : 'Otomatik (adrese göre bulunur)'), S.logon.map(e => h('option', { value: e.name }, `${e.name}  ·  ${e.sid}  ·  ${e.server}`)));
      gui.value = this.form.gui;
      return [
        h('div', { class: 'top' }, h('h1', {}, saved ? this.old : 'Yeni sistem'),
          ...vpnTypes.map(t => h('button', { class: 'btn', onclick: () => openVpn(t) }, `${typeLabel(t)} aç`)),
          saved && h('button', { class: 'btn primary', onclick: () => openGui(this.old) }, 'SAP GUI aç')),
        this.drawInfo(),
        h('div', { class: 'grid' }, this.text('user', 'Kullanıcı', '', { copy: true }), this.password(),
          this.text('url', 'Adres', 'full'), this.text('name', 'Sistem adı'), this.text('client', 'Client', 'small', { max: 3 }), this.text('language', 'Dil', 'small', { max: 2 }),
          h('div', { class: 'f full' }, h('label', { for: 'f-gui' }, 'SAP Logon kaydı'), gui), this.text('description', 'Açıklama', 'full')),
        this.toggle('readOnly', 'Claude için salt okunur', 'Claude bu sistemde hiçbir şey değiştiremez. QA ve canlıda açık tut. SAP GUI\'yi etkilemez.'),
        this.toggle('insecureTls', 'Sertifika hatasını yok say', 'Müşteri sunucusunun sertifikası tanınmıyorsa gerekir.'),
        saved && h('div', { class: 'extra' },
          h('button', { class: 'btn quiet', onclick: async () => { const src = this.item; if (await this.leave()) { this.edit({ ...src, name: `${src.name}-kopya`, hasPassword: false }, true, true); this.draw(); this.input('name').select(); } } }, 'Çoğalt'),
          h('button', { class: 'btn quiet red', onclick: () => this.remove() }, 'Sil'))];
    }
    async confirm(form) {
      const s = this.item, out = {};
      if (!this.old) return out;
      if (s.readOnly && !form.readOnly && !await ask(`${s.name} yazmaya açılsın mı?`, 'Salt okunur kapanınca Claude bu sistemde nesne değiştirip silebilir.', [['Yazmaya aç', 'danger', true], ['Vazgeç', 'quiet', false]])) return null;
      if (form.name !== s.name && s.folders.length && !await ask(`${s.name} adı ${form.name} olsun mu?`, `Bağlı klasörlerin ayarı da yeni ada çevrilecek: ${s.folders.join(', ')}.`, [['Adı değiştir', 'primary', true], ['Vazgeç', 'quiet', false]])) return null;
      const same = form.password ? await attempt(() => call('twins', { name: s.name })) : [];
      if (!same) return null;
      if (same.length) {
        const a = await ask('Şifre diğer kayıtta da değişsin mi?', `${s.user} aynı sunucuda ${same.join(', ')} kaydında da aynı şifreyle duruyor.`, [['Hepsinde değiştir', 'primary', 'all'], ['Sadece bunda', '', 'one'], ['Vazgeç', 'quiet', null]]);
        if (!a) return null;
        out.syncPassword = a === 'all';
      }
      return out;
    }
    removeText() {
      return this.item.folders.length ? `Şu klasörler bu sisteme bağlı, silersen oralarda SAP bağlantısı kalmaz: ${this.item.folders.join(', ')}.` : 'Kullanıcı ve şifre listeden kalkar. SAP Logon\'daki kayda dokunulmaz.';
    }
  }

  class VpnPage extends Page {
    kind = 'vpn'; saveCmd = 'saveVpn'; removeCmd = 'deleteVpn'; addLabel = 'Yeni VPN ekle';
    saved() { return S.vpns; }
    first() { if (S.vpns.length) this.edit(S.vpns[0]); else if (S.detected.length) this.edit(S.detected[0], true); else this.edit(null, true); }
    sync() { if (!this.dirty() && this.form && !this.old && this.item && S.detected.some(d => d.name === this.item.name)) return; super.sync(); }
    toForm(v) {
      v = v || { name: '', type: 'forticlient', systems: [] };
      return { name: v.name, type: v.type || 'other', tunnel: v.tunnel || '', site: v.site || '', user: v.user || '', password: '', otp: v.otp || '', systems: [...v.systems].sort(), note: v.note || '' };
    }
    drawList(q) {
      const rows = (l, fresh) => l.map(v => h('div', { class: `row${(fresh ? !this.old && this.item && this.item.name === v.name : v.name === this.old) ? ' sel' : ''}` }, this.dot(v.systems),
        h('button', { class: 'main', title: v.name, 'aria-label': v.name, onclick: () => { if (this.item !== v) this.open(v, fresh); } }, h('div', { class: 'title' }, v.name), h('div', { class: 'sub' }, [typeLabel(v.type), v.user || v.site].filter(Boolean).join('  ·  '))), !fresh && copyTools('vpn', v)));
      const f = l => l.filter(v => match(q, v.name, v.tunnel, v.user, v.site, typeLabel(v.type), v.systems.join(' ')));
      const a = f(S.vpns), b = f(S.detected);
      const note = S.vpnNote && !q && h('p', { class: 'empty' }, S.vpnNote);
      if (!a.length && !b.length) return note || h('p', { class: 'empty' }, 'Uyan VPN yok.');
      return [note, a.length && h('h3', {}, 'Bilgisi girilenler'), ...rows(a), b.length && h('h3', {}, 'Bilgisayarda tanımlı, bilgisi girilmemiş'), ...rows(b, true)].filter(Boolean);
    }
    drawInfo() {
      const on = this.form.systems.filter(s => reach[s]);
      return h('p', { class: 'info' }, ...(on.length ? [h('b', {}, 'Bağlı görünüyor'), `  ·  ${on.join(', ')} sistemine ulaşılıyor`] : [MAC ? 'Şifre dosyada şifreli durur, anahtarı bu Mac\'in Anahtar Zinciri\'ndedir.' : 'Şifreyi yalnızca senin Windows hesabın açabilir, dosyada şifreli durur.']));
    }
    drawDetail() {
      const f = this.form, all = [...new Set([...S.systems.map(s => s.name), ...f.systems])];
      const types = TYPES.some(t => t[0] === f.type) ? TYPES : [...TYPES, [f.type, f.type]];
      const otps = OTPS.some(t => t[0] === f.otp) ? OTPS : [...OTPS, [f.otp, f.otp]];
      const note = h('textarea', { id: 'f-note', oninput: e => { f.note = e.target.value; this.changed(); } });
      note.value = f.note;
      return [
        h('div', { class: 'top' }, h('h1', {}, this.old || (this.item && this.item.name) || 'Yeni VPN'), f.type !== 'other' && h('button', { class: auto(f.type) ? 'btn quiet' : 'btn primary', onclick: () => openVpn(f.type) }, `${typeLabel(f.type)} aç`),
          auto(f.type) && this.connectButton()),
        this.drawInfo(),
        h('div', { class: 'grid' }, this.text('user', 'Kullanıcı', '', { copy: true }), this.password(),
          this.chips('type', 'VPN programı', types), this.text('name', 'Profil adı'),
          f.type === 'forticlient' ? this.text('tunnel', 'FortiClient\'taki bağlantı adı') : null, this.text('site', f.type === 'globalprotect' ? 'Portal' : 'Sunucu'),
          this.chips('otp', 'Girişte kod istiyor mu?', otps),
          MAC && f.otp === 'sms' && h('p', { class: 'info f full' }, 'Kod iPhone\'una geliyorsa bağlanırken kendiliğinden okunur. Bir kez ayarlanır: Mac\'teki Mesajlar\'a iPhone\'daki Apple hesabıyla gir, iPhone\'da Ayarlar > Uygulamalar > Mesajlar > Metin Mesajı İletme\'de bu Mac\'i aç, Mac\'te Mesajlar bildirimleri açık kalsın.'),
          this.chips('systems', 'Bu VPN ile ulaşılan SAP sistemleri', all.map(n => [n, n]), true),
          h('div', { class: 'f full' }, h('label', { for: 'f-note' }, 'Not'), note)),
        this.old && h('div', { class: 'extra' }, h('button', { class: 'btn quiet red', onclick: () => this.remove() }, 'Sil'))];
    }
    /** Sistemlere ulasiliyorsa kesme, ulasilmiyorsa baglanma dugmesi. */
    connectButton() {
      const on = this.form.systems.some(s => reach[s]);
      const run = async e => {
        const b = e.currentTarget;
        b.disabled = true;
        try {
          if (on) { await attempt(() => call('disconnect', { type: this.form.type })); probe(true); return; }
          const f = this.form, saved = this.old && this.item.hasPassword;
          for (const [key, ok, text] of [['user', f.user.trim(), 'Bağlanmak için kullanıcı gerekli'], ['password', f.password || saved, 'Bağlanmak için şifre gerekli']]) {
            if (!ok) { this.error = { field: key, text }; this.drawBar(); toast(text); this.input(key).focus(); return; }
          }
          if ((this.dirty() || !this.old) && !await this.save()) return;
          await connectVpn(this.old);
        } finally { b.disabled = false; }
      };
      return h('button', { class: `btn connect${on ? '' : ' primary'}`, onclick: run }, on ? 'Bağlantıyı kes' : 'Bağlan');
    }
    reach() { super.reach(); const b = main.querySelector('.connect'); if (b && !b.disabled) b.replaceWith(this.connectButton()); }
    async confirm() { return {}; }
    removeText() { return 'Kullanıcı, şifre ve sunucu bilgisi listeden kalkar. VPN programındaki bağlantıya dokunulmaz.'; }
  }

  pages.sap = new SapPage();
  pages.vpn = new VpnPage();

  // ---------------------------------------------------------------- klavye

  window.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { if (document.querySelector('.menu')) closeMenu(); else if (searchBox.value) { searchBox.value = ''; selected = null; draw(); searchBox.focus(); } return; }
    const cmd = MAC ? e.metaKey : e.ctrlKey;
    if (cmd && !e.altKey && e.key.toLowerCase() === 's' && tab !== 'folders') { e.preventDefault(); if (pages[tab].dirty()) pages[tab].save(); return; }
    if (cmd && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); searchBox.focus(); searchBox.select(); return; }
    if (tab !== 'folders' || !S || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('.menu')) return;

    const inSearch = document.activeElement === searchBox;
    const rows = flat(), i = rows.findIndex(r => r.path === selected);
    const pick = r => { if (r) { selected = r.path; drawFolders(); searchBox.focus(); } };
    if (e.key === 'Enter' && inSearch) { if (i >= 0) openFolder(rows[i]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); pick(rows[Math.min(rows.length - 1, i + 1)]); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pick(rows[Math.max(0, i - 1)]); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !searchBox.value) {
      e.preventDefault();
      const cols = GROUPS.map(([g]) => visible(g)).filter(l => l.length), c = cols.findIndex(l => l.some(r => r.path === selected));
      if (c < 0) { pick(cols[0] && cols[0][0]); return; }
      const t = cols[Math.max(0, Math.min(cols.length - 1, c + (e.key === 'ArrowRight' ? 1 : -1)))];
      pick(t[Math.min(cols[c].findIndex(r => r.path === selected), t.length - 1)]);
    } else if (!inSearch && e.key.length === 1 && e.key !== ' ') searchBox.focus();
  });

  // Pencere one gelince dogrudan yazmaya baslanabilsin.
  window.addEventListener('focus', () => { if (tab === 'folders' && document.activeElement === document.body) searchBox.focus(); });

  draw();
  if (APP) {
    // VS Code'daki 'changed' olayinin yerine: pencere one gelince dosyalar yeniden okunur.
    window.addEventListener('focus', () => refresh());
    refresh();
  } else {
    refresh();
    checkPhone();
  }
  searchBox.focus();
})();
