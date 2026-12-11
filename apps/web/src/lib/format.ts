const nf0 = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2 });

/** Magyar számformátum tizedesvesszővel. */
export const num = (n: number | null | undefined, digits: 0 | 1 | 2 = 0) =>
  n == null || Number.isNaN(n) ? '–' : (digits === 0 ? nf0 : digits === 1 ? nf1 : nf2).format(n);

/** "2026. 12. 11." */
export const date = (d: Date | number | string) =>
  new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));

export const dateTime = (d: Date | number | string) =>
  new Intl.DateTimeFormat('hu-HU', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(d));

const rtf = new Intl.RelativeTimeFormat('hu-HU', { numeric: 'auto' });
export function relative(d: Date | number | null | undefined): string {
  if (d == null) return 'soha';
  const diff = (new Date(d).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'az imént';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return date(d);
}

/** Tizedesvesszős bevitel elfogadása: "12,5" → 12.5 */
export function parseNum(s: string): number | null {
  const v = Number(s.replace(/\s/g, '').replace(',', '.'));
  return s.trim() === '' || Number.isNaN(v) ? null : v;
}
