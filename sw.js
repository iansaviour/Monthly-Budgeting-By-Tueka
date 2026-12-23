// Lets the installed app open without a connection. Budget data is not kept
// here: Firestore has its own offline copy, which signing out clears.

const CACHE = "budget-app";
// Keep the version the same as in store-firebase.js.
const FIREBASE = "https://www.gstatic.com/firebasejs/13.5.1/";
const FILES = [
  "./", "styles.css", "app.js", "firebase-config.js", "store-firebase.js", "store-demo.js",
  "manifest.webmanifest", "icon.svg", "icon-192.png",
  `${FIREBASE}firebase-app.js`, `${FIREBASE}firebase-auth.js`, `${FIREBASE}firebase-firestore.js`,
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});

self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== "GET") return;
  if (url.origin === location.origin) {
    if (url.href.startsWith(self.registration.scope)) e.respondWith(newestFirst(request, url));
  } else if (url.href.startsWith("https://www.gstatic.com/firebasejs/")
    || ["fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname)) {
    e.respondWith(savedFirst(request));
  }
});

// The site's own files: always ask the server, so a new version shows on the
// next open. The saved copy is only for when there is no connection.
async function newestFirst(request, url) {
  const cache = await caches.open(CACHE);
  const key = url.origin + url.pathname; // without ?demo and the like
  try {
    const response = await fetch(request.url, { cache: "no-cache" });
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw error;
  }
}

// Firebase and the font never change at the same address.
async function savedFirst(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}
