/* Правка договора внутри сделки: версии, согласование заново, тексты пунктов, предложение юриста.
 * Запуск: node verify-contract.mjs */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const D = require('./deal-engine.js'), E = require('./engine.js'), M = require('./rfq-engine.js'), T = require('./team-engine.js'), C = require('./commands.js'), SEED = require('./deal/seed.js');

let pass = 0, bad = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { bad++; console.log('  FAIL ' + n + (x ? '  → ' + x : '')); } };
const throws = (n, fn, needle) => { try { fn(); ok(n, false, 'не бросило'); } catch (e) { ok(n, e instanceof D.DealError && (!needle || e.message.includes(needle)), e.message); } };
const group = n => console.log('\n' + n);
const at = d => `2026-12-${String(d).padStart(2, '0')}T10:00:00.000Z`;
const SUP = 'co1', BUY = 'co4';
const as = (id, role) => ({ company_id: id, member_role: role || 'coordinator', user: { id: id + role, name: 'Человек ' + id } });
let w = M.createWorkspace(SEED, at(1));
const go = (c, name, args, d) => { w = C.run(w, c, name, args, at(d)); return w; };
const text = s => E.buildContract(D.contractFields(s)).blocks.map(b => (b.ru || '') + '\n' + (b.en || '') + '\n' + JSON.stringify(b.rows || '')).join('\n');
const edit = (c, patch, base, note) => C.run(w, c, 'updateContract', { patch, base_version: base === undefined ? w.deal.contract.version : base, note }, at(3));

go(as(BUY), 'createRFQ', { lines: [{ hs: '1905.32', name: 'Вафли', unit: 'кг', qty: 10000 }], route: 'UZ', delivery_place: 'Ташкент', delivery_date: '2027-01-10', offer_deadline: '2026-12-05', currency: 'USD', payment_preset: '30_70' }, 1);
go(as(BUY), 'sendRFQ', { rfq_id: 'rfq1', supplier_ids: [SUP] }, 1);
go(as(SUP), 'submitOffer', { rfq_id: 'rfq1', product_ids: ['prod1'], prices: [2.3], lead_time_days: 12 }, 2);
go(as(BUY), 'acceptOffer', { offer_id: 'off1' }, 2);
const before = text(w.deal), total = w.deal.deal.frame_limit;

group('Пункты');
const cl = D.contractClauses(w.deal);
ok('пункты найдены вместе со статьями', cl.length > 30 && cl.find(c => c.id === '8.1').article.ru.includes('Статья 8'), String(cl.length));
ok('у каждого пункта два языка и нет номера в тексте', cl.every(c => c.ru && c.en && !/^\d/.test(c.ru)));
ok('номера не повторяются', new Set(cl.map(c => c.id)).size === cl.length);
ok('реквизиты и оплата закрыты для правки текстом', ['3.1', '3.2', '3.3', '4.1', '6.2'].every(id => cl.find(c => c.id === id).locked));
// закрыт должен быть каждый пункт, текст которого зависит от данных сделки
const other = E.contractClauses({ ...D.contractFields(w.deal), payment_preset: 'escrow', payment_method: 'escrow', incoterms: 'EXW', route: 'KG', vat_mode: 'x', supplier_iban: 'Z', shelf_life_value: 1, min_remaining_pct: 1, local_content: true });
ok('все пункты, зависящие от условий, закрыты', cl.every(c => c.locked || other.find(x => x.id === c.id).ru === c.ru), cl.filter(c => !c.locked && other.find(x => x.id === c.id).ru !== c.ru).map(c => c.id).join());

group('Что не принимается');
const c81 = cl.find(c => c.id === '8.1');
throws('закрытый пункт', () => edit(as(SUP), { clauses: { '3.3': { ru: 'IBAN KZ00', en: 'IBAN KZ00' } } }), 'собирается из условий');
throws('несуществующий пункт', () => edit(as(SUP), { clauses: { '99.1': { ru: 'а', en: 'b' } } }), 'нет');
throws('только один язык', () => edit(as(SUP), { clauses: { '8.1': { ru: 'Текст', en: ' ' } } }), 'на английском');
throws('слишком длинный пункт', () => edit(as(SUP), { clauses: { '8.1': { ru: 'я'.repeat(3001), en: 'x' } } }), '3000');
throws('морской Incoterms для фуры', () => edit(as(SUP), { incoterms: 'CIF' }), 'автотранспорта');
throws('неизвестная оплата', () => edit(as(SUP), { payment_preset: 'toString' }), 'оплаты');
throws('дата в прошлом', () => edit(as(SUP), { delivery_date: '2026-12-01' }), 'прошёл');
throws('остаток срока больше 100', () => edit(as(SUP), { min_remaining_pct: 101 }), '100');
throws('пустое место поставки', () => edit(as(SUP), { delivery_place: '  ' }), 'Заполните');
throws('сумму и валюту так не поменять', () => edit(as(SUP), { frame_limit: 1, currency: 'KZT' }), 'ничего не изменилось');
throws('правка без изменений', () => edit(as(SUP), { clauses: { '8.1': { ru: c81.ru, en: c81.en } }, incoterms: 'DAP' }), 'ничего не изменилось');
throws('одиннадцать дополнительных условий', () => edit(as(SUP), { extra: Array(11).fill({ ru: 'а', en: 'b' }) }), 'не больше 10');
throws('чужая компания', () => edit(as('co2'), { seat: 'X' }), 'не участвует');
throws('юрист второй стороне ничего не отправляет', () => edit(as(SUP, 'lawyer'), { seat: 'X' }), 'нет прав');

group('Новая версия');
go(as(BUY), 'approveContract', { version: 1 }, 3);
const ru81 = c81.ru.replace('0,1%', '0,2%'), en81 = c81.en.replace('0.1%', '0.2%');
go(as(SUP), 'updateContract', { base_version: 1, note: 'По просьбе юриста', patch: { payment_preset: '50_50', delivery_place: 'Самарканд', delivery_date: '2027-02-01', min_remaining_pct: 80, clauses: { '8.1': { ru: ru81 + '\n', en: en81 } }, extra: [{ ru: 'Паллеты возвращаются.', en: 'Pallets are returned.' }] } }, 4);
const k = w.deal.contract;
ok('версия 2, согласие покупателя сброшено', k.version === 2 && !k.approvals.buyer && !k.approvals.supplier);
ok('история: кто, что и зачем', k.history.length === 1 && k.history[0].by === 'Человек co1' && k.history[0].note === 'По просьбе юриста' && k.history[0].changes.map(c => c.key).join() === 'payment_preset,delivery_place,delivery_date,min_remaining_pct,8.1,15.1', k.history[0].changes.map(c => c.key).join());
ok('в истории старый и новый текст', k.history[0].changes[4].was.ru === c81.ru && k.history[0].changes[4].now.ru === ru81);
const doc = text(w.deal);
ok('договор содержит новые условия', doc.includes('8.1. ' + ru81) && doc.includes(en81) && doc.includes('15.1. Паллеты') && doc.includes('Article 15') && doc.includes('Самарканд') && doc.includes('не менее 80%') && doc.includes('50% (пятьдесят'));
ok('старого текста больше нет', !doc.includes(c81.ru) && before.includes(c81.ru));
ok('статья 15 стоит перед реквизитами', doc.indexOf('Статья 15') > doc.indexOf('14.4.') && doc.indexOf('Статья 15') < doc.indexOf('Реквизиты и подписи'));
ok('сумма прежняя', w.deal.deal.frame_limit === total);
ok('обе стороны снова должны согласовать', [SUP, BUY].every(id => M.nextActions(w, id)[0].kind === 'approve_contract'));
ok('срок согласования считается от новой версии', T.dueOf(w, { kind: 'approve_contract' }) === '2026-12-07');
ok('источник данных называет правку', M.contractSources(w).some(r => r[0].startsWith('Валюта') && r[2] === 'Правка договора, версия 2'));
throws('согласовать прежнюю версию нельзя', () => C.run(w, as(BUY), 'approveContract', { version: 1 }, at(4)), 'изменился');
throws('без номера версии тоже', () => C.run(w, as(BUY), 'approveContract', {}, at(4)), 'изменился');
throws('правка поверх чужой новой версии', () => edit(as(BUY), { seat: 'Ташкент' }, 1), 'пока вы его правили');
const back = edit(as(BUY), { clauses: { '8.1': { ru: c81.ru, en: c81.en } }, extra: [] });
ok('вернуть стандартный текст и убрать условие можно', !text(back.deal).includes('Статья 15') && !back.deal.contract.clauses['8.1'] && back.deal.contract.history[1].changes[1].now === null);

group('Юрист предлагает свой текст');
go(as(SUP), 'requestReview', { kind: 'contract' }, 5);
throws('неверная правка юриста не проходит', () => C.run(w, as(SUP, 'lawyer'), 'decideReview', { review_id: 'rev1', ok: false, patch: { clauses: { '3.3': { ru: 'а', en: 'b' } } } }, at(5)), 'собирается');
throws('пустая правка без комментария не проходит', () => C.run(w, as(SUP, 'lawyer'), 'decideReview', { review_id: 'rev1', ok: false, patch: {} }, at(5)), 'что нужно исправить');
go(as(SUP, 'lawyer'), 'decideReview', { review_id: 'rev1', ok: false, patch: { seat: 'Астана' } }, 5);
ok('договор от этого не меняется', w.deal.contract.version === 2);
ok('покупатель предложения юриста не видит', !JSON.stringify(C.view(w, BUY)).includes('Астана'));
ok('координатор получает правку', T.nextActions(w, SUP, 'coordinator')[0].kind === 'review_changes');
go(as(SUP), 'updateContract', { base_version: 2, patch: w.reviews[0].patch }, 5);
ok('координатор отправил её версией 3', w.deal.contract.version === 3 && text(w.deal).includes('Астана'));
ok('ответ юриста на новую версию не переносится', !T.reviewOf(w, SUP, 'contract', '') && T.olderReview(w, SUP, 'contract', '').version === 2);

group('После согласования');
go(as(SUP), 'approveContract', { version: 3 }, 6);
go(as(BUY), 'approveContract', { version: 3 }, 6);
const sp = w.deal.specs[0];
ok('спецификация взяла новый срок и место', sp.delivery_date === '2027-02-01' && sp.delivery_place === 'Самарканд');
ok('график платежей по новым условиям', w.deal.payments.map(p => p.pct).join() === '50,50');
throws('согласованный договор не меняется', () => edit(as(SUP), { seat: 'X' }), 'допсоглашением');

console.log(`\n${pass} пройдено, ${bad} провалено`);
process.exit(bad ? 1 : 0);
