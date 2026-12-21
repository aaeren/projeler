// VS Code tarafi: paneli acar, panelden gelen istekleri cekirdege iletir.
'use strict';
const vscode = require('vscode');
const crypto = require('crypto');
const c = require('./cekirdek.js');
const path = require('path');
const phone = require('./telefon.js');
const vpn = require('./vpn.js');
const list = require('./liste.js');

let panel = null;
let side = null;

/** Masaustu simgesinin actigi pencere: projects klasorunun kendisi. Panel burada hep durur, telefon baglantisi buradan baslar. */
function isHome() {
  const f = vscode.workspace.workspaceFolders;
  return !!f && f.length === 1 && f[0].uri.scheme === 'file' && path.resolve(f[0].uri.fsPath).toLowerCase() === path.resolve(c.P.root).toLowerCase();
}
const noTabs = () => vscode.window.tabGroups.all.every(g => !g.tabs.length);

function activate(ctx) {
  const root = () => { c.P.setting = vscode.workspace.getConfiguration('projeler').get('kok') || ''; };
  root();
  const bar = vscode.window.createStatusBarItem('projeler.bar', vscode.StatusBarAlignment.Left, 1000);
  bar.name = 'Projeler';
  bar.text = '$(folder-library) Projeler';
  bar.tooltip = 'Klasörler, SAP GUI ve VPN (Ctrl+Alt+P)';
  bar.command = 'projeler.ac';
  bar.show();
  side = list.register(handle);
  ctx.subscriptions.push(bar, ...side.disposables,
    vscode.commands.registerCommand('projeler.ac', () => show(ctx)),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('projeler')) { root(); changed(); } }),
    vscode.window.onDidChangeWindowState(s => {
      if (!s.focused) return;
      if (isHome() && noTabs()) show(ctx);
      changed();
    }));

  if (isHome()) {
    show(ctx);
    vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap(g => g.tabs).filter(isWelcome), true);
    if (!phone.status().off) { try { phone.start(c.P.root); } catch (e) { console.error(e); } }
    return;
  }

  // Klasorsuz acilan pencerede panel, tarayicidaki yeni sekme sayfasi gibi kendiliginden gelir.
  if (!vscode.workspace.workspaceFolders && !vscode.env.remoteName && vscode.workspace.getConfiguration('projeler').get('bosPenceredeAc')) {
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs);
    const welcome = tabs.filter(isWelcome);
    if (tabs.length === welcome.length) {
      show(ctx);
      if (welcome.length) vscode.window.tabGroups.close(welcome, true);
    }
  }
}

const isWelcome = t => !t.input && /^(welcome|karşılama|hoş geldiniz)/i.test(t.label);

function changed() {
  if (side) side.refresh();
  if (panel && panel.visible) panel.webview.postMessage({ event: 'changed' });
}

function show(ctx) {
  if (panel) { panel.reveal(); return; }
  c.warmCopy();
  const media = vscode.Uri.joinPath(ctx.extensionUri, 'panel');
  panel = vscode.window.createWebviewPanel('projeler', 'Projeler', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
  panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'simge.png');
  const w = panel.webview;
  const nonce = crypto.randomBytes(16).toString('hex');
  const uri = f => w.asWebviewUri(vscode.Uri.joinPath(media, f));
  w.html = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${w.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${uri('panel.css')}"><title>Projeler</title></head>
<body><div id="app"></div><script nonce="${nonce}" src="${uri('panel.js')}"></script></body></html>`;
  w.onDidReceiveMessage(async m => {
    let reply;
    try { reply = { id: m.id, result: await handle(m.cmd, m.args || {}) }; }
    catch (e) { reply = { id: m.id, error: e.message }; }
    if (panel) panel.webview.postMessage(reply);
  });
  panel.onDidChangeViewState(() => changed());
  panel.onDidDispose(() => { panel = null; });
}

async function handle(cmd, a) {
  switch (cmd) {
    case 'open': {
      // Bos pencerede ayni pencere kullanilir, klasor aciksa yeni pencere acilir.
      // Klasor zaten baska bir pencerede aciksa VS Code o pencereyi one getirir.
      const busy = !!vscode.workspace.workspaceFolders;
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(a.path), busy ? { forceNewWindow: true } : { forceReuseWindow: true });
      if (busy && !isHome() && !a.keep && panel) panel.dispose();
      return true;
    }
    case 'explorer':
      await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(a.path));
      return true;
    case 'copy':
      // Sifrede pano once bosaltilir: hazir olmadan yapistirilirsa sifre kutusuna eskisi gitmesin.
      await vscode.env.clipboard.writeText(a.secret ? '' : a.text);
      if (a.secret) await c.copySecret(a);
      return true;
    case 'connect': return connect(a.name);
    case 'disconnect': return disconnect(a.type);
    case 'phone': return phone.status();
    case 'phoneStop': phone.stop(); return phone.status();
    case 'phoneStart':
      if (phone.status().phase === 'onay') askConsent(); else phone.start(c.P.root);
      return phone.status();
    default: {
      const r = await c.handle(cmd, a);
      if (side && /^(save|delete|seal|folderSystem)/.test(cmd)) side.refresh();   // soldaki liste kullaniciyi ve sifre simgesini gosterir
      return r;
    }
  }
}

/** VPN'e baglanir. Ilerleme bildirimde gorunur; kod ve onay VS Code'un kendi pencereleriyle sorulur, panel ve soldaki liste ayni yolu kullanir. */
async function connect(name) {
  const opt = { onCode: askCode };
  for (;;) {
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${name} VPN` },
      p => vpn.connect(name, { ...opt, onStep: message => p.report({ message }) }));
    changed();
    if (r.ok) {
      vscode.window.showInformationMessage(`${r.name} VPN ${r.already ? 'zaten bağlı' : 'bağlandı'}.${r.off.length ? ` Ulaşılamayan sistem: ${r.off.join(', ')}.` : ''}`);
      return r;
    }
    if (r.reason === 'cancelled') return r;
    const again = { locked: 'Yine de dene', cert: 'Yeni sertifikayı kabul et', other: 'Onu kes ve bağlan' }[r.reason];
    // Ilk dugme Enter'in bastigidir: kilitli hesapta yanlislikla yeni deneme gitmesin.
    const choices = r.reason === 'locked' ? ['Şifreyi kontrol edeceğim', again] : again ? [again] : [];
    const picked = await vscode.window.showWarningMessage(`${r.name} VPN bağlanmadı`, { modal: true, detail: r.error }, ...choices);
    if (!again || picked !== again) return r;
    if (r.reason === 'locked') opt.force = true;
    if (r.reason === 'cert') opt.acceptCert = true;
    if (r.reason === 'other') {
      const d = await disconnect(r.type);
      if (!d.ok) return r;
    }
  }
}

async function askCode(question, signal, { from }) {
  const stop = new vscode.CancellationTokenSource();
  signal.addEventListener('abort', () => stop.cancel());
  return vscode.window.showInputBox({ title: 'VPN kodu', prompt: question, placeHolder: from === 'app' ? 'Uygulamadaki kod' : `${{ sms: 'SMS', mail: 'E-posta' }[from] || 'SMS ya da e-posta'} gelince kendiliğinden okunur, istersen elle yaz`, ignoreFocusOut: true }, stop.token);
}

async function disconnect(type) {
  const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'VPN kesiliyor' }, () => vpn.disconnect(type));
  changed();
  if (!r.ok) vscode.window.showErrorMessage(r.error);
  else vscode.window.showInformationMessage(r.already ? 'Bağlı bir VPN yok.' : `${r.name} VPN kesildi.`);
  return r;
}

/** Claude'un bir kerelik onay sorusu: cevabi terminalde kullanici verir. */
let consentTerminal = null;
function askConsent() {
  if (consentTerminal) { consentTerminal.show(); return; }
  consentTerminal = vscode.window.createTerminal({ name: 'Telefon onayı', shellPath: 'node', shellArgs: [path.join(__dirname, 'telefon.js'), 'onay', c.P.root], cwd: c.P.root });
  consentTerminal.show();
  const sub = vscode.window.onDidCloseTerminal(t => {
    if (t !== consentTerminal) return;
    sub.dispose();
    consentTerminal = null;
    // Onay verildiyse bekci baglanir, verilmediyse yeniden onay bekler duruma doner.
    try { phone.start(c.P.root); } catch (e) { vscode.window.showErrorMessage(e.message); }
  });
}

module.exports = { activate, deactivate() {} };
