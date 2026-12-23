/* Применяет db/schema.sql к базе Neon. Запускается при каждой сборке Vercel
 * (buildCommand в vercel.json); схема идемпотентна, повторный запуск безопасен.
 * Без DATABASE_URL (локально, в форке) пропускает шаг и не роняет сборку.
 * apply(query) экспортируется для тестов: query(text) выполняет одно выражение. */
const fs = require('fs');
const path = require('path');
const { dbUrl, isPreview, PREVIEW_DB } = require('./url.js');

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
  const url = dbUrl();
  if (!url) { console.log('migrate: DATABASE_URL не задан, пропускаю'); return; }
  const { neon } = require('@neondatabase/serverless');
  if (isPreview()) {
    const main = neon(process.env.DATABASE_URL);
    const there = await main.query('select 1 from pg_database where datname = $1', [PREVIEW_DB]);
    if (!there.length) {
      // две превью-сборки могут создавать базу одновременно: «уже есть» не ошибка
      try { await main.query(`create database ${PREVIEW_DB}`); } catch (e) { if (e.code !== '42P04' && e.code !== '23505') throw e; }
      console.log(`migrate: создана база ${PREVIEW_DB}`);
    }
  }
  const sql = neon(url);
  const k = await apply(s => sql.query(s));
  console.log(`migrate: применено ${k} выражений, база ${new URL(url).pathname.slice(1)}`);
}

module.exports = { apply, statements };
if (require.main === module) main().catch(e => { console.error('migrate:', e.message); process.exit(1); });
