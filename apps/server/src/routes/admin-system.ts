import { createReadStream } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { foods, logEntries, users } from '../db/schema.js';
import { BACKUP_RE, createBackup, listBackups, pruneBackups } from '../lib/backup.js';
import { notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';

export async function adminSystemRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireAdmin };
  const db = app.db;

  app.get('/api/admin/system', pre, async () => {
    const res = (await db.execute(sql`select pg_database_size(current_database()) as bytes`)) as unknown as {
      rows: { bytes: string | number }[];
    };
    const dbBytes = Number(res.rows[0]?.bytes ?? 0);
    const mem = process.memoryUsage();
    const backups = await listBackups(app);
    return {
      version: app.appVersion,
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed },
      dbBytes,
      dbKind: app.dbKind,
      counts: {
        users: (await db.select({ c: count() }).from(users))[0]?.c ?? 0,
        entries:
          (await db.select({ c: count() }).from(logEntries).where(isNull(logEntries.deletedAt)))[0]?.c ?? 0,
        foods: (await db.select({ c: count() }).from(foods))[0]?.c ?? 0,
        offHuFoods:
          (
            await db
              .select({ c: count() })
              .from(foods)
              .where(and(eq(foods.source, 'off'), eq(foods.hu, true)))
          )[0]?.c ?? 0,
      },
      backup: {
        hour: app.config.BACKUP_HOUR,
        retentionDays: app.config.BACKUP_RETENTION_DAYS,
        last: backups[0] ?? null,
        count: backups.length,
      },
    };
  });

  // ---------------------------------------------------------- Open Food Facts magyar termékimport
  app.get('/api/admin/off-import', pre, async () => app.offImport.view());

  app.post(
    '/api/admin/off-import',
    { ...pre, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req) => {
      const { max } = parse(
        z.object({ max: z.number().int().min(100).max(100_000).default(5000) }),
        req.body ?? {},
      );
      app.offImport.start(max);
      req.log.info({ max }, 'OFF import indítva');
      return app.offImport.view();
    },
  );

  app.delete('/api/admin/off-import', pre, async () => {
    app.offImport.cancel();
    return app.offImport.view();
  });

  app.get('/api/admin/backups', pre, async () => ({ backups: await listBackups(app) }));

  app.post(
    '/api/admin/backups',
    { ...pre, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async () => {
      const b = await createBackup(app, 'manual');
      await pruneBackups(app);
      return { backup: b, backups: await listBackups(app) };
    },
  );

  app.get('/api/admin/backups/:name', pre, async (req, reply) => {
    const { name } = parse(
      z.object({ name: z.string().regex(BACKUP_RE, 'Érvénytelen fájlnév') }),
      req.params,
    );
    if (!(await listBackups(app)).some((b) => b.name === name)) throw notFound('Nincs ilyen mentés.');
    req.log.info({ name }, 'mentés letöltése');
    return reply
      .header('content-type', 'application/gzip')
      .header('content-disposition', `attachment; filename="${name}"`)
      .send(createReadStream(join(resolve(app.config.BACKUP_DIR), name)));
  });
}
