/* RM-JIT-UI PWA service worker: navigation network-first, static cache-first */
const APP_VERSION = '20261203i';
const CACHE = 'rmui-v' + APP_VERSION;
const CORE = [
  './', './index.html', './manifest.webmanifest', './assets/icon-192.png', './assets/icon-512.png',
  './assets/client-bg.png', './assets/inter-latin.woff2',
  ...[
    './css/style.css', './css/studio.css', './css/studio-panels.css', './css/studio-delivery.css',
    './js/protocol.js', './js/font.js', './js/transform.js', './js/dynamic.js',
    './js/firmware-assets.js', './js/firmware.js', './js/firmware-wasm.js', './js/firmware-preview.js', './js/fwsim.js', './js/codegen.js',
    './js/projects.js', './js/model.js', './js/view.js', './js/presets.js', './js/shared.js',
    './js/clogic.js', './js/cimport.js', './js/ai-api.js', './js/workspace.js', './js/main.js',
    './js/serial.js', './js/elf.js', './js/elfdwarf.js',
  ].map(path => path + '?v=' + APP_VERSION),
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('rmui-v') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    }))
  );
});
