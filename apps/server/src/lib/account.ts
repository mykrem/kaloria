import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { foods, recipes, users } from '../db/schema.js';

/**
 * Felhasználó végleges törlése. A privát (nem megosztott) ételeit és receptjeit is törli –
 * különben a tulajdonos nélküli (owner_id = NULL) sorok mindenki számára láthatóvá válnának.
 * A megosztott ételek névtelenül megmaradnak a közös adatbázisban.
 */
export async function deleteUserCompletely(app: FastifyInstance, userId: string) {
  app.db.transaction((tx) => {
    tx.delete(recipes).where(eq(recipes.userId, userId)).run();
    tx.delete(foods)
      .where(and(eq(foods.ownerId, userId), eq(foods.shared, false)))
      .run();
    tx.delete(users).where(eq(users.id, userId)).run();
  });
  await rm(resolve(app.config.DATA_DIR, 'images', userId), { recursive: true, force: true });
}
