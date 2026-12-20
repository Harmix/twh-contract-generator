/* GET /api/me: the account this tab is signed in as, or 401. */
const L = require('./_lib.js');

module.exports = L.route({
  async GET(req) {
    const s = await L.needSession(req);
    return { body: { account: s.account } };
  }
});
