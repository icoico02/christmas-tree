#!/usr/bin/env node
// Local server: static files + the /api routes from functions/, the way Cloudflare Pages
// runs them. No dependencies.
//
//   node scripts/dev.mjs            in-memory gifts; any code TREE-TEST-xxxx works once
//   node scripts/dev.mjs --port 9000
//
// To talk to a real Supabase project instead, put SUPABASE_URL and SUPABASE_SECRET_KEY
// in .dev.vars (KEY=value per line, the same file wrangler reads). Never commit it.

import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argPort = process.argv.indexOf('--port');
const PORT = Number(argPort > 0 ? process.argv[argPort + 1] : process.env.PORT || 8788);

const env = { DEV_MOCK: '1' };
try {
  for (const line of (await fs.readFile(path.join(ROOT, '.dev.vars'), 'utf8')).split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
} catch { /* no .dev.vars: memory store */ }

const routes = [
  { re: /^\/api\/gifts\/?$/, file: 'functions/api/gifts/index.js', params: () => ({}) },
  { re: /^\/api\/recover\/?$/, file: 'functions/api/recover.js', params: () => ({}) },
  { re: /^\/api\/gifts\/([^/]+)\/?$/, file: 'functions/api/gifts/[id].js', params: (m) => ({ id: decodeURIComponent(m[1]) }) },
  { re: /^\/api(\/.*)?$/, file: 'functions/api/[[path]].js', params: () => ({}) },
];

// _redirects: "from to status" lines; * matches the rest of the path.
const redirects = (await fs.readFile(path.join(ROOT, '_redirects'), 'utf8'))
  .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  .map((l) => { const [from, to, status] = l.split(/\s+/); return { from, to, status: Number(status || 302) }; });

function matchRedirect(p) {
  for (const r of redirects) {
    const hit = r.from.endsWith('*') ? p.startsWith(r.from.slice(0, -1)) : p === r.from;
    if (hit) return r;
  }
  return null;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

async function serveFile(res, rel) {
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    let stat = await fs.stat(file);
    let target = file;
    if (stat.isDirectory()) { target = path.join(file, 'index.html'); stat = await fs.stat(target); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(await fs.readFile(target));
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = decodeURIComponent(url.pathname);

  for (const route of routes) {
    const m = p.match(route.re);
    if (!m) continue;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    headers.set('CF-Connecting-IP', req.socket.remoteAddress || '127.0.0.1');
    const request = new Request(url, {
      method: req.method, headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
    });
    try {
      const mod = await import(pathToFileURL(path.join(ROOT, route.file)).href);
      const response = await mod.onRequest({ request, env, params: route.params(m) });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.writeHead(500).end('dev server error');
    }
    console.log(req.method, p, '→', res.statusCode);
    return;
  }

  const r = matchRedirect(p);
  if (r && r.status === 200) return serveFile(res, r.to);
  if (r) { res.writeHead(r.status, { Location: r.to }).end(); return; }
  return serveFile(res, p);
});

server.listen(PORT, () => {
  const mode = env.SUPABASE_URL ? 'Supabase (.dev.vars)' : '内存模拟，兑换码 TREE-TEST-xxxx 可用一次';
  console.log(`http://localhost:${PORT}/  ·  ${mode}`);
});
