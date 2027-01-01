'use strict';

const { app, BrowserWindow, Menu, Tray, shell, nativeImage, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { startNabzServer } = require('../server/server-core.cjs');
const { buildTraySummary } = require('./live-tray.cjs');

let pkg = { version: '2.1.0' };
try {
  pkg = require('../package.json');
} catch {}

const APP_ID = 'ir.nabznet.desktop';
const isDev = !app.isPackaged;
let mainWindow = null;
let tray = null;
let serverInfo = null;
let isQuitting = false;
let trayTimer = null;
let traySignature = '';
let trayTooltip = '';

app.setAppUserModelId(APP_ID);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function resolveIcon() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'web', 'icons', 'icon-256.png')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const image = nativeImage.createFromPath(candidate);
      if (!image.isEmpty()) return image;
    }
  }
  return undefined;
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'window-state.json'), 'utf8');
    const state = JSON.parse(raw);
    if (state && Number.isFinite(state.width) && Number.isFinite(state.height)) {
      return {
        width: Math.max(1020, Math.min(2400, state.width)),
        height: Math.max(680, Math.min(1600, state.height)),
        x: Number.isFinite(state.x) ? state.x : undefined,
        y: Number.isFinite(state.y) ? state.y : undefined,
        maximized: Boolean(state.maximized)
      };
    }
  } catch {}
  return { width: 1380, height: 900, maximized: false };
}

function saveWindowState() {
  if (!mainWindow) return;
  try {
    const bounds = mainWindow.getNormalBounds ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    const state = {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      maximized: mainWindow.isMaximized()
    };
    fs.writeFileSync(path.join(app.getPath('userData'), 'window-state.json'), JSON.stringify(state), 'utf8');
  } catch {}
}

function createWindow() {
  const saved = loadWindowState();
  const icon = resolveIcon();

  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    minWidth: 1000,
    minHeight: 660,
    show: false,
    backgroundColor: '#050811',
    icon,
    title: 'نبض نت — مدیریت هوشمند حجم اینترنت',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#070b14',
      symbolColor: '#d7e2f4',
      height: 38
    },
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (saved.maximized) mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.on('resize', saveWindowState);
  mainWindow.on('move', saveWindowState);
  mainWindow.on('close', (event) => {
    saveWindowState();
    if (!isQuitting && tray && app.isPackaged) {
      // Keep the local monitor alive in the tray so the phone stays connected.
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'question',
        buttons: ['کوچک‌کردن به سینی سیستم', 'خروج کامل', 'انصراف'],
        defaultId: 0,
        cancelId: 2,
        title: 'نبض نت',
        message: 'نبض نت را در سینی سیستم نگه دارم یا کامل ببندم؟',
        detail: 'در حالت سینی سیستم، پایش زنده و همگام‌سازی موبایل ادامه دارد.'
      });
      if (choice === 0) {
        event.preventDefault();
        mainWindow.hide();
        return;
      }
      if (choice === 2) {
        event.preventDefault();
        return;
      }
      isQuitting = true;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (serverInfo) {
    mainWindow.loadURL(`${serverInfo.url}/?desktop=1`);
  }

  // Open external links in the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (serverInfo && url.startsWith(serverInfo.url)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    if (input.key === 'F12' && isDev) mainWindow.webContents.toggleDevTools();
    if (ctrl && input.key === 'F5') {
      event.preventDefault();
      mainWindow.webContents.reload();
    }
    if (ctrl && (input.key === '=' || input.key === '+')) {
      event.preventDefault();
      mainWindow.webContents.setZoomLevel(Math.min(2, mainWindow.webContents.getZoomLevel() + 0.25));
    }
    if (ctrl && input.key === '-') {
      event.preventDefault();
      mainWindow.webContents.setZoomLevel(Math.max(-2, mainWindow.webContents.getZoomLevel() - 0.25));
    }
    if (ctrl && input.key === '0') {
      event.preventDefault();
      mainWindow.webContents.setZoomLevel(0);
    }
  });

  if (isDev) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      const ctrl = input.control || input.meta;
      const shift = input.shift;
      if (input.type === 'keyDown' && ctrl && shift && input.key.toLowerCase() === 'i') {
        mainWindow.webContents.toggleDevTools();
      }
    });
    mainWindow.webContents.on('context-menu', (_event, params) => {
      if (!params.isEditable) return;
      Menu.buildFromTemplate([
        { role: 'cut', label: 'برش' },
        { role: 'copy', label: 'کپی' },
        { role: 'paste', label: 'چسباندن' },
        { type: 'separator' },
        { role: 'selectAll', label: 'انتخاب همه' }
      ]).popup({ window: mainWindow });
    });
  }
}

function buildTrayMenu(summary) {
  return Menu.buildFromTemplate([
    { label: summary.speedLine, enabled: false },
    { label: summary.sessionLine, enabled: false },
    { type: 'separator' },
    {
      label: 'نمایش پنجره نبض نت',
      click: () => {
        if (!mainWindow) return;
        mainWindow.show();
        mainWindow.focus();
      }
    },
    {
      label: 'بازکردن پوشه داده‌ها',
      click: () => shell.openPath(app.getPath('userData'))
    },
    { type: 'separator' },
    {
      label: 'خروج',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
}

function updateTrayLive() {
  if (!tray) return;
  let stats = null;
  try {
    stats = serverInfo && typeof serverInfo.getStats === 'function' ? serverInfo.getStats() : null;
  } catch {}
  const summary = buildTraySummary(stats);
  if (summary.tooltip !== trayTooltip) {
    trayTooltip = summary.tooltip;
    tray.setToolTip(summary.tooltip);
  }
  if (summary.signature !== traySignature) {
    traySignature = summary.signature;
    tray.setContextMenu(buildTrayMenu(summary));
  }
}

function createTray() {
  const icon = resolveIcon();
  if (!icon) return;
  try {
    tray = new Tray(icon.resize({ width: 24, height: 24 }));
    tray.setToolTip('نبض نت — پایش زنده حجم اینترنت');
    updateTrayLive();
    tray.on('click', () => {
      if (!mainWindow) return;
      if (mainWindow.isVisible()) mainWindow.hide();
      else {
        mainWindow.show();
        mainWindow.focus();
      }
    });
    trayTimer = setInterval(updateTrayLive, 1000);
    if (trayTimer.unref) trayTimer.unref();
  } catch {}
}

if (gotLock) {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      serverInfo = await startNabzServer({
        port: Number(process.env.NABZNET_PORT) || 8765,
        host: '0.0.0.0',
        rootDir: path.join(__dirname, '..', 'web'),
        dataDir: app.getPath('userData'),
        version: pkg.version,
        stats: true
      });
    } catch (err) {
      dialog.showErrorBox('خطا در راه‌اندازی نبض نت', String(err && err.message ? err.message : err));
      app.quit();
      return;
    }
    // Remove any legacy service worker / cache storage for this origin before
    // loading, so an older preview registration can never serve stale assets.
    try {
      await session.defaultSession.clearStorageData({
        origin: serverInfo.url,
        storages: ['serviceworkers', 'cachestorage']
      });
    } catch {}
    createWindow();
    createTray();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else if (mainWindow) mainWindow.show();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('will-quit', async () => {
    if (trayTimer) {
      clearInterval(trayTimer);
      trayTimer = null;
    }
    if (tray) {
      tray.destroy();
      tray = null;
    }
    if (serverInfo) {
      try {
        await serverInfo.close();
      } catch {}
    }
  });
}
