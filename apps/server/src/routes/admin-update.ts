import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { compareVersions, Updater, VERSION_RE } from '../lib/updater.js';
import { conflict, HttpError } from '../lib/errors.js';
import { parse } from '../lib/validate.js';

declare module 'fastify' {
  interface FastifyInstance {
    updater: Updater;
  }
}

export async function adminUpdateRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requireAdmin };
  app.decorate('updater', new Updater(app));
  const u = app.updater;

  const view = async (force = false) => {
    const l = await u.latest(force);
    const current = u.current;
    const dev = current.includes('dev');
    return {
      current,
      latest: l.release,
      checkedAt: l.checkedAt,
      error: l.error,
      updateAvailable: Boolean(l.release && !dev && compareVersions(l.release.version, current) > 0),
      agent: u.agent(),
      status: u.status(),
      log: u.log(),
    };
  };

  app.get('/api/admin/update', pre, async () => view());

  app.post(
    '/api/admin/update/check',
    { ...pre, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async () => view(true),
  );

  app.post(
    '/api/admin/update',
    { ...pre, config: { rateLimit: { max: 3, timeWindow: '1 minute' } } },
    async (req) => {
      const { version } = parse(
        z.object({ version: z.string().regex(VERSION_RE, 'Érvénytelen verzió') }),
        req.body,
      );
      if (!u.agent().installed)
        throw new HttpError(
          503,
          'agent_missing',
          'A frissítő ügynök nincs telepítve a szerveren. Futtasd újra az install.sh-t, vagy frissíts kézzel: sudo /opt/kaloria/scripts/update.sh',
        );
      if (u.busy()) throw conflict('Már folyamatban van egy frissítés.');
      const l = await u.latest();
      if (!l.release || l.release.version !== version)
        throw conflict('Ez a verzió nem a legutóbbi kiadás – frissítsd az oldalt.');
      if (compareVersions(version, u.current) <= 0) throw conflict('Már ez vagy újabb verzió fut.');
      u.request(version, req.user!.username);
      req.log.warn(
        { from: u.current, to: version, by: req.user!.username },
        'frissítés kérve az admin felületről',
      );
      return view();
    },
  );
}
