/** Dátumkezelés "YYYY-MM-DD" naptári napokkal (a felhasználó helyi napja szerint). A hét hétfőn kezdődik. */

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n: number) => String(n).padStart(2, '0');

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12); // délben: nyári időszámítás-váltás nem csúsztatja el
}

export const todayISO = () => toISODate(new Date());

export function addDays(s: string, n: number): string {
  const d = parseISODate(s);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** A hét hétfője. */
export function weekStart(s: string): string {
  const d = parseISODate(s);
  const dow = (d.getDay() + 6) % 7; // hétfő = 0
  d.setDate(d.getDate() - dow);
  return toISODate(d);
}

export function monthStart(s: string): string {
  return `${s.slice(0, 7)}-01`;
}

/** Napok listája [from, to] között (mindkettő benne). */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 1000; d = addDays(d, 1)) out.push(d);
  return out;
}

export function isValidISODate(s: string): boolean {
  if (!ISO_DATE_RE.test(s)) return false;
  return toISODate(parseISODate(s)) === s;
}
