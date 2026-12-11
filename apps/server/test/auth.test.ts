import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { csrf, makeApp } from './helpers.js';
import { VirtualAuthenticator } from './virtual-authenticator.js';

const ORIGIN = 'http://localhost:5173';

/** Egyszerű "böngésző": sütit tárol, CSRF-fejlécet küld. */
class Client {
  cookie = '';
  constructor(private app: FastifyInstance) {}
  private keep(res: LightMyRequestResponse) {
    const sc = res.cookies.find((c) => c.name === 'kaloria_sid');
    if (sc) this.cookie = sc.value ? `kaloria_sid=${sc.value}` : '';
    return res;
  }
  async get(url: string) {
    return this.keep(await this.app.inject({ method: 'GET', url, headers: { cookie: this.cookie } }));
  }
  async send(method: 'POST' | 'PATCH' | 'DELETE' | 'PUT', url: string, payload: unknown = {}) {
    return this.keep(
      await this.app.inject({
        method,
        url,
        payload: payload as object,
        headers: { ...csrf, cookie: this.cookie },
      }),
    );
  }
}

async function register(c: Client, auth: VirtualAuthenticator, username: string, inviteCode?: string) {
  const o = await c.send('POST', '/api/auth/register/options', { username, inviteCode });
  if (o.statusCode !== 200) return o;
  const { challengeId, options } = o.json();
  return c.send('POST', '/api/auth/register/verify', { challengeId, response: auth.create(options) });
}

async function login(c: Client, auth: VirtualAuthenticator, username?: string) {
  const o = await c.send('POST', '/api/auth/login/options', username ? { username } : {});
  const { challengeId, options } = o.json();
  return c.send('POST', '/api/auth/login/verify', { challengeId, response: auth.get(options) });
}

let app: FastifyInstance;
beforeEach(async () => {
  app = await makeApp();
});
afterEach(async () => {
  await app.close();
});

describe('regisztráció és belépés passkey-jel', () => {
  it('az első felhasználó admin lesz, 10 helyreállító kódot kap, és be van lépve', async () => {
    const c = new Client(app);
    expect((await c.get('/api/auth/status')).json()).toEqual({
      setupRequired: true,
      registrationMode: 'invite',
    });
    const res = await register(c, new VirtualAuthenticator(ORIGIN), 'Anna');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user.role).toBe('admin');
    expect(body.recoveryCodes).toHaveLength(10);
    expect(new Set(body.recoveryCodes).size).toBe(10);
    expect((await c.get('/api/auth/me')).json().user.username).toBe('Anna');
    expect((await c.get('/api/auth/status')).json().setupRequired).toBe(false);
  });

  it('belépés felhasználónévvel és felhasználónév nélkül (discoverable)', async () => {
    const auth = new VirtualAuthenticator(ORIGIN);
    await register(new Client(app), auth, 'anna');
    const c1 = new Client(app);
    expect((await login(c1, auth, 'ANNA')).statusCode).toBe(200);
    expect((await c1.get('/api/auth/me')).json().user.username).toBe('anna');
    const c2 = new Client(app);
    expect((await login(c2, auth)).statusCode).toBe(200);
  });

  it('a második regisztrációhoz meghívókód kell; a kód egyszer használható', async () => {
    const admin = new Client(app);
    await register(admin, new VirtualAuthenticator(ORIGIN), 'admin');
    const noInvite = await register(new Client(app), new VirtualAuthenticator(ORIGIN), 'bela');
    expect(noInvite.statusCode).toBe(403);
    expect(noInvite.json().error).toBe('invite_required');

    const inv = await admin.send('POST', '/api/admin/invites', { maxUses: 1 });
    const code: string = inv.json().code;
    const ok = await register(new Client(app), new VirtualAuthenticator(ORIGIN), 'bela', code.toLowerCase());
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.role).toBe('user');
    const again = await register(new Client(app), new VirtualAuthenticator(ORIGIN), 'cecil', code);
    expect(again.statusCode).toBe(403);
  });

  it('nyitott módban meghívó nélkül is lehet regisztrálni, zárt módban nem', async () => {
    const admin = new Client(app);
    await register(admin, new VirtualAuthenticator(ORIGIN), 'admin');
    await admin.send('PUT', '/api/admin/registration', { mode: 'open' });
    expect((await register(new Client(app), new VirtualAuthenticator(ORIGIN), 'nyitott')).statusCode).toBe(
      200,
    );
    await admin.send('PUT', '/api/admin/registration', { mode: 'closed' });
    expect((await register(new Client(app), new VirtualAuthenticator(ORIGIN), 'zart')).statusCode).toBe(403);
  });

  it('foglalt felhasználónév (kis/nagybetűtől függetlenül)', async () => {
    const admin = new Client(app);
    await register(admin, new VirtualAuthenticator(ORIGIN), 'Anna');
    await admin.send('PUT', '/api/admin/registration', { mode: 'open' });
    const res = await register(new Client(app), new VirtualAuthenticator(ORIGIN), 'anna');
    expect(res.statusCode).toBe(409);
  });

  it('felsorolás elleni védelem: nem létező név is valószerű opciókat kap, a hiba egységes', async () => {
    const auth = new VirtualAuthenticator(ORIGIN);
    await register(new Client(app), auth, 'anna');
    const c = new Client(app);
    const a = (await c.send('POST', '/api/auth/login/options', { username: 'nincsilyen' })).json();
    const b = (await c.send('POST', '/api/auth/login/options', { username: 'nincsilyen' })).json();
    expect(a.options.allowCredentials).toHaveLength(1);
    expect(a.options.allowCredentials[0].id).toBe(b.options.allowCredentials[0].id);
    // anna passkey-je nem használható más névre kapott challenge-dzsel
    const opts = (await c.send('POST', '/api/auth/login/options', { username: 'nincsilyen' })).json();
    const resp = auth.get({ ...opts.options, allowCredentials: [] });
    const r = await c.send('POST', '/api/auth/login/verify', {
      challengeId: opts.challengeId,
      response: resp,
    });
    expect(r.statusCode).toBe(401);
    expect(r.json().error).toBe('login_failed');
  });

  it('a challenge egyszer használható (replay védelem)', async () => {
    const auth = new VirtualAuthenticator(ORIGIN);
    await register(new Client(app), auth, 'anna');
    const c = new Client(app);
    const { challengeId, options } = (await c.send('POST', '/api/auth/login/options', {})).json();
    const resp = auth.get(options);
    expect((await c.send('POST', '/api/auth/login/verify', { challengeId, response: resp })).statusCode).toBe(
      200,
    );
    expect((await c.send('POST', '/api/auth/login/verify', { challengeId, response: resp })).statusCode).toBe(
      400,
    );
  });

  it('idegen origin-ről érkező passkey-válasz elutasítva', async () => {
    const c = new Client(app);
    const res = await register(c, new VirtualAuthenticator('https://gonosz.example'), 'anna');
    expect(res.statusCode).toBe(400);
    expect((await c.get('/api/auth/me')).json().user).toBeNull();
  });

  it('kilépés után nincs session', async () => {
    const c = new Client(app);
    await register(c, new VirtualAuthenticator(ORIGIN), 'anna');
    await c.send('POST', '/api/auth/logout');
    expect((await c.get('/api/auth/me')).json().user).toBeNull();
  });
});

describe('több passkey', () => {
  it('hozzáadás, átnevezés, törlés; az utolsó nem törölhető', async () => {
    const phone = new VirtualAuthenticator(ORIGIN);
    const c = new Client(app);
    await register(c, phone, 'anna');
    const laptop = new VirtualAuthenticator(ORIGIN);
    const o = (await c.send('POST', '/api/passkeys/options')).json();
    expect(o.options.excludeCredentials).toHaveLength(1);
    const added = await c.send('POST', '/api/passkeys/verify', {
      challengeId: o.challengeId,
      response: laptop.create(o.options),
      name: 'Laptop',
    });
    expect(added.statusCode).toBe(200);
    const list = added.json().passkeys as { id: string; name: string; lastUsedAt: number | null }[];
    expect(list).toHaveLength(2);

    // a laptoppal is be lehet lépni
    expect((await login(new Client(app), laptop, 'anna')).statusCode).toBe(200);

    const lap = list.find((p) => p.name === 'Laptop')!;
    const ren = await c.send('PATCH', `/api/passkeys/${encodeURIComponent(lap.id)}`, {
      name: 'Munkahelyi laptop',
    });
    expect(ren.json().passkeys.map((p: { name: string }) => p.name)).toContain('Munkahelyi laptop');

    expect((await c.send('DELETE', `/api/passkeys/${encodeURIComponent(lap.id)}`)).statusCode).toBe(200);
    const last = (await c.get('/api/passkeys')).json().passkeys[0];
    const del = await c.send('DELETE', `/api/passkeys/${encodeURIComponent(last.id)}`);
    expect(del.statusCode).toBe(409);
  });

  it('más felhasználó passkey-je nem törölhető', async () => {
    const a = new Client(app);
    await register(a, new VirtualAuthenticator(ORIGIN), 'anna');
    await a.send('PUT', '/api/admin/registration', { mode: 'open' });
    const b = new Client(app);
    await register(b, new VirtualAuthenticator(ORIGIN), 'bela');
    const annaKey = (await a.get('/api/passkeys')).json().passkeys[0].id;
    expect((await b.send('DELETE', `/api/passkeys/${encodeURIComponent(annaKey)}`)).statusCode).toBe(404);
  });
});

describe('helyreállító kódok', () => {
  it('kóddal korlátozott session, új passkey után teljes; a kód egyszer használható', async () => {
    const c0 = new Client(app);
    const codes: string[] = (await register(c0, new VirtualAuthenticator(ORIGIN), 'anna')).json()
      .recoveryCodes;

    const c = new Client(app);
    const bad = await c.send('POST', '/api/auth/recovery', { username: 'anna', code: 'AAAA-BBBB-CCCC' });
    expect(bad.statusCode).toBe(401);

    const ok = await c.send('POST', '/api/auth/recovery', {
      username: 'anna',
      code: codes[0]!.replace(/-/g, ' '),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.recovery).toBe(true);
    expect(ok.json().remainingCodes).toBe(9);
    // korlátozott: a passkey-lista sem érhető el
    expect((await c.get('/api/passkeys')).statusCode).toBe(403);

    const fresh = new VirtualAuthenticator(ORIGIN);
    const o = (await c.send('POST', '/api/passkeys/options')).json();
    const v = await c.send('POST', '/api/passkeys/verify', {
      challengeId: o.challengeId,
      response: fresh.create(o.options),
    });
    expect(v.statusCode).toBe(200);
    expect(v.json().user.recovery).toBe(false);
    expect((await c.get('/api/passkeys')).statusCode).toBe(200);
    // a régi session megszűnt (pl. elveszett eszköz)
    expect((await c0.get('/api/auth/me')).json().user).toBeNull();

    const reuse = await new Client(app).send('POST', '/api/auth/recovery', {
      username: 'anna',
      code: codes[0],
    });
    expect(reuse.statusCode).toBe(401);
  });

  it('új kódok generálása érvényteleníti a régieket', async () => {
    const c = new Client(app);
    const old: string[] = (await register(c, new VirtualAuthenticator(ORIGIN), 'anna')).json().recoveryCodes;
    const fresh: string[] = (await c.send('POST', '/api/account/recovery-codes')).json().recoveryCodes;
    expect(fresh).toHaveLength(10);
    const r = await new Client(app).send('POST', '/api/auth/recovery', { username: 'anna', code: old[1] });
    expect(r.statusCode).toBe(401);
  });
});

describe('admin', () => {
  it('nem admin nem éri el; az utolsó admin nem fokozható le', async () => {
    const admin = new Client(app);
    const me = (await register(admin, new VirtualAuthenticator(ORIGIN), 'admin')).json().user;
    await admin.send('PUT', '/api/admin/registration', { mode: 'open' });
    const user = new Client(app);
    await register(user, new VirtualAuthenticator(ORIGIN), 'user');
    expect((await user.get('/api/admin/users')).statusCode).toBe(403);
    expect((await admin.send('PATCH', `/api/admin/users/${me.id}`, { role: 'user' })).statusCode).toBe(409);
    expect((await admin.send('DELETE', `/api/admin/users/${me.id}`)).statusCode).toBe(409);
  });

  it('letiltott felhasználó sessionje megszűnik', async () => {
    const admin = new Client(app);
    await register(admin, new VirtualAuthenticator(ORIGIN), 'admin');
    await admin.send('PUT', '/api/admin/registration', { mode: 'open' });
    const u = new Client(app);
    const uid = (await register(u, new VirtualAuthenticator(ORIGIN), 'user')).json().user.id;
    await admin.send('PATCH', `/api/admin/users/${uid}`, { disabled: true });
    expect((await u.get('/api/auth/me')).json().user).toBeNull();
  });
});
