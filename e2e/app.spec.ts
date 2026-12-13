import zlib from 'node:zlib';
import { devices } from '@playwright/test';
import { expect, newSession, snap, test, type Session } from './fixtures';

/**
 * A fő felhasználói folyamatok egy közös, belépett munkamenetben (soros futás).
 */
test.describe.configure({ mode: 'serial' });

let s: Session;
const nav = () => s.page.getByRole('navigation', { name: 'Fő navigáció' });

test.beforeAll(async ({ browser }) => {
  s = await newSession(browser, {
    ...devices['Pixel 7'],
    deviceScaleFactor: 2,
    locale: 'hu-HU',
    timezoneId: 'Europe/Budapest',
  });
});
test.afterAll(async () => {
  await s.context.close();
});

test('első felhasználó: admin regisztráció passkey-jel és helyreállító kódok', async () => {
  const { page } = s;
  await page.goto('/');
  await expect(page).toHaveURL(/\/belepes/);
  await snap(page, '01-elso-inditas');
  await page.getByRole('button', { name: 'Admin fiók létrehozása' }).click();
  await page.getByLabel('Felhasználónév').fill('anna');
  await page.getByLabel('Megjelenített név (nem kötelező)').fill('Anna');
  await page.getByRole('button', { name: 'Passkey létrehozása' }).click();

  await expect(page.getByRole('heading', { name: 'Helyreállító kódok' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Helyreállító kódok' }).getByRole('listitem')).toHaveCount(10);
  await snap(page, '02-helyreallito-kodok');
  const tovabb = page.getByRole('button', { name: 'Tovább' });
  await expect(tovabb).toBeDisabled();
  await page.getByLabel('Elmentettem a kódokat biztonságos helyre.').check();
  await tovabb.click();
  await expect(nav()).toBeVisible();

  const creds = await s.auth.cdp.send('WebAuthn.getCredentials', { authenticatorId: s.auth.id });
  expect(creds.credentials).toHaveLength(1);
  expect(creds.credentials[0]!.isResidentCredential).toBe(true);
});

test('profil, passkey-lista, kilépés és belépés passkey-jel', async () => {
  const { page } = s;
  await page.getByRole('link', { name: 'Profil' }).click();
  await expect(page.getByText('@anna')).toBeVisible();
  await page.getByRole('link', { name: /Passkey-ek/ }).click();
  await expect(page.getByText('10 / 10 felhasználatlan')).toBeVisible();
  await snap(page, '03-passkeyek');

  await page.getByRole('link', { name: 'Profil' }).click();
  const logout = page.waitForResponse((r) => r.url().endsWith('/api/auth/logout') && r.ok());
  await page.getByRole('button', { name: 'Kilépés' }).click();
  await logout;
  // A virtuális authenticator a conditional UI-t (autofill) azonnal kiszolgálhatja.
  const btn = page.getByRole('button', { name: 'Belépés passkey-jel' });
  // Ha a conditional UI nem léptetett be, a gombbal lépünk be.
  const auto = await nav()
    .waitFor({ timeout: 4000 })
    .then(() => true)
    .catch(() => false);
  if (!auto) await btn.click();
  await expect(nav()).toBeVisible();
});

test('meghívó nélkül nem lehet regisztrálni (másik böngésző)', async ({ browser }) => {
  const other = await newSession(browser);
  await other.page.goto('/regisztracio');
  await expect(other.page.getByLabel('Meghívókód')).toBeVisible();
  await other.page.getByLabel('Felhasználónév').fill('bela');
  await expect(other.page.getByRole('button', { name: 'Passkey létrehozása' })).toBeDisabled();
  await other.context.close();
});

test('kézi felvitel, majd keresés ékezet nélkül', async () => {
  const { page } = s;
  await page.goto('/elelmiszer/uj');
  await page.getByLabel('Név').fill('Túrós csusza');
  await page.getByLabel('Energia').fill('265');
  await page.getByLabel('Fehérje').fill('12,5');
  await page.getByLabel('Szénhidrát').fill('30');
  await page.getByLabel('Zsír', { exact: true }).fill('10');
  await page.getByLabel('Adagméret').fill('350');
  await page.getByRole('button', { name: 'Mentés az adatbázisba' }).click();
  // mentés után a keresőben azonnal megnyílik
  await expect(page.getByRole('dialog', { name: 'Túrós csusza' })).toBeVisible();
  await expect(page.getByText('Saját').first()).toBeVisible();
  await page.getByRole('button', { name: 'Bezárás' }).click();

  await page.getByRole('searchbox').fill('turos csusza');
  await expect(page.getByRole('button', { name: /^Túrós csusza/ })).toBeVisible();
  await snap(page, '04-kereses');

  // „Ellenőrzött tápértékek” szűrő: a saját étel ellenőrzött, a választás megmarad
  const vReq = page.waitForRequest(
    (r) => r.url().includes('/api/foods/search') && r.url().includes('verified=1'),
  );
  await page.getByTestId('verified-filter').click();
  await vReq;
  await expect(page.getByTestId('verified-filter')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: /^Túrós csusza/ })).toBeVisible();
  await expect(page.getByRole('main').getByText('Ellenőrzött', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('verified-filter')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('verified-filter').click();
  await expect(page.getByTestId('verified-filter')).toHaveAttribute('aria-checked', 'false');

  // gyors hozzáadás a találatok közül, visszavonással
  await page.getByRole('button', { name: 'Gyors hozzáadás: Túrós csusza' }).click();
  await expect(page.getByText(/Túrós csusza hozzáadva/)).toBeVisible();
  await page.getByRole('button', { name: 'Visszavonás' }).click();
  await expect(page.getByText(/Túrós csusza hozzáadva/)).toBeHidden();
  // üres keresőnél a top ételek és az adatbázisba felvétel
  await page.getByRole('searchbox').fill('');
  await expect(page.getByRole('tab', { name: 'Top ételeim' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('link', { name: 'Új étel hozzáadása' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Címke beolvasása' })).toHaveCount(0);
});

test('vonalkód (mockolt Open Food Facts válasz) kézi bevitellel', async () => {
  const { page } = s;
  let offFood: unknown;
  await page.route('**/api/foods/barcode/4006381333931', (route) =>
    route.fulfill({
      json: {
        food: (offFood = {
          id: 'ext-off-4006381333931',
          name: 'Teszt müzli',
          brand: 'Próba Kft.',
          barcode: '4006381333931',
          source: 'off',
          confidence: 0.75,
          basis: 'g',
          kcal: 380,
          protein: 9,
          carbs: 64,
          sugar: 18,
          fat: 8,
          satFat: 1.5,
          fiber: 7,
          salt: 0.1,
          servingSize: 45,
          servingLabel: '1 adag (45 g)',
          density: null,
          ingredients: 'zabpehely, mazsola',
          allergens: 'glutén',
          imageUrl: null,
          units: [],
          mine: false,
          shared: true,
          verified: false,
          favorite: false,
        }),
      },
    }),
  );
  // a /api/foods/:id kérést a service worker küldi (gyorsítótáras útvonal) → kontextus szintű mock
  await s.context.route('**/api/foods/ext-off-4006381333931', (route) =>
    route.fulfill({ json: { food: offFood } }),
  );
  await page.goto('/kereses');
  await page.getByRole('button', { name: 'Vonalkód beolvasása' }).click();
  await page.getByRole('button', { name: 'Kézi bevitel' }).click();
  await page.getByLabel(/Vonalkód száma/).fill('4006381333931');
  await page.getByRole('button', { name: 'Keresés', exact: true }).click();
  // külső adatbázisból jött: előbb az ellenőrzést kínálja fel
  await expect(page.getByTestId('verify-prompt')).toBeVisible();
  await snap(page, '05a-ellenorzes-felugro');
  await page.getByRole('button', { name: 'Megnyitás ellenőrzés nélkül' }).click();
  const dlg = page.getByRole('dialog', { name: 'Teszt müzli' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText('OFF')).toBeVisible();
  await expect(dlg.getByText('Allergének:')).toBeVisible();
  // a vonalkód képe és száma megnyitáskor látszik
  await expect(dlg.getByTestId('barcode-view')).toContainText('4006381333931');
  await expect(dlg.getByRole('img', { name: 'Vonalkód: 4006381333931' })).toBeVisible();
  await snap(page, '05-vonalkod-talalat');

  // ellenőrzés: szerkesztő nézet a külső adatokkal, címkebeolvasással; mentés után ellenőrzött saját tétel
  await dlg.getByRole('link', { name: /Nem ellenőrzött tápérték/ }).click();
  await expect(page.getByRole('heading', { name: 'Tápérték ellenőrzése' })).toBeVisible();
  await expect(page.getByLabel('Név')).toHaveValue('Teszt müzli');
  await expect(page.getByLabel('Energia')).toHaveValue('380');
  await page
    .getByTestId('label-scan-input')
    .setInputFiles({ name: 'cimke.png', mimeType: 'image/png', buffer: testPng() });
  // a címke tápértékei felülírják a külsőt, a név marad
  await expect(page.getByLabel('Energia')).toHaveValue('412');
  await expect(page.getByLabel('Név')).toHaveValue('Teszt müzli');
  await snap(page, '05b-ellenorzes-szerkeszto');
  await page.getByRole('button', { name: 'Ellenőrizve – mentés' }).click();
  const verified = page.getByRole('dialog', { name: 'Teszt müzli' });
  await expect(verified).toBeVisible();
  await expect(verified.getByText('Ellenőrzött', { exact: true })).toBeVisible();
  await expect(verified.getByText('Nem ellenőrzött tápérték')).toBeHidden();
  await page.unroute('**/api/foods/barcode/**');
  await s.context.unroute('**/api/foods/ext-off-4006381333931');
});

test('célok: javaslat számítása és mentése', async () => {
  const { page } = s;
  await page.goto('/celok');
  await page.getByRole('radio', { name: 'Nő' }).click();
  await page.getByLabel('Születési év').fill('1990');
  await page.getByLabel('Magasság').fill('168');
  await page.getByLabel('Testsúly').fill('64,5');
  await page.getByRole('radio', { name: /Enyhén aktív/ }).click();
  await page.getByRole('radio', { name: 'Fogyás' }).click();
  await page.getByRole('button', { name: 'Javaslat számítása' }).click();
  await expect(page.getByText('Napi szükséglet')).toBeVisible();
  await page.getByRole('button', { name: 'Cél mentése' }).click();
  await expect(page.getByText('Cél elmentve')).toBeVisible();
  await snap(page, '06-celok');
});

test('napló: étel hozzáadása keresésből, víz', async () => {
  const { page } = s;
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Ma' })).toBeVisible();
  await page.getByRole('button', { name: 'Hozzáadás: Ebéd' }).click();
  await expect(page.getByRole('heading', { name: 'Ebéd hozzáadása' })).toBeVisible();
  await page.getByRole('searchbox').fill('turos');
  await page.getByRole('button', { name: /^Túrós csusza/ }).click();
  await page.getByRole('button', { name: /Hozzáadás a naplóhoz/ }).click();
  await expect(page.getByRole('heading', { name: 'Ma' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Túrós csusza/ })).toBeVisible();
  await page.getByRole('button', { name: '250 ml' }).click();
  await expect(page.getByText(/0,25 l/)).toBeVisible();
  // összesítő: makrók részletesen; a víz közvetlenül alatta, az étkezések előtt
  const details = page.getByTestId('macro-details');
  await expect(details.getByText('Rost')).toBeVisible();
  await expect(details.getByText('Só')).toBeVisible();
  const water = await page.getByText('Víz', { exact: true }).boundingBox();
  const breakfast = await page.getByRole('button', { name: 'Hozzáadás: Reggeli' }).boundingBox();
  expect(water!.y).toBeLessThan(breakfast!.y);
  // görgetéskor a dátumsor a képernyő tetején marad
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(200);
  const head = await page.getByRole('button', { name: 'Ugrás a mai napra' }).boundingBox();
  expect(head!.y).toBeGreaterThanOrEqual(0);
  expect(head!.y).toBeLessThan(40);
  // nagyítás tiltva
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /user-scalable=no/);
  // a bejegyzés részletes tápértéke kattintásra teljesen kiírva
  await page.getByRole('button', { name: /Túrós csusza/ }).click();
  await page.getByText('Részletes tápérték').click();
  await expect(page.getByTestId('entry-nutrients').getByText('ebből telített')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('entry-nutrients')).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => window.scrollTo(0, 0));
  await snap(page, '07-naplo');
});

test('offline rögzítés, majd szinkron', async () => {
  const { page, context } = s;
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Túrós csusza/ })).toBeVisible();
  await page.getByRole('button', { name: 'Hozzáadás: Vacsora' }).click();
  await expect(page.getByRole('heading', { name: 'Vacsora hozzáadása' })).toBeVisible();
  const recent = page.getByRole('main').getByRole('button', { name: /Túrós csusza/ });
  await expect(recent.first()).toBeVisible();
  await context.setOffline(true);
  await recent.first().click();
  await page.getByRole('button', { name: /Hozzáadás a naplóhoz/ }).click();
  await expect(page.getByRole('button', { name: /Túrós csusza/ })).toHaveCount(2);
  await context.setOffline(false);
  // szinkron után a szerveren is két bejegyzés van
  await expect
    .poll(async () => {
      const r = await page.request.get(
        `/api/log?date=${new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' })}`,
      );
      return ((await r.json()) as { entries: unknown[] }).entries.length;
    })
    .toBe(2);
});

/** Valódi, dekódolható PNG (a kliens kicsinyíti és JPEG-gé alakítja). */
function testPng(w = 64, h = 48) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) raw.set([200, 120 + y, 60 + x], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('szöveges AI-rögzítés (mock Groq): becslés naplóba, adatbázisba nem; AI-étel a Hiányzik részben', async () => {
  const { page } = s;
  await page.goto('/');
  await nav().getByRole('button', { name: 'Étel rögzítése AI-jal' }).click();
  await expect(page.getByRole('heading', { name: 'AI-rögzítés' })).toBeVisible();
  await expect(page.getByText(/Ma még \d+ elemzés/)).toBeVisible();
  // fotó- és címkemód nincs, csak a szöveges
  await expect(page.getByTestId('camera-input')).toHaveCount(0);
  await page.getByLabel('Mit ettél?').fill('rántott csirkemell burgonyapürével');
  await page.getByRole('button', { name: 'Elemzés', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Megnevezés' }).first()).toHaveValue('Rántott csirkemell');
  await expect(page.getByText('A szósz mennyisége becsült.')).toBeVisible();
  await expect(page.getByText('AI-becslés').first()).toBeVisible();
  // a püré mennyiségét felére csökkentjük → arányos tápérték
  await page.getByLabel('Burgonyapüré tömege grammban').fill('100');
  await expect(page.getByText('Becslés · 535 kcal')).toBeVisible();
  await snap(page, '08-ai-szoveg');
  await page.getByRole('button', { name: 'Hozzáadás a naplóhoz' }).click();
  await expect(page.getByRole('heading', { name: 'Ma' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Rántott csirkemell/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Burgonyapüré.*105/ })).toBeVisible();

  // a szöveges becslés nem került az ételadatbázisba
  await page.goto('/kereses?q=burgonyapure');
  await expect(page.getByText('Nincs találat', { exact: true })).toBeVisible({ timeout: 10_000 });

  // AI-étel a „Hiányzik egy étel?” kártyán; a második kérés (más írásmóddal) a meglévőt adja
  await page.goto('/kereses');
  await page.getByLabel('AI-étel neve').fill('banán');
  await page.getByRole('button', { name: 'AI-étel', exact: true }).click();
  // pontosító kérdések: válasz gombbal vagy saját szöveggel
  const wiz = page.getByRole('dialog', { name: 'AI-étel: banán' });
  await expect(wiz.getByText('Hogyan eszed?')).toBeVisible();
  await expect(wiz.getByText(/Mekkora|érett/)).toHaveCount(0);
  await wiz.getByRole('button', { name: 'nyersen' }).click();
  await expect(wiz.getByRole('button', { name: 'nyersen' })).toHaveAttribute('aria-pressed', 'true');
  await snap(page, '08b-ai-etel-kerdesek');
  await wiz.getByRole('button', { name: 'Étel létrehozása' }).click();
  const dlg = page.getByRole('dialog', { name: 'Banán' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText('89')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  await page.getByLabel('AI-étel neve').fill('BANÁN');
  await page.getByRole('button', { name: 'AI-étel', exact: true }).click();
  const wiz2 = page.getByRole('dialog', { name: 'AI-étel: BANÁN' });
  await expect(wiz2.getByText('Ezek a változatok már megvannak', { exact: false })).toBeVisible();
  await expect(wiz2.getByRole('button', { name: 'Új változat létrehozása' })).toBeVisible();
  await wiz2.getByRole('button', { name: 'Megnyitás: Banán' }).click();
  await expect(page.getByText('Meglévő étel: Banán')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Banán' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('menü mentése és rögzítése; AI-étel alapadagja; AI-adagbecslés; hibajelzés', async () => {
  const { page } = s;
  // az ebéd mentése menüként
  await page.goto('/');
  await page.getByRole('button', { name: 'Műveletek: Ebéd' }).click();
  await page.getByRole('button', { name: 'Mentés menüként' }).click();
  const save = page.getByRole('dialog', { name: 'Mentés menüként' });
  await save.getByLabel('A menü neve').fill('Szokásos ebéd');
  await save.getByRole('button', { name: /Menü mentése/ }).click();
  await expect(page.getByText(/„Szokásos ebéd” menü mentve/)).toBeVisible();

  // a menü egy kattintással a vacsorához
  await page.getByRole('button', { name: 'Hozzáadás: Vacsora' }).click();
  await expect(page.getByTestId('template-list')).toContainText('Szokásos ebéd');
  await snap(page, '07c-menuk');
  await page.getByRole('button', { name: 'Menü hozzáadása: Szokásos ebéd' }).click();
  await expect(page.getByText(/„Szokásos ebéd” hozzáadva \(\d+ tétel\) – Vacsora/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ma' })).toBeVisible();

  // AI-étel (banán): az alapadag 1 darab, nem 1 g
  await page.goto('/kereses?q=banan');
  await page
    .getByRole('button', { name: /^Banán/ })
    .first()
    .click();
  const dlg = page.getByRole('dialog', { name: 'Banán' });
  await expect(dlg.getByLabel('Mennyiség')).toHaveValue('1');
  await expect(dlg.getByLabel('Mértékegység')).toHaveValue('db');
  await expect(dlg.getByTestId('food-preparation')).toHaveText('Elkészítés: nyers');
  // egy banán, az adagoknál kis / közepes / nagy darab
  await expect(dlg.getByLabel('Mértékegység').locator('option')).toContainText([
    /kis db \(90 g\)/,
    /darab \(120 g\)/,
    /nagy db \(150 g\)/,
  ]);

  // AI-adagbecslés → gramm, majd mentés egyedi egységként
  await dlg.getByText('Mennyi egy adag?').click();
  await dlg.getByRole('button', { name: '1 szelet' }).click();
  await expect(dlg.getByTestId('portion-result')).toContainText('2 szelet ≈ 64 g');
  await snap(page, '07b-adagbecsles');
  await dlg.getByRole('button', { name: /Használom/ }).click();
  await expect(dlg.getByLabel('Mennyiség')).toHaveValue('64');
  await expect(dlg.getByLabel('Mértékegység')).toHaveValue('g');
  await dlg.getByRole('button', { name: 'Mentés egységként' }).click();
  await expect(page.getByText('Mentve: 1 szelet = 32 g')).toBeVisible();
  await expect(dlg.getByLabel('Mértékegység')).toHaveValue('szelet');
  await expect(dlg.getByLabel('Mennyiség')).toHaveValue('2');

  // hibás adat jelzése
  await dlg.getByRole('button', { name: 'Hibás adat jelzése' }).click();
  const rep = page.getByRole('dialog', { name: 'Hibás adat jelzése' });
  await rep.getByRole('button', { name: 'Hibás a kalória' }).click();
  await rep.getByRole('button', { name: 'Jelzés küldése' }).click();
  await expect(page.getByText('Köszönjük, a jelzést az admin megkapta.')).toBeVisible();
});

test('új étel: tápérték képről, vonalkód kamerával gomb → mentés → hozzáadás', async () => {
  const { page } = s;
  await page.goto('/elelmiszer/uj');
  await expect(page.getByRole('button', { name: 'Vonalkód beolvasása kamerával' })).toBeVisible();
  await expect(page.getByText('Hozzáadás a közös adatbázishoz')).toHaveCount(0);
  await page
    .getByTestId('label-scan-input')
    .setInputFiles({ name: 'cimke.png', mimeType: 'image/png', buffer: testPng() });
  await expect(page.getByLabel('Név')).toHaveValue('Zabfalat kakaós');
  await expect(page.getByLabel('Energia')).toHaveValue('412');
  await expect(page.getByRole('textbox', { name: 'Vonalkód' })).toHaveValue('5998817311110');
  await snap(page, '09-cimke');
  await page.getByRole('button', { name: 'Mentés az adatbázisba' }).click();
  const dlg = page.getByRole('dialog', { name: 'Zabfalat kakaós' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText('Ellenőrzött', { exact: true })).toBeVisible();
  await dlg.getByRole('button', { name: /Hozzáadás a naplóhoz/ }).click();
  // a keresőoldalon maradunk, visszavonható értesítéssel
  await expect(page.getByText(/Zabfalat kakaós hozzáadva/)).toBeVisible();
  // újra beolvasva (a keresőbe írva) a vonalkód a mentett tételt adja
  await page.goto('/kereses?q=5998817311110');
  await expect(page.getByRole('button', { name: /^Zabfalat kakaós/ }).first()).toBeVisible();

  // duplikáció: ugyanez még egyszer → figyelmeztetés, a meglévő megnyitható
  await page.goto('/elelmiszer/uj');
  await page
    .getByTestId('label-scan-input')
    .setInputFiles({ name: 'cimke.png', mimeType: 'image/png', buffer: testPng() });
  await expect(page.getByLabel('Név')).toHaveValue('Zabfalat kakaós');
  await page.getByRole('button', { name: 'Mentés az adatbázisba' }).click();
  await expect(page.getByTestId('duplicate-warning')).toContainText('Ezzel a vonalkóddal már van étel');
  await snap(page, '09b-duplikacio');
  await page.getByRole('button', { name: 'Meglévő megnyitása' }).click();
  await expect(page.getByRole('dialog', { name: 'Zabfalat kakaós' })).toBeVisible();
});

test('PWA: manifest, service worker, offline újraindítás gyorsítótárból', async () => {
  const { page, context } = s;
  const m = await (await page.request.get('/manifest.webmanifest')).json();
  expect(m).toMatchObject({ lang: 'hu', display: 'standalone', start_url: '/' });
  expect(m.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);

  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 15_000,
  });
  await page.reload(); // a SW már kezeli az API-kéréseket → gyorsítótárba kerülnek
  await expect(page.getByRole('button', { name: /Rántott csirkemell/ }).first()).toBeVisible();

  // a szerver elérhetetlen (a Chromium a context.route-ot a service worker kéréseire is alkalmazza)
  await context.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ma' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: /Rántott csirkemell/ }).first()).toBeVisible();
  await context.unroute('**/api/**');
});

test('statisztika és heti AI-összefoglaló (mock Groq)', async () => {
  const { page } = s;
  await page.goto('/statisztika');
  await expect(page.getByRole('heading', { name: 'Statisztika' })).toBeVisible();
  await expect(page.getByText('Átlagos bevitel')).toBeVisible();
  await expect(page.getByRole('img', { name: /Napi energiabevitel/ })).toBeVisible();
  await page.getByRole('button', { name: 'Táblázat' }).click();
  await expect(page.getByRole('cell', { name: /2026|\d{4}\. \d{2}\. \d{2}\./ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Diagram' }).click();
  await expect(page.getByTestId('tdee-card')).toContainText('Tényleges energiaszükséglet');
  await expect(page.getByTestId('micro-stats')).toContainText('Rost');
  await expect(page.getByText('Energia étkezésenként')).toBeVisible();
  await snap(page, '10-statisztika');
});

test('profil: újdonságok a változásnaplóból', async () => {
  const { page } = s;
  await page.goto('/profil');
  const row = page.getByRole('link', { name: /Újdonságok/ });
  await expect(row).toContainText('új');
  await row.click();
  await expect(page.getByRole('heading', { name: 'Újdonságok' })).toBeVisible();
  const latest = page.locator('[data-testid^="whatsnew-"]').first();
  await expect(latest.getByRole('heading', { level: 2 })).toHaveText(/^\d+\.\d+\.\d+$/);
  await expect(latest.getByRole('heading', { name: 'Új', exact: true })).toBeVisible();
  await snap(page, '15-ujdonsagok');
  await page.goto('/profil');
  await expect(page.getByRole('link', { name: /Újdonságok/ })).not.toContainText('új');
});

test('admin: mentés készítése; adatexport', async () => {
  const { page } = s;
  await page.goto('/admin');
  await expect(page.getByTestId('admin-menu')).toBeVisible();
  await snap(page, '11-admin-menu');

  await page.getByRole('link', { name: /Rendszer és mentések/ }).click();
  await page.getByRole('button', { name: 'Mentés most' }).click();
  await expect(page.getByText('Mentés elkészült')).toBeVisible();
  await expect(page.getByRole('link', { name: /kaloria-.*\.json\.gz letöltése/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Vissza' }).click();

  await page.getByRole('link', { name: /Frissítés/ }).click();
  await expect(page.getByTestId('update-card')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ellenőrzés most' })).toBeVisible();
  // a lenyitott napló kitölti a szabad helyet, de az oldal nem lesz tőle görgethető
  await page.getByRole('button', { name: 'Napló' }).click();
  const log = page.getByTestId('update-log');
  await expect(log).toBeVisible();
  await page.waitForTimeout(300);
  const m = await page.evaluate(() => ({
    overflow: document.documentElement.scrollHeight - window.innerHeight,
    h: document.querySelector('[data-testid="update-log"]')!.getBoundingClientRect().height,
  }));
  expect(m.overflow).toBeLessThanOrEqual(0);
  expect(m.h).toBeGreaterThan(200);
  await snap(page, '12-frissites-naplo');
  await page.getByRole('button', { name: 'Vissza' }).click();

  await page.getByRole('link', { name: /Felhasználók/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'Regisztrációs mód' })).toBeVisible();
  await page.getByRole('button', { name: 'Vissza' }).click();

  // ételadatbázis: tömeges export, import, törlés – törlés után a fülön marad
  await page.getByRole('link', { name: /Ételadatbázis/ }).click();
  await expect(page.getByTestId('admin-foods')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Felhasználói', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('button', { name: 'Túrós csusza törlése' })).toBeVisible();
  // a felhasználói hibajelzés megérkezett
  await expect(page.getByTestId('reports-card')).toContainText('1 nyitott jelzés');
  await page
    .getByTestId('reports-card')
    .getByRole('button', { name: /Hibajelzések/ })
    .click();
  await expect(page.getByTestId('reports-card')).toContainText('Hibás a kalória');
  await page.getByTestId('reports-card').getByRole('button', { name: 'Javítva' }).click();
  await expect(page.getByTestId('reports-card')).toContainText('Nincs nyitott jelzés.');
  await expect(page.getByTestId('duplicates-card')).toBeVisible();
  await page.getByRole('button', { name: 'AI-vizsgálat' }).click();
  await expect(page.getByTestId('duplicates-card')).toContainText('tápérték, AI-vizsgálat');
  // AI-ételek külön fülön; csak az ellenőrzésre várók szűrővel
  await page.getByRole('tab', { name: 'AI ételek' }).click();
  await page.getByRole('checkbox', { name: 'Csak az ellenőrzésre várók' }).check();
  await expect(page.getByTestId('admin-foods').getByText('Banán', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Felhasználói' }).click();
  await expect(page.getByTestId('admin-foods').getByText('Banán', { exact: true })).toBeHidden();
  await page.getByRole('checkbox', { name: 'Csak az ellenőrzésre várók' }).uncheck();
  const exp = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (JSON)' }).click();
  expect((await exp).suggestedFilename()).toMatch(/^kaloria-etelek-.*\.json$/);
  await page.getByTestId('foods-import-input').setInputFiles({
    name: 'etelek.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'kaloria-foods',
        items: [
          { name: 'Importált lecsó', kcal: 80, protein: 2, carbs: 6, fat: 5 },
          { name: 'Importált pogácsa', kcal: 420, protein: 9, carbs: 45, fat: 22 },
        ],
      }),
    ),
  });
  await expect(page.getByTestId('import-result')).toContainText('2 új');
  await page.keyboard.press('Escape');
  await page.getByRole('searchbox').fill('importalt');
  await expect(page.getByRole('button', { name: 'Importált lecsó törlése' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Túrós csusza törlése' })).toBeHidden();
  await page.getByRole('checkbox', { name: 'Az oldal összes tételének kijelölése' }).check();
  await expect(page.getByTestId('bulk-bar')).toContainText('2 kijelölve');
  await snap(page, '12-admin-etelek');
  await page.getByRole('button', { name: 'Importált lecsó törlése' }).click();
  await page.getByRole('button', { name: 'Végleges törlés' }).click();
  await expect(page.getByText('1 tétel törölve.')).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/etelek$/);
  await expect(page.getByRole('button', { name: 'Importált lecsó törlése' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Importált pogácsa törlése' })).toBeVisible();
  await expect(page.getByTestId('bulk-bar')).toContainText('1 kijelölve');

  const csv = await page.request.get('/api/account/export?format=csv');
  expect(csv.headers()['content-type']).toContain('text/csv');
  expect(await csv.text()).toContain('Rántott csirkemell');
  await page.goto('/profil/adatok');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Teljes export (JSON)' }).click();
  expect((await dl).suggestedFilename()).toMatch(/^kaloria-export-.*\.json$/);
});

test('fiók törlése megerősítéssel (utolsó lépés)', async () => {
  const { page } = s;
  await page.goto('/profil/adatok');
  await page.getByRole('button', { name: 'Fiók törlése' }).click();
  const btn = page.getByRole('button', { name: 'Végleges törlés' });
  await expect(btn).toBeDisabled();
  await page.getByLabel(/Írd be a felhasználóneved/).fill('anna');
  await btn.click();
  await expect(page).toHaveURL(/\/belepes/);
  expect((await (await page.request.get('/api/auth/me')).json()).user).toBeNull();
});
