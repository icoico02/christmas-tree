// POST /api/recover — get a sender's page back with the code.
//   { code }      → 200 { gifts: [{ id, to, createdAt }], uses, used }
//   { code, id }  → 200 { id, manageKey }   (the old manage link of that gift stops working)
//   403 { error: 'bad_code' }   429 { error: 'rate_limited', retryAfter }
import { json, methodNotAllowed, readJson, sameOrigin, normalizeCode, newManageKey, sha256, ipKey, ID_RE } from '../_lib/core.js';
import { getStore } from '../_lib/store.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return methodNotAllowed('POST');
  if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403);
  const store = getStore(env);
  if (!store) return json({ error: 'not_configured' }, 503);

  const { body, tooLarge } = await readJson(request);
  if (tooLarge) return json({ error: 'too_large' }, 413);
  const code = normalizeCode(body && body.code) || 'INVALID';
  const ip = await ipKey(request);
  const limited = (r) => {
    const wait = Math.max(1, r.retryAfter || 60);
    return json({ error: 'rate_limited', retryAfter: wait }, 429, { 'Retry-After': String(wait) });
  };

  try {
    if (body && body.id !== undefined) {
      const id = String(body.id);
      if (!ID_RE.test(id)) return json({ error: 'bad_code' }, 403);
      const manageKey = newManageKey();
      const r = await store.recoverGift(code, ip, id, await sha256(manageKey));
      if (r.result === 'ok') return json({ id, manageKey });
      return r.result === 'rate_limited' ? limited(r) : json({ error: 'bad_code' }, 403);
    }
    const r = await store.recoverList(code, ip);
    if (r.result === 'ok') return json({ gifts: r.gifts || [], uses: r.uses, used: r.used });
    return r.result === 'rate_limited' ? limited(r) : json({ error: 'bad_code' }, 403);
  } catch (e) {
    console.error(e);
    return json({ error: 'server' }, 500);
  }
}
