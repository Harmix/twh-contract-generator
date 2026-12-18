/* POST /api/auth/logout: ends the session of this tab. */
const L = require('../_lib.js');

module.exports = L.route({
  async POST(req) {
    const token = L.bearer(req);
    if (token) await L.q('delete from twh_demo_sessions where token_hash = $1', [L.sha256(token)]);
    return { body: { ok: true } };
  }
});
