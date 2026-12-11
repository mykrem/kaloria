import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Fingerprint, LifeBuoy } from 'lucide-react';
import type { MeUser } from '@kaloria/shared';
import { AuthLayout } from '../../components/AuthLayout';
import { Alert, Button, Field } from '../../components/ui';
import { RecoveryCodes } from '../../components/RecoveryCodes';
import { useMe, useSetMe } from '../../auth/useAuth';
import { addPasskey, passkeyError } from '../../auth/passkey';
import { api, ApiError } from '../../lib/api';

/** 1. lépés: kóddal belépés (korlátozott session). 2. lépés: kötelező új passkey. */
export function RecoveryPage() {
  const me = useMe();
  const setMe = useSetMe();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [newCodes, setNewCodes] = useState<{ user: MeUser; codes: string[] } | null>(null);

  const inRecovery = me.data?.recovery === true;

  if (newCodes) {
    return (
      <AuthLayout>
        <RecoveryCodes
          codes={newCodes.codes}
          username={newCodes.user.username}
          onDone={() => {
            setMe(newCodes.user);
            nav('/', { replace: true });
          }}
        />
      </AuthLayout>
    );
  }

  if (inRecovery) {
    return (
      <AuthLayout>
        <div className="space-y-5 animate-fade-up">
          <h1 className="text-3xl font-semibold tracking-tight">Új passkey</h1>
          <p className="text-muted">
            Sikeres azonosítás, <strong>{me.data?.username}</strong>. Hozz létre egy új passkey-t ezen az
            eszközön. Biztonsági okból a többi eszközöd ki lesz léptetve.
          </p>
          {remaining !== null && remaining <= 3 && (
            <Alert tone="warn">
              Már csak {remaining} helyreállító kódod maradt – a passkey létrehozása után újakat kapsz.
            </Alert>
          )}
          {error && <Alert tone="error">{error}</Alert>}
          <Button
            size="lg"
            block
            loading={busy}
            icon={<Fingerprint className="h-5 w-5" />}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const r = await addPasskey();
                if (r.recoveryCodes) setNewCodes({ user: r.user, codes: r.recoveryCodes });
                else {
                  setMe(r.user);
                  nav('/', { replace: true });
                }
              } catch (e) {
                setError(e instanceof ApiError ? e.message : passkeyError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Passkey létrehozása
          </Button>
          <Button
            variant="ghost"
            block
            onClick={async () => {
              await api('/auth/logout', { body: {} });
              setMe(null);
            }}
          >
            Mégse, kilépés
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form
        className="space-y-5 animate-fade-up"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ user: MeUser; remainingCodes: number }>('/auth/recovery', {
              body: { username: username.trim(), code: code.trim() },
            });
            setRemaining(r.remainingCodes);
            setMe(r.user);
          } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Hiba történt.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="flex items-center gap-3">
          <LifeBuoy className="h-8 w-8 text-brand-600" aria-hidden />
          <h1 className="text-3xl font-semibold tracking-tight">Helyreállítás</h1>
        </div>
        <p className="text-muted">
          Add meg a felhasználóneved és az egyik helyreállító kódodat. Minden kód csak egyszer használható.
        </p>
        {error && <Alert tone="error">{error}</Alert>}
        <Field
          label="Felhasználónév"
          autoComplete="username"
          autoCapitalize="none"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
        <Field
          label="Helyreállító kód"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          placeholder="XXXX-XXXX-XXXX"
          className="font-mono"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
        />
        <Button
          type="submit"
          size="lg"
          block
          loading={busy}
          disabled={!username.trim() || code.trim().length < 8}
        >
          Belépés kóddal
        </Button>
        <p className="text-center text-sm">
          <Link to="/belepes" className="text-muted">
            Vissza a belépéshez
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
