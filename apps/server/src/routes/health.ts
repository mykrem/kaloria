import type { FastifyInstance } from 'fastify';
import type { Health } from '@kaloria/shared';

export async function healthRoutes(app: FastifyInstance) {
  app.get('/api/health', { config: { rateLimit: false } }, async (_req, reply) => {
    let db: boolean;
    try {
      db = app.db.$client.prepare('select 1 as ok').get() !== undefined;
    } catch {
      db = false;
    }
    const body: Health = {
      status: db ? 'ok' : 'degraded',
      version: app.appVersion,
      uptimeSec: Math.round(process.uptime()),
      db,
      ai: app.aiConfigured(),
    };
    return reply.code(db ? 200 : 503).send(body);
  });
}
