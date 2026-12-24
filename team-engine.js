/* TWH — команда компании: проверка юристом, переписка по сделке, сроки и напоминания. Без DOM.
 *
 * Зачем (звонок с заводом 08.12.2026): координатор ведёт сделки, юрист смотрит договор только
 * когда его просят, а просрочки и ожидание второй стороны должны быть видны сами.
 *
 *  - w.reviews: проверка внутри одной компании, вторая сторона её не видит. Пока проверка
 *    текущей версии открыта или юрист просит правки, компания не может согласовать документ.
 *  - w.messages: канал 'deal' видят обе стороны сделки, канал 'team' только своя компания.
 *  - Напоминание второй стороне: сообщение в канале сделки, не чаще раза в сутки по одному шагу.
 *
 * Писем система не отправляет. */
(function () {
/* eslint-disable no-undef */
const TD = (typeof DEAL !== 'undefined') ? DEAL : require('./deal-engine.js');
const TM = (typeof MARKET !== 'undefined') ? MARKET : require('./rfq-engine.js');

const fail = msg => { throw new TD.DealError(msg); };
const clone = o => JSON.parse(JSON.stringify(o));
const MAX_TEXT = 2000, MAX_MESSAGES = 1000;
const DAY = 864e5;
const day = iso => String(iso || '').slice(0, 10);
const plus = (iso, d) => new Date(Date.parse(iso) + d * DAY).toISOString().slice(0, 10);
const REVIEW_STATUS_RU = { REQUESTED: 'Ждёт юриста', APPROVED: 'Юрист согласовал', CHANGES: 'Юрист просит правки', CANCELLED: 'Запрос снят' };

function log(w, actor, type, ref, text, now) {
  w.seq.evt += 1;
  w.events.push({ id: 'm' + w.seq.evt, at: now, actor, type, ref, text });
}
const who = u => ({ id: (u && u.id) || '', name: String((u && u.name) || '').slice(0, 120) });

/* ---------- проверка юристом ---------- */
/* Документ, который можно проверить: { ref, version, open }. open: ещё не согласован обеими сторонами. */
function docOf(w, kind, id) {
  const d = w.deal;
  if (!d) return null;
  if (kind === 'contract') return { ref: d.contract.number, version: d.contract.version, open: d.contract.status !== 'AGREED' };
  if (kind === 'spec') { const sp = d.specs.find(x => x.id === id); return sp ? { ref: 'Спецификация №' + sp.number, version: sp.version, open: sp.status === 'IN_REVIEW' } : null; }
  return null;
}
/* Последняя проверка текущей версии документа в этой компании. */
function reviewOf(w, companyId, kind, id) {
  const doc = docOf(w, kind, id);
  if (!doc) return null;
  return (w.reviews || []).filter(r => r.company_id === companyId && r.kind === kind && (r.doc_id || '') === (id || '') &&
    r.version === doc.version && r.status !== 'CANCELLED').pop() || null;
}
function requestReview(state, companyId, user, args, now) {
  if (!TM.dealRole(state, companyId)) fail('Ваша компания не участвует в этой сделке.');
  const kind = args.kind, id = kind === 'spec' ? args.id : '';
  const doc = docOf(state, kind, id) || fail('Документ не найден.');
  if (!doc.open) fail('Документ уже согласован, проверять нечего.');
  const cur = reviewOf(state, companyId, kind, id);
  if (cur && cur.status === 'REQUESTED') fail('Юрист уже проверяет эту версию.');
  const w = clone(state);
  w.reviews = w.reviews || [];
  w.seq.rev = (w.seq.rev || 0) + 1;
  w.reviews.push({ id: 'rev' + w.seq.rev, company_id: companyId, kind, doc_id: id, ref: doc.ref, version: doc.version,
    status: 'REQUESTED', requested_by: who(user), requested_at: now, comment: text(args.comment, true), decided_by: null, decided_at: null, note: '' });
  log(w, companyId, 'REVIEW_REQUESTED', doc.ref, `${doc.ref}: версия ${doc.version} отправлена юристу на проверку`, now);
  return w;
}
function openReview(w, companyId, reviewId) {
  const r = (w.reviews || []).find(x => x.id === reviewId && x.company_id === companyId) || fail('Проверка не найдена.');
  const doc = docOf(w, r.kind, r.doc_id);
  if (!doc || !doc.open || doc.version !== r.version) fail('Документ уже изменился или согласован. Запросите проверку заново.');
  return r;
}
function decideReview(state, companyId, user, args, now) {
  const w = clone(state);
  const r = openReview(w, companyId, args.review_id);
  if (r.status !== 'REQUESTED') fail('Эта проверка уже завершена.');
  const note = text(args.note, true);
  // Юрист может сразу предложить текст: координатор откроет его в редакторе договора и отправит второй стороне.
  if (!args.ok && args.patch && r.kind === 'contract') {
    const changes = TD.contractChanges(w.deal, args.patch, now);
    if (changes.length) { r.patch = args.patch; r.changes = changes; }
  }
  if (!args.ok && !note && !r.changes) fail('Напишите, что нужно исправить.');
  r.status = args.ok ? 'APPROVED' : 'CHANGES';
  r.note = note; r.decided_by = who(user); r.decided_at = now;
  log(w, companyId, args.ok ? 'REVIEW_APPROVED' : 'REVIEW_CHANGES', r.ref,
    args.ok ? `Юрист согласовал ${r.ref}, версия ${r.version}` : `Юрист просит правки в ${r.ref}${note ? ': ' + note : ''}`, now);
  return w;
}
function cancelReview(state, companyId, user, args, now) {
  const w = clone(state);
  const r = openReview(w, companyId, args.review_id);
  if (!['REQUESTED', 'CHANGES'].includes(r.status)) fail('Эта проверка уже завершена.');
  r.status = 'CANCELLED';
  log(w, companyId, 'REVIEW_CANCELLED', r.ref, `Запрос на проверку ${r.ref} снят`, now);
  return w;
}
/* Последний ответ юриста по прежней версии: он на новую не распространяется. */
function olderReview(w, companyId, kind, id) {
  const doc = docOf(w, kind, id);
  return (doc && (w.reviews || []).filter(r => r.company_id === companyId && r.kind === kind && (r.doc_id || '') === (id || '') &&
    r.version < doc.version && r.decided_at).pop()) || null;
}
/* Перед согласованием документа своей стороной. */
function ensureReviewed(w, companyId, kind, id) {
  const r = reviewOf(w, companyId, kind, id);
  if (r && r.status === 'REQUESTED') fail('Документ на проверке у юриста. Дождитесь ответа или снимите запрос.');
  if (r && r.status === 'CHANGES') fail('Юрист просит правки. Запросите новую проверку или снимите запрос.');
}

/* ---------- переписка ---------- */
function text(v, optional) {
  const s = String(v == null ? '' : v).trim();
  if (!s && !optional) fail('Напишите сообщение.');
  if (s.length > MAX_TEXT) fail('Сообщение длиннее 2000 символов.');
  return s;
}
function pushMessage(w, m) {
  w.messages = w.messages || [];
  w.seq.msg = (w.seq.msg || 0) + 1;
  w.messages.push(Object.assign({ id: 'msg' + w.seq.msg, n: w.seq.msg }, m));
  if (w.messages.length > MAX_MESSAGES) w.messages = w.messages.slice(-MAX_MESSAGES);
}
function postMessage(state, companyId, user, args, now) {
  const channel = args.channel === 'team' ? 'team' : 'deal';
  if (!TM.company(state, companyId)) fail('Сначала выберите компанию.');
  if (channel === 'deal' && !TM.dealRole(state, companyId)) fail('Переписка со второй стороной откроется, когда появится сделка.');
  const body = text(args.text);
  const w = clone(state);
  pushMessage(w, { at: now, company_id: companyId, by: who(user), channel, text: body });
  return w;
}
const messages = (w, companyId, channel) => (w.messages || []).filter(m => m.channel === channel && (channel === 'deal' || m.company_id === companyId));

/* ---------- сроки ---------- */
/* Срок действия из «Ваш ход», дата YYYY-MM-DD или ''. Где в сделке срока нет, берём разумное
   ожидание: 3 дня на согласование, 2 дня на подтверждение оплаты, 1 день юристу. */
function dueOf(w, a) {
  const d = w.deal;
  if (a.kind === 'goto_rfq') { const r = w.rfqs.find(x => x.id === a.id); return r ? r.offer_deadline : ''; }
  if (a.kind === 'review') { const r = (w.reviews || []).find(x => x.id === a.id); return r ? plus(r.requested_at, 1) : ''; }
  if (!d) return '';
  if (a.kind === 'pay') return (d.payments.find(p => p.id === a.id) || {}).due_at || '';
  if (a.kind === 'confirm_payment' || a.kind === 'bank_sync') {
    const p = a.id ? d.payments.find(x => x.id === a.id) : d.payments.find(x => x.status === 'PAID_UNCONFIRMED');
    return p && p.status === 'PAID_UNCONFIRMED' && p.initiated_at ? plus(p.initiated_at, 2) : '';
  }
  if (a.kind === 'ship') return (d.specs.find(x => x.id === a.id) || {}).delivery_date || '';
  if (a.kind === 'deliver') { const c = d.cmrs.find(x => x.id === a.id), sp = c && d.specs.find(x => x.id === c.spec_id); return sp ? sp.delivery_date : ''; }
  if (a.kind === 'approve_contract') return plus(d.contract.version_at || d.deal.created_at, 3);
  if (a.kind === 'approve_spec') { const sp = d.specs.find(x => x.id === a.id); return sp ? plus(sp.date, 3) : ''; }
  return '';
}
/* Сколько дней осталось: отрицательное число значит просрочку. null, если срока нет. */
function daysLeft(w, a, now) {
  const due = dueOf(w, a);
  return due ? Math.round((Date.parse(due) - Date.parse(day(now))) / DAY) : null;
}

/* ---------- напоминание второй стороне ---------- */
function partnerOf(w, companyId) {
  const role = TM.dealRole(w, companyId);
  return !role ? null : w.deal.parties[(role === 'supplier' ? 'buyer' : 'supplier') + '_id'];
}
/* Шаг, которого ждём от второй стороны (подключение банка не её обязанность перед нами). */
function partnerStep(w, companyId) {
  const p = partnerOf(w, companyId);
  if (!p) return null;
  const a = TM.nextActions(w, p).find(x => !['wait', 'bank_connect'].includes(x.kind));
  return a ? { company_id: p, action: a } : null;
}
function lastNudge(w, companyId, a) {
  return (w.messages || []).filter(m => m.company_id === companyId && m.step && m.step.kind === a.kind && (m.step.id || '') === (a.id || '')).pop() || null;
}
const canNudge = (w, companyId, a, now) => { const m = lastNudge(w, companyId, a); return !m || Date.parse(now) - Date.parse(m.at) >= DAY; };
function nudge(state, companyId, user, args, now) {
  if (!TM.dealRole(state, companyId)) fail('Ваша компания не участвует в этой сделке.');
  const s = partnerStep(state, companyId) || fail('От второй стороны сейчас ничего не требуется.');
  if (!canNudge(state, companyId, s.action, now)) fail('Вы уже напоминали об этом шаге за последние сутки.');
  const w = clone(state);
  pushMessage(w, { at: now, company_id: companyId, by: who(user), channel: 'deal', text: 'Напоминание: ' + s.action.text,
    step: { kind: s.action.kind, id: s.action.id || '' } });
  return w;
}

/* ---------- «Ваш ход» с учётом роли человека ---------- */
function nextActions(w, companyId, memberRole) {
  const lawyer = memberRole === 'lawyer';
  const base = lawyer ? [] : TM.nextActions(w, companyId);
  const out = [];
  if (memberRole !== 'coordinator') (w.reviews || []).filter(r => r.company_id === companyId && r.status === 'REQUESTED').forEach(r => {
    const cur = reviewOf(w, companyId, r.kind, r.doc_id), doc = docOf(w, r.kind, r.doc_id);
    if (cur && cur.id === r.id && doc.open) out.push({ kind: 'review', id: r.id, text: `Проверьте ${r.ref}, версия ${r.version}` });
  });
  base.forEach(a => {
    const kind = a.kind === 'approve_contract' ? 'contract' : a.kind === 'approve_spec' ? 'spec' : '';
    const r = kind ? reviewOf(w, companyId, kind, kind === 'spec' ? a.id : '') : null;
    if (r && r.status === 'REQUESTED') { if (!out.some(x => x.kind === 'review' && x.id === r.id)) out.push({ kind: 'wait', text: 'Документ на проверке у юриста.' }); }
    else if (r && r.status === 'CHANGES') out.push({ kind: 'review_changes', id: r.id, text: `Юрист просит правки в ${r.ref}${r.note ? ': ' + r.note : ''}` });
    else out.push(a);
  });
  if (lawyer && !out.length) out.push({ kind: 'wait', text: 'Документов на проверку нет.' });
  return out;
}

const TEAM = { REVIEW_STATUS_RU, docOf, reviewOf, olderReview, requestReview, decideReview, cancelReview, ensureReviewed,
  postMessage, messages, dueOf, daysLeft, partnerOf, partnerStep, canNudge, lastNudge, nudge, nextActions };
if (typeof module !== 'undefined' && module.exports) module.exports = TEAM;
if (typeof globalThis !== 'undefined') globalThis.TEAM = TEAM;
})();
