/* The other side of your deals, in a private workspace. Only the admin of the company that owns it.
 * GET    /api/partners                        -> {invites: [{id, email, company_name, role, expires_at}]}, still open
 * POST   /api/partners {company_name, email}  -> {token, invite}: a one-time link, 7 days. A supplier
 *        invites buyers and a buyer invites suppliers. The same email again gives a new link.
 * DELETE /api/partners?id=                    -> {ok}: the link stops working.
 * The invited company registers through /api/auth/signup with this token and the same email. */
const crypto = require('crypto');
const L = require('./_lib.js');
const MAX_OPEN = 50;
const COLS = 'id, email, company_name, role, expires_at';

module.exports = L.route({
  async GET(req) {
    const { s } = await L.needOwner(req);
    return { body: { invites: await L.q(`select ${COLS} from twh_company_invites where workspace_id = $1 and expires_at > now() order by created_at`, [s.wsId]) } };
  },
  async POST(req) {
    const { s, ws } = await L.needOwner(req);
    const b = await L.readBody(req);
    const email = L.normEmail(b.email), name = String(b.company_name || '').trim().slice(0, 200);
    if (name.length < 3) throw new L.ApiError(400, 'company_missing');
    if (!L.EMAIL_RE.test(email) || email.length > 200) throw new L.ApiError(400, 'bad_email');
    if (/@example\.com$/.test(email)) throw new L.ApiError(400, 'email_reserved');
    if ((await L.q('select 1 from twh_demo_accounts where email = $1', [email])).length) throw new L.ApiError(409, 'email_taken');
    const open = await L.q('select count(*) as n from twh_company_invites where workspace_id = $1 and email <> $2 and expires_at > now()', [s.wsId, email]);
    if (Number(open[0].n) >= MAX_OPEN) throw new L.ApiError(400, 'team_full');
    const role = L.MARKET.company(ws.data, s.account.company_id).role === 'supplier' ? 'buyer' : 'supplier';
    const token = crypto.randomBytes(32).toString('base64url');
    const rows = await L.q(`insert into twh_company_invites (token_hash, workspace_id, email, company_name, role) values ($1, $2, $3, $4, $5)
      on conflict (workspace_id, email) do update set token_hash = excluded.token_hash, company_name = excluded.company_name,
        created_at = now(), expires_at = now() + interval '7 days'
      returning ${COLS}`, [L.sha256(token), s.wsId, email, name, role]);
    return { status: 201, body: { token, invite: rows[0] } };
  },
  async DELETE(req) {
    const { s } = await L.needOwner(req);
    const id = String(L.query(req).get('id') || '');
    if (!L.UUID_RE.test(id)) throw new L.ApiError(400, 'bad_invite');
    const rows = await L.q('delete from twh_company_invites where id = $1 and workspace_id = $2 returning id', [id, s.wsId]);
    if (!rows.length) throw new L.ApiError(404, 'bad_invite');
    return { body: { ok: true } };
  }
});
