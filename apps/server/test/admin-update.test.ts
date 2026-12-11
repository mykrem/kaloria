import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { makeApp } from './helpers.js';
import { Client, ORIGIN, register } from './client.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';
import { compareVersions } from '../src/lib/updater.js';

let app: FastifyInstance;
let dir: string;
let ghCalls = 0;
const prevVersion = process.env.APP_VERSION;

const github = (tag = 'v1.3.0', status = 200) =>
  (async (url: string | URL) => {
    if (String(url).startsWith('https://api.github.com/')) {
      ghCalls++;
      if (status !== 200) return new Response('{}', { status });
      return Response.json({
        tag_name: tag,
        name: `Kalória ${tag}`,
        body: '### Hozzáadva\n\n- **Új** funkció',
        html_url: `https://github.com/mykrem/kaloria/releases/tag/${tag}`,
        published_at: '2026-12-11T20:00:00Z',
      });
    }
    throw new Error(`váratlan kérés: ${String(url)}`);
  }) as typeof fetch;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kaloria-control-'));
  ghCalls = 0;
  process.env.APP_VERSION = 'v1.2.0';
});
afterEach(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
  if (prevVersion === undefined) delete process.env.APP_VERSION;
  else process.env.APP_VERSION = prevVersion;
});

async function setup(f = github(), agent = true) {
  if (agent) writeFileSync(join(dir, 'agent.json'), '{"installed":true,"type":"systemd"}');
  app = await makeApp({ UPDATE_DIR: dir }, { fetch: f });
  const c = new Client(app);
  await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
  return c;
}

describe('verzió-összehasonlítás', () => {
  it('szemantikus sorrend', () => {
    expect(compareVersions('1.2.10', '1.2.9')).toBe(1);
    expect(compareVersions('v1.3.0', '1.3.0')).toBe(0);
    expect(compareVersions('1.2.0', '2.0.0')).toBe(-1);
  });
});

describe('frissítés az admin felületről', () => {
  it('jelzi az új verziót, gyorsítótáraz, és kérésfájlt ír az ügynöknek', async () => {
    const c = await setup();
    const v = (await c.get('/api/admin/update')).json();
    expect(v).toMatchObject({
      current: '1.2.0',
      updateAvailable: true,
      latest: { version: '1.3.0' },
      agent: { installed: true },
      status: null,
    });
    await c.get('/api/admin/update');
    expect(ghCalls).toBe(1); // gyorsítótárból

    const r = await c.send('POST', '/api/admin/update', { version: '1.3.0' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().status).toEqual({ state: 'queued' });
    const req = JSON.parse(readFileSync(join(dir, 'inbox', 'request.json'), 'utf8'));
    expect(req).toMatchObject({ version: '1.3.0', requestedBy: 'anna' });

    // amíg fut, nem lehet újra kérni
    expect((await c.send('POST', '/api/admin/update', { version: '1.3.0' })).statusCode).toBe(409);

    // az ügynök állapota és naplója visszaolvasható
    rmSync(join(dir, 'inbox', 'request.json'));
    writeFileSync(
      join(dir, 'status.json'),
      JSON.stringify({ state: 'running', from: '1.2.0', to: '1.3.0', message: 'Új image letöltése…' }),
    );
    writeFileSync(join(dir, 'update.log'), 'egy\nkettő\n');
    const s = (await c.get('/api/admin/update')).json();
    expect(s.status.state).toBe('running');
    expect(s.log).toEqual(['egy', 'kettő']);
  });

  it('elutasítja: hibás/nem legutóbbi verzió, ügynök nélkül, nincs újabb', async () => {
    let c = await setup();
    expect((await c.send('POST', '/api/admin/update', { version: '1.3.0; rm -rf /' })).statusCode).toBe(400);
    expect((await c.send('POST', '/api/admin/update', { version: '1.2.5' })).statusCode).toBe(409);
    expect(existsSync(join(dir, 'inbox', 'request.json'))).toBe(false);
    await app.close();

    rmSync(join(dir, 'agent.json'));
    c = await setup(github(), false);
    const r = await c.send('POST', '/api/admin/update', { version: '1.3.0' });
    expect(r.statusCode).toBe(503);
    expect(r.json().message).toMatch(/ügynök nincs telepítve/);
    await app.close();

    c = await setup(github('v1.2.0'));
    const v = (await c.get('/api/admin/update')).json();
    expect(v.updateAvailable).toBe(false);
    expect((await c.send('POST', '/api/admin/update', { version: '1.2.0' })).statusCode).toBe(409);
  });

  it('GitHub-hiba érthető üzenettel; csak admin', async () => {
    const c = await setup(github('v1.3.0', 404));
    const v = (await c.get('/api/admin/update')).json();
    expect(v).toMatchObject({ updateAvailable: false, latest: null, error: 'Még nincs kiadás a GitHubon.' });

    await c.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    expect((await b.get('/api/admin/update')).statusCode).toBe(403);
    expect((await b.send('POST', '/api/admin/update', { version: '1.3.0' })).statusCode).toBe(403);
  });
});
