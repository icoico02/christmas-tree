// POST /api/gifts — redeem a code and create a gift.
// Body: { code, to, msg, letter, from }
// 201 { id, manageKey, remaining }          new gift; remaining = gifts this code can still make
// 409 { error: 'used', id, manageKey }      a one-gift code already made its gift; a fresh manage key
//                                           replaces the old one, so the buyer can get back in
// 409 { error: 'used_up', uses }            a multi-gift code has made all its gifts (use /api/recover)
// 410 { error: 'expired' }
// 403 { error: 'bad_code' }  429 { error: 'rate_limited', retryAfter }
// 400 { error: 'bad_gift', errors: [...] }  413 { error: 'too_large' }

import {
  json, methodNotAllowed, readJson, sameOrigin, normalizeCode, validateGift,
  newGiftId, newManageKey, sha256, ipKey,
} from '../../_lib/core.js';
import { getStore } from '../../_lib/store.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return methodNotAllowed('POST');
  if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403);
  const store = getStore(env);
  if (!store) return json({ error: 'not_configured' }, 503);

  const { body, tooLarge } = await readJson(request);
  if (tooLarge) return json({ error: 'too_large' }, 413);
  if (!body) return json({ error: 'bad_gift', errors: ['内容格式不对'] }, 400);

  const checked = validateGift(body);
  if (checked.errors) return json({ error: 'bad_gift', errors: checked.errors }, 400);

  const ip = await ipKey(request);
  const code = normalizeCode(body.code);
  const manageKey = newManageKey();
  const manageHash = await sha256(manageKey);

  try {
    // A malformed code still goes to the store so it counts towards the rate limit.
    const r = await store.createGift({
      code: code || 'INVALID', ip, id: newGiftId(), manageHash, gift: checked.gift,
    });
    if (r.result === 'ok') return json({ id: r.id, manageKey, remaining: r.remaining ?? 0 }, 201);
    if (r.result === 'used') return json({ error: 'used', id: r.id, manageKey }, 409);
    if (r.result === 'used_up') return json({ error: 'used_up', uses: r.uses }, 409);
    if (r.result === 'expired') return json({ error: 'expired' }, 410);
    if (r.result === 'rate_limited') {
      const wait = Math.max(1, r.retryAfter || 60);
      return json({ error: 'rate_limited', retryAfter: wait }, 429, { 'Retry-After': String(wait) });
    }
    return json({ error: 'bad_code' }, 403);
  } catch (e) {
    console.error(e);
    return json({ error: 'server' }, 500);
  }
}
