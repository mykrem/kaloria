import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { csrf } from './helpers.js';
import type { VirtualAuthenticator } from './virtual-authenticator.js';

export const ORIGIN = 'http://localhost:5173';

/** Egyszerű "böngésző": sütit tárol, CSRF-fejlécet küld. */
export class Client {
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

export async function register(c: Client, auth: VirtualAuthenticator, username: string, inviteCode?: string) {
  const o = await c.send('POST', '/api/auth/register/options', { username, inviteCode });
  if (o.statusCode !== 200) return o;
  const { challengeId, options } = o.json();
  return c.send('POST', '/api/auth/register/verify', { challengeId, response: auth.create(options) });
}

export async function login(c: Client, auth: VirtualAuthenticator, username?: string) {
  const o = await c.send('POST', '/api/auth/login/options', username ? { username } : {});
  const { challengeId, options } = o.json();
  return c.send('POST', '/api/auth/login/verify', { challengeId, response: auth.get(options) });
}
