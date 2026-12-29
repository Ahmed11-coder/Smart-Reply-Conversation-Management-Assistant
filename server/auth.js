import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';

const COOKIE = 'kenze_session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

function safeEqual(a, b) {
  const left = createHmac('sha256', 'compare').update(String(a)).digest();
  const right = createHmac('sha256', 'compare').update(String(b)).digest();
  return timingSafeEqual(left, right);
}

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

/** Single shared password. Changing APP_PASSWORD signs everyone out. */
export function createAuth(config) {
  const password = config.appPassword || '';
  const enabled = Boolean(password);
  const sign = (expires) => createHmac('sha256', password).update(`session:${expires}`).digest('hex');
  const failures = new Map();

  function isSignedIn(req) {
    if (!enabled) return true;
    const [expires, signature] = readCookie(req, COOKIE).split('.');
    if (!expires || !signature || !(Number(expires) > Date.now())) return false;
    return safeEqual(signature, sign(expires));
  }

  function setCookie(req, res, value, maxAgeMs) {
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.set(
      'Set-Cookie',
      `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? '; Secure' : ''}`,
    );
  }

  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/session', (req, res) => {
    res.json({ required: enabled, signedIn: isSignedIn(req) });
  });

  router.post('/login', (req, res) => {
    if (!enabled) return res.json({ ok: true });
    const key = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = failures.get(key);
    if (!entry || entry.until <= now) entry = { count: 0, until: now + LOCK_MS };
    if (entry.count >= MAX_FAILURES) {
      return res.status(429).json({ error: 'محاولات كتير. جرّبي بعد ربع ساعة.', code: 'TOO_MANY_ATTEMPTS' });
    }
    if (!safeEqual(req.body?.password ?? '', password)) {
      entry.count += 1;
      failures.set(key, entry);
      return res.status(401).json({ error: 'كلمة السر غلط.', code: 'BAD_PASSWORD' });
    }
    failures.delete(key);
    const expires = String(now + SESSION_MS);
    setCookie(req, res, `${expires}.${sign(expires)}`, SESSION_MS);
    res.json({ ok: true });
  });

  router.post('/logout', (req, res) => {
    setCookie(req, res, '', 0);
    res.json({ ok: true });
  });

  function requireAuth(req, res, next) {
    if (isSignedIn(req)) return next();
    res.status(401).json({ error: 'لازم تسجلي الدخول.', code: 'AUTH_REQUIRED' });
  }

  return { enabled, router, requireAuth };
}
