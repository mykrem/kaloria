import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Fingerprint } from 'lucide-react';
import { UsernameSchema, type MeUser } from '@kaloria/shared';
import { AuthLayout } from '../../components/AuthLayout';
import { Alert, Button, Field } from '../../components/ui';
import { RecoveryCodes } from '../../components/RecoveryCodes';
import { useAuthStatus, useSetMe } from '../../auth/useAuth';
import { browserSupportsWebAuthn, passkeyError, registerWithPasskey } from '../../auth/passkey';
import { ApiError } from '../../lib/api';

export function RegisterPage() {
  const status = useAuthStatus();
  const [params] = useSearchParams();
  const setMe = useSetMe();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [invite, setInvite] = useState(params.get('meghivo') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [done, setDone] = useState<{ user: MeUser; codes: string[] } | null>(null);

  const setup = status.data?.setupRequired;
  const needsInvite = !setup && status.data?.registrationMode === 'invite';
  const closed = !setup && status.data?.registrationMode === 'closed';

  if (done) {
    return (
      <AuthLayout>
        <RecoveryCodes
          codes={done.codes}
          username={done.user.username}
          onDone={() => {
            setMe(done.user);
            nav('/', { replace: true });
          }}
        />
      </AuthLayout>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const u = UsernameSchema.safeParse(username);
    if (!u.success) {
      setFieldError(u.error.issues[0]?.message ?? 'Érvénytelen név');
      return;
    }
    setFieldError(null);
    setBusy(true);
    try {
      const r = await registerWithPasskey({
        username: u.data,
        displayName: displayName.trim() || undefined,
        inviteCode: invite.trim() || undefined,
      });
      setDone({ user: r.user, codes: r.recoveryCodes });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) setFieldError(err.message);
        else setError(err.message);
      } else setError(passkeyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form className="space-y-5 animate-fade-up" onSubmit={submit} noValidate>
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{setup ? 'Admin fiók' : 'Regisztráció'}</h1>
          <p className="mt-1 text-muted">
            Nincs jelszó: a fiókodat egy passkey védi, ami az eszközödön (vagy a jelszókezelődben) tárolódik.
          </p>
        </div>
        {setup && <Alert tone="info">Ez az első fiók ezen a szerveren, ezért admin jogosultságot kap.</Alert>}
        {closed && (
          <Alert tone="warn">A regisztráció jelenleg le van zárva. Kérj meghívót az admintól.</Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}

        <Field
          label="Felhasználónév"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          value={username}
          error={fieldError}
          hint="3–32 karakter: betű, szám, pont, kötőjel, aláhúzás"
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Megjelenített név (nem kötelező)"
          autoComplete="name"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        {needsInvite && (
          <Field
            label="Meghívókód"
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="XXXX-XXXX-XXXX"
            value={invite}
            onChange={(e) => setInvite(e.target.value)}
            className="font-mono"
          />
        )}

        <Button
          type="submit"
          size="lg"
          block
          loading={busy}
          disabled={!browserSupportsWebAuthn() || closed || (needsInvite && !invite.trim())}
          icon={<Fingerprint className="h-5 w-5" />}
        >
          Passkey létrehozása
        </Button>
        <p className="text-center text-sm text-muted">
          Van már fiókod?{' '}
          <Link to="/belepes" className="font-medium text-brand-700 dark:text-brand-300">
            Belépés
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
