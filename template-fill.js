/* TWH: fill a company's own Word template (.docx) with deal data.
 *
 * In the template, write {{label}} where a value goes, for example {{buyer_name}} or
 * {{contract_number}}. For a table of goods, write {{item.name}}, {{item.qty}} and so on in
 * one table row: that row is repeated once per item. The labels a deal gives are listed by
 * DEAL.templateValues (deal-engine.js) and in README.
 *
 * Nothing leaves the browser: the template is read, filled and saved on this computer.
 * Works in the browser (JSZip global) and in Node (tests).
 */
(function () {
const Zip = (typeof JSZip !== 'undefined') ? JSZip : (typeof require !== 'undefined' ? require('./jszip.min.js') : null);

const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = v => String(v).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const TOKEN = /\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}/g;

/* Word often splits typed text into several runs, so a label can arrive as "{{buy" + "er_name}}".
 * Where a paragraph holds a label broken like that, its text is joined into the first run.
 * Paragraphs without labels keep their runs and formatting as they are. */
function joinSplitLabels(xml) {
  return xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, p => {
    const texts = [...p.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g)].map(m => m[1]);
    const whole = texts.join('');
    if (!whole.includes('{{')) return p;
    if (texts.every(t => (t.match(/\{\{/g) || []).length === (t.match(/\}\}/g) || []).length)) return p;
    let first = true;
    return p.replace(/<w:t(?: [^>]*)?>[\s\S]*?<\/w:t>/g, () => {
      if (first) { first = false; return `<w:t xml:space="preserve">${whole}</w:t>`; }
      return '<w:t></w:t>';
    });
  });
}

function put(xml, values) {
  return xml.replace(TOKEN, (m, key) => {
    const v = key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), values);
    return (v == null || typeof v === 'object') ? m : esc(v);
  });
}

/* A table row with {{item.*}} labels is repeated for each item. */
function repeatRows(xml, items) {
  return xml.replace(/<w:tr[ >][\s\S]*?<\/w:tr>/g, row => {
    if (!/\{\{\s*item\./.test(row)) return row;
    return (items || []).map(it => put(row, { item: it })).join('');
  });
}

function fillXml(xml, values) {
  let x = joinSplitLabels(xml);
  x = repeatRows(x, values.items);
  return put(x, values);
}

/* Labels the template uses that the values don't fill: shown to the person, never guessed. */
function missingIn(xml, values) {
  const x = joinSplitLabels(xml);
  const out = new Set();
  for (const m of x.matchAll(TOKEN)) {
    const key = m[1];
    if (key.startsWith('item.')) { const k = key.slice(5); if (!(values.items || []).length || !(k in values.items[0])) out.add(key); continue; }
    if (values[key] == null || typeof values[key] === 'object') out.add(key);
  }
  return [...out];
}

const PARTS = /^word\/(document|header\d*|footer\d*)\.xml$/;

async function fill(data, values) {
  if (!Zip) throw new Error('JSZip is not loaded');
  const zip = await Zip.loadAsync(data);
  if (!zip.file('word/document.xml')) throw new Error('This is not a Word .docx file');
  const missing = new Set();
  for (const name of Object.keys(zip.files)) {
    if (!PARTS.test(name)) continue;
    const xml = await zip.file(name).async('string');
    missingIn(xml, values).forEach(k => missing.add(k));
    zip.file(name, fillXml(xml, values));
  }
  const type = (typeof window !== 'undefined') ? 'blob' : 'nodebuffer';
  const out = await zip.generateAsync({ type, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  return { file: out, missing: [...missing] };
}

/* Labels found in a template, to show which ones it uses. */
async function labels(data) {
  const zip = await Zip.loadAsync(data);
  const found = new Set();
  for (const name of Object.keys(zip.files)) {
    if (!PARTS.test(name)) continue;
    const xml = joinSplitLabels(await zip.file(name).async('string'));
    for (const m of xml.matchAll(TOKEN)) found.add(m[1]);
  }
  return [...found];
}

const TEMPLATE = { fill, fillXml, labels, missingIn, unesc };
if (typeof module !== 'undefined' && module.exports) module.exports = TEMPLATE;
if (typeof window !== 'undefined') window.TEMPLATE = TEMPLATE;
})();
