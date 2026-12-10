/* Офлайн-режим. Каркас (html/js/css) — сначала сеть, потом кэш.
   Данные (data/*) — сначала кэш, потом сеть: они тяжёлые и меняются редко. */
const CACHE = "oh-v30";
const SHELL = [
  "./", "index.html", "manifest.webmanifest",
  "assets/style.css", "assets/app.js", "assets/icon.svg",
  "data/index.json", "data/drawings.json", "data/summaries.json",
  "data/twins.json", "data/sources.json", "data/schemes.json",
  "data/01-istoriya-aseptika.md", "data/02-krovotechenie.md",
  "data/03-operaciya-obezbolivanie.md", "data/04-travmatologiya.md",
  "data/05-rany.md", "data/06-ozhogi.md",
  "data/07-hirurgicheskaya-infekciya.md", "data/08-onkologiya.md"
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isShell = url =>
  /(index\.html|\/$|assets\/|manifest\.webmanifest|sw\.js)/.test(url) || url.includes("?" + "v=");

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);

  if (isShell(url.pathname) || e.request.mode === "navigate") {
    // сеть → кэш (свежая версия важнее скорости)
    e.respondWith(
      fetch(e.request).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(e.request).then(hit => hit || caches.match("index.html")))
    );
    return;
  }

  // данные: кэш → сеть, с тихим обновлением
  e.respondWith(
    caches.match(e.request).then(hit => {
      const net = fetch(e.request).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
