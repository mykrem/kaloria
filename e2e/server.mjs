// E2E szerver: friss, ideiglenes adatbázissal indítja a buildelt alkalmazást.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

/**
 * Mock xAI (Responses API): a szerver valódi Grok-kliense fut, csak a felhő helyett ez válaszol.
 * A séma neve alapján ad étel- vagy címkeelemzést.
 */
const MEAL = {
  isFood: true,
  confidence: 0.72,
  warnings: ['A szósz mennyisége becsült.'],
  items: [
    {
      name: 'Rántott csirkemell',
      amount: 1,
      unit: 'adag',
      grams: 180,
      kcal: 430,
      protein: 42,
      carbs: 18,
      sugar: 1,
      fat: 21,
      satFat: 4,
      fiber: 1,
      salt: 1.4,
      confidence: 0.75,
      note: null,
    },
    {
      name: 'Burgonyapüré',
      amount: 200,
      unit: 'g',
      grams: 200,
      kcal: 210,
      protein: 4,
      carbs: 30,
      sugar: 2,
      fat: 8,
      satFat: 5,
      fiber: 3,
      salt: 0.9,
      confidence: 0.7,
      note: 'vajjal készült',
    },
  ],
};
const LABEL = {
  isLabel: true,
  name: 'Zabfalat kakaós',
  brand: 'Teszt Malom',
  barcode: '5998817311110',
  basis: 'g',
  kcal: 412,
  protein: 9.5,
  carbs: 66,
  sugar: 21,
  fat: 11,
  satFat: 3.2,
  fiber: 6.5,
  salt: 0.4,
  servingSize: 30,
  servingLabel: '1 adag (30 g)',
  ingredients: 'zabpehely, cukor, kakaópor',
  allergens: 'glutén',
  confidence: 0.86,
  warnings: [],
};
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url?.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'grok-4.7' }] }));
    const j = JSON.parse(body || '{}');
    const name = j.text?.format?.name;
    const out =
      name === 'label_analysis'
        ? LABEL
        : name === 'translation'
          ? { english: 'food' }
          : name === 'weekly_summary'
            ? {
                headline: 'Kiegyensúlyozott hét',
                highlights: ['Átlagosan a cél közelében maradtál.'],
                suggestions: ['Egyél több rostot.'],
              }
            : MEAL;
    res.end(
      JSON.stringify({
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(out) }] }],
        usage: { input_tokens: 1200, output_tokens: 250 },
      }),
    );
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
process.env.XAI_API_KEY = 'xai-e2e-mock-kulcs-0123456789';
process.env.XAI_BASE_URL = `http://127.0.0.1:${mock.address().port}/v1`;

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'kaloria-e2e-'));
process.env.BACKUP_DIR = join(process.env.DATA_DIR, 'backups');
process.env.MIGRATIONS_DIR = 'apps/server/drizzle';
const child = spawn(process.execPath, ['apps/server/dist/server.js'], { stdio: 'inherit', env: process.env });
const stop = () => {
  child.kill('SIGTERM');
  mock.close();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
