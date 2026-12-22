'use strict';

const { app, BrowserWindow, Menu, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_URL = 'http://127.0.0.1:3000';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const rawUrl = String(process.env.ERP_CLIENT_URL || DEFAULT_URL).trim();
const APP_URL = normalizeUrl(rawUrl);
const APP_ORIGIN = new URL(APP_URL).origin;
const STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json');

let mainWindow = null;

/**
 * 归一化 ERP 地址。
 *
 * 历史实现只判断能否 new URL()，于是 ERP_CLIENT_URL=http://evil.tld 就能让打包后的
 * 客户端加载任意远程页面（钓鱼 + 凭据窃取），而 isAppUrl 只与自身 origin 比较，
 * 完全失去防护意义。这里限制为 https 或回环地址的 http，并拒绝带凭据的 URL。
 */
function normalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_URL;
  try {
    const url = new URL(raw.includes('://') ? raw : `http://${raw}`);
    const isLoopback = LOOPBACK_HOSTS.has(url.hostname);
    const okScheme = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback);
    if (!okScheme || url.username || url.password) return DEFAULT_URL;
    return url.toString().replace(/\/$/, '');
  } catch {
    return DEFAULT_URL;
  }
}

function readWindowState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8'));
    const width = Number(raw.width);
    const height = Number(raw.height);
    return {
      width: Number.isFinite(width) ? Math.max(1100, width) : 1440,
      height: Number.isFinite(height) ? Math.max(700, height) : 920,
      maximized: Boolean(raw.maximized),
    };
  } catch {
    return { width: 1440, height: 920, maximized: false };
  }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = mainWindow.isMaximized() ? readWindowState() : mainWindow.getNormalBounds();
    fs.writeFileSync(
      STATE_FILE(),
      JSON.stringify(
        {
          width: bounds.width,
          height: bounds.height,
          maximized: mainWindow.isMaximized(),
        },
        null,
        2
      )
    );
  } catch {
    // Window state is non-critical; never block close because of it.
  }
}

function isAppUrl(target) {
  try {
    return new URL(target).origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

function openExternal(target) {
  try {
    const url = new URL(target);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      shell.openExternal(url.toString());
    }
  } catch {
    // Ignore malformed links from the page.
  }
}

function showOfflinePage(errorDescription) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.loadFile(path.join(__dirname, 'offline.html'), {
    query: {
      url: APP_URL,
      error: errorDescription || '无法连接本地 ERP 服务',
    },
  });
}

function createWindow() {
  const state = readWindowState();

  mainWindow = new BrowserWindow({
    title: 'IDURAR ERP',
    width: state.width,
    height: state.height,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    center: true,
    backgroundColor: '#f4f7fb',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  if (state.maximized) mainWindow.maximize();

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on('close', saveWindowState);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // All navigation stays inside the configured ERP server; external links go
  // to the system browser instead of opening uncontrolled Electron windows.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      mainWindow.loadURL(url);
    } else {
      openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      openExternal(url);
    }
  });

  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.on('did-fail-load', (_event, code, description, validatedUrl, isMainFrame) => {
    // -3 is ERR_ABORTED from an intentional navigation, not a server failure.
    if (!isMainFrame || code === -3) return;
    if (validatedUrl && validatedUrl.startsWith('file://')) return;
    showOfflinePage(`${description} (${code})`);
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();

    if (input.key === 'F5' || (input.control && key === 'r')) {
      event.preventDefault();
      mainWindow.webContents.reload();
      return;
    }
    if (input.key === 'F11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return;
    }
    if (!app.isPackaged && input.control && input.shift && key === 'i') {
      event.preventDefault();
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  });

  mainWindow.loadURL(APP_URL);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.idurar.erp.windows');
    Menu.setApplicationMenu(null);
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
