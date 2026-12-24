/* Серверные функции по HTTP поверх Postgres в памяти: вход, права, приглашения, видимость.
 * Запуск: node verify-api.mjs */
import { randomUUID } from 'crypto';
import { createRequire } from 'module';
import { startServer } from './dev-server.mjs';
const { dbUrl } = createRequire(import.meta.url)('./db/url.js');

let pass = 0, bad = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { bad++; console.log('  FAIL ' + n + (x === undefined ? '' : '  → ' + JSON.stringify(x).slice(0, 300))); } };
const group = n => console.log('\n' + n);
const S = await startServer(0);
async function api(method, path, token, body, headers) {
  const r = await fetch(S.url + path, { method, headers: Object.assign({}, token ? { Authorization: 'Bearer ' + token } : {}, body ? { 'Content-Type': 'application/json' } : {}, headers), body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const cmd = (t, name, args, id) => api('POST', '/api/command', t, { id: id || randomUUID(), name, args });

group('Базы прод и превью');
const U = 'postgresql://u:p@h.neon.tech/neondb?sslmode=require';
ok('прод берёт основную базу', dbUrl({ DATABASE_URL: U, VERCEL_ENV: 'production' }) === U);
ok('превью берёт twh_preview', dbUrl({ DATABASE_URL: U, VERCEL_ENV: 'preview' }) === U.replace('/neondb', '/twh_preview'));
ok('без адреса пусто', dbUrl({ VERCEL_ENV: 'preview' }) === '');

group('Демо-вход');
const demo = (await api('GET', '/api/auth/demo')).body.accounts;
ok('четыре компании и один юрист', demo.length === 5 && demo.filter(a => a.member_role === 'lawyer').length === 1, demo);
const enter = async a => (await api('POST', '/api/auth/demo', null, { accountId: a.id })).body.token;
const sup = await enter(demo.find(a => a.company_id === 'co1' && a.member_role === 'coordinator'));
const law = await enter(demo.find(a => a.member_role === 'lawyer'));
const rival = await enter(demo.find(a => a.company_id === 'co2'));
const buy = await enter(demo.find(a => a.role === 'buyer'));
await S.query("delete from twh_demo_accounts where member_role = 'lawyer'");
ok('новый демо-человек появляется без сброса', (await api('GET', '/api/auth/demo')).body.accounts.some(a => a.member_role === 'lawyer' && a.company_id === 'co1'));
const law2 = await enter((await api('GET', '/api/auth/demo')).body.accounts.find(a => a.member_role === 'lawyer'));

group('Команды');
ok('без входа 401', (await cmd(null, 'postMessage', { channel: 'team', text: 'x' })).status === 401);
ok('удалённый человек сразу вышел', (await cmd(law, 'postMessage', { channel: 'team', text: 'x' })).status === 401);
ok('записать пространство целиком больше нельзя', (await api('PUT', '/api/workspace', buy, { baseVersion: 1, data: {} })).status === 405);
ok('чужой сайт получает отказ', (await api('POST', '/api/command', buy, { id: randomUUID(), name: 'nudge' }, { Origin: 'https://evil.example' })).status === 403);
const args = { lines: [{ hs: '1905.32', name: 'Вафли', unit: 'кг', qty: 10000 }], route: 'UZ', delivery_place: 'Ташкент', currency: 'USD', payment_preset: '30_70' };
let r = await cmd(law2, 'createRFQ', args);
ok('юристу отказ с актуальными данными', r.status === 403 && r.body.error === 'not_allowed' && !!r.body.data);
r = await cmd(sup, 'createRFQ', args);
ok('правило движка доходит текстом', r.status === 400 && r.body.error === 'command' && /покупатель/.test(r.body.message), r);
const once = randomUUID();
await cmd(buy, 'createRFQ', args, once);
r = await cmd(buy, 'createRFQ', args, once);
ok('повтор с тем же id не выполняется второй раз', r.status === 200 && r.body.data.rfqs.length === 1, r);
ok('подменить компанию в запросе нельзя', (await api('POST', '/api/command', rival, { id: randomUUID(), name: 'sendRFQ', company_id: 'co4', args: { rfq_id: 'rfq1', supplier_ids: ['co2'], company_id: 'co4' } })).status === 400);
await cmd(buy, 'sendRFQ', { rfq_id: 'rfq1', supplier_ids: ['co1', 'co2'] });
const both = await Promise.all([cmd(sup, 'submitOffer', { rfq_id: 'rfq1', prices: [2.31], lead_time_days: 12 }), cmd(rival, 'submitOffer', { rfq_id: 'rfq1', prices: [1.77], product_ids: ['prod6'], lead_time_days: 14 })]);
ok('две команды одновременно, обе сохранены', both.every(x => x.status === 200), both.map(x => x.body.message));
let ws = (await api('GET', '/api/workspace', sup)).body.data;
ok('сервер не отдаёт цену конкурента', ws.offers.length === 1 && !JSON.stringify(ws).includes('1.77'));
ok('служебного списка команд в ответе нет', !('cmds' in ws));
ws = (await api('GET', '/api/workspace', buy)).body.data;
await cmd(buy, 'acceptOffer', { offer_id: ws.offers.find(o => o.supplier_id === 'co1').id });
r = await cmd(sup, 'requestReview', { kind: 'contract' });
ok('проверка запрошена', r.status === 200 && r.body.data.reviews.length === 1);
ok('координатор не отвечает за юриста', (await cmd(sup, 'decideReview', { review_id: 'rev1', ok: true })).status === 403);
r = await cmd(law2, 'decideReview', { review_id: 'rev1', ok: true });
ok('юрист отвечает', r.status === 200 && r.body.data.reviews[0].status === 'APPROVED');
r = await cmd(buy, 'updateContract', { base_version: 1, note: 'Просим 50 на 50', patch: { payment_preset: '50_50', frame_limit: 1 } });
ok('правка договора: новая версия, лишнее поле отброшено', r.status === 200 && r.body.data.deal.contract.version === 2 && r.body.data.deal.deal.payment_preset === '50_50' && r.body.data.deal.deal.frame_limit > 1, r.body.message);
ok('поставщик видит, что изменилось', (await api('GET', '/api/workspace', sup)).body.data.deal.contract.history[0].note === 'Просим 50 на 50');
r = await cmd(sup, 'approveContract', { version: 1 });
ok('старую версию согласовать нельзя, приходит новая', r.status === 400 && r.body.data.deal.contract.version === 2, r.body.message);
r = await Promise.all([cmd(sup, 'updateContract', { base_version: 2, patch: { seat: 'Астана' } }), cmd(buy, 'updateContract', { base_version: 2, patch: { seat: 'Ташкент' } })]);
ok('из двух одновременных правок проходит одна', r.map(x => x.status).sort().join() === '200,400', r.map(x => x.body.message));
ok('юрист договор второй стороне не отправляет', (await cmd(law2, 'updateContract', { base_version: 3, patch: { seat: 'X' } })).status === 403);
ok('чужая сделка не видна', (await api('GET', '/api/workspace', rival)).body.data.deal === null);

group('Команда компании и приглашения');
const company = { role: 'supplier', name: 'ТОО «Тест»', country: 'Казахстан', reg: '990140001234', email: 'info@test-co.kz', iban: 'KZ111111111111111111', swift: 'HSBKKZKX' };
r = await api('POST', '/api/auth/signup', null, { email: 'boss@test-co.kz', password: 'pass-word-1', name: 'Хозяин', company });
const boss = r.body.token;
ok('кто зарегистрировал компанию, тот администратор', r.status === 201 && r.body.account.member_role === 'admin', r.body);
ok('при регистрации чужая сделка тоже скрыта', r.body.data.deal === null);
ok('демо-компания приглашать не может', (await api('POST', '/api/team', sup, { name: 'А', email: 'a@b.kz', member_role: 'lawyer' })).status === 403);
r = await api('POST', '/api/team', boss, { name: 'Юрист', email: 'law@test-co.kz', member_role: 'lawyer' });
const first = r.body.token;
ok('приглашение создано', r.status === 201 && !!first && !r.body.member.joined, r.body);
ok('до принятия войти нельзя', (await api('POST', '/api/auth/login', null, { email: 'law@test-co.kz', password: '' })).status === 401);
const link = (await api('POST', '/api/team', boss, { name: 'Юрист', email: 'law@test-co.kz', member_role: 'lawyer' })).body.token;
ok('новая ссылка отменяет старую', (await api('POST', '/api/auth/invite', null, { token: first })).status === 404);
r = await api('POST', '/api/auth/invite', null, { token: link });
ok('по ссылке видно, куда зовут', r.body.invite && r.body.invite.company_name === 'ТОО «Тест»' && r.body.invite.email === 'law@test-co.kz', r.body);
ok('слабый пароль', (await api('POST', '/api/auth/invite', null, { token: link, password: '123' })).body.error === 'weak_password');
r = await api('POST', '/api/auth/invite', null, { token: link, password: 'pass-word-2' });
const mate = r.body.token;
ok('коллега вошёл в ту же компанию юристом', r.status === 200 && r.body.account.member_role === 'lawyer' && !!r.body.account.company_id, r.body);
ok('ссылка работает один раз', (await api('POST', '/api/auth/invite', null, { token: link, password: 'pass-word-3' })).status === 404);
ok('юрист не приглашает', (await api('POST', '/api/team', mate, { name: 'Б', email: 'b@b.kz', member_role: 'admin' })).status === 403);
ok('чужой адрес занять нельзя', (await api('POST', '/api/team', boss, { name: 'Б', email: 'law@test-co.kz', member_role: 'admin' })).status === 409);
ok('юрист не сбрасывает демо', (await api('POST', '/api/workspace/reset', mate, {})).status === 403);
r = await api('POST', '/api/workspace/reset', boss, {});
ok('сброс вернул компанию и отдал только своё', r.status === 200 && !!r.body.account.company_id && r.body.data.rfqs.length === 0, r.body.error);
ok('после сброса коллега в той же компании', (await api('GET', '/api/me', mate)).body.account.company_id === r.body.account.company_id);
ok('демо-юрист тоже на месте', (await api('GET', '/api/me', law2)).body.account.company_id === 'co1');
const team = (await api('GET', '/api/team', boss)).body.members;
ok('в команде двое', team.length === 2 && team.every(m => m.joined), team);
ok('хозяина убрать нельзя', (await api('DELETE', '/api/team?id=' + team.find(m => m.you).id, boss)).status === 400);
ok('коллегу убрать можно', (await api('DELETE', '/api/team?id=' + team.find(m => !m.you).id, boss)).status === 200);
ok('и он сразу вышел', (await api('GET', '/api/me', mate)).status === 401);

await S.close();
console.log(`\n${pass} пройдено, ${bad} провалено`);
process.exit(bad ? 1 : 0);
