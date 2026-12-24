// middleware/rateLimitMiddleware.js
// Lichtgewicht in-memory rate limiter tegen brute-force aanvallen op login, registratie en 2FA.

const stores = new Map();

function createRateLimiter({
  name = 'default',
  windowMs = 15 * 60 * 1000,
  maxRequests = 8,
  message = 'Te veel pogingen. Probeer het over enkele minuten opnieuw.',
  keyGenerator = null,
}) {
  if (!stores.has(name)) {
    stores.set(name, new Map());
  }
  const store = stores.get(name);

  // Periodieke opruiming van verlopen entries zodat geheugen klein blijft
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of store.entries()) {
      if (now > entry.resetAt) {
        store.delete(k);
      }
    }
  }, Math.max(60 * 1000, windowMs));
  if (cleanup.unref) cleanup.unref();

  return (req, res, next) => {
    const now = Date.now();
    const rawIp =
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const key = keyGenerator ? keyGenerator(req, rawIp) : rawIp;

    let entry = store.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(key, entry);
    }

    entry.count += 1;

    if (entry.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      const retryMins = Math.max(1, Math.ceil(retryAfterSec / 60));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        message: `${message} (Wacht ongeveer ${retryMins} ${retryMins === 1 ? 'minuut' : 'minuten'}).`,
        code: 'RATE_LIMITED',
        retryAfterSeconds: retryAfterSec,
      });
    }

    next();
  };
}

const loginRateLimiter = createRateLimiter({
  name: 'auth_login',
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: 'Te veel inlogpogingen vanaf dit apparaat.',
  keyGenerator: (req, ip) => `${ip}:${String(req.body?.username || '').trim().toLowerCase()}`,
});

const registerRateLimiter = createRateLimiter({
  name: 'auth_register',
  windowMs: 60 * 60 * 1000,
  maxRequests: 5,
  message: 'Te veel registratiepogingen vanaf dit IP-adres.',
});

const twoFactorRateLimiter = createRateLimiter({
  name: 'auth_2fa',
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: 'Te veel 2FA-verificatiepogingen.',
});

module.exports = {
  createRateLimiter,
  loginRateLimiter,
  registerRateLimiter,
  twoFactorRateLimiter,
};
