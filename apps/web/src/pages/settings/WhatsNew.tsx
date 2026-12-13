import { useEffect } from 'react';
import { Card, PageHeader } from '../../components/ui';
import { APP_VERSION } from '../../pwa';
import { cn } from '../../lib/cn';

export const CHANGELOG = __CHANGELOG__;
const SEEN_KEY = 'kaloria:whatsnew-seen';

/** Van-e olyan újdonság, amit a felhasználó még nem nézett meg (az utolsó megnézett verzió óta). */
export function hasUnseenNews(): boolean {
  const latest = CHANGELOG[0]?.version;
  if (!latest) return false;
  try {
    return localStorage.getItem(SEEN_KEY) !== latest;
  } catch {
    return false;
  }
}

const SECTION_TONE: Record<string, string> = {
  Új: 'text-brand-700 dark:text-brand-300',
  Javítva: 'text-amber-700 dark:text-amber-300',
};

/** „2026-12-13” → „2026. 12. 13.” */
const fmtDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.replace(/-/g, '. ')}.` : d);
/** a Markdown-jelölések nélkül (**kiemelés**, `kód`, [link](url)) */
const plain = (s: string) =>
  s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

/** Profil → Újdonságok: a változásnapló verziónként, a felhasználóknak. */
export function WhatsNewPage() {
  useEffect(() => {
    const latest = CHANGELOG[0]?.version;
    try {
      if (latest) localStorage.setItem(SEEN_KEY, latest);
    } catch {
      /* privát mód */
    }
  }, []);
  return (
    <div className="space-y-5">
      <PageHeader title="Újdonságok" back="/profil" />
      <p className="text-sm text-muted">Telepített verzió: {APP_VERSION}</p>
      {CHANGELOG.length === 0 && <Card>Nincs elérhető változásnapló.</Card>}
      {CHANGELOG.map((e) => (
        <Card key={e.version} className="space-y-3" data-testid={`whatsnew-${e.version}`}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-semibold">{e.version}</h2>
            <span className="text-sm text-muted">{fmtDate(e.date)}</span>
          </div>
          {e.sections.map((s) => (
            <div key={s.title} className="space-y-1.5">
              <h3 className={cn('text-sm font-semibold', SECTION_TONE[s.title] ?? 'text-muted')}>
                {s.title}
              </h3>
              <ul className="list-disc space-y-1.5 pl-5 text-sm">
                {s.items.map((it, i) => (
                  <li key={i}>{plain(it)}</li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
      ))}
    </div>
  );
}
