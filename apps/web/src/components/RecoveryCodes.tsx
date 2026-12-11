import { useState } from 'react';
import { Copy, Download, KeyRound } from 'lucide-react';
import { Alert, Button } from './ui';
import { useToast } from './toast';

export function RecoveryCodes({
  codes,
  username,
  onDone,
}: {
  codes: string[];
  username: string;
  onDone: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const toast = useToast();
  const text = `Kalória – helyreállító kódok (${username})\n${location.host}\n\n${codes.join('\n')}\n\nMinden kód egyszer használható.`;
  return (
    <div className="space-y-5 animate-fade-up">
      <div className="flex items-center gap-3">
        <div className="rounded-2xl bg-amber-100 p-3 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
          <KeyRound className="h-6 w-6" aria-hidden />
        </div>
        <div>
          <h1 className="text-xl font-semibold">Helyreállító kódok</h1>
          <p className="text-sm text-muted">Ha elveszíted az összes passkey-edet, ezekkel tudsz belépni.</p>
        </div>
      </div>
      <Alert tone="warn" title="Csak most látod őket">
        Mentsd el biztonságos helyre (pl. jelszókezelőbe). A szerver csak a lenyomatukat tárolja, később nem
        lehet újra megjeleníteni őket – legfeljebb újakat generálni.
      </Alert>
      <ol
        className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-surface p-3 font-mono text-[15px]"
        aria-label="Helyreállító kódok"
      >
        {codes.map((c) => (
          <li key={c} className="rounded-xl bg-card px-3 py-2 text-center tracking-wider">
            {c}
          </li>
        ))}
      </ol>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          icon={<Copy className="h-4 w-4" />}
          onClick={() => navigator.clipboard.writeText(text).then(() => toast('Vágólapra másolva'))}
        >
          Másolás
        </Button>
        <Button
          variant="secondary"
          icon={<Download className="h-4 w-4" />}
          onClick={() => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
            a.download = `kaloria-helyreallito-kodok-${username}.txt`;
            a.click();
            URL.revokeObjectURL(a.href);
          }}
        >
          Letöltés
        </Button>
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-5 w-5 accent-brand-600"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        Elmentettem a kódokat biztonságos helyre.
      </label>
      <Button block size="lg" disabled={!saved} onClick={onDone}>
        Tovább
      </Button>
    </div>
  );
}
