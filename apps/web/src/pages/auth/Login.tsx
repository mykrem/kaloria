import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Fingerprint, LifeBuoy, UserPlus } from 'lucide-react';
import { AuthLayout } from '../../components/AuthLayout';
import { Alert, Button, Field } from '../../components/ui';
import { useAuthStatus, useSetMe } from '../../auth/useAuth';
import {
  browserSupportsWebAuthn,
  cancelCeremony,
  conditionalLogin,
  loginWithPasskey,
  passkeyError,
} from '../../auth/passkey';
import { errorMessage } from '../../lib/api';

export function LoginPage() {
  const status = useAuthStatus();
  const setMe = useSetMe();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState<'name' | 'passkey' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supported = browserSupportsWebAuthn();
  const conditionalStarted = useRef(false);

  // Conditional UI (autofill): a felhasználónév mezőben felkínált passkey-k
  useEffect(() => {
    if (!supported || conditionalStarted.current) return;
    conditionalStarted.current = true;
    conditionalLogin()
      .then((r) => {
        if (r) {
          setMe(r.user);
          nav('/', { replace: true });
        }
      })
      .catch(() => {
        /* megszakítva vagy nem támogatott – csendben */
      });
    return () => cancelCeremony();
  }, [supported, setMe, nav]);

  async function run(kind: 'name' | 'passkey') {
    setError(null);
    setBusy(kind);
    try {
      const r = await loginWithPasskey(kind === 'name' ? username.trim() : undefined);
      setMe(r.user);
      nav('/', { replace: true });
    } catch (e) {
      setError((e as { status?: number }).status !== undefined ? errorMessage(e) : passkeyError(e));
    } finally {
      setBusy(null);
    }
  }

  if (status.data?.setupRequired) {
    return (
      <AuthLayout>
        <div className="space-y-5 animate-fade-up">
          <h1 className="text-3xl font-semibold tracking-tight">Üdv! 👋</h1>
          <p className="text-muted">
            Ez egy új telepítés. Hozd létre az első fiókot – ez lesz az <strong>admin</strong>, aki meghívhat
            másokat.
          </p>
          <Button
            size="lg"
            block
            icon={<UserPlus className="h-5 w-5" />}
            onClick={() => nav('/regisztracio')}
          >
            Admin fiók létrehozása
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="space-y-6 animate-fade-up">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Belépés</h1>
          <p className="mt-1 text-muted">Jelszó nélkül, passkey-jel – ujjlenyomat, arc vagy PIN.</p>
        </div>

        {!supported && (
          <Alert tone="error" title="Ez a böngésző nem támogatja a passkey-t">
            Használj friss Chrome, Safari, Edge vagy Firefox böngészőt, HTTPS-en.
          </Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}

        <Button
          size="lg"
          block
          icon={<Fingerprint className="h-5 w-5" />}
          loading={busy === 'passkey'}
          disabled={!supported || busy !== null}
          onClick={() => run('passkey')}
        >
          Belépés passkey-jel
        </Button>

        <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-muted">
          <span className="h-px flex-1 bg-line" /> vagy felhasználónévvel{' '}
          <span className="h-px flex-1 bg-line" />
        </div>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (username.trim()) void run('name');
          }}
        >
          <Field
            label="Felhasználónév"
            name="username"
            autoComplete="username webauthn"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            block
            loading={busy === 'name'}
            disabled={!supported || busy !== null || !username.trim()}
          >
            Tovább
          </Button>
        </form>

        <div className="flex flex-col gap-1 pt-2 text-sm">
          {status.data?.registrationMode !== 'closed' && (
            <Link
              className="rounded-xl px-1 py-2 font-medium text-brand-700 dark:text-brand-300"
              to="/regisztracio"
            >
              Nincs még fiókod? Regisztráció
            </Link>
          )}
          <Link
            className="inline-flex items-center gap-1.5 rounded-xl px-1 py-2 text-muted"
            to="/helyreallitas"
          >
            <LifeBuoy className="h-4 w-4" aria-hidden /> Elvesztetted a passkey-t? Helyreállító kód
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
}
