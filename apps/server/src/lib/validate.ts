import type { z } from 'zod';
import { badRequest } from './errors.js';

/** Zod-validáció egységes, magyar hibaüzenettel. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.length ? `${first.path.join('.')}: ` : '';
    throw badRequest(`Érvénytelen adatok – ${where}${first?.message ?? 'ismeretlen hiba'}`, r.error.issues);
  }
  return r.data;
}
