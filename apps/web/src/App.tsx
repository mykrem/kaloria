import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider } from 'react-router';
import { useMe } from './auth/useAuth';
import { AppShell } from './components/AppShell';
import { Spinner } from './components/ui';
import { LoginPage } from './pages/auth/Login';
import { RegisterPage } from './pages/auth/Register';
import { RecoveryPage } from './pages/auth/Recovery';
import { ProfilePage } from './pages/settings/Profile';
import { PasskeysPage } from './pages/settings/Passkeys';
import { WhatsNewPage } from './pages/settings/WhatsNew';
import { FoodFormPage } from './pages/FoodForm';
import { VerifyFoodPage } from './pages/VerifyFood';
import { DiaryPage } from './pages/Diary';
import { CapturePage } from './pages/Capture';
import { DataPage } from './pages/settings/Data';
import { AddFoodPage } from './pages/AddFood';
import { GoalsPage } from './pages/Goals';
import { RecipeEditPage, RecipesPage } from './pages/Recipes';

const StatsPage = lazy(() => import('./pages/Stats'));
const BodyPage = lazy(() => import('./pages/Body').then((m) => ({ default: m.BodyPage })));
const AdminPage = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminPage })));
const AdminUpdatePage = lazy(() =>
  import('./pages/admin/Admin').then((m) => ({ default: m.AdminUpdatePage })),
);
const AdminSystemPage = lazy(() =>
  import('./pages/admin/Admin').then((m) => ({ default: m.AdminSystemPage })),
);
const AdminAiPage = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminAiPage })));
const AdminUsersPage = lazy(() =>
  import('./pages/admin/AdminUsers').then((m) => ({ default: m.AdminUsersPage })),
);
const AdminFoodsPage = lazy(() =>
  import('./pages/admin/AdminFoods').then((m) => ({ default: m.AdminFoodsPage })),
);

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Spinner />
    </div>
  );
}

function RequireAuth() {
  const me = useMe();
  if (me.isPending && me.fetchStatus !== 'idle' && !me.isError) return <Splash />;
  if (me.isError && me.data === undefined && (me.error as { status?: number }).status !== 401)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-lg font-semibold">Nincs kapcsolat a szerverrel</p>
        <p className="text-sm text-muted">Ellenőrizd az internetet, majd próbáld újra.</p>
        <button
          className="rounded-2xl border border-line px-4 py-2 font-medium"
          onClick={() => void me.refetch()}
        >
          Újra
        </button>
      </div>
    );
  if (me.isPending) return <Splash />;
  if (!me.data) return <Navigate to="/belepes" replace />;
  if (me.data.recovery) return <Navigate to="/helyreallitas" replace />;
  return <Outlet />;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me.isLoading) return <Splash />;
  if (me.data && !me.data.recovery) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RequireAdmin() {
  const me = useMe();
  if (me.data?.role !== 'admin') return <Navigate to="/" replace />;
  return (
    <Suspense fallback={<Spinner />}>
      <Outlet />
    </Suspense>
  );
}

const router = createBrowserRouter([
  {
    path: '/belepes',
    element: (
      <GuestOnly>
        <LoginPage />
      </GuestOnly>
    ),
  },
  {
    path: '/regisztracio',
    element: (
      <GuestOnly>
        <RegisterPage />
      </GuestOnly>
    ),
  },
  { path: '/helyreallitas', element: <RecoveryPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, element: <DiaryPage /> },
          { path: 'kereses', element: <AddFoodPage search /> },
          { path: 'hozzaadas', element: <AddFoodPage /> },
          { path: 'celok', element: <GoalsPage /> },
          {
            path: 'testsuly',
            element: (
              <Suspense fallback={<Spinner />}>
                <BodyPage />
              </Suspense>
            ),
          },
          { path: 'receptek', element: <RecipesPage /> },
          { path: 'receptek/uj', element: <RecipeEditPage /> },
          { path: 'receptek/:id', element: <RecipeEditPage /> },
          { path: 'elelmiszer/uj', element: <FoodFormPage /> },
          { path: 'elelmiszer/:id/szerkesztes', element: <FoodFormPage /> },
          { path: 'elelmiszer/ellenorzes/:sourceId', element: <VerifyFoodPage /> },
          { path: 'rogzites', element: <CapturePage /> },
          {
            path: 'statisztika',
            element: (
              <Suspense fallback={<Spinner />}>
                <StatsPage />
              </Suspense>
            ),
          },
          { path: 'profil/adatok', element: <DataPage /> },
          { path: 'profil', element: <ProfilePage /> },
          { path: 'profil/passkeyek', element: <PasskeysPage /> },
          { path: 'profil/ujdonsagok', element: <WhatsNewPage /> },
          {
            element: <RequireAdmin />,
            children: [
              { path: 'admin', element: <AdminPage /> },
              { path: 'admin/felhasznalok', element: <AdminUsersPage /> },
              { path: 'admin/etelek', element: <AdminFoodsPage /> },
              { path: 'admin/ai', element: <AdminAiPage /> },
              { path: 'admin/rendszer', element: <AdminSystemPage /> },
              { path: 'admin/frissites', element: <AdminUpdatePage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);

export function App() {
  return <RouterProvider router={router} />;
}
