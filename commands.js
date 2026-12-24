/* TWH — все команды рабочего пространства в одном месте: кто может, что принимаем, что запускаем.
 *
 * Сервер (api/command.js) выполняет команду над полным пространством и решает всё: компания и роль
 * берутся из сессии, время серверное. Страница запускает ту же команду над своей копией, чтобы
 * экран менялся сразу, а потом берёт ответ сервера.
 *
 * view() решает, что компания вообще получает: чужие реквизиты, запросы, предложения, сделки,
 * выписки, проверки и внутренняя переписка из ответа сервера убираются. */
(function () {
/* eslint-disable no-undef */
const CD = (typeof DEAL !== 'undefined') ? DEAL : require('./deal-engine.js');
const CM = (typeof MARKET !== 'undefined') ? MARKET : require('./rfq-engine.js');
const CB = (typeof BANK !== 'undefined') ? BANK : require('./bank-alatau.js');
const CT = (typeof TEAM !== 'undefined') ? TEAM : require('./team-engine.js');
const CR = (typeof RULES !== 'undefined') ? RULES : require('./rules.js').RULES;

const fail = msg => { throw new CD.DealError(msg); };
const clone = o => JSON.parse(JSON.stringify(o));

/* ---------- проверка входа: наружу торчит только то, что перечислено ---------- */
const str = (v, max) => (v == null || typeof v === 'object' ? '' : String(v)).slice(0, max || 300);
const numOr = v => (v === '' || v == null || typeof v === 'object' || !isFinite(Number(v)) ? '' : Number(v));
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max || 50) : []);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const date = v => {
  const s = str(v, 10);
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) fail('Дата указана неверно.');
  return s;
};
const oneOf = (v, allowed, def) => { const s = str(v, 40) || def; if (!allowed.includes(s)) fail('Неизвестное значение: ' + s); return s; };

/* Правка договора: только известные поля, у пунктов только номер и два текста. Смысл проверяет движок. */
const words = v => ({ ru: str(obj(v).ru, 3001), en: str(obj(v).en, 3001) });
function patchOf(v) {
  const p = obj(v), out = {};
  ['payment_preset', 'incoterms', 'delivery_place', 'delivery_date', 'law', 'arbitration', 'seat'].forEach(k => { if (p[k] !== undefined) out[k] = str(p[k], 301); });
  if (p.min_remaining_pct !== undefined) out.min_remaining_pct = numOr(p.min_remaining_pct);
  if (p.clauses !== undefined) out.clauses = Object.fromEntries(Object.entries(obj(p.clauses)).filter(([k]) => /^\d{1,2}\.\d{1,2}$/.test(k)).slice(0, 80).map(([k, x]) => [k, words(x)]));
  if (p.extra !== undefined) out.extra = list(p.extra, 11).map(words);
  return out;
}

/* ---------- роли людей в компании ----------
 * admin: всё и команда. coordinator: ведёт сделки. lawyer: читает, проверяет документы, предлагает
 * свой текст договора (уходит координатору, не второй стороне), пишет. */
const MEMBER_ROLES = ['admin', 'coordinator', 'lawyer'];
const DO = ['admin', 'coordinator'], LAW = ['admin', 'lawyer'], ALL = MEMBER_ROLES;
const deal = fn => (w, c, a, now) => CM.dealCmd(w, c.company_id, (s, role) => fn(s, role, a, now));

const productArgs = a => ({ name: str(a.name), description: str(a.description, 1000), hs: str(a.hs, 20), price: numOr(a.price), currency: oneOf(a.currency, ['USD', 'EUR', 'KZT'], 'USD'), unit: str(a.unit, 20), moq: numOr(a.moq),
  shelf_life_months: numOr(a.shelf_life_months), shelf_life_days: numOr(a.shelf_life_days), per_pallet: numOr(a.per_pallet),
  pack: Object.fromEntries(['per_box', 'net_box', 'gross_box', 'm3_box'].map(k => [k, numOr(obj(a.pack)[k])])) });

const COMMANDS = {
  addProduct: { roles: DO, args: productArgs, run: (w, c, a, now) => CM.addProduct(w, c.company_id, a, now) },
  // на один больше предела: лишнее движок отклонит, а не отрежет молча
  importProducts: { roles: DO, args: a => ({ items: list(a.items, 301).map(obj).map(productArgs) }), run: (w, c, a, now) => CM.importProducts(w, c.company_id, a, now) },
  removeProduct: { roles: DO, args: a => ({ product_id: str(a.product_id, 40) }), run: (w, c, a, now) => CM.removeProduct(w, c.company_id, a.product_id, now) },
  createRFQ: { roles: DO,
    args: a => ({ lines: list(a.lines).map(obj).map(l => ({ hs: str(l.hs, 20), name: str(l.name), unit: str(l.unit, 20), qty: numOr(l.qty), target_price: numOr(l.target_price), specification: str(l.specification, 1000), from_product: str(l.from_product, 40) || null })),
      route: str(a.route, 20), delivery_place: str(a.delivery_place), incoterms: str(a.incoterms, 10),
      currency: oneOf(a.currency, ['USD', 'EUR', 'KZT'], 'USD'), payment_preset: oneOf(a.payment_preset, CR.payment_presets.map(p => p.id), '30_70'),
      delivery_date: date(a.delivery_date), offer_deadline: date(a.offer_deadline),
      compliance: list(a.compliance).map(x => str(x, 40)).filter(x => CM.COMPLIANCE.some(k => k.id === x)) }),
    run: (w, c, a, now) => CM.createRFQ(w, c.company_id, a, now) },
  sendRFQ: { roles: DO, args: a => ({ rfq_id: str(a.rfq_id, 40), supplier_ids: list(a.supplier_ids).map(x => str(x, 40)) }), run: (w, c, a, now) => CM.sendRFQ(w, c.company_id, a.rfq_id, a.supplier_ids, now) },
  closeRFQ: { roles: DO, args: a => ({ rfq_id: str(a.rfq_id, 40) }), run: (w, c, a, now) => CM.closeRFQ(w, c.company_id, a.rfq_id, now) },
  declineRFQ: { roles: DO, args: a => ({ rfq_id: str(a.rfq_id, 40), reason: str(a.reason, 1000) }), run: (w, c, a, now) => CM.declineRFQ(w, c.company_id, a.rfq_id, a.reason, now) },
  submitOffer: { roles: DO,
    args: a => ({ rfq_id: str(a.rfq_id, 40), product_ids: list(a.product_ids).map(x => str(x, 40)), prices: list(a.prices).map(numOr), lead_time_days: numOr(a.lead_time_days), valid_until: date(a.valid_until), note: str(a.note, 1000) }),
    run: (w, c, a, now) => CM.submitOffer(w, c.company_id, a.rfq_id, a, now) },
  rejectOffer: { roles: DO, args: a => ({ offer_id: str(a.offer_id, 40) }), run: (w, c, a, now) => CM.rejectOffer(w, c.company_id, a.offer_id, now) },
  acceptOffer: { roles: DO, args: a => ({ offer_id: str(a.offer_id, 40) }), run: (w, c, a, now) => CM.acceptOffer(w, c.company_id, a.offer_id, now) },
  /* version обязательна: согласовать можно только ту версию, которую показала страница */
  approveContract: { roles: DO, args: a => ({ version: numOr(a.version) }), run: (w, c, a, now) => { CT.ensureReviewed(w, c.company_id, 'contract', ''); return CM.approveContract(w, c.company_id, now, a.version); } },
  updateContract: { roles: DO, args: a => ({ base_version: numOr(a.base_version), note: str(a.note, 1001), patch: patchOf(a.patch) }),
    run: (w, c, a, now) => CM.dealCmd(w, c.company_id, (s, role) => {
      const out = CD.updateContract(s, role, a.patch, now, { base_version: a.base_version, note: a.note, by: c.user && c.user.name });
      return out === s ? fail('В договоре ничего не изменилось.') : out;
    }) },
  setContractReg: { roles: DO, args: a => ({ number: str(a.number, 80) }), run: deal((s, role, a, now) => CD.setContractReg(s, role, a.number, now)) },
  approveSpec: { roles: DO, args: a => ({ spec_id: str(a.spec_id, 40) }),
    run: (w, c, a, now) => { CT.ensureReviewed(w, c.company_id, 'spec', a.spec_id); return CM.dealCmd(w, c.company_id, (s, role) => CD.approveSpec(s, role, a.spec_id, now)); } },
  markPaymentSent: { roles: DO, args: a => ({ payment_id: str(a.payment_id, 40), bank_reference: str(a.bank_reference, 100) }), run: deal((s, role, a, now) => CD.markPaymentSent(s, role, a.payment_id, { bank_reference: a.bank_reference }, now)) },
  confirmPayment: { roles: DO, args: a => ({ payment_id: str(a.payment_id, 40) }), run: deal((s, role, a, now) => CD.confirmPayment(s, role, a.payment_id, now)) },
  issueCMR: { roles: DO,
    args: a => ({ spec_id: str(a.spec_id, 40), vehicle: str(a.vehicle, 40), trailer: str(a.trailer, 40), packing: list(a.packing).map(obj).map(l => ({ boxes: numOr(l.boxes), net: numOr(l.net), gross: numOr(l.gross), m3: numOr(l.m3) })) }),
    run: deal((s, role, a, now) => CD.issueCMR(s, role, a.spec_id, { vehicle: a.vehicle, trailer: a.trailer, packing: a.packing }, now)) },
  confirmDelivery: { roles: DO, args: a => ({ cmr_id: str(a.cmr_id, 40) }), run: deal((s, role, a, now) => CD.confirmDelivery(s, role, a.cmr_id, now)) },
  connectBank: { roles: DO, args: a => ({ bank: str(a.bank, 20), iban: str(a.iban, 40), mode: 'sandbox' }), run: (w, c, a, now) => CM.connectBank(w, c.company_id, a, now) },
  disconnectBank: { roles: DO, args: () => ({}), run: (w, c, a, now) => CM.disconnectBank(w, c.company_id, now) },
  /* Выписку берёт сама команда, из браузера она не принимается: иначе оплату можно подделать. */
  bankSync: { roles: DO, args: () => ({}),
    run: (w, c, a, now) => {
      const link = (w.bank_links || {})[c.company_id] || fail('Сначала подключите банк.');
      if (!w.deal) fail('Сделки ещё нет, сверять нечего.');
      if (CM.dealRole(w, c.company_id) !== 'supplier') fail('Выписку сверяет поставщик: деньги приходят на его счёт.');
      const wait = CB.syncWait(((w.bank_statements || {})[c.company_id] || {}).fetched_at, now);
      if (wait) fail(`Банк просит запрашивать выписку не чаще раза в минуту. Повторите через ${wait} с.`);
      const stmt = CB.sandboxStatement(w.deal, { supplier: CM.company(w, w.deal.parties.supplier_id), buyer: CM.company(w, w.deal.parties.buyer_id) }, link, now);
      return CM.bankSync(w, c.company_id, stmt, now);
    } },
  requestReview: { roles: DO, args: a => ({ kind: oneOf(a.kind, ['contract', 'spec'], 'contract'), id: str(a.id, 40), comment: str(a.comment, 2001) }), run: (w, c, a, now) => CT.requestReview(w, c.company_id, c.user, a, now) },
  cancelReview: { roles: DO, args: a => ({ review_id: str(a.review_id, 40) }), run: (w, c, a, now) => CT.cancelReview(w, c.company_id, c.user, a, now) },
  decideReview: { roles: LAW, args: a => ({ review_id: str(a.review_id, 40), ok: a.ok === true, note: str(a.note, 2001), patch: a.patch ? patchOf(a.patch) : null }), run: (w, c, a, now) => CT.decideReview(w, c.company_id, c.user, a, now) },
  postMessage: { roles: ALL, args: a => ({ channel: oneOf(a.channel, ['deal', 'team'], 'deal'), text: str(a.text, 2001) }), run: (w, c, a, now) => CT.postMessage(w, c.company_id, c.user, a, now) },
  nudge: { roles: DO, args: () => ({}), run: (w, c, a, now) => CT.nudge(w, c.company_id, c.user, a, now) }
};
const has = name => Object.prototype.hasOwnProperty.call(COMMANDS, name);
const allowed = (memberRole, name) => has(name) && COMMANDS[name].roles.includes(memberRole);

/* ctx: { company_id, member_role, user: { id, name } } */
function run(w, ctx, name, args, now) {
  if (!has(name)) fail('Неизвестная команда.');
  if (!allowed(ctx.member_role, name)) fail('У вашей роли нет прав на это действие.');
  if (!CM.company(w, ctx.company_id)) fail('Сначала выберите или зарегистрируйте компанию.');
  const out = COMMANDS[name].run(w, ctx, COMMANDS[name].args(obj(args)), now);
  if (out === w) return w;
  // Кто именно нажал: имя человека рядом с компанией в хронологии.
  const by = str(ctx.user && ctx.user.name, 120);
  if (by) {
    const mark = (list, from) => list.slice(from).forEach(e => { if (!['system', 'bank'].includes(e.actor)) e.by = by; });
    mark(out.events, w.events.length);
    if (out.deal) mark(out.deal.events, w.deal ? w.deal.events.length : 0);
  }
  return out;
}

/* ---------- что видит компания ---------- */
const PUBLIC_COMPANY = ['id', 'role', 'name', 'country', 'city', 'reg', 'registered_at', 'certs', 'export_to', 'lead_time_days'];
function view(full, companyId) {
  const w = clone(full);
  delete w.cmds;                                   // служебный список обработанных команд
  const role = CM.dealRole(w, companyId);
  const parties = role ? [w.deal.parties.supplier_id, w.deal.parties.buyer_id] : [companyId];
  // отдельное пространство: приглашённая компания видит себя и владельца, но не других приглашённых
  const seen = id => !w.private || companyId === w.private.owner_id || id === w.private.owner_id || id === companyId;
  w.companies = w.companies.filter(c => seen(c.id));
  w.catalog = w.catalog.filter(p => seen(p.supplier_id));
  w.companies = w.companies.map(c => parties.includes(c.id) || c.id === companyId ? c :
    Object.assign({ address: '', rep: '', basis: '', bank: '', iban: '', swift: '', email: '' }, Object.fromEntries(PUBLIC_COMPANY.filter(k => k in c).map(k => [k, c[k]]))));

  w.rfqs = w.rfqs.filter(r => r.buyer_id === companyId || r.recipients.some(x => x.supplier_id === companyId)).map(r => r.buyer_id === companyId ? r :
    Object.assign(r, { recipients: r.recipients.filter(x => x.supplier_id === companyId), matches: r.matches.filter(x => x.supplier_id === companyId) }));
  const mineRfq = new Map(w.rfqs.map(r => [r.id, r]));
  w.offers = w.offers.filter(o => o.supplier_id === companyId || (mineRfq.get(o.rfq_id) || {}).buyer_id === companyId);

  if (w.deal && !role) { w.deal = null; w.deal_busy = true; }

  const links = w.bank_links || {}, st = w.bank_statements || {};
  w.bank_links = {}; w.bank_statements = {};
  // второй стороне видно только то, что оплату подтвердит выписка, и счёт, который и так в договоре
  parties.forEach(id => { if (links[id]) w.bank_links[id] = id === companyId ? links[id] : { bank: links[id].bank, iban: links[id].iban }; });
  if (st[companyId]) w.bank_statements[companyId] = st[companyId];

  w.reviews = (w.reviews || []).filter(r => r.company_id === companyId);
  w.messages = (w.messages || []).filter(m => (m.channel === 'deal' ? !!role : m.company_id === companyId));

  const rfqByRef = new Map(w.rfqs.map(r => [r.ref, r])), offerRefs = new Set(w.offers.map(o => o.ref));
  w.events = w.events.filter(e => {
    if (e.actor === companyId) return true;
    if (['WORKSPACE_CREATED', 'COMPANY_REGISTERED', 'PRODUCT_PUBLISHED', 'PRICE_LIST_LOADED', 'PRODUCT_REMOVED'].includes(e.type)) return e.actor === 'system' || seen(e.actor);
    if (e.type === 'BANK_STATEMENT') return role === 'supplier';
    if (offerRefs.has(e.ref)) return true;
    const r = rfqByRef.get(e.ref);
    if (!r) return false;
    return r.buyer_id === companyId || (e.actor === r.buyer_id && ['RFQ_SENT', 'RFQ_CLOSED'].includes(e.type));
  }).map(e => {
    // в журнале покупателя перечислены все получатели запроса: поставщику имена конкурентов не нужны
    const r = rfqByRef.get(e.ref);
    if (e.type === 'RFQ_SENT' && r && r.buyer_id !== companyId) e.text = `${r.ref} отправлен вам. Предложения до ${r.offer_deadline}`;
    return e;
  });
  return w;
}

const CMD = { MEMBER_ROLES, COMMANDS, has, allowed, run, view };
if (typeof module !== 'undefined' && module.exports) module.exports = CMD;
if (typeof globalThis !== 'undefined') globalThis.CMD = CMD;
})();
