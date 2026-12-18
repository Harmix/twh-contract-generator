/* GET /api/workspace[?v=N] -> {version, data, account}; with v equal to the current version
 *   only {version, same: true, account}, so polling every 2 seconds stays cheap.
 * PUT /api/workspace {baseVersion, data} -> {version}; 409 with the latest {version, data}
 *   when baseVersion is stale. Both need a session. The engines run in the browser. */
const L = require('../_lib.js');

module.exports = L.route({
  async GET(req) {
    const s = await L.needSession(req);
    const v = Number(L.query(req).get('v'));
    if (v) {
      const cur = await L.readVersion();
      if (cur === v) return { body: { version: cur, same: true, account: s.account } };
    }
    const ws = await L.ensureSeeded();
    return { body: { version: ws.version, data: ws.data, account: s.account } };
  },
  async PUT(req) {
    await L.needSession(req);
    const b = await L.readBody(req);
    const base = Number(b.baseVersion);
    if (!Number.isInteger(base) || base < 1) throw new L.ApiError(400, 'bad_version');
    if (!L.looksLikeWorkspace(b.data)) throw new L.ApiError(400, 'bad_workspace');
    const rows = await L.q(`update twh_demo_workspace set version = version + 1, data = $1::jsonb, updated_at = now()
                            where id = $2 and version = $3 returning version`, [JSON.stringify(b.data), L.WS_ID, base]);
    if (rows.length) return { body: { version: Number(rows[0].version) } };
    const cur = await L.ensureSeeded();
    throw new L.ApiError(409, 'conflict', { version: cur.version, data: cur.data });
  }
});
