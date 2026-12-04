#!/usr/bin/env node
// API checks against the local server (memory store). `npm test`
// Pass a base URL to run the same checks elsewhere: node scripts/test-api.mjs https://tree.example.com CODE1 CODE2
//   (needs two unused codes; the rate-limit check is skipped there so your IP is not locked out)

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let base = process.argv[2];
let child = null;
const remote = !!base;
const codes = remote ? process.argv.slice(3, 5) : ['TREE-TEST-AAAA', 'tree test bbbb'];

if (!base) {
  const port = 8800 + Math.floor(Math.random() * 100);
  child = spawn(process.execPath, [path.join(ROOT, 'scripts/dev.mjs'), '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => child.stdout.once('data', resolve));
  base = `http://localhost:${port}`;
}

const call = async (method, p, body, headers = {}) => {
  const res = await fetch(base + p, {
    method, headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  return { status: res.status, data, headers: res.headers };
};

let passed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { console.log('  ✗', name, '\n   ', e.message); process.exitCode = 1; }
}

const gift = { to: '小明', msg: '圣诞快乐', letter: '第一行\n第二行', from: '阿大' };
let id, key;

try {
  await check('create with a good code → 201', async () => {
    const r = await call('POST', '/api/gifts', { code: codes[0], ...gift });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.match(r.data.id, /^[a-hjkmnp-z2-9]{10}$/);
    assert.match(r.data.manageKey, /^[a-hjkmnp-z2-9]{24}$/);
    ({ id, manageKey: key } = r.data);
  });

  await check('manage view does not mark opened', async () => {
    const r = await call('GET', `/api/gifts/${id}`, undefined, { 'X-Manage-Key': key });
    assert.equal(r.status, 200);
    assert.equal(r.data.to, '小明');
    assert.equal(r.data.letter, '第一行\n第二行');
    assert.equal(r.data.firstOpened, null);
  });

  await check('recipient read → 200 and marks opened', async () => {
    const r = await call('GET', `/api/gifts/${id}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, gift);
    const m = await call('GET', `/api/gifts/${id}`, undefined, { 'X-Manage-Key': key });
    assert.ok(m.data.firstOpened, 'firstOpened set');
  });

  await check('update with key → 200, content changes', async () => {
    const r = await call('PUT', `/api/gifts/${id}`, { ...gift, msg: '新年快乐' }, { 'X-Manage-Key': key });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', `/api/gifts/${id}`)).data.msg, '新年快乐');
  });

  await check('update with wrong key → 403', async () => {
    const r = await call('PUT', `/api/gifts/${id}`, gift, { 'X-Manage-Key': 'a'.repeat(24) });
    assert.equal(r.status, 403);
  });

  await check('same code again → 409 with the same gift and a new key; old key stops working', async () => {
    const r = await call('POST', '/api/gifts', { code: codes[0], ...gift, to: '别人' });
    assert.equal(r.status, 409);
    assert.equal(r.data.id, id);
    assert.notEqual(r.data.manageKey, key);
    assert.equal((await call('GET', `/api/gifts/${id}`, undefined, { 'X-Manage-Key': key })).status, 403);
    assert.equal((await call('GET', `/api/gifts/${id}`)).data.to, '小明', 'content untouched');
    key = r.data.manageKey;
  });

  if (!remote) {
    await check('multi-gift code makes 3 gifts, then says used_up', async () => {
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const r = await call('POST', '/api/gifts', { code: 'TREE-MANY-AAAA', ...gift, to: '朋友' + i });
        assert.equal(r.status, 201, JSON.stringify(r.data));
        assert.equal(r.data.remaining, 2 - i);
        ids.push(r.data.id);
      }
      assert.equal(new Set(ids).size, 3);
      const r = await call('POST', '/api/gifts', { code: 'TREE-MANY-AAAA', ...gift });
      assert.equal(r.status, 409);
      assert.equal(r.data.error, 'used_up');
      assert.equal(r.data.uses, 3);
    });

    await check('recover: list the gifts of a code, then get a fresh manage key', async () => {
      const list = await call('POST', '/api/recover', { code: 'tree many aaaa' });
      assert.equal(list.status, 200);
      assert.deepEqual(list.data.gifts.map((g) => g.to), ['朋友0', '朋友1', '朋友2']);
      const pick = list.data.gifts[1].id;
      const r = await call('POST', '/api/recover', { code: 'TREE-MANY-AAAA', id: pick });
      assert.equal(r.status, 200);
      const m = await call('GET', `/api/gifts/${pick}`, undefined, { 'X-Manage-Key': r.data.manageKey });
      assert.equal(m.status, 200);
      assert.equal(m.data.to, '朋友1');
      assert.equal((await call('POST', '/api/recover', { code: 'TREE-TEST-AAAA', id: pick })).status, 403, 'gift of another code');
      assert.equal((await call('POST', '/api/recover', { code: 'TREE-NONE-AAAA' })).status, 403);
    });

    await check('expired code → 410', async () => {
      const r = await call('POST', '/api/gifts', { code: 'TREE-EXPD-AAAA', ...gift });
      assert.equal(r.status, 410);
      assert.equal(r.data.error, 'expired');
    });
  }

  await check('missing name / too long / banned word → 400', async () => {
    for (const bad of [{ ...gift, to: '' }, { ...gift, msg: '字'.repeat(25) }, { ...gift, letter: '字'.repeat(201) },
      { ...gift, letter: '1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11' }, { ...gift, msg: '加 微 信 有惊喜' }]) {
      const r = await call('POST', '/api/gifts', { code: codes[1], ...bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.ok(r.data.errors.length);
    }
  });

  await check('ordinary wishes are not caught by the word list', async () => {
    const r = await call('POST', '/api/gifts', { code: codes[1], ...gift, letter: '别给自己添大麻烦，早日还清贷款，投资理财顺利' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  });

  await check('unknown gift → 404; bad id → 404', async () => {
    assert.equal((await call('GET', '/api/gifts/aaaaaaaaaa')).status, 404);
    assert.equal((await call('GET', '/api/gifts/..%2Fx')).status, 404);
  });

  await check('other methods → 405; other paths → 404', async () => {
    assert.equal((await call('DELETE', `/api/gifts/${id}`)).status, 405);
    assert.equal((await call('GET', '/api/gifts')).status, 405);
    assert.equal((await call('GET', '/api/nope')).status, 404);
  });

  await check('cross-site write → 403', async () => {
    const r = await call('PUT', `/api/gifts/${id}`, gift, { 'X-Manage-Key': key, Origin: 'https://evil.example' });
    assert.equal(r.status, 403);
  });

  await check('oversized body → 413; broken json → 400', async () => {
    assert.equal((await call('POST', '/api/gifts', { code: 'x', to: 'y', letter: 'z'.repeat(9000) })).status, 413);
    assert.equal((await call('POST', '/api/gifts', '{not json')).status, 400);
  });

  if (!remote) {
    await check('10 wrong codes in a minute → 429 with Retry-After', async () => {
      let last;
      for (let i = 0; i < 11; i++) last = await call('POST', '/api/gifts', { code: 'TREE-WRNG-' + 'ABCDEFGHJKM'[i] + 'AAA', ...gift });
      assert.equal(last.status, 429);
      assert.ok(Number(last.headers.get('Retry-After')) > 0);
      const good = await call('POST', '/api/gifts', { code: 'TREE-TEST-CCCC', ...gift });
      assert.equal(good.status, 429, 'even a good code waits');
    });
  }

  await check('page routes serve the page', async () => {
    for (const p of ['/', '/create', `/g/${id}`, `/m/${id}`]) {
      const res = await fetch(base + p, { redirect: 'manual' });
      assert.equal(res.status, 200, p);
      assert.match(await res.text(), /<canvas id="gl"/, p);
    }
  });
} finally {
  child?.kill();
}
console.log(`\n${passed} passed${process.exitCode ? ', some failed' : ''}`);
