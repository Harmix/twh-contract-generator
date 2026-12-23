/* TWH · сверка оплат по выписке банка поставщика.
 *
 * Формат выписки — Alatau City Bank Business API, метод «Получить выписку по счету v3»
 * (business.alataucitybank.kz/jbapi/specification/specification.html).
 * Подключает сам клиент: в интернет-банкинге раздел Business API → «Подключить» →
 * client_id и client_secret передаются TWH под ответственность клиента: банк это не запрещает,
 * отдельного оформления не нужно (в новой форме договора банка будут оговорки). Договор банка
 * с TWH и Система НПК не нужны.
 * Выписку запрашиваем не чаще раза в минуту: банк будет ограничивать такие запросы.
 * Поступления в выходные сейчас попадают только в выписку следующего дня.
 *
 * В браузерном демо выписка собирается локально (sandboxStatement) в том же формате,
 * что отдаёт банк. В рабочей версии её запрашивает сервер TWH
 * (держать его именно в Казахстане банк не требует), а дальше тот же normalize() → match().
 *
 * Без DOM. Работает в браузере (глобальный BANK) и в Node (module.exports).
 */
(function () {
'use strict';

const BANKS = {
  alatau: {
    id: 'alatau',
    name: 'АО «Alatau City Bank»',
    short: 'Alatau City Bank',
    bic: 'TSESKZKA',
    api: 'Business API, выписка v3',
    docs: 'https://business.alataucitybank.kz/jbapi/specification/specification.html',
    statement_per_min: 1, // просьба банка; общий лимит API — 50 запросов в минуту
    weekend_note: 'Поступления в выходные банк показывает только в выписке следующего дня.'
  }
};

const STATEMENT_INTERVAL_MS = 60 * 1000;

/* Сколько секунд ждать до следующего запроса выписки (0 — можно запрашивать). */
function syncWait(lastIso, nowIso) {
  if (!lastIso) return 0;
  const left = STATEMENT_INTERVAL_MS - (Date.parse(nowIso) - Date.parse(lastIso));
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

const DEMO_RATE_KZT = 500; // условный курс для песочницы, не рыночный
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const day = iso => String(iso || '').slice(0, 10);
const digits = s => String(s || '').replace(/\D/g, '');

/* Имя компании без кавычек и организационно-правовой формы: «ООО «Самарканд»» → «самарканд». */
const FORMS = ['товарищество с ограниченной ответственностью', 'общество с ограниченной ответственностью',
  'акционерное общество', 'тоо', 'ооо', 'ао', 'ип', 'llc', 'llp', 'ltd', 'jsc', 'inc', 'co'];
function nameKey(s) {
  let t = String(s || '').toLowerCase().replace(/[«»"'“”„`.,]/g, ' ').replace(/ё/g, 'е');
  FORMS.forEach(f => { t = t.replace(new RegExp('(^|\\s)' + f + '(?=\\s|$)', 'g'), ' '); });
  return t.replace(/\s+/g, ' ').trim();
}
const sameName = (a, b) => { const x = nameKey(a), y = nameKey(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };
const isKzBin = reg => digits(reg).length === 12;

/* Сырая операция Alatau v3 → единый вид TWH. */
function normalize(statement) {
  const st = statement || {};
  return (st.transactions || []).map(t => ({
    id: t.id,
    account: t.iban || st.iban,
    reference: t.reference,
    direction: t.type === 'CREDIT' ? 'CREDIT' : 'DEBIT',
    date: day(t.operDate || t.executionDate),
    executed_at: t.executionDate || null,
    document_number: t.documentNumber || null,
    amount: round2(t.amount && t.amount.amount),
    currency: (t.amount && t.amount.currency) || 'KZT',
    amount_kzt: t.amountLCY ? round2(t.amountLCY) : null,
    description: t.description || '',
    knp: t.knpCode || null,
    counterparty: {
      name: t.correspondentName || '',
      bin: t.correspondentBin || '',
      account: t.correspondentAccount || '',
      bank_bic: t.correspondentBankBic || '',
      bank_name: t.correspondentBankName || ''
    },
    actual_sender: { name: t.actualSenderName || '', bin: t.actualSenderIinBin || '' }
  }));
}

/* Проверки одной операции против ожидаемого платежа. */
function checkTxn(tx, ctx) {
  const { payment, supplier, buyer, invoice, contractNumber, used } = ctx;
  const senderBins = [tx.counterparty.bin, tx.actual_sender.bin].map(digits).filter(Boolean);
  const senderNames = [tx.counterparty.name, tx.actual_sender.name].filter(Boolean);
  let senderOk, senderNote;
  if (isKzBin(buyer.reg)) {
    senderOk = senderBins.includes(digits(buyer.reg));
    senderNote = senderOk ? `БИН ${digits(buyer.reg)} совпадает` : `БИН отправителя ${senderBins.join(', ') || 'не указан'}, ждём ${digits(buyer.reg)}`;
  } else {
    senderOk = senderNames.some(n => sameName(n, buyer.name));
    senderNote = senderOk ? `«${tx.counterparty.name || tx.actual_sender.name}», иностранный плательщик, сверка по наименованию`
      : `отправитель «${senderNames[0] || '—'}», ждём «${buyer.name}»`;
  }
  const diff = round2(tx.amount - payment.amount);
  const text = (tx.description || '').toLowerCase();
  const refOk = !!(invoice && text.includes(String(invoice.number).toLowerCase())) || !!(contractNumber && text.includes(String(contractNumber).toLowerCase()));
  const notBefore = invoice ? day(invoice.date) : '';
  const checks = [
    { key: 'direction', label: 'Поступление на счёт', ok: tx.direction === 'CREDIT', required: true,
      note: tx.direction === 'CREDIT' ? 'приход' : 'это списание, не поступление' },
    { key: 'account', label: 'Счёт поставщика из договора', ok: tx.account === supplier.iban, required: true,
      note: tx.account === supplier.iban ? supplier.iban : `пришло на ${tx.account}` },
    { key: 'currency', label: 'Валюта', ok: tx.currency === payment.currency, required: true,
      note: `${tx.currency}${tx.currency === payment.currency ? '' : `, по счёту ${payment.currency}`}` },
    { key: 'amount', label: 'Сумма', ok: Math.abs(diff) < 0.01, required: true,
      note: Math.abs(diff) < 0.01 ? `${tx.amount} ${tx.currency}` : (diff < 0 ? `недоплата ${Math.abs(diff)} ${tx.currency}` : `больше на ${diff} ${tx.currency}`) },
    { key: 'sender', label: 'Плательщик — покупатель по сделке', ok: senderOk, required: true, note: senderNote },
    { key: 'date', label: 'Не раньше выставления счёта', ok: !notBefore || tx.date >= notBefore, required: true,
      note: notBefore ? `${tx.date}, счёт от ${notBefore}` : tx.date },
    { key: 'unused', label: 'Операция ещё не засчитана', ok: !used.has(tx.reference), required: true,
      note: used.has(tx.reference) ? 'уже засчитана в другой платёж' : `реф. ${tx.reference}` },
    { key: 'purpose', label: 'Назначение ссылается на счёт или договор', ok: refOk, required: false,
      note: refOk ? `«${tx.description}»` : `«${tx.description || '—'}» — номер счёта не указан, не обязательно` }
  ];
  return { tx, checks, passed: checks.filter(c => c.required && c.ok).length, ok: checks.every(c => !c.required || c.ok), diff };
}

/* Ищет в выписке ровно одну операцию, которая закрывает платёж. */
function match(payment, txns, ctx) {
  const all = txns.map(tx => checkTxn(tx, { ...ctx, payment }));
  const good = all.filter(r => r.ok);
  if (good.length === 1) return { status: 'matched', result: good[0], candidates: good };
  if (good.length > 1) return { status: 'ambiguous', result: null, candidates: good };
  const near = all.filter(r => r.tx.direction === 'CREDIT').sort((a, b) => b.passed - a.passed)[0] || null;
  if (near && near.checks.filter(c => c.required && !c.ok).every(c => c.key === 'amount') && near.diff < 0)
    return { status: 'partial', result: near, candidates: [] };
  return { status: 'none', result: near, candidates: [] };
}

function evidence(bankId, r) {
  const tx = r.tx;
  return {
    bank: BANKS[bankId].short, api: BANKS[bankId].api,
    reference: tx.reference, date: tx.date, amount: tx.amount, currency: tx.currency, amount_kzt: tx.amount_kzt,
    sender: tx.counterparty.name || tx.actual_sender.name, sender_bin: tx.counterparty.bin || tx.actual_sender.bin || '',
    sender_account: tx.counterparty.account, sender_bank_bic: tx.counterparty.bank_bic,
    description: tx.description, knp: tx.knp,
    checks: r.checks.map(c => ({ label: c.label, ok: c.ok, required: c.required, note: c.note }))
  };
}

/* ---------- песочница: выписка в формате Alatau v3 из состояния демо ---------- */
const hash = s => { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 1e9; return String(h).padStart(9, '0'); };
function rawTxn(o) {
  const lcy = o.currency !== 'KZT' ? round2(o.amount * DEMO_RATE_KZT) : 0;
  return {
    id: hash(o.reference + o.date).padEnd(24, '0'), iban: o.iban, reference: o.reference,
    category: 'TRANSFER', type: o.type, operDate: o.date, executionDate: o.date + 'T10:15:00',
    documentNumber: o.doc || null, amount: { amount: String(o.amount), currency: o.currency }, amountLCY: lcy,
    description: o.description, correspondentBankBic: o.bic || '', correspondentBankName: o.bank || '',
    correspondentAccount: o.account || '', correspondentName: o.name, kbeCode: o.kbe || null,
    correspondentBin: o.bin || '', knpCode: o.knp || null, parentReference: null,
    exchangeRate2: lcy ? `Песочница: условный курс ${DEMO_RATE_KZT} KZT за 1 ${o.currency}` : null,
    signHead: null, signBuch: null, actualSenderIinBin: o.bin || '', actualSenderName: o.name
  };
}

/* deal — сделка DEAL, parties — {supplier, buyer} (компании), link — {iban}. */
function sandboxStatement(deal, parties, link, now) {
  const { supplier, buyer } = parties;
  const iban = link.iban;
  const cur = deal.deal.currency;
  const start = day(deal.deal.created_at || (deal.events[0] && deal.events[0].at) || now);
  const tx = [];
  // посторонние поступления: другой клиент завода и платёж на ту же сумму от чужой компании
  tx.push(rawTxn({ iban, type: 'CREDIT', date: start, reference: 'ACB' + hash('noise1').slice(0, 10), currency: 'KZT', amount: 450000,
    name: 'ТОО «Дәмді»', bin: '180340012345', account: 'KZ556010002000777777', bic: 'HSBKKZKX', bank: 'АО «Halyk Bank»',
    description: 'Оплата по счёту №17 за печенье', knp: null, doc: '17' }));
  const first = deal.payments.find(p => !p.release_on);
  if (first) tx.push(rawTxn({ iban, type: 'CREDIT', date: start, reference: 'ACB' + hash('noise2').slice(0, 10), currency: first.currency,
    amount: first.amount, name: 'LLC «Orient Foods»', bin: '', account: 'UZ120000000000000000', bic: 'NBFAUZ2X', bank: 'NBU',
    description: 'Prepayment invoice 88', knp: null }));
  // списание с того же счёта (зарплата/закуп) — должно игнорироваться
  tx.push(rawTxn({ iban, type: 'DEBIT', date: start, reference: 'ACB' + hash('debit1').slice(0, 10), currency: 'KZT', amount: 1200000,
    name: 'ТОО «Агро Шикізат»', bin: '070240001234', account: 'KZ986010002000999999', bic: 'HSBKKZKX', bank: 'АО «Halyk Bank»',
    description: 'Оплата за муку по договору 5/2026', knp: null }));
  // переводы покупателя: появляются в выписке, когда покупатель отправил их из своего банка
  deal.payments.filter(p => !p.release_on && p.initiated_at).forEach(p => {
    const inv = deal.invoices.find(i => i.id === p.invoice_id);
    tx.push(rawTxn({ iban, type: 'CREDIT', date: day(p.initiated_at), reference: 'ACB' + hash(p.id + p.bank_reference).slice(0, 10),
      currency: p.currency, amount: p.amount, name: buyer.name, bin: isKzBin(buyer.reg) ? digits(buyer.reg) : '',
      account: buyer.iban, bic: buyer.swift, bank: buyer.bank,
      description: `Payment for ${inv ? inv.number : p.ref} under contract ${deal.contract.number}. ${p.bank_reference}`, knp: null }));
  });
  return {
    iban, statementDate: now, dateFrom: start, dateTo: day(now),
    transactions: tx, paginationInfo: { pageNumber: 1, pageSize: tx.length, totalCount: tx.length, pageCount: 1 }
  };
}

const BANK = { BANKS, DEMO_RATE_KZT, STATEMENT_INTERVAL_MS, syncWait, nameKey, sameName, normalize, checkTxn, match, evidence, sandboxStatement };
if (typeof module !== 'undefined' && module.exports) module.exports = BANK;
if (typeof globalThis !== 'undefined') globalThis.BANK = BANK;
})();
