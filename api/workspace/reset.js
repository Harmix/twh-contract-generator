/* POST /api/workspace/reset: back to the seed, then every signed-up account's company is
 * registered again from its saved registration data (it gets a new id inside the workspace,
 * stored on the account in the same statement). Needs a session. */
const L = require('../_lib.js');

module.exports = L.route({
  async POST(req) {
    const s = await L.needSession(req);
    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await L.ensureSeeded();
      if (attempt === 0) await L.syncDemoAccounts();
      const now = L.nowIso();
      let W = L.MARKET.createWorkspace(L.SEED, now);
      const map = [];
      const demo = await L.q('select id, email from twh_demo_accounts where is_demo');
      for (const a of demo) {
        const i = L.SEED.companies.findIndex(c => L.demoEmail(c) === a.email);
        if (i >= 0) map.push({ id: a.id, cid: W.companies[i].id });
      }
      const users = await L.q('select id, company from twh_demo_accounts where not is_demo order by created_at, id');
      for (const a of users) {
        try { W = L.MARKET.registerCompany(W, a.company || {}, now); map.push({ id: a.id, cid: W.companies[W.companies.length - 1].id }); }
        catch (e) { if (!L.isDealError(e)) throw e; map.push({ id: a.id, cid: '' }); }
      }
      const rows = await L.q(`with ws as (
          update twh_demo_workspace set version = version + 1, data = $1::jsonb, updated_at = now()
          where id = $2 and version = $3 returning version),
        acc as (
          update twh_demo_accounts a set company_id = m.cid
          from jsonb_to_recordset($4::jsonb) as m(id uuid, cid text), ws
          where a.id = m.id returning a.id)
        select ws.version, (select count(*) from acc) as n from ws`,
        [JSON.stringify(W), L.WS_ID, cur.version, JSON.stringify(map)]);
      if (rows.length) {
        const mine = map.find(m => m.id === s.account.id);
        const account = Object.assign({}, s.account, mine ? { company_id: mine.cid } : {});
        return { body: { version: Number(rows[0].version), data: W, account } };
      }
    }
    throw new L.ApiError(409, 'busy');
  }
});
