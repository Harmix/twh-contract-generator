/* TWH: read a company's own list of buyers from Excel (.xlsx), in the browser.
 *
 * Finds the header row by its words (company, country, address, contact, phone, e-mail,
 * contract, tax ID, account) in Russian or English, then reads one buyer per row.
 * Says for each buyer what a contract or a payment check still needs (tax ID, e-mail,
 * bank account). Nothing is sent anywhere: the list stays in this browser.
 */
(function () {
const Zip = (typeof JSZip !== 'undefined') ? JSZip : (typeof require !== 'undefined' ? require('./jszip.min.js') : null);
const unesc = v => String(v).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const COLS = [
  ['name', /компан|наименован|контрагент|покупател|company|buyer|customer|name/i],
  ['country', /стр?ан|старан|country/i],
  ['reg', /\bбин\b|\bинн\b|иин|рег\.? ?номер|tax ?id|\btin\b|vat|reg/i],
  ['address', /адрес|реквизит|address|details/i],
  ['contact', /контакт|contact/i],
  ['phone', /тел|phone|mobile/i],
  ['email', /e-?mail|почт/i],
  ['contract', /контракт|договор|contract/i],
  ['iban', /iban|иик|сч[её]т|account/i]
];

const colIndex = ref => { const L = ref.replace(/\d+/g, ''); let n = 0; for (const ch of L) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

/* Excel can keep "24 шт" as the number 24 with a cell format 0" шт": read that word too. */
async function formatWords(zip) {
  const f = zip.file('xl/styles.xml');
  if (!f) return [];
  const xml = await f.async('string'), fmt = {};
  for (const m of xml.matchAll(/<numFmt ([^>]*?)\/?>/g)) {
    const id = (m[1].match(/numFmtId="(\d+)"/) || [])[1], code = unesc((m[1].match(/formatCode="([^"]*)"/) || [])[1] || '').split(';')[0];
    const word = (code.match(/"([^"]*)"\s*$/) || [])[1];
    if (id && word) fmt[id] = word;
  }
  const xfs = (xml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || '';
  return [...xfs.matchAll(/<xf ([^>]*?)\/?>/g)].map(m => fmt[(m[1].match(/numFmtId="(\d+)"/) || [])[1]] || '');
}

async function sheetRows(data, opts) {
  const zip = await Zip.loadAsync(data);
  const wordOf = opts && opts.units ? await formatWords(zip) : [];
  const shared = [];
  const ss = zip.file('xl/sharedStrings.xml');
  if (ss) {
    const xml = await ss.async('string');
    for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(unesc([...m[1].matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
  }
  const first = Object.keys(zip.files).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/)))[0];
  if (!first) throw new Error('No sheet found in this file');
  const xml = await zip.file(first).async('string');
  const rows = [];
  for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] || '';
      const ref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1];
      const t = (attrs.match(/t="(\w+)"/) || [])[1];
      let v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (t === 's') v = shared[Number(v)];
      else if (t === 'inlineStr') v = [...body.matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map(x => unesc(x[1])).join('');
      else if (v != null) { v = unesc(v); const w = !t || t === 'n' ? wordOf[Number((attrs.match(/\bs="(\d+)"/) || [])[1])] : ''; if (w) v += ' ' + w.trim(); }
      if (ref) row[colIndex(ref)] = v == null ? '' : String(v).trim();
    }
    rows.push(row);
  }
  return rows;
}

function mapHeader(row) {
  const map = {};
  (row || []).forEach((cell, i) => {
    const txt = String(cell || '').trim();
    if (!txt || /^№$|^n$|^#$/i.test(txt)) return;
    const hit = COLS.find(([key, re]) => !(key in map) && re.test(txt));
    if (hit) map[hit[0]] = i;
  });
  return map;
}

function buyersFrom(rows) {
  let hIdx = -1, map = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const m = mapHeader(rows[i]);
    if (Object.keys(m).length >= 3 && 'name' in m) { hIdx = i; map = m; break; }
  }
  if (hIdx < 0) throw new Error('Could not find the header row (company, country, address...)');
  const out = [];
  for (const row of rows.slice(hIdx + 1)) {
    const get = k => (k in map ? String(row[map[k]] || '').trim() : '');
    const name = get('name');
    if (!name) continue;
    const b = { name, country: get('country'), reg: get('reg'), address: get('address'), contact: get('contact'),
      phone: get('phone').replace(/\.0$/, ''), email: get('email'), contract: get('contract'), iban: get('iban') };
    b.missing = [];
    if (!b.reg) b.missing.push('reg');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.email)) b.missing.push('email');
    if (!b.iban) b.missing.push('bank');
    out.push(b);
  }
  return { columns: Object.keys(map), buyers: out };
}

async function read(data) { return buyersFrom(await sheetRows(data)); }

const BUYERS = { read, buyersFrom, sheetRows };
if (typeof module !== 'undefined' && module.exports) module.exports = BUYERS;
if (typeof window !== 'undefined') window.BUYERS = BUYERS;
})();
