import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { ToastProvider } from './components/toast';
import { initOutbox } from './lib/outbox';
import { initPwa } from './pwa';
import './index.css';

// iOS (iPad is, ami Macnek mutatja magát): a státuszsor-színezéshez (index.css, #status-bar-tint)
if (
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
) {
  document.documentElement.classList.add('is-ios');
}

export const queryClient = new QueryClient({
  defaultOptions: {
    // offlineFirst: offline is elküldjük a kérést – a service worker gyorsítótárból válaszol
    queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1, networkMode: 'offlineFirst' },
    // az offline állapotot az outbox kezeli; a többi mutáció érthető offline hibát ad
    mutations: { networkMode: 'always' },
  },
});
initOutbox(queryClient);
initPwa();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <App />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
