/* Выгрузка IAEA «ground_states» для тестов: строится из встроенной базы (все радиоактивные основные состояния),
 * в том же виде, что отдаёт сайт IAEA (столбцы, единицы, кавычки). Сети в тестах нет.
 *   iaeaCsv({ 'Ac-225': { hl: 9.95, unit: 'd', unc: 0.03 } }) — с изменёнными строками;
 *   iaeaCsv({}, { drop: ['Cs-137'] }) — без каких-то изотопов; { only: [...] } — только перечисленные.
 * Запуск отдельно: node tests/iaea_fixture.js > файл.csv */
'use strict';
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');
require(path.join(WEB, 'nucdb.js'));
require(path.join(WEB, 'elements.js'));
const DB = globalThis.NUCDB;
const EL = globalThis.HLElements;
const Y = 365.2422 * 86400;

const HEAD = 'z,n,symbol,radius,unc_r,abundance,unc_a,energy_shift,energy,unc_e,ripl_shift,jp,half_life,operator_hl,unc_hl,unit_hl,half_life_sec,unc_hls,decay_1,decay_1_%,unc_1';

/** Период в единицах, как пишет IAEA: годы для долгоживущих, сутки, часы, … */
function hlUnit(T) {
  if (T >= Y) return [T / Y, 'y'];
  if (T >= 86400) return [T / 86400, 'd'];
  if (T >= 3600) return [T / 3600, 'h'];
  if (T >= 60) return [T / 60, 'm'];
  if (T >= 1) return [T, 's'];
  if (T >= 1e-3) return [T * 1e3, 'ms'];
  if (T >= 1e-6) return [T * 1e6, 'us'];
  return [T * 1e9, 'ns'];
}

function iaeaCsv(mods, opt) {
  mods = mods || {}; opt = opt || {};
  const rows = [HEAD];
  for (const [name, rec] of Object.entries(DB)) {
    const m = /^([A-Z][a-z]?)-(\d+)$/.exec(name); // основные состояния (без изомеров «m»)
    if (!m || rec[0] == null) continue;
    if (opt.only && !opt.only.includes(name)) continue;
    if (opt.drop && opt.drop.includes(name)) continue;
    const el = EL.list.find((e) => e.sym === m[1]);
    if (!el) continue;
    const z = el.z, n = Number(m[2]) - z;
    const mod = mods[name];
    let hl, unit;
    if (mod && mod.hl != null) { hl = mod.hl; unit = mod.unit || 's'; } else [hl, unit] = hlUnit(rec[0]);
    const unc = mod && mod.unc != null ? mod.unc : '';
    const hlText = Number(hl.toPrecision(12)).toString();
    rows.push(`${z},${n},${m[1]},,,,,,0,,,"1/2+",${hlText},,${unc},${unit},,,B-,100,`);
  }
  // стабильный — как в настоящей выгрузке
  rows.push('82,126,Pb,,,52.4,,,0,,,0+,STABLE,,,,,,,,');
  for (const r of opt.extra || []) rows.push(r);
  return rows.join('\n') + '\n';
}

module.exports = { iaeaCsv, HEAD };
if (require.main === module) process.stdout.write(iaeaCsv());
