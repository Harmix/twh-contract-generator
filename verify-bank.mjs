/* Проверка сверки оплат по выписке банка (формат Alatau City Bank Business API v3). Запуск: node verify-bank.mjs */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { RULES } = require('./rules.js');
globalThis.RULES = RULES;
globalThis.ENGINE = require('./engine.js');
globalThis.DEAL = require('./deal-engine.js');
globalThis.BANK = require('./bank-alatau.js');
const D = globalThis.DEAL, B = globalThis.BANK;
const M = require('./rfq-engine.js');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? '  → ' + x : '')); } };
const throws = (n, fn, needle) => {
  try { fn(); fail++; console.log('  FAIL ' + n + '  → не бросило'); }
  catch (e) { const g = e instanceof D.DealError && (!needle || e.message.includes(needle)); g ? (pass++, console.log('  ok   ' + n)) : (fail++, console.log('  FAIL ' + n + '  → ' + e.message)); }
};
const group = n => console.log('\n' + n);
const T = d => `2026-10-${String(d).padStart(2, '0')}T10:00:00.000Z`;

const seed = { companies: [
  { role: 'supplier', name: 'ТОО «Алатау»', country: 'Казахстан', reg: '041240004821', email: 'a@alatau.kz', address: 'Алматы',
    iban: 'KZ123456789012345678', swift: 'TSESKZKA', bank: 'АО «Alatau City Bank»', certs: ['eaeu_decl'], export_to: ['UZ'], lead_time_days: 12,
    products: [{ name: 'Вафли «Алтын»', hs: '1905.32', unit: 'кг', price: 2.35, moq: 2000 }] },
  { role: 'buyer', name: 'ООО «Самарканд»', country: 'Узбекистан', reg: 'ИНН 302456789', email: 'buy@samarkand.uz', address: 'Ташкент',
    iban: 'UZ987654321098765432', swift: 'IPTBUZ22', bank: 'АКБ «Ипотека-банк»' }
] };
const rfq = { lines: [{ hs: '1905.32', name: 'Вафли', qty: 10000 }], route: 'UZ', delivery_place: 'Ташкент, склад', incoterms: 'DAP',
  currency: 'USD', payment_preset: '30_70', delivery_date: '2026-10-31', offer_deadline: '2026-10-05', compliance: [] };

let w = M.createWorkspace(seed, T(1));
w = M.createRFQ(w, 'co2', rfq, T(1));
w = M.sendRFQ(w, 'co2', 'rfq1', ['co1'], T(1));
w = M.submitOffer(w, 'co1', 'rfq1', { prices: [2.3], lead_time_days: 12 }, T(2));
w = M.acceptOffer(w, 'co2', 'off1', T(3));
w = M.approveContract(w, 'co1', T(3));
w = M.approveContract(w, 'co2', T(3));
const adv = () => w.deal.payments[0], bal = () => w.deal.payments[1];
const stmt = now => B.sandboxStatement(w.deal, { supplier: M.company(w, 'co1'), buyer: M.company(w, 'co2') }, w.bank_links.co1, now);

group('Подключение банка');
ok('аванс 30% выставлен: 6 900 USD', adv().amount === 6900 && adv().invoice_id);
ok('без банка поставщику предлагают подключить', M.nextActions(w, 'co1').some(a => a.kind === 'bank_connect'));
throws('чужой IBAN не подключить', () => M.connectBank(w, 'co1', { bank: 'alatau', iban: 'KZ000000000000000000' }, T(4)), 'не совпадает');
throws('неизвестный банк', () => M.connectBank(w, 'co1', { bank: 'nope' }, T(4)), 'не поддерживается');
throws('сверку без подключения не запустить', () => M.bankSync(w, 'co1', { transactions: [] }, T(4)), 'подключите банк');
w = M.connectBank(w, 'co1', { bank: 'alatau' }, T(4));
ok('подключение по счёту из профиля', w.bank_links.co1.iban === 'KZ123456789012345678');
ok('в «Ваш ход» появилась проверка выписки', M.nextActions(w, 'co1')[0].kind === 'bank_sync');
w = M.connectBank(w, 'co2', { bank: 'alatau' }, T(4));
throws('покупатель не сверяет выписку поставщика', () => M.bankSync(w, 'co2', stmt(T(4)), T(4)), 'поставщик');

group('Формат выписки Alatau v3');
const raw = stmt(T(4));
ok('поля как в документации банка', ['reference', 'type', 'operDate', 'amount', 'amountLCY', 'correspondentName', 'correspondentBin', 'correspondentAccount', 'knpCode', 'actualSenderName'].every(k => k in raw.transactions[0]));
const n = B.normalize(raw);
ok('normalize: направление, сумма, валюта', n[0].direction === 'CREDIT' && n[0].amount === 450000 && n[0].currency === 'KZT');
ok('списание распознано', n.some(t => t.direction === 'DEBIT'));
ok('валютная операция с пересчётом в KZT', n.find(t => t.currency === 'USD').amount_kzt === 6900 * B.DEMO_RATE_KZT);

group('До оплаты покупателем ничего не засчитывается');
w = M.bankSync(w, 'co1', stmt(T(4)), T(4));
let r = w.bank_statements.co1.results.find(x => x.payment_id === adv().id);
ok('аванс не засчитан', adv().status === 'AWAITING_PAYMENT' && r.status === 'none');
ok('ближайшая операция — та же сумма от чужой компании', r.checks.find(c => c.label.startsWith('Плательщик')).ok === false && r.checks.find(c => c.label === 'Сумма').ok);
ok('отгрузка всё ещё закрыта', D.shipmentBlockers(w.deal, w.deal.specs[0].id).length > 0);

group('Покупатель оплатил → банк подтверждает сам');
w = M.dealCmd(w, 'co2', (d, role) => D.markPaymentSent(d, role, adv().id, { bank_reference: 'MT103 IPTB2026001' }, T(5)));
w = M.bankSync(w, 'co1', stmt(T(5)), T(5));
ok('аванс сверен по выписке', adv().status === 'RECONCILED' && adv().bank_match);
ok('все обязательные проверки пройдены', adv().bank_match.checks.filter(c => c.required).every(c => c.ok));
ok('иностранный плательщик сверен по наименованию', /наименованию/.test(adv().bank_match.checks.find(c => c.label.startsWith('Плательщик')).note));
ok('в доказательстве референс банка, сумма в KZT, назначение', adv().bank_match.reference.startsWith('ACB') && adv().bank_match.amount_kzt > 0 && /INV-/.test(adv().bank_match.description));
ok('счёт закрыт', w.deal.invoices.find(i => i.id === adv().invoice_id).status === 'PAID');
ok('в хронологии автор — банк', M.timeline(w).some(e => e.actor === 'bank' && e.type === 'PAYMENT_CONFIRMED_BY_BANK') && M.actorName(w, 'bank') === 'Банк (выписка)');
ok('отгрузка открылась', D.shipmentBlockers(w.deal, w.deal.specs[0].id).length === 0);
const before = JSON.stringify(w.deal.payments);
w = M.bankSync(w, 'co1', stmt(T(5)), T(5));
ok('повторная сверка ничего не меняет', JSON.stringify(w.deal.payments) === before);
throws('одну операцию нельзя засчитать дважды', () => D.confirmPaymentFromBank(w.deal, bal().id, adv().bank_match, T(5)), 'уже');

group('Остаток после отгрузки');
w = M.dealCmd(w, 'co1', (d, role) => D.issueCMR(d, role, d.specs[0].id, { vehicle: '01 ABC 02' }, T(6)));
w = M.dealCmd(w, 'co2', (d, role) => D.confirmDelivery(d, role, d.cmrs[0].id, T(8)));
ok('счёт на остаток 70% выставлен', bal().invoice_id && bal().amount === 16100);
w = M.dealCmd(w, 'co2', (d, role) => D.markPaymentSent(d, role, bal().id, { bank_reference: 'MT103 IPTB2026002' }, T(9)));
w = M.bankSync(w, 'co1', stmt(T(9)), T(9));
ok('остаток сверен, спецификация исполнена', bal().status === 'RECONCILED' && w.deal.specs[0].status === 'FULFILLED');
ok('разные операции у аванса и остатка', adv().bank_match.reference !== bal().bank_match.reference);

group('Правила сверки');
const sup = M.company(w, 'co1'), buy = M.company(w, 'co2');
const inv = { number: 'INV-2026-0009', date: '2026-10-10' };
const pay = { amount: 1000, currency: 'USD' };
const tx = o => B.normalize({ iban: sup.iban, transactions: [Object.assign({ iban: sup.iban, reference: 'R1', type: 'CREDIT', operDate: '2026-10-11',
  amount: { amount: '1000', currency: 'USD' }, correspondentName: 'ООО «Самарканд»', description: 'Payment INV-2026-0009' }, o)] });
const ctx = { supplier: sup, buyer: buy, invoice: inv, contractNumber: 'TWH-2026-00001', used: new Set() };
ok('точное совпадение', B.match(pay, tx({}), ctx).status === 'matched');
ok('недоплата → частичная, не засчитана', B.match(pay, tx({ amount: { amount: '900', currency: 'USD' } }), ctx).status === 'partial');
ok('другая валюта не засчитана', B.match(pay, tx({ amount: { amount: '1000', currency: 'EUR' } }), ctx).status === 'none');
ok('на другой счёт не засчитана', B.match(pay, tx({ iban: 'KZ000000000000000000' }), ctx).status === 'none');
ok('до даты счёта не засчитана', B.match(pay, tx({ operDate: '2026-10-01' }), ctx).status === 'none');
ok('списание не засчитано', B.match(pay, tx({ type: 'DEBIT' }), ctx).status === 'none');
ok('без номера счёта в назначении всё равно засчитана', B.match(pay, tx({ description: 'prepayment' }), ctx).status === 'matched');
const two = [...tx({}), ...tx({ reference: 'R2' })];
ok('две одинаковые операции → неоднозначно, решает человек', B.match(pay, two, ctx).status === 'ambiguous');
const kzBuyer = { name: 'ТОО «Дәмді»', reg: 'БИН 180340012345' };
ok('казахстанский покупатель сверяется по БИН', B.match(pay, tx({ correspondentName: 'Другое имя', correspondentBin: '180340012345' }), { ...ctx, buyer: kzBuyer }).status === 'matched');
ok('БИН не совпал → не засчитано', B.match(pay, tx({ correspondentName: 'ТОО «Дәмді»', correspondentBin: '999999999999' }), { ...ctx, buyer: kzBuyer }).status === 'none');
ok('имена сравниваются без кавычек и формы', B.sameName('LLC "Samarkand"', 'Samarkand LLC') && B.sameName('ООО «Торговый дом Самарканд»', 'Торговый дом Самарканд') && !B.sameName('ООО «Запад»', 'ООО «Самарканд»'));

group('Отключение');
w = M.disconnectBank(w, 'co1', T(10));
ok('после отключения данные выписки удалены', !w.bank_links.co1 && !(w.bank_statements || {}).co1);

group('Частота запросов выписки');
ok('банк просит не чаще 1 запроса выписки в минуту', B.BANKS.alatau.statement_per_min === 1 && B.STATEMENT_INTERVAL_MS === 60000);
ok('первый запрос можно сразу', B.syncWait(null, T(10)) === 0);
ok('через 20 секунд ждать ещё 40', B.syncWait('2026-10-10T10:00:00.000Z', '2026-10-10T10:00:20.000Z') === 40);
ok('через минуту можно снова', B.syncWait('2026-10-10T10:00:00.000Z', '2026-10-10T10:01:00.000Z') === 0);
ok('есть пояснение про поступления в выходные', /выходные/.test(B.BANKS.alatau.weekend_note));

console.log(`\n${pass} пройдено, ${fail} провалено`);
process.exit(fail ? 1 : 0);
