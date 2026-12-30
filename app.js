"use strict";
// Interfaz de Filmoteca. Todo texto externo se inserta con textContent, nunca como HTML.

const $ = (id) => document.getElementById(id);
const crear = (etiqueta, texto, clase) => {
  const e = document.createElement(etiqueta);
  if (texto !== undefined && texto !== null) e.textContent = texto;
  if (clase) e.className = clase;
  return e;
};
const boton = (texto, alPulsar, clase) => { const b = crear("button", texto, clase); b.type = "button"; b.onclick = alPulsar; return b; };
const sinArticulo = (t) => plano(t).replace(/^[^\p{L}\p{N}]+/u, "").replace(/^(el|la|los|las|the) /, "");
const fechaEs = (f) => (f ? f.split("-").reverse().join("/") : "");
const decimal = (n) => n.toLocaleString("es", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const foto = (ruta, ancho) => (/^\/[\w.-]+$/.test(ruta || "") ? `https://image.tmdb.org/t/p/${ancho}${ruta}` : "");
const ponerFoto = (img, url) => { if (!url) img.removeAttribute("src"); else if (img.getAttribute("src") !== url) img.src = url; };
const estrecha = matchMedia("(max-width: 900px), (max-height: 500px), (max-aspect-ratio: 1/1)");

const ORDENES = {
  titulo: ["Título", (p) => sinArticulo(p.titulo)],
  vista: ["Última vez vista", (p) => p.ultima || null],
  alta: ["Primera vez vista", (p) => p.vistas[0] || null],
  anio: ["Año", (p) => p.anio],
  nota: ["Puntuación", (p) => p.nota],
  duracion: ["Duración", (p) => p.duracion],
};
const ESTADOS = { "": "Todos", si: "Vistos", medias: "Series a medias", no: "Sin ver", varias: "Vistos más de una vez" };

let catalogo = [], todas = [], visibles = [], activa = 0;
const porUid = new Map();
const vista = { tipo: "peliculas", orden: "titulo", desc: false, genero: "", decada: "", estado: "", texto: "" };
const uidActivo = { peliculas: null, series: null };
try {
  const g = JSON.parse(ajuste.leer("vista") || "{}");
  if (g.orden in ORDENES) vista.orden = g.orden;
  if (["peliculas", "series"].includes(g.tipo)) vista.tipo = g.tipo;
  vista.desc = g.desc === true;
} catch { /* valores por defecto */ }
const recordar = () => { try { ajuste.poner("vista", JSON.stringify({ tipo: vista.tipo, orden: vista.orden, desc: vista.desc })); } catch { /* opcional */ } };

// ---------------------------------------------------------------- avisos

let avisoT = 0;
function avisar(texto, deshacer) {
  const a = $("aviso"), b = a.lastElementChild;
  ([...document.querySelectorAll("dialog[open]")].pop() ?? document.body).append(a); // visible también sobre un diálogo
  a.firstElementChild.textContent = texto;
  b.hidden = !deshacer;
  b.onclick = () => { a.hidden = true; deshacer(); };
  a.hidden = false;
  clearTimeout(avisoT);
  avisoT = setTimeout(() => { a.hidden = true; }, deshacer ? 8000 : 5000);
}
const legible = (e) => (e instanceof ErrorFilmoteca ? e.message : e instanceof TypeError ? "Sin conexión." : `Error inesperado: ${e.message}`);
const intentar = (f) => async (...a) => { try { return await f(...a); } catch (e) { if (!(e instanceof ErrorFilmoteca)) console.error(e); avisar(legible(e)); } };

// ---------------------------------------------------------------- sincronización

let sincronizando = false, repetir = false, temporizadorSinc = 0;
function pintarSincro(texto) {
  $("sincro").textContent = texto ?? (mio.pendiente ? "↑ Pendiente de subir" : navigator.onLine ? "✓ Guardado en Dropbox" : "Sin conexión");
}
async function sincro(avisarFallo = false) {
  if (!dropbox.conectado()) return;
  if (sincronizando) { repetir = true; return; }
  sincronizando = true;
  clearTimeout(temporizadorSinc);
  pintarSincro("⟳ Sincronizando…");
  let texto;
  try {
    const recibido = await sincronizar((titulos) => { catalogo = titulos; reconstruir(); });
    if (recibido) reconstruir();
    else if (!todas.length) aplicar();
  } catch (e) {
    if (!(e instanceof ErrorFilmoteca) && !(e instanceof TypeError)) console.error(e);
    const red = e instanceof TypeError;
    texto = mio.pendiente ? "↑ Pendiente de subir" : red ? "Sin conexión" : "⚠ Sin sincronizar";
    if (avisarFallo || !red) avisar(red && mio.pendiente ? "Sin conexión. Tus cambios están guardados aquí y se subirán después." : legible(e));
    temporizadorSinc = setTimeout(sincro, 60000);
  } finally { sincronizando = false; pintarSincro(texto); }
  if (repetir) { repetir = false; sincro(); }
}
function sincroPronto() { pintarSincro(); clearTimeout(temporizadorSinc); temporizadorSinc = setTimeout(sincro, 1200); }

// ---------------------------------------------------------------- catálogo + lo tuyo

// En Ant, la fecha de alta es el primer visionado y «Fecha vista», el segundo.
function calcular(p) {
  const i = mio.indice.get(p.uid);
  const f = new Set((p.nuevo ? [] : [p.alta, p.vistaAnt]).filter(Boolean));
  for (const [d, v] of i?.v ?? []) f[v ? "add" : "delete"](d);
  p.vistas = [...f].sort();
  p.caps = new Map([...(i?.e ?? [])].filter(([, d]) => d.size).map(([k, d]) => [k, [...d].sort()]));
  p.ultima = [...p.vistas.slice(-1), ...[...p.caps.values()].map((d) => d.at(-1))].sort().at(-1) ?? "";
}
// Títulos apuntados deprisa: sin ficha de FilmAffinity, en minúsculas o todo en mayúsculas.
const aMano = (b) => !b.nuevo && ((!b.url && !b.director) || /^\P{L}*\p{Ll}/u.test(b.titulo) || (/\p{Lu}{4}/u.test(b.titulo) && !/\p{Ll}/u.test(b.titulo)));
// Datos con los que se trabaja: 1.º lo que corrijas tú, 2.º tu catálogo, 3.º TheMovieDB en los huecos.
// En los títulos apuntados deprisa, el nombre correcto es el de TheMovieDB. El XML no se modifica.
function completar(p) {
  const b = p.base, f = tmdb.guardada(p), mia = mio.valor(`d|${p.uid}`) || {};
  for (const c of ["titulo", "original", "anio", "genero", "duracion", "director", "reparto"]) p[c] = b[c] == null || b[c] === "" ? f?.[c] ?? b[c] : b[c];
  p.titulo = b.titulo;
  if (aMano(b)) {
    if (f?.titulo && (mio.valor(`t|${p.uid}`) || parecido(b.titulo, f.titulo) >= 0.6)) { p.titulo = f.titulo; if (!b.original || plano(b.original) === plano(b.titulo)) p.original = f.original || p.original; }
    else if (!/\p{Lu}/u.test(b.titulo)) p.titulo = b.titulo.replace(/\p{L}/u, (l) => l.toUpperCase());
  }
  p.auto = Object.fromEntries(CAMPOS.map((c) => [c, p[c]]));
  for (const c of CAMPOS) if (mia[c]) p[c] = mia[c];
  p.busca = plano([p.titulo, b.titulo, p.original, p.director, p.reparto].join(" "));
}
const CAMPOS = ["titulo", "original", "anio", "director", "genero", "duracion"];
let reordenar = 0;
tmdb.alLlegar = (uid) => {
  const p = porUid.get(uid);
  if (!p) return;
  const antes = `${p.titulo}|${p.anio}`;
  completar(p);
  indicePersonas = null;
  if (antes === `${p.titulo}|${p.anio}`) return;
  clearTimeout(reordenar);
  reordenar = setTimeout(() => aplicar(), 500);
};
// Busca de fondo los títulos apuntados deprisa, para que se corrijan sin tener que abrirlos.
async function corregirApuntados() {
  if (!tmdb.clave() || !navigator.onLine) return;
  const faltan = todas.filter((p) => aMano(p.base) && !tmdb.alDia(p));
  await Promise.all([0, 1].map(async () => { while (faltan.length) await tmdb.ficha(faltan.shift()); })).catch(() => { faltan.length = 0; });
}
function reconstruir() {
  const nuevos = [];
  for (const [k, [v]] of mio.registros) {
    if (!k.startsWith("n|") || !v || typeof v !== "object") continue;
    const t = (x) => (typeof x === "string" ? x : "");
    nuevos.push({ uid: k.slice(2), nuevo: true, titulo: t(v.titulo) || "(sin título)", original: t(v.original), anio: Number(v.anio) || null, serie: v.serie === true, tmdb: Number(v.tmdb) || null, alta: FECHA.test(v.alta) ? v.alta : "" });
  }
  porUid.clear();
  todas = [...catalogo, ...nuevos].map((o) => {
    const p = { ...o, base: o }, tipo = mio.valor(`s|${p.uid}`);
    if (tipo) p.serie = tipo === "serie";
    completar(p);
    calcular(p);
    porUid.set(p.uid, p);
    return p;
  });
  indicePersonas = null;
  aplicar();
  if ($("ficha").open) pintarFicha();
  if ($("estadisticas").open) pintarEstadisticas();
}
const sinNota = (n) => n.replace(/\s*\([^)]*\)/g, "").trim();
// Mandan los datos de tu catálogo; TheMovieDB solo rellena lo que esté vacío.
function combinar(p) {
  const f = tmdb.guardada(p) ?? {}, r = { ...p };
  r.notaDe = p.nota != null ? "FilmAffinity" : "TMDB";
  for (const c of ["original", "sinopsis", "duracion", "genero", "director", "reparto", "anio", "nota", "guion", "musica", "pais", "productora"]) if (r[c] == null || r[c] === "") r[c] = f[c];
  r.poster = f.poster; r.fondo = f.fondo; r.id = f.id; r.lema = f.lema; r.archivo = mio.valor(`f|${p.uid}`) || null; r.estreno = f.estreno;
  r.elenco = f.elenco?.length ? f.elenco : partes(r.reparto).map((n) => ({ nombre: sinNota(n), papel: /\(voz\)/i.test(n) ? "voz" : "" }));
  r.temporadas = f.temporadas?.length ? f.temporadas : p.serie ? temporadasDeTexto(p.sinopsis) : [];
  return r;
}
// Sin TheMovieDB, las series de una sola temporada se sacan de la sinopsis de FilmAffinity.
function temporadasDeTexto(t) {
  const caps = /(\d+)\s+(episodios|cap[ií]tulos)/i.exec(t || ""), temp = /(\d+)\s+temporadas?/i.exec(t || "");
  return caps && Number(temp?.[1] ?? 1) === 1 ? [{ n: 1, episodios: Math.min(Number(caps[1]), 500) }] : [];
}
function progreso(p) {
  if (!p.serie || !p.caps.size) return null;
  const total = combinar(p).temporadas.reduce((s, t) => s + t.episodios, 0);
  return { vistos: p.caps.size, total };
}
function estadoDe(p) {
  const g = progreso(p);
  if (g && g.total && g.vistos < g.total && !p.vistas.length) return "medias";
  if (g && !g.total && !p.vistas.length) return "medias";
  return g || p.vistas.length ? "si" : "no";
}

async function guardar(pares, texto, deshacer) {
  await mio.poner(pares);
  for (const uid of new Set(pares.map(([k]) => k.split("|")[1]))) if (porUid.has(uid)) calcular(porUid.get(uid));
  aplicar(true);
  if ($("ficha").open) pintarFicha();
  if ($("estadisticas").open) pintarEstadisticas();
  if (texto) avisar(texto, deshacer && intentar(() => guardar(deshacer, "Deshecho.")));
  sincroPronto();
}
const marcar = intentar(async (p, fecha = hoy()) => {
  if (p.vistas.includes(fecha)) return avisar(`Ya estaba marcada el ${fechaEs(fecha)}.`);
  await guardar([[`v|${p.uid}|${fecha}`, 1]], `«${p.titulo}» vista el ${fechaEs(fecha)}.`, [[`v|${p.uid}|${fecha}`, 0]]);
});
const desmarcar = intentar((p, fecha) => guardar([[`v|${p.uid}|${fecha}`, 0]], `Quitada la fecha ${fechaEs(fecha)}.`, [[`v|${p.uid}|${fecha}`, 1]]));

// ---------------------------------------------------------------- lista

function aplicar(mantener = true) {
  const uid = mantener ? visibles[activa]?.uid ?? uidActivo[vista.tipo] : null;
  const clave = ORDENES[vista.orden][1], busca = plano(vista.texto), series = vista.tipo === "series";
  const signo = vista.desc ? -1 : 1, comparar = new Intl.Collator("es", { numeric: true }).compare;
  visibles = todas.filter((p) => p.serie === series &&
    (!vista.genero || partes(p.genero).includes(vista.genero)) &&
    (!vista.decada || (p.anio && Math.floor(p.anio / 10) * 10 === Number(vista.decada))) &&
    (!vista.estado || (vista.estado === "varias" ? p.vistas.length > 1 : estadoDe(p) === vista.estado)) &&
    (!busca || p.busca.includes(busca)))
    .map((p) => [clave(p), sinArticulo(p.titulo), p]).sort(([a, t, p], [b, u, q]) => {
      // Los datos que faltan van siempre al final, en ambos sentidos.
      if (a == null || b == null) return (a == null) - (b == null) || comparar(t, u);
      return (typeof a === "number" ? a - b : comparar(a, b)) * signo || comparar(t, u) || comparar(p.uid, q.uid);
    }).map((x) => x[2]);
  $("mOrden").textContent = ORDENES[vista.orden][0];
  $("mSentido").textContent = vista.desc ? "Descendente" : "Ascendente";
  $("mEstado").textContent = ESTADOS[vista.estado];
  $("mGenero").textContent = vista.genero || "Todos";
  $("mDecada").textContent = vista.decada ? `${vista.decada}-${Number(vista.decada) + 9}` : "Todas";
  for (const b of $("pestanas").children) b.setAttribute("aria-selected", b.dataset.tipo === vista.tipo);
  const i = uid ? visibles.findIndex((p) => p.uid === uid) : -1;
  activa = Math.max(i, 0);
  $("filas").style.height = `${visibles.length * altoFila()}px`;
  if (i < 0) $("lista").scrollTop = 0;
  pintarLista();
  mostrar();
}
const altoFila = () => parseFloat(getComputedStyle(document.documentElement).fontSize) * (estrecha.matches ? 13 : 7.5);

function mover(n) {
  activa = Math.min(Math.max(n, 0), Math.max(visibles.length - 1, 0));
  const l = $("lista"), h = altoFila();
  if (activa * h < l.scrollTop) l.scrollTop = activa * h;
  if ((activa + 1) * h > l.scrollTop + l.clientHeight) l.scrollTop = (activa + 1) * h - l.clientHeight;
  pintarLista();
  mostrar();
}
function etiquetaFila(p) {
  const o = vista.orden, g = progreso(p);
  if (o === "nota") return p.nota != null ? decimal(p.nota) : "";
  if (o === "vista") return fechaEs(p.ultima);
  if (o === "alta") return fechaEs(p.vistas[0]);
  if (o === "duracion") return p.duracion ? `${p.duracion} min` : "";
  if (g && !estrecha.matches) return g.total ? `${g.vistos}/${g.total}` : `${g.vistos} cap.`;
  return p.anio || tmdb.guardada(p)?.anio || "";
}
// Solo se crean las filas visibles: va igual de rápido con 100 títulos que con 10.000.
let cola = 0;
function pintarLista() {
  const l = $("lista"), h = altoFila(), movil = estrecha.matches;
  const desde = Math.max(0, Math.floor(l.scrollTop / h) - 2), hasta = Math.min(visibles.length, desde + Math.ceil(l.clientHeight / h) + 5);
  const filas = [];
  for (let i = desde; i < hasta; i++) {
    const p = visibles[i], f = crear("div", undefined, !movil && i === activa ? "fila activa" : "fila");
    f.setAttribute("role", "option");
    f.setAttribute("aria-selected", i === activa);
    f.style.top = `${i * h}px`;
    if (movil) {
      const img = crear("img"), t = tmdb.guardada(p), g = progreso(p), c = crear("div", undefined, "textoFila");
      img.alt = ""; img.loading = "lazy";
      ponerFoto(img, foto(t?.poster, "w154"));
      const sub = [etiquetaFila(p), partes(p.genero).slice(0, 2).join(", ")].filter(Boolean).join(" · ");
      c.append(crear("span", p.titulo), crear("small", sub), crear("small", g ? `${g.vistos}${g.total ? ` de ${g.total}` : ""} capítulos` : p.ultima ? `✓ ${fechaEs(p.ultima)}${p.vistas.length > 1 ? ` · ${p.vistas.length} veces` : ""}` : "", "visto"));
      f.append(img, c);
    } else f.append(crear("b", { si: "✓", medias: "◐", no: "▪" }[estadoDe(p)]), crear("span", p.titulo), crear("i", etiquetaFila(p)));
    f.onclick = () => { const antes = activa; mover(i); if (movil || antes === i) abrirFicha(); };
    filas.push(f);
  }
  if (!visibles.length) filas.push(crear("p", !todas.length ? (sincronizando ? "Descargando tu catálogo…" : "No hay ningún catálogo. Guarda catalogo.xml en la carpeta de la aplicación, en Dropbox.") : "No hay títulos con esos filtros.", "vacia"));
  $("filas").replaceChildren(...filas);
  $("estado").textContent = movil ? `${visibles.length} títulos` : `${vista.estado ? `${ESTADOS[vista.estado]}  ·  ` : ""}Ordenar por: ${ORDENES[vista.orden][0]}  ·  ${visibles.length ? activa + 1 : 0} / ${visibles.length}`;
  clearTimeout(cola);
  if (movil && tmdb.clave() && navigator.onLine) cola = setTimeout(() => adelantar(visibles.slice(desde, hasta)), 350);
}
// Pide los carteles de lo que se ve, de tres en tres, y se detiene si se sigue desplazando.
let tanda = 0;
async function adelantar(lista) {
  const mia = ++tanda, faltan = lista.filter((p) => !tmdb.vigente(p));
  if (!faltan.length) return;
  await Promise.all([0, 1, 2].map(async () => {
    while (faltan.length && mia === tanda) await tmdb.ficha(faltan.shift());
  })).catch(() => {});
  if (mia === tanda) requestAnimationFrame(pintarLista);
}

// ---------------------------------------------------------------- panel de escritorio y fondo

let temporizador = 0;
// Cambia una imagen con un fundido, sin parpadeos al recorrer la lista deprisa.
function fundir(caja, url) {
  if ((caja.dataset.url ?? "") === url) return;
  caja.dataset.url = url;
  const quitar = (nueva) => { for (const i of caja.querySelectorAll("img")) if (i !== nueva) { i.classList.remove("visible"); setTimeout(() => i.remove(), 350); } };
  if (!url) return quitar();
  const img = crear("img");
  img.alt = "";
  img.onload = () => {
    if (caja.dataset.url !== url) return;
    caja.append(img);
    img.getBoundingClientRect(); // arranca la transición desde transparente
    img.classList.add("visible");
    quitar(img);
  };
  img.onerror = () => { if (caja.dataset.url === url) quitar(); };
  img.src = url;
}
const enHoras = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`);
// Franja inferior de Kodi: estreno, duración y lo que tu catálogo sepa del archivo.
function banderas(p) {
  const b = [...(p.archivo ? banderasDeArchivo(p.archivo) : [p.duracion && enHoras(p.duracion), p.resolucion, p.video, p.audio, p.soporte]), p.lugar].filter(Boolean).map((t) => crear("span", t));
  const f = FECHA.test(p.estreno || "") ? fechaEs(p.estreno) : p.anio;
  if (f) { const c = crear("em"); c.append(icono("calendario"), crear("span", f)); b.unshift(c); }
  return b;
}
function pintarPanel() {
  const base = visibles[activa];
  $("panel").hidden = $("hoyPanel").hidden = $("pie").hidden = !base;
  if (!base) return fundir($("listaFondo"), "");
  const p = combinar(base);
  $("hoyPanel").textContent = p.serie ? "✓ Serie vista hoy" : "✓ Vista hoy";
  $("sinopsis").textContent = p.sinopsis || "Sin sinopsis.";
  $("sinopsis").scrollTop = 0;
  $("sinFondo").textContent = p.titulo;
  $("pie").replaceChildren(...banderas(p));
  fundir($("fanart"), foto(p.fondo, "w1280"));
  fundir($("listaFondo"), foto(p.poster, "w500"));
}
function lineaDatos(p) {
  const d = p.nota != null ? [crear("span", decimal(p.nota), "nota")] : [];
  for (const t of [p.anio, p.duracion && enHoras(p.duracion), partes(p.genero).slice(0, 3).join(" / "), partes(p.director).slice(0, 2).join(", ")]) if (t) d.push(crear("span", t));
  return d;
}
function mostrar() {
  const p = visibles[activa];
  uidActivo[vista.tipo] = p?.uid ?? uidActivo[vista.tipo];
  clearTimeout(temporizador);
  if (estrecha.matches) return;
  pintarPanel();
  if (!p || !tmdb.clave() || tmdb.vigente(p)) return;
  // Espera breve: al recorrer la lista deprisa no se pide cada título.
  temporizador = setTimeout(() => tmdb.ficha(p).then(() => {
    if (visibles[activa] === p) pintarPanel();
    for (const v of [visibles[activa + 1], visibles[activa - 1]]) if (v) tmdb.ficha(v).catch(() => {});
  }).catch((e) => { if (!(e instanceof TypeError)) avisar(legible(e)); }), 220);
}

// ---------------------------------------------------------------- ficha

const TRAZOS = {
  archivo: "M6 3h8l5 5v13H6zM14 3v5h5M12.5 18v-6M10 14.5l2.5-2.5 2.5 2.5",
  visto: "M4 12.5l5.5 5.5L20 6.5", calendario: "M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M8 14h2M14 14h2M8 17h2",
  lista: "M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11", texto: "M4 6h16M4 10h16M4 14h16M4 18h10",
  imagen: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5M15.5 9h.01", persona: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-5 3.5-7 8-7s8 2 8 7",
  premio: "M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3.1 1.2-6.2L3 9.6l6.3-.8z", enlace: "M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9",
  lapiz: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3", cambiar: "M4 8h14l-4-4M20 16H6l4 4", papelera: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
};
function icono(nombre) {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), t = document.createElementNS(ns, "path");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  t.setAttribute("d", TRAZOS[nombre]);
  s.append(t);
  return s;
}
const ficha = { uid: null, temporada: null, capitulos: null, modo: "argumento", pila: [] };
function abrirFicha(uid = visibles[activa]?.uid, pila = []) {
  const p = porUid.get(uid), d = $("ficha");
  if (!p) return;
  Object.assign(ficha, { uid, temporada: null, capitulos: null, modo: "argumento", pila });
  d.classList.remove("soloFondo");
  if (!d.open) d.showModal();
  pintarFicha();
  for (const c of [d.querySelector(".lienzo"), $("fichaTexto"), $("fichaDatos")]) c.scrollTop = 0;
  for (const c of d.querySelectorAll(".tira")) c.scrollLeft = 0;
  d.querySelector(".botonera button").focus({ preventScroll: true, focusVisible: false });
  if (tmdb.clave() && !tmdb.vigente(p)) tmdb.ficha(p).then(() => { if (ficha.uid === uid) { pintarFicha(); pintarLista(); mostrar(); } }).catch((e) => avisar(legible(e)));
}
function volverFicha() { const uid = ficha.pila.at(-1); if (uid) abrirFicha(uid, ficha.pila.slice(0, -1)); else $("ficha").close(); }
function abrirDesdePersona(uid) {
  $("persona").close();
  if (!$("ficha").open) abrirFicha(uid);
  else if (uid !== ficha.uid) abrirFicha(uid, [...ficha.pila, ficha.uid]);
}
function pintarFicha() {
  const base = porUid.get(ficha.uid), d = $("ficha");
  if (!base) return d.close();
  const p = combinar(base), movil = estrecha.matches, foco = document.activeElement?.dataset?.k;
  $("volver").hidden = !ficha.pila.length;
  $("fichaTitulo").replaceChildren(p.titulo, ...(p.anio ? [" (", crear("i", p.anio), ")"] : []));
  $("fichaLema").textContent = p.lema || (plano(p.original) !== plano(p.titulo) ? p.original ?? "" : "");
  fundir($("fichaFondo"), foto(p.fondo, "w1280"));
  $("fichaCartel").firstElementChild.textContent = p.titulo;
  ponerFoto($("fichaCartel").lastElementChild, foto(p.poster, "w500"));
  $("fichaLinea").replaceChildren(...lineaDatos(p));
  $("fichaPie").replaceChildren(...banderas(p));

  // Cinta del reparto: solo se rehace si cambia, para no perder el desplazamiento.
  const tira = d.querySelector(".elenco"), firma = `${p.uid}|${p.elenco.map((a) => a.id ?? a.nombre)}`;
  if (tira.dataset.firma !== firma) {
    tira.dataset.firma = firma;
    tira.replaceChildren(...p.elenco.map((a) => {
      const b = boton(undefined, () => abrirPersona(a), "actor"), t = crear("span", a.nombre);
      b.append(retrato(a), t);
      if (a.papel) t.append(crear("small", a.papel));
      return b;
    }));
    tira.scrollLeft = 0;
  }
  $("zonaElenco").hidden = !p.elenco.length;

  const teja = (k, dibujo, texto, accion, clase = "") => { const b = boton(undefined, accion, `teja ${clase}`); b.dataset.k = k; b.append(icono(dibujo), crear("span", texto)); return b; };
  const modo = (m) => () => { ficha.modo = ficha.modo === m ? "argumento" : m; pintarFicha(); $("fichaTexto").scrollTop = 0; if (movil) $("fichaTexto").scrollIntoView({ block: "start" }); };
  const g = progreso(base), director = partes(p.director)[0];
  d.querySelector(".botonera").replaceChildren(...[
    teja("hoy", "visto", p.serie ? "Serie vista hoy" : "Vista hoy", () => marcar(base), "azul"),
    teja("fecha", "calendario", "Otra fecha", () => pedirFecha((f) => marcar(base, f))),
    teja("editar", "lapiz", "Editar datos", () => abrirEditar(base)),
    p.serie && !movil && teja("capitulos", "lista", g ? `Capítulos ${g.vistos}${g.total ? `/${g.total}` : ""}` : "Capítulos", modo("capitulos"), ficha.modo === "capitulos" ? "puesta" : ""),
    p.fondo && teja("fondo", "imagen", "Ver fondo", () => d.classList.add("soloFondo")),
    director && teja("director", "persona", p.serie ? "Mismo creador" : "Mismo director", () => abrirPersona({ nombre: sinNota(director) })),
    p.comentarios && teja("criticas", "premio", "Críticas", modo("criticas"), ficha.modo === "criticas" ? "puesta" : ""),
    teja("archivo", "archivo", p.archivo ? "Archivo" : "Cargar archivo", () => (p.archivo ? menuArchivo(base) : pedirArchivo(base))),
    p.url && teja("web", "enlace", "FilmAffinity", () => window.open(p.url, "_blank", "noopener,noreferrer")),
    teja("cambiar", "cambiar", p.serie ? "A Películas" : "A Series", () => cambiarDePestana(p)),
    p.nuevo && teja("borrar", "papelera", "Borrar título", () => borrarTitulo(p)),
  ].filter(Boolean));

  $("fichaFechas").replaceChildren(...[...p.vistas].reverse().map((f) => {
    const c = crear("span", `Vista ${fechaEs(f)}`), x = boton("✕", () => desmarcar(base, f));
    x.setAttribute("aria-label", `Quitar la fecha ${fechaEs(f)}`);
    c.append(x);
    return c;
  }));

  const y = $("fichaTexto").scrollTop;
  if (ficha.modo === "criticas" && p.comentarios) $("fichaTexto").replaceChildren(crear("p", p.comentarios, "largo"));
  else if (ficha.modo === "capitulos" && p.serie && !movil) $("fichaTexto").replaceChildren(pintarCapitulos(base, p));
  else $("fichaTexto").replaceChildren(...(p.serie && movil ? [pintarCapitulos(base, p)] : []), crear("p", p.sinopsis || "Sin sinopsis.", "largo"));
  $("fichaTexto").scrollTop = y;

  const acaba = !p.serie && p.duracion ? new Date(Date.now() + p.duracion * 60000).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }) : "";
  $("fichaDatos").replaceChildren(...[["Director", p.director], ["Guion", p.guion], ["Valoración", p.nota != null && `${decimal(p.nota)} (${p.notaDe})`], ["Mi puntuación", p.miNota && decimal(p.miNota)],
    ["Género", p.genero], ["País", p.pais], ["Estudio", p.productora], ["Estreno", FECHA.test(p.estreno || "") && fechaEs(p.estreno)], ["Música", p.musica], ["Título original", p.original],
    ["Dónde", p.lugar], ["Si la pones ahora", acaba && `acaba a las ${acaba}`], ["Añadida", p.nuevo && fechaEs(p.alta)], ...datosArchivo(p.archivo), ["Número", p.numero]].filter((x) => x[1]).map(([n, v]) => {
    const l = crear("p", ` ${v}`);
    l.prepend(crear("b", `${n}:`));
    return l;
  }));
  if (foco) d.querySelector(`[data-k="${foco}"]`)?.focus({ preventScroll: true });
  requestAnimationFrame(flechas);
}
const cambiarDePestana = intentar(async (p) => {
  const antes = mio.valor(`s|${p.uid}`) ?? (p.serie ? "serie" : "pelicula");
  const poner = async (v) => { await mio.poner([[`s|${p.uid}`, v]]); reconstruir(); sincroPronto(); };
  await poner(p.serie ? "pelicula" : "serie");
  avisar(`Ahora está en ${p.serie ? "Películas" : "Series"}.`, intentar(() => poner(antes)));
});
const borrarTitulo = (p) => elegir(`¿Borrar «${p.titulo}»?`, [["si", "Sí, borrar"], ["no", "No, conservar"]], intentar(async (v) => {
  if (v !== "si") return;
  const antes = mio.valor(`n|${p.uid}`);
  const poner = async (x) => { await mio.poner([[`n|${p.uid}`, x]]); reconstruir(); sincroPronto(); };
  $("ficha").close();
  await poner(0);
  avisar("Título borrado.", intentar(() => poner(antes)));
}));

// Flechas de las cintas: solo aparecen si hay más por ese lado.
function flechas() {
  for (const z of document.querySelectorAll(".cinta-h")) {
    const t = z.querySelector(".tira");
    z.querySelector(".izq").hidden = t.scrollLeft < 5;
    z.querySelector(".der").hidden = t.scrollLeft + t.clientWidth > t.scrollWidth - 5;
  }
}
for (const z of document.querySelectorAll(".cinta-h")) {
  const t = z.querySelector(".tira");
  for (const [clase, signo, texto, n] of [["izq", "‹", "Anteriores", -1], ["der", "›", "Siguientes", 1]]) {
    const b = boton(signo, () => t.scrollBy({ left: n * t.clientWidth * 0.8, behavior: "smooth" }), clase);
    b.setAttribute("aria-label", texto); b.tabIndex = -1; b.hidden = true;
    z.append(b);
  }
  t.addEventListener("scroll", flechas, { passive: true });
}

// ---------------------------------------------------------------- personas

const normal = (n) => plano(sinNota(n || "")).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
let indicePersonas = null;
// Quién sale en qué, con el reparto de tu catálogo y el que ya se haya bajado de TheMovieDB.
function personas() {
  if (indicePersonas) return indicePersonas;
  indicePersonas = { nombres: new Map(), titulos: new Map() };
  const sumar = (m, k, v) => { if (k) (m.get(k) ?? m.set(k, []).get(k)).push(v); };
  for (const p of todas) {
    for (const n of partes(p.reparto)) sumar(indicePersonas.nombres, normal(n), { p, papel: "" });
    for (const n of partes(p.director)) sumar(indicePersonas.nombres, normal(n), { p, dirige: true });
    for (const t of new Set([normal(p.titulo), normal(p.original)])) sumar(indicePersonas.titulos, t, p);
  }
  return indicePersonas;
}
function titulosDe(quien, datos) {
  const { nombres, titulos } = personas(), res = new Map();
  const sumar = (p, papel, dirige, poster) => {
    const x = res.get(p.uid) ?? { p, papel: "", dirige: false, actua: false, poster: null };
    x.papel ||= papel || ""; x.poster ||= poster; x[dirige ? "dirige" : "actua"] = true;
    res.set(p.uid, x);
  };
  for (const n of new Set([normal(quien.nombre), normal(datos?.nombre)])) for (const x of nombres.get(n) ?? []) sumar(x.p, x.papel, x.dirige);
  const id = quien.id ?? datos?.id;
  if (id) for (const p of todas) { const a = tmdb.guardada(p)?.elenco?.find((e) => e.id === id); if (a) sumar(p, a.papel, false); }
  for (const t of datos?.trabajos ?? []) {
    for (const p of new Set([...(titulos.get(normal(t.titulo)) ?? []), ...(titulos.get(normal(t.original)) ?? [])])) {
      const suya = tmdb.guardada(p)?.id ?? p.tmdb;
      if (p.serie === t.serie && (suya ? suya === t.id : p.anio && t.anio && Math.abs(p.anio - t.anio) <= 1)) sumar(p, t.papel, t.dirige, t.poster);
    }
  }
  return [...res.values()].sort((a, b) => (b.p.anio ?? 0) - (a.p.anio ?? 0));
}
function retrato(a) {
  const c = crear("div", undefined, "cara"), img = crear("img");
  img.alt = ""; img.loading = "lazy";
  ponerFoto(img, foto(a.foto, "w342"));
  c.append(crear("span", (a.nombre || "").split(/\s+/).map((x) => x[0]).slice(0, 2).join("")), img);
  return c;
}
const persona = { quien: null, datos: null, bio: false, cargando: false, error: "" };
async function abrirPersona(quien) {
  Object.assign(persona, { quien, datos: null, bio: false, cargando: Boolean(tmdb.clave()), error: tmdb.clave() ? "" : "Para ver sus datos, pon tu clave de TheMovieDB en ☰ > Ajustes." });
  if (!$("persona").open) $("persona").showModal();
  pintarPersona();
  $("persona").querySelector(".contenido").scrollTop = 0;
  if (!tmdb.clave()) return;
  try {
    const d = await tmdb.persona(quien);
    if (persona.quien !== quien) return;
    persona.datos = d;
    if (!d) persona.error = "TheMovieDB no tiene datos de esta persona.";
  } catch (e) { if (persona.quien !== quien) return; persona.error = legible(e); }
  persona.cargando = false;
  pintarPersona();
}
function pintarPersona() {
  const { quien, datos } = persona, caja = $("persona").querySelector(".contenido"), todos = titulosDe(quien, datos), enFicha = $("ficha").open, otros = todos.filter((x) => !enFicha || x.p.uid !== ficha.uid);
  $("personaNombre").textContent = datos?.nombre ?? quien.nombre;
  $("persona").querySelector(".foto").replaceChildren(retrato({ nombre: quien.nombre, foto: datos?.foto ?? quien.foto }));
  $("verDatos").textContent = persona.bio ? "Ver sus títulos" : "Datos y biografía";
  if (persona.bio) {
    if (!datos) return caja.replaceChildren(crear("p", persona.cargando ? "Buscando sus datos…" : persona.error, "suave"));
    const edad = (hasta) => { const [a, m, d] = datos.nace.split("-").map(Number), [x, y, z] = hasta.split("-").map(Number); return x - a - (y < m || (y === m && z < d) ? 1 : 0); };
    const filas = [["Nacimiento", datos.nace && `${fechaEs(datos.nace)}${datos.muere ? "" : ` (${edad(hoy())} años)`}`], ["Lugar", datos.lugar], ["Fallecimiento", datos.muere && `${fechaEs(datos.muere)}${datos.nace ? ` (${edad(datos.muere)} años)` : ""}`]];
    const web = crear("a", "Ver en TheMovieDB");
    web.href = `https://www.themoviedb.org/person/${Number(datos.id)}?language=es-ES`; web.target = "_blank"; web.rel = "noopener noreferrer";
    return caja.replaceChildren(...filas.filter((x) => x[1]).map(([n, v]) => { const l = crear("p", ` ${v}`, "dato"); l.prepend(crear("b", `${n}:`)); return l; }),
      ...(datos.enIngles ? [crear("p", "Biografía disponible solo en inglés:", "suave")] : []), crear("p", datos.bio || "Sin biografía.", "largo"), web);
  }
  const rejilla = crear("div", undefined, "rejilla");
  for (const x of otros) {
    const b = boton(undefined, () => abrirDesdePersona(x.p.uid), "titulo"), img = crear("img"), c = crear("div", undefined, "mini"), papel = [x.papel, x.dirige && (x.p.serie ? "Creación" : "Dirección")].filter(Boolean).join(" · ");
    img.alt = ""; img.loading = "lazy";
    ponerFoto(img, foto(tmdb.guardada(x.p)?.poster ?? x.poster, "w342"));
    c.append(crear("span", x.p.titulo), img);
    b.append(c, crear("span", x.p.titulo), crear("small", [x.p.anio, x.p.serie && "Serie", estadoDe(x.p) === "si" && "✓"].filter(Boolean).join(" · ")), ...(papel ? [crear("small", papel)] : []));
    rejilla.append(b);
  }
  caja.replaceChildren(crear("p", otros.length ? `${otros.length} ${otros.length === 1 ? "título" : "títulos"}${enFicha ? " más" : ""} en tu Filmoteca${persona.cargando ? "…" : ""}` : persona.cargando ? "Buscando en tu Filmoteca…" : "No hay otros títulos suyos en tu Filmoteca.", "suave"), rejilla);
}
$("verDatos").onclick = () => { persona.bio = !persona.bio; pintarPersona(); $("persona").querySelector(".contenido").scrollTop = 0; };
$("volver").onclick = volverFicha;
$("ficha").addEventListener("click", (e) => { if ($("ficha").classList.contains("soloFondo") && !e.target.closest(".teja")) $("ficha").classList.remove("soloFondo"); });
$("ficha").addEventListener("cancel", (e) => { if (e.target === $("ficha") && $("ficha").classList.contains("soloFondo")) { e.preventDefault(); $("ficha").classList.remove("soloFondo"); } });

function pintarCapitulos(base, p) {
  const caja = crear("section", undefined, "capitulos"), g = progreso(base);
  caja.append(crear("h3", `Capítulos${g ? `: ${g.vistos}${g.total ? ` de ${g.total}` : ""} vistos` : ""}`));
  // También las temporadas ya marcadas que TheMovieDB no tenga.
  const mapa = new Map(p.temporadas.map((t) => [t.n, t.episodios]));
  for (const k of p.caps.keys()) { const [t, e] = k.split("|").map(Number); mapa.set(t, Math.max(mapa.get(t) ?? 0, e)); }
  const temporadas = [...mapa].sort((a, b) => a[0] - b[0]);
  if (!temporadas.length) {
    caja.append(crear("p", !tmdb.clave() ? "Para ver los capítulos, pon tu clave de TheMovieDB en ☰ > Ajustes." : p.id ? "TheMovieDB no tiene capítulos de esta serie. Si no es la correcta, usa «Editar datos»." : tmdb.vigente(base) ? "TheMovieDB no la ha identificado. Usa «Editar datos»." : "Buscando los capítulos…", "suave"));
    return caja;
  }
  const vistosDe = (n, total) => { let v = 0; for (let e = 1; e <= total; e++) v += p.caps.has(`${n}|${e}`); return v; };
  if (!mapa.has(ficha.temporada)) ficha.temporada = (temporadas.find(([n, t]) => vistosDe(n, t) < t) ?? temporadas[0])[0];
  const n = ficha.temporada, total = mapa.get(n), chips = crear("div", undefined, "chips");
  if (temporadas.length > 1) for (const [t, c] of temporadas) {
    const b = boton(`T${t} · ${vistosDe(t, c)}/${c}`, () => { ficha.temporada = t; pintarFicha(); });
    b.setAttribute("aria-pressed", t === n);
    chips.append(b);
  }
  const info = p.id ? tmdb.fichas.get(`${p.id}/${n}`)?.lista : null;
  if (p.id && !info && tmdb.clave() && ficha.capitulos !== `${p.id}/${n}`) {
    ficha.capitulos = `${p.id}/${n}`;
    tmdb.capitulos(p.id, n).then(() => { if (ficha.uid === p.uid && ficha.temporada === n) pintarFicha(); }).catch((e) => avisar(legible(e)));
  }
  const numeros = info?.length ? info.map((e) => e.n) : Array.from({ length: total }, (_, i) => i + 1);
  const faltan = numeros.filter((e) => !p.caps.has(`${n}|${e}`));
  const lista = crear("div", undefined, "eps");
  for (const e of numeros) {
    const k = `${n}|${e}`, fechas = p.caps.get(k), dato = info?.find((x) => x.n === e);
    const b = boton(undefined, () => (fechas ? menuCapitulo(base, n, e, fechas) : marcarCaps(base, n, [e], hoy())), fechas ? "ep visto" : "ep");
    b.append(crear("b", fechas ? "✓" : ""), crear("span", `${e}. ${dato?.nombre || `Capítulo ${e}`}`), crear("i", fechas ? `${fechaEs(fechas.at(-1))}${fechas.length > 1 ? ` ×${fechas.length}` : ""}` : dato?.fecha > hoy() ? `Estreno ${fechaEs(dato.fecha)}` : ""));
    b.setAttribute("aria-pressed", Boolean(fechas));
    lista.append(b);
  }
  caja.append(chips, lista);
  if (faltan.length > 1) caja.append(boton(`Marcar los ${faltan.length} que faltan${temporadas.length > 1 ? ` de la temporada ${n}` : ""}…`, () =>
    elegir("¿Qué día los viste?", [["hoy", "Hoy"], ["otra", "Otra fecha…"]], (v) => (v === "hoy" ? marcarCaps(base, n, faltan, hoy()) : pedirFecha((f) => marcarCaps(base, n, faltan, f)))), "todos"));
  return caja;
}
const marcarCaps = intentar((p, t, lista, fecha) => {
  const k = lista.filter((e) => !p.caps.get(`${t}|${e}`)?.includes(fecha)).map((e) => `e|${p.uid}|${t}|${e}|${fecha}`);
  if (!k.length) return avisar(`Ya estaba marcado el ${fechaEs(fecha)}.`);
  return guardar(k.map((x) => [x, 1]), k.length > 1 ? `${k.length} capítulos marcados el ${fechaEs(fecha)}.` : `Capítulo ${lista[0]} visto el ${fechaEs(fecha)}.`, k.map((x) => [x, 0]));
});
function menuCapitulo(p, t, e, fechas) {
  elegir(`Temporada ${t}, capítulo ${e}`, [["hoy", "Lo he vuelto a ver hoy"], ["otra", "Añadir otra fecha…"], ...fechas.map((f) => [f, `Quitar ${fechaEs(f)}`])], (v) => {
    if (v === "hoy") return marcarCaps(p, t, [e], hoy());
    if (v === "otra") return pedirFecha((f) => marcarCaps(p, t, [e], f));
    const k = `e|${p.uid}|${t}|${e}|${v}`;
    intentar(() => guardar([[k, 0]], `Quitada la fecha ${fechaEs(v)}.`, [[k, 1]]))();
  });
}

// ---------------------------------------------------------------- diálogos

function elegir(titulo, opciones, alElegir) {
  const d = $("elegir");
  d.querySelector("h2").textContent = titulo;
  d.querySelector(".opciones").replaceChildren(...opciones.map(([valor, texto]) => boton(texto, () => { d.close(); alElegir(valor); })));
  d.showModal();
}
function pedirFecha(alElegir) {
  const d = $("pedirFecha"), i = d.querySelector("input");
  i.max = i.value = hoy();
  i.min = "1900-01-01";
  d.querySelector("form").onsubmit = (e) => { e.preventDefault(); d.close(); if (FECHA.test(i.value)) alElegir(i.value); };
  d.showModal();
}
function buscarEnTmdb(titulo, texto, serie, alElegir) {
  if (!tmdb.clave()) { abrirAjustes(); return avisar("Primero pon tu clave de TheMovieDB."); }
  const d = $("buscador"), entrada = d.querySelector("input"), caja = d.querySelector(".opciones");
  d.querySelector("h2").textContent = titulo;
  entrada.value = texto;
  caja.replaceChildren();
  const buscar = async () => {
    if (!entrada.value.trim()) return;
    caja.replaceChildren(crear("p", "Buscando…"));
    try {
      const r = await tmdb.buscar(entrada.value.trim(), serie);
      caja.replaceChildren(...(r.length ? r.map((x) => {
        const b = boton(undefined, () => { d.close(); alElegir(x); }, "resultado"), img = crear("img");
        img.alt = ""; ponerFoto(img, foto(x.poster, "w92"));
        b.append(img, crear("span", `${x.titulo}${x.anio ? ` (${x.anio})` : ""}${x.original !== x.titulo ? ` · ${x.original}` : ""}`));
        return b;
      }) : [crear("p", "Sin resultados.")]));
    } catch (e) { caja.replaceChildren(crear("p", legible(e))); }
  };
  d.querySelector("form").onsubmit = (e) => { e.preventDefault(); buscar(); };
  d.showModal();
  entrada.focus();
  if (texto) buscar();
}
function abrirEditar(p) {
  const d = $("editar"), form = d.querySelector("form"), f = tmdb.guardada(p), antes = mio.valor(`d|${p.uid}`) || 0;
  const rellenar = (o) => { for (const c of CAMPOS) if (o[c]) form.elements[c].value = o[c]; };
  form.reset();
  rellenar(p);
  $("copiarTmdb").hidden = !f?.id;
  $("notaEditar").textContent = "Si dejas un campo vacío, vuelve a su dato de partida.";
  $("copiarTmdb").onclick = () => { rellenar(f); $("notaEditar").textContent = "Copiado. Revísalo y pulsa Guardar."; };
  $("otraTmdb").onclick = () => { d.close(); corregir(p); };
  form.onsubmit = intentar(async (e) => {
    e.preventDefault();
    const nuevo = {};
    for (const c of CAMPOS) {
      const t = form.elements[c].value.trim().slice(0, 500), numero = c === "anio" || c === "duracion";
      if (!t) continue;
      if (numero && (!/^\d{1,4}$/.test(t) || (c === "anio" && (t < 1870 || t > 2100)))) { $("notaEditar").textContent = c === "anio" ? "El año no es válido." : "La duración debe ser un número de minutos."; form.elements[c].focus(); return; }
      if (t !== String(p.auto[c] ?? "")) nuevo[c] = numero ? Number(t) : t; // solo se guarda lo que cambia
    }
    d.close();
    const poner = async (v) => {
      await mio.poner([[`d|${p.uid}`, v]]);
      reconstruir(); sincroPronto();
      const q = porUid.get(p.uid);
      if (q && !tmdb.guardada(q)?.id && tmdb.clave()) { tmdb.fichas.delete(p.uid); tmdb.ficha(q).then(() => { if (ficha.uid === p.uid && $("ficha").open) pintarFicha(); }).catch(() => {}); } // no se había identificado: se reintenta
    };
    await poner(Object.keys(nuevo).length ? nuevo : 0);
    avisar("Datos guardados.", intentar(() => poner(antes)));
  });
  d.showModal();
}
const corregir = (p) => buscarEnTmdb("Elige el título correcto", p.original || p.titulo, p.serie, intentar(async (x) => {
  await mio.poner([[`t|${p.uid}`, x.id]]);
  sincroPronto();
  await tmdb.ficha(p);
  completar(p);
  aplicar();
  ficha.temporada = ficha.capitulos = null;
  pintarFicha(); pintarLista(); mostrar();
  avisar("Corregido.");
}));
function anadir(texto = vista.texto, serie = vista.tipo === "series", alTener) {
  buscarEnTmdb(serie ? "Añadir serie" : "Añadir película", texto, serie, intentar(async (x) => {
    const uid = `${serie ? "s" : "p"}${x.id}`;
    const ya = porUid.get(uid) ?? todas.find((p) => p.serie === serie && (tmdb.guardada(p)?.id === x.id ||
      (x.anio && p.anio && Math.abs(p.anio - x.anio) <= 1 && [p.titulo, p.original].some((t) => plano(t) === plano(x.titulo) || plano(t) === plano(x.original)))));
    if (!ya) {
      await mio.poner([[`n|${uid}`, { titulo: x.titulo, original: x.original, anio: x.anio, serie, tmdb: x.id, alta: hoy() }]]);
      quitarFiltros(); reconstruir(); sincroPronto();
    }
    if (serie !== (vista.tipo === "series")) cambiarTipo(serie ? "series" : "peliculas");
    abrirFicha(ya?.uid ?? uid);
    if (alTener) return alTener(porUid.get(ya?.uid ?? uid));
    avisar(ya ? "Ya la tenías en el catálogo." : "Añadida. Marca cuándo la has visto.");
  }));
}
// ---------------------------------------------------------------- archivos de vídeo

const datosArchivo = (a) => (!a ? [] : [["Archivo", a.nombre], ["Tamaño", enTamano(a.tam)], ["Imagen", a.ancho && `${a.ancho} × ${a.alto}`],
  ["Audio", (a.audio ?? []).map((x) => [idioma(x.i), x.c, x.ch].filter(Boolean).join(" ")).join(", ")], ["Subtítulos", [...new Set((a.subs ?? []).map(idioma).filter(Boolean))].join(", ")]]);
let destinoArchivo = null;
function pedirArchivo(p = null) { destinoArchivo = p; $("archivos").multiple = !p; $("archivos").value = ""; $("archivos").click(); }
$("archivos").onchange = () => { const l = [...$("archivos").files]; if (l.length) cargarArchivos(l, destinoArchivo); };
function menuArchivo(p) {
  const antes = mio.valor(`f|${p.uid}`);
  elegir("Archivo de vídeo", [["cambiar", "Cargar otro archivo"], ["quitar", "Quitar los datos del archivo"]], (v) => (v === "cambiar" ? pedirArchivo(p)
    : intentar(() => guardar([[`f|${p.uid}`, 0]], "Datos del archivo quitados. El vídeo no se toca.", [[`f|${p.uid}`, antes]]))()));
}
async function asignarArchivo(p, a) {
  const k = `f|${p.uid}`;
  await guardar([[k, a]], `${a.parcial ? "Formato no legible: datos sacados del nombre" : "Datos del archivo guardados"} en «${p.titulo}».`, [[k, mio.valor(k) ?? 0]]);
}
// Títulos del catálogo que más se parecen al nombre del archivo.
function candidatos({ titulo, anio, serie }) {
  return todas.map((p) => {
    const s = Math.max(parecido(titulo, p.titulo), parecido(titulo, p.original)), d = anio && p.anio ? Math.abs(anio - p.anio) : null;
    return { p, s: s + (d === null ? 0 : d <= 1 ? 0.15 : -0.25) + (serie === p.serie ? 0.05 : 0) };
  }).filter((x) => x.s > 0.5).sort((a, b) => b.s - a.s).slice(0, 6).map((x) => x.p);
}
const cargarArchivos = intentar(async (lista, destino) => {
  for (const [i, f] of lista.entries()) {
    avisar(`Leyendo ${f.name}…`);
    const a = await leerArchivo(f);
    if (destino) { await asignarArchivo(destino, a); return; }
    $("aviso").hidden = true;
    const t = tituloDeArchivo(f.name), d = $("elegir");
    await new Promise((fin) => {
      let sigue = false;
      const acabar = (r) => Promise.resolve(r).then(fin, (e) => { avisar(legible(e)); fin(); });
      elegir(`${lista.length > 1 ? `${i + 1} de ${lista.length}. ` : ""}¿A qué título corresponde «${f.name}»?`,
        [...candidatos(t).map((p) => [p.uid, `${p.titulo}${p.anio ? ` (${p.anio})` : ""}${p.serie ? " · Serie" : ""}`]), ["nuevo", `+ Añadir «${t.titulo}» como título nuevo`], ["", "Saltar este archivo"]], (v) => {
          sigue = true;
          if (!v) return fin();
          if (v !== "nuevo") return acabar(asignarArchivo(porUid.get(v), a).then(() => { if (lista.length === 1) abrirFicha(v); }));
          let elegido = false;
          anadir(t.titulo, t.serie, (p) => { elegido = true; return acabar(asignarArchivo(p, a)); });
          if (!$("buscador").open) return fin();
          $("buscador").addEventListener("close", () => setTimeout(() => { if (!elegido) fin(); }, 1500), { once: true });
        });
      d.addEventListener("close", () => { if (!sigue) fin(); }, { once: true });
    });
  }
});
// Arrastrar y soltar: sobre una ficha abierta, a ese título; en la lista, se propone a cuál.
const traeArchivos = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files") && !$("app").hidden;
let sobre = 0;
document.addEventListener("dragover", (e) => {
  if (!traeArchivos(e)) return;
  e.preventDefault(); // sin esto, el navegador abriría el vídeo y saldría de Filmoteca
  e.dataTransfer.dropEffect = "copy";
  const s = $("soltar");
  if (s.hidden) {
    ([...document.querySelectorAll("dialog[open]")].pop() ?? document.body).append(s);
    s.firstElementChild.textContent = $("ficha").open ? `Suelta el vídeo para guardar sus datos en «${porUid.get(ficha.uid)?.titulo}»` : "Suelta aquí los vídeos para leer sus datos";
    s.hidden = false;
  }
  clearTimeout(sobre);
  sobre = setTimeout(() => { s.hidden = true; }, 300);
});
document.addEventListener("drop", (e) => {
  if (!traeArchivos(e)) return;
  e.preventDefault();
  $("soltar").hidden = true;
  if (["elegir", "buscador", "pedirFecha", "ajustes", "revisar", "editar"].some((d) => $(d).open)) return avisar("Cierra antes esta ventana.");
  const l = [...e.dataTransfer.files];
  if (l.length) cargarArchivos($("ficha").open ? l.slice(0, 1) : l, $("ficha").open ? porUid.get(ficha.uid) : null);
});

function abrirAjustes() {
  $("tmdb").value = tmdb.clave();
  $("avisoTmdb").textContent = "Se guarda solo en este dispositivo.";
  $("infoDatos").textContent = `${todas.filter((p) => !p.serie).length} películas y ${todas.filter((p) => p.serie).length} series. ${mio.pendiente ? "Hay cambios pendientes de subir a Dropbox." : "Todo guardado en Dropbox."}`;
  $("ajustes").showModal();
}
$("guardarTmdb").onclick = async () => {
  const c = $("tmdb").value.trim();
  if (!c) { ajuste.borrar("tmdb"); $("avisoTmdb").textContent = "Clave borrada."; return; }
  $("avisoTmdb").textContent = "Comprobando…";
  try {
    if (!/^[\w.-]{20,1000}$/.test(c)) throw new ErrorFilmoteca("Eso no parece una clave de TheMovieDB.");
    await tmdb.pedir("configuration", {}, c);
    ajuste.poner("tmdb", c);
    corregirApuntados();
    $("avisoTmdb").textContent = "✓ TheMovieDB acepta la clave.";
    pintarLista(); mostrar();
  } catch (e) { $("avisoTmdb").textContent = legible(e); }
};
// Propone los visionados anotados en los comentarios; no se añade nada sin tu visto bueno.
$("buscarFechas").onclick = () => {
  const d = $("revisar"), hallados = [];
  for (const p of todas) for (const { fecha, linea } of fechasDeTexto(p.comentarios)) {
    if (!p.vistas.includes(fecha) && !mio.registros.has(`v|${p.uid}|${fecha}`)) hallados.push({ p, fecha, linea });
  }
  hallados.sort((a, b) => a.linea.length - b.linea.length);
  d.querySelector(".explica").textContent = hallados.length ? `He encontrado ${hallados.length}. Las líneas largas suelen ser críticas y salen sin marcar: revísalas.` : "No hay fechas completas nuevas en los comentarios.";
  d.querySelector(".opciones").replaceChildren(...hallados.map((h) => {
    const l = crear("label"), c = crear("input"), s = crear("span", `${h.p.titulo} · ${fechaEs(h.fecha)}`);
    c.type = "checkbox"; c.checked = h.linea.length <= 80; h.casilla = c;
    s.append(crear("small", h.linea.length > 200 ? `${h.linea.slice(0, 200)}…` : h.linea));
    l.append(c, s);
    return l;
  }));
  const b = d.querySelector(".pie button");
  b.hidden = !hallados.length;
  b.onclick = intentar(async () => {
    const k = hallados.filter((h) => h.casilla.checked).map((h) => `v|${h.p.uid}|${h.fecha}`);
    if (!k.length) return avisar("No hay ninguna marcada.");
    d.close();
    await guardar(k.map((x) => [x, 1]), `${k.length} ${k.length === 1 ? "visionado añadido" : "visionados añadidos"}.`, k.map((x) => [x, 0]));
  });
  d.showModal();
};
$("desconectar").onclick = () => elegir(mio.pendiente ? "Hay cambios sin subir que se perderán. ¿Desconectar?" : "¿Desconectar este dispositivo? Tu Dropbox no se toca.", [["no", "No"], ["si", "Sí, desconectar"]], async (v) => {
  if (v !== "si") return;
  try { await dropbox.desconectar(); } catch { /* sin red: el permiso local ya se ha borrado */ }
  ajuste.borrar("tmdb");
  await Promise.allSettled([local.vaciar("general"), local.vaciar("tmdb")]);
  location.reload();
});

// ---------------------------------------------------------------- menú y teclado

function abrirMenu(si) {
  $("menu").classList.toggle("abierto", si);
  $("menu").inert = !si;
  $("sombra").hidden = !si;
  (si ? $("menu").querySelector("button") : $("lista")).focus();
}
function quitarFiltros() { vista.genero = vista.decada = vista.estado = vista.texto = $("buscar").value = ""; $("cajaBuscar").hidden = true; }
function cambiarTipo(t) {
  if (t === vista.tipo) return;
  vista.tipo = t; vista.genero = "";
  if (t === "peliculas" && vista.estado === "medias") vista.estado = "";
  visibles = []; recordar(); aplicar();
  mover(activa);
}
let instalador = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); instalador = e; $("instalar").hidden = false; });
const delTipo = () => todas.filter((p) => p.serie === (vista.tipo === "series"));
const filtrar = (campo) => (v) => { vista[campo] = v; aplicar(false); };
const ACCIONES = {
  orden: () => elegir("Ordenar por", Object.entries(ORDENES).map(([k, v]) => [k, v[0]]), (v) => { vista.orden = v; vista.desc = v !== "titulo"; recordar(); aplicar(false); }),
  sentido: () => { vista.desc = !vista.desc; recordar(); aplicar(false); },
  estado: () => elegir("Visionado", Object.entries(ESTADOS).filter(([k]) => k !== "medias" || vista.tipo === "series"), filtrar("estado")),
  genero: () => elegir("Género", [["", "Todos"], ...[...new Set(delTipo().flatMap((p) => partes(p.genero)))].sort((a, b) => a.localeCompare(b, "es")).map((x) => [x, x])], filtrar("genero")),
  decada: () => elegir("Década", [["", "Todas"], ...[...new Set(delTipo().filter((p) => p.anio).map((p) => Math.floor(p.anio / 10) * 10))].sort((a, b) => b - a).map((x) => [String(x), `${x}-${x + 9}`])], filtrar("decada")),
  limpiar: () => { quitarFiltros(); aplicar(); },
  anadir: () => anadir(), ajustes: abrirAjustes, archivos: () => pedirArchivo(), estadisticas: () => abrirEstadisticas(),
  pantalla: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => avisar("Usa F11.")),
  instalar: async () => { await instalador?.prompt(); instalador = null; $("instalar").hidden = true; },
};
$("menu").addEventListener("click", (e) => { const b = e.target.closest("[data-accion]"); if (b) { abrirMenu(false); ACCIONES[b.dataset.accion](); } });
$("botonMenu").onclick = () => abrirMenu(true);
$("sombra").onclick = () => abrirMenu(false);
$("pestanas").onclick = (e) => { const b = e.target.closest("[data-tipo]"); if (b) cambiarTipo(b.dataset.tipo); };
function abrirBusqueda(inicial) {
  $("cajaBuscar").hidden = false;
  if (inicial !== undefined) { $("buscar").value = inicial; $("buscar").oninput(); }
  $("buscar").focus();
}
function cerrarBusqueda() { $("buscar").value = vista.texto = ""; $("cajaBuscar").hidden = true; aplicar(); mover(activa); $("lista").focus(); }
$("buscar").oninput = () => { vista.texto = $("buscar").value; aplicar(); };
$("botonBuscar").onclick = () => ($("cajaBuscar").hidden ? abrirBusqueda() : cerrarBusqueda());
$("cerrarBuscar").onclick = cerrarBusqueda;
$("sincro").onclick = () => sincro(true);
$("hoyPanel").onclick = () => { if (visibles[activa]) marcar(visibles[activa]); };
$("fanart").onclick = () => abrirFicha();
$("opciones").onclick = () => abrirMenu(true);
let cuadro = 0;
$("lista").addEventListener("scroll", () => { cancelAnimationFrame(cuadro); cuadro = requestAnimationFrame(pintarLista); }, { passive: true });
document.addEventListener("error", (e) => { if (e.target.tagName === "IMG") e.target.removeAttribute("src"); }, true);
for (const d of document.querySelectorAll("dialog")) {
  d.addEventListener("click", (e) => { if ((e.target === d && d.id !== "ficha") || e.target.closest("[data-cerrar]")) d.close(); });
  d.addEventListener("close", () => { for (const x of ["aviso", "soltar"]) if (d.contains($(x))) document.body.append($(x)); if (!document.querySelector("dialog[open]")) $("lista").focus(); });
}
function saltarFoco(caja, paso) {
  const b = [...caja.querySelectorAll("button:not([hidden])")];
  if (b.length) b[(b.indexOf(document.activeElement) + paso + b.length) % b.length].focus();
}
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || $("app").hidden) return;
  const paso = { ArrowDown: 1, ArrowUp: -1 }[e.key], dialogo = [...document.querySelectorAll("dialog[open]")].pop();
  if (dialogo) {
    const caja = dialogo.querySelector(".opciones:not(.relleno)");
    if (paso && caja) { e.preventDefault(); saltarFoco(caja, paso); }
    const lado = { ArrowRight: 1, ArrowLeft: -1 }[e.key], tira = e.target.closest(".tira, .rejilla");
    if (lado && tira) { e.preventDefault(); saltarFoco(tira, lado); }
    if (dialogo.id === "ficha") {
      if (e.key === "Backspace") { e.preventDefault(); volverFicha(); }
      if (paso && e.target.closest(".tira")) { e.preventDefault(); dialogo.querySelector(paso > 0 ? ".botonera button" : ".elenco button")?.focus(); }
      else if (paso && e.target.closest(".capitulos")) { e.preventDefault(); saltarFoco($("fichaTexto"), paso); }
    }
    return;
  }
  if ($("menu").classList.contains("abierto")) {
    if (paso) { e.preventDefault(); saltarFoco($("menu"), paso); }
    if (["Escape", "ArrowRight", "Backspace"].includes(e.key)) { e.preventDefault(); abrirMenu(false); }
    return;
  }
  const escribiendo = e.target === $("buscar"), pagina = Math.max(1, Math.floor($("lista").clientHeight / altoFila()));
  if (!escribiendo && e.target.closest("button") && ["Enter", " "].includes(e.key)) return;
  const destino = {
    ArrowDown: () => mover(activa + 1 >= visibles.length && !e.repeat ? 0 : activa + 1),
    ArrowUp: () => mover(activa === 0 && !e.repeat ? visibles.length - 1 : activa - 1),
    PageDown: () => mover(activa + pagina), PageUp: () => mover(activa - pagina), Enter: () => abrirFicha(),
    Escape: () => { if (!$("cajaBuscar").hidden) cerrarBusqueda(); },
    ...(escribiendo ? {} : { Home: () => mover(0), End: () => mover(visibles.length - 1), ArrowLeft: () => abrirMenu(true), ArrowRight: () => cambiarTipo(vista.tipo === "series" ? "peliculas" : "series") }),
  }[e.key];
  if (destino) { e.preventDefault(); destino(); }
  else if (!escribiendo && /^[\p{L}\p{N}]$/u.test(e.key)) { e.preventDefault(); abrirBusqueda($("buscar").value + e.key); }
});
const reloj = () => { $("hora").textContent = new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }); };
const ajustarTamano = () => { if (!$("app").hidden) { aplicar(); mover(activa); if ($("ficha").open) pintarFicha(); } };
addEventListener("resize", () => { clearTimeout(ajustarTamano.t); ajustarTamano.t = setTimeout(ajustarTamano, 120); });
addEventListener("online", () => sincro());
addEventListener("offline", () => pintarSincro());
let ultimaVez = Date.now();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (mio.pendiente) sincro(); ultimaVez = Date.now(); } else if (Date.now() - ultimaVez > 15000 || mio.pendiente) sincro();
});

$("abrirEst").onclick = () => abrirEstadisticas();
$("estAmbito").onclick = (e) => { const v = e.target.dataset.v; if (v) { est.ambito = v; est.ver = 25; pintarEstadisticas(); } };
$("estAnio").onchange = () => irA($("estAnio").value, $("estAnio").value ? est.mes : "");
$("estMes").onchange = () => irA(est.anio, $("estMes").value);

// ---------------------------------------------------------------- arranque

$("direccion").textContent = DIRECCION;
$("clave").value = ajuste.leer("clave") ?? "";
$("conectar").onclick = async () => { try { await dropbox.conectar($("clave").value.trim()); } catch (e) { $("avisoConexion").textContent = legible(e); } };
(async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.error(e));
  try { await dropbox.volver(); } catch (e) { $("avisoConexion").textContent = legible(e); }
  if (!dropbox.conectado()) { $("conexion").hidden = false; return; }
  $("app").hidden = false;
  reloj(); setInterval(reloj, 5000);
  navigator.storage?.persist?.().catch(() => {});
  try {
    const [c, f] = await Promise.all([local.leer("general", "catalogo"), local.todo("tmdb"), mio.cargar()]);
    catalogo = c?.titulos ?? [];
    tmdb.fichas = f;
  } catch (e) { console.error(e); avisar("Este navegador no deja guardar datos. ¿Está en modo incógnito?"); }
  sincronizando = !catalogo.length; reconstruir(); sincronizando = false;
  mover(activa);
  $("lista").focus();
  await sincro(true);
  corregirApuntados();
  if (!tmdb.clave()) avisar("Para ver carteles y capítulos, pon tu clave de TheMovieDB en ☰ > Ajustes.");
})();
