import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bot, Database, HardDrive, RefreshCw, Users } from 'lucide-react';
import type { RegistrationMode } from '@kaloria/shared';
import { api } from '../../lib/api';
import { Card, PageHeader } from '../../components/ui';
import { Row } from '../settings/Profile';
import { AdminAiSection } from './AdminAi';
import { AdminSystemSection } from './AdminSystem';
import { AdminUpdateSection } from './AdminUpdate';

const MODE_LABEL: Record<RegistrationMode, string> = {
  invite: 'meghívóval',
  open: 'nyitott',
  closed: 'zárt',
};

/** Adminisztráció: menü – minden nagyobb terület külön oldalon nyílik. */
export function AdminPage() {
  const reg = useQuery({
    queryKey: ['admin', 'registration'],
    queryFn: () => api<{ mode: RegistrationMode }>('/admin/registration'),
  });
  const users = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => api<{ users: unknown[] }>('/admin/users').then((r) => r.users),
  });
  return (
    <div className="space-y-5">
      <PageHeader title="Adminisztráció" subtitle="A szerver beállításai" back="/profil" />
      <Card className="divide-y divide-line overflow-hidden p-0" data-testid="admin-menu">
        <Row
          to="/admin/felhasznalok"
          icon={<Users className="h-5 w-5" />}
          title="Felhasználók"
          subtitle={[
            users.data ? `${users.data.length} felhasználó` : null,
            reg.data ? `regisztráció: ${MODE_LABEL[reg.data.mode]}` : null,
            'meghívók',
          ]
            .filter(Boolean)
            .join(' · ')}
        />
        <Row
          to="/admin/etelek"
          icon={<Database className="h-5 w-5" />}
          title="Ételadatbázis"
          subtitle="Szerkesztés, törlés, összevonás, JSON import/export"
        />
        <Row
          to="/admin/ai"
          icon={<Bot className="h-5 w-5" />}
          title="AI (Groq)"
          subtitle="Kulcs, modellek, napi limit, költségek"
        />
        <Row
          to="/admin/rendszer"
          icon={<HardDrive className="h-5 w-5" />}
          title="Rendszer és mentések"
          subtitle="Állapot, adatbázis, biztonsági mentések"
        />
        <Row
          to="/admin/frissites"
          icon={<RefreshCw className="h-5 w-5" />}
          title="Frissítés"
          subtitle="Új verzió keresése és telepítése"
        />
      </Card>
    </div>
  );
}

function SubPage({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <PageHeader title={title} subtitle={subtitle} back="/admin" />
      {children}
    </div>
  );
}

export const AdminUpdatePage = () => (
  <SubPage title="Frissítés" subtitle="Új verzió a GitHub-kiadások alapján">
    <AdminUpdateSection />
  </SubPage>
);
export const AdminSystemPage = () => (
  <SubPage title="Rendszer és mentések">
    <AdminSystemSection />
  </SubPage>
);
export const AdminAiPage = () => (
  <SubPage title="AI (Groq)" subtitle="Kulcs, modellek és napi limit">
    <AdminAiSection />
  </SubPage>
);
