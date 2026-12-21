// Sol ikon cubugundaki "Projeler" listesi: panelin Klasorler sayfasinin kisa hali.
'use strict';
const vscode = require('vscode');
const path = require('path');
const c = require('./cekirdek.js');

const GROUPS = [['musteri', 'Müşteri', 'organization'], ['urun', 'Ürün', 'package'], ['kisisel', 'Kişisel', 'home'], ['ortak', 'Ortak', 'tools']];
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** handle: eklenti.js'deki komut dagiticisi, panelle ayni isleri yapar. */
function register(handle) {
  const event = new vscode.EventEmitter();
  let data = { folders: [], systems: new Map() }, seen = '';

  /** systems: ad -> panoya kopyalanabilenler (dosyadaki adi, kullanicisi, sifresi var mi, sifresi kayitli VPN'leri). */
  function read() {
    let systems = [];
    try { systems = Object.entries(c.systemMap()).map(([name, s]) => [c.norm(name), { name, user: (s && s.user) || '', password: c.hasPassword(s), vpns: c.vpnsOf(name, true) }]); } catch { /* bozuk dosyayi panel soyler */ }
    return { folders: c.folders(), systems: new Map(systems) };
  }
  // Degisiklik yoksa agac yeniden cizilmez, secim ve kaydirma yerinde kalir.
  function refresh() {
    const next = read(), key = JSON.stringify([next.folders, [...next.systems]]);
    data = next;
    if (key !== seen) { seen = key; event.fire(); }
  }

  const provider = {
    onDidChangeTreeData: event.event,
    getChildren: el => (el ? data.folders.filter(f => f.group === el.group && !el.path) : GROUPS.map(([group, title, icon]) => ({ group, title, icon })).filter(g => data.folders.some(f => f.group === g.group))),
    getTreeItem(el) {
      if (!el.path) {
        const g = new vscode.TreeItem(el.title, el.group === 'ortak' ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded);
        g.id = el.group;
        g.iconPath = new vscode.ThemeIcon(el.icon);
        return g;
      }
      const sys = data.systems.get(c.norm(el.system));
      const here = (vscode.workspace.workspaceFolders || []).some(f => f.uri.scheme === 'file' && same(f.uri.fsPath, el.path));
      const t = new vscode.TreeItem(el.label);
      t.id = el.path;
      t.description = [el.system && (sys ? el.system : `${el.system} listede yok`), here && 'bu pencere'].filter(Boolean).join(' · ');
      t.tooltip = el.path;
      t.iconPath = new vscode.ThemeIcon(here ? 'folder-opened' : 'folder');
      // package.json'daki menu kosullari bunu okur.
      t.contextValue = sys ? ['sap', sys.user && 'kullanici', sys.password && 'sifre', sys.vpns.length && 'vpn'].filter(Boolean).join('+') : 'klasor';
      t.command = { command: 'projeler.klasorAc', title: 'Aç', arguments: [el] };
      return t;
    },
  };

  async function gui(el) {
    const name = c.norm(el.system);
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `${name} için SAP GUI açılıyor` }, () => handle('gui', { name }));
    if (r.ok) return;
    const s = r.unreachable ? await c.state() : { vpns: [], detected: [] };
    const mine = l => l.filter(v => v.systems.includes(name));
    const vpns = mine(s.vpns).length ? mine(s.vpns) : mine(s.detected);
    const types = [...new Set(vpns.filter(v => !c.canConnect(v)).map(v => v.type))];
    const picked = await vscode.window.showErrorMessage(r.error, ...vpns.filter(c.canConnect).map(v => ({ title: `${v.name} VPN'ine bağlan`, vpn: v.name })), ...types.map(type => ({ title: `${c.VPN_TYPES[type] || type} aç`, type })));
    if (!picked) return;
    if (picked.vpn) { if ((await handle('connect', { name: picked.vpn })).ok) await gui(el); return; }
    const v = await handle('vpn', { type: picked.type });
    if (!v.ok) vscode.window.showErrorMessage(v.error);
  }

  /** make: kayittan { args, what } cikarir. Sifrenin acilmasi yarim saniye surer, bu sirada durum cubugunda gorunur. */
  const copy = make => async el => {
    const s = data.systems.get(c.norm(el.system)), x = s && await make(s);
    if (!x) return;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `${x.what} kopyalanıyor` }, () => handle('copy', x.args));
    vscode.window.setStatusBarMessage(`$(check) ${x.what} kopyalandı`, 4000);
  };
  const copyVpn = copy(async s => {
    const name = s.vpns.length > 1 ? await vscode.window.showQuickPick(s.vpns, { placeHolder: 'Hangi VPN\'in şifresi?' }) : s.vpns[0];
    return name && { args: { secret: true, kind: 'vpn', name }, what: `${name} VPN şifresi` };
  });

  refresh();
  const view = vscode.window.createTreeView('projeler.liste', { treeDataProvider: provider });
  const command = (id, fn) => vscode.commands.registerCommand(id, async el => { if (el && el.path) { try { await fn(el); } catch (e) { vscode.window.showErrorMessage(e.message); } } });
  return {
    refresh: () => { if (view.visible) refresh(); },
    disposables: [view, event,
      view.onDidChangeVisibility(e => { if (e.visible) refresh(); }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => event.fire()),
      command('projeler.klasorAc', el => handle('open', { path: el.path, keep: true })),
      command('projeler.klasorBurada', el => vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(el.path), { forceReuseWindow: true })),
      command('projeler.klasorGoster', el => handle('explorer', { path: el.path })),
      command('projeler.klasorGui', gui),
      command('projeler.klasorKullanici', copy(s => ({ args: { text: s.user }, what: `${s.name} kullanıcısı` }))),
      command('projeler.klasorSifre', copy(s => ({ args: { secret: true, kind: 'sap', name: s.name }, what: `${s.name} SAP şifresi` }))),
      command('projeler.klasorVpnSifre', copyVpn)],
  };
}

module.exports = { register };
