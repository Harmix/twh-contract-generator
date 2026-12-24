/* POST /api/workspace/reset: back to the seed, then every signed-up account's company is
 * registered again from its saved registration data (it gets a new id inside the workspace,
 * stored on the account in the same statement); teammates follow the account that invited them.
 * Needs a session; a lawyer cannot reset. This touches the shared demo only.
 * In a private workspace the same call removes requests, offers, the deal and messages, and keeps
 * the companies, people and catalog. Only the owner's admin can, and a full copy goes to
 * twh_workspace_archive first. */
const L = require('../_lib.js');

async function clearPrivate(req) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { s, ws } = await L.needOwner(req);
    const W = L.MARKET.clearDeals(ws.data, s.account.company_id, L.nowIso());
    const rows = await L.q(`with old as (
        select id, version, data from twh_demo_workspace where id = $1 and version = $2 for update),
      copy as (insert into twh_workspace_archive (workspace_id, version, data) select id, version, data from old returning id)
      update twh_demo_workspace w set version = w.version + 1, data = $3::jsonb, updated_at = now()
      from old where w.id = old.id and w.version = $2 and exists (select 1 from copy) returning w.version`, [s.wsId, ws.version, JSON.stringify(W)]);
    if (rows.length) return { body: { version: Number(rows[0].version), data: L.viewFor(W, s.account), account: s.account } };
  }
  throw new L.ApiError(409, 'busy');
}

module.exports = L.route({
  async POST(req) {
    const s = await L.needSession(req);
    if (s.wsId !== L.WS_ID) return clearPrivate(req);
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
      const users = await L.q('select id, company from twh_demo_accounts where not is_demo and owner_id is null and workspace_id = $1 order by created_at, id', [L.WS_ID]);
      for (const a of users) {
        try { W = L.MARKET.registerCompany(W, a.company || {}, now); map.push({ id: a.id, cid: W.companies[W.companies.length - 1].id }); }
        catch (e) { if (!L.isDealError(e)) throw e; map.push({ id: a.id, cid: '' }); }
      }
      const mates = await L.q('select id, owner_id from twh_demo_accounts where owner_id is not null and workspace_id = $1', [L.WS_ID]);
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
