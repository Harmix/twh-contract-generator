/* Проверка документов отгрузки, своих шаблонов Word, загрузки покупателей и чтения реквизитов.
 * Все данные выдуманы. Запуск: node verify-docs.mjs */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { RULES } = require('./rules.js');
globalThis.RULES = RULES;
globalThis.ENGINE = require('./engine.js');
const D = require('./deal-engine.js');
const T = require('./template-fill.js');
const B = require('./buyers-import.js');
const P = require('./prefill.js');
const JSZip = require('./jszip.min.js');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? '  → ' + x : '')); } };
const group = n => console.log('\n' + n);
const t = d => `2026-12-${String(d).padStart(2, '0')}T10:00:00.000Z`;

const seed = {
  ref: 'TWH-D-000001', route: 'UZ', incoterms: 'FCA', currency: 'USD', payment_preset: 'prepay_100', frame_limit: 500000,
  delivery_place: 'г. Ташкент, склад Покупателя', contract_number: 'TWH-2026-00007',
  companies: {
    supplier: { name: 'ТОО «Тараз Тәтті»', country: 'Казахстан', city: 'Тараз', reg: 'БИН 150540011223', rep: 'Сейткали Нурлан, директор', address: 'г. Тараз, пр. Жамбыла 12', bank: 'АО «Bank RBK»', iban: 'KZ556010002000654321', swift: 'KINCKZKA', email: 'export@taraz-demo.kz' },
    buyer: { name: 'ООО «Торговый дом Самарканд»', country: 'Узбекистан', reg: 'ИНН 302456789', rep: 'Каримов Ш.Р., генеральный директор', address: 'г. Ташкент, ул. Амира Темура 15', bank: 'АКБ «Ипотека-банк»', iban: 'UZ987654321098765432', swift: 'IPTBUZ22', email: 'buy@samarkand-demo.uz' }
  }
};
const items = [
  { name: 'Вафли шоколадные (60 г / 40 шт)', hs: '1905329900', unit: 'шт', qty: 18000, price: 0.19, pack: { per_box: 40, net_box: 2.4, gross_box: 2.62, m3_box: 0.0106 } },
  { name: 'Вафли глазированные (3,7 кг / короб)', hs: '1905329900', unit: 'кг', qty: 555, price: 2, pack: { per_box: 3.7, net_box: 3.7, gross_box: 4.23, m3_box: 0.0201 } },
  { name: 'Печенье без упаковки в справочнике', hs: '1905319900', unit: 'кг', qty: 100, price: 1.5 }
];
let s = D.createDeal(seed, t(1));
s = D.approveContract(s, 'supplier', t(1)); s = D.approveContract(s, 'buyer', t(1));
s = D.createSpec(s, 'supplier', { items, delivery_date: '2026-12-28' }, t(2));
s = D.approveSpec(s, 'buyer', 'spec1', t(2));
s = D.markPaymentSent(s, 'buyer', 'pay1', { bank_reference: 'R1' }, t(3));
s = D.confirmPayment(s, 'supplier', 'pay1', t(3));

group('Упаковка и упаковочный лист');
ok('упаковка товара доходит до спецификации', s.specs[0].items[0].pack.per_box === 40 && !s.specs[0].items[2].pack);
const pl = D.packingLines(s.specs[0].items, null);
ok('коробов: 18 000 шт по 40 = 450', pl[0].boxes === 450);
ok('нетто и брутто как у завода: 1080 и 1179 кг', pl[0].net === 1080 && pl[0].gross === 1179);
ok('555 кг по 3,7 кг = 150 коробов, брутто 634,5', pl[1].boxes === 150 && pl[1].gross === 634.5);
ok('без упаковки: нетто = количество в кг, коробов 0', pl[2].net === 100 && pl[2].boxes === 0);
const over = D.packingLines(s.specs[0].items, [{}, { gross: '640' }]);
ok('введённое поставщиком важнее расчёта', over[1].gross === 640 && over[1].boxes === 150 && over[0].gross === 1179);

s = D.issueCMR(s, 'supplier', 'spec1', { vehicle: 'VOLVO 123ABC08', trailer: 'SCHMITZ 45XY08', packing: [{}, { gross: 640 }] }, t(4));
const c = s.cmrs[0];
ok('у отгрузки номер инвойса, прицеп и упаковка', c.ship_no === '1' && c.trailer === 'SCHMITZ 45XY08' && c.packing.length === 3);
ok('вес брутто CMR = сумма упаковочного листа', c.gross_weight === 1179 + 640 + c.packing[2].gross);
ok('в хронологии инвойс, упаковочный лист и прицеп', s.events.some(e => e.type === 'CMR_ISSUED' && e.text.includes('упаковочный лист №1') && e.text.includes('прицеп SCHMITZ')));

const txt = bl => JSON.stringify(bl).replace(/[\u00a0\u202f]/g, ' ');
const inv = txt(D.commercialInvoiceBlocks(s, c.id));
ok('инвойс: номер, контракт, машина, прицеп', inv.includes('Номер инвойса') && inv.includes('TWH-2026-00007') && inv.includes('VOLVO 123ABC08') && inv.includes('SCHMITZ 45XY08'));
ok('инвойс: FCA с пунктом продавца', inv.includes('FCA - г. Тараз, Казахстан'));
ok('инвойс: поставщик с БИН, страна происхождения', inv.includes('ТОО «Тараз Тәтті», БИН 150540011223') && inv.includes('Казахстан'));
ok('инвойс: итог 4 680,00 USD и НДС 0,00', inv.includes('4 680,00 USD') && inv.includes('НДС: 0,00'), inv.match(/Всего к оплате[^"]*/));
ok('инвойс: подпись директора с инициалами', inv.includes('Сейткали Н.'));
const plt = txt(D.packingListBlocks(s, c.id));
ok('упаковочный лист: коробы, нетто, брутто, объём', plt.includes('УПАКОВОЧНЫЙ ЛИСТ') && plt.includes('"450"') && plt.includes('"1 179"') && plt.includes('"4,77"'));
ok('CMR показывает прицеп', txt(D.cmrBlocks(s, c.id)).includes('VOLVO 123ABC08 / SCHMITZ 45XY08'));

group('Значения для своих шаблонов');
const v = D.templateValues(s, 'packing', c.id);
ok('стороны и договор', v.contract_number === 'TWH-2026-00007' && v.supplier_bin === '150540011223' && v.buyer_name.includes('Самарканд'));
ok('короткие даты и инициалы', /^\d{2}\.\d{2}\.2026$/.test(v.ship_date_short) && v.supplier_director_short === 'Сейткали Н.' && v.buyer_director_short === 'Каримов Ш.Р.');
ok('строки товаров с упаковкой', v.items.length === 3 && v.items[0].boxes === '450' && v.items[1].gross === '640');
ok('итоги упаковки', v.total_boxes === '600' && v.items_count === '03');
ok('для договора без спецификации нет строк', D.templateValues(s, 'contract').items.length === 0 && D.templateValues(s, 'contract').buyer_basis === 'Устава');

group('Заполнение шаблона Word');
const W = (inner) => `<w:document><w:body>${inner}</w:body></w:document>`;
const para = (...runs) => `<w:p>${runs.map(r => `<w:r><w:rPr><w:b/></w:rPr><w:t>${r}</w:t></w:r>`).join('')}</w:p>`;
const x1 = T.fillXml(W(para('Покупатель: ', '{{buyer_name}}')), { buyer_name: 'ООО «A & B»', items: [] });
ok('метка в своём фрагменте заменяется, форматирование остаётся', x1.includes('ООО «A &amp; B»') && x1.includes('<w:b/>'));
const x2 = T.fillXml(W(para('Контракт № {{contr', 'act_number}}')), { contract_number: 'TWH-1', items: [] });
ok('метка, разрезанная Word на части, собирается', x2.includes('Контракт № TWH-1') && !x2.includes('{{'));
const row = n => `<w:tr><w:tc><w:p><w:r><w:t>${n}</w:t></w:r></w:p></w:tc></w:tr>`;
const x3 = T.fillXml(W(`<w:tbl>${row('№')}${row('{{item.n}}. {{item.name}}')}${row('Итого {{total}}')}</w:tbl>`), { total: '10', items: [{ n: '1', name: 'A' }, { n: '2', name: 'B<C' }] });
ok('строка с item повторяется для каждого товара', x3.includes('1. A') && x3.includes('2. B&lt;C') && x3.includes('Итого 10') && (x3.match(/<w:tr>/g) || []).length === 4);
ok('незнакомая метка остаётся видной и попадает в список', T.fillXml(W(para('{{unknown_x}}')), { items: [] }).includes('{{unknown_x}}') && T.missingIn(W(para('{{unknown_x}}')), { items: [] })[0] === 'unknown_x');

group('Покупатели из Excel');
const rows = [
  [],
  [undefined, '№', 'Компания ', 'Старана ', 'Реквизиты ', 'Контактное лицо ', 'Тел номер ', 'email', 'Номер контракта '],
  [undefined, '1', 'ООО «Бета Трейд»', 'Узбекистан', 'г. Ташкент, ул. Навои 1', 'Алишер', '998900000000', 'beta@example.com', '№ 2026-01-01-У'],
  [undefined, '2', 'ИП Гамма', 'Кыргызстан', 'г. Бишкек', 'Улан', '', '', '№ 2026-02-02-К'],
  [undefined, '', '', '', '', '', '', '', '']
];
const r = B.buyersFrom(rows);
ok('шапка найдена, опечатка «Старана» понята', r.columns.includes('country') && r.buyers[0].country === 'Узбекистан');
ok('два покупателя, пустая строка пропущена', r.buyers.length === 2 && r.buyers[1].name === 'ИП Гамма');
ok('у каждого видно, чего не хватает', r.buyers[0].missing.join() === 'reg,bank' && r.buyers[1].missing.join() === 'reg,email,bank');
ok('номер контракта прочитан', r.buyers[0].contract === '№ 2026-01-01-У');

group('Реквизиты из карточки компании');
const card = `Реквизиты:
Товарищество с ограниченной ответственностью «Кондитерская фабрика Самал»
БИН 990140001234
Адрес: Республика Казахстан, 080012, г. Тараз, ул. Толе би, 5
E-Mail: office@samal-demo.kz
Наименование Банка: АО «Банк Демо»
БИК Банка: DEMOKZKA Кбе 17
ИИК KZ111111111111111111 (KZT)
ИИК KZ222222222222222222 (USD)
Директор – Ержанов Самат
Requisites:
Limited Liability Partnership «Confectionery factory Samal»
BIN 990140001234
Swift: DEMOKZKA`;
const e = P.extract(card);
const who = e.supplier.name ? e.supplier : e.any;
ok('полная форма «Товарищество...» читается как ТОО', who.name === 'ТОО «Кондитерская фабрика Самал»', who.name);
ok('из нескольких счетов взят долларовый', who.iban === 'KZ222222222222222222', who.iban);
ok('директор после тире', who.rep === 'Ержанов Самат, директор', who.rep);
ok('английский дубль не стал покупателем', !e.buyer.name, e.buyer.name);
ok('почтовый индекс не принят за код ТН ВЭД', !e.goods.hs, e.goods.hs);

group('Учётный номер контракта');
{
  const fresh = D.approveContract(D.approveContract(D.createDeal(seed, t(1)), 'supplier', t(1)), 'buyer', t(1));
  ok('договор на 500 000 USD требует учётного номера', D.needsContractReg(fresh));
  ok('номер ставит сторона из Казахстана', D.regParty(fresh) === 'supplier');
  ok('поставщик видит «Укажите учётный номер»', D.nextActions(fresh, 'supplier').some(a => a.kind === 'register_contract'));
  ok('покупатель из Узбекистана его не видит', !D.nextActions(fresh, 'buyer').some(a => a.kind === 'register_contract'));
  const small = D.approveContract(D.approveContract(D.createDeal({ ...seed, frame_limit: 8000 }, t(1)), 'supplier', t(1)), 'buyer', t(1));
  ok('договор на 8 000 USD без номера', !D.needsContractReg(small) && !D.nextActions(small, 'supplier').some(a => a.kind === 'register_contract'));
  let err = ''; try { D.setContractReg(fresh, 'supplier', '  ', t(2)); } catch (x) { err = x.message; }
  ok('пустой номер не принимается', /Укажите учётный номер/.test(err));
  const r1 = D.setContractReg(fresh, 'supplier', ' 1/123456789012/2026/1 ', t(2));
  ok('номер сохранён без пробелов по краям, событие в хронологии', r1.contract.reg_number === '1/123456789012/2026/1' && r1.events.some(e => e.type === 'CONTRACT_REGISTERED'));
  ok('согласования договора не сброшены', r1.contract.status === 'AGREED' && r1.contract.version === fresh.contract.version);
  ok('после ввода шаг пропадает', !D.nextActions(r1, 'supplier').some(a => a.kind === 'register_contract'));
  ok('тот же номер ничего не меняет', D.setContractReg(r1, 'buyer', '1/123456789012/2026/1', t(3)) === r1);
}
{
  const r = D.setContractReg(s, 'supplier', '1/123456789012/2026/1', t(4));
  const ci = txt(D.commercialInvoiceBlocks(r, c.id)), pl2 = txt(D.packingListBlocks(r, c.id)), bill = txt(D.invoiceBlocks(r, r.invoices[0].id)), cmr = txt(D.cmrBlocks(r, c.id));
  ok('инвойс и упаковочный лист показывают учётный номер', ci.includes('Учётный номер контракта') && ci.includes('1/123456789012/2026/1') && pl2.includes('1/123456789012/2026/1'));
  ok('счёт на оплату: основание и назначение платежа с номером', bill.includes('учётный номер 1/123456789012/2026/1') && bill.includes('В назначении платежа укажите'));
  ok('CMR: договор с учётным номером', cmr.includes('TWH-2026-00007, учётный номер 1/123456789012/2026/1'));
  ok('без номера строки нет', !txt(D.commercialInvoiceBlocks(s, c.id)).includes('Учётный номер') && !txt(D.invoiceBlocks(s, s.invoices[0].id)).includes('назначении платежа укажите'));
  ok('метка {{contract_reg_number}} для своих шаблонов', D.templateValues(r, 'invoice', c.id).contract_reg_number === '1/123456789012/2026/1' && D.templateValues(s, 'invoice', c.id).contract_reg_number === '');
}

group('Шаблон Word целиком (zip)');
const zip = new JSZip();
zip.file('[Content_Types].xml', '<Types/>');
zip.file('word/document.xml', W(para('Инвойс № {{ship_no}}') + `<w:tbl>${row('{{item.name}}')}</w:tbl>`));
const buf = await zip.generateAsync({ type: 'nodebuffer' });
ok('метки в файле находятся', (await T.labels(buf)).join() === 'ship_no,item.name');
const filled = await T.fill(buf, v);
const back = await (await JSZip.loadAsync(filled.file)).file('word/document.xml').async('string');
ok('файл заполнен, строк товаров три', back.includes('Инвойс № 1') && (back.match(/<w:tr>/g) || []).length === 3 && !filled.missing.length);

console.log(`\n${pass} пройдено, ${fail} провалено`);
if (fail) process.exit(1);
