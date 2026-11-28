import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

function offlineAssets(): Plugin {
  return {
    name: 'locafold-offline-assets',
    apply: 'build',
    generateBundle(_, bundle) {
      const assets = [
        '/',
        '/index.html',
        '/icon.svg',
        '/manifest.webmanifest',
        ...Object.keys(bundle).map((name) => `/${name}`),
      ];
      const hash = createHash('sha256');
      for (const path of [
        'index.html',
        'public/icon.svg',
        'public/manifest.webmanifest',
      ]) {
        hash.update(readFileSync(new URL(path, import.meta.url)));
      }
      for (const item of Object.values(bundle))
        hash.update(item.type === 'chunk' ? item.code : item.source);
      const version = hash.digest('hex').slice(0, 16);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `
const CACHE = 'locafold-${version}';
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(ASSETS.map(path => new Request(path, { cache: 'reload' })));
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('locafold-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('message', event => {
  if (event.data !== 'CHECK_OFFLINE') return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const present = await Promise.all(ASSETS.map(path => cache.match(path)));
    event.source?.postMessage({ type: 'OFFLINE_STATUS', ready: present.every(Boolean) });
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search || !ASSETS.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(url.pathname);
    if (saved) return saved;
    const response = await fetch(event.request);
    if (response.ok && response.type === 'basic') await cache.put(url.pathname, response.clone());
    return response;
  })());
});
`,
      });
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [offlineAssets()],
  build: { outDir: '../../dist', emptyOutDir: true },
  worker: { format: 'es' },
  server: { host: '127.0.0.1' },
});
