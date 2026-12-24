/* The deal room's link to the server (api/). The session token lives in sessionStorage,
   so every browser tab can be signed in as a different company, and a refresh keeps it.
   Every call answers { ok, status, body } and never throws. Without fetch or outside
   http(s) (file://, tests) available() is false and the page runs on its own. */
(function () {
'use strict';
const TOKEN_KEY = 'twh-session';
const token = {
  get() { try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; } },
  set(v) { try { sessionStorage.setItem(TOKEN_KEY, v); } catch (e) {} },
  del() { try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {} }
};
const available = () => typeof fetch === 'function' && /^https?:$/.test(location.protocol);

async function call(method, path, body, ms) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), ms || 12000) : 0;
  try {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const t = token.get();
    if (t) headers.Authorization = 'Bearer ' + t;
    const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', credentials: 'same-origin', signal: ctl ? ctl.signal : undefined });
    let j = null;
    if (/application\/json/.test(r.headers.get('content-type') || '')) { try { j = await r.json(); } catch (e) {} }
    return { ok: r.ok && !!j, status: r.status, body: j || {} };
  } catch (e) {
    return { ok: false, status: 0, body: {} };
  } finally { clearTimeout(timer); }
}

/* Is there a server with a database? Then who is this tab, or which demo accounts exist. */
async function probe() {
  if (!available()) return { server: false };
  const signed = !!token.get();
  const [h, first] = await Promise.all([
    call('GET', '/api/health', undefined, 6000),
    call('GET', signed ? '/api/me' : '/api/auth/demo', undefined, 9000)
  ]);
  if (!h.ok || !h.body.ok) return { server: false };
  if (signed && first.ok && first.body.account) return { server: true, account: first.body.account };
  if (signed && first.status === 401) token.del();
  const list = signed ? await call('GET', '/api/auth/demo', undefined, 9000) : first;
  if (!list.ok || !Array.isArray(list.body.accounts)) return { server: false };
  return { server: true, demo: list.body.accounts, expired: signed };
}

const keep = r => { if (r.ok && r.body.token) token.set(r.body.token); return r; };
window.API = {
  available, probe, token,
  demoList: () => call('GET', '/api/auth/demo'),
  login: (email, password) => call('POST', '/api/auth/login', { email, password }).then(keep),
  signup: (body) => call('POST', '/api/auth/signup', body, 20000).then(keep),
  demo: (accountId) => call('POST', '/api/auth/demo', { accountId }).then(keep),
  logout: () => { const r = call('POST', '/api/auth/logout', {}); token.del(); return r; },
  me: () => call('GET', '/api/me'),
  get: (v) => call('GET', '/api/workspace' + (v ? '?v=' + encodeURIComponent(v) : ''), undefined, 10000),
  command: (c) => call('POST', '/api/command', c, 15000),
  team: () => call('GET', '/api/team'),
  invite: (body) => call('POST', '/api/team', body),
  partners: () => call('GET', '/api/partners'),
  invitePartner: (body) => call('POST', '/api/partners', body),
  dropPartner: (id) => call('DELETE', '/api/partners?id=' + encodeURIComponent(id)),
  removeMember: (id) => call('DELETE', '/api/team?id=' + encodeURIComponent(id)),
  inviteInfo: (t) => call('POST', '/api/auth/invite', { token: t }),
  join: (t, password) => call('POST', '/api/auth/invite', { token: t, password }, 20000).then(keep),
  reset: () => call('POST', '/api/workspace/reset', {}, 20000)
};
})();
