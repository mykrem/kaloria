import { z } from 'zod';

export const USERNAME_RE = /^[\p{L}\p{N}._-]{3,32}$/u;

export const UsernameSchema = z
  .string()
  .trim()
  .min(3, 'Legalább 3 karakter')
  .max(32, 'Legfeljebb 32 karakter')
  .regex(USERNAME_RE, 'Csak betű, szám, pont, kötőjel és aláhúzás');

export const normalizeUsername = (u: string) => u.trim().normalize('NFC').toLocaleLowerCase('hu');

export const RegistrationModeSchema = z.enum(['invite', 'open', 'closed']);
export type RegistrationMode = z.infer<typeof RegistrationModeSchema>;

export interface MeUser {
  id: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'user';
  /** helyreállító kóddal lépett be – új passkey-t kell regisztrálnia */
  recovery: boolean;
  storeImages: boolean;
}

export interface AuthStatus {
  /** nincs még felhasználó: az első regisztráló lesz az admin */
  setupRequired: boolean;
  registrationMode: RegistrationMode;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  deviceType: string | null;
  backedUp: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}
