// GET /api/gifts/:id
//   without X-Manage-Key: what the recipient sees; the first read records "opened".
//     200 { to, msg, letter, from }   404 { error: 'not_found' }
//   with X-Manage-Key: the sender's view; does not count as opened.
//     200 { to, msg, letter, from, firstOpened }   403 { error: 'bad_key' }
// PUT /api/gifts/:id  (X-Manage-Key)  body { to, msg, letter, from }
//     200 { ok: true }   400 { error: 'bad_gift', errors }   403 { error: 'bad_key' }

import { json, methodNotAllowed, readJson, sameOrigin, validateGift, sha256, ID_RE, KEY_RE } from '../../_lib/core.js';
import { getStore } from '../../_lib/store.js';

export async function onRequest({ request, env, params }) {
  if (request.method !== 'GET' && request.method !== 'PUT') return methodNotAllowed('GET, PUT');
  const id = String(params.id || '');
  if (!ID_RE.test(id)) return json({ error: 'not_found' }, 404);
  const store = getStore(env);
  if (!store) return json({ error: 'not_configured' }, 503);

  const key = request.headers.get('X-Manage-Key');
  if (key !== null && !KEY_RE.test(key)) return json({ error: 'bad_key' }, 403);

  try {
    if (request.method === 'GET') {
      if (key === null) {
        const gift = await store.readGift(id);
        return gift ? json(gift) : json({ error: 'not_found' }, 404);
      }
      const gift = await store.manageGift(id, await sha256(key));
      return gift ? json(gift) : json({ error: 'bad_key' }, 403);
    }

    if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403);
    if (key === null) return json({ error: 'bad_key' }, 403);
    const { body, tooLarge } = await readJson(request);
    if (tooLarge) return json({ error: 'too_large' }, 413);
    const checked = validateGift(body);
    if (checked.errors) return json({ error: 'bad_gift', errors: checked.errors }, 400);
    const ok = await store.updateGift(id, await sha256(key), checked.gift);
    return ok ? json({ ok: true }) : json({ error: 'bad_key' }, 403);
  } catch (e) {
    console.error(e);
    return json({ error: 'server' }, 500);
  }
}
