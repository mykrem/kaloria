// E2E szerver: friss, ideiglenes adatbázissal indítja a buildelt alkalmazást.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

/**
 * Mock Groq (Chat Completions API): a szerver valódi Groq-kliense fut, csak a felhő helyett ez válaszol.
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
const GENERIC = {
  isFood: true,
  name: 'Banán',
  basis: 'g',
  kcal: 89,
  protein: 1.1,
  carbs: 22.8,
  sugar: 12.2,
  fat: 0.3,
  satFat: 0.1,
  fiber: 2.6,
  salt: 0,
  servingSize: 120,
  servingLabel: '1 közepes banán',
  preparation: 'nyers',
  pieceGrams: 120,
  pieceSmallGrams: 90,
  pieceLargeGrams: 150,
  confidence: 0.9,
};
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url?.endsWith('/models'))
      return res.end(JSON.stringify({ data: [{ id: 'qwen/qwen3.8-27b' }, { id: 'openai/gpt-oss-120b' }] }));
    const j = JSON.parse(body || '{}');
    const name = j.response_format?.json_schema?.name;
    const out =
      name === 'label_analysis'
        ? LABEL
        : name === 'generic_food'
          ? GENERIC
          : name === 'food_dedupe'
            ? { duplicates: [], issues: [{ ref: 0, note: 'Próba: a tápérték nem illik a névhez.' }] }
            : name === 'food_questions'
              ? {
                  isFood: true,
                  questions: [{ question: 'Hogyan eszed?', options: ['nyersen', 'szárítva', 'sütve'] }],
                }
              : name === 'portion_estimate'
                ? {
                    quantity: 64,
                    perUnit: 32,
                    count: 2,
                    unit: 'szelet',
                    confidence: 0.7,
                    note: 'Átlagos szelet',
                  }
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
        choices: [
          { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(out) } },
        ],
        usage: { prompt_tokens: 1200, completion_tokens: 250, total_tokens: 1450 },
      }),
    );
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
process.env.GROQ_API_KEY = 'gsk_e2e_mock_kulcs_0123456789';
process.env.GROQ_BASE_URL = `http://127.0.0.1:${mock.address().port}/openai/v1`;

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'kaloria-e2e-'));
process.env.UPDATE_DIR = join(process.env.DATA_DIR, 'control');
process.env.BACKUP_DIR = join(process.env.DATA_DIR, 'backups');
// a frissítés oldal naplójához: egy korábbi futás naplója
mkdirSync(process.env.UPDATE_DIR, { recursive: true });
writeFileSync(
  join(process.env.UPDATE_DIR, 'update.log'),
  Array.from({ length: 80 }, (_, i) => `› ${i + 1}. lépés – frissítési napló sora`).join('\n') + '\n',
);
process.env.MIGRATIONS_DIR = 'apps/server/drizzle';
const child = spawn(process.execPath, ['apps/server/dist/server.js'], { stdio: 'inherit', env: process.env });
const stop = () => {
  child.kill('SIGTERM');
  mock.close();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
