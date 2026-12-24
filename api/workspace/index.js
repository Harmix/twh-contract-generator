/* GET /api/workspace[?v=N] -> {version, data, account}; with v equal to the current version
 *   only {version, same: true, account}, so polling every 2 seconds stays cheap.
 * data is this company's view of the workspace, not the whole of it. Needs a session.
 * Changes go through POST /api/command; the workspace itself cannot be written from outside. */
const L = require('../_lib.js');

module.exports = L.route({
  async GET(req) {
    const s = await L.needSession(req);
    const v = Number(L.query(req).get('v'));
    if (v) {
      const cur = await L.readVersion(s.wsId);
      if (cur === v) return { body: { version: cur, same: true, account: s.account } };
    }
    const ws = await L.loadWorkspace(s.wsId);
    return { body: { version: ws.version, data: L.viewFor(ws.data, s.account), account: s.account } };
  }
});
