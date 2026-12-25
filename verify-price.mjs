/* Проверка загрузки прайса: чтение Excel, спорные строки, обновление каталога, путь до договора и
 * упаковочного листа. Прайс выдуман. Запуск: node verify-price.mjs [куда сохранить пример.xlsx] */
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
const require = createRequire(import.meta.url);
const { RULES } = require('./rules.js');
globalThis.RULES = RULES;
globalThis.ENGINE = require('./engine.js');
const D = require('./deal-engine.js');
const M = require('./rfq-engine.js');
const C = require('./commands.js');
const P = require('./price-import.js');
const JSZip = require('./jszip.min.js');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const throws = (n, fn, re) => { try { fn(); ok(n, false, 'не отклонено'); } catch (e) { ok(n, re.test(e.message), e.message); } };
const group = n => console.log('\n' + n);
const T = d => `2027-01-${String(d).padStart(2, '0')}T10:00:00.000Z`;

/* Файл как из Excel: строки в общей таблице, «24 шт» числом с форматом ячейки, пустые строки сверху. */
async function xlsx(rows) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const shared = [], fmts = [];
  const cell = (v, r, c) => {
    const ref = String.fromCharCode(65 + c) + r;
    if (v == null) return `<c r="${ref}" s="0"/>`;
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    if (v.fmt) { let i = fmts.indexOf(v.fmt); if (i < 0) i = fmts.push(v.fmt) - 1; return `<c r="${ref}" s="${i + 1}"><v>${v.v}</v></c>`; }
    let i = shared.indexOf(v); if (i < 0) i = shared.push(v) - 1;
    return `<c r="${ref}" t="s"><v>${i}</v></c>`;
  };
  const body = rows.map((r, i) => (r ? `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c)).join('')}</row>` : `<row r="${i + 1}" spans="1:9"/>`)).join('');
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>');
  z.file('xl/workbook.xml', '<workbook/>');
  z.file('xl/styles.xml', `<styleSheet><numFmts count="${fmts.length}">${fmts.map((f, i) => `<numFmt numFmtId="${170 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${fmts.map((f, i) => `<xf numFmtId="${170 + i}" applyNumberFormat="1"><alignment horizontal="center"/></xf>`).join('')}</cellXfs></styleSheet>`);
  z.file('xl/sharedStrings.xml', `<sst>${shared.map(s => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`);
  z.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${body}</sheetData></worksheet>`);
  return z.generateAsync({ type: 'nodebuffer' });
}
const pcs = v => ({ v, fmt: '0" шт"' }), kg = v => ({ v, fmt: '0.0" кг"' });
const HEAD = ['№ п/п', 'Наименование', 'Цена в евро 2027г', 'ед.изм', 'Кол-во ед. в коробке', 'Кол-во коробок на поддоне', 'Срок годности, сут', 'Код ТН ВЭД ЕАЭС', 'вес единицы, кг'];
const ROWS = [
  [1, 'Вафли «Пример» ореховые 180гр', 0.6200000000000001, 'шт', pcs(24), 81, 360, '1905 32 990 0', 0.18],
  [2, 'Вафли «Пример» лимон 180гр', 0.51, 'шт', '24 шт', 81, 360, '1905 32 990 0', 0.18],
  [3, 'Вафли «Пример» весовые 2,2 кг/вес', 2.5, 'кг', kg(2.2), 135, 270, 1905329900, 1],
  [4, 'Вафли глазированные 3,7 кг/кор', 2.98, 'шт', kg(3.7), 81, 360, '1905 32 190 0', 1],
  [5, 'Вафли «Поп» 135гр (21шт в кор)', 0.39, 'кг', pcs(21), 117, 360, '1905 32 990 0', 0.135],
  [6, 'Печенье «Кино» 2,7 кг/коробка', 1.85, 'кг', kg(2.1), 135, 360, '1905 31 990 0', 1],
  [7, 'Печенье 0,7кг/ короб (6 штук в коробке)', 1.34, 'шт', pcs(7), 72, 270, '1905 31 990 0', 0.7],
  [8, 'Печенье 0,8 кг/коробка  (7 штук в коробке)', 1.42, 'шт', pcs(7), 72, 270, '1905 31 990 0', 0.8],
  [9, 'Печенье без кода', 1, 'кг', kg(3), 81, 270, null, 1],
  [10, 'Вафли Пример лимон 180гр', 0.55, 'шт', pcs(24), 81, 360, '1905 32 990 0', 0.18]
];
const NOTE = [null, 'Условия хранения: температура 18±3 °С. Срок годности указан с даты изготовления.'];
const file = await xlsx([null, null, [null, 'Прайс-лист'], null, HEAD, ...ROWS, null, NOTE]);
if (process.argv[2]) writeFileSync(process.argv[2], file);

group('Чтение файла');
const r = await P.read(file, 'eur_price.xlsx');
const [a, lim, w, gl, pop, kino, six, seven, nohs, dup] = r.items;
ok('10 товаров, примечание под таблицей не товар', r.items.length === 10, r.items.length);
ok('валюта из заголовка цены: EUR', r.currency === 'EUR', r.currency);
ok('цена, код, срок и поддон', a.price === 0.62 && a.hs === '1905329900' && a.shelf_life_days === 360 && a.per_pallet === 81, a);
ok('«24 шт» как число с форматом и как текст читаются одинаково', a.box === 24 && a.box_unit === 'шт' && lim.box === 24 && lim.box_unit === 'шт');
ok('код числом тоже читается', w.hs === '1905329900' && w.box === 2.2 && w.box_unit === 'кг', w);
ok('обычные строки без замечаний', [a, lim, w, seven].every(x => !x.warn.length && !x.bad.length), [a, lim, w, seven].map(x => x.warn));
ok('шт, а в коробке кг: замечание', gl.warn.length === 1 && gl.warn[0].k === 'unit', gl.warn);
ok('кг, а в коробке шт: замечание', pop.warn.some(x => x.k === 'unit'), pop.warn);
ok('в названии 2,7 кг, в столбце 2,1', kino.warn.length === 1 && kino.warn[0].said === 2.7 && kino.warn[0].box === 2.1, kino.warn);
ok('в названии 6 штук, в столбце 7', six.warn.length === 1 && six.warn[0].said === 6, six.warn);
ok('без кода ТН ВЭД и повтор наименования не загружаются', nohs.bad.includes('hs') && dup.bad.includes('dup'), [nohs.bad, dup.bad]);
const bad = async rows => { try { await P.read(await xlsx(rows), 'x.xlsx'); return ''; } catch (e) { return e.message; } };
ok('нет заголовков и пустая таблица: понятная ошибка', await bad([['Просто', 'текст']]) === 'NO_HEADER' && await bad([HEAD, null]) === 'NO_ROWS');
const en = await P.read(await xlsx([['No', 'Product name', 'Price, USD', 'Unit', 'Pcs per box', 'Shelf life, months', 'HS code', 'Gross box weight, kg', 'Box volume, m3'], [1, 'Wafers', 1.5, 'pcs', 10, 12, '190532', 2.4, 0.0106]]), 'a.xlsx');
ok('английский прайс: USD, месяцы, брутто и объём', en.currency === 'USD' && en.items[0].shelf_life_months === 12 && en.items[0].gross_box === 2.4 && en.items[0].m3_box === 0.0106 && en.items[0].unit === 'шт' && en.items[0].box === 10, en.items[0]);
ok('валюта не указана: страница спросит', (await P.read(await xlsx([['Наименование', 'Цена'], ['X', 1]]), 'x.xlsx')).currency === '');

group('Упаковка короба');
const pk = (it, u) => P.packFor(it, u);
ok('24 шт по 0,18 кг: нетто 4,32', pk(a, 'шт').per_box === 24 && pk(a, 'шт').net_box === 4.32, pk(a, 'шт'));
ok('весовой товар: 2,2 кг в коробе', pk(w, 'кг').per_box === 2.2 && pk(w, 'кг').net_box === 2.2);
ok('шт при коробе в кг: число коробов не выдумывается', pk(gl, 'шт').per_box === undefined && pk(gl, 'шт').net_box === 3.7);
ok('поставщик исправил единицу: короб считается', pk(gl, 'кг').per_box === 3.7 && pk(pop, 'шт').per_box === 21 && pk(pop, 'шт').net_box === 2.835);

group('«Вес нетто»: единицы или короба');
const NH = (net, m3 = 'объем') => ['№ п/п', 'Наименование', 'Цена в евро', 'ед.изм', 'Кол-во ед. в коробке', 'Код ТН ВЭД', net, m3, 'вес брутто короба, кг'];
const nrow = (n, u, box, net, m3, gross) => [n, 'Вафли №' + n, 1, u, box, '1905329900', net, m3, gross];
const perUnit = [nrow(1, 'шт', pcs(20), 0.25, 0.02, 5.3), nrow(2, 'шт', pcs(10), 0.4, 0.02, 4.3), nrow(3, 'кг', kg(3), 1, 0.01, 3.3), nrow(4, 'кг', kg(1), 1, 0.01, 1.3), nrow(5, 'шт', pcs(9), 0.3, 0.1, 3), nrow(6, 'шт', pcs(9), 0.3, 0.01, 3)];
const nets = async (head, rows) => (await P.read(await xlsx([head, ...rows]), 'x.xlsx')).items;
const nu = await nets(NH('вес нетто, кг'), perUnit);
ok('вес одной штуки: короб 20 × 0,25 = 5 кг', pk(nu[0], 'шт').net_box === 5 && pk(nu[1], 'шт').net_box === 4, pk(nu[0], 'шт'));
ok('весовой товар: нетто короба 3, а не 1', pk(nu[2], 'кг').net_box === 3 && pk(nu[3], 'кг').net_box === 1, pk(nu[2], 'кг'));
const nb = await nets(NH('вес нетто, кг'), [nrow(1, 'шт', pcs(20), 5, 0.02, 5.3), nrow(2, 'кг', kg(3), 3, 0.01, 3.3)]);
ok('вес короба под тем же заголовком остаётся весом короба', pk(nb[0], 'шт').net_box === 5 && pk(nb[1], 'кг').net_box === 3, nb.map(x => x.net_box));
const nx = await nets(NH('вес нетто короба, кг'), [nrow(1, 'шт', pcs(20), 0.25, 0.02, 5.3)]);
ok('в заголовке сказано «короба»: число не пересчитывается', pk(nx[0], 'шт').net_box === 0.25);
ok('объём 0,1 вместо 0,01: замечание только у этой строки', nu.map(x => x.warn.map(y => y.k).join()).join('|') === '||||volume|', nu.map(x => x.warn));
ok('в коротком прайсе объём не проверяется', nb.every(x => !x.warn.length));

group('Каталог');
const co = (role, name, extra) => ({ role, name, country: 'Казахстан', city: 'Тараз', reg: role === 'supplier' ? '990140001234' : '990140001235', rep: 'Иванов И.', address: 'ул. Тестовая 1', bank: 'Банк', iban: role === 'supplier' ? 'KZ111111111111111111' : 'KZ111111111111111112', swift: 'HSBKKZKX', email: role + '@test.kz', ...extra });
let ws = M.createWorkspace({ companies: [co('supplier', 'ТОО «Тест Вафли»'), co('buyer', 'ТОО «Тест Покупатель»')] }, T(1));
const sup = ws.companies[0].id, buy = ws.companies[1].id;
const ctx = (id, role) => ({ company_id: id, member_role: role || 'admin', user: { id: 'u', name: 'Тест' } });
const items = [a, lim, w].map(x => P.productOf(x, x.unit, 'EUR')).concat(P.productOf(gl, 'кг', 'EUR'));
const v1 = C.run(ws, ctx(sup), 'importProducts', { items }, T(2));
ok('четыре товара в евро', v1.catalog.length === 4 && v1.catalog.every(p => p.currency === 'EUR'));
ok('упаковка, поддон и срок в днях сохранены', v1.catalog[0].pack.per_box === 24 && v1.catalog[0].per_pallet === 81 && v1.catalog[0].shelf_life_days === 360, v1.catalog[0]);
ok('одна запись в хронологии с именем человека', v1.events.filter(e => e.type === 'PRICE_LIST_LOADED').length === 1 && v1.events.at(-1).by === 'Тест');
let v2 = JSON.parse(JSON.stringify(v1)); Object.assign(v2.catalog[0], { moq: 500, description: 'Описание' }); Object.assign(v2.catalog[0].pack, { gross_box: 4.8, m3_box: 0.02 });
const v3 = C.run(v2, ctx(sup), 'importProducts', { items: [{ ...items[0], name: 'Вафли "Пример" Ореховые 180гр', price: 0.7 }, { ...items[1], name: 'Новый товар' }] }, T(3));
const up = v3.catalog[0];
ok('повторная загрузка обновляет, а не удваивает', v3.catalog.length === 5 && up.price === 0.7 && up.id === v1.catalog[0].id && up.sku === v1.catalog[0].sku);
ok('мин. партия, описание, брутто и объём остались', up.moq === 500 && up.description === 'Описание' && up.pack.gross_box === 4.8 && up.pack.m3_box === 0.02, up);
const v4 = C.run(v2, ctx(sup), 'importProducts', { items: [{ ...items[0], pack: { per_box: 20, net_box: 3.6 } }] }, T(3));
ok('в короб кладут другое число: старое брутто убрано', v4.catalog[0].pack.gross_box === 0 && v4.catalog[0].pack.net_box === 3.6, v4.catalog[0].pack);
ok('исходное пространство не изменилось', v2.catalog[0].price === 0.62);
throws('покупатель прайс не загружает', () => C.run(ws, ctx(buy), 'importProducts', { items }, T(2)), /поставщик/);
throws('юрист не загружает', () => C.run(ws, ctx(sup, 'lawyer'), 'importProducts', { items }, T(2)), /прав/);
throws('пустой список', () => C.run(ws, ctx(sup), 'importProducts', { items: [] }, T(2)), /ни одного/);
throws('301 товар не обрезается, а отклоняется', () => C.run(ws, ctx(sup), 'importProducts', { items: Array.from({ length: 400 }, (_, i) => ({ ...items[0], name: 'Т' + i })) }, T(2)), /300/);
throws('повтор в списке', () => C.run(ws, ctx(sup), 'importProducts', { items: [items[0], items[0]] }, T(2)), /дважды/);
throws('одна плохая строка: не загружается ничего', () => C.run(ws, ctx(sup), 'importProducts', { items: [items[0], { ...items[1], price: 0 }] }, T(2)), /цену/);
throws('чужая валюта', () => C.run(ws, ctx(sup), 'importProducts', { items: [{ ...items[0], currency: 'XXX' }] }, T(2)), /XXX/);
ok('покупатель видит цены и событие', C.view(v1, buy).catalog.length === 4 && C.view(v1, buy).events.some(e => e.type === 'PRICE_LIST_LOADED'));
ok('товар можно убрать', C.run(v1, ctx(sup), 'removeProduct', { product_id: v1.catalog[2].id }, T(3)).catalog.length === 3);
throws('чужой товар убрать нельзя', () => C.run(v1, ctx(buy), 'removeProduct', { product_id: v1.catalog[2].id }, T(3)), /поставщик/);

group('От прайса до упаковочного листа');
const ask = (p, qty) => ({ hs: p.hs, name: p.name, unit: p.unit, qty, from_product: p.id });
const nut = v1.catalog[0], glaze = v1.catalog[3];
let q = C.run(v1, ctx(buy), 'createRFQ', { lines: [ask(nut, 2400), ask(glaze, 370)], route: 'OTHER', delivery_place: 'Тараз', incoterms: 'FCA', currency: 'EUR', payment_preset: 'prepay_100', delivery_date: '2027-02-20', offer_deadline: '2027-01-10' }, T(4));
ok('предлагается именно запрошенный товар, а не самый дешёвый с тем же кодом', q.rfqs[0].matches[0].product_ids[0] === nut.id, q.rfqs[0].matches[0].product_ids);
throws('товар из запроса убрать нельзя', () => C.run(q, ctx(sup), 'removeProduct', { product_id: nut.id }, T(4)), /запросе/);
q = C.run(q, ctx(buy), 'sendRFQ', { rfq_id: 'rfq1', supplier_ids: [sup] }, T(4));
q = C.run(q, ctx(sup), 'submitOffer', { rfq_id: 'rfq1', prices: [0.62, 2.98], lead_time_days: 10 }, T(5));
q = C.run(q, ctx(buy), 'acceptOffer', { offer_id: q.offers[0].id }, T(6));
ok('сумма в евро: 2400 × 0,62 + 370 × 2,98', q.offers[0].total === 2590.6 && q.deal.deal.currency === 'EUR', q.offers[0].total);
const terms = q.deal.contract.terms;
ok('срок годности в договоре в днях', terms.shelf_life_value === 360 && terms.shelf_life_unit === 'days', terms);
const text = JSON.stringify(ENGINE.buildContract(D.contractFields(q.deal))).replace(/[\u00a0\u202f]/g, ' ');
ok('пункт 6.2: «360 дней» и «360 days»', /составляет 360 дней/.test(text) && /is 360 days/.test(text), text.match(/6\.2\.[^"]{0,80}/));
const packs = D.packingLines(q.deal.origin.pending_spec.items, null);
ok('коробов 100 и 100, нетто 432 и 370 кг', packs[0].boxes === 100 && packs[0].net === 432 && packs[1].boxes === 100 && packs[1].net === 370, packs);
let other = C.run(v1, ctx(buy), 'createRFQ', { lines: [ask(nut, 2400)], route: 'OTHER', delivery_place: 'Тараз', incoterms: 'FCA', currency: 'USD', delivery_date: '2027-02-20', offer_deadline: '2027-01-10' }, T(4));
other = C.run(other, ctx(buy), 'sendRFQ', { rfq_id: 'rfq1', supplier_ids: [sup] }, T(4));
throws('цена в евро не уходит в предложение в долларах сама', () => M.submitOffer(other, sup, 'rfq1', { lead_time_days: 5 }, T(5)), /цену/);

console.log(`\n${pass} пройдено, ${fail} провалено`);
process.exit(fail ? 1 : 0);
