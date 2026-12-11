// PWA-ikonok generálása az SVG-ből (Playwright Chromiummal, natív függőség nélkül).
// Futtatás: node scripts/gen-icons.mjs  → apps/web/public/icons/*.png
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const OUT = 'apps/web/public/icons';
mkdirSync(OUT, { recursive: true });

const drop = (
  s,
) => `<path d="M32 13c-8 9-14 16-14 24a14 14 0 0 0 28 0c0-8-6-15-14-24z" fill="#a3e635" transform="${s}"/>
<path d="M32 30v20" stroke="#14532d" stroke-width="4" stroke-linecap="round" transform="${s}"/>`;
// normál: lekerekített négyzet; maskable: teljes háttér, a motívum a 80%-os biztonsági körön belül
const normal = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#14532d"/>${drop('')}</svg>`;
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#14532d"/>${drop('translate(32 32) scale(0.72) translate(-32 -32)')}</svg>`;
const apple = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#14532d"/>${drop('translate(32 32) scale(0.85) translate(-32 -32)')}</svg>`;

const jobs = [
  ['icon-192.png', 192, normal],
  ['icon-512.png', 512, normal],
  ['maskable-192.png', 192, maskable],
  ['maskable-512.png', 512, maskable],
  ['apple-touch-icon.png', 180, apple],
];
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, svg] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
  );
  await page.screenshot({
    path: `${OUT}/${name}`,
    omitBackground: true,
    clip: { x: 0, y: 0, width: size, height: size },
  });
}
await browser.close();
console.log('ikonok kész:', jobs.map((j) => j[0]).join(', '));
