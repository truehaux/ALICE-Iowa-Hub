'use strict';
// Password-protected static server for the Iowa ALICE Resource Hub.
// No dependencies: runs on plain Node.js (18+).
//
// Environment variables:
//   HUB_PASSWORD  (required) Shared password. If unset, every request gets 503 (fails closed).
//   HUB_USER      (optional) Required username. If unset, any username is accepted.
//   PORT          (set by Render) Port to listen on. Defaults to 10000.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 10000;
const PASSWORD = process.env.HUB_PASSWORD || '';
const USER = process.env.HUB_USER || '';
const ROOT = path.join(__dirname, 'iowa-alice-hub');
const REALM = 'Iowa ALICE Resource Hub';

const MAX_FAILURES = 10;              // failed attempts allowed per IP...
const WINDOW_MS = 15 * 60 * 1000;     // ...within this window,
const LOCK_MS = 15 * 60 * 1000;       // before the IP is locked out for this long.

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Robots-Tag': 'noindex, nofollow'
};

if (!PASSWORD) {
  console.error('HUB_PASSWORD is not set. The hub will refuse all requests until it is set in Render > Environment.');
}

// ---- failed-login tracking (in memory; resets when the service restarts) ----
const failures = new Map(); // ip -> { count, first, lockedUntil }

function clientIp(req) {
  // Render's edge (Cloudflare) sets CF-Connecting-IP / True-Client-IP and overwrites any value a visitor sends.
  const edge = req.headers['cf-connecting-ip'] || req.headers['true-client-ip'];
  if (edge) return String(edge).trim();
  // Fallback: use the LAST X-Forwarded-For entry, the one added by the proxy.
  // The first entry can be typed in by the visitor, so it can't be trusted for lockouts.
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) {
    const parts = String(fwd).split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}

function isLocked(ip, now) {
  const f = failures.get(ip);
  return !!(f && f.lockedUntil && f.lockedUntil > now);
}

function recordFailure(ip, now) {
  let f = failures.get(ip);
  if (!f || now - f.first > WINDOW_MS) f = { count: 0, first: now, lockedUntil: 0 };
  f.count += 1;
  if (f.count >= MAX_FAILURES) {
    f.lockedUntil = now + LOCK_MS;
    console.warn(`Locked out ${ip} for ${LOCK_MS / 60000} minutes after ${f.count} failed logins.`);
  }
  failures.set(ip, f);
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, f] of failures) {
    if ((!f.lockedUntil || f.lockedUntil < now) && now - f.first > WINDOW_MS) failures.delete(ip);
  }
}, 5 * 60 * 1000).unref();

// Constant-time comparison (hashing first so lengths always match).
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function checkAuth(req) {
  const h = req.headers.authorization || '';
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(h);
  if (!m) return { present: false, ok: false };
  const decoded = Buffer.from(m[1], 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  if (i < 0) return { present: true, ok: false };
  const user = decoded.slice(0, i);
  const pass = decoded.slice(i + 1);
  const passOk = safeEqual(pass, PASSWORD);
  const userOk = USER ? safeEqual(user, USER) : true;
  return { present: true, ok: passOk && userOk };
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function serveFile(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (_) {
    return send(res, 400, 'Bad request');
  }
  if (urlPath.includes('\0')) return send(res, 400, 'Bad request');
  if (urlPath.endsWith('/')) urlPath += 'index.html';

  const filePath = path.normalize(path.join(ROOT, urlPath));
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) return send(res, 404, 'Not found');
  if (path.basename(filePath).startsWith('.')) return send(res, 404, 'Not found');

  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    const type = TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': type,
      'Content-Length': st.size,
      // Behind a password: browsers may keep a private copy, shared caches may not.
      'Cache-Control': 'private, no-cache'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  // Unauthenticated health check for Render. Reveals nothing about the site.
  if (req.url === '/healthz') return send(res, 200, 'ok');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  }

  // Fail closed: no password configured means no access.
  if (!PASSWORD) return send(res, 503, 'This site is not configured yet.');

  const ip = clientIp(req);
  const now = Date.now();
  if (isLocked(ip, now)) {
    const retry = Math.ceil((failures.get(ip).lockedUntil - now) / 1000);
    return send(res, 429, 'Too many failed sign-in attempts. Try again later.', { 'Retry-After': String(retry) });
  }

  const auth = checkAuth(req);
  if (!auth.ok) {
    // Only count real attempts. The browser's first request carries no credentials.
    if (auth.present) recordFailure(ip, now);
    if (isLocked(ip, now)) {
      return send(res, 429, 'Too many failed sign-in attempts. Try again later.', { 'Retry-After': String(Math.ceil(LOCK_MS / 1000)) });
    }
    return send(res, 401, 'Sign in to view the Iowa ALICE Resource Hub.', {
      'WWW-Authenticate': `Basic realm="${REALM}", charset="UTF-8"`
    });
  }

  failures.delete(ip);
  serveFile(req, res);
});

server.listen(PORT, () => {
  console.log(`Iowa ALICE Resource Hub listening on port ${PORT}${PASSWORD ? '' : ' (locked: HUB_PASSWORD not set)'}`);
});
