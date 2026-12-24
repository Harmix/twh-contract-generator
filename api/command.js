/* POST /api/command {id, name, args} -> {version, data}
 * Runs one command from commands.js on the newest workspace. The company, the person and their
 * role come from the session and the time from the server, never from the request.
 * id is made by the page: the same id sent again (the answer got lost) is not run twice.
 * A refused command answers 400 {error: 'command', message} or 403 {error: 'not_allowed'},
 * both with the current {version, data}, so the page can drop what it showed ahead of time. */
const L = require('./_lib.js');
const KEEP_IDS = 300;

module.exports = L.route({
  async POST(req) {
    const s = await L.needSession(req);
    const b = await L.readBody(req);
    const id = String(b.id || ''), name = String(b.name || '');
    if (!L.UUID_RE.test(id)) throw new L.ApiError(400, 'bad_id');
    if (!L.CMD.has(name)) throw new L.ApiError(400, 'unknown_command');
    const refuse = async (status, code, message) => {
      const cur = await L.loadWorkspace(s.wsId);
      throw new L.ApiError(status, code, { message, version: cur.version, data: L.viewFor(cur.data, s.account) });
    };
    if (!L.CMD.allowed(s.account.member_role, name)) await refuse(403, 'not_allowed', '');
    const key = s.account.id + ':' + id;
    const ctx = { company_id: s.account.company_id, member_role: s.account.member_role, user: { id: s.account.id, name: s.account.name } };
    let ws;
    try {
      ws = await L.updateWorkspace(s.wsId, w => {
        if ((w.cmds || []).includes(key)) return w;
        const out = L.CMD.run(w, ctx, name, b.args, L.nowIso());
        return out === w ? w : Object.assign({}, out, { cmds: (w.cmds || []).concat(key).slice(-KEEP_IDS) });
      });
    } catch (e) {
      if (!L.isDealError(e)) throw e;
      await refuse(400, 'command', e.message);
    }
    return { body: { version: ws.version, data: L.viewFor(ws.data, s.account) } };
  }
});
