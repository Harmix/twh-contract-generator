/* POST /api/auth/login {email, password} -> {token, account}
 * Ten wrong passwords in a row lock the account for 15 minutes (429).
 * Demo accounts have no password and cannot sign in here (use /api/auth/demo). */
const L = require('../_lib.js');
const MAX_FAILS = 10;

module.exports = L.route({
  async POST(req) {
    const b = await L.readBody(req);
    const email = L.normEmail(b.email);
    const password = String(b.password || '').slice(0, 200);
    const rows = email ? await L.q(`select id, email, name, company_id, is_demo, member_role, pass_hash,
                                    (fail_count >= $2 and fail_at > now() - interval '15 minutes') as locked
                                    from twh_demo_accounts where email = $1`, [email, MAX_FAILS]) : [];
    const a = rows[0];
    if (a && a.locked) throw new L.ApiError(429, 'too_many');
    const ok = await L.verifyPassword(password, a && !a.is_demo ? a.pass_hash : null);
    if (!a || a.is_demo || !ok) {
      if (a && !a.is_demo) await L.q(`update twh_demo_accounts set fail_at = now(),
        fail_count = case when fail_at > now() - interval '15 minutes' then fail_count + 1 else 1 end where id = $1`, [a.id]);
      throw new L.ApiError(401, 'bad_login');
    }
    await L.q('update twh_demo_accounts set fail_count = 0 where id = $1 and fail_count > 0', [a.id]);
    await L.q('delete from twh_demo_sessions where expires_at < now()');
    const token = await L.createSession(a.id);
    return { body: { token, account: L.publicAccount(a) } };
  }
});
