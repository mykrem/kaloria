import { test as base, type CDPSession, type Page } from '@playwright/test';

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

export const test = base.extend<{ authenticator: { cdp: CDPSession; id: string } }>({
  authenticator: async ({ page }, use) => {
    await use(await addVirtualAuthenticator(page));
  },
});
export { expect } from '@playwright/test';
