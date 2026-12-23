/* GET /api/health — показывает, что функция работает и база Neon доступна.
 * DATABASE_URL подставляет интеграция Neon в Vercel. Секретов в ответе нет. */
const { neon } = require('@neondatabase/serverless');
const { dbUrl } = require('../db/url.js');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const url = dbUrl();
  if (!url) return res.status(503).json({ ok: false, db: 'DATABASE_URL не задан' });
  try {
    const sql = neon(url);
    const [row] = await sql`select now() as now, current_database() as db`;
    const tables = await sql`select table_name from information_schema.tables
                             where table_schema = 'public' order by table_name`;
    res.status(200).json({ ok: true, db: row.db, now: row.now, tables: tables.map(t => t.table_name) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
