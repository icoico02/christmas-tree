// Rules shared by every /api route: limits, cleaning, codes, keys and responses.
// The page (index.html) repeats the limits for its counters; the server is the one that counts.

import { findBanned } from './banned.js';

export const LIMITS = { to: 12, msg: 24, letter: 200, from: 12, letterLines: 10 };

/** Codes and ids avoid look-alikes (0/O, 1/I/L). */
export const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const CODE_PREFIX = 'TREE';
export const CODE_LENGTH = 12;                 // TREE + 8, shown as TREE-XXXX-XXXX
export const ID_RE = /^[a-hjkmnp-z2-9]{10}$/;
export const KEY_RE = /^[a-hjkmnp-z2-9]{24}$/;

/** Upper-case, drop spaces and dashes. Returns the 12-letter code or null. */
export function normalizeCode(raw) {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().replace(/[\s\-—_]/g, '');
  if (code.length !== CODE_LENGTH || !code.startsWith(CODE_PREFIX)) return null;
  for (const ch of code) if (!ALPHABET.includes(ch)) return null;
  return code;
}

function randomFrom(alphabet, length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
  let out = '';
  for (let i = 0; out.length < length; i++) {
    if (i >= bytes.length) return out + randomFrom(alphabet, length - out.length);
    const b = bytes[i];
    if (b < 256 - (256 % alphabet.length)) out += alphabet[b % alphabet.length];   // no modulo bias
  }
  return out;
}

export const newGiftId = () => randomFrom(ID_ALPHABET, 10);
export const newManageKey = () => randomFrom(ID_ALPHABET, 24);

export async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** IPv4 as is, IPv6 by its /64 network, hashed so raw addresses are never stored. */
export async function ipKey(request) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0].trim() || 'unknown';
  const net = ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
  return (await sha256('tree-ip:' + net)).slice(0, 32);
}

const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g;
const chars = (s) => Array.from(s).length;

/** One-line fields: no control characters, inner whitespace collapsed. */
function cleanLine(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
}

/** The letter keeps its line breaks, at most two blank lines in a row. */
function cleanLetter(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .split('\n').map((l) => l.replace(/[ \t　]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Check a gift from the page. Returns { gift } or { errors: [...] } in plain Chinese,
 * ready to show. Never trusts the page's own counters.
 */
export function validateGift(body) {
  if (!body || typeof body !== 'object') return { errors: ['内容格式不对'] };
  const gift = {
    to: cleanLine(body.to),
    msg: cleanLine(body.msg),
    letter: cleanLetter(body.letter),
    from: cleanLine(body.from),
  };
  const errors = [];
  if (!gift.to) errors.push('请填写对方的名字');
  if (chars(gift.to) > LIMITS.to) errors.push(`对方的名字最多 ${LIMITS.to} 个字`);
  if (chars(gift.msg) > LIMITS.msg) errors.push(`祝福语最多 ${LIMITS.msg} 个字`);
  if (chars(gift.from) > LIMITS.from) errors.push(`署名最多 ${LIMITS.from} 个字`);
  if (chars(gift.letter.replace(/\n/g, '')) > LIMITS.letter) errors.push(`信最多 ${LIMITS.letter} 个字`);
  if (gift.letter.split('\n').length > LIMITS.letterLines) errors.push(`信最多 ${LIMITS.letterLines} 行`);
  const banned = findBanned([gift.to, gift.msg, gift.letter, gift.from].join('\n'));
  if (banned) errors.push('内容里有不能使用的词，请修改后再试');
  return errors.length ? { errors } : { gift };
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export const methodNotAllowed = (allow) => json({ error: 'method_not_allowed' }, 405, { Allow: allow });

/** Bodies are small; anything over 8 KB is not a gift. */
export async function readJson(request) {
  const text = await request.text();
  if (text.length > 8192) return { tooLarge: true };
  try { return { body: JSON.parse(text) }; } catch { return { body: null }; }
}

/** Only same-site pages may write. Browsers always send Origin on POST/PUT. */
export function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;                                  // curl, server-to-server tests
  return origin === new URL(request.url).origin;
}
