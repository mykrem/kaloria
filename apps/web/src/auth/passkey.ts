import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import type { MeUser } from '@kaloria/shared';
import { api } from '../lib/api';

export { browserSupportsWebAuthn, browserSupportsWebAuthnAutofill };

interface Opts<T> {
  challengeId: string;
  options: T;
}

/** A böngésző/authenticator hibáit érthető magyar üzenetre fordítja. */
export function passkeyError(e: unknown): string {
  const name = (e as { name?: string; code?: string })?.name;
  const code = (e as { code?: string })?.code;
  if (name === 'NotAllowedError') return 'A passkey-művelet megszakadt vagy lejárt.';
  if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || name === 'InvalidStateError')
    return 'Ez az eszköz már regisztrálva van ehhez a fiókhoz.';
  if (name === 'SecurityError') return 'A passkey csak HTTPS-en, a beállított domainen működik.';
  if (name === 'AbortError') return 'A művelet megszakadt.';
  return (e as Error)?.message || 'A passkey-művelet nem sikerült.';
}

export async function registerWithPasskey(input: {
  username: string;
  displayName?: string;
  inviteCode?: string;
}) {
  const o = await api<Opts<PublicKeyCredentialCreationOptionsJSON>>('/auth/register/options', {
    body: input,
  });
  const response = await startRegistration({ optionsJSON: o.options });
  return api<{ user: MeUser; recoveryCodes: string[] }>('/auth/register/verify', {
    body: { challengeId: o.challengeId, response },
  });
}

export async function loginWithPasskey(username?: string) {
  const o = await api<Opts<PublicKeyCredentialRequestOptionsJSON>>('/auth/login/options', {
    body: username ? { username } : {},
  });
  const response = await startAuthentication({ optionsJSON: o.options });
  return api<{ user: MeUser }>('/auth/login/verify', { body: { challengeId: o.challengeId, response } });
}

/**
 * Conditional UI: a felhasználónév mező automatikus kitöltésében kínálja fel a passkey-t.
 * A promise csak akkor teljesül, ha a felhasználó választ – addig függőben marad.
 */
export async function conditionalLogin() {
  if (!(await browserSupportsWebAuthnAutofill())) return null;
  const o = await api<Opts<PublicKeyCredentialRequestOptionsJSON>>('/auth/login/options', { body: {} });
  const response = await startAuthentication({ optionsJSON: o.options, useBrowserAutofill: true });
  return api<{ user: MeUser }>('/auth/login/verify', { body: { challengeId: o.challengeId, response } });
}

export const cancelCeremony = () => WebAuthnAbortService.cancelCeremony();

export async function addPasskey(name?: string) {
  const o = await api<Opts<PublicKeyCredentialCreationOptionsJSON>>('/passkeys/options', { body: {} });
  const response = await startRegistration({ optionsJSON: o.options });
  return api<{ user: MeUser; recoveryCodes?: string[] }>('/passkeys/verify', {
    body: { challengeId: o.challengeId, response, name },
  });
}
