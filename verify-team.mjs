/* Команды и права, видимость между компаниями, проверка юристом, переписка, сроки.
 * Запуск: node verify-team.mjs */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const D = require('./deal-engine.js'), M = require('./rfq-engine.js'), T = require('./team-engine.js'), C = require('./commands.js'), SEED = require('./deal/seed.js');

let pass = 0, bad = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { bad++; console.log('  FAIL ' + n + (x ? '  → ' + x : '')); } };
const throws = (n, fn, needle) => { try { fn(); ok(n, false, 'не бросило'); } catch (e) { ok(n, e instanceof D.DealError && (!needle || e.message.includes(needle)), e.message); } };
const group = n => console.log('\n' + n);
const at = (d, h) => `2026-12-${String(d).padStart(2, '0')}T${String(h || 10).padStart(2, '0')}:00:00.000Z`;

let w = M.createWorkspace(SEED, at(1));
const SUP = 'co1', RIVAL = 'co2', OUT = 'co3', BUY = 'co4';
const as = (id, role, name) => ({ company_id: id, member_role: role || 'coordinator', user: { id: id + ':' + (role || 'coordinator'), name: name || 'Человек ' + id } });
const go = (c, name, args, now) => { w = C.run(w, c, name, args, now); return w; };

group('Права');
ok('у каждой команды есть роли и проверка входа', Object.values(C.COMMANDS).every(c => c.roles.length && c.args && c.run));
throws('неизвестная команда', () => C.run(w, as(BUY), 'dropAll', {}, at(1)), 'Неизвестная команда');
throws('имя из прототипа объекта не команда', () => C.run(w, as(BUY), 'constructor', {}, at(1)), 'Неизвестная команда');
throws('юрист не создаёт запрос', () => C.run(w, as(BUY, 'lawyer'), 'createRFQ', {}, at(1)), 'нет прав');
ok('юрист может только проверять и писать', Object.keys(C.COMMANDS).filter(n => C.allowed('lawyer', n)).sort().join() === 'decideReview,postMessage');
ok('координатор не отвечает за юриста', !C.allowed('coordinator', 'decideReview'));
throws('валюта не из списка', () => C.run(w, as(BUY), 'createRFQ', { currency: 'BTC' }, at(1)), 'Неизвестное значение');
throws('неверная дата', () => C.run(w, as(BUY), 'createRFQ', { delivery_date: 'завтра' }, at(1)), 'Дата');

group('Запрос и предложения: кто что видит');
const line = { hs: '1905.32', name: 'Вафли', unit: 'кг', qty: 10000 };
go(as(BUY, 'coordinator', 'Каримов'), 'createRFQ', { lines: [line], route: 'UZ', delivery_place: 'Ташкент', delivery_date: '2027-01-10', offer_deadline: '2026-12-05', currency: 'USD', payment_preset: '30_70' }, at(1));
ok('в журнале есть имя человека', w.events.at(-1).by === 'Каримов');
ok('черновик запроса поставщикам не виден', C.view(w, SUP).rfqs.length === 0);
go(as(BUY), 'sendRFQ', { rfq_id: 'rfq1', supplier_ids: [SUP, RIVAL] }, at(1));
const vs = C.view(w, SUP);
ok('поставщик видит запрос, но не других получателей', vs.rfqs.length === 1 && vs.rfqs[0].recipients.length === 1 && vs.rfqs[0].matches.every(m => m.supplier_id === SUP));
ok('имени конкурента нет и в журнале', !JSON.stringify(vs.events.filter(e => e.type === 'RFQ_SENT')).includes('Тараз'));
ok('кого не спросили, тот запроса не видит', C.view(w, OUT).rfqs.length === 0 && !JSON.stringify(C.view(w, OUT).events).includes('RFQ-2026'));
go(as(SUP), 'submitOffer', { rfq_id: 'rfq1', product_ids: ['prod1'], prices: [2.3], lead_time_days: 12 }, at(2));
go(as(RIVAL), 'submitOffer', { rfq_id: 'rfq1', product_ids: ['prod6'], prices: [1.77], lead_time_days: 15 }, at(2));
ok('чужая цена поставщику не видна', !JSON.stringify(C.view(w, SUP)).includes('1.77') && C.view(w, SUP).offers.length === 1);
ok('покупатель видит оба предложения', C.view(w, BUY).offers.length === 2);
ok('до сделки реквизиты чужой компании скрыты', C.view(w, BUY).companies.find(c => c.id === SUP).iban === '' && C.view(w, BUY).companies.find(c => c.id === BUY).iban !== '');
throws('поставщик не может принять предложение', () => C.run(w, as(SUP), 'acceptOffer', { offer_id: 'off1' }, at(2)));
throws('до сделки писать второй стороне нельзя', () => C.run(w, as(BUY), 'postMessage', { channel: 'deal', text: 'x' }, at(2)), 'когда появится сделка');
go(as(BUY), 'acceptOffer', { offer_id: 'off1' }, at(2));

group('Сделка видна только сторонам');
const out = C.view(w, RIVAL);
ok('проигравший не видит сделку, но знает, что она занята', out.deal === null && out.deal_busy === true);
ok('и не видит сумму договора', !JSON.stringify(out).includes(String(w.deal.deal.frame_limit)));
ok('и получает понятное ожидание', /другим поставщиком/.test(M.nextActions(out, RIVAL)[0].text));
ok('стороны видят реквизиты друг друга', C.view(w, BUY).companies.find(c => c.id === SUP).iban === 'KZ123456789012345678');
throws('чужая компания не согласует договор', () => C.run(w, as(RIVAL), 'approveContract', { version: 1 }, at(3)), 'не участвует');
ok('view не меняет исходные данные', w.deal && !w.deal_busy && w.rfqs[0].recipients.length === 2);

group('Проверка юристом');
ok('без запроса юрист ни в чём не участвует', T.nextActions(w, SUP, 'lawyer')[0].text === 'Документов на проверку нет.');
go(as(SUP), 'requestReview', { kind: 'contract', comment: 'Посмотрите пункт 5.1' }, at(3));
throws('пока юрист смотрит, согласовать нельзя', () => C.run(w, as(SUP), 'approveContract', { version: 1 }, at(3)), 'на проверке');
throws('второй раз ту же версию не отправить', () => C.run(w, as(SUP), 'requestReview', { kind: 'contract' }, at(3)), 'уже проверяет');
ok('у координатора вместо согласования ожидание', !T.nextActions(w, SUP, 'coordinator').some(a => a.kind === 'approve_contract'));
ok('у юриста появился ход', T.nextActions(w, SUP, 'lawyer')[0].kind === 'review');
ok('вторая сторона проверку не видит', C.view(w, BUY).reviews.length === 0 && !JSON.stringify(C.view(w, BUY).events).includes('REVIEW'));
throws('юрист чужой компании не отвечает', () => C.run(w, as(BUY, 'lawyer'), 'decideReview', { review_id: 'rev1', ok: true }, at(3)), 'не найдена');
throws('правки без пояснения не принимаются', () => C.run(w, as(SUP, 'lawyer'), 'decideReview', { review_id: 'rev1', ok: false }, at(3)), 'что нужно исправить');
go(as(SUP, 'lawyer', 'Нурланова'), 'decideReview', { review_id: 'rev1', ok: false, note: 'Нужна предоплата' }, at(3));
throws('после просьбы о правках согласовать нельзя', () => C.run(w, as(SUP), 'approveContract', { version: 1 }, at(3)), 'просит правки');
ok('координатор видит просьбу юриста', T.nextActions(w, SUP, 'coordinator').some(a => a.kind === 'review_changes' && a.text.includes('предоплата')));
go(as(SUP), 'requestReview', { kind: 'contract' }, at(4));
go(as(SUP, 'lawyer'), 'decideReview', { review_id: 'rev2', ok: true }, at(4));
go(as(SUP), 'approveContract', { version: 1 }, at(4));
ok('после согласия юриста договор согласован стороной', w.deal.contract.approvals.supplier === w.deal.contract.version);
go(as(BUY), 'approveContract', { version: 1 }, at(4));
throws('согласованный договор проверять нечего', () => C.run(w, as(SUP), 'requestReview', { kind: 'contract' }, at(4)), 'уже согласован');

group('Переписка');
go(as(SUP, 'lawyer'), 'postMessage', { channel: 'team', text: 'Внутри команды' }, at(5));
go(as(BUY), 'postMessage', { channel: 'deal', text: '  Когда счёт?  ' }, at(5));
ok('внутренняя заметка второй стороне не видна', !JSON.stringify(C.view(w, BUY)).includes('Внутри команды') && JSON.stringify(C.view(w, SUP)).includes('Внутри команды'));
ok('сообщение по сделке видят обе стороны, посторонние нет', C.view(w, SUP).messages.length === 2 && C.view(w, BUY).messages.length === 1 && C.view(w, OUT).messages.length === 0);
ok('пробелы по краям убраны', T.messages(w, BUY, 'deal')[0].text === 'Когда счёт?');
throws('пустое сообщение', () => C.run(w, as(BUY), 'postMessage', { text: '   ' }, at(5)), 'Напишите');
throws('слишком длинное сообщение', () => C.run(w, as(BUY), 'postMessage', { text: 'я'.repeat(2001) }, at(5)), '2000');

group('Сроки и напоминания');
const pay = T.nextActions(w, BUY, 'coordinator').find(a => a.kind === 'pay');
const due = w.deal.payments[0].due_at;
ok('срок оплаты берётся из счёта', T.dueOf(w, pay) === due);
ok('просрочка считается в днях', T.daysLeft(w, pay, new Date(Date.parse(due) + 2 * 864e5).toISOString()) === -2);
go(as(SUP), 'nudge', {}, at(5));
ok('напоминание попало в переписку сделки', C.view(w, BUY).messages.at(-1).step.kind === 'pay');
throws('второе напоминание в те же сутки', () => C.run(w, as(SUP), 'nudge', {}, at(5, 20)), 'за последние сутки');
ok('через сутки можно снова', C.run(w, as(SUP), 'nudge', {}, at(6, 11)).messages.length === w.messages.length + 1);

group('Выписка банка');
go(as(SUP), 'connectBank', { bank: 'alatau', iban: 'KZ123456789012345678', mode: 'live' }, at(6));
ok('режим «живой» снаружи не включить', w.bank_links[SUP].mode === 'sandbox');
go(as(SUP), 'bankSync', { statement: { fake: 1 } }, at(6));
ok('без отметки покупателя оплата не засчитана', w.deal.payments[0].status === 'AWAITING_PAYMENT');
throws('чаще раза в минуту нельзя', () => C.run(w, as(SUP), 'bankSync', {}, '2026-12-06T10:00:30.000Z'), 'раза в минуту');
go(as(BUY), 'markPaymentSent', { payment_id: 'pay1', bank_reference: 'SW1' }, at(7));
go(as(SUP), 'bankSync', {}, at(7));
ok('после перевода оплата сверена', w.deal.payments[0].status === 'RECONCILED');
ok('выписку видит только поставщик', !!C.view(w, SUP).bank_statements[SUP] && !Object.keys(C.view(w, BUY).bank_statements).length && !C.view(w, BUY).events.some(e => e.type === 'BANK_STATEMENT'));
go(as(SUP), 'issueCMR', { spec_id: 'spec1', vehicle: 'A1' }, at(8));
go(as(BUY), 'confirmDelivery', { cmr_id: 'cmr1' }, at(9));
go(as(BUY), 'markPaymentSent', { payment_id: 'pay2', bank_reference: 'SW2' }, at(9));
go(as(SUP), 'confirmPayment', { payment_id: 'pay2' }, at(10));
ok('сделка доходит до конца только командами', w.deal.specs[0].status === 'FULFILLED');

console.log(`\n${pass} пройдено, ${bad} провалено`);
process.exit(bad ? 1 : 0);
