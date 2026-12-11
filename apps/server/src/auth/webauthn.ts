import { z } from 'zod';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { challenges } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const CredentialJsonSchema = z.looseObject({
  id: z.string().min(1).max(1024),
  rawId: z.string().min(1).max(1024),
  type: z.literal('public-key'),
  response: z.looseObject({ clientDataJSON: z.string().max(10_000) }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().optional(),
});
export const RegistrationJsonSchema = CredentialJsonSchema.transform(
  (v) => v as unknown as RegistrationResponseJSON,
);
export const AuthenticationJsonSchema = CredentialJsonSchema.transform(
  (v) => v as unknown as AuthenticationResponseJSON,
);

type Purpose = 'register' | 'login' | 'add-passkey';

export async function storeChallenge(
  app: FastifyInstance,
  purpose: Purpose,
  challenge: string,
  opts: { userId?: string | null; payload?: unknown } = {},
): Promise<string> {
  const row = (
    await app.db
      .insert(challenges)
      .values({
        challenge,
        purpose,
        userId: opts.userId ?? null,
        payload: opts.payload === undefined ? null : JSON.stringify(opts.payload),
        expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
      })
      .returning({ id: challenges.id })
  )[0]!;
  return row.id;
}

/** Egyszer használatos: lekérés után azonnal törlődik. */
export async function takeChallenge(app: FastifyInstance, id: string, purpose: Purpose) {
  const row = (
    await app.db
      .delete(challenges)
      .where(
        and(eq(challenges.id, id), eq(challenges.purpose, purpose), gt(challenges.expiresAt, new Date())),
      )
      .returning()
  )[0];
  if (!row) throw badRequest('A kérés lejárt vagy érvénytelen. Próbáld újra.');
  return row;
}

/** Eszköznév javaslat a User-Agent alapján. */
export function guessDeviceName(ua: string | undefined): string {
  if (!ua) return 'Passkey';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android telefon';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows gép';
  if (/CrOS/i.test(ua)) return 'Chromebook';
  if (/Linux/i.test(ua)) return 'Linux gép';
  return 'Passkey';
}

export const fromB64url = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
export const toB64url = (u: Uint8Array) => Buffer.from(u).toString('base64url');
