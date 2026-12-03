/**
 * Desktop shell (Windows .exe via electron-builder). Loads the same web build (dist/) from disk;
 * all data lives in Supabase, so the PC, the phone (GitHub Pages) and other family members
 * see the same numbers. The window has no Node access (sandbox + contextIsolation).
 */
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('node:path');

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
const INDEX = path.join(__dirname, '..', 'dist', 'index.html');
const isAppUrl = (url) => url.startsWith('file://') && decodeURIComponent(new URL(url).pathname).endsWith('/dist/index.html');

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 380,
    minHeight: 600,
    title: 'Finanças da Família',
    backgroundColor: '#eef0f5',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(INDEX);

  // links to other sites (e.g. Supabase docs, e-mail confirmation) open in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!isAppUrl(url)) { e.preventDefault(); if (/^https?:\/\//.test(url)) void shell.openExternal(url); }
  });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Arquivo', submenu: [{ role: 'reload', label: 'Recarregar' }, { type: 'separator' }, { role: 'quit', label: 'Sair' }] },
    { label: 'Exibir', submenu: [{ role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' }, { role: 'resetZoom', label: 'Tamanho original' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Tela cheia' }] },
  ]));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
