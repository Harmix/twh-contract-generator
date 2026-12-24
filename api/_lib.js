/* Shared code for the deal room API: database, sessions, passwords, JSON in and out.
 * Vercel does not route files whose name starts with "_", so this is not an endpoint.
 *
 * Trust model: the server runs every command itself (api/command.js) for the company and the
 * role stored with the account, and sends each company only what commands.js view() allows.
 * The browser never sends a workspace, only a command name and its arguments.
 * Workspaces: 'main' is the shared demo with made up companies, which a demo account can reset.
 * Everyone who signs up gets a private workspace of their own; another company gets into it only
 * through an invite (api/partners.js). The workspace comes from the session, never from the request.
 * Passwords are hashed with scrypt and a random salt per user. Sessions are random tokens
 * that live in one browser tab (sessionStorage) and come back as "Authorization: Bearer";
 * the database keeps only their sha256.
 *
 * Only the twh_* tables are read or written here. */
const crypto = require('crypto');
const DEAL = require('../deal-engine.js');
const MARKET = require('../rfq-engine.js');
const SEED = require('../deal/seed.js');
const CMD = require('../commands.js');
const { dbUrl } = require('../db/url.js');

const WS_ID = 'main';
const MAX_BODY = 2 * 1024 * 1024;
const SESSION_DAYS = 30;

/* ---------- database ---------- */
let injected = null;
let neonSql = null;
/* Tests pass a function (text, params) => rows, for example over PGlite. */
function setQuery(fn) { injected = fn; }
const dbReady = () => !!(injected || process.env.DATABASE_URL);
async function q(text, params) {
  if (injected) return injected(text, params || []);
  if (!neonSql) { const { neon } = require('@neondatabase/serverless'); neonSql = neon(dbUrl()); }
  return neonSql.query(text, params || []);
}

/* ---------- responses ---------- */
class ApiError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(obj));
}
/* Same origin only: a browser request from another site is refused. Requests without
   an Origin header (same-origin GET, curl) pass; the token is still required where it matters. */
function sameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  let host;
  try { host = new URL(origin).host; } catch (e) { return false; }
  const want = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return !!want && host === want;
}
const query = req => new URL(req.url || '/', 'http://local').searchParams;

async function readBody(req) {
  const parse = s => {
    if (!s) return {};
    try { return JSON.parse(s); } catch (e) { throw new ApiError(400, 'bad_json'); }
  };
  let pre;
  try { pre = req.body; } catch (e) { throw new ApiError(400, 'bad_json'); } // Vercel parses JSON lazily and may throw
  if (pre != null) {
    if (Buffer.isBuffer(pre)) return parse(pre.toString('utf8'));
    if (typeof pre === 'string') return parse(pre);
    if (typeof pre === 'object') return pre;
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new ApiError(413, 'too_large');
    chunks.push(c);
  }
  return parse(Buffer.concat(chunks).toString('utf8'));
}

/* route({ GET, POST, PUT }) gives one Vercel handler with the checks every endpoint needs. */
function route(methods) {
  return async (req, res) => {
    try {
      if (!sameOrigin(req)) return send(res, 403, { error: 'cross_origin' });
      const fn = methods[req.method];
      if (!fn) { res.setHeader('Allow', Object.keys(methods).join(', ')); return send(res, 405, { error: 'method' }); }
      if (!dbReady()) return send(res, 503, { error: 'no_database' });
      const out = await fn(req, res);
      send(res, out.status || 200, out.body);
    } catch (e) {
      if (e instanceof ApiError) return send(res, e.status, Object.assign({ error: e.code }, e.extra || {}));
      console.error('api:', e && (e.code || ''), e && e.message);
      send(res, 500, { error: 'server' });
    }
  };
}

/* ---------- passwords: scrypt, random salt per user, constant time compare ---------- */
const SCRYPT = { N: 16384, r: 8, p: 1, len: 64 };
const scrypt = (pw, salt, o) => new Promise((ok, ko) =>
  crypto.scrypt(pw, salt, o.len, { N: o.N, r: o.r, p: o.p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? ko(e) : ok(k))));
const normPw = pw => String(pw).normalize('NFKC');
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(normPw(pw), salt, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}
const DUMMY_SALT = crypto.randomBytes(16);
async function verifyPassword(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    await scrypt(normPw(pw || ''), DUMMY_SALT, SCRYPT); // same work for unknown emails
    return false;
  }
  const o = { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) };
  const want = Buffer.from(parts[5], 'base64');
  const got = await scrypt(normPw(pw || ''), Buffer.from(parts[4], 'base64'), Object.assign(o, { len: want.length }));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/* ---------- sessions: one random token per browser tab ---------- */
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
async function createSession(accountId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await q(`insert into twh_demo_sessions (token_hash, account_id, expires_at)
           values ($1, $2, now() + make_interval(days => $3::int))`, [sha256(token), accountId, SESSION_DAYS]);
  return token;
}
function bearer(req) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(String(req.headers.authorization || '').trim());
  return m ? m[1] : null;
}
const publicAccount = r => ({ id: r.id, email: r.email, name: r.name || '', company_id: r.company_id || '', is_demo: !!r.is_demo, member_role: r.member_role || 'lawyer' });
async function session(req) {
  const token = bearer(req);
  if (!token) return null;
  const rows = await q(`select a.id, a.email, a.name, a.company_id, a.is_demo, a.member_role, a.owner_id, a.workspace_id
                        from twh_demo_sessions s join twh_demo_accounts a on a.id = s.account_id
                        where s.token_hash = $1 and s.expires_at > now()`, [sha256(token)]);
  return rows[0] ? { account: publicAccount(rows[0]), ownerId: rows[0].owner_id || rows[0].id, wsId: rows[0].workspace_id, tokenHash: sha256(token) } : null;
}
async function needSession(req) {
  const s = await session(req);
  if (!s) throw new ApiError(401, 'signed_out');
  return s;
}

/* The admin of the company that owns this private workspace. */
async function needOwner(req) {
  const s = await needSession(req);
  const ws = await loadWorkspace(s.wsId);
  if (!ws.data.private || ws.data.private.owner_id !== s.account.company_id || s.account.member_role !== 'admin') throw new ApiError(403, 'not_allowed');
  return { s, ws };
}

/* ---------- workspaces ---------- */
const nowIso = () => new Date().toISOString();
function demoEmail(c) {
  const host = String(c.email || '').split('@')[1] || 'company';
  return host.split('.')[0].replace(/-demo$/, '') + '.' + c.role + '@example.com';
}
const demoName = c => String(c.rep || '').split(',')[0].trim();
/* One demo account per seed company, plus a lawyer where the seed names one. i is the company's place in the seed. */
const demoAccounts = () => SEED.companies.flatMap((c, i) => [{ email: demoEmail(c), name: demoName(c), company: c, member_role: 'coordinator', i }]
  .concat(c.lawyer ? [{ email: demoEmail(c).replace('@', '.lawyer@'), name: c.lawyer, company: c, member_role: 'lawyer', i }] : []));
const insertDemo = accs => q(`insert into twh_demo_accounts (email, name, company_id, company, is_demo, member_role)
  select x.email, x.name, x.company_id, x.company, true, x.member_role
  from jsonb_to_recordset($1::jsonb) as x(email text, name text, company_id text, company jsonb, member_role text)
  on conflict (email) do nothing`, [JSON.stringify(accs)]);
async function readWorkspace(id) {
  const r = await q('select version, data from twh_demo_workspace where id = $1', [id]);
  return r[0] ? { version: Number(r[0].version), data: r[0].data } : null;
}
async function readVersion(id) {
  const r = await q('select version from twh_demo_workspace where id = $1', [id]);
  return r[0] ? Number(r[0].version) : null;
}
/* First use: the workspace from the same SEED the page uses, and one demo account per
   seed company (no password). Safe to race: both inserts skip rows that already exist. */
async function ensureSeeded() {
  const cur = await readWorkspace(WS_ID);
  if (cur) return cur;
  const W = MARKET.createWorkspace(SEED, nowIso());
  await q(`insert into twh_demo_workspace (id, version, data) values ($1, 1, $2::jsonb) on conflict (id) do nothing`, [WS_ID, JSON.stringify(W)]);
  await insertDemo(demoAccounts().map(a => Object.assign(a, { company_id: W.companies[a.i].id })));
  return readWorkspace(WS_ID);
}
/* The demo is made on first use; a private workspace is made at sign-up and must be there. */
async function loadWorkspace(id) {
  if (id === WS_ID) return ensureSeeded();
  const ws = await readWorkspace(id);
  if (!ws) throw new ApiError(404, 'no_workspace');
  return ws;
}
/* After the seed changes (a renamed demo company gets a new demo email, a company gets a lawyer):
   add the missing demo accounts, linked to the company if it is in the workspace now, and unlink
   demo accounts that no longer match a seed company, so they drop off the list. */
async function syncDemoAccounts(W) {
  const accs = demoAccounts(), emails = accs.map(a => a.email);
  const idOf = a => ((W && W.companies.find(c => c.email === String(a.company.email).toLowerCase())) || {}).id || '';
  await insertDemo(accs.map(a => Object.assign(a, { company_id: idOf(a) })));
  await q(`update twh_demo_accounts set company_id = '' where is_demo and not (email = any($1::text[]))`, [emails]);
}

/* Run change(full workspace) and save the result, again from the newest version if someone saved
   first. change returns the new workspace, or the same object when there is nothing to save. */
async function updateWorkspace(id, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const cur = await loadWorkspace(id);
    const next = change(cur.data);
    if (next === cur.data) return cur;
    const rows = await q(`update twh_demo_workspace set version = version + 1, data = $1::jsonb, updated_at = now()
                          where id = $2 and version = $3 returning version`, [JSON.stringify(next), id, cur.version]);
    if (rows.length) return { version: Number(rows[0].version), data: next };
  }
  throw new ApiError(409, 'busy');
}
const viewFor = (data, account) => CMD.view(data, account.company_id);

/* Registration data kept with the account, so the company comes back after a reset. */
function cleanCompany(p) {
  if (!p || typeof p !== 'object') return {};
  const str = v => String(v == null ? '' : v).slice(0, 300);
  const out = {};
  for (const k of ['role', 'name', 'country', 'reg', 'email', 'rep', 'city', 'address', 'bank', 'iban', 'swift']) out[k] = str(p[k]);
  out.lead_time_days = Number(p.lead_time_days) || 14;
  out.certs = Array.isArray(p.certs) ? p.certs.map(str).slice(0, 20) : [];
  out.export_to = Array.isArray(p.export_to) ? p.export_to.map(str).slice(0, 20) : [];
  return out;
}
const isDealError = e => e instanceof DEAL.DealError || (e && e.constructor && e.constructor.name === 'DealError');

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const normEmail = e => String(e || '').trim().toLowerCase();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

module.exports = {
  q, setQuery, dbReady, ApiError, send, route, query, readBody, sameOrigin,
  hashPassword, verifyPassword, sha256, createSession, bearer, session, needSession, needOwner, publicAccount,
  readVersion, loadWorkspace, ensureSeeded, syncDemoAccounts, demoAccounts, updateWorkspace, viewFor, cleanCompany, isDealError,
  normEmail, EMAIL_RE, UUID_RE, nowIso, MARKET, CMD, SEED, WS_ID
};
