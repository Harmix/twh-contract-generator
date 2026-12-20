/* Применяет db/schema.sql к базе Neon. Запускается при каждой сборке Vercel
 * (buildCommand в vercel.json); схема идемпотентна, повторный запуск безопасен.
 * Без DATABASE_URL (локально, в форке) пропускает шаг и не роняет сборку.
 * apply(query) экспортируется для тестов: query(text) выполняет одно выражение. */
const fs = require('fs');
const path = require('path');

function statements() {
  const text = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
    .split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  return text.split(/;\s*(?:\n|$)/).map(s => s.trim()).filter(Boolean);
}

async function apply(query) {
  const stmts = statements();
  for (const s of stmts) await query(s);
  return stmts.length;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) { console.log('migrate: DATABASE_URL не задан, пропускаю'); return; }
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(url);
  const k = await apply(s => sql.query(s));
  console.log(`migrate: применено ${k} выражений`);
}

module.exports = { apply, statements };
if (require.main === module) main().catch(e => { console.error('migrate:', e.message); process.exit(1); });
