// Where gifts live. Production calls the Postgres functions in supabase/tree.sql over
// Supabase's REST API; `npm run dev` (DEV_MOCK=1) keeps everything in memory instead.
//
// Every method returns plain objects; the routes turn them into HTTP responses.
//   createGift({ code, ip, id, manageHash, gift }) -> { result: 'ok'|'used'|'used_up'|'expired'|'bad_code'|'rate_limited', id?, remaining?, uses?, retryAfter? }
//   recoverList(code, ip)                         -> { result: 'ok'|'bad_code'|'rate_limited', gifts?, uses?, used?, retryAfter? }
//   recoverGift(code, ip, id, manageHash)         -> { result: 'ok'|'bad_code'|'rate_limited', retryAfter? }
//   readGift(id)                                -> gift view | null       (marks first open)
//   manageGift(id, manageHash)                  -> gift view + firstOpened | null
//   updateGift(id, manageHash, gift)            -> true | false

export function getStore(env) {
  if (env.SUPABASE_URL && env.SUPABASE_SECRET_KEY) return supabaseStore(env);
  if (env.DEV_MOCK === '1') return memoryStore();
  return null;
}

/* ---------------- Supabase ---------------- */
function supabaseStore(env) {
  const base = env.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/rpc/';
  const key = env.SUPABASE_SECRET_KEY;
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;   // legacy service_role JWT

  async function rpc(name, args) {
    const res = await fetch(base + name, { method: 'POST', headers, body: JSON.stringify(args) });
    if (!res.ok) throw new Error(`supabase ${name}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return {
    async createGift({ code, ip, id, manageHash, gift }) {
      const r = await rpc('tree_create_gift', {
        p_code: code, p_ip: ip, p_id: id, p_manage_hash: manageHash,
        p_to: gift.to, p_msg: gift.msg, p_letter: gift.letter, p_from: gift.from,
      });
      return { result: r.result, id: r.id, remaining: r.remaining, uses: r.uses, retryAfter: r.retry_after };
    },
    async recoverList(code, ip) {
      const r = await rpc('tree_recover_list', { p_code: code, p_ip: ip });
      return { result: r.result, gifts: r.gifts, uses: r.uses, used: r.used, retryAfter: r.retry_after };
    },
    async recoverGift(code, ip, id, manageHash) {
      const r = await rpc('tree_recover_gift', { p_code: code, p_ip: ip, p_id: id, p_manage_hash: manageHash });
      return { result: r.result, retryAfter: r.retry_after };
    },
    readGift: (id) => rpc('tree_read_gift', { p_id: id }),
    manageGift: (id, manageHash) => rpc('tree_manage_gift', { p_id: id, p_manage_hash: manageHash }),
    async updateGift(id, manageHash, gift) {
      return (await rpc('tree_update_gift', {
        p_id: id, p_manage_hash: manageHash,
        p_to: gift.to, p_msg: gift.msg, p_letter: gift.letter, p_from: gift.from,
      })) === true;
    },
  };
}

/* ---------------- memory (local development only) ----------------
   Test codes, each works the way its name says:
     TREE-TEST-xxxx  one gift          TREE-MANY-xxxx  three gifts
     TREE-EXPD-xxxx  already expired */
const mem = globalThis.__treeMemory || (globalThis.__treeMemory = { codes: new Map(), gifts: new Map(), attempts: [] });
const WINDOW_MS = 60_000;
const MAX_MISSES = 10;

function view(g) {
  return { to: g.to, msg: g.msg, letter: g.letter, from: g.from };
}

function waitSeconds(ip) {
  const now = Date.now();
  mem.attempts = mem.attempts.filter((a) => now - a.at < WINDOW_MS);
  const mine = mem.attempts.filter((a) => a.ip === ip);
  return mine.length >= MAX_MISSES ? Math.ceil((WINDOW_MS - (now - mine[0].at)) / 1000) : 0;
}
const miss = (ip) => mem.attempts.push({ ip, at: Date.now() });

function codeRow(code) {
  let row = mem.codes.get(code);
  if (!row) {
    const kind = code.slice(4, 8);
    if (kind === 'TEST') row = { maxUses: 1 };
    else if (kind === 'MANY') row = { maxUses: 3 };
    else if (kind === 'EXPD') row = { maxUses: 1, expiresAt: Date.now() - 1000 };
    if (row) mem.codes.set(code, (row = { status: 'unused', usedCount: 0, giftIds: [], expiresAt: null, ...row }));
  }
  return row || null;
}

function memoryStore() {
  return {
    async createGift({ code, ip, id, manageHash, gift }) {
      const wait = waitSeconds(ip);
      if (wait) return { result: 'rate_limited', retryAfter: wait };
      const row = codeRow(code);
      if (!row || row.status === 'void') { miss(ip); return { result: 'bad_code' }; }
      if (row.usedCount >= row.maxUses) {
        if (row.maxUses === 1) {
          mem.gifts.get(row.giftIds[0]).manageHash = manageHash;   // the code recovers the manage link
          return { result: 'used', id: row.giftIds[0] };
        }
        return { result: 'used_up', uses: row.maxUses };
      }
      if (row.expiresAt && row.expiresAt <= Date.now()) return { result: 'expired' };
      mem.gifts.set(id, { ...gift, code, manageHash, status: 'ok', firstOpened: null, createdAt: new Date().toISOString() });
      row.usedCount++;
      row.giftIds.push(id);
      if (row.usedCount >= row.maxUses) row.status = 'used';
      return { result: 'ok', id, remaining: row.maxUses - row.usedCount };
    },
    async recoverList(code, ip) {
      const wait = waitSeconds(ip);
      if (wait) return { result: 'rate_limited', retryAfter: wait };
      const row = codeRow(code);
      if (!row || row.status === 'void') { miss(ip); return { result: 'bad_code' }; }
      const gifts = row.giftIds.map((gid) => ({ gid, g: mem.gifts.get(gid) })).filter((x) => x.g.status === 'ok')
        .map(({ gid, g }) => ({ id: gid, to: g.to, createdAt: g.createdAt }));
      return { result: 'ok', gifts, uses: row.maxUses, used: row.usedCount };
    },
    async recoverGift(code, ip, id, manageHash) {
      const wait = waitSeconds(ip);
      if (wait) return { result: 'rate_limited', retryAfter: wait };
      const row = mem.codes.get(code);
      const g = mem.gifts.get(id);
      if (!row || row.status === 'void' || !g || g.code !== code || g.status !== 'ok') { miss(ip); return { result: 'bad_code' }; }
      g.manageHash = manageHash;
      return { result: 'ok' };
    },
    async readGift(id) {
      const g = mem.gifts.get(id);
      if (!g || g.status !== 'ok') return null;
      if (!g.firstOpened) g.firstOpened = new Date().toISOString();
      return view(g);
    },
    async manageGift(id, manageHash) {
      const g = mem.gifts.get(id);
      if (!g || g.status !== 'ok' || g.manageHash !== manageHash) return null;
      return { ...view(g), firstOpened: g.firstOpened };
    },
    async updateGift(id, manageHash, gift) {
      const g = mem.gifts.get(id);
      if (!g || g.status !== 'ok' || g.manageHash !== manageHash) return false;
      Object.assign(g, gift);
      return true;
    },
  };
}
