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
  let data = { folders: [], systems: new Set() }, seen = '';

  function read() {
    let systems = [];
    try { systems = Object.keys(c.systemMap()).map(c.norm); } catch { /* bozuk dosyayi panel soyler */ }
    return { folders: c.folders(), systems: new Set(systems) };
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
      const known = data.systems.has(c.norm(el.system));
      const here = (vscode.workspace.workspaceFolders || []).some(f => f.uri.scheme === 'file' && same(f.uri.fsPath, el.path));
      const t = new vscode.TreeItem(el.label);
      t.id = el.path;
      t.description = [el.system && (known ? el.system : `${el.system} listede yok`), here && 'bu pencere'].filter(Boolean).join(' · ');
      t.tooltip = el.path;
      t.iconPath = new vscode.ThemeIcon(here ? 'folder-opened' : 'folder');
      t.contextValue = el.system && known ? 'sap' : 'klasor';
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
      command('projeler.klasorGui', gui)],
  };
}

module.exports = { register };
