/* The people of your company. Needs a session.
 * GET    /api/team                       -> {members: [{id, name, email, member_role, joined, you}]}
 * POST   /api/team {name, email, member_role} -> {token, member}: a one-time invite, 7 days.
 *        TWH sends no email: the admin passes the link on. The same email again gives a new link.
 * DELETE /api/team?id=                   -> {ok}: removes a teammate and signs them out.
 * POST and DELETE are for the company's admin; the public demo companies cannot invite. */
const crypto = require('crypto');
const L = require('./_lib.js');
const MAX_TEAM = 20;

/* the account that registered the company and everyone it invited */
const TEAM_SQL = `from twh_demo_accounts where id = $1 or owner_id = $1`;
async function needAdmin(req) {
  const s = await L.needSession(req);
  if (s.account.is_demo) throw new L.ApiError(403, 'demo_team');
  if (s.account.member_role !== 'admin') throw new L.ApiError(403, 'not_allowed');
  return s;
}
const member = (r, me) => ({ id: r.id, name: r.name, email: r.email, member_role: r.member_role, joined: !!r.joined, you: r.id === me });

module.exports = L.route({
  async GET(req) {
    const s = await L.needSession(req);
    const cols = 'select id, name, email, member_role, (is_demo or pass_hash is not null) as joined';
    const rows = s.account.is_demo
      ? await L.q(`${cols} from twh_demo_accounts where is_demo and company_id = $1 order by created_at, email`, [s.account.company_id])
      : await L.q(`${cols} ${TEAM_SQL} order by owner_id nulls first, created_at`, [s.ownerId]);
    return { body: { members: rows.map(r => member(r, s.account.id)) } };
  },
  async POST(req) {
    const s = await needAdmin(req);
    const b = await L.readBody(req);
    const email = L.normEmail(b.email), name = String(b.name || '').trim().slice(0, 120), role = String(b.member_role || '');
    if (!name) throw new L.ApiError(400, 'name_missing');
    if (!L.EMAIL_RE.test(email) || email.length > 200) throw new L.ApiError(400, 'bad_email');
    if (/@example\.com$/.test(email)) throw new L.ApiError(400, 'email_reserved');
    if (!L.CMD.MEMBER_ROLES.includes(role)) throw new L.ApiError(400, 'bad_role');
    const team = await L.q(`select id, email, pass_hash is null as open ${TEAM_SQL}`, [s.ownerId]);
    const again = team.find(r => r.email === email);
    if (again && !again.open) throw new L.ApiError(409, 'email_taken');
    if (!again && team.length >= MAX_TEAM) throw new L.ApiError(400, 'team_full');
    // one statement: insert, or refresh an invite of this same team that nobody accepted yet
    const rows = await L.q(`insert into twh_demo_accounts (email, name, company_id, company, is_demo, member_role, owner_id, workspace_id)
      select $1, $2, o.company_id, '{}'::jsonb, false, $3, o.id, o.workspace_id from twh_demo_accounts o where o.id = $4
      on conflict (email) do update set name = excluded.name, member_role = excluded.member_role
        where twh_demo_accounts.owner_id = $4 and twh_demo_accounts.pass_hash is null
      returning id, name, email, member_role`, [email, name, role, s.ownerId]);
    if (!rows.length) throw new L.ApiError(409, 'email_taken');
    const token = crypto.randomBytes(32).toString('base64url');
    await L.q(`insert into twh_demo_invites (token_hash, account_id) values ($1, $2)
      on conflict (account_id) do update set token_hash = excluded.token_hash, created_at = now(), expires_at = now() + interval '7 days'`, [L.sha256(token), rows[0].id]);
    return { status: 201, body: { token, member: member(rows[0], s.account.id) } };
  },
  async DELETE(req) {
    const s = await needAdmin(req);
    const id = String(L.query(req).get('id') || '');
    if (!L.UUID_RE.test(id) || id === s.account.id) throw new L.ApiError(400, 'bad_member');
    // the account that registered the company has no owner_id, so it can never be removed here
    const rows = await L.q('delete from twh_demo_accounts where id = $1 and owner_id = $2 returning id', [id, s.ownerId]);
    if (!rows.length) throw new L.ApiError(404, 'bad_member');
    return { body: { ok: true } };
  }
});
