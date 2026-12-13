import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const rootPkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/** A változásnapló (CHANGELOG.md) utolsó verziói a profil „Újdonságok” oldalához. */
interface ChangelogEntry {
  version: string;
  date: string;
  sections: { title: string; items: string[] }[];
}
function changelog(limit = 20): ChangelogEntry[] {
  let md: string;
  try {
    md = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');
  } catch {
    return [];
  }
  const out: ChangelogEntry[] = [];
  let cur: ChangelogEntry | null = null;
  let sec: ChangelogEntry['sections'][number] | null = null;
  for (const line of md.split(/\r?\n/)) {
    const v = /^## \[(\d+\.\d+\.\d+)\]\s*[–-]\s*(\S+)/.exec(line);
    if (v) {
      cur = { version: v[1]!, date: v[2]!, sections: [] };
      sec = null;
      out.push(cur);
      continue;
    }
    if (line.startsWith('## ')) {
      cur = null; // [Unreleased]
      continue;
    }
    if (!cur) continue;
    const h = /^### (.+)/.exec(line);
    if (h) {
      sec = { title: h[1]!.trim(), items: [] };
      cur.sections.push(sec);
    } else if (sec && /^- /.test(line)) sec.items.push(line.slice(2).trim());
    else if (sec && /^\s+\S/.test(line) && sec.items.length)
      sec.items[sec.items.length - 1] += ` ${line.trim()}`;
  }
  return out.slice(0, limit);
}

export default defineConfig({
  // a kliens verziója – a szerver /api/health verziójával összevetve kérünk frissítést
  define: {
    __APP_VERSION__: JSON.stringify(rootPkg.version),
    __CHANGELOG__: JSON.stringify(changelog()),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: { enabled: false },
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'Kalória – étel-analizátor és kalóriakövető',
        short_name: 'Kalória',
        description: 'Saját szerveren futó étel-analizátor és kalóriakövető AI-elemzéssel',
        lang: 'hu',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f7f7f4',
        theme_color: '#f7f7f4',
        categories: ['health', 'food', 'lifestyle'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          {
            name: 'Ételfotó',
            short_name: 'Fotó',
            url: '/rogzites',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
          },
          {
            name: 'Hozzáadás a naplóhoz',
            short_name: 'Hozzáadás',
            url: '/hozzaadas',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:8090', changeOrigin: false } },
  },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700 },
});
