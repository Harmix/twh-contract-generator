/* TWH: read a supplier's own price list from Excel (.xlsx), in the browser.
 *
 * Finds the header row by its words (name, price, unit, units per box, boxes per pallet, shelf
 * life, HS code, weights, box volume) in Russian or English, then reads one product per row.
 * Rows that contradict themselves are marked, never fixed silently: the supplier decides.
 * Nothing is sent from here; the page sends only the products the supplier publishes.
 */
(function () {
const BI = (typeof BUYERS !== 'undefined') ? BUYERS : require('./buyers-import.js');

const COLS = [
  ['hs', /тн\s*вэд|hs\s*code|\bhs\b|tariff/i],
  ['per_pallet', /(поддон|паллет|pallet)/i],
  ['gross_box', /брутто|gross/i],
  ['net_box', /нетто|\bnet\b/i],
  ['m3_box', /объ[её]м|м3|м³|volume|m3|cbm/i],
  ['unit_weight', /вес\s*(ед|1|шт)|unit\s*weight|weight\s*per\s*(unit|piece)/i],
  ['shelf', /срок\s*годн|shelf/i],
  ['per_box', /(кол|шт|ед|вложен).*(короб|кор\b|ящик)|(per|in)\s*(box|carton)/i],
  ['moq', /мин.*(парт|заказ)|moq|min.*order/i],
  ['price', /цена|прайс|price/i],
  ['unit', /ед\.?\s*изм|единиц|^unit/i],
  ['name', /наименован|товар|продук|назван|product|name|item|description/i]
];
const num = v => { const m = String(v == null ? '' : v).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.').match(/-?\d+(\.\d+)?(e-?\d+)?/i); return m ? Number(m[0]) : 0; };
const round3 = x => Math.round(x * 1000) / 1000;
const round2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[«»"'“”„\s\u00a0.,]/g, '');

function unitOf(v) {
  const s = String(v || '').toLowerCase().replace(/[\d.,\s\u00a0]/g, '');
  if (/^(кг|kg)/.test(s)) return 'кг';
  if (/^(шт|pc|pcs|piece|ед)/.test(s)) return 'шт';
  if (/^(т|тн|тонн|t|ton)/.test(s)) return 'т';
  return '';
}
function currencyOf(text) {
  const s = String(text || '').toLowerCase(), hit = [];
  if (/евро|\beur|€/.test(s)) hit.push('EUR');
  if (/долл|\busd|\$/.test(s)) hit.push('USD');
  if (/тенге|\bkzt|₸/.test(s)) hit.push('KZT');
  return hit.length === 1 ? hit[0] : '';
}
function mapHeader(row) {
  const map = {};
  Array.from(row || []).forEach((cell, i) => {
    const txt = String(cell || '').trim();
    if (!txt) return;
    if (/^(№|n\b|#|no\b)/i.test(txt)) { if (!('n' in map)) map.n = i; return; }
    const hit = COLS.find(([key, re]) => !(key in map) && re.test(txt));
    if (hit) map[hit[0]] = i;
  });
  return map;
}
/* What the name itself says about the box: "(6 штук в коробке)", "2,7 кг/коробка". */
function boxInName(name, unit) {
  const m = unit === 'шт' ? name.match(/(\d+)\s*(?:шт|штук)[а-я.]*\s*(?:в\s*|\/\s*)?кор/i) : name.match(/(\d+(?:[.,]\d+)?)\s*кг/i);
  return m ? num(m[1]) : 0;
}

/* Pack of one box for the packing list, counted in the unit the product is sold in. */
function packFor(it, unit) {
  const q = it.box, bu = it.box_unit || unit, w = it.unit_weight, out = {};
  if (q) {
    if (bu === unit) out.per_box = q;
    else if (unit === 'кг' && w) out.per_box = round3(q * w);
    out.net_box = bu === 'кг' ? q : (w ? round3(q * w) : 0);
  }
  if (it.net_box) out.net_box = it.net_box;
  if (it.gross_box) out.gross_box = it.gross_box;
  if (it.m3_box) out.m3_box = it.m3_box;
  return out;
}
const productOf = (it, unit, currency) => ({ name: it.name, hs: it.hs, price: it.price, currency, unit, moq: it.moq,
  shelf_life_days: it.shelf_life_days, shelf_life_months: it.shelf_life_months, per_pallet: it.per_pallet, pack: packFor(it, unit) });

/* A column headed just "net weight, kg" may hold one piece or one box. The rows tell which:
 * a box in kg shows its own net weight, and a box in pieces cannot weigh far less than its gross. */
function netIsPerUnit(items) {
  let unit = 0, box = 0;
  items.forEach(it => {
    if (!it.net_box || !it.box) return;
    const target = (it.box_unit || it.unit) === 'кг' ? it.box : it.gross_box;
    if (!target) return;
    const asBox = Math.abs(target - it.net_box), asUnit = Math.abs(target - it.net_box * it.box);
    if (asUnit < asBox) unit += 1; else if (asBox < asUnit) box += 1;
  });
  return unit > box;
}
/* A box volume with a digit lost or added: its density is far from the rest of the list. */
function markVolumes(items) {
  const known = items.filter(it => it.gross_box && it.m3_box), dens = it => it.gross_box / it.m3_box;
  if (known.length < 5) return;
  const mid = known.map(dens).sort((a, b) => a - b)[Math.floor(known.length / 2)];
  known.forEach(it => { if (dens(it) < mid / 5 || dens(it) > mid * 5) it.warn.push({ k: 'volume', m3: it.m3_box, gross: it.gross_box }); });
}

function productsFrom(rows, fileName) {
  let hIdx = -1, map = {};
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const m = mapHeader(rows[i]);
    if ('name' in m && 'price' in m) { hIdx = i; map = m; break; }
  }
  if (hIdx < 0) throw new Error('NO_HEADER');
  const head = rows[hIdx], above = rows.slice(0, hIdx).map(r => Array.from(r || []).join(' ')).join(' ');
  const currency = currencyOf(head[map.price]) || currencyOf(above) || currencyOf(String(fileName || '').replace(/[_-]/g, ' '));
  const months = /мес|month/i.test(String(head[map.shelf] || ''));
  const items = [], seen = new Map();
  rows.slice(hIdx + 1).forEach(row => {
    const get = k => (k in map ? String(row[map[k]] == null ? '' : row[map[k]]).trim() : '');
    const name = get('name').replace(/[\s\u00a0]+/g, ' ');
    // notes and section titles have a text but neither a price nor a code
    if (!name || (!get('price') && !get('hs'))) return;
    const it = { n: get('n').replace(/\.0$/, '') || String(items.length + 1), name, price: round2(num(get('price'))), unit: unitOf(get('unit')),
      hs: get('hs').replace(/\.0$/, '').replace(/\D/g, ''), box: round3(num(get('per_box'))), box_unit: unitOf(get('per_box')), per_pallet: num(get('per_pallet')),
      unit_weight: round3(num(get('unit_weight'))), net_box: round3(num(get('net_box'))), gross_box: round3(num(get('gross_box'))), m3_box: num(get('m3_box')),
      moq: num(get('moq')), shelf_life_days: months ? 0 : num(get('shelf')), shelf_life_months: months ? num(get('shelf')) : 0, warn: [], bad: [] };
    if (!(it.price > 0)) it.bad.push('price');
    if (!/^(\d{4}|\d{6}|\d{8}|\d{10})$/.test(it.hs)) it.bad.push('hs');
    if (!it.unit) it.warn.push({ k: 'no_unit' });
    else if (it.box && it.box_unit && it.box_unit !== it.unit) it.warn.push({ k: 'unit', unit: it.unit, box_unit: it.box_unit, box: it.box });
    const said = it.box ? boxInName(name, it.box_unit || it.unit) : 0;
    if (said && Math.abs(said - it.box) > 0.001) it.warn.push({ k: 'box', said, box: it.box, unit: it.box_unit || it.unit });
    const key = norm(name);
    if (seen.has(key)) it.bad.push('dup'); else seen.set(key, it);
    items.push(it);
  });
  if (!items.length) throw new Error('NO_ROWS');
  if ('net_box' in map && !/кор|ящик|box|carton/i.test(String(head[map.net_box])) && netIsPerUnit(items)) items.forEach(it => { it.unit_weight = it.unit_weight || it.net_box; it.net_box = 0; });
  markVolumes(items);
  return { currency, items, columns: Object.keys(map) };
}

async function read(data, fileName) { return productsFrom(await BI.sheetRows(data, { units: true }), fileName); }

const PRICES = { read, productsFrom, productOf, packFor, norm };
if (typeof module !== 'undefined' && module.exports) module.exports = PRICES;
if (typeof window !== 'undefined') window.PRICES = PRICES;
})();
