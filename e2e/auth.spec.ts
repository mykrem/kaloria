import { test, expect } from './fixtures';

test.describe.configure({ mode: 'serial' });

test('első felhasználó: admin regisztráció passkey-jel, helyreállító kódok, kilépés és visszalépés', async ({
  page,
  authenticator,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/belepes/);
  await page.getByRole('button', { name: 'Admin fiók létrehozása' }).click();

  await page.getByLabel('Felhasználónév').fill('anna');
  await page.getByLabel('Megjelenített név (nem kötelező)').fill('Anna');
  await page.getByRole('button', { name: 'Passkey létrehozása' }).click();

  await expect(page.getByRole('heading', { name: 'Helyreállító kódok' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Helyreállító kódok' }).getByRole('listitem')).toHaveCount(10);
  const tovabb = page.getByRole('button', { name: 'Tovább' });
  await expect(tovabb).toBeDisabled();
  await page.getByLabel('Elmentettem a kódokat biztonságos helyre.').check();
  await tovabb.click();

  await expect(page.getByRole('navigation', { name: 'Fő navigáció' })).toBeVisible();
  await page.getByRole('link', { name: 'Profil' }).click();
  await expect(page.getByText('@anna')).toBeVisible();
  await expect(page.getByText('admin', { exact: true })).toBeVisible();

  // passkey lista
  await page.getByRole('link', { name: /Passkey-ek/ }).click();
  await expect(page.getByText('10 / 10 felhasználatlan')).toBeVisible();

  // kilépés, majd belépés felhasználónév nélkül (discoverable credential)
  await page.getByRole('link', { name: 'Profil' }).click();
  await page.getByRole('button', { name: 'Kilépés' }).click();
  // A virtuális authenticator a conditional UI-t (autofill) azonnal kiszolgálja, így a
  // belépés magától megtörténhet; ha nem, a gombbal lépünk be.
  const nav = page.getByRole('navigation', { name: 'Fő navigáció' });
  const btn = page.getByRole('button', { name: 'Belépés passkey-jel' });
  await expect(nav.or(btn)).toBeVisible();
  if (await btn.isVisible()) await btn.click();
  await expect(nav).toBeVisible();

  const creds = await authenticator.cdp.send('WebAuthn.getCredentials', {
    authenticatorId: authenticator.id,
  });
  expect(creds.credentials).toHaveLength(1);
  expect(creds.credentials[0]!.isResidentCredential).toBe(true);
});

test('meghívó nélküli regisztráció tiltva', async ({ page }) => {
  await page.goto('/regisztracio');
  await expect(page.getByLabel('Meghívókód')).toBeVisible();
  await page.getByLabel('Felhasználónév').fill('bela');
  await expect(page.getByRole('button', { name: 'Passkey létrehozása' })).toBeDisabled();
});
