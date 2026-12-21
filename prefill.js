/* TWH prefill: read past contracts and invoices in the browser and pull out company and deal
   details with plain patterns. No AI, no server: files never leave the browser.
   PREFILL.read(file)    -> Promise<{ name, kind: 'docx'|'txt'|'pdf'|'other'|'error', text }>
   PREFILL.extract(text) -> { supplier, buyer, any, goods } with only what was found
   PREFILL.docxText(xml) -> plain text of word/document.xml (tables of the two parties by column)
   PREFILL.zone(el, onFiles) wires a drop zone; PREFILL.zoneHtml() is its markup. */
(function (root) {
'use strict';

/* ---------- reading files ---------- */
const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/g, '&');
const exml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function runText(xml) {
  let out = '';
  xml.replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>|<w:cr\/>/g, (m, t) => {
    out += t != null ? unxml(t) : (m.indexOf('<w:tab') === 0 ? '\t' : '\n');
    return m;
  });
  return out;
}
const paras = xml => xml.split(/<\/w:p>/).map(runText);
const SUP = 'поставщик|продав[её]ц|экспорт[её]р|грузоотправитель|исполнитель|supplier|seller|exporter|shipper|vendor|beneficiary';
const BUY = 'покупатель|импорт[её]р|грузополучатель|заказчик|плательщик|buyer|importer|consignee|customer|bill to|payer|purchaser';
const roleWord = new RegExp('^\\s*(?:' + SUP + '|' + BUY + ')(?![a-zа-яё])', 'i');
/* A table whose first row names the two parties is read column by column, so each party's
   details stay together; any other table is read row by row with tabs between cells. */
function tableText(inner) {
  const rows = (inner.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) || []).map(r =>
    (r.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) || []).map(c => paras(c).join(' ').replace(/\s+/g, ' ').trim()));
  if (!rows.length) return '';
  const head = rows[0];
  if (head.length >= 2 && head.filter(c => roleWord.test(c)).length >= 2) {
    const out = [];
    for (let c = 0; c < head.length; c++) { out.push(...rows.map(r => r[c] || '').filter(Boolean), ''); }
    return out.join('\n');
  }
  return rows.map(r => r.join('\t')).join('\n');
}
function docxText(xml) {
  let body = (xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [0, xml])[1];
  // innermost tables first, each replaced by a paragraph that carries its text
  const inner = /<w:tbl>((?:(?!<w:tbl>)[\s\S])*?)<\/w:tbl>/;
  for (let i = 0; i < 200 && inner.test(body); i++) {
    body = body.replace(inner, (m, t) => '<w:p>' + tableText(t).split('\n').map(l => '<w:r>' + l.split('\t').map(x => `<w:t>${exml(x)}</w:t>`).join('<w:tab/>') + '</w:r>').join('<w:br/>') + '</w:p>');
  }
  return paras(body).join('\n').replace(/\u00a0/g, ' ');
}
function decode(buf) {
  const bytes = new Uint8Array(buf);
  if (typeof TextDecoder === 'undefined') return String.fromCharCode.apply(null, bytes.slice(0, 200000));
  const utf = new TextDecoder('utf-8').decode(bytes);
  if (utf.indexOf('\ufffd') < 0) return utf;
  try { return new TextDecoder('windows-1251').decode(bytes); } catch (e) { return utf; }
}
function arrayBuffer(file) {
  if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => bad(r.error); r.readAsArrayBuffer(file); });
}
async function read(file) {
  const name = String(file && file.name || '');
  const ext = ((name.match(/\.([a-z0-9]+)$/i) || [0, ''])[1]).toLowerCase();
  if (ext === 'pdf' || file.type === 'application/pdf') return { name, kind: 'pdf' };
  if (ext !== 'docx' && ext !== 'txt') return { name, kind: 'other' };
  try {
    const buf = await arrayBuffer(file);
    if (ext === 'txt') return { name, kind: 'txt', text: decode(buf) };
    const Z = root.JSZip;
    if (!Z) return { name, kind: 'error' };
    const zip = await Z.loadAsync(buf);
    const f = zip.file('word/document.xml');
    if (!f) return { name, kind: 'error' };
    return { name, kind: 'docx', text: docxText(await f.async('string')) };
  } catch (e) { return { name, kind: 'error' }; }
}

/* ---------- patterns ---------- */
const LEGAL = 'ТОО|ООО|АО|ЗАО|ОАО|ПАО|АКБ|ЧАКБ|ИП|ЧП|СП|LLP|LLC|JSC|PLC|Ltd\\.?|LTD\\.?|Inc\\.?|GmbH';
const NAME_Q = new RegExp('(?:^|[^A-Za-zА-Яа-яЁё])((?:' + LEGAL + ')\\s*[«"“„]([^»"”“\\n]{2,80})[»"”“]|[«"“„]([^»"”“\\n]{2,80})[»"”“]\\s*(?:LLP|LLC|JSC|PLC|Ltd\\.?|Inc\\.?|GmbH)(?![A-Za-z]))', 'g');
const NAME_EN = /(?:^|[\n\t:])[ ]*([A-Z][A-Za-z0-9&'.-]*(?: [A-Z0-9&][A-Za-z0-9&'.-]*){0,5} (?:LLP|LLC|JSC|PLC|Ltd\.?|Inc\.?|GmbH))(?![A-Za-z])/g;
const isBank = s => /bank|банк/i.test(s);
function names(text) {
  const out = [];
  let m;
  NAME_Q.lastIndex = 0;
  while ((m = NAME_Q.exec(text))) {
    const full = m[1].trim(), inner = (m[2] || m[3] || '').trim();
    if (isBank(inner)) continue;
    const form = (full.match(new RegExp('^(?:' + LEGAL + ')')) || [''])[0];
    const nm = form ? `${form} «${inner}»` : full.replace(/[“„"]/, '«').replace(/[”“"](?=\s*\S+$)/, '»');
    out.push({ name: nm, index: m.index + m[0].indexOf(m[1]), end: m.index + m[0].length });
  }
  NAME_EN.lastIndex = 0;
  while ((m = NAME_EN.exec(text))) {
    if (isBank(m[1])) continue;
    const i = m.index + m[0].indexOf(m[1]);
    if (!out.some(x => Math.abs(x.index - i) < 4)) out.push({ name: m[1].trim(), index: i, end: i + m[1].length });
  }
  return out.sort((a, b) => a.index - b.index);
}
const COUNTRIES = [
  [/казахстан|kazakhstan/i, 'Казахстан'], [/узбекистан|uzbekistan/i, 'Узбекистан'], [/кыргызстан|киргизи|kyrgyz/i, 'Кыргызстан'],
  [/таджикистан|tajikistan/i, 'Таджикистан'], [/армени|armenia/i, 'Армения']
];
const countryIn = s => { for (const [re, c] of COUNTRIES) if (re.test(s || '')) return c; return ''; };
const CITIES = { almaty: 'Алматы', astana: 'Астана', taraz: 'Тараз', shymkent: 'Шымкент', karaganda: 'Караганда', tashkent: 'Ташкент', samarkand: 'Самарканд',
  bukhara: 'Бухара', namangan: 'Наманган', bishkek: 'Бишкек', dushanbe: 'Душанбе', yerevan: 'Ереван' };
function cityOf(addr) {
  if (!addr) return '';
  let m = /(?:^|[\s,])(?:г\.|город)\s*([А-ЯЁ][а-яё]+(?:-[А-ЯЁа-яё][а-яё]+)?)/.exec(addr);
  if (m) return m[1];
  for (const k of Object.keys(CITIES)) if (new RegExp('\\b' + k + '\\b', 'i').test(addr)) return CITIES[k];
  const parts = addr.split(',').map(s => s.trim()).filter(Boolean);
  const ci = parts.findIndex(p => countryIn(p));
  if (ci > 0 && /^[A-ZА-ЯЁ][\p{L}-]+$/u.test(parts[ci - 1])) return parts[ci - 1];
  return '';
}
const tidy = s => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:;,.\-]+|[\s;,]+$/g, '').replace(/(?<![A-ZА-ЯЁ])\.$/, '').trim();
const TITLES = [[/^генерального директора\s+/i, 'генеральный директор'], [/^исполнительного директора\s+/i, 'исполнительный директор'], [/^директора\s+/i, 'директор'],
  [/^председателя правления\s+/i, 'председатель правления'], [/^президента\s+/i, 'президент'], [/^управляющего\s+/i, 'управляющий']];
// "Абенова Е.С." (genitive after "в лице директора") becomes "Абенов Е.С."; "Ивановой" becomes "Иванова".
const nominative = n => n.replace(/^([А-ЯЁ][а-яё]+?)(ов|ев|ёв|ин|ын)а(?=\s|$)/, '$1$2').replace(/^([А-ЯЁ][а-яё]+?)(ов|ев|ин|ын)ой(?=\s|$)/, '$1$2а');
function repOf(s) {
  let m = /в\s+лице\s+([^,\n]+?)(?:,\s*([^,\n]+?))?,?\s+действующ/i.exec(s);
  if (m) {
    if (m[2] && !/основани/i.test(m[2])) return tidy(m[1]) + ', ' + tidy(m[2]);
    let who = tidy(m[1]);
    for (const [re, t] of TITLES) if (re.test(who)) return nominative(who.replace(re, '')) + ', ' + t;
    return who;
  }
  m = /represented\s+by\s+(?:its\s+)?(?:(general director|managing director|director|ceo|chairman|president)\s+)?(?:mr\.?|ms\.?|mrs\.?\s+)?([^,\n]+?)(?:,\s*([^,\n]+?))?,?\s+acting/i.exec(s);
  if (m) return tidy(m[2]) + (m[1] || m[3] ? ', ' + tidy(m[1] || m[3]).toLowerCase() : '');
  m = /(?:^|\n)[ \t]*(?:[-•][ \t]*)?(генеральный директор|директор|general director|managing director|director|ceo)[ \t]*[:_\s–—-]*?[ \t]*([A-ZА-ЯЁ][a-zа-яё]+(?:[ \t]+(?:[A-ZА-ЯЁ]\.[ \t]?(?:[A-ZА-ЯЁ]\.?)?|[A-ZА-ЯЁ][a-zа-яё]+))?)/i.exec(s);
  if (m) return tidy(m[2]) + ', ' + m[1].toLowerCase();
  return '';
}
function regOf(s) {
  const m = /(БИН|ИИН|ИНН|BIN|TIN|IIN|ОГРН|рег\.?\s*№|рег\.?\s*номер|reg\.?\s*no\.?|registration\s+(?:number|no\.?))\s*[:№#.]*\s*(?:(БИН|ИИН|ИНН|BIN|TIN|IIN)\s*[:№]?\s*)?(\d(?:[\d ]{7,14})\d)(?!\d)/i.exec(s);
  if (!m) return null;
  const digits = m[3].replace(/\s/g, '');
  if (digits.length < 9 || digits.length > 13) return null;
  const lab = (m[2] || m[1]).toUpperCase();
  let kind = /БИН|BIN/.test(lab) ? 'БИН' : /ИИН|IIN/.test(lab) ? 'ИИН' : /ИНН|TIN/.test(lab) ? 'ИНН' : /ОГРН/.test(lab) ? 'ОГРН' : '';
  if (!kind) kind = digits.length === 12 ? 'БИН' : digits.length === 9 ? 'ИНН' : '';
  return { kind, digits, text: kind ? kind + ' ' + digits : digits };
}
// Several accounts (KZT, USD, EUR...): export contracts are paid in dollars, so the USD one wins.
function ibanOf(s) {
  const re = /\b([A-Z]{2}\d{2}[A-Z0-9]{11,30}?)(USD|EUR|KZT|RUB|CNY)?\b/g;
  let m; const all = [];
  while ((m = re.exec(s))) {
    const v = m[1]; if (v.startsWith('KZ') && v.length !== 20) continue;
    const cur = m[2] || ((/^[ \t]*\(?(USD|EUR|KZT|RUB|CNY)\)?/.exec(s.slice(m.index + m[0].length)) || [])[1]) || '';
    all.push({ v, cur });
  }
  if (!all.length) return '';
  return (all.find(x => x.cur === 'USD') || all[0]).v;
}
const accountOf = s => { const m = /(?:р\/с|р\.\s?с\.|расч[её]тный\s+сч[её]т|сч[её]т|account(?:\s+no\.?|\s+number)?)\s*[:№#]?\s*(\d{20})(?!\d)/i.exec(s); return m ? m[1] : ''; };
const swiftOf = s => { const m = /(?:SWIFT|BIC|БИК)[\s:()\/A-Za-zА-Яа-я-]{0,14}?\b([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/.exec(s); return m ? m[1] : ''; };
function bankOf(s) {
  let m = /(?:^|\n|;|\t)[ \t]*(?:банк(?:\s+получателя)?|наименование\s+банка|bank(?:\s+name)?|beneficiary(?:'s)?\s+bank)(?![а-яёa-z])[ \t]*[:\-]?[ \t]*([^\n;\t]{3,90})/i.exec(s);
  if (m && !/^(реквизит|details)/i.test(m[1])) return tidy(m[1]);
  m = /(?:^|[\s,(])банк\s+((?:АО|АКБ|ПАО|ЧАКБ|ОАО|JSC)\s*«[^»]{2,60}»)/i.exec(s);
  if (m) return m[1];
  m = /((?:АО|АКБ|ПАО|ЧАКБ|ОАО|JSC)\s*«[^»]*(?:bank|банк)[^»]*»)/i.exec(s);
  return m ? m[1] : '';
}
const addressOf = s => { const m = /(?:^|\n|;|\t)[ \t]*(?:юридический\s+адрес|юр\.\s*адрес|почтовый\s+адрес|фактический\s+адрес|адрес|legal\s+address|registered\s+address|address)[ \t]*[:\-][ \t]*([^\n\t]{4,140})/i.exec(s); return m ? tidy(m[1]) : ''; };
const emailOf = s => { const m = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(s); return m ? m[0].toLowerCase() : ''; };
const basisOf = s => { const m = /действующ[а-яё]*\s+на\s+основании\s+([^,\n.]{3,40})/i.exec(s); return m ? tidy(m[1]) : ''; };

/* Everything about one party found in a piece of text. */
function details(seg, name) {
  const d = {};
  const nm = name || (names(seg)[0] || {}).name;
  if (nm) d.name = nm;
  const reg = regOf(seg); if (reg) { d.reg = reg.text; d.regDigits = reg.digits; d.regKind = reg.kind; }
  const iban = ibanOf(seg); if (iban) d.iban = iban;
  const acc = accountOf(seg); if (acc) d.account = acc;
  const sw = swiftOf(seg); if (sw) d.swift = sw;
  const bank = bankOf(seg); if (bank) d.bank = bank;
  const addr = addressOf(seg); if (addr) d.address = addr;
  const city = cityOf(addr); if (city) d.city = city;
  const mail = emailOf(seg); if (mail) d.email = mail;
  const rep = repOf(seg); if (rep) d.rep = rep;
  const basis = basisOf(seg); if (basis) d.basis = basis;
  let country = '';
  const par = nm ? new RegExp('\\(\\s*([^,()]{3,30})[,)]').exec(seg.slice(seg.indexOf(nm) + nm.length, seg.indexOf(nm) + nm.length + 60)) : null;
  if (par) country = countryIn(par[1]);
  if (!country) country = countryIn(addr);
  if (!country && iban) country = { KZ: 'Казахстан', UZ: 'Узбекистан', KG: 'Кыргызстан', AM: 'Армения', TJ: 'Таджикистан' }[iban.slice(0, 2)] || '';
  if (!country && reg) country = reg.kind === 'БИН' || reg.kind === 'ИИН' ? 'Казахстан' : (reg.kind === 'ИНН' && reg.digits.length === 9 ? 'Узбекистан' : '');
  if (country) d.country = country;
  return d;
}
const merge = (a, b) => { for (const k of Object.keys(b)) if (b[k] && !a[k]) a[k] = b[k]; return a; };
const sideOf = w => new RegExp('^(?:' + SUP + ')$', 'i').test(w) ? 'supplier' : 'buyer';

/* Blocks under a role line ("Поставщик:", "Seller / Exporter:", a column headed BUYER). */
function roleBlocks(text) {
  const lines = text.split('\n');
  const head = new RegExp('^\\s*(?:\\d+[.)]\\s*)?((?:' + SUP + '|' + BUY + ')(?:\\s*[\\/,]\\s*(?:' + SUP + '|' + BUY + '))*)\\s*(?:\\(\\s*[^)]{0,30}\\))?\\s*(?::\\s*(.*))?$', 'i');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = head.exec(lines[i]);
    if (!m) continue;
    const sides = new Set(m[1].split(/\s*[\/,]\s*/).map(sideOf));
    if (sides.size !== 1) continue;
    const got = m[2] && m[2].trim() ? [m[2].trim()] : [];
    let j = i + 1;
    for (; j < lines.length && got.length < 14; j++) {
      const l = lines[j];
      if (head.test(l)) break;
      if (!l.trim()) { if (got.length) break; continue; }
      if (/^\s*(\d+\.\d+|статья|article|раздел|section)(?![a-zа-яё])/i.test(l)) break;
      got.push(l);
    }
    out.push({ role: [...sides][0], text: got.join('\n') });
    i = j - 1;
  }
  return out;
}

/* ---------- goods and terms ---------- */
function hsNorm(raw) {
  const d = raw.replace(/\D/g, '').slice(0, 10);
  if (d.length < 4) return '';
  const known = [];
  const R = root.RULES;
  if (R) for (const c of Object.values(R.categories)) for (const h of c.hs_codes || []) known.push(h.code);
  const hit = known.filter(k => d.startsWith(k.replace(/\D/g, ''))).sort((a, b) => b.length - a.length)[0];
  if (hit) return hit;
  return d.length >= 6 ? d.slice(0, 4) + '.' + d.slice(4, 6) : d.slice(0, 4);
}
function categoryOf(hs) {
  const R = root.RULES;
  if (!R || !hs) return '';
  for (const [k, c] of Object.entries(R.categories)) if ((c.hs_codes || []).some(h => h.code.slice(0, 4) === hs.slice(0, 4))) return k;
  return '';
}
const num = s => { s = String(s).replace(/[\s\u00a0\u202f]/g, ''); if (/,\d{1,3}$/.test(s) && !/\./.test(s)) s = s.replace(',', '.'); s = s.replace(/,/g, ''); const v = parseFloat(s); return isFinite(v) ? String(v) : ''; };
const unitNorm = u => /^(кг|kg|килограмм)/i.test(u) ? 'кг' : /^(шт|pcs|штук)/i.test(u) ? 'шт' : /^(тонн|ton|tonne|mt|т)/i.test(u) ? 'т' : '';
const LINE = '(?:^|\\n)[ \\t]*(?:\\d+(?:\\.\\d+)*\\.?[ \\t]*)?';
function goodsOf(t) {
  const g = {};
  let m = /(?:ТН\s*ВЭД(?:\s*ЕАЭС)?|ТНВЭД|(?<![A-Za-z])HS(?![A-Za-z])(?:\s*code)?|H\.S\.(?:\s*code)?)[^\d\n]{0,25}(\d{4}(?:[ .]?\d){0,6})/i.exec(t);
  if (m) { const hs = hsNorm(m[1]); if (hs) { g.hs = hs; const cat = categoryOf(hs); if (cat) g.category = cat; } }
  m = new RegExp(LINE + '(?:наименование\\s+(?:товара|продукции)|товар|description\\s+of\\s+goods|goods\\s+description|description|goods|product)[^\\t\\n:]{0,60}?[:\\t][ \\t]*([^\\t\\n]{3,140})', 'i').exec(t);
  if (m) { const v = tidy(m[1].split(/,\s*(?=(?:код|hs|количество|кол-во|quantity|qty|цена|price)(?![a-zа-яё]))/i)[0]); if (v && !/^\d+$/.test(v)) g.name = v; }
  m = /(?:страна\s+происхождения|country\s+of\s+origin)[^\t\n:]{0,40}?[:\t][ \t]*([^\t\n,;]+)/i.exec(t);
  if (m && countryIn(m[1])) g.origin = countryIn(m[1]);
  m = /(?:количество|кол-во|quantity|qty|net\s+weight|вес\s+нетто)[^\d\n]{0,40}?(\d[\d \u00a0\u202f]*(?:[.,]\d+)?)[ \t]*(кг|kg|килограмм[а-яё]*|тонн[а-яё]*|tonnes?|tons?|mt|т\.?|шт\.?|pcs|штук)(?![a-zа-яё])/i.exec(t);
  if (m) { const q = num(m[1]), u = unitNorm(m[2]); if (q && Number(q) > 0) { g.quantity = q; if (u) g.unit = u; } }
  m = /(?:цена\s+за\s+(?:единицу|ед\.?|1\s*(?:кг|kg|т|шт))|unit\s+price|price\s+per\s+(?:kg|unit|ton|tonne))[^\d\n]{0,40}?(\d[\d \u00a0]*(?:[.,]\d+)?)/i.exec(t)
    || /(\d+[.,]\d{1,4})\s*(?:USD|EUR|KZT|\$|долл[а-яё]*)?\s*(?:\/|per|за)\s*(?:кг|kg)(?![a-zа-яё])/i.exec(t);
  if (m) { const p = num(m[1]); if (p && Number(p) > 0) g.unit_price = p; }
  const count = {};
  const bump = (c, n) => { count[c] = (count[c] || 0) + n; };
  bump('USD', (t.match(/\bUSD\b|доллар[а-яё]*\s+США|US\s+dollars?|\$/gi) || []).length);
  bump('EUR', (t.match(/\bEUR\b|евро(?![а-яё])/gi) || []).length);
  bump('KZT', (t.match(/\bKZT\b|тенге(?![а-яё])/gi) || []).length);
  const cur = Object.entries(count).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1])[0];
  if (cur) g.currency = cur[0];
  m = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/.exec(t);
  if (m) {
    g.incoterms = m[1];
    const after = new RegExp('\\b' + m[1] + '[ \\t]+((?:г\\.\\s*)?[A-ZА-ЯЁ][^\\n(,;\\t]{1,60})').exec(t);
    if (after && !/^(incoterms|инкотермс|delivered|free|ex works|carriage|cost)/i.test(after[1])) g.place = tidy(after[1]);
  }
  m = /(?:место\s+поставки|пункт\s+назначения|место\s+назначения|delivery\s+place|place\s+of\s+delivery|destination)[^\t\n:]{0,80}?[:\t][ \t]*([^\t\n]{3,140})/i.exec(t);
  if (m) g.place = tidy(m[1]);
  if (/30\s*%[^\n]{0,220}?70\s*%/.test(t)) g.preset = '30_70';
  else if (/50\s*%[^\n]{0,220}?50\s*%/.test(t)) g.preset = '50_50';
  else if (/100\s*%\s*(?:\([^)]*\)\s*)?(?:предоплат|prepay|advance)/i.test(t)) g.preset = 'prepay_100';
  else if (/аккредитив|letter\s+of\s+credit|\bL\/C\b/i.test(t)) g.preset = 'lc';
  else if (/эскроу|escrow/i.test(t)) g.preset = 'escrow';
  else if (/(?:net|отсрочк[а-яё]*)\s*30\b|30\s+(?:calendar\s+)?days\s+after\s+delivery/i.test(t)) g.preset = 'net_30';
  const tr = { road: (t.match(/\bCMR\b|автомобил|автотранспорт|\btrucks?\b|\broad\b/gi) || []).length,
    rail: (t.match(/ж\/д|железнодорож|railway|\brail\b|СМГС/gi) || []).length,
    sea_air: (t.match(/морск|коносамент|bill\s+of\s+lading|\bsea\b|авиа|air\s+waybill/gi) || []).length };
  const best = Object.entries(tr).sort((a, b) => b[1] - a[1])[0];
  if (best[1] > 0) g.transport = best[0];
  return g;
}

/* ---------- the parties ---------- */
function extract(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
    // full legal forms, as in requisites sheets, to the short ones the names are matched by
    .replace(/Товарищество\s+с\s+ограниченной\s+ответственностью/gi, 'ТОО').replace(/Общество\s+с\s+ограниченной\s+ответственностью/gi, 'ООО')
    .replace(/Акционерное\s+общество/gi, 'АО').replace(/Limited\s+Liability\s+Partnership/gi, 'LLP').replace(/Limited\s+Liability\s+Company/gi, 'LLC');
  const res = { supplier: {}, buyer: {}, any: {}, goods: goodsOf(t) };
  // 1. blocks under a role line (requisites, invoice headers): the most reliable
  for (const b of roleBlocks(t)) merge(res[b.role], details(b.text));
  // 2. the preamble: "ТОО «X» ..., именуемое в дальнейшем «Поставщик», в лице ..."
  const ns = names(t);
  const roleRe = new RegExp('(?:именуем[а-яё]*\\s+(?:в\\s+дальнейшем\\s+)?|hereinafter(?:\\s+referred\\s+to\\s+as)?\\s+(?:the\\s+)?|далее\\s*[-,]?\\s*)[«"“]?(' + SUP + '|' + BUY + ')', 'i');
  ns.forEach((n, i) => {
    const stop = Math.min(i + 1 < ns.length ? ns[i + 1].index : t.length, n.index + 600);
    const seg = t.slice(n.index, stop);
    const r = roleRe.exec(seg);
    if (r && r.index < 320) merge(res[sideOf(r[1])], details(seg, n.name));
  });
  // 3. no roles anywhere: each company with what follows it, roles guessed from the country
  if (!res.supplier.name && !res.buyer.name && ns.length) {
    const seen = [];
    ns.forEach((n, i) => {
      if (seen.includes(n.name) || seen.length >= 2) return;
      seen.push(n.name);
      const seg = t.slice(n.index, Math.min(i + 1 < ns.length ? ns[i + 1].index : t.length, n.index + 800));
      const d = details(seg, n.name);
      // the same company again (a requisites sheet in Russian and English): same tax ID, skip it
      const prev = res.supplier.name ? res.supplier : null;
      if (prev && d.regDigits && prev.regDigits === d.regDigits) { seen.pop(); return; }
      const kz = d.country === 'Казахстан', other = d.country && !kz;
      const role = kz && !res.supplier.name ? 'supplier' : other && !res.buyer.name ? 'buyer' : (!res.supplier.name ? 'supplier' : 'buyer');
      merge(res[role], d);
    });
    if (seen.length === 1) res.any = res.supplier.name ? res.supplier : res.buyer;
  }
  if (!res.supplier.name && !res.buyer.name && !ns.length) res.any = details(t);
  return res;
}

/* ---------- the drop zone ---------- */
function zoneHtml() {
  const t = k => (root.UI ? root.UI.t(k) : k);
  return `<div class="drop" data-drop tabindex="0" role="button" aria-label="${t('dropTitle')}">
    <input type="file" class="drop-file" accept=".docx,.txt,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,application/pdf" multiple hidden>
    <p class="drop-t">${t('dropTitle')}</p><p class="small">${t('dropNote')}</p></div>`;
}
/* One listener per page: a click or Enter opens the file picker, a drop takes the files. */
function zone(scope, onFiles) {
  const find = e => e.target && e.target.closest ? e.target.closest('[data-drop]') : null;
  const pick = z => { const f = z.querySelector('.drop-file'); if (f) f.click(); };
  scope.addEventListener('click', e => { const z = find(e); if (z && !e.target.closest('.drop-file')) pick(z); });
  scope.addEventListener('keydown', e => { const z = find(e); if (z && (e.key === 'Enter' || e.key === ' ') && e.target === z) { e.preventDefault(); pick(z); } });
  scope.addEventListener('change', e => { if (e.target.classList && e.target.classList.contains('drop-file')) { const files = [...(e.target.files || [])]; e.target.value = ''; if (files.length) onFiles(files, find(e)); } });
  scope.addEventListener('dragover', e => { const z = find(e); if (!z) return; e.preventDefault(); z.classList.add('over'); });
  scope.addEventListener('dragleave', e => { const z = find(e); if (z && !z.contains(e.relatedTarget)) z.classList.remove('over'); });
  scope.addEventListener('drop', e => { const z = find(e); if (!z) return; e.preventDefault(); z.classList.remove('over'); const files = [...((e.dataTransfer && e.dataTransfer.files) || [])]; if (files.length) onFiles(files, z); });
}
/* Read all files: the texts, and how many were PDF or something else. */
async function readAll(files) {
  const got = await Promise.all(files.map(read));
  return { texts: got.filter(x => x.text).map(x => x.text), pdf: got.filter(x => x.kind === 'pdf').length,
    other: got.filter(x => x.kind === 'other' || x.kind === 'error').length, count: got.length };
}

const PREFILL = { read, readAll, extract, docxText, zone, zoneHtml, names, details, goodsOf };
if (typeof module !== 'undefined' && module.exports) module.exports = PREFILL;
root.PREFILL = PREFILL;
})(typeof window !== 'undefined' ? window : globalThis);
