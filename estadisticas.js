"use strict";
// Estadísticas y clasificaciones. En las series, cada temporada vista cuenta como una película.

const MES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const GENEROS = new Set(["Acción", "Animación", "Aventuras", "Bélico", "Ciencia ficción", "Cine negro", "Comedia", "Documental", "Drama", "Fantástico", "Infantil", "Intriga", "Musical", "Romance", "Terror", "Thriller", "Western"]);
const EQUIVALE = { Aventura: "Aventuras", Bélica: "Bélico", Guerra: "Bélico", Fantasía: "Fantástico", Misterio: "Intriga", Familia: "Infantil", Suspense: "Thriller", Kids: "Infantil", "Action & Adventure": "Acción", "Sci-Fi & Fantasy": "Ciencia ficción", "War & Politics": "Bélico" };
// FilmAffinity mezcla guionistas con autores de la obra original: «Fulano. Novela: Mengano».
const sinEtiquetas = (t) => (t || "").split(/(?:^|\.\s+)\p{Lu}[\p{L} ]{2,30}:\s/u)[0].replace(/\.$/, "");
const generosDe = (p) => [...new Set(partes(p.genero).map((g) => EQUIVALE[g] ?? g))];
const RANKING = {
  actores: ["Actores", (p) => partes(p.reparto).map(sinNota), "persona"],
  directores: ["Directores", (p) => partes(p.director).map(sinNota), "persona"],
  guionistas: ["Guionistas", (p) => partes(sinEtiquetas(p.guion)).map(sinNota), "persona"],
  musica: ["Compositores", (p) => partes(sinEtiquetas(p.musica)).map(sinNota), "persona"],
  generos: ["Géneros", (p) => generosDe(p).filter((g) => GENEROS.has(g))],
  temas: ["Temas", (p) => generosDe(p).filter((g) => !GENEROS.has(g))],
  paises: ["Países", (p) => partes(p.pais)],
  decadas: ["Décadas", (p) => (p.anio ? [`Años ${Math.floor(p.anio / 10) * 10}`] : [])],
  lugares: ["Dónde", (p) => (p.lugar ? [p.lugar] : [])],
  titulos: ["Más vistos", null, "titulo"],
};
const est = { ambito: "peliculas", anio: "", mes: "", ranking: "actores", repetir: true, ver: 25, aviso: "", turno: 0 };

// Pases de cada temporada. Una fecha de la serie entera vale por las temporadas estrenadas hasta ese día;
// si una temporada ya se completó por capítulos dentro del mismo pase, no se cuenta dos veces.
function pasesDeSerie(p, c) {
  let temporadas = c.temporadas;
  if (!temporadas.length) temporadas = Array.from({ length: Math.min(Number(/(\d+)\s+temporadas?/i.exec(c.sinopsis || "")?.[1] ?? 1) || 1, 60) }, (_, i) => ({ n: i + 1 }));
  const res = [], completas = new Map();
  for (const t of temporadas) {
    const caps = [...p.caps].filter(([k]) => k.startsWith(`${t.n}|`)).map(([, d]) => d);
    const pases = t.episodios && caps.length >= t.episodios ? Math.min(...caps.map((d) => d.length)) : 0;
    const fechas = Array.from({ length: pases }, (_, i) => caps.map((d) => d[i]).sort().at(-1));
    completas.set(t.n, fechas);
    for (const fecha of fechas) res.push({ fecha, t });
  }
  p.vistas.forEach((v, i) => {
    const antes = p.vistas[i - 1] ?? "";
    let validas = temporadas.filter((t) => !t.fecha || t.fecha <= v);
    if (!validas.length) validas = temporadas.slice(0, 1);
    for (const t of validas) if (!completas.get(t.n).some((f) => f > antes && f <= v)) res.push({ fecha: v, t });
  });
  // La duración de FilmAffinity es por capítulo, salvo en las miniseries largas, que es el total.
  const d = c.duracion;
  return res.map(({ fecha, t }) => ({ fecha, clave: `${p.uid}|${t.n}`, min: !d ? 0 : d > 120 ? d / temporadas.length : d * (t.episodios ?? 0) }));
}
function visionados(ambito) {
  const res = [];
  for (const p of todas) {
    if ((ambito === "peliculas" && p.serie) || (ambito === "series" && !p.serie) || (!p.vistas.length && !p.caps.size)) continue;
    const c = combinar(p);
    for (const e of p.serie ? pasesDeSerie(p, c) : p.vistas.map((fecha) => ({ fecha, clave: p.uid, min: c.duracion ?? 0 }))) res.push({ ...e, p, c });
  }
  return res.sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}
function clasificar(lista, tipo, repetir) {
  const [, valores] = RANKING[tipo], m = new Map(), vistos = new Set();
  for (const e of lista) {
    if (!repetir && vistos.has(e.clave)) continue;
    vistos.add(e.clave);
    const usados = new Set();
    for (const v of valores ? valores(e.c) : [e.p.uid]) {
      const k = tipo === "titulos" ? v : normal(v);
      if (!k || usados.has(k)) continue;
      usados.add(k);
      const x = m.get(k) ?? m.set(k, { nombre: tipo === "titulos" ? e.p.titulo : v, n: 0, uids: new Set() }).get(k);
      x.n++; x.uids.add(e.p.uid);
    }
  }
  const comparar = new Intl.Collator("es").compare, orden = [...m.values()].sort((a, b) => b.n - a.n || b.uids.size - a.uids.size || comparar(a.nombre, b.nombre));
  orden.forEach((x, i) => { x.puesto = i && orden[i - 1].n === x.n ? orden[i - 1].puesto : i + 1; });
  return orden;
}

const unidad = (n) => { const [u, v] = est.ambito === "peliculas" ? ["película", "películas"] : est.ambito === "series" ? ["temporada", "temporadas"] : ["visionado", "visionados"]; return `${n.toLocaleString("es")} ${n === 1 ? u : v}`; };
const diaEs = (f) => fechaEs(f);
function opcionesDe(select, pares, valor) {
  select.replaceChildren(...pares.map(([v, t]) => { const o = crear("option", t); o.value = v; return o; }));
  select.value = valor;
}
function barras(titulo, datos, alPulsar) {
  const caja = crear("section", undefined, "grafico"), max = Math.max(1, ...datos.map((d) => d.n)), lectura = crear("p", "", "lectura"), zona = crear("div", undefined, "barras");
  const mejor = datos.reduce((a, b) => (b.n > a.n ? b : a), datos[0]), base = mejor?.n ? `Máximo: ${mejor.largo}, ${unidad(mejor.n)}` : "Sin visionados en este periodo";
  lectura.textContent = base;
  for (const d of datos) {
    const b = boton(undefined, () => alPulsar?.(d), "barra"), relleno = crear("i"), texto = `${d.largo}: ${unidad(d.n)}`;
    relleno.style.height = `${(d.n / max) * 100}%`;
    const alto = crear("div", undefined, "alto");
    alto.append(crear("b", d.n && (datos.length <= 16 || d === mejor) ? d.n : ""), relleno);
    b.append(alto, crear("span", d.corto));
    b.setAttribute("aria-label", texto);
    b.disabled = !alPulsar;
    b.onpointerenter = b.onfocus = () => { lectura.textContent = texto; };
    b.onpointerleave = b.onblur = () => { lectura.textContent = base; };
    zona.append(b);
  }
  zona.classList.toggle("muchas", datos.length > 16);
  caja.append(crear("h3", titulo), lectura, zona);
  return caja;
}
function tablaMeses(todos, anios) {
  const caja = crear("section", undefined, "grafico"), marco = crear("div", undefined, "marco"), t = crear("table"), cab = crear("tr"), cuenta = new Map();
  for (const e of todos) { const k = e.fecha.slice(0, 7); cuenta.set(k, (cuenta.get(k) ?? 0) + 1); }
  const orden = [...cuenta.values()].sort((a, b) => a - b);
  const nivel = (n) => 1 + Math.min(4, Math.floor((orden.filter((x) => x < n).length / orden.length) * 5)); // por quintiles, para que un mes enorme no apague al resto
  cab.append(crear("th", "Año"), ...MES.map((m) => { const h = crear("th", m.slice(0, 3)); h.scope = "col"; return h; }), crear("th", "Total"));
  t.append(cab);
  for (const a of [...anios].reverse()) {
    const f = crear("tr"), h = crear("th", a);
    h.scope = "row"; f.append(h);
    let total = 0;
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, "0"), n = cuenta.get(`${a}-${mm}`) ?? 0, c = crear("td");
      total += n;
      if (n) { const b = boton(String(n), () => irA(a, mm), `n${nivel(n)}`); b.setAttribute("aria-label", `${MES[m - 1]} de ${a}: ${unidad(n)}`); b.title = b.getAttribute("aria-label"); c.append(b); }
      f.append(c);
    }
    f.append(crear("td", total.toLocaleString("es")));
    t.append(f);
  }
  marco.append(t);
  caja.append(crear("h3", "Mes a mes"), crear("p", "Más claro, más visionados. Pulsa un mes para ver su detalle.", "lectura"), marco);
  return caja;
}
function irA(anio, mes = "") { Object.assign(est, { anio, mes, ver: 25 }); pintarEstadisticas(); $("estCuerpo").scrollTop = 0; }

function pintarEstadisticas() {
  const todos = visionados(est.ambito), anios = [], cuenta = (f, corte) => f.reduce((m, e) => { const k = corte(e.fecha); return m.set(k, (m.get(k) ?? 0) + 1); }, new Map());
  if (todos.length) for (let a = Number(todos[0].fecha.slice(0, 4)); a <= Number(todos.at(-1).fecha.slice(0, 4)); a++) anios.push(String(a));
  if (est.anio && !anios.includes(est.anio)) est.anio = est.mes = "";
  for (const b of $("estAmbito").children) b.setAttribute("aria-pressed", b.dataset.v === est.ambito);
  opcionesDe($("estAnio"), [["", "Todos los años"], ...[...anios].reverse().map((a) => [a, a])], est.anio);
  opcionesDe($("estMes"), [["", "Todo el año"], ...MES.map((m, i) => [String(i + 1).padStart(2, "0"), m])], est.mes);
  $("estMes").disabled = !est.anio;
  const prefijo = est.anio + (est.mes && `-${est.mes}`), lista = todos.filter((e) => e.fecha.startsWith(prefijo)), y = $("estCuerpo").scrollTop;
  $("estAviso").textContent = est.aviso;
  $("estAviso").hidden = !est.aviso;

  // Cifras
  const claves = new Set(lista.map((e) => e.clave)), minutos = lista.reduce((s, e) => s + e.min, 0), porMes = cuenta(lista, (f) => f.slice(0, 7));
  const caps = est.ambito === "peliculas" ? 0 : todas.filter((p) => p.serie).reduce((s, p) => s + [...p.caps.values()].flat().filter((f) => f.startsWith(prefijo)).length, 0);
  const [ini, fin] = [prefijo && est.anio ? `${est.anio}-01` : todos[0]?.fecha.slice(0, 7), est.anio && est.anio < hoy().slice(0, 4) ? `${est.anio}-12` : hoy().slice(0, 7)];
  const meses = ini ? Math.max(1, (Number(fin.slice(0, 4)) - Number(ini.slice(0, 4))) * 12 + Number(fin.slice(5)) - Number(ini.slice(5)) + 1) : 1;
  const record = [...porMes].sort((a, b) => b[1] - a[1])[0];
  const cifras = crear("div", undefined, "cifras");
  for (const [n, t] of [[lista.length, { peliculas: "Películas vistas", series: "Temporadas vistas", todo: "Películas y temporadas" }[est.ambito]], [claves.size, "Distintas"], [lista.length - claves.size, "Repeticiones"],
    [minutos ? Math.round(minutos / 60) : null, "Horas, aprox."], [caps || null, "Capítulos marcados"], [est.mes ? null : Math.round((lista.length / meses) * 10) / 10, "Media al mes"], [est.mes || !record ? null : record[1], record && `Mes récord: ${MES[Number(record[0].slice(5)) - 1].toLowerCase()} de ${record[0].slice(0, 4)}`]]) {
    if (n === null) continue;
    const c = crear("div"); c.append(crear("b", n.toLocaleString("es")), crear("span", t)); cifras.append(c);
  }
  const bloques = [cifras];
  const dias = [...cuenta(todos, (f) => f)].sort((a, b) => b[1] - a[1])[0];
  if (dias?.[1] >= 15 && dias[0].startsWith(prefijo)) bloques.push(crear("p", `El ${diaEs(dias[0])} figuran ${unidad(dias[1])}. Si ese día cargaste tu catálogo inicial, las cifras de esa fecha no son visionados reales.`, "avisoCarga"));

  // Evolución: años, meses de un año o días de un mes
  if (!est.anio && anios.length) {
    const c = cuenta(todos, (f) => f.slice(0, 4));
    bloques.push(barras("Por año", anios.map((a) => ({ corto: anios.length > 16 ? `’${a.slice(2)}` : a, largo: a, n: c.get(a) ?? 0, v: a })), (d) => irA(d.v)), tablaMeses(todos, anios));
  } else if (est.anio && !est.mes) {
    const c = cuenta(lista, (f) => f.slice(5, 7));
    bloques.push(barras(`${est.anio}, por meses`, MES.map((m, i) => { const v = String(i + 1).padStart(2, "0"); return { corto: m.slice(0, 3), largo: `${m} de ${est.anio}`, n: c.get(v) ?? 0, v }; }), (d) => irA(est.anio, d.v)));
  } else if (est.mes) {
    const c = cuenta(lista, (f) => f.slice(8)), n = new Date(Number(est.anio), Number(est.mes), 0).getDate();
    bloques.push(barras(`${MES[Number(est.mes) - 1]} de ${est.anio}, por días`, Array.from({ length: n }, (_, i) => { const v = String(i + 1).padStart(2, "0"); return { corto: String(i + 1), largo: `${i + 1} de ${MES[Number(est.mes) - 1].toLowerCase()}`, n: c.get(v) ?? 0 }; })));
    const vistas = crear("section", undefined, "grafico"), filas = new Map();
    for (const e of lista) { const k = `${e.fecha}|${e.p.uid}`; filas.set(k, { e, n: (filas.get(k)?.n ?? 0) + 1 }); }
    vistas.append(crear("h3", "Lo que viste"), ...[...filas.values()].map(({ e, n }) => { const b = boton(undefined, () => abrirFicha(e.p.uid), "fila-vista"); b.append(crear("i", diaEs(e.fecha)), crear("span", `${e.p.titulo}${e.p.serie ? ` · ${n} ${n === 1 ? "temporada" : "temporadas"}` : ""}`)); return b; }));
    if (lista.length) bloques.push(vistas);
  }

  // Clasificación
  const [nombre, , abre] = RANKING[est.ranking], orden = clasificar(lista, est.ranking, est.repetir), zona = crear("section", undefined, "grafico"), chips = crear("div", undefined, "chips"), modo = crear("div", undefined, "chips");
  for (const [k, [t]] of Object.entries(RANKING)) { const b = boton(t, () => { est.ranking = k; est.ver = 25; pintarEstadisticas(); }); b.setAttribute("aria-pressed", k === est.ranking); chips.append(b); }
  for (const [v, t] of [[true, "Contar repeticiones"], [false, "Cada una, una vez"]]) { const b = boton(t, () => { est.repetir = v; pintarEstadisticas(); }); b.setAttribute("aria-pressed", v === est.repetir); modo.append(b); }
  const max = orden[0]?.n ?? 1, tabla = crear("ol", undefined, "ranking");
  for (const x of orden.slice(0, est.ver)) {
    const li = crear("li"), b = boton(undefined, () => {
      if (abre === "persona") return abrirPersona({ nombre: x.nombre });
      if (abre === "titulo") return abrirFicha([...x.uids][0]);
      elegir(x.nombre, [...x.uids].map((u) => porUid.get(u)).filter(Boolean).sort((p, q) => (q.anio ?? 0) - (p.anio ?? 0)).map((p) => [p.uid, `${p.titulo}${p.anio ? ` (${p.anio})` : ""}`]), (u) => abrirFicha(u));
    }), r = crear("i"), carril = crear("div", undefined, "carril");
    r.style.width = `${(x.n / max) * 100}%`;
    carril.append(r);
    b.append(crear("small", `${x.puesto}.`), crear("span", x.nombre), carril, crear("b", x.n.toLocaleString("es")));
    li.append(b); tabla.append(li);
  }
  zona.append(crear("h3", `Clasificación: ${nombre.toLowerCase()}${prefijo ? ` (${est.mes ? `${MES[Number(est.mes) - 1].toLowerCase()} de ` : ""}${est.anio})` : ""}`), chips, modo, orden.length ? tabla : crear("p", "No hay datos para esta clasificación.", "suave"));
  if (orden.length > est.ver) zona.append(boton(`Ver más (${(orden.length - est.ver).toLocaleString("es")})`, () => { est.ver += 100; pintarEstadisticas(); }, "todos"));
  bloques.push(zona);
  $("estCuerpo").replaceChildren(...bloques);
  $("estCuerpo").scrollTop = y;
}

// Las series necesitan sus temporadas, y los títulos añadidos aquí, su reparto: se piden una sola vez.
async function completarDatos() {
  const turno = ++est.turno, faltan = todas.filter((p) => (p.serie || p.nuevo) && (p.vistas.length || p.caps.size) && !tmdb.alDia(p)), total = faltan.length;
  est.aviso = "";
  if (!total) return;
  if (!tmdb.clave()) est.aviso = "Sin la clave de TheMovieDB, las temporadas se deducen de la sinopsis y pueden faltar.";
  else {
    let hechos = 0, fallo = "";
    const avance = () => { est.aviso = `Completando datos: ${hechos} de ${total}. Las cifras de series pueden cambiar.`; if (est.turno === turno) { $("estAviso").textContent = est.aviso; $("estAviso").hidden = false; } };
    avance();
    await Promise.all([0, 1, 2].map(async () => {
      while (faltan.length && !fallo && est.turno === turno && $("estadisticas").open) { try { await tmdb.ficha(faltan.shift()); hechos++; avance(); } catch (e) { fallo = legible(e); } }
    }));
    if (est.turno !== turno) return;
    est.aviso = fallo ? `Datos de series incompletos (${total - hechos} pendientes): ${fallo}` : "";
  }
  if ($("estadisticas").open) pintarEstadisticas();
}
function abrirEstadisticas() {
  est.ambito = vista.tipo;
  if (!$("estadisticas").open) $("estadisticas").showModal();
  pintarEstadisticas();
  $("estCuerpo").scrollTop = 0;
  completarDatos();
}
