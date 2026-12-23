/* GET  /api/auth/demo             -> {accounts: [{id, name, email, company_id, company_name, role, member_role}]}
 * POST /api/auth/demo {accountId} -> {token, account}, only for a seeded demo account.
 * The first GET also seeds the workspace and the demo accounts. */
const L = require('../_lib.js');

module.exports = L.route({
  async GET() {
    const cur = await L.ensureSeeded();
    const read = () => L.q(`select id, email, name, company_id, member_role from twh_demo_accounts where is_demo order by email`);
    let rows = await read();
    // the seed got a new demo person since the workspace was made: add them without a reset
    if (L.demoAccounts().some(a => !rows.some(r => r.email === a.email))) { await L.syncDemoAccounts(cur.data); rows = await read(); }
    const cos = (cur && cur.data && cur.data.companies) || [];
    const pos = id => { const i = cos.findIndex(c => c.id === id); return i < 0 ? 999 : i; };
    const accounts = rows.map(r => {
      const c = cos.find(x => x.id === r.company_id);
      return { id: r.id, name: r.name, email: r.email, company_id: r.company_id, company_name: c ? c.name : '', role: c ? c.role : '', member_role: r.member_role };
    }).filter(a => a.company_name)
      .sort((a, b) => (a.role === b.role ? pos(a.company_id) - pos(b.company_id) || (a.member_role === 'lawyer') - (b.member_role === 'lawyer') : a.role === 'buyer' ? -1 : 1));
    return { body: { accounts } };
  },
  async POST(req) {
    const b = await L.readBody(req);
    const id = String(b.accountId || '');
    if (!L.UUID_RE.test(id)) throw new L.ApiError(400, 'not_demo');
    const rows = await L.q(`select id, email, name, company_id, is_demo, member_role from twh_demo_accounts where id = $1 and is_demo`, [id]);
    if (!rows[0]) throw new L.ApiError(404, 'not_demo');
    const token = await L.createSession(rows[0].id);
    return { body: { token, account: L.publicAccount(rows[0]) } };
  }
});
