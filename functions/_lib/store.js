// Where gifts live. Production calls the Postgres functions in supabase/tree.sql over
// Supabase's REST API; `npm run dev` (DEV_MOCK=1) keeps everything in memory instead.
//
// Every method returns plain objects; the routes turn them into HTTP responses.
//   createGift({ code, ip, id, manageHash, gift }) -> { result: 'ok'|'used'|'bad_code'|'rate_limited', id?, retryAfter? }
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
      return { result: r.result, id: r.id, retryAfter: r.retry_after };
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
   Any code TREE-TEST-xxxx works once, like the greeting card's TEST codes. */
const mem = globalThis.__treeMemory || (globalThis.__treeMemory = { codes: new Map(), gifts: new Map(), attempts: [] });
const WINDOW_MS = 60_000;
const MAX_MISSES = 10;

function view(g) {
  return { to: g.to, msg: g.msg, letter: g.letter, from: g.from };
}

function memoryStore() {
  return {
    async createGift({ code, ip, id, manageHash, gift }) {
      const now = Date.now();
      mem.attempts = mem.attempts.filter((a) => now - a.at < WINDOW_MS);
      const mine = mem.attempts.filter((a) => a.ip === ip);
      if (mine.length >= MAX_MISSES) {
        return { result: 'rate_limited', retryAfter: Math.ceil((WINDOW_MS - (now - mine[0].at)) / 1000) };
      }
      let row = mem.codes.get(code);
      if (!row && code.startsWith('TREETEST')) mem.codes.set(code, (row = { status: 'unused', giftId: null }));
      if (!row || row.status === 'void') {
        mem.attempts.push({ ip, at: now });
        return { result: 'bad_code' };
      }
      if (row.status === 'used') {
        mem.gifts.get(row.giftId).manageHash = manageHash;   // the code recovers the manage link
        return { result: 'used', id: row.giftId };
      }
      mem.gifts.set(id, { ...gift, code, manageHash, status: 'ok', firstOpened: null });
      row.status = 'used';
      row.giftId = id;
      return { result: 'ok', id };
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
