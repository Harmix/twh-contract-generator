/* Shared UI layer for both TWH pages: language, English display names for demo data,
   English versions of common engine messages, the intro modal, step transitions,
   the document sheet, toasts and two-click confirms. Engines are not touched. */
(function () {
'use strict';

const LANG_KEY = 'twh-lang';
const reduced = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const finePointer = !!(window.matchMedia && matchMedia('(pointer: fine)').matches);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

let lang = store.get(LANG_KEY) === 'ru' ? 'ru' : 'en';
const listeners = [];
function setLang(l) {
  lang = l === 'ru' ? 'ru' : 'en';
  store.set(LANG_KEY, lang);
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-lang]').forEach(b => {
    const on = b.dataset.lang === lang;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  listeners.forEach(fn => fn(lang));
}

/* Dictionary: pages add their own strings with UI.add({ key: [en, ru] }). */
const DICT = {
  help: ['About this demo', 'О демо'],
  close: ['Close', 'Закрыть'],
  gotIt: ['Got it', 'Понятно'],
  back: ['Back', 'Назад'],
  next: ['Continue', 'Далее'],
  again: ['Click again to confirm', 'Нажмите ещё раз'],
  stepOf: ['Step {n} of {m}', 'Шаг {n} из {m}'],
  docx: ['Download DOCX', 'Скачать DOCX'],
  docxFail: ['Could not build the DOCX file: {e}', 'Не удалось собрать DOCX: {e}'],
  noZip: ['jszip.min.js is missing next to the page.', 'Рядом со страницей нет jszip.min.js.'],
  langSwitch: ['Language', 'Язык'],
  dropTitle: ['Upload past contracts or invoices and we will fill in what we find', 'Загрузите прошлые договоры или счета, и мы заполним всё, что найдём'],
  dropNote: ['DOCX or TXT. Files stay in your browser.', 'DOCX или TXT. Файлы остаются в вашем браузере.'],
  fromFile: ['From your file', 'Из вашего файла'],
  filled: ['Filled {n} fields from your file', 'Из файла заполнено полей: {n}'],
  filledOne: ['Filled 1 field from your file', 'Из файла заполнено полей: 1'],
  filledNone: ['Nothing new to fill from this file', 'В файле не нашлось ничего нового для заполнения'],
  pdfSoon: ['PDF reading is coming. Try a DOCX for now.', 'Чтение PDF скоро появится. Пока попробуйте DOCX.'],
  badFile: ['Use a DOCX or TXT file', 'Подойдёт файл DOCX или TXT']
};
const add = obj => Object.assign(DICT, obj);
function t(key, vars) {
  const e = DICT[key];
  let s = e ? (lang === 'ru' ? e[1] : e[0]) : key;
  if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(vars[k]);
  return s;
}
const pick = (en, ru) => (lang === 'ru' ? ru : en);

/* Engine text shown in the UI: no long dashes or dots. The contract itself is not touched. */
const clean = s => String(s == null ? '' : s)
  .replace(/\s*[\u2014\u2013]\s*/g, ', ')
  .replace(/\s*[\u00b7\u2022]\s*/g, ', ')
  .replace(/,\s*,/g, ',')
  .replace(/^,\s*/, '');
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- English names for the demo data (seed companies, products, places) ---------- */
const NAMES = {
  'ТОО «Кондитерский дом Алатау»': 'Alatau Confectionery House LLP',
  'ТОО «Тараз Тәтті»': 'Taraz Tatti LLP',
  'ТОО «Шымкент Кондитер»': 'Shymkent Konditer LLP',
  'ООО «Торговый дом Самарканд»': 'Samarkand Trading House LLC',
  'Алматы': 'Almaty', 'Тараз': 'Taraz', 'Шымкент': 'Shymkent', 'Ташкент': 'Tashkent', 'Самарканд': 'Samarkand',
  'Казахстан': 'Kazakhstan', 'Узбекистан': 'Uzbekistan', 'Кыргызстан': 'Kyrgyzstan',
  'Таджикистан': 'Tajikistan', 'Армения': 'Armenia', 'Латвия': 'Latvia', 'Другая': 'Other', 'Дальнее зарубежье': 'Other country',
  'Вафли сахарные «Алтын»': 'Altyn sugar wafers',
  'Печенье сахарное «Медеу»': 'Medeu sugar biscuits',
  'Пряники «Жетысу» с начинкой': 'Zhetysu gingerbread with filling',
  'Вафли «Тараз» с какао': 'Taraz cocoa wafers',
  'Вафли «Тараз» шоколадные (60 г / 40 шт)': 'Taraz chocolate wafers (60 g, 40 per box)',
  'Вафли «Тараз» шоколадные (270 г / 18 шт)': 'Taraz chocolate wafers (270 g, 18 per box)',
  'Вафли глазированные «Жайлау» (3,7 кг / короб)': 'Zhailau glazed wafers (3.7 kg box)',
  'Вафли в пачке 60 г, 40 пачек в коробе': 'Wafers in 60 g packs, 40 packs per box',
  'Вафли в пачке 270 г, 18 пачек в коробе': 'Wafers in 270 g packs, 18 packs per box',
  'Весовые глазированные вафли, короб 3,7 кг': 'Glazed wafers by weight, 3.7 kg box',
  'Гофротара (картон), 40 шт': 'Carton, 40 pcs', 'Гофротара (картон), 18 шт': 'Carton, 18 pcs', 'Гофротара (картон), 3,7 кг': 'Carton, 3.7 kg',
  'Печенье овсяное': 'Oat biscuits',
  'Вафельные трубочки со сгущёнкой': 'Wafer rolls with condensed milk',
  'Вафли с жировой начинкой, короб 5 кг': 'Wafers with cream filling, 5 kg box',
  'Сахарное печенье, короб 4 кг': 'Sugar biscuits, 4 kg box',
  'Печатные пряники с повидлом, короб 3 кг': 'Gingerbread with jam filling, 3 kg box',
  'Вафли с какао-начинкой, короб 4 кг': 'Wafers with cocoa filling, 4 kg box',
  'Овсяное печенье, короб 3 кг': 'Oat biscuits, 3 kg box',
  'Трубочки в индивидуальной упаковке, короб 2,5 кг': 'Individually wrapped rolls, 2.5 kg box',
  'АО «Alatau City Bank»': 'Alatau City Bank JSC', 'АО «Bank RBK»': 'Bank RBK JSC', 'АО «ForteBank»': 'ForteBank JSC',
  'АКБ «Ипотека-банк»': 'Ipoteka Bank', 'АО «Halyk Bank»': 'Halyk Bank JSC',
  'Ахметов А.К.': 'A. K. Akhmetov', 'Сейткали Н.Б.': 'N. B. Seitkali', 'Абенов Е.С.': 'E. S. Abenov', 'Каримов Ш.Р.': 'Sh. R. Karimov', 'Нурланова Д.С.': 'D. S. Nurlanova',
  'Ахметов А.К., директор': 'A. K. Akhmetov, director', 'Сейткали Н.Б., директор': 'N. B. Seitkali, director',
  'Абенов Е.С., директор': 'E. S. Abenov, director', 'Каримов Ш.Р., генеральный директор': 'Sh. R. Karimov, general director',
  'г. Алматы, ул. Розыбакиева 247': '247 Rozybakiev St, Almaty', 'г. Тараз, пр. Жамбыла 12': '12 Zhambyl Ave, Taraz',
  'г. Шымкент, ул. Байтурсынова 5': '5 Baitursynov St, Shymkent', 'г. Ташкент, ул. Амира Темура 15': '15 Amir Temur St, Tashkent',
  'г. Ташкент, ул. Амира Темура 15, склад Покупателя': "Buyer's warehouse, 15 Amir Temur St, Tashkent",
  'кг': 'kg', 'шт': 'pcs', 'т': 't',
  'Сладкое печенье': 'Sweet biscuits', 'Вафли и вафельные листы': 'Waffles and wafers', 'Пряники и аналогичные изделия': 'Gingerbread and similar',
  'Прочие хлебобулочные изделия': 'Other bread and pastry', 'Прочие мучные кондитерские изделия': 'Other pastry goods',
  'Гофротара (картон), 5 кг': 'Carton, 5 kg', 'Гофротара (картон), 4 кг': 'Carton, 4 kg', 'Гофротара (картон), 3 кг': 'Carton, 3 kg',
  'Гофротара (картон), 2,5 кг': 'Carton, 2.5 kg', 'Гофротара (картон)': 'Carton',
  'ТОО «Дәмді»': 'Damdi LLP', 'ТОО «Агро Шикізат»': 'Agro Shikizat LLP', 'LLC «Orient Foods»': 'Orient Foods LLC',
  'Покупатель': 'Buyer', 'Поставщик': 'Supplier', 'Система': 'System', 'Банк (выписка)': 'Bank'
};
function n(s) {
  if (s == null) return '';
  s = String(s);
  if (lang === 'ru') return clean(s);
  if (NAMES[s]) return NAMES[s];
  if (/^СТ РК /.test(s)) return s.replace(/^СТ РК /, 'ST RK ');
  if (/^ГОСТ /.test(s)) return s.replace(/^ГОСТ /, 'GOST ');
  if (/^ИНН\s*/.test(s)) return s.replace(/^ИНН\s*/, 'TIN ');
  if (/^БИН\s*/.test(s)) return s.replace(/^БИН\s*/, 'BIN ');
  return clean(s);
}

/* ---------- statuses ---------- */
const STATUS = {
  rfq: { DRAFT: ['Draft, choose suppliers', 'Черновик, выберите поставщиков'], SENT: ['Sent to suppliers', 'Отправлен поставщикам'],
    ACCEPTED: ['Accepted, deal created', 'Принят, создана сделка'], CLOSED: ['Closed by the buyer', 'Закрыт покупателем'] },
  recipient: { SENT: ['Waiting for a reply', 'Ждём ответа'], OFFERED: ['Sent an offer', 'Прислал предложение'], DECLINED: ['Declined', 'Отказался'] },
  offer: { SUBMITTED: ['Under review', 'На рассмотрении'], ACCEPTED: ['Accepted', 'Принято'], REJECTED: ['Rejected', 'Отклонено'], SUPERSEDED: ['Replaced by a newer offer', 'Заменено новым'] },
  payment: { PENDING: ['Not due yet', 'Ещё не к оплате'], AWAITING_PAYMENT: ['Waiting for payment', 'Ожидает оплаты'],
    PAID_UNCONFIRMED: ['Paid, waiting for confirmation', 'Оплачено, ждёт подтверждения'], HELD_IN_ESCROW: ['Held in bank escrow until delivery', 'На эскроу-счёте в банке до получения товара'],
    CONFIRMED: ['Confirmed by the supplier', 'Подтверждено получателем'], RECONCILED: ['Matched to the invoice', 'Сверено со счётом'], CANCELLED: ['Cancelled', 'Отменено'] },
  spec: { IN_REVIEW: ['Under review', 'На согласовании'], AGREED: ['Agreed', 'Согласована'], IN_DELIVERY: ['On the way', 'В пути'],
    DELIVERED: ['Delivered', 'Доставлена'], FULFILLED: ['Completed', 'Исполнена'] },
  contract: { IN_REVIEW: ['Under review', 'На согласовании'], AGREED: ['Agreed by both sides', 'Согласован обеими сторонами'] },
  cmr: { ISSUED: ['Issued, goods on the way', 'Выписана, груз в пути'], DELIVERED: ['Goods received', 'Груз получен'] },
  role: { buyer: ['Buyer', 'Покупатель'], supplier: ['Supplier', 'Поставщик'] }
};
const status = (kind, code) => { const e = (STATUS[kind] || {})[code]; return e ? pick(e[0], e[1]) : String(code || ''); };

/* ---------- compliance, documents, payment terms ---------- */
const COMP_EN = {
  eaeu_decl: ['EAEU declaration of conformity (TR CU 021/2011)', 'EAEU declaration'],
  quality_cert: ['Certificate of quality and safety', 'Quality certificate'],
  halal: ['Halal certificate', 'Halal'],
  shelf_75: ['At least 75% of shelf life left at shipment', '75% shelf life left'],
  gost: ['Meets the GOST or ST RK standard on the product card', 'GOST or ST RK'],
  iso22000: ['ISO 22000 or FSSC 22000 food safety system', 'ISO 22000']
};
function comp(id, short) {
  const ru = (typeof MARKET !== 'undefined' ? MARKET.COMPLIANCE : []).find(c => c.id === id);
  if (lang === 'ru') return clean(ru ? (short ? ru.short : ru.ru) : id);
  const e = COMP_EN[id];
  return e ? e[short ? 1 : 0] : id;
}
const PRESET_EN = {
  '30_70': ['30% advance, 70% after shipment', 'Common in the CIS for first deals up to $50k.'],
  '50_50': ['50% advance, 50% against the CMR or bill of lading', 'New partner with no history, higher risk.'],
  prepay_100: ['100% prepayment', 'Small volumes, one-off deliveries.'],
  lc: ['Letter of credit (UCP 600)', 'For $50k and up, new foreign partners, distant markets.'],
  net_30: ['Payment 30 days after delivery', 'Only for long-term trusted partners.'],
  escrow: ['Bank escrow account', 'Contract clause 3.5. Escrow is a bank product, TWH only shows its status.']
};
function preset(id, note) {
  const p = (RULES.payment_presets || []).find(x => x.id === id);
  if (!p) return '';
  if (lang === 'ru') return clean(note ? p.note : p.label);
  return (PRESET_EN[id] || [p.label, p.note])[note ? 1 : 0];
}
function docName(ru) {
  if (lang === 'ru') return clean(ru);
  const d = (RULES.documents || []).find(x => x.ru === ru);
  if (d) return clean(d.en);
  if (ru === 'Экспортная декларация') return 'Export declaration';
  const m = /^Сертификат происхождения \((.+?)\)(.*)$/.exec(ru);
  if (m) return 'Certificate of origin (' + (m[1] === 'СТ-1' ? 'CT-1' : m[1]) + ')' + (m[2] ? ", at the buyer's request" : '');
  return clean(ru);
}

/* ---------- engine messages: exact sentences and patterns ---------- */
const SENTENCES = [
  ['Договор уже согласован. Изменения оформляются допсоглашением.', 'The contract is already agreed. Changes need an additional agreement.'],
  ['Внутри ЕАЭС импортной растаможки нет, разница между DAP и DDP на этом маршруте почти исчезает.', 'Inside the EAEU there is no import clearance, so DAP and DDP are almost the same on this route.'],
  ['Для пищевой продукции срок годности обязателен (ТР ТС 022/2011).', 'Food products need a shelf life (TR CU 022/2011).'],
  ['Сумма выше $50k. По гайду на таких суммах рекомендуется аккредитив или эскроу.', 'The total is above $50k. For this size the guide suggests a letter of credit or escrow.'],
  ['Укажите номер банковского платежа (референс SWIFT / платёжного поручения).', 'Enter the bank payment reference (SWIFT or payment order number).'],
  ['Укажите госномер тягача и прицепа.', 'Enter the truck and trailer plate numbers.'],
  ['Укажите причину отказа, покупателю это важно.', 'Give a reason. The buyer needs it.'],
  ['Выберите хотя бы одного поставщика.', 'Pick at least one supplier.'],
  ['Добавьте хотя бы одну позицию с количеством.', 'Add at least one item with a quantity.'],
  ['У каждой позиции должен быть код ТН ВЭД.', 'Every item needs an HS code.'],
  ['Укажите место поставки (Destination).', 'Enter the delivery place.'],
  ['Срок для предложений уже прошёл. Укажите дату в будущем.', 'The offer deadline has passed. Pick a future date.'],
  ['Срок поставки должен быть позже срока подачи предложений.', 'The delivery date must be after the offer deadline.'],
  ['Укажите срок изготовления и отгрузки в днях.', 'Enter the lead time in days.'],
  ['У товара должно быть наименование.', 'Give the product a name.'],
  ['Укажите цену товара.', 'Enter the product price.'],
  ['Неизвестная валюта цены.', 'Unknown price currency.'],
  ['В прайсе нет ни одного товара.', 'The price list has no products.'],
  ['За один раз можно загрузить не больше 300 товаров.', 'You can load up to 300 products at a time.'],
  ['Товар не найден.', 'Product not found.'],
  ['Этот товар есть в запросе или предложении, убрать его нельзя.', 'This product is in a request or an offer, so it cannot be removed.'],
  ['Укажите единицу измерения.', 'Enter the unit.'],
  ['Код ТН ВЭД в формате 1905, 1905.32 или 1905329900.', 'Use an HS code like 1905, 1905.32 or 1905329900.'],
  ['Укажите IBAN счёта, на который приходят оплаты.', 'Enter the IBAN that receives payments.'],
  ['У вас уже есть открытый RFQ. Завершите или закройте его.', 'You already have an open request. Finish or close it first.'],
  ['В демо одна сделка. Сбросьте демо, чтобы начать новую.', 'The demo has one deal. Reset the demo to start a new one.'],
  ['В этом пространстве уже есть сделка. Чтобы начать новую, его владелец убирает прежнюю в разделе «Компании».', 'This workspace already has a deal. To start a new one, its owner clears the old one in Companies.'],
  ['Выписка банка пока работает только в демо. Поступление подтвердите вручную.', 'The bank statement works only in the demo for now. Confirm the payment by hand.'],
  ['Выберите роль: покупатель или поставщик.', 'Choose a role: buyer or supplier.'],
  ['Укажите наименование компании.', 'Enter the company name.'],
  ['Укажите страну регистрации.', 'Enter the country.'],
  ['БИН должен состоять из 12 цифр.', 'A BIN has 12 digits.'],
  ['Укажите регистрационный номер или ИНН.', 'Enter the registration number or TIN.'],
  ['Укажите корректный e-mail.', 'Enter a valid email.'],
  ['IBAN: две буквы страны, две цифры, затем номер счёта.', 'IBAN: two country letters, two digits, then the account number.'],
  ['Казахстанский IBAN состоит из 20 символов.', 'A Kazakhstan IBAN has 20 characters.'],
  ['Поставщику нужен IBAN: на него будут выставляться счета.', 'A supplier needs an IBAN for invoices.'],
  ['SWIFT/BIC: 8 или 11 символов.', 'SWIFT or BIC: 8 or 11 characters.'],
  ['Компания с таким e-mail уже зарегистрирована.', 'A company with this email is already registered.'],
  ['Компания с таким регистрационным номером уже есть.', 'A company with this registration number already exists.'],
  ['Сначала выберите или зарегистрируйте компанию.', 'Choose or register a company first.'],
  ['Сначала выберите компанию.', 'Choose a company first.'],
  ['Сначала подключите банк.', 'Connect the bank first.'],
  ['Банк не подключён.', 'The bank is not connected.'],
  ['Выписку сверяет поставщик: деньги приходят на его счёт.', 'The supplier checks the statement: the money arrives in their account.'],
  ['Сделки ещё нет, сверять нечего.', 'There is no deal yet, nothing to check.'],
  ['Сделка уже создана.', 'The deal already exists.'],
  ['Вы уже ответили на этот запрос.', 'You already replied to this request.'],
  ['Вы отказались от этого запроса.', 'You declined this request.'],
  ['Этот RFQ уже отправлен.', 'This request was already sent.'],
  ['Этот RFQ уже закрыт.', 'This request is already closed.'],
  ['Это предложение уже не на рассмотрении.', 'This offer is no longer under review.'],
  ['Договор уже согласован.', 'The contract is already agreed.'],
  ['Спецификация уже согласована.', 'The specification is already agreed.'],
  ['Получение по этой CMR уже подтверждено.', 'Delivery under this CMR is already confirmed.'],
  ['Спецификация должна быть согласована и ещё не отгружена.', 'The specification must be agreed and not yet shipped.'],
  ['Сначала обе стороны должны согласовать рамочный договор.', 'Both sides must agree the contract first.'],
  ['Ваша компания не участвует в этой сделке.', 'Your company is not part of this deal.'],
  ['Сделки ещё нет: сначала покупатель принимает предложение по RFQ.', 'There is no deal yet. The buyer accepts an offer first.'],
  ['Укажите учётный номер контракта, который присвоил банк.', 'Enter the registration number your bank gave the contract.'],
  ['Учётный номер контракта не длиннее 40 символов.', 'The registration number can be up to 40 characters.'],
  ['Документ на проверке у юриста. Дождитесь ответа или снимите запрос.', 'Your lawyer is reviewing this document. Wait for the answer or cancel the review.'],
  ['Юрист просит правки. Запросите новую проверку или снимите запрос.', 'Your lawyer asked for changes. Ask for a new review or cancel this one.'],
  ['Юрист уже проверяет эту версию.', 'Your lawyer is already reviewing this version.'],
  ['Документ уже согласован, проверять нечего.', 'The document is already agreed, there is nothing to review.'],
  ['Документ уже изменился или согласован. Запросите проверку заново.', 'The document has changed or is already agreed. Ask for a new review.'],
  ['Эта проверка уже завершена.', 'This review is already finished.'],
  ['Проверка не найдена.', 'Review not found.'],
  ['Документ не найден.', 'Document not found.'],
  ['Напишите, что нужно исправить.', 'Write what needs to change.'],
  ['Напишите сообщение.', 'Write a message.'],
  ['Сообщение длиннее 2000 символов.', 'A message can be up to 2,000 characters.'],
  ['Переписка со второй стороной откроется, когда появится сделка.', 'Messages with the other side open when there is a deal.'],
  ['От второй стороны сейчас ничего не требуется.', 'Nothing is waiting on the other side now.'],
  ['Вы уже напоминали об этом шаге за последние сутки.', 'You already sent a reminder about this step in the last 24 hours.'],
  ['У вашей роли нет прав на это действие.', 'Your role cannot do this.'],
  ['Дата указана неверно.', 'The date is not valid.'],
  ['Договор изменился, пока вы его правили. Посмотрите новую версию.', 'The contract changed while you were editing. Look at the new version.'],
  ['Договор изменился. Прочитайте новую версию и согласуйте её.', 'The contract has changed. Read the new version, then approve it.'],
  ['В договоре ничего не изменилось.', 'Nothing in the contract has changed.'],
  ['Неизвестные условия оплаты.', 'Unknown payment terms.'],
  ['Эти условия Incoterms не подходят для автотранспорта.', 'These Incoterms do not fit road transport.'],
  ['Остаток срока годности: целое число от 1 до 100.', 'Shelf life left: a whole number from 1 to 100.'],
  ['Срок поставки уже прошёл. Укажите дату в будущем.', 'The delivery date has passed. Pick a future date.'],
  ['Заполните все условия договора.', 'Fill in all the contract terms.'],
  ['Условие не длиннее 300 символов.', 'A term can be up to 300 characters.'],
  ['Комментарий не длиннее 1000 символов.', 'A comment can be up to 1,000 characters.'],
  ['Дополнительных условий может быть не больше 10.', 'There can be up to 10 additional terms.']
];
const PATTERNS = [
  [/^Товар «(.+)» в прайсе дважды\.$/, m => `${m[1]} is in the price list twice.`],
  [/^Пункт (\S+): нужен текст на русском и на английском\.$/, m => `Clause ${m[1]} needs both Russian and English text.`],
  [/^Пункт (\S+): не длиннее 3000 символов\.$/, m => `Clause ${m[1]} can be up to 3,000 characters per language.`],
  [/^(\S+) \u2014 морской термин.*$/, m => `${m[1]} is a sea term and does not fit trucks. For trucks use EXW, FCA, DAP or DDP.`],
  [/^Банк просит запрашивать выписку не чаще раза в минуту\. Повторите через (\d+) с\.$/, m => `The bank allows one statement a minute. Try again in ${m[1]} s.`],
  [/^Отгрузка невозможна: (.*)$/, m => 'Shipping is blocked. ' + tr(m[1])],
  [/Аванс (\S+) ещё не поступил и не подтверждён\./g, m => `Advance ${m[1]} has not arrived yet.`],
  [/Покупатель ещё не депонировал средства \((\S+)\)\./g, m => `The buyer has not deposited ${m[1]} yet.`],
  [/^Укажите цену для позиции (\d+)\.$/, m => `Enter a price for item ${m[1]}.`],
  [/^Для позиции (\d+) выберите свой товар\.$/, m => `Pick your product for item ${m[1]}.`],
  [/^IBAN (\S+) не совпадает со счётом компании в профиле.*$/, m => `IBAN ${m[1]} does not match the account in the company profile. Payments are matched to the account in the contract.`],
  [/^Срок подачи предложений по (\S+) истёк (\S+)\.$/, m => `The offer deadline for ${m[1]} passed on ${m[2]}.`],
  [/^Предложение (\S+) действовало до (\S+)\..*$/, m => `Offer ${m[1]} expired on ${m[2]}. Ask the supplier to update it.`],
  [/^(.+): это действие выполняет (.+)\.$/, () => 'This step is for the other side of the deal.'],
  [/^Платёж (\S+) сейчас не ожидает оплаты.*$/, m => `Payment ${m[1]} is not waiting for payment now.`],
  [/^Платёж (\S+) уже обработан.*$/, m => `Payment ${m[1]} is already processed.`],
  [/^(\S+) уже не принимает предложения.*$/, m => `${m[1]} no longer takes offers.`]
];
function tr(msg) {
  msg = String(msg == null ? '' : msg);
  if (lang === 'ru') return clean(msg);
  for (const [re, fn] of PATTERNS) {
    if (re.global) { re.lastIndex = 0; if (re.test(msg)) { re.lastIndex = 0; msg = msg.replace(re, (...a) => fn(a)); } continue; }
    const m = re.exec(msg); if (m) return fn(m);
  }
  for (const [ru, en] of SENTENCES) msg = msg.split(ru).join(en);
  return clean(msg);
}

/* ---------- header: language switch and the "?" button ---------- */
function header(opts) {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-lang]').forEach(b => b.addEventListener('click', () => setLang(b.dataset.lang)));
  setLang(lang);
  const help = document.getElementById('btn-help');
  if (help) help.addEventListener('click', e => { e.stopPropagation(); modal.isOpen() ? modal.close() : modal.open(); });
}

/* ---------- modal ---------- */
const modal = {
  open() {
    const m = document.getElementById('intro');
    if (!m) return;
    m.hidden = false;
    m.classList.remove('shut'); void m.offsetWidth; m.classList.add('show');
  },
  close() {
    const m = document.getElementById('intro');
    if (!m || m.hidden) return;
    m.classList.remove('show');
    if (reduced) { m.hidden = true; return; }
    m.classList.add('shut');
    setTimeout(() => { if (!m.classList.contains('show')) m.hidden = true; }, 300);
  },
  isOpen() { const m = document.getElementById('intro'); return !!(m && !m.hidden && m.classList.contains('show')); }
};
document.addEventListener('click', e => {
  const m = document.getElementById('intro');
  if (!m || m.hidden) return;
  const inBox = e.target.closest && e.target.closest('.modal-box');
  if (!inBox || e.target.closest('[data-close-intro]')) modal.close();
});

/* ---------- full-screen sheet for documents ---------- */
const sheet = {
  open(title, html, onDocx) {
    const s = document.getElementById('sheet');
    if (!s) return;
    s.querySelector('.sheet-title').textContent = title;
    s.querySelector('.sheet-doc').innerHTML = html;
    const d = s.querySelector('.sheet-docx');
    if (d) { d.hidden = !onDocx; d.onclick = onDocx ? () => onDocx(d) : null; }
    s.hidden = false; s.scrollTop = 0;
    const body = s.querySelector('.sheet-body'); if (body) body.scrollTop = 0;
    void s.offsetWidth; s.classList.add('show');
    document.body.classList.add('locked');
    const x = s.querySelector('.sheet-x'); if (x && finePointer) x.focus({ preventScroll: true });
  },
  close() {
    const s = document.getElementById('sheet');
    if (!s || s.hidden) return;
    s.classList.remove('show');
    document.body.classList.remove('locked');
    if (reduced) { s.hidden = true; return; }
    setTimeout(() => { if (!s.classList.contains('show')) s.hidden = true; }, 340);
  },
  isOpen() { const s = document.getElementById('sheet'); return !!(s && !s.hidden && s.classList.contains('show')); }
};
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('.sheet-x')) sheet.close(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (sheet.isOpen()) { sheet.close(); return; }
  modal.close();
});

/* ---------- step transitions ----------
   One pane on screen. A new pane slides in from the right going forward and from the left
   going back; the old one leaves the other way; the column height follows smoothly. */
function swap(stage, html, dir) {
  const old = stage.querySelector('.pane:not(.leaving)');
  stage.querySelectorAll('.pane.leaving').forEach(p => p.remove());
  const pane = document.createElement('div');
  pane.className = 'pane';
  pane.innerHTML = html;
  if (!old || !dir || reduced) {
    if (old) old.remove();
    stage.appendChild(pane);
    stage.style.height = '';
    stage.classList.remove('moving');
    return pane;
  }
  const h0 = stage.offsetHeight;
  old.classList.add('leaving');
  old.setAttribute('aria-hidden', 'true');
  old.inert = true;
  old.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
  old.style.setProperty('--dx', dir > 0 ? '-32px' : '32px');
  pane.style.setProperty('--dx', dir > 0 ? '32px' : '-32px');
  pane.classList.add('entering');
  stage.appendChild(pane);
  const h1 = pane.offsetHeight;
  stage.style.height = h0 + 'px';
  stage.classList.add('moving');
  void stage.offsetWidth;
  const go = () => { stage.style.height = h1 + 'px'; pane.classList.remove('entering'); old.classList.add('gone'); };
  if (window.requestAnimationFrame) requestAnimationFrame(go); else go();
  clearTimeout(stage._t);
  stage._t = setTimeout(() => { old.remove(); stage.style.height = ''; stage.classList.remove('moving'); }, 260);
  const top = stage.getBoundingClientRect ? stage.getBoundingClientRect().top : 0;
  if (top < 0 && window.scrollTo) { try { window.scrollTo({ top: Math.max(0, window.scrollY + top - 24), behavior: 'smooth' }); } catch (e) {} }
  return pane;
}
function focusFirst(root, force) {
  if (!root || (!finePointer && !force)) return;
  const f = fields(root)[0];
  if (f) f.focus({ preventScroll: true });
}
const shown = el => { for (let x = el; x; x = x.parentElement) if (x.hidden || (x.style && x.style.display === 'none')) return false; return true; };
const fields = root => [...root.querySelectorAll('input:not([type=checkbox]):not([type=radio]),select,textarea')].filter(x => !x.disabled && shown(x));

/* ---------- Back: a quiet link at the top left of a step, above its heading ---------- */
const backHtml = () => `<button type="button" class="back" data-go="back"><svg width="9" height="15" viewBox="0 0 9 15" aria-hidden="true"><path d="M7.5 1.5L1.5 7.5l6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${esc(t('back'))}</span></button>`;

/* ---------- toast ---------- */
function toast(msg, bad) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'toast' + (bad ? ' bad' : '');
  el.hidden = false;
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.classList.remove('show'); setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 340); }, bad ? 6000 : 2800);
}

/* ---------- second click confirms (no confirm() dialogs) ---------- */
function twice(btn, label, fn) {
  if (!btn) return;
  btn.addEventListener('click', () => {
    if (!btn._armed) {
      btn._label = btn.textContent;
      btn.textContent = label || t('again');
      btn.classList.add('armed');
      btn._armed = setTimeout(() => { btn._armed = 0; btn.textContent = btn._label; btn.classList.remove('armed'); }, 3000);
      return;
    }
    clearTimeout(btn._armed); btn._armed = 0; btn.textContent = btn._label; btn.classList.remove('armed');
    fn();
  });
}

/* ---------- busy state on a button ---------- */
async function busy(btn, job) {
  if (!btn || btn.classList.contains('busy')) return;
  btn.classList.add('busy'); btn.setAttribute('aria-busy', 'true');
  btn.insertAdjacentHTML('afterbegin', '<span class="work" aria-hidden="true"><i></i><i></i><i></i><i></i></span>');
  try { await job(); }
  finally { const w = btn.querySelector('.work'); if (w) w.remove(); btn.classList.remove('busy'); btn.removeAttribute('aria-busy'); }
}

/* ---------- contract and document blocks as HTML ---------- */
function blocksHtml(blocks, showEn) {
  const out = [];
  for (const b of blocks) {
    if (b.type === 'title') { out.push(`<h2 class="title">${esc(b.ru)}</h2>`); if (showEn) out.push(`<p class="en center">${esc(b.en)}</p>`); }
    else if (b.type === 'h') out.push(`<h3>${esc(b.ru)}${showEn ? ' <span class="en-h">/ ' + esc(b.en) + '</span>' : ''}</h3>`);
    else if (b.type === 'p') { out.push(`<p>${esc(b.ru)}</p>`); if (showEn) out.push(`<p class="en">${esc(b.en)}</p>`); }
    else if (b.type === 'table') {
      const grid = b.rows[0] && b.rows[0].length > 2 ? ' class="grid"' : '';
      out.push(`<div class="tw"><table${grid}>` + b.rows.map(r => '<tr>' + r.map(c => `<td>${esc(c)}</td>`).join('') + '</tr>').join('') + '</table></div>');
    } else if (b.type === 'pagebreak') out.push('<hr class="pb">');
  }
  return out.join('');
}

window.UI = {
  get lang() { return lang; }, setLang, onLang: fn => listeners.push(fn),
  t, add, pick, esc, clean, n, tr, status, comp, preset, docName,
  header, modal, sheet, swap, focusFirst, backHtml, fields, shown, toast, twice, busy, blocksHtml, store,
  reduced, finePointer
};
})();
