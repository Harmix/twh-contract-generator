/* POST /api/auth/signup {email, password, name, company, invite?}
 * Creates an account and its company. Without an invite the company gets a new private workspace
 * and owns it. With an invite (api/partners.js) it joins the workspace of the company that
 * invited it, on the side and with the email the invite names.
 * That account is the company's admin: it can invite teammates (api/team.js).
 * The company goes through the same engine check as "Add company" in the browser. */
const crypto = require('crypto');
const L = require('../_lib.js');

module.exports = L.route({
  async POST(req) {
    const b = await L.readBody(req);
    const email = L.normEmail(b.email);
    const password = String(b.password || '');
    const name = String(b.name || '').trim().slice(0, 120);
    if (!L.EMAIL_RE.test(email) || email.length > 200) throw new L.ApiError(400, 'bad_email');
    if (/@example\.com$/.test(email)) throw new L.ApiError(400, 'email_reserved');
    if (password.length < 8) throw new L.ApiError(400, 'weak_password');
    if (password.length > 200) throw new L.ApiError(400, 'long_password');
    if (!name) throw new L.ApiError(400, 'name_missing');
    const company = L.cleanCompany(b.company);
    const hash = b.invite ? L.sha256(String(b.invite)) : '';
    const findInvite = async () => {
      const r = (await L.q('select workspace_id, email, role from twh_company_invites where token_hash = $1 and expires_at > now()', [hash]))[0];
      if (!r) throw new L.ApiError(404, 'bad_invite');
      return r;
    };
    const inv = hash ? await findInvite() : null;
    if (inv && inv.email !== email) throw new L.ApiError(400, 'invite_email', { email: inv.email });
    if (inv) company.role = inv.role;
    const taken = await L.q('select 1 from twh_demo_accounts where email = $1', [email]);
    if (taken.length) throw new L.ApiError(409, 'email_taken');
    const passHash = await L.hashPassword(password);

    const saved = JSON.stringify(company), who = [email, name, saved, passHash];
    const register = data => {
      try { return L.MARKET.registerCompany(data, company, L.nowIso()); }
      catch (e) { if (L.isDealError(e)) throw new L.ApiError(400, 'company', { message: e.message }); throw e; }
    };
    const insert = async (sql, params) => {
      try { return await L.q(sql, params); }
      catch (e) { if (e && e.code === '23505') throw new L.ApiError(409, 'email_taken'); throw e; }
    };
    const done = async (row, W) => ({ status: 201, body: { token: await L.createSession(row.id), account: L.publicAccount(row), version: Number(row.version), data: L.viewFor(W, L.publicAccount(row)) } });

    if (!hash) {
      const W = register(L.MARKET.createPrivate());
      const cid = W.companies[0].id;
      W.private.owner_id = cid;
      const rows = await insert(`with ws as (
          insert into twh_demo_workspace (id, version, data) values ($1, 1, $2::jsonb) returning id, version),
        acc as (
          insert into twh_demo_accounts (email, name, company, pass_hash, company_id, is_demo, member_role, workspace_id)
          select $3, $4, $5::jsonb, $6, $7, false, 'admin', ws.id from ws
          returning id, email, name, company_id, is_demo, member_role)
        select acc.*, ws.version from ws, acc`, ['ws_' + crypto.randomUUID(), JSON.stringify(W), ...who, cid]);
      return done(rows[0], W);
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await L.loadWorkspace(inv.workspace_id);
      const W = register(cur.data);
      const c = W.companies[W.companies.length - 1];
      // using up the invite, saving the company and making the account happen together or not at all
      const rows = await insert(`with cur as (select id from twh_demo_workspace where id = $2 and version = $3 for update),
        used as (
          delete from twh_company_invites i using cur where i.token_hash = $1 and i.expires_at > now() and i.workspace_id = cur.id
          returning i.workspace_id),
        ws as (
          update twh_demo_workspace w set version = version + 1, data = $4::jsonb, updated_at = now()
          from used where w.id = used.workspace_id and w.version = $3 returning w.id, w.version),
        acc as (
          insert into twh_demo_accounts (email, name, company, pass_hash, company_id, is_demo, member_role, workspace_id)
          select $5, $6, $7::jsonb, $8, $9, false, 'admin', ws.id from ws
          returning id, email, name, company_id, is_demo, member_role)
        select acc.*, ws.version from ws, acc`, [hash, inv.workspace_id, cur.version, JSON.stringify(W), ...who, c.id]);
      if (rows.length) return done(rows[0], W);
      // Someone saved between read and write, or the link was just used: look again.
      await findInvite();
    }
    throw new L.ApiError(409, 'busy');
  }
});
