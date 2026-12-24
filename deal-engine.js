/* TWH Deal Workspace — движок сделки (прототип v0.2).
 *
 * Сквозной поток из архитектуры TWH v0.1 (письмо Бекмырзы от 20.09.2026):
 *   рамочный договор → спецификация → счёт → оплата (Payment Digital Twin) → CMR → закрытие.
 * Всё считается из одной сделки: данные вводятся один раз и протекают в каждый следующий документ.
 *
 * Правила работы:
 *  - Каждое действие — команда (state, actor, args, now) → новый state. Исходный state не мутируется.
 *  - Недопустимый переход бросает DealError с понятным текстом. UI просто показывает его.
 *  - Каждое изменение пишет событие в state.events (audit by design).
 *  - Реквизиты фиксируются снимком (snapshot) в момент создания платежа и CMR.
 *  - TWH не принимает и не хранит деньги. Платёж — цифровой двойник внешнего банковского перевода.
 *
 * Без DOM. Работает в браузере и в Node (verify-deal.mjs).
 */

/* Всё внутри IIFE: в браузере скрипты делят одну глобальную область,
 * и одинаковые имена с engine.js (например, money) ломали бы загрузку. Наружу — только DEAL. */
(function () {
/* eslint-disable no-undef */
const DR = (typeof RULES !== 'undefined') ? RULES : require('./rules.js').RULES;
const DE = (typeof ENGINE !== 'undefined') ? ENGINE : require('./engine.js');

class DealError extends Error {}
const fail = msg => { throw new DealError(msg); };

const ACTORS = { supplier: 'Поставщик', buyer: 'Покупатель' };
const other = a => (a === 'supplier' ? 'buyer' : 'supplier');

/* ---------- графики платежей по пресетам оплаты ----------
 * trigger: когда платёж становится к оплате
 *   on_spec_agreed — сразу после согласования спецификации (аванс)
 *   on_shipment    — после выставления CMR (отгрузка)
 *   on_delivery    — после подтверждения получения
 * release_on: 'delivery' — средства "раскрываются" только после получения (эскроу)
 */
const SCHEDULES = {
  '30_70': [
    { pct: 30, trigger: 'on_spec_agreed', due_days: 3, purpose_ru: 'Аванс 30%', purpose_en: '30% advance' },
    { pct: 70, trigger: 'on_shipment', due_days: 5, purpose_ru: 'Окончательный платёж 70% после CMR', purpose_en: '70% balance against CMR' }
  ],
  '50_50': [
    { pct: 50, trigger: 'on_spec_agreed', due_days: 3, purpose_ru: 'Аванс 50%', purpose_en: '50% advance' },
    { pct: 50, trigger: 'on_shipment', due_days: 5, purpose_ru: 'Окончательный платёж 50% по CMR', purpose_en: '50% balance against CMR' }
  ],
  prepay_100: [
    { pct: 100, trigger: 'on_spec_agreed', due_days: 5, purpose_ru: '100% предоплата', purpose_en: '100% prepayment' }
  ],
  lc: [
    { pct: 100, trigger: 'on_shipment', due_days: 5, method: 'LC', purpose_ru: 'Аккредитив: раскрытие против документов', purpose_en: 'L/C: payment against documents' }
  ],
  net_30: [
    { pct: 100, trigger: 'on_delivery', due_days: 30, purpose_ru: 'Постоплата 100% через 30 дней', purpose_en: '100% net 30' }
  ],
  escrow: [
    { pct: 100, trigger: 'on_spec_agreed', due_days: 3, method: 'ESCROW', release_on: 'delivery', purpose_ru: 'Депонирование 100% на эскроу-счёт в банке', purpose_en: '100% deposit to bank escrow account' }
  ]
};

const PAYMENT_STATUS_RU = {
  PENDING: 'Ещё не к оплате',
  AWAITING_PAYMENT: 'Ожидает оплаты',
  PAID_UNCONFIRMED: 'Оплачено, ждёт подтверждения',
  HELD_IN_ESCROW: 'На эскроу-счёте в банке до получения товара',
  CONFIRMED: 'Подтверждено получателем',
  RECONCILED: 'Сверено со счётом',
  CANCELLED: 'Отменено'
};

const SPEC_STATUS_RU = {
  IN_REVIEW: 'На согласовании',
  AGREED: 'Согласована',
  IN_DELIVERY: 'В пути',
  DELIVERED: 'Доставлена',
  FULFILLED: 'Исполнена'
};

const CONTRACT_STATUS_RU = { IN_REVIEW: 'На согласовании', AGREED: 'Согласован обеими сторонами' };
const CMR_STATUS_RU = { ISSUED: 'Выписана, груз в пути', DELIVERED: 'Груз получен' };

/* ---------- утилиты ---------- */
const clone = o => JSON.parse(JSON.stringify(o));
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n, w) => String(n).padStart(w, '0');
const addDays = (iso, d) => {
  const t = new Date(iso); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10);
};
const day = iso => String(iso).slice(0, 10);

function log(s, actor, type, ref, text, now) {
  s.seq.evt += 1;
  s.events.push({ id: s.seq.evt, at: now, actor, type, ref, text });
}

function needRole(actor, allowed, action) {
  if (!ACTORS[actor]) fail('Неизвестная роль: ' + actor);
  if (!allowed.includes(actor)) fail(`${action}: это действие выполняет ${allowed.map(a => ACTORS[a]).join(' или ')}.`);
}

const specTotal = sp => round2(sp.items.reduce((a, it) => a + round2((Number(it.qty) || 0) * (Number(it.price) || 0)), 0));
const usedLimit = (s, exceptId) => round2(s.specs.filter(x => x.id !== exceptId).reduce((a, x) => a + specTotal(x), 0));

/* ---------- создание сделки ---------- */
function createDeal(seed, now) {
  const s = {
    v: 2,
    seq: { spec: 0, inv: 0, pay: 0, cmr: 0, evt: 0 },
    companies: clone(seed.companies),
    deal: {
      ref: seed.ref || 'TWH-D-000001',
      status: 'CONTRACTING',
      created_at: now,
      route: seed.route, incoterms: seed.incoterms, transport: seed.transport || 'road',
      currency: seed.currency || 'USD', category: seed.category || 'bakery',
      payment_preset: seed.payment_preset || '30_70', vat_mode: seed.vat_mode || 'export_0',
      frame_limit: round2(seed.frame_limit || 1000000),
      delivery_place: seed.delivery_place || ''
    },
    contract: {
      number: seed.contract_number || 'TWH-2026-00001',
      version: 1, status: 'IN_REVIEW',
      approvals: { supplier: null, buyer: null },
      terms: clone(seed.contract_terms || {})
    },
    specs: [], invoices: [], payments: [], cmrs: [], events: []
  };
  log(s, 'system', 'DEAL_CREATED', s.deal.ref, `Сделка ${s.deal.ref} создана, рамочный договор ${s.contract.number} на согласовании`, now);
  return s;
}

/* Поля для генератора договора (engine.js) из данных сделки. */
function contractFields(s) {
  const sup = s.companies.supplier, buy = s.companies.buyer, d = s.deal, t = s.contract.terms;
  const yr = String(s.contract.number).split('-')[1] || '2026';
  const seq = Number(String(s.contract.number).split('-')[2]) || 1;
  return {
    contract_year: yr, contract_seq: seq, date: day(s.deal.created_at), place: t.place || 'Алматы',
    supplier_name: sup.name, supplier_country: sup.country, supplier_reg: sup.reg, supplier_rep: sup.rep,
    supplier_basis: sup.basis || 'Устава', supplier_address: sup.address, supplier_bank: sup.bank,
    supplier_iban: sup.iban, supplier_swift: sup.swift,
    buyer_name: buy.name, buyer_country: buy.country, buyer_reg: buy.reg, buyer_rep: buy.rep,
    buyer_basis: buy.basis || 'Устава', buyer_address: buy.address, buyer_bank: buy.bank,
    buyer_iban: buy.iban, buyer_swift: buy.swift,
    category: d.category, goods_name: t.goods_name || 'Товар согласно Спецификациям к настоящему Договору',
    hs_code: t.hs_code || '', origin_country: sup.country,
    /* Рамочный договор: сумма = лимит, конкретика — в спецификациях. */
    quantity: 1, unit: t.lot_unit || 'рамочный лимит', unit_price: d.frame_limit,
    goods_specs: 'Ассортимент, количество, цена и сроки поставки определяются Спецификациями, являющимися неотъемлемой частью Договора.',
    currency: d.currency, vat_mode: d.vat_mode, payment_method: d.payment_preset === 'escrow' ? 'escrow' : (d.payment_preset === 'lc' ? 'lc' : 'wire'),
    payment_preset: d.payment_preset, route: d.route, transport: d.transport, incoterms: d.incoterms,
    delivery_place: d.delivery_place, delivery_date: t.delivery_date || '',
    shelf_life_value: t.shelf_life_value || 9, shelf_life_unit: t.shelf_life_unit || 'months', min_remaining_pct: t.min_remaining_pct || 75,
    contains_animal_products: !!t.contains_animal_products,
    law: t.law || '', arbitration: t.arbitration || '', seat: t.seat || '',
    clauses: s.contract.clauses || null, extra: s.contract.extra || []
  };
}

/* ---------- договор ----------
 * До согласования любая сторона может изменить условия или текст пункта. Каждая правка это новая
 * версия, обе стороны согласуют её заново. Товары, цены, сумма и валюта приходят из принятого
 * предложения и здесь не меняются. contract.history хранит, что изменилось в каждой версии. */
const TERM_KEYS = ['payment_preset', 'incoterms', 'delivery_place', 'delivery_date', 'min_remaining_pct', 'law', 'arbitration', 'seat'];
const CONTRACT_EDITABLE = [...TERM_KEYS, 'clauses', 'extra'];
const TERM_RU = { payment_preset: 'оплата', incoterms: 'Incoterms', delivery_place: 'место поставки', delivery_date: 'срок поставки',
  min_remaining_pct: 'остаток срока годности', law: 'применимое право', arbitration: 'арбитраж', seat: 'место арбитража' };
const MAX_CLAUSE = 3000, MAX_EXTRA = 10, MAX_HISTORY = 50;
const oneLine = v => (v == null || typeof v === 'object' ? '' : String(v)).replace(/\s+/g, ' ').trim();
const sameText = (a, b) => (!a && !b) || !!(a && b && a.ru === b.ru && a.en === b.en);

/* Условия, как они действуют сейчас, в тех же ключах, что и правка. */
function contractTerms(s) {
  const f = contractFields(s), d = DE.derive(f);
  return { payment_preset: f.payment_preset, incoterms: f.incoterms, delivery_place: f.delivery_place, delivery_date: f.delivery_date,
    min_remaining_pct: f.min_remaining_pct, law: f.law || d.law.ru, arbitration: f.arbitration || d.arbitration.ru, seat: f.seat || d.seat.ru };
}
const contractClauses = s => DE.contractClauses(contractFields(s));

function bilingual(v, label) {
  const out = { ru: oneLine(v && v.ru), en: oneLine(v && v.en) };
  if (!out.ru || !out.en) fail(`${label}: нужен текст на русском и на английском.`);
  if (out.ru.length > MAX_CLAUSE || out.en.length > MAX_CLAUSE) fail(`${label}: не длиннее ${MAX_CLAUSE} символов.`);
  return out;
}
/* Проверить правку и сравнить с действующим договором: [{ key, was, now }].
 * key: ключ условия, номер пункта ('8.1') или номер дополнительного условия ('15.1'). */
function contractChanges(s, patch, now) {
  const cur = contractTerms(s), out = [];
  for (const k of Object.keys(patch || {})) if (!CONTRACT_EDITABLE.includes(k)) fail('Поле нельзя менять в прототипе: ' + k);
  TERM_KEYS.filter(k => patch[k] !== undefined).forEach(k => {
    const v = k === 'min_remaining_pct' ? Number(patch[k]) : oneLine(patch[k]);
    if (v === cur[k]) return;
    if (k === 'payment_preset' && !Object.prototype.hasOwnProperty.call(SCHEDULES, v)) fail('Неизвестные условия оплаты.');
    if (k === 'incoterms' && !(Object.prototype.hasOwnProperty.call(DR.incoterms, v) && (s.deal.transport !== 'road' || DR.incoterms[v].road_ok))) fail('Эти условия Incoterms не подходят для автотранспорта.');
    if (k === 'min_remaining_pct' && !(Number.isInteger(v) && v >= 1 && v <= 100)) fail('Остаток срока годности: целое число от 1 до 100.');
    if (k === 'delivery_date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) fail('Дата указана неверно.');
      if (v < day(now)) fail('Срок поставки уже прошёл. Укажите дату в будущем.');
    }
    if (typeof v === 'string' && !v) fail('Заполните все условия договора.');
    if (typeof v === 'string' && v.length > 300) fail('Условие не длиннее 300 символов.');
    out.push({ key: k, was: cur[k], now: v });
  });
  if (patch.clauses) {
    const list = contractClauses(s);
    Object.keys(patch.clauses).forEach(id => {
      const c = list.find(x => x.id === id) || fail('Такого пункта в договоре нет: ' + id);
      if (c.locked) fail(`Пункт ${id} собирается из условий сделки. Измените сами условия.`);
      const v = bilingual(patch.clauses[id], 'Пункт ' + id), was = { ru: c.ru, en: c.en };
      if (!sameText(v, was)) out.push({ key: id, was, now: v });
    });
  }
  if (patch.extra) {
    if (!Array.isArray(patch.extra) || patch.extra.length > MAX_EXTRA) fail(`Дополнительных условий может быть не больше ${MAX_EXTRA}.`);
    const old = s.contract.extra || [], next = patch.extra.map((x, i) => bilingual(x, 'Пункт 15.' + (i + 1)));
    for (let i = 0; i < Math.max(old.length, next.length); i++)
      if (!sameText(old[i], next[i])) out.push({ key: '15.' + (i + 1), was: old[i] || null, now: next[i] || null });
  }
  return out;
}

/* args: { base_version, note, by }. base_version: версия, которую человек видел, когда правил. */
function updateContract(state, actor, patch, now, args) {
  needRole(actor, ['supplier', 'buyer'], 'Изменение договора');
  args = args || {};
  if (state.specs.length || state.contract.status === 'AGREED') fail('Договор уже согласован. Изменения оформляются допсоглашением.');
  if (args.base_version !== undefined && args.base_version !== state.contract.version) fail('Договор изменился, пока вы его правили. Посмотрите новую версию.');
  const note = oneLine(args.note);
  if (note.length > 1000) fail('Комментарий не длиннее 1000 символов.');
  const changes = contractChanges(state, patch || {}, now);
  if (!changes.length) return state;
  const s = clone(state), c = s.contract;
  const std = DE.contractClauses(Object.assign(contractFields(s), { clauses: null }));
  changes.forEach(({ key, now: v }) => {
    if (['payment_preset', 'incoterms', 'delivery_place'].includes(key)) s.deal[key] = v;
    else if (TERM_KEYS.includes(key)) c.terms[key] = v;
    else if (!key.startsWith('15.')) {
      c.clauses = c.clauses || {};
      if (sameText(std.find(x => x.id === key), v)) delete c.clauses[key]; else c.clauses[key] = v;
    }
  });
  if (patch.extra) c.extra = patch.extra.map(x => ({ ru: oneLine(x.ru), en: oneLine(x.en) }));
  // Спецификация №1 ещё не создана и ждёт согласования договора: срок и место у них общие.
  const spec = s.origin && s.origin.pending_spec;
  if (spec) changes.forEach(x => { if (x.key === 'delivery_place' || x.key === 'delivery_date') spec[x.key] = x.now; });
  c.version += 1;
  c.version_at = now;
  c.status = 'IN_REVIEW';
  c.approvals = { supplier: null, buyer: null };
  c.history = (c.history || []).concat({ version: c.version, at: now, actor, by: String(args.by || '').slice(0, 120), note, changes }).slice(-MAX_HISTORY);
  s.deal.status = 'CONTRACTING';
  log(s, actor, 'CONTRACT_UPDATED', c.number,
    `${ACTORS[actor]} изменил договор (${changes.map(x => TERM_RU[x.key] || 'п. ' + x.key).join(', ')}), версия ${c.version}. Согласования сброшены.`, now);
  return s;
}
/* Последняя версия, в которой меняли это условие или пункт, или 0. */
const editedIn = (s, ...keys) => ((s.contract.history || []).filter(h => h.changes.some(x => keys.includes(x.key))).pop() || { version: 0 }).version;

/* version: версия, которую человек читал. Если договор уже изменили, согласовать его вслепую нельзя. */
function approveContract(state, actor, now, version) {
  needRole(actor, ['supplier', 'buyer'], 'Согласование договора');
  if (version !== undefined && version !== state.contract.version) fail('Договор изменился. Прочитайте новую версию и согласуйте её.');
  const s = clone(state);
  if (s.contract.status === 'AGREED') fail('Договор уже согласован.');
  s.contract.approvals[actor] = s.contract.version;
  log(s, actor, 'CONTRACT_APPROVED', s.contract.number, `${ACTORS[actor]} согласовал версию ${s.contract.version} договора`, now);
  const a = s.contract.approvals;
  if (a.supplier === s.contract.version && a.buyer === s.contract.version) {
    s.contract.status = 'AGREED';
    s.deal.status = 'ACTIVE';
    log(s, 'system', 'CONTRACT_AGREED', s.contract.number, `Договор ${s.contract.number} согласован обеими сторонами`, now);
  }
  return s;
}

/* ---------- учётный номер контракта ----------
 * Банк в Казахстане присваивает внешнеторговому договору учётный номер, и платёж по такому
 * договору без этого номера валютный контроль не пропускает. Порог со слов Alatau City Bank
 * (звонок 21.12.2026): договоры больше 10 000 долларов. Для евро и тенге здесь грубый
 * эквивалент; точный порог подтверждает банк стороны. Номер ставит сторона из Казахстана. */
const REG_LIMIT = { USD: 10000, EUR: 9000, KZT: 5000000 };
const KZ_RE = /казахстан|kazakhstan/i;
function needsContractReg(s) {
  const lim = REG_LIMIT[s.deal.currency];
  return lim == null || Number(s.deal.frame_limit) > lim;
}
function regParty(s) {
  if (KZ_RE.test(s.companies.supplier.country || '')) return 'supplier';
  if (KZ_RE.test(s.companies.buyer.country || '')) return 'buyer';
  return null;
}
function setContractReg(state, actor, number, now) {
  needRole(actor, ['supplier', 'buyer'], 'Учётный номер контракта');
  const v = String(number || '').trim().replace(/\s+/g, ' ');
  if (!v) fail('Укажите учётный номер контракта, который присвоил банк.');
  if (v.length > 40) fail('Учётный номер контракта не длиннее 40 символов.');
  if (state.contract.reg_number === v) return state;
  const s = clone(state);
  const was = s.contract.reg_number;
  s.contract.reg_number = v; s.contract.reg_by = actor; s.contract.reg_at = now;
  log(s, actor, 'CONTRACT_REGISTERED', s.contract.number,
    was ? `${ACTORS[actor]} изменил учётный номер контракта: ${v} (был ${was})` : `${ACTORS[actor]} указал учётный номер контракта ${v}`, now);
  return s;
}
const regNote = s => s.contract.reg_number ? `, учётный номер ${s.contract.reg_number}` : '';
const regNoteEn = s => s.contract.reg_number ? `, registration No. ${s.contract.reg_number}` : '';

/* ---------- спецификации ---------- */
function validItems(items) {
  if (!Array.isArray(items) || !items.length) fail('В спецификации должна быть хотя бы одна позиция.');
  items.forEach((it, i) => {
    if (!String(it.name || '').trim()) fail(`Позиция ${i + 1}: укажите наименование.`);
    if (!(Number(it.qty) > 0)) fail(`Позиция ${i + 1}: количество должно быть больше нуля.`);
    if (!(Number(it.price) > 0)) fail(`Позиция ${i + 1}: цена должна быть больше нуля.`);
  });
  return items.map(it => {
    const out = { name: String(it.name).trim(), hs: it.hs || '', unit: it.unit || 'кг',
      qty: Number(it.qty), price: round2(it.price) };
    const pk = packOf(it.pack);
    if (pk) out.pack = pk;
    return out;
  });
}

/* Упаковка товара (как в упаковочном листе завода): сколько единиц в коробе,
 * вес нетто и брутто одного короба, объём одного короба. Всё необязательно. */
function packOf(p) {
  if (!p || typeof p !== 'object') return null;
  const n = v => (Number(v) > 0 ? Number(v) : 0);
  const pk = { per_box: n(p.per_box), net_box: n(p.net_box), gross_box: n(p.gross_box), m3_box: n(p.m3_box) };
  return (pk.per_box || pk.net_box || pk.gross_box || pk.m3_box) ? pk : null;
}

/* Строки упаковочного листа: из того, что ввёл поставщик при отгрузке, а где не ввёл,
 * считаем по упаковке товара. */
const round3 = x => Math.round((Number(x) || 0) * 1000) / 1000;
function packingLines(items, given) {
  return items.map((it, i) => {
    const g = (Array.isArray(given) && given[i]) || {}, pk = it.pack || {};
    const boxes = Number(g.boxes) > 0 ? Math.round(Number(g.boxes)) : (pk.per_box ? Math.ceil(it.qty / pk.per_box) : 0);
    const net = Number(g.net) > 0 ? round2(g.net) : (pk.net_box && boxes ? round2(pk.net_box * boxes) : (it.unit === 'кг' ? round2(it.qty) : 0));
    const gross = Number(g.gross) > 0 ? round2(g.gross) : (pk.gross_box && boxes ? round2(pk.gross_box * boxes) : 0);
    const m3 = Number(g.m3) > 0 ? round2(g.m3) : (pk.m3_box && boxes ? round2(pk.m3_box * boxes) : 0);
    return { boxes, net, gross, m3 };
  });
}

function createSpec(state, actor, args, now) {
  needRole(actor, ['supplier', 'buyer'], 'Создание спецификации');
  const s = clone(state);
  if (s.contract.status !== 'AGREED') fail('Сначала обе стороны должны согласовать рамочный договор.');
  const items = validItems(args.items);
  const total = round2(items.reduce((a, it) => a + it.qty * it.price, 0));
  const left = round2(s.deal.frame_limit - usedLimit(s));
  if (total > left) fail(`Сумма спецификации ${total.toLocaleString('ru-RU')} ${s.deal.currency} превышает остаток лимита договора ${left.toLocaleString('ru-RU')} ${s.deal.currency}.`);
  s.seq.spec += 1;
  const sp = {
    id: 'spec' + s.seq.spec, number: s.seq.spec, date: day(now), version: 1,
    status: 'IN_REVIEW', approvals: { supplier: null, buyer: null },
    items, delivery_date: args.delivery_date || addDays(now, 21),
    delivery_place: args.delivery_place || s.deal.delivery_place,
    packaging: args.packaging || 'Гофротара (картон)',
    other_terms: args.other_terms || '',
    created_by: actor
  };
  sp.approvals[actor] = 1; // автор согласен с тем, что создал
  s.specs.push(sp);
  log(s, actor, 'SPEC_CREATED', `Спецификация №${sp.number}`,
    `${ACTORS[actor]} создал спецификацию №${sp.number} на ${total.toLocaleString('ru-RU')} ${s.deal.currency}`, now);
  return s;
}

function updateSpec(state, actor, specId, patch, now) {
  needRole(actor, ['supplier', 'buyer'], 'Изменение спецификации');
  const s = clone(state);
  const sp = s.specs.find(x => x.id === specId) || fail('Спецификация не найдена.');
  if (sp.status !== 'IN_REVIEW') fail('Согласованную спецификацию нельзя менять. Создайте новую.');
  if (patch.items) {
    const items = validItems(patch.items);
    const total = round2(items.reduce((a, it) => a + it.qty * it.price, 0));
    const left = round2(s.deal.frame_limit - usedLimit(s, sp.id));
    if (total > left) fail(`Сумма спецификации превышает остаток лимита договора ${left.toLocaleString('ru-RU')} ${s.deal.currency}.`);
    sp.items = items;
  }
  if (patch.delivery_date) sp.delivery_date = patch.delivery_date;
  if (patch.delivery_place) sp.delivery_place = patch.delivery_place;
  sp.version += 1;
  sp.approvals = { supplier: null, buyer: null };
  sp.approvals[actor] = sp.version;
  log(s, actor, 'SPEC_UPDATED', `Спецификация №${sp.number}`,
    `${ACTORS[actor]} изменил спецификацию №${sp.number}, версия ${sp.version}. Согласование второй стороны сброшено.`, now);
  return s;
}

function approveSpec(state, actor, specId, now) {
  needRole(actor, ['supplier', 'buyer'], 'Согласование спецификации');
  let s = clone(state);
  const sp = s.specs.find(x => x.id === specId) || fail('Спецификация не найдена.');
  if (sp.status !== 'IN_REVIEW') fail('Спецификация уже согласована.');
  sp.approvals[actor] = sp.version;
  log(s, actor, 'SPEC_APPROVED', `Спецификация №${sp.number}`, `${ACTORS[actor]} согласовал спецификацию №${sp.number}`, now);
  if (sp.approvals.supplier === sp.version && sp.approvals.buyer === sp.version) {
    sp.status = 'AGREED';
    sp.agreed_at = now;
    log(s, 'system', 'SPEC_AGREED', `Спецификация №${sp.number}`, `Спецификация №${sp.number} согласована, сформирован график платежей`, now);
    s = buildPayments(s, sp.id, now);
    s = fireTrigger(s, sp.id, 'on_spec_agreed', now);
  }
  return s;
}

/* ---------- платежи и счета ---------- */
function buildPayments(s, specId, now) {
  const sp = s.specs.find(x => x.id === specId);
  const sched = SCHEDULES[s.deal.payment_preset] || SCHEDULES['30_70'];
  const total = specTotal(sp);
  const sup = s.companies.supplier;
  let allocated = 0;
  sched.forEach((m, i) => {
    s.seq.pay += 1;
    const last = i === sched.length - 1;
    const amount = last ? round2(total - allocated) : round2(total * m.pct / 100);
    allocated = round2(allocated + amount);
    s.payments.push({
      id: 'pay' + s.seq.pay, ref: 'PAY-' + pad(s.seq.pay, 4), spec_id: sp.id,
      pct: m.pct, amount, currency: s.deal.currency,
      purpose_ru: m.purpose_ru, purpose_en: m.purpose_en,
      method: m.method || 'BANK_TRANSFER', trigger: m.trigger, due_days: m.due_days,
      release_on: m.release_on || null,
      payer: 'buyer', payee: 'supplier',
      /* Снимок реквизитов: если поставщик потом сменит IBAN, этот платёж останется со старыми. */
      bank_snapshot: { beneficiary: sup.name, bank: sup.bank, iban: sup.iban, swift: sup.swift },
      status: 'PENDING', invoice_id: null,
      bank_reference: null, evidence_name: null,
      due_at: null, initiated_at: null, confirmed_at: null, reconciled_at: null
    });
  });
  return s;
}

function issueInvoice(s, pay, now) {
  s.seq.inv += 1;
  const yr = String(now).slice(0, 4);
  const inv = {
    id: 'inv' + s.seq.inv, number: `INV-${yr}-${pad(s.seq.inv, 4)}`, date: day(now),
    spec_id: pay.spec_id, payment_id: pay.id, amount: pay.amount, currency: pay.currency,
    purpose_ru: pay.purpose_ru, due: pay.due_at, status: 'ISSUED'
  };
  s.invoices.push(inv);
  pay.invoice_id = inv.id;
  return inv;
}

function fireTrigger(state, specId, trigger, now) {
  const s = state;
  const sp = s.specs.find(x => x.id === specId);
  s.payments.filter(p => p.spec_id === specId && p.trigger === trigger && p.status === 'PENDING').forEach(p => {
    p.status = 'AWAITING_PAYMENT';
    p.due_at = addDays(now, p.due_days);
    const inv = issueInvoice(s, p, now);
    log(s, 'system', 'INVOICE_ISSUED', inv.number,
      `Выставлен счёт ${inv.number} по спецификации №${sp.number}: ${p.purpose_ru}, ${p.amount.toLocaleString('ru-RU')} ${p.currency}, срок ${p.due_at}`, now);
  });
  return s;
}

function markPaymentSent(state, actor, payId, args, now) {
  needRole(actor, ['buyer'], 'Отметка об оплате');
  const s = clone(state);
  const p = s.payments.find(x => x.id === payId) || fail('Платёж не найден.');
  if (p.status !== 'AWAITING_PAYMENT') fail(`Платёж ${p.ref} сейчас не ожидает оплаты (${PAYMENT_STATUS_RU[p.status]}).`);
  const ref = String((args && args.bank_reference) || '').trim();
  if (!ref) fail('Укажите номер банковского платежа (референс SWIFT / платёжного поручения).');
  p.bank_reference = ref;
  p.evidence_name = (args && args.evidence_name) || null;
  p.initiated_at = now;
  p.status = p.release_on ? 'HELD_IN_ESCROW' : 'PAID_UNCONFIRMED';
  log(s, actor, 'PAYMENT_INITIATED', p.ref,
    p.release_on
      ? `Покупатель депонировал ${p.amount.toLocaleString('ru-RU')} ${p.currency} (реф. ${ref}). Средства будут раскрыты поставщику после подтверждения получения товара.`
      : `Покупатель отметил оплату ${p.amount.toLocaleString('ru-RU')} ${p.currency}, реф. ${ref}`, now);
  return s;
}

function reconcile(s, p, now) {
  const inv = s.invoices.find(x => x.id === p.invoice_id);
  p.status = 'RECONCILED';
  p.reconciled_at = now;
  if (inv) inv.status = 'PAID';
  log(s, 'system', 'PAYMENT_RECONCILED', p.ref, `Платёж ${p.ref} сверен со счётом ${inv ? inv.number : ''}, счёт закрыт`, now);
}

function confirmPayment(state, actor, payId, now) {
  needRole(actor, ['supplier'], 'Подтверждение поступления');
  let s = clone(state);
  const p = s.payments.find(x => x.id === payId) || fail('Платёж не найден.');
  if (p.status === 'HELD_IN_ESCROW') fail('Средства на эскроу раскрываются автоматически после подтверждения получения товара покупателем.');
  if (p.status !== 'PAID_UNCONFIRMED') fail(`Платёж ${p.ref} нельзя подтвердить: ${PAYMENT_STATUS_RU[p.status]}.`);
  p.status = 'CONFIRMED';
  p.confirmed_at = now;
  log(s, actor, 'PAYMENT_CONFIRMED', p.ref, `Поставщик подтвердил поступление ${p.amount.toLocaleString('ru-RU')} ${p.currency}`, now);
  reconcile(s, p, now);
  s = maybeFulfil(s, p.spec_id, now);
  return s;
}

/* Подтверждение по выписке банка поставщика: проверки делает BANK.match,
   сюда приходит уже найденная операция. Покупатель мог и не отмечать оплату. */
function confirmPaymentFromBank(state, payId, evidence, now) {
  let s = clone(state);
  const p = s.payments.find(x => x.id === payId) || fail('Платёж не найден.');
  if (p.release_on) fail('Эскроу раскрывает банк после получения товара, сверка по выписке здесь не применяется.');
  if (!['AWAITING_PAYMENT', 'PAID_UNCONFIRMED'].includes(p.status)) fail(`Платёж ${p.ref} уже обработан: ${PAYMENT_STATUS_RU[p.status]}.`);
  if (!evidence || !evidence.reference) fail('Нет данных банковской операции.');
  if (s.payments.some(x => x.id !== p.id && x.bank_match && x.bank_match.reference === evidence.reference)) fail(`Операция ${evidence.reference} уже засчитана в другой платёж.`);
  p.bank_reference = p.bank_reference || evidence.reference;
  p.bank_match = clone(evidence);
  p.status = 'CONFIRMED';
  p.confirmed_at = now;
  log(s, 'bank', 'PAYMENT_CONFIRMED_BY_BANK', p.ref,
    `${evidence.bank}: поступление ${Number(evidence.amount).toLocaleString('ru-RU')} ${evidence.currency} от «${evidence.sender}», реф. ${evidence.reference}`, now);
  reconcile(s, p, now);
  s = maybeFulfil(s, p.spec_id, now);
  return s;
}

/* ---------- отгрузка и CMR ---------- */
function shipmentBlockers(s, specId) {
  const sp = s.specs.find(x => x.id === specId);
  const out = [];
  if (!sp) return ['Спецификация не найдена.'];
  if (sp.status !== 'AGREED') out.push('Спецификация должна быть согласована и ещё не отгружена.');
  s.payments.filter(p => p.spec_id === specId && p.trigger === 'on_spec_agreed').forEach(p => {
    if (p.release_on && p.status !== 'HELD_IN_ESCROW') out.push(`Покупатель ещё не депонировал средства (${p.ref}).`);
    if (!p.release_on && p.status !== 'RECONCILED') out.push(`Аванс ${p.ref} ещё не поступил и не подтверждён.`);
  });
  return out;
}

function issueCMR(state, actor, specId, args, now) {
  needRole(actor, ['supplier'], 'Выписка CMR');
  let s = clone(state);
  const blockers = shipmentBlockers(s, specId);
  if (blockers.length) fail('Отгрузка невозможна: ' + blockers.join(' '));
  const sp = s.specs.find(x => x.id === specId);
  const vehicle = String((args && args.vehicle) || '').trim();
  if (!vehicle) fail('Укажите госномер тягача и прицепа.');
  const trailer = String((args && args.trailer) || '').trim();
  const sup = s.companies.supplier, buy = s.companies.buyer;
  const packing = packingLines(sp.items, args && args.packing);
  const packedGross = round2(packing.reduce((a, l) => a + l.gross, 0));
  s.seq.cmr += 1;
  s.seq.ship = (s.seq.ship || 0) + 1;
  const cmr = {
    id: 'cmr' + s.seq.cmr, number: `CMR-${String(now).slice(0, 4)}-${pad(s.seq.cmr, 4)}`, date: day(now),
    spec_id: sp.id, status: 'ISSUED',
    sender: { name: sup.name, address: sup.address, country: sup.country },
    consignee: { name: buy.name, address: buy.address, country: buy.country },
    place_loading: sup.address, place_delivery: sp.delivery_place,
    carrier: (args && args.carrier) || '', vehicle, trailer,
    ship_no: String((args && args.ship_no) || s.seq.ship),
    packing,
    gross_weight: Number(args && args.gross_weight) || packedGross || round2(sp.items.reduce((a, it) => a + (it.unit === 'кг' ? it.qty : 0), 0) * 1.08),
    goods: clone(sp.items), incoterms: s.deal.incoterms,
    signed_sender_at: now, signed_consignee_at: null
  };
  s.cmrs.push(cmr);
  sp.status = 'IN_DELIVERY';
  sp.cmr_id = cmr.id;
  log(s, actor, 'CMR_ISSUED', cmr.number, `Поставщик выписал ${cmr.number}, инвойс и упаковочный лист №${cmr.ship_no} по спецификации №${sp.number}, машина ${vehicle}${trailer ? ', прицеп ' + trailer : ''}. Груз в пути.`, now);
  s = fireTrigger(s, sp.id, 'on_shipment', now);
  return s;
}

function confirmDelivery(state, actor, cmrId, now) {
  needRole(actor, ['buyer'], 'Подтверждение получения');
  let s = clone(state);
  const cmr = s.cmrs.find(x => x.id === cmrId) || fail('CMR не найдена.');
  if (cmr.status !== 'ISSUED') fail('Получение по этой CMR уже подтверждено.');
  cmr.status = 'DELIVERED';
  cmr.signed_consignee_at = now;
  const sp = s.specs.find(x => x.id === cmr.spec_id);
  sp.status = 'DELIVERED';
  log(s, actor, 'DELIVERY_CONFIRMED', cmr.number, `Покупатель подписал ${cmr.number} в графе 24: товар получен`, now);
  /* Эскроу: получение товара раскрывает средства поставщику. */
  s.payments.filter(p => p.spec_id === sp.id && p.release_on === 'delivery' && p.status === 'HELD_IN_ESCROW').forEach(p => {
    p.status = 'CONFIRMED';
    p.confirmed_at = now;
    log(s, 'system', 'ESCROW_RELEASED', p.ref, `Условие эскроу выполнено, банк раскрывает поставщику ${p.amount.toLocaleString('ru-RU')} ${p.currency}`, now);
    reconcile(s, p, now);
  });
  s = fireTrigger(s, sp.id, 'on_delivery', now);
  s = maybeFulfil(s, sp.id, now);
  return s;
}

function maybeFulfil(s, specId, now) {
  const sp = s.specs.find(x => x.id === specId);
  if (!sp || sp.status !== 'DELIVERED') return s;
  const pays = s.payments.filter(p => p.spec_id === specId);
  if (pays.length && pays.every(p => p.status === 'RECONCILED')) {
    sp.status = 'FULFILLED';
    sp.fulfilled_at = now;
    log(s, 'system', 'SPEC_FULFILLED', `Спецификация №${sp.number}`,
      `Спецификация №${sp.number} исполнена полностью: товар получен, все платежи сверены`, now);
  }
  return s;
}

/* ---------- сводка и подсказка «что дальше» ---------- */
function summary(s) {
  const used = usedLimit(s);
  const paid = round2(s.payments.filter(p => p.status === 'RECONCILED').reduce((a, p) => a + p.amount, 0));
  const awaiting = round2(s.payments.filter(p => ['AWAITING_PAYMENT', 'PAID_UNCONFIRMED'].includes(p.status)).reduce((a, p) => a + p.amount, 0));
  const escrow = round2(s.payments.filter(p => p.status === 'HELD_IN_ESCROW').reduce((a, p) => a + p.amount, 0));
  return {
    limit: s.deal.frame_limit, used, left: round2(s.deal.frame_limit - used),
    paid, awaiting, escrow,
    specs: s.specs.length, fulfilled: s.specs.filter(x => x.status === 'FULFILLED').length
  };
}

/* Следующие действия для роли — то, что UI показывает кнопками «Ваш ход». */
function nextActions(s, actor) {
  const out = [];
  if (s.contract.status !== 'AGREED') {
    if (s.contract.approvals[actor] !== s.contract.version) out.push({ kind: 'approve_contract', text: `Согласовать договор (версия ${s.contract.version})` });
    else out.push({ kind: 'wait', text: `Ждём согласования договора от стороны «${ACTORS[other(actor)]}»` });
    return out;
  }
  s.specs.forEach(sp => {
    if (sp.status === 'IN_REVIEW' && sp.approvals[actor] !== sp.version)
      out.push({ kind: 'approve_spec', id: sp.id, text: `Согласовать спецификацию №${sp.number}` });
  });
  s.payments.forEach(p => {
    const sp = s.specs.find(x => x.id === p.spec_id);
    if (actor === 'buyer' && p.status === 'AWAITING_PAYMENT')
      out.push({ kind: 'pay', id: p.id, text: `Оплатить ${p.ref}: ${p.purpose_ru}, ${p.amount.toLocaleString('ru-RU')} ${p.currency} (спец. №${sp.number})` });
    if (actor === 'supplier' && p.status === 'PAID_UNCONFIRMED')
      out.push({ kind: 'confirm_payment', id: p.id, text: `Подтвердить поступление ${p.ref}, ${p.amount.toLocaleString('ru-RU')} ${p.currency}` });
  });
  if (actor === 'supplier') s.specs.forEach(sp => {
    if (sp.status === 'AGREED' && !shipmentBlockers(s, sp.id).length)
      out.push({ kind: 'ship', id: sp.id, text: `Отгрузить по спецификации №${sp.number} и выписать CMR` });
  });
  if (actor === 'buyer') s.cmrs.forEach(c => {
    if (c.status === 'ISSUED') out.push({ kind: 'deliver', id: c.id, text: `Подтвердить получение груза по ${c.number}` });
  });
  if (!s.contract.reg_number && needsContractReg(s) && regParty(s) === actor)
    out.push({ kind: 'register_contract', text: `Укажите учётный номер договора ${s.contract.number}: без него банк не пропустит оплату` });
  return out;
}

/* ---------- документы (блоки для docx.js и превью) ---------- */
const money = (v, cur) => (Number(v) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (cur || '');

/* Спецификация повторяет реальную форму завода (Приложение №1 к договору поставки
 * кондитерской продукции, прислана Бекмырзой 14.09.2026): 17 пунктов «поле — значение».
 * Несколько товаров идут таблицей внутри формы, итог — «цена партии». */
function specBlocks(s, specId) {
  const sp = s.specs.find(x => x.id === specId);
  const cur = s.deal.currency, total = specTotal(sp);
  const words = DE.amountInWords(total, cur);
  const preset = DR.payment_presets.find(p => p.id === s.deal.payment_preset) || DR.payment_presets[0];
  const sup = s.companies.supplier, buy = s.companies.buyer;
  const derived = DE.derive(contractFields(s));
  const docs = derived.documents.map(d => d.ru);
  if (!derived.route.eaeu) docs.push('Экспортная декларация');
  const hsList = [...new Set(sp.items.map(it => it.hs).filter(Boolean))].join(', ') || '—';
  const units = [...new Set(sp.items.map(it => it.unit))].join(' / ');
  const qtyByUnit = units.split(' / ').map(u => `${sp.items.filter(it => it.unit === u).reduce((a, it) => a + it.qty, 0).toLocaleString('ru-RU')} ${u}`).join('; ');
  const party = c => `${c.name}, ${c.address}, ${c.country}. ${c.reg}. Банк: ${c.bank}, IBAN ${c.iban}, SWIFT/БИК ${c.swift}. ${c.rep}`;
  const signed = r => (sp.approvals[r] === sp.version ? 'Согласовано в TWH' : '______________');
  return [
    { type: 'p', ru: `Приложение № ${sp.number} к Договору поставки № ${s.contract.number}`,
      en: `Annex No. ${sp.number} to Supply Contract No. ${s.contract.number}` },
    { type: 'title', ru: `СПЕЦИФИКАЦИЯ № ${sp.number}`, en: `SPECIFICATION No. ${sp.number}` },
    { type: 'p', ru: `Заключено ${DE.formatDate(sp.date, 'ru')}`, en: `Made on ${DE.formatDate(sp.date, 'en')}` },
    { type: 'table', rows: [
      ['1. Стороны / Parties', `Продавец / Seller: ${sup.name}. Покупатель / Buyer: ${buy.name}`],
      ['2. Наименование Товара / Goods', sp.items.length > 1 ? 'Продукция в ассортименте согласно таблице ниже / Assorted products per table below' : sp.items[0].name],
      ['4. Код ТН ВЭД / HS code', hsList],
      ['5. Упаковка Товара / Packaging', sp.packaging || 'Гофротара (картон)'],
      ['6. Единица измерения / Unit', units],
      ['7. Количество / Quantity', qtyByUnit],
      ['8. Валюта платежа / Currency', cur],
      ['9. Цена за единицу / Unit price', sp.items.length > 1 ? 'согласно таблице / per table' : money(sp.items[0].price, cur)],
      ['10. Цена партии / Lot price', `${money(total, cur)} (${words.ru})`],
      ['11. Условия поставки / Delivery terms', `${s.deal.incoterms} (Incoterms® 2020), ${sp.delivery_place}`],
      ['12. Срок поставки / Delivery date', `до ${DE.formatDate(sp.delivery_date, 'ru')} / by ${DE.formatDate(sp.delivery_date, 'en')}`],
      ['13. Срок оплаты / Payment terms', preset.label],
      ['14. Иные условия / Other terms', sp.other_terms || `Остаток лимита по Договору после настоящей Спецификации: ${money(s.deal.frame_limit - usedLimit(s), cur)}`],
      ['15. Сопроводительные документы / Shipping documents', docs.join('; ')]
    ] },
    { type: 'table', rows: [
      ['№', 'Наименование / Description', 'ТН ВЭД / HS', 'Ед. / Unit', 'Кол-во / Qty', 'Цена / Price', 'Сумма / Amount'],
      ...sp.items.map((it, i) => [String(i + 1), it.name, it.hs, it.unit, String(it.qty), money(it.price, cur), money(it.qty * it.price, cur)]),
      ['', 'Цена партии / Lot price', '', '', '', '', money(total, cur)]
    ] },
    { type: 'p', ru: `Цена партии: ${money(total, cur)} (${words.ru}). Условия оплаты: ${preset.ru}`,
      en: `Lot price: ${money(total, cur)} (${words.en}). Payment terms: ${preset.en}` },
    { type: 'table', rows: [
      ['16. Платёжные реквизиты Продавца / Seller', '17. Платёжные реквизиты Покупателя / Buyer'],
      [party(sup), party(buy)],
      [signed('supplier'), signed('buyer')]
    ] }
  ];
}

function invoiceBlocks(s, invId) {
  const inv = s.invoices.find(x => x.id === invId);
  const p = s.payments.find(x => x.id === inv.payment_id);
  const sp = s.specs.find(x => x.id === inv.spec_id);
  const words = DE.amountInWords(inv.amount, inv.currency);
  const bank = p.bank_snapshot;
  return [
    { type: 'title', ru: `СЧЁТ НА ОПЛАТУ № ${inv.number}`, en: `INVOICE No. ${inv.number}` },
    { type: 'p', ru: `Дата: ${DE.formatDate(inv.date, 'ru')}. Срок оплаты: ${DE.formatDate(inv.due, 'ru')}.`, en: `Date: ${DE.formatDate(inv.date, 'en')}. Due: ${DE.formatDate(inv.due, 'en')}.` },
    { type: 'table', rows: [
      ['Продавец / Seller', `${s.companies.supplier.name}, ${s.companies.supplier.address}, ${s.companies.supplier.reg}`],
      ['Покупатель / Buyer', `${s.companies.buyer.name}, ${s.companies.buyer.address}, ${s.companies.buyer.reg}`],
      ['Основание / Basis', `Договор ${s.contract.number}${regNote(s)}, Спецификация №${sp.number}`],
      ['Назначение / Purpose', `${p.purpose_ru} / ${p.purpose_en}`]
    ] },
    { type: 'table', rows: [
      ['Позиция / Item', 'Кол-во / Qty', 'Цена / Price', 'Сумма / Amount'],
      ...sp.items.map(it => [it.name, `${it.qty} ${it.unit}`, money(it.price, inv.currency), money(it.qty * it.price, inv.currency)]),
      ['Итого по спецификации / Specification total', '', '', money(specTotal(sp), inv.currency)],
      [`К оплате по счёту (${p.pct}%) / Amount due (${p.pct}%)`, '', '', money(inv.amount, inv.currency)]
    ] },
    { type: 'p', ru: `К оплате: ${money(inv.amount, inv.currency)} (${words.ru}). ${(DR.vat_modes.find(v => v.id === s.deal.vat_mode) || {}).ru || ''}.`,
      en: `Amount due: ${money(inv.amount, inv.currency)} (${words.en}).` },
    { type: 'table', rows: [
      ['Банковские реквизиты получателя / Beneficiary bank details', ''],
      ['Получатель / Beneficiary', bank.beneficiary],
      ['Банк / Bank', bank.bank],
      ['IBAN', bank.iban],
      ['SWIFT/BIC', bank.swift],
      ['Референс платежа / Payment reference', `${inv.number} / ${p.ref}`],
      ...(s.contract.reg_number ? [['В назначении платежа укажите / Quote in the payment details', `Договор ${s.contract.number}, учётный номер ${s.contract.reg_number} / Contract ${s.contract.number}${regNoteEn(s)}`]] : [])
    ] }
  ];
}

function cmrBlocks(s, cmrId) {
  const c = s.cmrs.find(x => x.id === cmrId);
  const sp = s.specs.find(x => x.id === c.spec_id);
  return [
    { type: 'title', ru: `МЕЖДУНАРОДНАЯ ТОВАРНО-ТРАНСПОРТНАЯ НАКЛАДНАЯ CMR № ${c.number}`, en: `INTERNATIONAL CONSIGNMENT NOTE CMR No. ${c.number}` },
    { type: 'p', ru: 'Перевозка осуществляется в соответствии с Конвенцией о договоре международной дорожной перевозки грузов (КДПГ/CMR, Женева, 1956).',
      en: 'This carriage is subject to the Convention on the Contract for the International Carriage of Goods by Road (CMR, Geneva 1956).' },
    { type: 'table', rows: [
      ['1. Отправитель / Sender', `${c.sender.name}, ${c.sender.address}, ${c.sender.country}`],
      ['2. Получатель / Consignee', `${c.consignee.name}, ${c.consignee.address}, ${c.consignee.country}`],
      ['3. Место разгрузки / Place of delivery', c.place_delivery],
      ['4. Место и дата погрузки / Place and date of loading', `${c.place_loading}, ${DE.formatDate(c.date, 'ru')}`],
      ['5. Прилагаемые документы / Documents attached', `Договор ${s.contract.number}${regNote(s)}, Спецификация №${sp.number}, инвойс, упаковочный лист, декларация ЕАЭС`],
      ['16. Перевозчик / Carrier', c.carrier || '______________'],
      ['Тягач / прицеп / Vehicle', c.trailer ? `${c.vehicle} / ${c.trailer}` : c.vehicle],
      ['Условия поставки / Incoterms', c.incoterms]
    ] },
    { type: 'table', rows: [
      ['6–9. Наименование груза / Goods', 'ТН ВЭД / HS', 'Кол-во / Qty', 'Ед. / Unit'],
      ...c.goods.map(g => [g.name, g.hs, String(g.qty), g.unit]),
      ['11. Вес брутто, кг / Gross weight, kg', '', String(c.gross_weight), 'кг']
    ] },
    { type: 'table', rows: [
      ['22. Подпись отправителя / Sender', '23. Подпись перевозчика / Carrier', '24. Груз получен / Goods received'],
      [`Подписано в TWH ${DE.formatDate(day(c.signed_sender_at), 'ru')}`, '______________',
        c.signed_consignee_at ? `Подписано в TWH ${DE.formatDate(day(c.signed_consignee_at), 'ru')}` : '______________']
    ] }
  ];
}

/* Инвойс и упаковочный лист на отгрузку. Повторяют формы завода (присланы 21.12.2026):
 * шапка «номер, контракт, машина, прицеп, дата», стороны, откуда-куда, условия поставки,
 * страна происхождения, таблица позиций, итог и подпись директора поставщика. */
function shipHead(s, c, kind) {
  const sup = s.companies.supplier, buy = s.companies.buyer, sp = s.specs.find(x => x.id === c.spec_id);
  const reg = String(sup.reg || '').replace(/^(БИН|BIN)\s*/i, '');
  const from = [sup.city, sup.country].filter(Boolean).join(', ') || sup.address;
  const title = kind === 'pl' ? { ru: 'УПАКОВОЧНЫЙ ЛИСТ', en: 'PACKING LIST' } : { ru: 'ИНВОЙС', en: 'INVOICE' };
  return [
    { type: 'title', ru: title.ru, en: title.en },
    { type: 'table', rows: [
      [kind === 'pl' ? 'Номер упаковочного листа / Packing list No.' : 'Номер инвойса / Invoice No.', c.ship_no],
      ['Контракт / Contract', `№ ${s.contract.number}, спецификация №${sp.number}`],
      ...(s.contract.reg_number ? [['Учётный номер контракта / Contract registration No.', s.contract.reg_number]] : []),
      ['Номер машины / Truck', c.vehicle],
      ['Номер прицепа / Trailer', c.trailer || '______________'],
      ['Дата / Date', `${dmy(c.date)} г.`],
      ['Покупатель / Buyer', buy.name],
      ['Адрес / Address', [buy.address, buy.country].filter(Boolean).join(', ')],
      ['Поставщик / Supplier', reg ? `${sup.name}, БИН ${reg}` : sup.name],
      ['Адрес / Address', [sup.address, sup.country].filter(Boolean).join(', ')],
      ['От / From', from.startsWith('г.') || !s.companies.supplier.city ? from : 'г. ' + from],
      ['До / To', c.place_delivery],
      ['Условия поставки / Delivery terms', termsPlace(s, c)],
      ['Страна происхождения / Country of origin', sup.country || 'Казахстан']
    ] }
  ];
}
const signLine = s => {
  const sup = s.companies.supplier;
  const who = String(sup.rep || '').split(',')[0].trim();
  return { type: 'p', ru: `Директор ${sup.name} ______________ ${shortName(who)}`, en: `Director of ${sup.name} ______________ ${shortName(who)}` };
};
const dmy = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };
/* «Ержанов Самат» → «Ержанов С.», «Ахметов А.К., директор» → «Ахметов А.К.» */
const shortName = rep => {
  const n = String(rep || '').split(',')[0].trim(); const p = n.split(/\s+/);
  if (p.length < 2 || /\./.test(p[1])) return n;
  return p[0] + ' ' + p.slice(1).map(x => x[0] + '.').join('');
};
/* Условия поставки с названным пунктом: для E и F терминов это пункт продавца, для C и D пункт назначения. */
const termsPlace = (s, c) => {
  const sup = s.companies.supplier, inc = s.deal.incoterms || '';
  const seller = sup.city ? `г. ${sup.city}${sup.country ? ', ' + sup.country : ''}` : (sup.address || '');
  return `${inc} - ${/^[EF]/.test(inc) ? seller : (c ? c.place_delivery : s.deal.delivery_place)}`;
};
const fmtQty = v => (Number(v) || 0).toLocaleString('ru-RU', { maximumFractionDigits: 3 });

function commercialInvoiceBlocks(s, cmrId) {
  const c = s.cmrs.find(x => x.id === cmrId);
  const cur = s.deal.currency;
  const total = round2(c.goods.reduce((a, g) => a + round2(g.qty * g.price), 0));
  const words = DE.amountInWords(total, cur);
  return [
    ...shipHead(s, c, 'inv'),
    { type: 'table', rows: [
      ['№', 'Наименование / Description', 'Кол-во / Qty', 'Ед. / Unit', 'Цена / Price', 'Сумма / Amount'],
      ...c.goods.map((g, i) => [String(i + 1), g.name, fmtQty(g.qty), g.unit, money(g.price, ''), money(g.qty * g.price, '')]),
      ['', 'Итого / Total', '', '', '', money(total, cur)]
    ] },
    { type: 'p', ru: `Всего наименований: ${String(c.goods.length).padStart(2, '0')}. Всего к оплате: ${money(total, cur)} (${words.ru}). В том числе НДС: 0,00.`,
      en: `Items: ${c.goods.length}. Total due: ${money(total, cur)} (${words.en}). VAT included: 0.00.` },
    signLine(s)
  ];
}

function packingListBlocks(s, cmrId) {
  const c = s.cmrs.find(x => x.id === cmrId);
  const pl = c.packing || packingLines(c.goods, null);
  const sum = k => pl.reduce((a, l) => a + (Number(l[k]) || 0), 0);
  return [
    ...shipHead(s, c, 'pl'),
    { type: 'table', rows: [
      ['№', 'Наименование / Description', 'Ед. / Unit', 'Кол-во / Qty', 'Мест, коробов / Boxes', 'Нетто, кг / Net, kg', 'Брутто, кг / Gross, kg', 'Объём, м³ / Volume, m³'],
      ...c.goods.map((g, i) => [String(i + 1), g.name, g.unit, fmtQty(g.qty), fmtQty(pl[i].boxes), fmtQty(pl[i].net), fmtQty(pl[i].gross), fmtQty(pl[i].m3)]),
      ['', 'Итого / Total', '', '', fmtQty(sum('boxes')), fmtQty(round2(sum('net'))), fmtQty(round2(sum('gross'))), fmtQty(round2(sum('m3')))]
    ] },
    signLine(s)
  ];
}

/* Значения для своих шаблонов Word ({{метки}}, см. template-fill.js). Один набор на все
 * документы сделки; строки таблиц идут списком items. */
function templateValues(s, kind, id) {
  const sup = s.companies.supplier, buy = s.companies.buyer, d = s.deal, cur = d.currency;
  const v = {
    contract_number: s.contract.number, contract_reg_number: s.contract.reg_number || '', contract_date: DE.formatDate(day(d.created_at), 'ru'),
    currency: cur, incoterms: d.incoterms, delivery_place: d.delivery_place,
    frame_limit: money(d.frame_limit, cur),
    supplier_name: sup.name, supplier_bin: String(sup.reg || '').replace(/^(БИН|BIN)\s*/i, ''), supplier_address: sup.address, supplier_country: sup.country,
    supplier_rep: sup.rep, supplier_director: String(sup.rep || '').split(',')[0].trim(), supplier_director_short: shortName(sup.rep), supplier_bank: sup.bank, supplier_iban: sup.iban, supplier_swift: sup.swift, supplier_email: sup.email || '',
    buyer_name: buy.name, buyer_reg: buy.reg, buyer_address: buy.address, buyer_country: buy.country,
    buyer_rep: buy.rep, buyer_director: String(buy.rep || '').split(',')[0].trim(), buyer_director_short: shortName(buy.rep),
    buyer_basis: buy.basis || 'Устава', contract_date_short: dmy(d.created_at), origin: sup.country || 'Казахстан', buyer_bank: buy.bank, buyer_iban: buy.iban, buyer_swift: buy.swift, buyer_email: buy.email || '',
    items: []
  };
  let sp = null, c = null;
  if (kind === 'spec') sp = s.specs.find(x => x.id === id);
  if (kind === 'invoice' || kind === 'packing') { c = s.cmrs.find(x => x.id === id); sp = c && s.specs.find(x => x.id === c.spec_id); }
  if (sp) {
    const total = specTotal(sp);
    const preset = DR.payment_presets.find(p => p.id === d.payment_preset) || DR.payment_presets[0];
    Object.assign(v, {
      spec_number: String(sp.number), spec_date: DE.formatDate(sp.date, 'ru'), spec_date_short: dmy(sp.date), delivery_date_short: dmy(sp.delivery_date),
      hs_codes: [...new Set(sp.items.map(it => it.hs).filter(Boolean))].join(', '),
      packaging: sp.packaging || '', units: [...new Set(sp.items.map(it => it.unit))].join(' / '),
      quantity: [...new Set(sp.items.map(it => it.unit))].map(u => `${fmtQty(sp.items.filter(it => it.unit === u).reduce((a, it) => a + it.qty, 0))} ${u}`).join('; '),
      total: money(total, ''), total_words: DE.amountInWords(total, cur).ru,
      delivery_terms: termsPlace(s, c), delivery_date: DE.formatDate(sp.delivery_date, 'ru'),
      payment_terms: preset.label, other_terms: sp.other_terms || ''
    });
    const pl = c ? (c.packing || packingLines(sp.items, null)) : packingLines(sp.items, null);
    v.items = sp.items.map((it, i) => ({ n: String(i + 1), name: it.name, hs: it.hs, unit: it.unit, qty: fmtQty(it.qty),
      price: money(it.price, ''), amount: money(it.qty * it.price, ''),
      boxes: fmtQty(pl[i].boxes), net: fmtQty(pl[i].net), gross: fmtQty(pl[i].gross), m3: fmtQty(pl[i].m3) }));
    const sum = k => pl.reduce((a, l) => a + (Number(l[k]) || 0), 0);
    Object.assign(v, { items_count: String(sp.items.length).padStart(2, '0'), total_boxes: fmtQty(sum('boxes')),
      total_net: fmtQty(round2(sum('net'))), total_gross: fmtQty(round2(sum('gross'))), total_m3: fmtQty(round2(sum('m3'))) });
  }
  if (c) Object.assign(v, { ship_no: c.ship_no, ship_date: DE.formatDate(c.date, 'ru'), ship_date_short: dmy(c.date), truck: c.vehicle, trailer: c.trailer || '',
    from: [sup.city, sup.country].filter(Boolean).join(', ') || sup.address, to: c.place_delivery });
  return v;
}

const DEAL = {
  DealError, ACTORS, SCHEDULES, PAYMENT_STATUS_RU, SPEC_STATUS_RU, CONTRACT_STATUS_RU, CMR_STATUS_RU,
  createDeal, contractFields, contractTerms, contractClauses, contractChanges, editedIn, updateContract, approveContract, setContractReg, needsContractReg, regParty,
  createSpec, updateSpec, approveSpec,
  markPaymentSent, confirmPayment, confirmPaymentFromBank, issueCMR, confirmDelivery,
  shipmentBlockers, summary, nextActions, specTotal,
  specBlocks, invoiceBlocks, cmrBlocks, commercialInvoiceBlocks, packingListBlocks, packingLines, templateValues
};
if (typeof module !== 'undefined' && module.exports) module.exports = DEAL;
if (typeof globalThis !== 'undefined') globalThis.DEAL = DEAL;
})();
