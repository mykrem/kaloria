import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { resolve } from 'node:path';
import {
  BACKUP_TAGS,
  createBackup,
  pruneBackups,
  restoreBackup,
  scheduleBackups,
  type BackupTag,
} from './lib/backup.js';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`\n${e.message}\n\nLásd: .env.example és README.md → Beállítások.\n`);
      process.exit(78); // EX_CONFIG
    }
    throw e;
  }

  const app = await buildApp({ config });

  // `node dist/server.js backup [update|restore]` – egyszeri mentés (backup.sh / update.sh / restore.sh)
  if (process.argv[2] === 'backup') {
    const arg = process.argv[3] as BackupTag | undefined;
    const b = await createBackup(app, arg && BACKUP_TAGS.includes(arg) ? arg : 'manual');
    await pruneBackups(app);
    console.log(b.name);
    await app.close();
    return;
  }

  // `node dist/server.js restore <fájl>` – visszaállítás (restore.sh / update.sh visszaállás)
  if (process.argv[2] === 'restore') {
    const file = process.argv[3];
    if (!file) {
      console.error('Használat: node dist/server.js restore <mentés.json.gz|mentés.db.gz>');
      process.exit(64);
    }
    try {
      const rows = await restoreBackup(app, resolve(app.config.BACKUP_DIR, file));
      console.log(`visszaállítva: ${rows} sor`);
    } catch (e) {
      console.error(`A visszaállítás sikertelen: ${(e as Error).message}`);
      process.exitCode = 1;
    }
    await app.close();
    return;
  }

  scheduleBackups(app);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'leállás');
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.HOST, port: config.PORT });
  app.log.info(
    { origin: config.origin, rpId: config.RP_ID, version: app.appVersion },
    'Kalória szerver elindult',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
