/* POST /api/auth/signup {email, password, name, company}
 * Creates a non-demo account and registers its company in the shared workspace in one
 * SQL statement, so there is never an account without a company or the other way round.
 * That account is the company's admin: it can invite teammates (api/team.js).
 * The company goes through the same engine check as "Add company" in the browser. */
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
    const taken = await L.q('select 1 from twh_demo_accounts where email = $1', [email]);
    if (taken.length) throw new L.ApiError(409, 'email_taken');
    const passHash = await L.hashPassword(password);

    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await L.ensureSeeded();
      let W;
      try { W = L.MARKET.registerCompany(cur.data, company, L.nowIso()); }
      catch (e) { if (L.isDealError(e)) throw new L.ApiError(400, 'company', { message: e.message }); throw e; }
      const c = W.companies[W.companies.length - 1];
      let rows;
      try {
        rows = await L.q(`with ws as (
            update twh_demo_workspace set version = version + 1, data = $1::jsonb, updated_at = now()
            where id = $2 and version = $3 returning version),
          acc as (
            insert into twh_demo_accounts (email, name, company_id, company, pass_hash, is_demo, member_role)
            select $4, $5, $6, $7::jsonb, $8, false, 'admin' from ws
            returning id, email, name, company_id, is_demo, member_role)
          select ws.version, acc.id, acc.email, acc.name, acc.company_id, acc.is_demo, acc.member_role from ws, acc`,
          [JSON.stringify(W), L.WS_ID, cur.version, email, name, c.id, JSON.stringify(company), passHash]);
      } catch (e) {
        if (e && e.code === '23505') throw new L.ApiError(409, 'email_taken');
        throw e;
      }
      if (rows.length) {
        const token = await L.createSession(rows[0].id);
        return { status: 201, body: { token, account: L.publicAccount(rows[0]), version: Number(rows[0].version), data: L.viewFor(W, L.publicAccount(rows[0])) } };
      }
      // The workspace moved on between read and write: read it again and retry.
    }
    throw new L.ApiError(409, 'busy');
  }
});
