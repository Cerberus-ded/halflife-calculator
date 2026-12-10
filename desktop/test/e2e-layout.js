/* Проверка вёрстки (версия 1.5): ничего не вылезает за экран и за свои рамки, кнопки и поля не наезжают
 * друг на друга, подписи и подсказки в полях не обрезаны. Компьютер, окно exe на ноутбуке, планшет и телефоны,
 * светлая и тёмная тема; главная, примеры, ввод массой, результат, вкладки и все окна инструментов. Playwright.
 * Запуск: node desktop/test/e2e-layout.js [папка для скриншотов]; LAYOUT_SIZES=phone-320,desk — только эти размеры. */
'use strict';
const path = require('path');
const { chromium } = require('playwright');
const OUT = process.argv[2] || '';
const PAGE = 'file://' + path.resolve(__dirname, '..', '..', 'web', 'index.html');

// ширина × высота: компьютер, окно exe на ноутбуке 1366×768 при 125 %, узкие окна, планшет, телефоны (APK и сайт)
const ALL_SIZES = [['desk', 1280, 840], ['exe-laptop', 1027, 547], ['window-860', 860, 700], ['tablet', 768, 1024], ['window-640', 640, 720], ['phone', 390, 844], ['phone-360', 360, 740], ['phone-320', 320, 640]];
// LAYOUT_SIZES=phone-320,phone — проверить только эти размеры (быстрее при правках)
const SIZES = ALL_SIZES.filter((x) => !process.env.LAYOUT_SIZES || process.env.LAYOUT_SIZES.split(',').includes(x[0]));
const THEMES = ['light', 'dark'];
const DOC = (extra) => JSON.stringify(Object.assign({ format: 'halflife-calc', version: 4, roots: ['Th-229', 'Th-228'],
  activities: { 'Th-229': 1e6, 'Th-228': 2500 }, hold: 7, holdUnit: 'd', holdExtra: [1, 14, 30] }, extra || {}));

/** Проверка в странице: список замечаний {kind, el, text}. */
function audit() {
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  const out = [];
  const name = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) return s + '#' + el.id;
    const c = [...el.classList].slice(0, 2).join('.'); if (c) s += '.' + c;
    const p = el.closest('[id]'); return (p && p !== el ? p.tagName.toLowerCase() + '#' + p.id + ' ' : '') + s;
  };
  const label = (el) => (el.getAttribute('aria-label') || el.placeholder || el.value || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  const add = (kind, el, extra) => out.push({ kind, el: name(el), text: label(el) + (extra ? ' · ' + extra : '') });
  if (document.documentElement.scrollWidth > vw + 1) out.push({ kind: 'прокрутка вбок у страницы', el: 'html', text: `${document.documentElement.scrollWidth} > ${vw}` });

  const shown = (el) => {
    if (el.closest('[hidden], template, svg, canvas, select, .sr-only, .visually-hidden')) return false;
    const d = el.closest('details:not([open])'); if (d && !el.closest('summary')) return false; // свёрнутое не видно
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5;
  };
  /** Видимая часть элемента с учётом прокручиваемых и обрезающих предков. */
  function visibleRect(el) {
    const r = el.getBoundingClientRect();
    let l = r.left, t = r.top, rr = r.right, b = r.bottom;
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.contain.includes('paint')) {
        const pr = p.getBoundingClientRect();
        l = Math.max(l, pr.left); t = Math.max(t, pr.top); rr = Math.min(rr, pr.right); b = Math.min(b, pr.bottom);
      }
      if (cs.position === 'fixed') break;
    }
    return { l, t, r: rr, b, w: rr - l, h: b - t };
  }
  const all = [...document.body.querySelectorAll('*')].filter(shown);
  // ширина текста тем же шрифтом, что у поля (скрытая строка-образец)
  const mirror = document.body.appendChild(document.createElement('span'));
  mirror.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre';
  const textW = (s, cs) => {
    for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'letterSpacing', 'fontFeatureSettings', 'fontVariantNumeric']) mirror.style[k] = cs[k];
    mirror.textContent = s; return mirror.getBoundingClientRect().width;
  };
  const floating = all.filter((e) => /absolute|fixed/.test(getComputedStyle(e).position));
  const spill = new Set();
  for (const el of all) {
    const cs = getComputedStyle(el);
    const vr = visibleRect(el);
    if (vr.w > 0.5 && vr.h > 0.5 && (vr.r > vw + 1 || vr.l < -1) && cs.position !== 'fixed') add('вылезает за край экрана', el, `${Math.round(vr.l)}…${Math.round(vr.r)} из ${vw}`);
    const inline = cs.display === 'inline' || cs.display === 'contents';
    if (inline || el.matches('html, body, main, table, thead, tbody, tr, pre, textarea, .table-wrap, .scheme-wrap, .chart-box, dialog, form, details, .dlg-body')) continue;
    const ox = cs.overflowX, oy = cs.overflowY;
    const overX = el.scrollWidth - el.clientWidth > 1, overY = el.scrollHeight - el.clientHeight > 2 && cs.height !== 'auto' && !/auto|scroll/.test(oy);
    const pox = el.parentElement ? getComputedStyle(el.parentElement).overflowX : 'visible';
    if (ox === 'visible' && overX && el.clientWidth > 0 && !/auto|scroll/.test(pox) && !floating.some((f) => f !== el && el.contains(f))) spill.add(el);
    else if ((ox === 'hidden' || ox === 'clip') && overX && !el.matches('input, select, textarea') && cs.textOverflow !== 'ellipsis' && el.clientWidth > 8) add('текст обрезан по ширине', el, `${el.scrollWidth} > ${el.clientWidth}`);
    if (oy === 'visible' && overY && el.clientHeight > 0 && /^(button|label|a|span|td|th)$/i.test(el.tagName)) add('текст вылезает по высоте', el, `${el.scrollHeight} > ${el.clientHeight}`);
  }
  // таблица ввода помещается в карточку без прокрутки вбок (кроме самых узких телефонов: там первый столбец закреплён и таблица листается)
  for (const el of all.filter((e) => (vw >= 360 && e.matches('.input-wrap')) || (vw >= 1000 && e.matches('.result-wrap')))) {
    if (el.scrollWidth - el.clientWidth > 1) add('таблица шире карточки (прокрутка вбок)', el, `${el.scrollWidth} > ${el.clientWidth}`);
  }
  // из вложенных вылезаний — самое глубокое
  for (const el of spill) if (![...spill].some((o) => o !== el && el.contains(o))) add('содержимое шире своей рамки', el, `${el.scrollWidth} > ${el.clientWidth}`);

  // поля ввода: подсказка (placeholder) и короткое значение должны помещаться; выпадающие списки — выбранный пункт
  for (const el of all.filter((e) => e.matches('input[type="text"], input:not([type]), input[type="search"], select'))) {
    const cs = getComputedStyle(el);
    let box = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (el.tagName === 'SELECT') {
      if (cs.appearance !== 'none') box -= 22; // стрелка системного списка
      const o = el.options[el.selectedIndex]; const s = o ? o.textContent.trim() : '';
      const w = textW(s, cs); if (w > box + 1) add('выбранный пункт списка обрезан', el, `«${s}» ${Math.round(w)} > ${Math.round(box)}`);
    } else {
      // браузер сам меряет: подсказку временно ставим значением и сравниваем ширину текста с полем
      const v = el.value, s = v || el.placeholder || '';
      if (s && s.length < 60 && (!v || /^[\d\s,.eE+-]+$/.test(v))) { // своё длинное слово пользователь может и прокрутить
        const pf = v ? '' : getComputedStyle(el, '::placeholder').fontSize; // у подсказки бывает свой размер шрифта
        if (pf) el.style.fontSize = pf;
        el.value = s; const over = el.scrollWidth - el.clientWidth; el.value = v;
        if (pf) el.style.fontSize = '';
        if (over > 1) add(v ? 'значение поля не помещается' : 'подсказка в поле обрезана', el, `не хватает ${over} px`);
      }
    }
  }
  // кнопки, поля и подписи не наезжают друг на друга (внутри одного слоя: страница, меню, окно)
  const layer = (el) => {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      if (p.matches('dialog[open], .menu-list, .iso-sug') || /sticky|fixed/.test(getComputedStyle(p).position)) return p;
    }
    return document.body;
  };
  const boxes = all.filter((e) => e.matches('button, input, select, textarea, label, a, h1, h2, h3, .chip, kbd, .src, .stable-note, .step-num'))
    .map((e) => ({ e, r: visibleRect(e), L: layer(e) })).filter((x) => x.r.w > 1 && x.r.h > 1);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.L !== b.L || a.e.contains(b.e) || b.e.contains(a.e)) continue;
    if (a.e.tagName === 'LABEL' && (a.e.control === b.e || a.e.htmlFor === b.e.id)) continue;
    if (b.e.tagName === 'LABEL' && (b.e.control === a.e || b.e.htmlFor === a.e.id)) continue;
    const ix = Math.min(a.r.r, b.r.r) - Math.max(a.r.l, b.r.l), iy = Math.min(a.r.b, b.r.b) - Math.max(a.r.t, b.r.t);
    if (ix > 2 && iy > 2) add('наезжает на ' + name(b.e) + ' «' + label(b.e).slice(0, 25) + '»', a.e, `${Math.round(ix)}×${Math.round(iy)}`);
  }
  // окна и открытые меню целиком на экране
  for (const el of all.filter((e) => e.matches('dialog[open], .menu.open > .menu-list'))) {
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) add('окно или меню не помещается на экран', el, `${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)} из ${vw}×${vh}`);
  }
  mirror.remove();
  return out;
}

(async () => {
  console.log('Вёрстка: ничего не вылезает и не наезжает');
  const b = await chromium.launch();
  const found = new Map(); // вид замечания → места
  let shots = 0;
  try {
    for (const [tag, w, h] of SIZES) for (const theme of THEMES) {
      const mobile = w < 500;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: theme, isMobile: mobile, hasTouch: mobile });
      ctx.setDefaultTimeout(8000);
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(e.message));
      await p.goto(PAGE);
      await p.evaluate(() => { try { localStorage.clear(); } catch (e) { /* нет хранилища */ } });
      await p.reload(); await p.waitForTimeout(150);
      const cfg = `${tag}-${theme}`;
      const check = async (state, shot) => {
        await p.waitForTimeout(120);
        for (const x of await p.evaluate(audit)) {
          const k = `${x.kind}: ${x.el} «${x.text.replace(/ · .*/, '')}»`;
          if (!found.has(k)) found.set(k, []);
          found.get(k).push(`${cfg}/${state}` + (x.text.includes(' · ') ? ` (${x.text.replace(/.* · /, '')})` : ''));
        }
        if (OUT && shot) { await p.screenshot({ path: path.join(OUT, `${cfg}-${state}.png`) }); shots++; }
      };
      const closeDlg = async () => { await p.evaluate(() => { for (const d of document.querySelectorAll('dialog[open]')) d.close('cancel'); }); await p.waitForTimeout(80); };

      await check('start', true);
      for (const [i, m] of ['Файл', 'Данные', 'Инструменты', 'Справка'].entries()) {
        await p.click(`#menubar .menu:nth-child(${i + 1}) > .menu-btn`); await check('menu-' + m, i === 0);
        await p.keyboard.press('Escape'); await p.evaluate(() => document.body.click());
      }
      await p.click('.examples-menu .menu-btn'); await check('examples', true);
      await p.click('[data-preset="u238-secular"]'); await p.waitForTimeout(200);
      await p.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
      await check('u238-input', true);
      // длинный ряд при вводе массой: четыре столбца с «M, г/моль»
      await p.selectOption('#actUnit', 'g'); await p.fill('#inputTable input[data-name="U-238"]', '1'); await check('u238-mass', true);
      await p.selectOption('#actUnit', 'Bq');
      // длинные сообщения об ошибках
      await p.fill('#rootInput', 'неизвестный-изотоп-12345'); await p.click('#addRootBtn'); await check('root-error');
      await p.fill('#rootInput', '');
      await p.evaluate((t) => App.loadText(t, 'Очень длинное имя файла расчёта для проверки шапки.hlc'), DOC());
      await p.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
      await p.fill('#inputTable input[data-name="Th-229"]', '2,5ж3'); await p.click('#calcBtn'); await check('input-error');
      await p.selectOption('#actUnit', 'ug'); await p.fill('#inputTable input[data-name="Th-229"]', '1'); await check('mass-input', true);
      await p.selectOption('#actUnit', 'MBq'); await p.fill('#inputTable input[data-name="Th-229"]', '1');
      await p.click('#calcBtn'); await p.waitForTimeout(250);
      await p.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
      await p.fill('#targetSel', 'Th-229'); await p.dispatchEvent('#targetSel', 'change'); await p.keyboard.press('Escape'); await p.evaluate(() => document.activeElement.blur());
      await p.evaluate(() => document.querySelector('#resultPanel').scrollIntoView());
      await check('result', true);
      await p.check('#showAtoms'); await check('result-atoms');
      for (const t of ['chart', 'scheme', 'formulas']) { await p.click(`#tab-${t}`); await p.waitForTimeout(150); await check('tab-' + t, t !== 'formulas'); }
      for (const f of ['maple', 'latex', 'python']) { await p.click(`.fmt[data-fmt="${f}"]`); await check('formulas-' + f); }
      await p.click('#tab-result');
      // окна
      await p.click('#editBtn');
      await p.click('#inputTable td.t12[data-edit="Th-229"]'); await check('dlg-halflife', true); await closeDlg();
      await p.evaluate(() => document.querySelector('#holdDatesBtn').click()); await check('dlg-dates', true); await closeDlg();
      for (const c of ['data', 'ptable', 'findHold', 'backCalc', 'uncertainty', 'mass', 'generator', 'guide', 'about', 'recent', 'updateData', 'resetOverrides']) {
        await p.evaluate((c) => { App.run(c); }, c); await p.waitForTimeout(220);
        await check('dlg-' + c, ['data', 'ptable', 'findHold', 'mass', 'generator', 'guide'].includes(c));
        if (c === 'mass') { await p.click('#massName ~ .iso-pt, .iso-pt[data-pt-for="massName"]').catch(() => {}); await p.waitForTimeout(150); await check('dlg-mass-ptable', true); }
        await closeDlg();
      }
      if (errs.length) found.set('ошибка JS: ' + errs[0], [cfg]);
      await ctx.close();
    }
  } catch (e) { found.set('сценарий прерван: ' + e.message.split('\n')[0], ['—']); }
  finally { await b.close(); }
  for (const [k, where] of found) console.log(`  ✗ ${k}\n      ${where.slice(0, 6).join('; ')}${where.length > 6 ? ` … всего ${where.length}` : ''}`);
  if (OUT) console.log(`  скриншотов: ${shots} → ${OUT}`);
  console.log(`${found.size ? '✗' : '✓'} Вёрстка: замечаний ${found.size}`);
  process.exit(found.size ? 1 : 0);
})();
