/* Адрес базы. Прод работает с основной базой, превью-сборки Vercel с отдельной базой
 * twh_preview в том же проекте Neon, чтобы проверка новой версии не трогала живые данные.
 * Создаёт её db/migrate.js при первой превью-сборке. */
const PREVIEW_DB = 'twh_preview';
const isPreview = env => (env || process.env).VERCEL_ENV === 'preview';
function dbUrl(env) {
  env = env || process.env;
  if (!env.DATABASE_URL || !isPreview(env)) return env.DATABASE_URL || '';
  const u = new URL(env.DATABASE_URL);
  u.pathname = '/' + PREVIEW_DB;
  return u.toString();
}
module.exports = { dbUrl, isPreview, PREVIEW_DB };
