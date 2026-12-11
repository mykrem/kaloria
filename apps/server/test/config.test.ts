import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';
import { testEnv } from './helpers.js';

describe('konfiguráció', () => {
  it('érvényes helyi beállítást elfogad', () => {
    const c = loadConfig(testEnv());
    expect(c.origin).toBe('http://localhost:5173');
    expect(c.secureCookies).toBe(false);
  });

  it('https-t követel meg nem-localhost originnél', () => {
    expect(() =>
      loadConfig(testEnv({ RP_ID: 'kaloria.example.hu', ORIGIN: 'http://kaloria.example.hu' })),
    ).toThrow(/https/);
  });

  it('elutasítja az RP_ID–ORIGIN eltérést', () => {
    expect(() => loadConfig(testEnv({ RP_ID: 'example.hu', ORIGIN: 'https://masik.hu' }))).toThrow(
      ConfigError,
    );
  });

  it('aldomaint elfogad', () => {
    const c = loadConfig(testEnv({ RP_ID: 'example.hu', ORIGIN: 'https://kaloria.example.hu' }));
    expect(c.secureCookies).toBe(true);
  });

  it('elutasítja a példakulcsot és a rövid kulcsot', () => {
    expect(() => loadConfig(testEnv({ MASTER_KEY: 'CHANGE_ME' }))).toThrow(/MASTER_KEY/);
    expect(() => loadConfig(testEnv({ SESSION_SECRET: 'rövid' }))).toThrow(/SESSION_SECRET/);
  });

  it('elutasítja a sémát tartalmazó RP_ID-t', () => {
    expect(() => loadConfig(testEnv({ RP_ID: 'https://x.hu' }))).toThrow(/RP_ID/);
  });
});
