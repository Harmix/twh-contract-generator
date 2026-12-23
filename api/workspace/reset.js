/* POST /api/workspace/reset: back to the seed, then every signed-up account's company is
 * registered again from its saved registration data (it gets a new id inside the workspace,
 * stored on the account in the same statement); teammates follow the account that invited them.
 * Needs a session; a lawyer cannot reset. */
const L = require('../_lib.js');

module.exports = L.route({
  async POST(req) {
    const s = await L.needSession(req);
    if (s.account.member_role === 'lawyer') throw new L.ApiError(403, 'not_allowed');
    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await L.ensureSeeded();
      if (attempt === 0) await L.syncDemoAccounts();
      const now = L.nowIso();
      let W = L.MARKET.createWorkspace(L.SEED, now);
      const map = [];
      const demo = await L.q('select id, email from twh_demo_accounts where is_demo');
      for (const a of demo) {
        const d = L.demoAccounts().find(x => x.email === a.email);
        if (d) map.push({ id: a.id, cid: W.companies[d.i].id });
      }
      const users = await L.q('select id, company from twh_demo_accounts where not is_demo and owner_id is null order by created_at, id');
      for (const a of users) {
        try { W = L.MARKET.registerCompany(W, a.company || {}, now); map.push({ id: a.id, cid: W.companies[W.companies.length - 1].id }); }
        catch (e) { if (!L.isDealError(e)) throw e; map.push({ id: a.id, cid: '' }); }
      }
      const mates = await L.q('select id, owner_id from twh_demo_accounts where owner_id is not null');
      for (const a of mates) map.push({ id: a.id, cid: (map.find(m => m.id === a.owner_id) || { cid: '' }).cid });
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
        return { body: { version: Number(rows[0].version), data: L.viewFor(W, account), account } };
      }
    }
    throw new L.ApiError(409, 'busy');
  }
});
