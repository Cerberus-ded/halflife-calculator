/* Защита веб-версии (1.6), Playwright:
 *  - политика CSP: страница работает без нарушений, а запросы к другим сайтам (кроме IAEA) блокируются;
 *  - вредоносный файл расчёта и формул (HTML и скрипты в именах, ключах и значениях) не встраивается в страницу;
 *  - обновление IAEA: «Скачать из IAEA» (ответ сайта подставляет тест), подменённые данные отклоняются,
 *    база не меняется; изменённая запись обновления в хранилище при запуске удаляется.
 * Запуск: node desktop/test/e2e-security.js */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { iaeaCsv } = require(path.join(__dirname, '..', '..', 'tests', 'iaea_fixture.js'));
const ROOT = path.resolve(__dirname, '..', '..');
const PAGE = 'file://' + path.join(ROOT, 'web', 'index.html');
const IAEA_URL = 'https://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all';
const D = 86400;
let fails = 0;
const check = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };

// HTML и скрипты, которые не должны попасть в страницу ни как разметка, ни как код
const X = '"><img src=x id=pwn1 onerror="window.__pwn=1"><svg id=pwn2 onload="window.__pwn=2"></svg><script id=pwn3>window.__pwn=3</script>';
const EVIL = JSON.stringify({
  format: 'halflife-calc', version: 4, roots: ['Cs-137', X, 'Sr-90'], activities: { 'Cs-137': 1000, 'Sr-90': X, [X]: 5 },
  hold: 1, holdUnit: 'y', holdExtra: X, actUnit: X, activityUnit: X,
  overrides: { 'Cs-137': { T: X, d: [[X, 1]] }, [X]: { T: 5 } }, molarMasses: { [X]: 1, 'Sr-90': X },
  purity: { target: X, limitPercent: X }, dates: { from: X, to: X }, uncertainty: { uA: X },
  generator: { interval: 1, unit: 'd', count: 2, eff: { [X]: 50 } }, note: X, app: X,
});

(async () => {
  console.log('Сценарий: защита веб-версии (CSP, вредоносные файлы, обновление IAEA)');
  const b = await chromium.launch();
  const errs = [];
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
    ctx.setDefaultTimeout(10000);
    // счётчик нарушений CSP и попыток выполнить чужой код
    await ctx.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
    });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(PAGE);
    await p.evaluate(() => { try { localStorage.clear(); } catch (e) { /* нет хранилища */ } });
    await p.reload();
    await p.waitForFunction(() => window.App);
    const dlgClick = async (value) => { await p.click(`#dlg button[value="${value}"]`); await p.waitForTimeout(150); };
    const dlgOpen = () => p.evaluate(() => !!(document.querySelector('#dlg') && document.querySelector('#dlg').open));
    const closeDlg = async () => { if (await dlgOpen()) { await p.keyboard.press('Escape'); await p.waitForTimeout(120); } };
    const csp = () => p.evaluate(() => window.__csp.slice());
    const pwned = () => p.evaluate(() => ({ pwn: window.__pwn || 0, nodes: document.querySelectorAll('#pwn1, #pwn2, #pwn3').length }));

    // ---- 1. политика CSP на месте и не мешает работе ----
    const meta = await p.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content');
    check(/script-src 'self'/.test(meta) && !/unsafe-eval/.test(meta) && /connect-src 'self' https:\/\/www-nds\.iaea\.org;/.test(meta) && /object-src 'none'/.test(meta),
      'CSP: скрипты только свои, сеть — только сайт IAEA');
    await p.evaluate(() => { App.run('preset', 'ra224-pb212'); });
    await p.waitForTimeout(150);
    await p.click('#calcBtn'); await p.waitForTimeout(250);
    for (const t of ['chart', 'scheme', 'formulas', 'result']) { await p.evaluate((x) => { App.run('tab', x); }, t); await p.waitForTimeout(150); }
    await p.evaluate(() => {
      window.__saved = [];
      window.HLSaveHook = async (blob, name) => { window.__saved.push({ name, size: blob.size }); return true; };
    });
    await p.evaluate(() => { App.run('protocol'); }); await p.waitForTimeout(500);
    await p.evaluate(() => { App.run('export'); }); await p.waitForTimeout(400);
    await p.evaluate(() => { App.run('ptable'); }); await p.waitForTimeout(200); await closeDlg();
    await p.evaluate(() => { App.run('guide'); }); await p.waitForTimeout(150); await closeDlg();
    const saved = await p.evaluate(() => window.__saved.map((s) => s.name + ':' + s.size));
    check(saved.length >= 2, 'протокол Word и Excel сохраняются при CSP: ' + saved.join(', '));
    check((await csp()).length === 0, 'обычная работа без нарушений CSP' + ((await csp()).length ? ': ' + (await csp()).join('; ') : ''));

    // ---- 2. страница не может обращаться к другим сайтам ----
    const blocked = await p.evaluate(async () => {
      const r = {};
      r.fetch = await fetch('https://example.com/', { mode: 'no-cors' }).then(() => false, () => true);
      r.img = await new Promise((res) => { const i = new Image(); i.onload = () => res(false); i.onerror = () => res(true); i.src = 'https://example.com/x.png'; });
      r.script = await new Promise((res) => { const s = document.createElement('script'); s.onload = () => res(false); s.onerror = () => res(true); s.src = 'https://example.com/x.js'; document.head.appendChild(s); });
      return r;
    });
    check(blocked.fetch && blocked.img && blocked.script, 'запросы к чужому сайту (fetch, картинка, скрипт) заблокированы');
    const v2 = await csp();
    check(v2.some((x) => /connect-src/.test(x)) && v2.some((x) => /img-src/.test(x)) && v2.some((x) => /script-src/.test(x)), 'блокирует именно CSP: ' + v2.length + ' нарушения');
    await p.evaluate(() => { window.__csp = []; });

    // ---- 3. вредоносный файл расчёта ----
    await p.evaluate(([t, n]) => { App.loadText(t, n, { path: null }); }, [EVIL, X + '.hlc']);
    await p.waitForTimeout(200);
    await closeDlg();
    await p.click('#calcBtn'); await p.waitForTimeout(250);
    await closeDlg();
    for (const t of ['chart', 'scheme', 'formulas', 'result']) { await p.evaluate((x) => { App.run('tab', x); }, t); await p.waitForTimeout(120); }
    for (const cmd of ['recent', 'data', 'about', 'mass', 'uncertainty', 'findHold', 'generator', 'backCalc']) {
      await p.evaluate((c) => { App.run(c); }, cmd); await p.waitForTimeout(150); await closeDlg();
    }
    await p.evaluate(() => { App.run('new'); }); await p.waitForTimeout(150);
    if (await dlgOpen()) await dlgClick('discard');
    let pw = await pwned();
    check(pw.pwn === 0 && pw.nodes === 0, `вредоносный .hlc: разметка не встроена, код не выполнен (узлов ${pw.nodes}, код ${pw.pwn})`);
    const foreign = await p.evaluate(() => document.querySelectorAll('img[src="x"], [onerror], [onload], script:not([src])').length);
    check(foreign === 0, 'в странице нет чужих элементов и обработчиков: ' + foreign);

    // ---- 4. вредоносные формулы (импорт CSV и текста) ----
    const csvEvil = `Изотоп,A0\nCs-137,1000\n${X},5\nSr-90,"${X.replace(/"/g, '""')}"\n`;
    await p.evaluate(([t, n]) => { App.run('openPath', { name: n, text: t }); }, [csvEvil, X + '.csv']);
    await p.waitForTimeout(400);
    await closeDlg();
    const txtEvil = `N_Cs137(t) = 1000*exp(-ln(2)/(30.08*365.2422*86400)*t)\n# ${X}\nT_${X} = 5\n`;
    await p.evaluate(([t, n]) => { App.run('openPath', { name: n, text: t }); }, [txtEvil, 'формулы ' + X + '.txt']);
    await p.waitForTimeout(400);
    await closeDlg();
    pw = await pwned();
    check(pw.pwn === 0 && pw.nodes === 0, `вредоносные формулы: разметка не встроена, код не выполнен (узлов ${pw.nodes}, код ${pw.pwn})`);
    check((await csp()).filter((x) => !/example\.com/.test(x)).length === 0 || pw.pwn === 0, 'CSP не дал выполнить встроенные обработчики');
    await p.evaluate(() => { App.run('new'); }); await p.waitForTimeout(150);
    if (await dlgOpen()) await dlgClick('discard');

    // ---- 5. обновление IAEA: «Скачать из IAEA» (ответ сайта подставляет тест) ----
    const T0 = await p.evaluate(() => window.NUCDB['Ac-225'][0]);
    let served = 0;
    let body = iaeaCsv({ 'Ac-225': { hl: 9.95, unit: 'd', unc: 0.03 } });
    await ctx.route(IAEA_URL, (route) => { served++; route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'Access-Control-Allow-Origin': '*' }, body }); });
    await p.evaluate(() => { App.run('updateData'); }); await p.waitForTimeout(150);
    check(/только к сайту IAEA/.test(await p.textContent('#dlgBody')), 'окно обновления говорит, куда обращается программа');
    await dlgClick('fetch'); await p.waitForTimeout(500);
    const sum = await p.textContent('#dlgBody');
    check(served === 1 && /Проверка пройдена/.test(sum) && /Отличаются: 1/.test(sum), 'скачано с сайта IAEA, проверено: ' + sum.slice(0, 90));
    await dlgClick('ok'); await p.waitForTimeout(150); await dlgClick('ok');
    const T1 = await p.evaluate(() => window.NUCDB['Ac-225'][0]);
    check(Math.abs(T1 / (9.95 * D) - 1) < 1e-12, 'обновление применено: T½(Ac-225) = 9,95 сут');

    // подменённые данные: эталон Cs-137 изменён — отказ, база прежняя
    body = iaeaCsv({ 'Ac-225': { hl: 5, unit: 'd' }, 'Cs-137': { hl: 25, unit: 'y' } });
    await p.evaluate(() => { App.run('updateData'); }); await p.waitForTimeout(150);
    await dlgClick('fetch'); await p.waitForTimeout(500);
    const bad = await p.textContent('#dlgBody');
    check(/Cs-137/.test(bad) && /не применено/.test(bad), 'подменённые данные отклонены: ' + bad.slice(0, 100));
    await closeDlg();
    const T2 = await p.evaluate(() => [window.NUCDB['Ac-225'][0], window.NUCDB['Cs-137'][0]]);
    check(Math.abs(T2[0] / (9.95 * D) - 1) < 1e-12 && Math.abs(T2[1] / (30.08 * 365.2422 * D) - 1) < 0.01, 'база не изменилась после отказа');
    // неполные данные (несколько строк) — отказ
    body = iaeaCsv({}, { only: ['Cs-137', 'Co-60', 'Ac-225'] });
    await p.evaluate(() => { App.run('updateData'); }); await p.waitForTimeout(150);
    await dlgClick('fetch'); await p.waitForTimeout(400);
    check(/не применено/.test(await p.textContent('#dlgBody')), 'неполная выгрузка отклонена');
    await closeDlg();

    // ---- 6. изменённая запись обновления в хранилище: при запуске не применяется и удаляется ----
    await p.evaluate(() => {
      const u = JSON.parse(localStorage.getItem('halflife.iaeaUpdate'));
      u.changes['Cs-137'] = 1; // подмена
      localStorage.setItem('halflife.iaeaUpdate', JSON.stringify(u));
    });
    await p.reload(); await p.waitForFunction(() => window.App); await p.waitForTimeout(200);
    const after = await p.evaluate(() => ({ cs: window.NUCDB['Cs-137'][0], ac: window.NUCDB['Ac-225'][0], stored: localStorage.getItem('halflife.iaeaUpdate') }));
    const note = await dlgOpen() ? await p.textContent('#dlgBody') : '';
    check(after.stored === null && Math.abs(after.ac - T0) < 1e-6 * T0 && after.cs > 9e8, 'изменённая запись удалена, расчёт по встроенной базе');
    check(/повреждено или изменено/.test(note), 'пользователь видит сообщение об этом');
    await closeDlg();
    await ctx.unroute(IAEA_URL);

    pw = await pwned();
    check(pw.pwn === 0 && pw.nodes === 0, 'за весь сценарий чужой код не выполнился');
    check(errs.length === 0, 'ошибок JS нет ' + errs.join('; '));
  } catch (e) { fails++; console.log('  ✗ сценарий прерван: ' + e.message.split('\n')[0]); }
  finally { await b.close(); }
  console.log(`${fails ? '✗' : '✓'} Защита веб-версии: ошибок ${fails}`);
  process.exit(fails ? 1 : 0);
})();
