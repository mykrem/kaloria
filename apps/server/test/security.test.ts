import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { csrf, makeApp } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  // hamis tesztértékek
  app = await makeApp({ GROQ_API_KEY: 'gsk_env_kulcs_1234567890abcdef', USDA_API_KEY: 'usda-titok-123' }); // gitleaks:allow
});
afterAll(async () => {
  await app.close();
});

describe('biztonsági fejlécek', () => {
  it('szigorú CSP és társai', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/health' });
    const csp = String(r.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toMatch(/connect-src 'self' https:\/\/images\.openfoodfacts\.org/);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['referrer-policy']).toBe('same-origin');
    expect(String(r.headers['permissions-policy'])).toContain('geolocation=()');
  });

  it('a health végpont nem szivárogtat titkot', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/health' });
    expect(r.body).not.toContain('gsk_');
    expect(r.body).not.toContain('usda-titok');
    expect(r.json()).toMatchObject({ status: 'ok', ai: true });
  });
});

describe('CSRF és eredet', () => {
  it('módosító kérés CSRF-fejléc nélkül → 403', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/logout', payload: {} });
    expect(r.statusCode).toBe(403);
  });
  it('idegen Origin → 403', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { ...csrf, origin: 'https://gonosz.example' },
      payload: {},
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('hozzáférés', () => {
  const protectedRoutes: [string, string][] = [
    ['GET', '/api/log?date=2026-12-11'],
    ['GET', '/api/stats?from=2026-12-01&to=2026-12-11'],
    ['GET', '/api/account/export'],
    ['POST', '/api/ai/text'],
    ['POST', '/api/ai/label'],
    ['POST', '/api/foods/generate'],
    ['POST', '/api/foods/generate/questions'],
    ['POST', '/api/ai/portion'],
    ['GET', '/api/templates'],
    ['POST', `/api/templates/${crypto.randomUUID()}/log`],
    ['POST', `/api/foods/${crypto.randomUUID()}/report`],
    ['POST', `/api/foods/${crypto.randomUUID()}/units`],
    ['GET', '/api/admin/foods/duplicates'],
    ['POST', '/api/admin/foods/duplicates/ai'],
    ['GET', '/api/admin/reports'],
    ['GET', '/api/admin/ai'],
    ['GET', '/api/admin/backups'],
    ['GET', '/api/admin/system'],
    ['DELETE', '/api/account'],
    ['GET', '/api/recipes'],
    ['GET', '/api/body'],
  ];
  it.each(protectedRoutes)('%s %s bejelentkezés nélkül → 401', async (method, url) => {
    const r = await app.inject({
      method: method as 'GET',
      url,
      headers: csrf,
      payload: method === 'GET' ? undefined : {},
    });
    expect(r.statusCode).toBe(401);
  });
});

describe('méretkorlát', () => {
  it('túl nagy JSON → 413', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/register/options',
      headers: { ...csrf, 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'x'.repeat(2 * 1024 * 1024) }),
    });
    expect(r.statusCode).toBe(413);
  });
});
