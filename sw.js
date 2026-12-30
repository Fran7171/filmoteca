"use strict";
// Permite abrir Filmoteca sin conexión. Nunca intercepta Dropbox ni la API de TheMovieDB.
const APP = "filmoteca-app-5", IMAGENES = "filmoteca-img-1", MAX_IMAGENES = 2500;
const ARCHIVOS = ["./", "estilo.css", "datos.js", "archivo.js", "estadisticas.js", "app.js", "manifest.webmanifest", "icono.svg", "icono-192.png", "icono-512.png"];

self.addEventListener("install", (e) => e.waitUntil((async () => {
  await (await caches.open(APP)).addAll(ARCHIVOS.map((a) => new Request(a, { cache: "reload" })));
  await self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith("filmoteca-") && ![APP, IMAGENES].includes(n)) await caches.delete(n);
  await self.clients.claim();
})()));

// Primero la red, para recibir las actualizaciones; si falla o tarda, la copia guardada.
async function propia(peticion) {
  const cache = await caches.open(APP);
  const clave = peticion.mode === "navigate" ? new URL("./", self.registration.scope).href : peticion.url;
  const guardada = await cache.match(clave);
  const red = fetch(peticion, { cache: "no-cache" }).then(async (r) => { if (r.ok) await cache.put(clave, r.clone()); return r; });
  if (!guardada) return red;
  red.catch(() => {});
  return Promise.race([red.then((r) => (r.ok ? r : guardada)).catch(() => guardada), new Promise((f) => setTimeout(f, 3000, guardada))]);
}
let nuevas = 0;
async function imagen(peticion) {
  const cache = await caches.open(IMAGENES);
  const guardada = await cache.match(peticion.url);
  if (guardada) return guardada;
  let r;
  try { r = await fetch(peticion.url, { mode: "cors", credentials: "omit" }); } catch { return fetch(peticion); }
  if (r.ok) {
    await cache.put(peticion.url, r.clone()).catch(() => {}); // sin espacio: se muestra igual
    if (++nuevas % 50 === 0) for (const k of (await cache.keys()).slice(0, -MAX_IMAGENES)) await cache.delete(k);
  }
  return r;
}
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const u = new URL(e.request.url);
  if (u.origin === location.origin && u.href.startsWith(self.registration.scope)) {
    if (e.request.mode === "navigate" || !u.search) e.respondWith(propia(e.request));
  } else if (u.hostname === "image.tmdb.org") e.respondWith(imagen(e.request));
});
