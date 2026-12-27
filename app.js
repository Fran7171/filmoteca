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
function reconstruir() {
  const nuevos = [];
  for (const [k, [v]] of mio.registros) {
    if (!k.startsWith("n|") || !v || typeof v !== "object") continue;
    const t = (x) => (typeof x === "string" ? x : "");
    nuevos.push({ uid: k.slice(2), nuevo: true, titulo: t(v.titulo) || "(sin título)", original: t(v.original), anio: Number(v.anio) || null, serie: v.serie === true, tmdb: Number(v.tmdb) || null, alta: FECHA.test(v.alta) ? v.alta : "" });
  }
  porUid.clear();
  todas = [...catalogo, ...nuevos].map((o) => {
    const p = { ...o }, tipo = mio.valor(`s|${p.uid}`);
    if (tipo) p.serie = tipo === "serie";
    p.busca = plano([p.titulo, p.original, p.director, p.reparto].join(" "));
    calcular(p);
    porUid.set(p.uid, p);
    return p;
  });
  aplicar();
  if ($("ficha").open) pintarFicha();
}
// Mandan los datos de tu catálogo; TheMovieDB solo rellena lo que esté vacío.
function combinar(p) {
  const f = tmdb.guardada(p) ?? {}, r = { ...p };
  for (const c of ["original", "sinopsis", "duracion", "genero", "director", "reparto", "anio", "nota"]) if (r[c] == null || r[c] === "") r[c] = f[c];
  r.poster = f.poster; r.fondo = f.fondo; r.id = f.id;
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
const altoFila = () => parseFloat(getComputedStyle(document.documentElement).fontSize) * (estrecha.matches ? 13 : 7);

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
    } else f.append(crear("span", p.titulo), crear("i", etiquetaFila(p)), crear("b", { si: "✓", medias: "◐", no: "" }[estadoDe(p)]));
    f.onclick = () => { const antes = activa; mover(i); if (movil || antes === i) abrirFicha(); };
    filas.push(f);
  }
  if (!visibles.length) filas.push(crear("p", !todas.length ? (sincronizando ? "Descargando tu catálogo…" : "No hay ningún catálogo. Guarda catalogo.xml en la carpeta de la aplicación, en Dropbox.") : "No hay títulos con esos filtros.", "vacia"));
  $("filas").replaceChildren(...filas);
  $("estado").textContent = movil ? `${visibles.length} títulos` : `${ORDENES[vista.orden][0]}  •  ${visibles.length ? activa + 1 : 0} / ${visibles.length}`;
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

let capa = "fondoA", fondoActual = "", temporizador = 0;
function pintarPanel() {
  const base = visibles[activa];
  $("panel").hidden = $("hoyPanel").hidden = $("fichaPanel").hidden = !base;
  $("acaba").textContent = "";
  if (!base) return ponerFondo("");
  const p = combinar(base), g = progreso(base);
  $("hoyPanel").textContent = p.serie ? "✓ Serie vista hoy" : "✓ Vista hoy";
  $("titulo").textContent = p.titulo;
  $("original").textContent = plano(p.original) !== plano(p.titulo) ? p.original : "";
  $("datos").replaceChildren(...lineaDatos(p));
  $("sinopsis").textContent = p.sinopsis || "Sin sinopsis.";
  ponerFoto($("cartel"), foto(p.poster, "w500"));
  $("sinCartel").textContent = p.titulo;
  $("marcas").replaceChildren(...[g && `${g.vistos}${g.total ? ` de ${g.total}` : ""} capítulos`, p.vistas.length && `Vista ${fechaEs(p.vistas.at(-1))}${p.vistas.length > 1 ? ` (${p.vistas.length} veces)` : ""}`, p.lugar].filter(Boolean).map((t) => crear("span", t)));
  if (p.duracion && !p.serie) $("acaba").textContent = `Terminaría a las ${new Date(Date.now() + p.duracion * 60000).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}`;
  ponerFondo(foto(p.fondo, "w1280"));
}
function lineaDatos(p) {
  const d = p.nota != null ? [crear("span", decimal(p.nota), "nota")] : [];
  for (const t of [p.anio, p.duracion && `${p.duracion} min`, partes(p.genero).slice(0, 3).join(" / "), partes(p.director).slice(0, 2).join(", ")]) if (t) d.push(crear("span", t));
  return d;
}
function ponerFondo(url) {
  if (url === fondoActual) return;
  fondoActual = url;
  if (!url) return void ["fondoA", "fondoB"].forEach((i) => $(i).classList.remove("visible"));
  const img = new Image();
  img.onload = () => {
    if (fondoActual !== url) return;
    const nueva = capa === "fondoA" ? "fondoB" : "fondoA";
    $(nueva).style.backgroundImage = `url("${url}")`;
    $(nueva).classList.add("visible");
    $(capa).classList.remove("visible");
    capa = nueva;
  };
  img.src = url;
}
function mostrar() {
  const p = visibles[activa];
  uidActivo[vista.tipo] = p?.uid ?? uidActivo[vista.tipo];
  clearTimeout(temporizador);
  if (estrecha.matches) return ponerFondo("");
  pintarPanel();
  if (!p || !tmdb.clave() || tmdb.vigente(p)) return;
  // Espera breve: al recorrer la lista deprisa no se pide cada título.
  temporizador = setTimeout(() => tmdb.ficha(p).then(() => {
    if (visibles[activa] === p) pintarPanel();
    for (const v of [visibles[activa + 1], visibles[activa - 1]]) if (v) tmdb.ficha(v).catch(() => {});
  }).catch((e) => { if (!(e instanceof TypeError)) avisar(legible(e)); }), 220);
}

// ---------------------------------------------------------------- ficha

const ficha = { uid: null, temporada: null };
function abrirFicha(uid = visibles[activa]?.uid) {
  const p = porUid.get(uid);
  if (!p) return;
  Object.assign(ficha, { uid, temporada: null, capitulos: null });
  if (!$("ficha").open) $("ficha").showModal();
  pintarFicha();
  $("ficha").querySelector(".detalle").scrollTop = $("ficha").querySelector(".cuerpo").scrollTop = 0;
  $("ficha").querySelector(".detalle").focus({ preventScroll: true });
  if (tmdb.clave() && !tmdb.vigente(p)) tmdb.ficha(p).then(() => { if (ficha.uid === uid) { pintarFicha(); pintarLista(); mostrar(); } }).catch((e) => avisar(legible(e)));
}
function pintarFicha() {
  const base = porUid.get(ficha.uid), d = $("ficha");
  if (!base) return d.close();
  const p = combinar(base), detalle = d.querySelector(".detalle"), y = detalle.scrollTop;
  $("fichaTitulo").textContent = p.titulo + (p.anio ? ` (${p.anio})` : "");
  ponerFoto(d.querySelector("img"), foto(p.poster, "w500"));
  const linea = crear("p", undefined, "linea");
  linea.append(...lineaDatos(p));
  const acciones = crear("div", undefined, "acciones");
  acciones.append(boton(p.serie ? "✓ Serie vista hoy" : "✓ Vista hoy", () => marcar(base), "azul"), boton("Otra fecha…", () => pedirFecha((f) => marcar(base, f))));
  const fechas = crear("div", undefined, "fechas");
  for (const f of [...p.vistas].reverse()) {
    const c = crear("span", `Vista ${fechaEs(f)}`), x = boton("✕", () => desmarcar(base, f));
    x.setAttribute("aria-label", `Quitar la fecha ${fechaEs(f)}`);
    c.append(x);
    fechas.append(c);
  }
  const bloques = [linea, acciones, fechas];
  if (p.serie) bloques.push(pintarCapitulos(base, p));
  if (p.sinopsis) bloques.push(crear("p", p.sinopsis, "largo"));
  const dl = crear("dl");
  for (const [n, v] of [["Título original", p.original], ["Director", p.director], ["Guion", p.guion], ["Música", p.musica], ["Género", p.genero], ["País", p.pais],
    ["Reparto", p.reparto], ["Productora", p.productora], ["Dónde", p.lugar], ["Soporte", p.soporte], ["Mi puntuación", p.miNota && decimal(p.miNota)],
    ["Añadida", p.nuevo && fechaEs(p.alta)], ["Número", p.numero]]) if (v) dl.append(crear("dt", n), crear("dd", v));
  if (p.url) {
    const a = crear("a", "Abrir en FilmAffinity"), dd = crear("dd");
    a.href = p.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    dd.append(a); dl.append(crear("dt", "Web"), dd);
  }
  bloques.push(dl);
  if (p.comentarios) {
    const c = crear("details");
    c.append(crear("summary", "Premios y críticas"), crear("p", p.comentarios, "largo"));
    c.open = detalle.querySelector("details")?.open ?? false;
    bloques.push(c);
  }
  const otras = crear("div", undefined, "acciones otras");
  otras.append(boton("Corregir carteles y datos", () => corregir(base)), boton(p.serie ? "Pasar a Películas" : "Pasar a Series", intentar(async () => {
    const antes = mio.valor(`s|${p.uid}`) ?? (p.serie ? "serie" : "pelicula");
    await mio.poner([[`s|${p.uid}`, p.serie ? "pelicula" : "serie"]]);
    reconstruir(); sincroPronto();
    avisar(`Ahora está en ${p.serie ? "Películas" : "Series"}.`, intentar(async () => { await mio.poner([[`s|${p.uid}`, antes]]); reconstruir(); sincroPronto(); }));
  })));
  if (p.nuevo) otras.append(boton("Borrar título", () => elegir(`¿Borrar «${p.titulo}»?`, [["si", "Sí, borrar"], ["no", "No, conservar"]], intentar(async (v) => {
    if (v !== "si") return;
    const antes = mio.valor(`n|${p.uid}`);
    await mio.poner([[`n|${p.uid}`, 0]]);
    d.close(); reconstruir(); sincroPronto();
    avisar("Título borrado.", intentar(async () => { await mio.poner([[`n|${p.uid}`, antes]]); reconstruir(); sincroPronto(); }));
  }))));
  bloques.push(otras);
  detalle.replaceChildren(...bloques);
  detalle.scrollTop = y;
}

function pintarCapitulos(base, p) {
  const caja = crear("section", undefined, "capitulos"), g = progreso(base);
  caja.append(crear("h3", `Capítulos${g ? `: ${g.vistos}${g.total ? ` de ${g.total}` : ""} vistos` : ""}`));
  // También las temporadas ya marcadas que TheMovieDB no tenga.
  const mapa = new Map(p.temporadas.map((t) => [t.n, t.episodios]));
  for (const k of p.caps.keys()) { const [t, e] = k.split("|").map(Number); mapa.set(t, Math.max(mapa.get(t) ?? 0, e)); }
  const temporadas = [...mapa].sort((a, b) => a[0] - b[0]);
  if (!temporadas.length) {
    caja.append(crear("p", !tmdb.clave() ? "Para ver los capítulos, pon tu clave de TheMovieDB en ☰ > Ajustes." : p.id ? "TheMovieDB no tiene capítulos de esta serie. Si no es la correcta, usa «Corregir carteles y datos»." : tmdb.vigente(base) ? "TheMovieDB no la ha identificado. Usa «Corregir carteles y datos»." : "Buscando los capítulos…", "suave"));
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
const corregir = (p) => buscarEnTmdb("Elige el título correcto", p.original || p.titulo, p.serie, intentar(async (x) => {
  await mio.poner([[`t|${p.uid}`, x.id]]);
  sincroPronto();
  await tmdb.ficha(p);
  ficha.temporada = ficha.capitulos = null;
  pintarFicha(); pintarLista(); mostrar();
  avisar("Corregido.");
}));
function anadir() {
  const serie = vista.tipo === "series";
  buscarEnTmdb(serie ? "Añadir serie" : "Añadir película", vista.texto, serie, intentar(async (x) => {
    const uid = `${serie ? "s" : "p"}${x.id}`;
    const ya = porUid.get(uid) ?? todas.find((p) => p.serie === serie && (tmdb.guardada(p)?.id === x.id ||
      (x.anio && p.anio && Math.abs(p.anio - x.anio) <= 1 && [p.titulo, p.original].some((t) => plano(t) === plano(x.titulo) || plano(t) === plano(x.original)))));
    if (!ya) {
      await mio.poner([[`n|${uid}`, { titulo: x.titulo, original: x.original, anio: x.anio, serie, tmdb: x.id, alta: hoy() }]]);
      quitarFiltros(); reconstruir(); sincroPronto();
    }
    abrirFicha(ya?.uid ?? uid);
    avisar(ya ? "Ya la tenías en el catálogo." : "Añadida. Marca cuándo la has visto.");
  }));
}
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
  anadir, ajustes: abrirAjustes,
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
$("fichaPanel").onclick = () => abrirFicha();
let cuadro = 0;
$("lista").addEventListener("scroll", () => { cancelAnimationFrame(cuadro); cuadro = requestAnimationFrame(pintarLista); }, { passive: true });
document.addEventListener("error", (e) => { if (e.target.tagName === "IMG") e.target.removeAttribute("src"); }, true);
for (const d of document.querySelectorAll("dialog")) {
  d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-cerrar]")) d.close(); });
  d.addEventListener("close", () => { if (d.contains($("aviso"))) document.body.append($("aviso")); if (!document.querySelector("dialog[open]")) $("lista").focus(); });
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
const ajustarTamano = () => { if (!$("app").hidden) { aplicar(); mover(activa); } };
addEventListener("resize", () => { clearTimeout(ajustarTamano.t); ajustarTamano.t = setTimeout(ajustarTamano, 120); });
addEventListener("online", () => sincro());
addEventListener("offline", () => pintarSincro());
let ultimaVez = Date.now();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (mio.pendiente) sincro(); ultimaVez = Date.now(); } else if (Date.now() - ultimaVez > 15000 || mio.pendiente) sincro();
});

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
  if (!tmdb.clave()) avisar("Para ver carteles y capítulos, pon tu clave de TheMovieDB en ☰ > Ajustes.");
})();
