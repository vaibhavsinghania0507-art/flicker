// sw.js - keeps a copy of the app on the device so it works in flight mode.
// After changing any file, raise the version so devices fetch the new copy.
const CACHE = 'flicker-v2';
const FILES = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'js/app.js', 'js/util.js', 'js/sender.js', 'js/receiver.js', 'js/scanner.js',
  'js/decode-worker.js', 'js/packet.js', 'js/fountain.js', 'js/bundle.js', 'js/chime.js',
  'lib/qrcode.min.js', 'lib/zxing-reader.js', 'lib/zxing_reader.wasm', 'lib/archivo.woff2',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('flicker-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
