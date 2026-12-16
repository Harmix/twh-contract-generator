/* Применяет db/schema.sql к базе Neon. Запускается при каждой сборке Vercel
 * (buildCommand в vercel.json); схема идемпотентна, повторный запуск безопасен.
 * Без DATABASE_URL (локально, в форке) пропускает шаг и не роняет сборку. */
const fs = require('fs');
const path = require('path');

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) { console.log('migrate: DATABASE_URL не задан, пропускаю'); return; }
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(url);
  const text = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
    .split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  const stmts = text.split(/;\s*(?:\n|$)/).map(s => s.trim()).filter(Boolean);
  for (const s of stmts) await sql.query(s);
  console.log(`migrate: применено ${stmts.length} выражений`);
}

main().catch(e => { console.error('migrate:', e.message); process.exit(1); });
