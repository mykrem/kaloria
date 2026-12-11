import { z } from 'zod';
import { and, count, desc, eq, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { RegistrationModeSchema } from '@kaloria/shared';
import { credentials, invites, sessions, users } from '../db/schema.js';
import { conflict, notFound } from '../lib/errors.js';
import { humanCode } from '../lib/crypto.js';
import { parse } from '../lib/validate.js';
import { codeHash } from '../auth/routes.js';
import { deleteUserCompletely } from '../lib/account.js';

const IdParam = z.object({ id: z.string().uuid() });

export async function adminRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireAdmin };

  // ---------------------------------------------------------- regisztráció
  app.get('/api/admin/registration', pre, async () => ({ mode: app.settings.get('registrationMode') }));
  app.put('/api/admin/registration', pre, async (req) => {
    const { mode } = parse(z.object({ mode: RegistrationModeSchema }), req.body);
    await app.settings.set('registrationMode', mode);
    req.log.info({ mode }, 'regisztrációs mód módosítva');
    return { mode };
  });

  // ---------------------------------------------------------- meghívók
  const listInvites = async () =>
    (
      await app.db
        .select({
          id: invites.id,
          hint: invites.hint,
          note: invites.note,
          maxUses: invites.maxUses,
          uses: invites.uses,
          expiresAt: invites.expiresAt,
          createdAt: invites.createdAt,
        })
        .from(invites)
        .orderBy(desc(invites.createdAt))
    ).map((i) => ({
      ...i,
      expiresAt: i.expiresAt?.getTime() ?? null,
      createdAt: i.createdAt.getTime(),
      active: i.uses < i.maxUses && (!i.expiresAt || i.expiresAt.getTime() > Date.now()),
    }));

  app.get('/api/admin/invites', pre, async () => ({ invites: await listInvites() }));

  app.post('/api/admin/invites', pre, async (req) => {
    const body = parse(
      z.object({
        note: z.string().trim().max(80).optional(),
        maxUses: z.number().int().min(1).max(100).default(1),
        expiresInDays: z.number().int().min(1).max(365).nullable().default(14),
      }),
      req.body ?? {},
    );
    const code = humanCode(3, 4);
    await app.db.insert(invites).values({
      codeHash: codeHash(app, code),
      hint: code.slice(0, 4),
      note: body.note || null,
      maxUses: body.maxUses,
      expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86400_000) : null,
      createdBy: req.user!.id,
    });
    // A nyers kódot csak most látja az admin; a szerver csak a hash-t tárolja.
    return { code, invites: await listInvites() };
  });

  app.delete('/api/admin/invites/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    await app.db.delete(invites).where(eq(invites.id, id));
    return { invites: await listInvites() };
  });

  // ---------------------------------------------------------- felhasználók
  const listUsers = async () => {
    const rows = await app.db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        role: users.role,
        disabled: users.disabled,
        aiDailyLimit: users.aiDailyLimit,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(users.createdAt);
    const pk = new Map(
      (
        await app.db
          .select({ userId: credentials.userId, n: count() })
          .from(credentials)
          .groupBy(credentials.userId)
      ).map((r) => [r.userId, r.n]),
    );
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime(), passkeys: pk.get(r.id) ?? 0 }));
  };

  const adminCount = async (excludeId: string) =>
    (
      await app.db
        .select({ n: count() })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.disabled, false), ne(users.id, excludeId)))
    )[0]?.n ?? 0;

  app.get('/api/admin/users', pre, async () => ({ users: await listUsers() }));

  app.patch('/api/admin/users/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const body = parse(
      z.object({
        role: z.enum(['admin', 'user']).optional(),
        disabled: z.boolean().optional(),
        aiDailyLimit: z.number().int().min(0).max(10_000).nullable().optional(),
      }),
      req.body,
    );
    const target = (await app.db.select().from(users).where(eq(users.id, id)))[0];
    if (!target) throw notFound('Nincs ilyen felhasználó.');
    const losesAdmin = target.role === 'admin' && (body.role === 'user' || body.disabled === true);
    if (losesAdmin && (await adminCount(id)) === 0)
      throw conflict('Legalább egy aktív adminnak maradnia kell.');
    await app.db
      .update(users)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(users.id, id));
    if (body.disabled) await app.db.delete(sessions).where(eq(sessions.userId, id));
    return { users: await listUsers() };
  });

  app.delete('/api/admin/users/:id', pre, async (req) => {
    const { id } = parse(IdParam, req.params);
    const target = (await app.db.select().from(users).where(eq(users.id, id)))[0];
    if (!target) throw notFound('Nincs ilyen felhasználó.');
    if (target.role === 'admin' && (await adminCount(id)) === 0)
      throw conflict('Az utolsó admin nem törölhető.');
    await deleteUserCompletely(app, id);
    req.log.warn({ userId: id }, 'felhasználó törölve (admin)');
    return { users: await listUsers() };
  });
}
