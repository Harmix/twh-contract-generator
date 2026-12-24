/* POST /api/auth/invite {token}           -> {invite: {name, email, member_role, company_name}}
 *   or, for another company called into a private workspace (api/partners.js),
 *   {invite: {kind: 'company', email, role, company_name, from}}; it goes on to /api/auth/signup.
 * POST /api/auth/invite {token, password} -> {token, account}: sets the password, signs in and
 *   uses the invite up. The token travels in the body and in the link's #fragment, never in a
 *   server address, so it does not end up in logs. */
const L = require('../_lib.js');

module.exports = L.route({
  async POST(req) {
    const b = await L.readBody(req);
    const hash = L.sha256(String(b.token || ''));
    const rows = await L.q(`select a.id, a.name, a.email, a.company_id, a.member_role, a.workspace_id
      from twh_demo_invites i join twh_demo_accounts a on a.id = i.account_id
      where i.token_hash = $1 and i.expires_at > now() and a.pass_hash is null`, [hash]);
    if (!rows[0]) {
      const c = b.password === undefined && (await L.q('select email, role, company_name, workspace_id from twh_company_invites where token_hash = $1 and expires_at > now()', [hash]))[0];
      if (!c) throw new L.ApiError(404, 'bad_invite');
      const ws = await L.loadWorkspace(c.workspace_id);
      return { body: { invite: { kind: 'company', email: c.email, role: c.role, company_name: c.company_name, from: L.MARKET.company(ws.data, ws.data.private.owner_id).name } } };
    }
    if (b.password === undefined) {
      const ws = await L.loadWorkspace(rows[0].workspace_id), c = L.MARKET.company(ws.data, rows[0].company_id);
      return { body: { invite: { name: rows[0].name, email: rows[0].email, member_role: rows[0].member_role, company_name: c ? c.name : '' } } };
    }
    const password = String(b.password);
    if (password.length < 8) throw new L.ApiError(400, 'weak_password');
    if (password.length > 200) throw new L.ApiError(400, 'long_password');
    const pass = await L.hashPassword(password);
    // deleting the invite and setting the password in one statement: a link works once
    const done = await L.q(`with used as (delete from twh_demo_invites where token_hash = $1 and expires_at > now() returning account_id)
      update twh_demo_accounts a set pass_hash = $2 from used where a.id = used.account_id and a.pass_hash is null
      returning a.id, a.email, a.name, a.company_id, a.is_demo, a.member_role`, [hash, pass]);
    if (!done[0]) throw new L.ApiError(404, 'bad_invite');
    return { body: { token: await L.createSession(done[0].id), account: L.publicAccount(done[0]) } };
  }
});
