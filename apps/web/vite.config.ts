import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

function offlineAssets(): Plugin {
  const fallbacks = [
    'jbig2_nowasm_fallback.js',
    'openjpeg_nowasm_fallback.js',
  ].map((name) => ({
    path: `/assets/${name}`,
    source: readFileSync(
      new URL(`../../node_modules/pdfjs-dist/wasm/${name}`, import.meta.url),
    ),
  }));
  return {
    name: 'locafold-offline-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const fallback = fallbacks.find(({ path }) => path === request.url);
        if (!fallback) {
          next();
          return;
        }
        response.setHeader('Content-Type', 'text/javascript');
        response.end(fallback.source);
      });
    },
    generateBundle(_, bundle) {
      for (const fallback of fallbacks)
        this.emitFile({
          type: 'asset',
          fileName: fallback.path.slice(1),
          source: fallback.source,
        });
      const assets = [
        ...new Set([
          '/',
          '/index.html',
          '/icon.svg',
          '/manifest.webmanifest',
          '/pdf-third-party-notices.txt',
          ...fallbacks.map(({ path }) => path),
          ...Object.keys(bundle).map((name) => `/${name}`),
        ]),
      ];
      const hash = createHash('sha256');
      for (const fallback of fallbacks) hash.update(fallback.source);
      for (const path of [
        'index.html',
        'public/icon.svg',
        'public/manifest.webmanifest',
        'public/pdf-third-party-notices.txt',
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
