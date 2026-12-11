// E2E szerver: friss, ideiglenes adatbázissal indítja a buildelt alkalmazást.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'kaloria-e2e-'));
process.env.BACKUP_DIR = join(process.env.DATA_DIR, 'backups');
process.env.MIGRATIONS_DIR = 'apps/server/drizzle';
const child = spawn(process.execPath, ['apps/server/dist/server.js'], { stdio: 'inherit', env: process.env });
const stop = () => child.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
