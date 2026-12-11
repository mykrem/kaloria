import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from '@playwright/test';

export { expect };

/** Chrome virtuális WebAuthn authenticator (platform, resident key, user verification). */
export async function addVirtualAuthenticator(page: Page): Promise<{ cdp: CDPSession; id: string }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, id: authenticatorId };
}

export interface Session {
  context: BrowserContext;
  page: Page;
  auth: { cdp: CDPSession; id: string };
}

/** Új böngésző-kontextus, virtuális authenticatorral. */
export async function newSession(
  browser: Browser,
  opts: Parameters<Browser['newContext']>[0] = {},
): Promise<Session> {
  const context = await browser.newContext(opts);
  const page = await context.newPage();
  const auth = await addVirtualAuthenticator(page);
  return { context, page, auth };
}

export const test = base;

/**
 * README képernyőképek: csak SCREENSHOTS=1 esetén, világos és sötét témában.
 *   SCREENSHOTS=1 npm run e2e
 */
export async function snap(page: Page, name: string) {
  if (!process.env.SCREENSHOTS) return;
  await page.waitForLoadState('networkidle');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.screenshot({ path: `docs/screenshots/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
}
