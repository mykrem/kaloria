/**
 * Általános adatmásolás táblánként: mentés (JSON), visszaállítás és a régi SQLite-adatbázis átvétele.
 * A táblák sorrendjét az idegen kulcsokból számoljuk, az értékeket az oszlopok típusa szerint alakítjuk.
 */
import { and, getTableColumns, inArray, is, isNotNull, sql } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { Db } from './index.js';
import { migrationsFolder } from './index.js';
import * as schema from './schema.js';
import { foods } from './schema.js';

export const BACKUP_FORMAT = 'kaloria-backup';
export const BACKUP_VERSION = 2;

export interface BackupData {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  appVersion?: string;
  tables: Record<string, Record<string, unknown>[]>;
}

/** A séma táblái függőségi sorrendben (a hivatkozott tábla előbb). */
export function orderedTables(): PgTable[] {
  const tables = (Object.values(schema) as unknown[]).filter((t): t is PgTable => is(t, PgTable));
  const deps = new Map(
    tables.map((t) => [
      t,
      new Set(
        getTableConfig(t)
          .foreignKeys.map((fk) => fk.reference().foreignTable)
          .filter((f) => f !== t),
      ),
    ]),
  );
  const out: PgTable[] = [];
  const seen = new Set<PgTable>();
  const visit = (t: PgTable) => {
    if (seen.has(t)) return;
    seen.add(t);
    for (const d of deps.get(t) ?? []) visit(d as PgTable);
    out.push(t);
  };
  tables.forEach(visit);
  return out;
}

export const tableName = (t: PgTable) => getTableConfig(t).name;

/**
 * Egy sor átalakítása beszúráshoz. `keys`: 'js' – a Drizzle-mezőnevek (JSON-mentés),
 * 'sql' – az oszlopnevek (SQLite). Az ismeretlen mezők kimaradnak, a hiányzók az alapértéket kapják.
 */
export function toInsertRow(t: PgTable, src: Record<string, unknown>, keys: 'js' | 'sql') {
  const row: Record<string, unknown> = {};
  for (const [key, col] of Object.entries(getTableColumns(t))) {
    const v = src[keys === 'js' ? key : col.name];
    if (v === undefined) continue;
    if (v === null) row[key] = null;
    else if (col.columnType === 'PgTimestamp')
      row[key] = new Date(typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : (v as string | number));
    else if (col.columnType === 'PgBoolean') row[key] = typeof v === 'boolean' ? v : Boolean(Number(v));
    else if (col.columnType === 'PgDoublePrecision' || col.columnType === 'PgInteger') row[key] = Number(v);
    else row[key] = v;
  }
  return row;
}

export async function exportAll(db: Db, appVersion?: string): Promise<BackupData> {
  const tables: BackupData['tables'] = {};
  // egy tranzakcióban: konzisztens pillanatkép
  await db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read read only`);
    for (const t of orderedTables())
      tables[tableName(t)] = (await tx.select().from(t)) as Record<string, unknown>[];
  });
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    appVersion,
    tables,
  };
}

/** Az összes adat törlése és betöltése egy tranzakcióban. */
export async function importAll(db: Db, data: Record<string, Record<string, unknown>[]>, keys: 'js' | 'sql') {
  const tables = orderedTables();
  let rows = 0;
  await db.transaction(async (tx) => {
    for (const t of [...tables].reverse()) await tx.delete(t);
    for (const t of tables) {
      const list = (data[tableName(t)] ?? []).map((r) => toInsertRow(t, r, keys));
      for (let i = 0; i < list.length; i += 500) {
        await tx.insert(t).values(list.slice(i, i + 500) as never);
      }
      rows += list.length;
    }
    // 2.1 előtti mentés (nincs ellenőrzött jelző): a saját tételek és receptek ellenőrzöttek
    const f = data[tableName(foods)]?.[0];
    if (f && !('verified' in f))
      await tx
        .update(foods)
        .set({ verified: true })
        .where(and(isNotNull(foods.ownerId), inArray(foods.source, ['own', 'label', 'recipe'])));
  });
  return rows;
}

/** A séma újralétrehozása a jelenlegi verzió migrációival (visszaállítás előtt: akár újabb verzió sémája is lehet ott). */
export async function resetSchema(db: Db) {
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`drop schema public cascade`);
  await db.execute(sql`create schema public`);
  // a pglite és a node-postgres migrátora ugyanazt a dialektust használja
  await migratePg(db as never, { migrationsFolder: migrationsFolder() });
}
