import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiStatus } from '@kaloria/shared';
import {
  ChefHat,
  ChevronRight,
  Database,
  Fingerprint,
  Gift,
  LogOut,
  Scale,
  ShieldCheck,
  Target,
} from 'lucide-react';
import { useMe, useSetMe } from '../../auth/useAuth';
import { api } from '../../lib/api';
import { Badge, Card, PageHeader, Section } from '../../components/ui';
import { AiSettings, aiSettingsVisible } from './AiSettings';
import { InstallCard } from '../../pwa';
import { clearOutbox } from '../../lib/outbox';
import { CHANGELOG, hasUnseenNews } from './WhatsNew';

export function Row({
  to,
  icon,
  title,
  subtitle,
  badge,
}: {
  to: string;
  icon: ReactNode;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
}) {
  return (
    <Link
      to={to}
      className="flex items-center gap-3 p-4 transition hover:bg-black/[.03] dark:hover:bg-white/[.03]"
    >
      <span className="rounded-2xl bg-surface p-2.5 text-brand-700 dark:text-brand-300">{icon}</span>
      <span className="flex-1">
        <span className="block font-medium">{title}</span>
        {subtitle && <span className="block text-sm text-muted">{subtitle}</span>}
      </span>
      {badge}
      <ChevronRight className="h-5 w-5 text-muted" aria-hidden />
    </Link>
  );
}

export function ProfilePage() {
  const me = useMe();
  const setMe = useSetMe();
  const nav = useNavigate();
  const qc = useQueryClient();
  // ugyanaz a kulcs, mint az AI-beállításoknál és a rögzítésnél
  const aiStatus = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });
  const u = me.data;
  return (
    <div className="space-y-5">
      <PageHeader title="Profil" />
      <Card className="flex items-center gap-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-900 text-xl font-semibold text-white dark:bg-brand-400 dark:text-brand-900">
          {(u?.displayName || u?.username || '?').slice(0, 1).toUpperCase()}
        </div>
        <div className="flex-1">
          <p className="text-lg font-semibold">{u?.displayName || u?.username}</p>
          <p className="flex items-center gap-2 text-sm text-muted">
            @{u?.username} {u?.role === 'admin' && <Badge tone="brand">admin</Badge>}
          </p>
        </div>
      </Card>

      <InstallCard />

      <Card className="divide-y divide-line overflow-hidden p-0">
        <Row
          to="/celok"
          icon={<Target className="h-5 w-5" />}
          title="Célok"
          subtitle="Kalória- és makrócélok"
        />
        <Row to="/testsuly" icon={<Scale className="h-5 w-5" />} title="Testsúly és méretek" />
        <Row to="/receptek" icon={<ChefHat className="h-5 w-5" />} title="Receptek" />
        <Row
          to="/profil/ujdonsagok"
          icon={<Gift className="h-5 w-5" />}
          title="Újdonságok"
          subtitle={CHANGELOG[0] ? `Legutóbbi: ${CHANGELOG[0].version}` : 'Változásnapló'}
          badge={hasUnseenNews() ? <Badge tone="brand">új</Badge> : undefined}
        />
      </Card>

      <Card className="divide-y divide-line overflow-hidden p-0">
        <Row
          to="/profil/adatok"
          icon={<Database className="h-5 w-5" />}
          title="Adataim"
          subtitle="Export, import, fióktörlés"
        />
        <Row
          to="/profil/passkeyek"
          icon={<Fingerprint className="h-5 w-5" />}
          title="Passkey-ek és helyreállítás"
        />
        {u?.role === 'admin' && (
          <Row
            to="/admin"
            icon={<ShieldCheck className="h-5 w-5" />}
            title="Adminisztráció"
            subtitle="Felhasználók, meghívók, AI, mentések"
          />
        )}
      </Card>

      {aiSettingsVisible(aiStatus.data) && (
        <Section title="AI">
          <AiSettings />
        </Section>
      )}

      <button
        className="flex w-full items-center justify-center gap-2 rounded-2xl p-3 font-medium text-red-600"
        onClick={async () => {
          await api('/auth/logout', { body: {} }).catch(() => undefined);
          // a felhasználói adatok ne maradjanak az eszközön
          await clearOutbox().catch(() => undefined);
          navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_USER_CACHE' });
          qc.clear();
          setMe(null);
          nav('/belepes', { replace: true });
        }}
      >
        <LogOut className="h-5 w-5" aria-hidden /> Kilépés
      </button>
    </div>
  );
}
