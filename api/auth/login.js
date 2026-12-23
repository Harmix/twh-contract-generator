/* POST /api/auth/login {email, password} -> {token, account}
 * Demo accounts have no password and cannot sign in here (use /api/auth/demo). */
const L = require('../_lib.js');

module.exports = L.route({
  async POST(req) {
    const b = await L.readBody(req);
    const email = L.normEmail(b.email);
    const password = String(b.password || '').slice(0, 200);
    const rows = email ? await L.q(`select id, email, name, company_id, is_demo, member_role, pass_hash
                                    from twh_demo_accounts where email = $1`, [email]) : [];
    const a = rows[0];
    const ok = await L.verifyPassword(password, a && !a.is_demo ? a.pass_hash : null);
    if (!a || a.is_demo || !ok) throw new L.ApiError(401, 'bad_login');
    await L.q('delete from twh_demo_sessions where expires_at < now()');
    const token = await L.createSession(a.id);
    return { body: { token, account: L.publicAccount(a) } };
  }
});
