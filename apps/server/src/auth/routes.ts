import { z } from 'zod';
import { and, count, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { normalizeUsername, UsernameSchema, type AuthStatus, type MeUser } from '@kaloria/shared';
import { credentials, invites, recoveryCodes, sessions, users } from '../db/schema.js';
import type { Db } from '../db/index.js';
import { HttpError, badRequest, conflict, forbidden } from '../lib/errors.js';
import { hmac, humanCode, normalizeCode, randomToken } from '../lib/crypto.js';
import { parse } from '../lib/validate.js';
import {
  AuthenticationJsonSchema,
  RegistrationJsonSchema,
  fromB64url,
  guessDeviceName,
  storeChallenge,
  takeChallenge,
  toB64url,
} from './webauthn.js';
import type { SessionUser } from './session.js';

export const RECOVERY_CODE_COUNT = 10;
/** névvel kért, de nem létező felhasználóhoz kötött challenge jelölése */
const NO_USER = '!nincs';
const LOGIN_FAILED = 'A belépés nem sikerült. Ellenőrizd az adatokat, és próbáld újra.';

const strict = { rateLimit: { max: 10, timeWindow: '1 minute' } };
const veryStrict = { rateLimit: { max: 5, timeWindow: '15 minutes' } };

export function toMe(u: SessionUser): MeUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    recovery: u.recovery,
    storeImages: u.storeImages,
  };
}

export function codeHash(app: FastifyInstance, code: string) {
  return hmac(app.config.SESSION_SECRET, normalizeCode(code));
}

/** Új helyreállító kódok: a régiek törlődnek. A nyers kódokat csak egyszer adjuk vissza. */
export async function issueRecoveryCodes(app: FastifyInstance, db: Db, userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => humanCode(3, 4));
  await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
  await db.insert(recoveryCodes).values(codes.map((c) => ({ userId, codeHash: codeHash(app, c) })));
  return codes;
}

async function userCount(db: Db): Promise<number> {
  return (await db.select({ n: count() }).from(users))[0]?.n ?? 0;
}

async function findInvite(app: FastifyInstance, code: string) {
  const inv = (
    await app.db
      .select()
      .from(invites)
      .where(eq(invites.codeHash, codeHash(app, code)))
  )[0];
  if (!inv) return null;
  if (inv.uses >= inv.maxUses) return null;
  if (inv.expiresAt && inv.expiresAt.getTime() < Date.now()) return null;
  return inv;
}

interface RegisterPayload {
  username: string;
  usernameNorm: string;
  displayName: string | null;
  webauthnUserId: string;
  inviteId: string | null;
}

export async function authRoutes(app: FastifyInstance) {
  const rp = () => ({ rpID: app.config.RP_ID, expectedOrigin: app.config.origin });

  app.get('/api/auth/status', async (): Promise<AuthStatus> => {
    return {
      setupRequired: (await userCount(app.db)) === 0,
      registrationMode: app.settings.get('registrationMode'),
    };
  });

  app.get('/api/auth/me', async (req) => ({ user: req.user ? toMe(req.user) : null }));

  // ------------------------------------------------------------------ regisztráció

  app.post('/api/auth/register/options', { config: strict }, async (req) => {
    const body = parse(
      z.object({
        username: UsernameSchema,
        displayName: z.string().trim().max(60).optional(),
        inviteCode: z.string().trim().max(40).optional(),
      }),
      req.body,
    );
    const setup = (await userCount(app.db)) === 0;
    let inviteId: string | null = null;
    if (!setup) {
      const mode = app.settings.get('registrationMode');
      if (mode === 'closed') throw forbidden('A regisztráció jelenleg le van zárva.');
      if (mode === 'invite') {
        const inv = body.inviteCode ? await findInvite(app, body.inviteCode) : null;
        if (!inv)
          throw new HttpError(403, 'invite_required', 'Érvényes meghívókód szükséges a regisztrációhoz.');
        inviteId = inv.id;
      } else if (body.inviteCode) {
        inviteId = (await findInvite(app, body.inviteCode))?.id ?? null;
      }
    }
    const usernameNorm = normalizeUsername(body.username);
    const taken = (
      await app.db.select({ id: users.id }).from(users).where(eq(users.usernameNorm, usernameNorm))
    )[0];
    if (taken) throw conflict('Ez a felhasználónév már foglalt.');

    const webauthnUserId = randomToken(32);
    const options = await generateRegistrationOptions({
      rpName: app.config.RP_NAME,
      rpID: app.config.RP_ID,
      userName: body.username,
      userDisplayName: body.displayName || body.username,
      userID: fromB64url(webauthnUserId),
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    });
    const payload: RegisterPayload = {
      username: body.username.trim(),
      usernameNorm,
      displayName: body.displayName || null,
      webauthnUserId,
      inviteId,
    };
    const challengeId = await storeChallenge(app, 'register', options.challenge, { payload });
    return { challengeId, options };
  });

  app.post('/api/auth/register/verify', { config: strict }, async (req, reply) => {
    const body = parse(
      z.object({
        challengeId: z.string().uuid(),
        response: RegistrationJsonSchema,
        deviceName: z.string().trim().max(60).optional(),
      }),
      req.body,
    );
    const ch = await takeChallenge(app, body.challengeId, 'register');
    const p = JSON.parse(ch.payload ?? '{}') as RegisterPayload;

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: ch.challenge,
        expectedOrigin: rp().expectedOrigin,
        expectedRPID: rp().rpID,
        requireUserVerification: false,
      });
    } catch (err) {
      req.log.warn({ err }, 'passkey regisztráció ellenőrzése sikertelen');
      throw badRequest('A passkey nem ellenőrizhető. Próbáld újra.');
    }
    if (!verification.verified) throw badRequest('A passkey nem ellenőrizhető. Próbáld újra.');
    const info = verification.registrationInfo;

    const created = await app.db.transaction(async (tx) => {
      const isFirst = ((await tx.select({ n: count() }).from(users))[0]?.n ?? 0) === 0;
      if (!isFirst && app.settings.get('registrationMode') === 'closed') {
        throw forbidden('A regisztráció jelenleg le van zárva.');
      }
      if (!isFirst && app.settings.get('registrationMode') === 'invite' && !p.inviteId) {
        throw new HttpError(403, 'invite_required', 'Érvényes meghívókód szükséges a regisztrációhoz.');
      }
      if (p.inviteId && !isFirst) {
        const inv = (await tx.select().from(invites).where(eq(invites.id, p.inviteId)))[0];
        if (!inv || inv.uses >= inv.maxUses || (inv.expiresAt && inv.expiresAt.getTime() < Date.now())) {
          throw new HttpError(403, 'invite_required', 'A meghívókód már nem érvényes.');
        }
        await tx
          .update(invites)
          .set({ uses: inv.uses + 1 })
          .where(eq(invites.id, inv.id));
      }
      const exists = (
        await tx.select({ id: users.id }).from(users).where(eq(users.usernameNorm, p.usernameNorm))
      )[0];
      if (exists) throw conflict('Ez a felhasználónév már foglalt.');

      const user = (
        await tx
          .insert(users)
          .values({
            username: p.username,
            usernameNorm: p.usernameNorm,
            displayName: p.displayName,
            role: isFirst ? 'admin' : 'user',
            webauthnUserId: p.webauthnUserId,
          })
          .returning()
      )[0]!;
      await tx.insert(credentials).values({
        id: info.credential.id,
        userId: user.id,
        publicKey: toB64url(info.credential.publicKey),
        counter: info.credential.counter,
        transports: info.credential.transports?.join(',') ?? null,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        aaguid: info.aaguid,
        name: body.deviceName || guessDeviceName(req.headers['user-agent']),
        lastUsedAt: new Date(),
      });
      const codes = await issueRecoveryCodes(app, tx as unknown as Db, user.id);
      return { user, codes };
    });

    await app.createSession(req, reply, created.user.id);
    req.log.info({ userId: created.user.id, role: created.user.role }, 'új felhasználó regisztrált');
    return {
      user: toMe({ ...created.user, sessionId: '', recovery: false }),
      recoveryCodes: created.codes,
    };
  });

  // ------------------------------------------------------------------ belépés

  app.post('/api/auth/login/options', { config: strict }, async (req) => {
    const body = parse(z.object({ username: z.string().trim().max(64).optional() }), req.body ?? {});
    let allow: { id: string; transports?: string[] }[] | undefined;
    let userId: string | null = null;
    if (body.username) {
      const norm = normalizeUsername(body.username);
      const user = (await app.db.select().from(users).where(eq(users.usernameNorm, norm)))[0];
      if (user && !user.disabled) {
        userId = user.id;
        allow = (
          await app.db
            .select({ id: credentials.id, transports: credentials.transports })
            .from(credentials)
            .where(eq(credentials.userId, user.id))
        ).map((c) => ({ id: c.id, transports: c.transports ? c.transports.split(',') : undefined }));
      } else {
        // Felsorolás elleni védelem: nem létező névre is determinisztikus, valószerű választ adunk.
        allow = [{ id: hmac(app.config.SESSION_SECRET, `fake:${norm}`), transports: ['internal', 'hybrid'] }];
        // A challenge így semmilyen valódi felhasználóhoz nem használható fel.
        userId = NO_USER;
      }
    }
    const options = await generateAuthenticationOptions({
      rpID: app.config.RP_ID,
      allowCredentials: allow,
      userVerification: 'preferred',
    });
    const challengeId = await storeChallenge(app, 'login', options.challenge, { userId });
    return { challengeId, options };
  });

  app.post('/api/auth/login/verify', { config: strict }, async (req, reply) => {
    const body = parse(
      z.object({ challengeId: z.string().uuid(), response: AuthenticationJsonSchema }),
      req.body,
    );
    const ch = await takeChallenge(app, body.challengeId, 'login');
    const cred = (await app.db.select().from(credentials).where(eq(credentials.id, body.response.id)))[0];
    if (!cred || (ch.userId && ch.userId !== cred.userId))
      throw new HttpError(401, 'login_failed', LOGIN_FAILED);
    const user = (await app.db.select().from(users).where(eq(users.id, cred.userId)))[0];
    if (!user || user.disabled) throw new HttpError(401, 'login_failed', LOGIN_FAILED);

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge: ch.challenge,
        expectedOrigin: rp().expectedOrigin,
        expectedRPID: rp().rpID,
        credential: {
          id: cred.id,
          publicKey: fromB64url(cred.publicKey),
          counter: cred.counter,
          transports: cred.transports?.split(','),
        },
        requireUserVerification: false,
      });
    } catch (err) {
      req.log.warn({ err }, 'passkey belépés ellenőrzése sikertelen');
      throw new HttpError(401, 'login_failed', LOGIN_FAILED);
    }
    if (!verification.verified) throw new HttpError(401, 'login_failed', LOGIN_FAILED);

    // userHandle (discoverable credential) ellenőrzése, ha a kliens küldte
    const handle = body.response.response.userHandle;
    if (handle && handle !== user.webauthnUserId) throw new HttpError(401, 'login_failed', LOGIN_FAILED);

    await app.db
      .update(credentials)
      .set({
        counter: verification.authenticationInfo.newCounter,
        lastUsedAt: new Date(),
        backedUp: verification.authenticationInfo.credentialBackedUp,
      })
      .where(eq(credentials.id, cred.id));
    await app.createSession(req, reply, user.id);
    return { user: toMe({ ...user, sessionId: '', recovery: false }) };
  });

  // ------------------------------------------------------------------ helyreállítás

  app.post('/api/auth/recovery', { config: veryStrict }, async (req, reply) => {
    const body = parse(
      z.object({ username: z.string().trim().min(1).max(64), code: z.string().trim().min(8).max(40) }),
      req.body,
    );
    const user = (
      await app.db
        .select()
        .from(users)
        .where(eq(users.usernameNorm, normalizeUsername(body.username)))
    )[0];
    const hash = codeHash(app, body.code);
    const used = user
      ? (
          await app.db
            .update(recoveryCodes)
            .set({ usedAt: new Date() })
            .where(
              and(
                eq(recoveryCodes.userId, user.id),
                eq(recoveryCodes.codeHash, hash),
                isNull(recoveryCodes.usedAt),
              ),
            )
            .returning({ id: recoveryCodes.id })
        )[0]
      : undefined;
    if (!user || user.disabled || !used) throw new HttpError(401, 'login_failed', LOGIN_FAILED);
    await app.createSession(req, reply, user.id, true);
    req.log.warn({ userId: user.id }, 'belépés helyreállító kóddal');
    const remaining =
      (
        await app.db
          .select({ n: count() })
          .from(recoveryCodes)
          .where(and(eq(recoveryCodes.userId, user.id), isNull(recoveryCodes.usedAt)))
      )[0]?.n ?? 0;
    return { user: toMe({ ...user, sessionId: '', recovery: true }), remainingCodes: remaining };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await app.destroySession(req, reply);
    return { ok: true };
  });

  // Az összes többi eszköz kiléptetése
  app.post('/api/auth/logout-others', { preHandler: app.requireUser }, async (req: FastifyRequest) => {
    const u = req.user!;
    const all = await app.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, u.id));
    for (const s of all) if (s.id !== u.sessionId) await app.db.delete(sessions).where(eq(sessions.id, s.id));
    return { ok: true, removed: all.length - 1 };
  });
}
