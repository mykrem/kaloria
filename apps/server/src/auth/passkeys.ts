import { z } from 'zod';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { PasskeyInfo } from '@kaloria/shared';
import { credentials, recoveryCodes, sessions } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import {
  RegistrationJsonSchema,
  fromB64url,
  guessDeviceName,
  storeChallenge,
  takeChallenge,
  toB64url,
} from './webauthn.js';
import { issueRecoveryCodes, toMe } from './routes.js';

export async function passkeyRoutes(app: FastifyInstance) {
  const list = async (userId: string): Promise<PasskeyInfo[]> =>
    (
      await app.db
        .select()
        .from(credentials)
        .where(eq(credentials.userId, userId))
        .orderBy(desc(credentials.createdAt))
    ).map((c) => ({
      id: c.id,
      name: c.name,
      deviceType: c.deviceType,
      backedUp: c.backedUp,
      createdAt: c.createdAt.getTime(),
      lastUsedAt: c.lastUsedAt?.getTime() ?? null,
    }));

  app.get('/api/passkeys', { preHandler: app.requireUser }, async (req) => ({
    passkeys: await list(req.user!.id),
  }));

  // Új passkey hozzáadása – helyreállító sessionnel is (ez a helyreállítás célja).
  app.post(
    '/api/passkeys/options',
    { preHandler: app.requireUserOrRecovery, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const u = req.user!;
      const existing = await app.db
        .select({ id: credentials.id, transports: credentials.transports })
        .from(credentials)
        .where(eq(credentials.userId, u.id));
      const options = await generateRegistrationOptions({
        rpName: app.config.RP_NAME,
        rpID: app.config.RP_ID,
        userName: u.username,
        userDisplayName: u.displayName || u.username,
        userID: fromB64url(u.webauthnUserId),
        attestationType: 'none',
        excludeCredentials: existing.map((c) => ({
          id: c.id,
          transports: c.transports ? c.transports.split(',') : undefined,
        })),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      });
      return {
        challengeId: await storeChallenge(app, 'add-passkey', options.challenge, { userId: u.id }),
        options,
      };
    },
  );

  app.post(
    '/api/passkeys/verify',
    { preHandler: app.requireUserOrRecovery, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const u = req.user!;
      const body = parse(
        z.object({
          challengeId: z.string().uuid(),
          response: RegistrationJsonSchema,
          name: z.string().trim().max(60).optional(),
        }),
        req.body,
      );
      const ch = await takeChallenge(app, body.challengeId, 'add-passkey');
      if (ch.userId !== u.id) throw badRequest('A kérés érvénytelen.');
      let v;
      try {
        v = await verifyRegistrationResponse({
          response: body.response,
          expectedChallenge: ch.challenge,
          expectedOrigin: app.config.origin,
          expectedRPID: app.config.RP_ID,
          requireUserVerification: false,
        });
      } catch (err) {
        req.log.warn({ err }, 'passkey hozzáadása sikertelen');
        throw badRequest('A passkey nem ellenőrizhető. Próbáld újra.');
      }
      if (!v.verified) throw badRequest('A passkey nem ellenőrizhető. Próbáld újra.');
      const info = v.registrationInfo;
      const dup = (
        await app.db
          .select({ id: credentials.id })
          .from(credentials)
          .where(eq(credentials.id, info.credential.id))
      )[0];
      if (dup) throw conflict('Ez a passkey már regisztrálva van.');
      await app.db.insert(credentials).values({
        id: info.credential.id,
        userId: u.id,
        publicKey: toB64url(info.credential.publicKey),
        counter: info.credential.counter,
        transports: info.credential.transports?.join(',') ?? null,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        aaguid: info.aaguid,
        name: body.name || guessDeviceName(req.headers['user-agent']),
        lastUsedAt: new Date(),
      });

      let recoveryCodesOut: string[] | undefined;
      if (u.recovery) {
        // Helyreállítás kész: a korlátozott session helyett teljes értékű session,
        // a többi (esetleg ellopott eszközön lévő) session megszűnik.
        await app.db.delete(sessions).where(eq(sessions.userId, u.id));
        await app.createSession(req, reply, u.id);
        const left =
          (
            await app.db
              .select({ n: count() })
              .from(recoveryCodes)
              .where(and(eq(recoveryCodes.userId, u.id), isNull(recoveryCodes.usedAt)))
          )[0]?.n ?? 0;
        if (left <= 2) recoveryCodesOut = await issueRecoveryCodes(app, app.db, u.id);
      }
      return {
        passkeys: await list(u.id),
        user: toMe({ ...u, recovery: false }),
        recoveryCodes: recoveryCodesOut,
      };
    },
  );

  app.patch('/api/passkeys/:id', { preHandler: app.requireUser }, async (req) => {
    const { id } = parse(z.object({ id: z.string().min(1).max(1024) }), req.params);
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }), req.body);
    const r = (
      await app.db
        .update(credentials)
        .set({ name })
        .where(and(eq(credentials.id, id), eq(credentials.userId, req.user!.id)))
        .returning({ id: credentials.id })
    )[0];
    if (!r) throw notFound('Nincs ilyen passkey.');
    return { passkeys: await list(req.user!.id) };
  });

  app.delete('/api/passkeys/:id', { preHandler: app.requireUser }, async (req) => {
    const { id } = parse(z.object({ id: z.string().min(1).max(1024) }), req.params);
    const uid = req.user!.id;
    await app.db.transaction(async (tx) => {
      const n =
        (await tx.select({ n: count() }).from(credentials).where(eq(credentials.userId, uid)))[0]?.n ?? 0;
      const own = (
        await tx
          .select({ id: credentials.id })
          .from(credentials)
          .where(and(eq(credentials.id, id), eq(credentials.userId, uid)))
      )[0];
      if (!own) throw notFound('Nincs ilyen passkey.');
      if (n <= 1) throw conflict('Az utolsó passkey nem törölhető – előbb adj hozzá egy másikat.');
      await tx.delete(credentials).where(eq(credentials.id, id));
    });
    return { passkeys: await list(uid) };
  });

  // Helyreállító kódok
  app.get('/api/account/recovery-codes', { preHandler: app.requireUser }, async (req) => {
    const rows = await app.db
      .select({ usedAt: recoveryCodes.usedAt })
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, req.user!.id));
    return { total: rows.length, remaining: rows.filter((r) => !r.usedAt).length };
  });

  app.post(
    '/api/account/recovery-codes',
    { preHandler: app.requireUser, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req) => ({ recoveryCodes: await issueRecoveryCodes(app, app.db, req.user!.id) }),
  );
}
