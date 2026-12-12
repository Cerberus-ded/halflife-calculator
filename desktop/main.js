/* Калькулятор полураспада — настольная версия (Electron).
 * Окно показывает веб-версию из папки web/ (без сети). Нативное русское меню вызывает команды
 * страницы (window.App.run через preload), файлы открываются и сохраняются системными диалогами.
 *
 * Защита (1.6): окно не может обращаться в сеть (все запросы, кроме своих файлов, отклоняются), уходить
 * на другие адреса, открывать новые окна и получать разрешения (камера, микрофон и т. п.). Скачивается только
 * выгрузка IAEA — отдельным сеансом, по https, без переадресации на другие сайты. Ссылки открываются
 * в браузере, только если ведут на сайт IAEA. Без диалога можно записывать только в файлы, выбранные
 * пользователем в этом запуске.
 */
'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeTheme, session } = require('electron');
const path = require('path');
const fs = require('fs');

const WEB = path.join(__dirname, 'web');
const PRODUCT = 'Калькулятор полураспада';
let win = null;
let pageState = { dirty: false, hasResult: false, locked: false };
let presets = [];
let forceClose = false;
let lastDir = null;
// Открываются расчёты .hlc и формулы (Maple, LaTeX, Python, текст, CSV, Excel) — формат узнаёт страница (formula-import.js)
const FORMULA_EXT = ['mpl', 'tex', 'py', 'txt', 'csv', 'tsv', 'xlsx'];
const OPEN_RE = new RegExp(`\\.(hlc|json|${FORMULA_EXT.join('|')})$`, 'i');
let pendingFile = fileFromArgs(process.argv); // после OPEN_RE: иначе запуск с файлом падает (ReferenceError)

// ---------- что разрешено в сети и на диске (как windows/policy.go) ----------
const IAEA_URL = 'https://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all';
const IAEA_HOST = 'www-nds.iaea.org';
const MAX_DOWNLOAD = 32 * 1024 * 1024;
/** Скачивать можно только выгрузку IAEA — адрес в точности. */
const fetchAllowed = (u) => u === IAEA_URL;
function iaeaUrlOk(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && x.host === IAEA_HOST && !x.username && !x.password; } catch (e) { return false; }
}
/** Ссылки из окна открываются в браузере, только если ведут на сайт IAEA. */
const linkAllowed = (u) => typeof u === 'string' && u.length <= 2048 && iaeaUrlOk(u);
/** Файлы, выбранные пользователем в этом запуске: только в них страница пишет без диалога. */
const chosen = new Set();
const pathKey = (p) => { const r = path.resolve(String(p)); return process.platform === 'win32' ? r.toLowerCase() : r; };
const choose = (p) => { if (p) chosen.add(pathKey(p)); };
if (pendingFile) choose(pendingFile);

/** Выгрузка IAEA: отдельный сеанс без кэша и cookies, только https, переадресация — только внутри сайта IAEA. */
async function downloadIaea(url) {
  if (!fetchAllowed(url)) throw new Error('Адрес не разрешён');
  const ses = session.fromPartition('halflife-iaea', { cache: false });
  let u = url;
  for (let hop = 0; hop <= 3; hop++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 90000);
    try {
      const r = await ses.fetch(u, { cache: 'no-store', redirect: 'manual', credentials: 'omit', signal: ctl.signal });
      if (r.type === 'opaqueredirect' || r.status === 0) throw new Error('Сайт IAEA переадресовал запрос — загрузка остановлена');
      if (r.status >= 300 && r.status < 400) {
        const next = new URL(r.headers.get('location') || '', u).href;
        if (!iaeaUrlOk(next)) throw new Error('Переадресация на другой сайт запрещена');
        u = next;
        continue;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (Number(r.headers.get('content-length') || 0) > MAX_DOWNLOAD) throw new Error('Ответ слишком большой');
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_DOWNLOAD) throw new Error('Ответ слишком большой');
      return buf.toString('utf8');
    } finally { clearTimeout(timer); }
  }
  throw new Error('Слишком много переадресаций');
}

/** Ограничения окна и сеансов — до создания окна. */
function lockDown() {
  const def = session.defaultSession;
  // окно само в сеть не ходит: разрешены только свои файлы (file://) и то, что создаёт страница (blob:, data:)
  def.webRequest.onBeforeRequest((d, cb) => {
    const ok = /^(file|blob|data|devtools|chrome-extension):/i.test(d.url);
    if (!ok) console.warn('защита: заблокирован запрос окна', String(d.url).slice(0, 200));
    cb({ cancel: !ok });
  });
  def.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'));
  def.setPermissionCheckHandler((wc, perm) => perm === 'clipboard-sanitized-write');
  // сеанс выгрузки IAEA: только сайт IAEA по https
  const iaea = session.fromPartition('halflife-iaea', { cache: false });
  iaea.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !iaeaUrlOk(d.url) }));
  iaea.setPermissionRequestHandler((wc, perm, cb) => cb(false));
}
app.on('web-contents-created', (e, contents) => {
  contents.on('will-attach-webview', (ev) => ev.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (linkAllowed(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (ev, url) => {
    ev.preventDefault();
    if (linkAllowed(url)) shell.openExternal(url);
  });
  contents.on('will-redirect', (ev) => ev.preventDefault());
});

app.setAppUserModelId('ru.halflife.calc');
app.setName(PRODUCT);

function fileFromArgs(argv) {
  const f = argv.slice(1).find((a) => OPEN_RE.test(a) && fs.existsSync(a));
  return f ? path.resolve(f) : null;
}
function readProject(p) {
  // Excel — двоичный файл: страница получает байты, остальное — текстом
  if (/\.xlsx$/i.test(p)) return { path: p, name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)) };
  return { path: p, name: path.basename(p), text: fs.readFileSync(p, 'utf8') };
}
function send(cmd, arg) {
  if (win && !win.isDestroyed()) win.webContents.send('cmd', cmd, arg);
}

function buildMenu() {
  const item = (label, cmd, accelerator, extra) => ({ label, accelerator, click: () => send(cmd), ...(extra || {}) });
  const template = [
    { label: '&Файл', submenu: [
      item('Новый', 'new', 'CmdOrCtrl+N'),
      item('Открыть…', 'open', 'CmdOrCtrl+O'),
      item('Недавние расчёты…', 'recent'),
      { type: 'separator' },
      item('Сохранить', 'save', 'CmdOrCtrl+S'),
      item('Сохранить как…', 'saveAs', 'CmdOrCtrl+Shift+S'),
      { type: 'separator' },
      item('Экспорт в Excel (.xlsx)…', 'export', 'CmdOrCtrl+E', { enabled: !!pageState.hasResult }),
      item('Экспорт формул…', 'exportFormulas'),
      item('Протокол в Word (.docx)…', 'protocol', undefined, { enabled: !!pageState.hasResult }),
      item('Печать протокола / PDF…', 'print', 'CmdOrCtrl+P', { enabled: !!pageState.hasResult }),
      { type: 'separator' },
      { label: 'Выход', accelerator: 'Alt+F4', click: () => { if (win) win.close(); } },
    ] },
    { label: '&Правка', submenu: [
      { label: 'Отменить', role: 'undo' }, { label: 'Повторить', role: 'redo' }, { type: 'separator' },
      { label: 'Вырезать', role: 'cut' }, { label: 'Копировать', role: 'copy' }, { label: 'Вставить', role: 'paste' },
      { label: 'Выделить всё', role: 'selectAll' },
    ] },
    { label: '&Расчёт', submenu: [
      item('Рассчитать', 'calc', 'F9', { enabled: !pageState.locked }),
      item('Изменить данные', 'edit', 'F2', { enabled: !!pageState.locked }),
      { type: 'separator' },
      item('Таблица', 'tab', 'CmdOrCtrl+1', { click: () => send('tab', 'result') }),
      item('График', 'tab', 'CmdOrCtrl+2', { click: () => send('tab', 'chart') }),
      item('Схема', 'tab', 'CmdOrCtrl+3', { click: () => send('tab', 'scheme') }),
      item('Формулы', 'tab', 'CmdOrCtrl+4', { click: () => send('tab', 'formulas') }),
    ] },
    { label: '&Данные', submenu: [
      item('Ядерные данные…', 'data'),
      item('Таблица Менделеева…', 'ptable'),
      item('Сбросить правки T½', 'resetOverrides'),
      item('Обновить данные IAEA…', 'updateData'),
    ] },
    { label: '&Инструменты', submenu: [
      item('Подбор выдержки…', 'findHold'),
      item('Пересчёт от измерения…', 'backCalc'),
      item('Погрешность результата…', 'uncertainty'),
      item('Масса и активность…', 'mass'),
      item('Генератор: многократные отборы…', 'generator'),
    ] },
    { label: 'При&меры', submenu: presets.length
      ? presets.map((p) => ({ label: p.title, click: () => send('preset', p.id) }))
      : [{ label: 'Нет примеров', enabled: false }] },
    { label: '&Вид', submenu: [
      { label: 'Крупнее', role: 'zoomIn', accelerator: 'CmdOrCtrl+=' },
      { label: 'Мельче', role: 'zoomOut' },
      { label: 'Обычный размер', role: 'resetZoom' },
      { type: 'separator' },
      { label: 'Во весь экран', role: 'togglefullscreen' },
      // инструменты разработчика — только при запуске из исходников (npm start), в собранной программе их нет
      ...(app.isPackaged ? [] : [{ type: 'separator' }, { label: 'Инструменты разработчика', role: 'toggleDevTools', accelerator: 'CmdOrCtrl+Shift+I' }]),
    ] },
    { label: '&Справка', submenu: [
      item('Как пользоваться', 'guide', 'F1'),
      { type: 'separator' },
      item('О программе', 'about'),
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 360, minHeight: 480,
    title: PRODUCT, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c2026' : '#e3e6ea',
    icon: fs.existsSync(path.join(__dirname, 'icon.png')) ? path.join(__dirname, 'icon.png') : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      webviewTag: false, navigateOnDragDrop: false, safeDialogs: true, devTools: !app.isPackaged,
    },
  });
  win.once('ready-to-show', () => win.show());
  // ссылки (только на сайт IAEA) — в системный браузер, уход со страницы и новые окна запрещены: web-contents-created
  win.webContents.on('did-finish-load', () => {
    if (pendingFile) {
      const f = pendingFile; pendingFile = null;
      try { send('openPath', readProject(f)); } catch (err) { dialog.showErrorBox('Не удалось открыть файл', f + '\n' + err.message); }
    }
  });
  win.on('close', (e) => {
    if (!forceClose && pageState.dirty) { e.preventDefault(); send('closeRequest'); }
  });
  win.webContents.on('render-process-gone', () => { forceClose = true; });
  win.on('closed', () => { win = null; });
  win.loadFile(path.join(WEB, 'index.html'));
}

// ---------- мост со страницей ----------
ipcMain.on('state', (e, s) => {
  const relevant = (x) => `${!!x.hasResult}|${!!x.locked}`;
  const rebuild = relevant(s || {}) !== relevant(pageState);
  pageState = s || {};
  if (rebuild) buildMenu();
});
ipcMain.on('presets', (e, list) => { presets = Array.isArray(list) ? list.slice(0, 50) : []; buildMenu(); });
ipcMain.on('close-now', () => { forceClose = true; if (win) win.close(); });

const FILTER_HLC = { name: 'Расчёт полураспада (*.hlc)', extensions: ['hlc'] };
// Загрузка выгрузки IAEA LiveChart: из главного процесса нет ограничений CORS; разрешён один адрес (downloadIaea).
// Сами данные проверяет страница перед применением (web/tools.js, checkIaea).
ipcMain.handle('fetch-text', async (e, url) => {
  if (!fromOwnPage(e)) throw new Error('Адрес не разрешён');
  return downloadIaea(url);
});
/** Вызов пришёл со своей страницы (file://…/web/index.html), а не из чужого фрейма или окна. */
function fromOwnPage(e) {
  try { const u = (e.senderFrame && e.senderFrame.url) || ''; return !u || u.startsWith('file:'); } catch (err) { return false; }
}

ipcMain.handle('open-file', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Открыть расчёт или формулы', defaultPath: lastDir || app.getPath('documents'),
    filters: [{ name: 'Расчёт и формулы', extensions: ['hlc', ...FORMULA_EXT] }, FILTER_HLC,
      { name: 'Формулы (Maple, LaTeX, Python, текст, CSV, Excel)', extensions: FORMULA_EXT }, { name: 'JSON', extensions: ['json'] }, { name: 'Все файлы', extensions: ['*'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  lastDir = path.dirname(r.filePaths[0]);
  choose(r.filePaths[0]);
  if (/\.hlc$/i.test(r.filePaths[0])) app.addRecentDocument(r.filePaths[0]);
  return readProject(r.filePaths[0]);
});
ipcMain.handle('save-file', async (e, opts) => {
  opts = opts || {};
  if (!fromOwnPage(e)) return null;
  let target = opts.path || null;
  if (target && !chosen.has(pathKey(target))) {
    // путь не выбран пользователем в этом запуске (из черновика или «Недавних расчётов»): показываем диалог
    if (!opts.suggestedName) opts.suggestedName = path.basename(String(target));
    try { if (fs.statSync(path.dirname(String(target))).isDirectory()) lastDir = path.dirname(String(target)); } catch (err) { /* папки нет */ }
    target = null;
  }
  if (!target) {
    const filters = Array.isArray(opts.filters) && opts.filters.length ? opts.filters : [];
    const r = await dialog.showSaveDialog(win, {
      title: 'Сохранить', defaultPath: path.join(lastDir || app.getPath('documents'), String(opts.suggestedName || 'расчёт')),
      filters: [...filters.map((f) => (f.extensions && f.extensions[0] === 'hlc' ? FILTER_HLC : f)), { name: 'Все файлы', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  const data = typeof opts.data === 'string' ? opts.data : Buffer.from(opts.data || []);
  fs.writeFileSync(target, data);
  lastDir = path.dirname(target);
  choose(target);
  if (/\.hlc$/i.test(target)) app.addRecentDocument(target);
  return { path: target, name: path.basename(target) };
});

// второй запуск с файлом (двойной щелчок по .hlc при открытом окне) — открываем в этом окне
const single = app.requestSingleInstanceLock();
if (!single) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => {
    const f = fileFromArgs(argv);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    if (f) {
      choose(f);
      try { send('openPath', readProject(f)); } catch (err) { dialog.showErrorBox('Не удалось открыть файл', f + '\n' + err.message); }
    }
  });
  app.whenReady().then(() => { lockDown(); buildMenu(); createWindow(); });
  app.on('window-all-closed', () => app.quit());
}

// для проверок (tests/check_desktop_main.js)
module.exports = { IAEA_URL, fetchAllowed, linkAllowed, downloadIaea };
