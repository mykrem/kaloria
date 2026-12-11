import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { csrf, makeApp } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

describe('alap végpontok', () => {
  it('/api/health rendben', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', db: true });
  });

  it('biztonsági fejlécek', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['permissions-policy']).toContain('camera=(self)');
  });

  it('CSRF: fejléc nélküli POST tiltva', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/valami', payload: {} });
    expect(res.statusCode).toBe(403);
  });

  it('CSRF: idegen origin tiltva', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/valami',
      headers: { ...csrf, origin: 'https://gonosz.example' },
      payload: {},
    });
    expect(res.statusCode).toBe(403);
  });

  it('ismeretlen API-útvonal 404 JSON', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/nincs', headers: csrf, payload: {} });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('not_found');
  });
});
