/* Защита (1.6) без запуска программ: один и тот же разрешённый адрес во всех версиях, строгая политика CSP,
 * никаких внешних адресов и eval в коде страницы, ограничения окна в Electron и Android, контрольные суммы
 * и подтверждение сборки в выпуске, установщик для Windows.
 * Запуск: node tests/check_security.js */
'use strict';
const fs = require('fs');
const path = require('path');
const { ok, done } = require('./common');

console.log('Защита: адреса, CSP, оболочки, выпуск');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const IAEA = 'https://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all';

// 1. Один разрешённый адрес — везде одинаковый
const app = read('web/app.js'), policy = read('windows/policy.go'), main = read('desktop/main.js');
const java = read('android/src/ru/halflife/calc/MainActivity.java');
ok(app.includes(`const IAEA_URL = '${IAEA}'`), 'web/app.js: адрес выгрузки IAEA');
ok(policy.includes(`iaeaURL  = "${IAEA}"`) || policy.includes(`iaeaURL = "${IAEA}"`), 'windows/policy.go: тот же адрес');
ok(main.includes(`const IAEA_URL = '${IAEA}'`), 'desktop/main.js: тот же адрес');
ok(java.includes(`IAEA_URL = "${IAEA}"`), 'Android: тот же адрес');
ok(/IAEA_URL\.equals\(url\)/.test(java) && !/startsWith\("https:\/\/www-nds/.test(java), 'Android скачивает только этот адрес (точное совпадение)');
ok(/fetchAllowed\(u string\) bool \{ return u == iaeaURL \}/.test(policy), 'Windows скачивает только этот адрес (точное совпадение)');

// 2. CSP страницы
const html = read('web/index.html');
const meta = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
const dir = (csp) => Object.fromEntries(csp.split(';').map((x) => x.trim().split(/\s+/)).filter((x) => x[0]).map((x) => [x[0], x.slice(1)]));
const m = dir(meta);
ok(meta && html.indexOf(meta) < html.indexOf('<script'), 'CSP в index.html, до скриптов');
ok(JSON.stringify(m['script-src']) === JSON.stringify(["'self'"]), "script-src только 'self' (без unsafe-inline и unsafe-eval)");
ok(JSON.stringify(m['connect-src']) === JSON.stringify(["'self'", 'https://www-nds.iaea.org']), 'connect-src: только свои файлы и сайт IAEA');
for (const k of ['object-src', 'frame-src', 'base-uri', 'form-action']) ok(JSON.stringify(m[k]) === JSON.stringify(["'none'"]), `${k} 'none'`);
ok(m['default-src'] && m['default-src'].join() === "'self'", "default-src 'self'");
const server = read('windows/server.go');
const pageCSP = (server.match(/const pageCSP = ([\s\S]+?)\n\n/) || [])[1] || '';
const goText = pageCSP.replace(/"\s*\+\s*\n\s*"/g, '').replace(/^"|"$/g, '');
const g = dir(goText);
ok(JSON.stringify(g['connect-src']) === JSON.stringify(["'self'"]) && JSON.stringify(g['frame-ancestors']) === JSON.stringify(["'none'"]) && g['script-src'].join() === "'self'",
  'Windows: заголовок CSP ещё строже (страница не ходит в сеть вовсе, фреймы запрещены)');
ok(/X-Frame-Options/.test(server) && /allowed\[strings\.ToLower\(r\.Host\)\]/.test(server) && /ConstantTimeCompare/.test(server), 'Windows: проверка адреса сервера, запрет фреймов, ключ за постоянное время');

// 3. Код страницы: без встроенных скриптов, обработчиков, eval и внешних адресов (кроме IAEA и имён XML-схем)
ok(!/<script>/.test(html) && !/\son[a-z]+=/.test(html), 'index.html: нет встроенных скриптов и обработчиков');
const webJs = fs.readdirSync(path.join(ROOT, 'web')).filter((f) => f.endsWith('.js') && f !== 'nucdb.js');
const NS = /^https?:\/\/(schemas\.openxmlformats\.org|purl\.org|www\.w3\.org)\//;
const ext = [];
let evals = [];
for (const f of webJs) {
  const t = read('web/' + f);
  for (const u of t.match(/https?:\/\/[^\s"'`)<>\\]+/g) || []) if (!NS.test(u) && u !== IAEA) ext.push(f + ': ' + u);
  if (/\beval\s*\(|new Function\s*\(|setTimeout\(\s*['"`]/.test(t.replace(/:= eval\(/g, ''))) evals.push(f);
}
ok(ext.length === 0, 'в коде страницы нет других внешних адресов' + (ext.length ? ': ' + ext.slice(0, 5).join('; ') : ''));
ok(evals.length === 0, 'нет eval и new Function' + (evals.length ? ': ' + evals.join(', ') : ''));

// 4. Electron
ok(/contextIsolation: true, nodeIntegration: false, sandbox: true/.test(main), 'Electron: изоляция страницы и песочница');
ok(/webRequest\.onBeforeRequest/.test(main) && /cancel: !ok/.test(main), 'Electron: окно не ходит в сеть');
ok(/redirect: 'manual'/.test(main) && /iaeaUrlOk\(next\)/.test(main), 'Electron: переадресация только внутри сайта IAEA');
ok(/RunAsNode\]: false/.test(read('desktop/build.mjs')) && /OnlyLoadAppFromAsar\]: true/.test(read('desktop/build.mjs')), 'Electron: предохранители (RunAsNode, OnlyLoadAppFromAsar)');

// 5. Android
const mf = read('android/AndroidManifest.xml');
ok(/android:usesCleartextTraffic="false"/.test(mf), 'Android: обычный http запрещён');
ok(/setAllowFileAccess\(false\)/.test(java) && /setAllowUniversalAccessFromFileURLs\(false\)/.test(java), 'Android: страница не читает файлы устройства');
ok(/shouldInterceptRequest/.test(java) && /pageRequestOk/.test(java), 'Android: окно не ходит в сеть');
ok(/setInstanceFollowRedirects\(false\)/.test(java) && /HttpsURLConnection/.test(java), 'Android: только https, переадресация вручную и только на IAEA');
ok(/onPermissionRequest[\s\S]{0,80}request\.deny\(\)/.test(java), 'Android: запросы разрешений отклоняются');

// 6. Выпуск: контрольные суммы, подтверждение сборки, установщик
const rel = read('.github/workflows/release.yml');
ok(/SHA256SUMS/.test(rel) && /sha256sum/.test(rel), 'выпуск: файл контрольных сумм SHA256SUMS.txt');
ok(/actions\/attest-build-provenance/.test(rel) && /id-token: write/.test(rel) && /attestations: write/.test(rel), 'выпуск: подтверждение сборки GitHub (attestation)');
ok(exists('windows/installer/halflife-calc.nsi') && /halflife-calc-.*-setup\.exe|setup\.exe/.test(rel), 'выпуск: установщик для Windows');
const nsi = exists('windows/installer/halflife-calc.nsi') ? read('windows/installer/halflife-calc.nsi') : '';
ok(/\$PROGRAMFILES64/.test(nsi) && /CurrentVersion\\Uninstall/.test(nsi) && /\.hlc/.test(nsi) && /WebView2/.test(nsi), 'установщик: Program Files, «Приложения», файлы .hlc, WebView2');

process.exitCode = done('Защита') ? 1 : 0;
