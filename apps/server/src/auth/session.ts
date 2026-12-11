import fp from 'fastify-plugin';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sessions, users, challenges } from '../db/schema.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { clientIp } from '../lib/ip.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
/** ennyi idő után hosszabbítjuk meg a csúszó lejáratot (és frissítjük a sütit) */
const TOUCH_AFTER_MS = 60 * 60 * 1000;

export type SessionUser = typeof users.$inferSelect & { sessionId: string; recovery: boolean };

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
  interface FastifyInstance {
    sessionCookieName: string;
    createSession: (
      req: FastifyRequest,
      reply: FastifyReply,
      userId: string,
      recovery?: boolean,
    ) => Promise<void>;
    destroySession: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireUser: (req: FastifyRequest) => Promise<void>;
    /** helyreállító sessionnel is elérhető (passkey hozzáadása) */
    requireUserOrRecovery: (req: FastifyRequest) => Promise<void>;
    requireAdmin: (req: FastifyRequest) => Promise<void>;
  }
}

export const sessionPlugin = fp(async (app) => {
  const secure = app.config.secureCookies;
  // __Host- előtag: csak Secure, Path=/, Domain nélkül – aldomainről nem írható felül
  const name = secure ? '__Host-kaloria_sid' : 'kaloria_sid';
  app.decorate('sessionCookieName', name);
  app.decorateRequest('user', null);

  const cookieOpts = (expires: Date) => ({
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    expires,
  });

  app.decorate(
    'createSession',
    async (req: FastifyRequest, reply: FastifyReply, userId: string, recovery = false) => {
      const token = randomToken(32);
      const now = Date.now();
      const expiresAt = new Date(now + (recovery ? 15 * 60 * 1000 : SESSION_TTL_MS));
      await app.db.insert(sessions).values({
        id: sha256(token),
        userId,
        expiresAt,
        recovery,
        ip: clientIp(req),
        userAgent: req.headers['user-agent']?.slice(0, 300) ?? null,
        lastSeenAt: new Date(now),
      });
      reply.setCookie(name, token, cookieOpts(expiresAt));
    },
  );

  app.decorate('destroySession', async (req: FastifyRequest, reply: FastifyReply) => {
    const token = req.cookies[name];
    if (token) await app.db.delete(sessions).where(eq(sessions.id, sha256(token)));
    reply.clearCookie(name, { path: '/' });
  });

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    const token = req.cookies[name];
    if (!token) return;
    const id = sha256(token);
    const now = Date.now();
    const row = (
      await app.db
        .select()
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date(now))))
    )[0];
    if (!row || row.users.disabled) {
      reply.clearCookie(name, { path: '/' });
      return;
    }
    req.user = { ...row.users, sessionId: id, recovery: row.sessions.recovery };
    const last = row.sessions.lastSeenAt?.getTime() ?? 0;
    if (!row.sessions.recovery && now - last > TOUCH_AFTER_MS) {
      const expiresAt = new Date(now + SESSION_TTL_MS);
      await app.db
        .update(sessions)
        .set({ expiresAt, lastSeenAt: new Date(now), ip: clientIp(req) })
        .where(eq(sessions.id, id));
      reply.setCookie(name, token, cookieOpts(expiresAt));
    }
  });

  app.decorate('requireUserOrRecovery', async (req: FastifyRequest) => {
    if (!req.user) throw unauthorized();
  });
  app.decorate('requireUser', async (req: FastifyRequest) => {
    if (!req.user) throw unauthorized();
    if (req.user.recovery) throw forbidden('Előbb regisztrálj egy új passkey-t.');
  });
  app.decorate('requireAdmin', async (req: FastifyRequest) => {
    if (!req.user) throw unauthorized();
    if (req.user.recovery || req.user.role !== 'admin') throw forbidden();
  });

  // Lejárt sessionök és challenge-ek takarítása
  const cleanup = async () => {
    const now = new Date();
    await app.db.delete(sessions).where(lt(sessions.expiresAt, now));
    await app.db.delete(challenges).where(lt(challenges.expiresAt, now));
  };
  await cleanup();
  const timer = setInterval(
    () => void cleanup().catch((e) => app.log.warn({ err: e }, 'takarítás sikertelen')),
    10 * 60 * 1000,
  );
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));
});
