"use strict";
// Datos de Filmoteca: Dropbox, catálogo de Ant, visionados y TheMovieDB.
// JavaScript ES2022 sin dependencias. El XML de Ant solo se lee; lo tuyo se guarda en filmoteca.json.

const DIRECCION = location.origin + location.pathname;
const ajuste = {
  leer: (k) => { try { return localStorage.getItem(`filmoteca.${k}`); } catch { return null; } },
  poner: (k, v) => localStorage.setItem(`filmoteca.${k}`, v),
  borrar: (k) => localStorage.removeItem(`filmoteca.${k}`),
};
class ErrorFilmoteca extends Error {}
const plano = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const partes = (t) => (t || "").split(/[,;|/]/).map((x) => x.trim()).filter(Boolean);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const hoy = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); };

// ---------------------------------------------------------------- copia en el dispositivo (IndexedDB)

const local = (() => {
  let abierta;
  const abrir = () => (abierta ??= new Promise((bien, mal) => {
    const p = indexedDB.open("filmoteca", 1);
    p.onupgradeneeded = () => { p.result.createObjectStore("general"); p.result.createObjectStore("tmdb"); };
    p.onsuccess = () => bien(p.result);
    p.onerror = () => { abierta = undefined; mal(p.error); };
  }));
  const operar = async (almacen, modo, accion) => {
    const db = await abrir();
    return new Promise((bien, mal) => {
      const t = db.transaction(almacen, modo), r = accion(t.objectStore(almacen));
      t.oncomplete = () => bien(r?.result);
      t.onerror = t.onabort = () => mal(t.error);
    });
  };
  return {
    leer: (a, k) => operar(a, "readonly", (s) => s.get(k)),
    poner: (a, k, v) => operar(a, "readwrite", (s) => s.put(v, k)),
    borrar: (a, k) => operar(a, "readwrite", (s) => s.delete(k)),
    vaciar: (a) => operar(a, "readwrite", (s) => s.clear()),
    async todo(a) {
      const [claves, valores] = await Promise.all([operar(a, "readonly", (s) => s.getAllKeys()), operar(a, "readonly", (s) => s.getAll())]);
      return new Map(claves.map((k, i) => [k, valores[i]]));
    },
  };
})();

// ---------------------------------------------------------------- Dropbox (OAuth 2 con PKCE, sin App secret)

const dropbox = (() => {
  const API = "https://api.dropboxapi.com", CONTENIDO = "https://content.dropboxapi.com/2/files/";
  let acceso = null, pidiendo = null; // el permiso corto solo vive en memoria
  const b64 = (b) => btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const azar = () => b64(crypto.getRandomValues(new Uint8Array(48)));

  async function conectar(clave) {
    if (!/^[a-z0-9]{10,30}$/i.test(clave)) throw new ErrorFilmoteca("La App key no tiene el formato esperado. Cópiala de la pestaña Settings de Dropbox.");
    const verificador = azar(), estado = azar();
    const reto = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificador))));
    ajuste.poner("clave", clave); ajuste.poner("verificador", verificador); ajuste.poner("estado", estado);
    location.assign("https://www.dropbox.com/oauth2/authorize?" + new URLSearchParams({
      client_id: clave, response_type: "code", redirect_uri: DIRECCION, code_challenge: reto, code_challenge_method: "S256",
      token_access_type: "offline", scope: "files.metadata.read files.content.read files.content.write", state: estado,
    }));
  }
  async function pedirToken(campos) {
    const r = await fetch(`${API}/oauth2/token`, { method: "POST", body: new URLSearchParams({ client_id: ajuste.leer("clave") ?? "", ...campos }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) {
      if (d.error === "invalid_grant") { ajuste.borrar("permiso"); throw new ErrorFilmoteca("El permiso de Dropbox ya no es válido. Recarga la página y conéctalo otra vez."); }
      throw new ErrorFilmoteca(`Dropbox no ha dado el permiso: ${d.error_description || d.error || r.status}`);
    }
    acceso = { token: d.access_token, caduca: Date.now() + (Number(d.expires_in) || 0) * 1000 - 60000 };
    return d;
  }
  async function volver() {
    const p = new URLSearchParams(location.search);
    if (!p.has("code") && !p.has("error")) return;
    history.replaceState(null, "", DIRECCION);
    const estado = ajuste.leer("estado"), verificador = ajuste.leer("verificador");
    ajuste.borrar("estado"); ajuste.borrar("verificador");
    if (!estado || p.get("state") !== estado) throw new ErrorFilmoteca("La respuesta no corresponde a esta conexión. Pulsa Conectar otra vez.");
    if (p.has("error")) throw new ErrorFilmoteca(`Permiso no concedido: ${p.get("error_description") || p.get("error")}`);
    const d = await pedirToken({ grant_type: "authorization_code", code: p.get("code"), code_verifier: verificador, redirect_uri: DIRECCION });
    if (!d.refresh_token) throw new ErrorFilmoteca("Dropbox no ha dado un permiso duradero.");
    ajuste.poner("permiso", d.refresh_token);
  }
  async function llamar(url, opciones, reintento = false) {
    if (!acceso || Date.now() > acceso.caduca) {
      pidiendo ??= pedirToken({ grant_type: "refresh_token", refresh_token: ajuste.leer("permiso") ?? "" }).finally(() => { pidiendo = null; });
      await pidiendo;
    }
    const r = await fetch(url, { method: "POST", ...opciones, headers: { ...opciones.headers, Authorization: `Bearer ${acceso.token}` } });
    if (r.ok) return r;
    const t = await r.text();
    if (r.status === 401 && t.includes("expired_access_token") && !reintento) { acceso = null; return llamar(url, opciones, true); }
    if (r.status === 409 && t.includes("not_found")) return null;
    if (t.includes("missing_scope")) throw new ErrorFilmoteca("A la aplicación de Dropbox le falta un permiso. Revísalo en Permissions y vuelve a conectar.");
    const e = new ErrorFilmoteca(r.status === 429 || r.status >= 500 ? "Dropbox está ocupado; se reintentará." : `Dropbox responde ${r.status}: ${t.slice(0, 150)}`);
    e.conflicto = r.status === 409 && t.includes("conflict");
    throw e;
  }
  const json = async (ruta, datos) => (await llamar(`${API}/2/${ruta}`, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) }))?.json();
  // Las cabeceras HTTP solo admiten ASCII: se escapan tildes y eñes.
  const arg = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  return {
    conectar, volver,
    conectado: () => Boolean(ajuste.leer("permiso")),
    async archivos() {
      let d = await json("files/list_folder", { path: "" });
      const todo = [...d.entries];
      while (d.has_more) { d = await json("files/list_folder/continue", { cursor: d.cursor }); todo.push(...d.entries); }
      return todo.filter((e) => e[".tag"] === "file");
    },
    async bajar(path) {
      const r = await llamar(CONTENIDO + "download", { headers: { "Dropbox-API-Arg": arg({ path }) } });
      return r && { datos: await r.arrayBuffer(), rev: JSON.parse(r.headers.get("Dropbox-API-Result") || "{}").rev };
    },
    // Solo sustituye la versión que se leyó. Si otro dispositivo guardó antes, Dropbox la rechaza y se fusiona.
    async subir(path, texto, rev) {
      const r = await llamar(CONTENIDO + "upload", {
        headers: { "Content-Type": "application/octet-stream", "Dropbox-API-Arg": arg({ path, mode: rev ? { ".tag": "update", update: rev } : "add", autorename: false, mute: true }) }, body: texto,
      });
      return (await r.json()).rev;
    },
    async desconectar() {
      try { await llamar(`${API}/2/auth/token/revoke`, {}); } finally { ajuste.borrar("permiso"); acceso = null; }
    },
  };
})();

// ---------------------------------------------------------------- catálogo de Ant

const SERIE = /\b(mini)?serie de (tv|televisi[oó]n)\b/i;
const limpiarTitulo = (t) => (t || "").replace(/\s*[-–:]?\s*[([]?\s*\b(mini)?serie de (tv|televisi[oó]n)\b\s*[)\]]?\s*$/i, "").trim() || t;
const recortar = (t) => (t || "").replace(/\s*ver \d+ más\s*$/i, "").trim();

const LECTOR = 2; // al subirlo, el catálogo se vuelve a leer entero
function leerCatalogo(datos) {
  const cabecera = new TextDecoder("latin1").decode(datos.slice(0, 200));
  let codificacion = /encoding=["']([\w-]+)["']/i.exec(cabecera)?.[1] || "utf-8";
  let texto;
  try { texto = new TextDecoder(codificacion).decode(datos); } catch { texto = new TextDecoder("utf-8").decode(datos); }
  const xml = new DOMParser().parseFromString(texto, "text/xml");
  if (xml.querySelector("parsererror")) throw new ErrorFilmoteca("El XML del catálogo está dañado. Vuelve a guardarlo desde Ant.");
  if (xml.documentElement.tagName !== "AntMovieCatalog") throw new ErrorFilmoteca("El XML no es un catálogo de Ant Movie Catalog.");
  const usados = new Set();
  return [...xml.getElementsByTagName("Movie")].map((m) => {
    const a = (n) => (m.getAttribute(n) || "").trim();
    const num = (n) => { const v = parseFloat(a(n).replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : null; };
    let uid = `a${a("Number") || "0"}`;
    for (let i = 2; usados.has(uid); i++) uid = `a${a("Number") || "0"}_${i}`;
    usados.add(uid);
    const lugar = a("FilePath");
    return {
      uid, numero: num("Number"),
      titulo: limpiarTitulo(a("TranslatedTitle") || a("OriginalTitle") || a("FormattedTitle")) || "(sin título)",
      original: limpiarTitulo(a("OriginalTitle")),
      serie: SERIE.test(a("Category")) || SERIE.test(a("OriginalTitle")) || SERIE.test(a("TranslatedTitle")) || SERIE.test(a("Description").slice(0, 40)),
      anio: num("Year"), duracion: num("Length"), nota: num("Rating"), miNota: num("UserRating"),
      genero: partes(a("Category")).filter((g) => !SERIE.test(g)).join(", "),
      director: recortar(a("Director")).replaceAll(" (Creador)", ""), guion: recortar(a("Writer")), musica: a("Composer"), pais: a("Country"),
      productora: a("Producer"), reparto: a("Actors").replace(/(\S)Voz(?=\||$)/g, "$1 (voz)").split("|").filter(Boolean).join(", "),
      sinopsis: a("Description").replaceAll("|", "\n"),
      comentarios: a("Comments").replaceAll("|", "\n").replace(/_{10,}/g, "").replace(/^\s*-?\s*mostrar todos\s*$/gim, "").replace(/\n{3,}/g, "\n\n").trim(),
      url: /^https?:\/\//i.test(a("URL")) ? a("URL") : "",
      lugar: /[\\/]/.test(lugar) ? "" : lugar, soporte: a("MediaType"), resolucion: a("Resolution"), video: a("VideoFormat"), audio: a("AudioFormat"),
      alta: FECHA.test(a("Date")) ? a("Date") : "", vistaAnt: FECHA.test(a("DateWatched")) ? a("DateWatched") : "",
    };
  });
}

// Fechas completas escritas a mano: 3/2/2019, 03-02-19, 2019-02-03, 3 de febrero de 2019.
// Devuelve [{ fecha, linea }]; los años sueltos (premios) no cuentan.
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function fechasDeTexto(texto) {
  const res = new Map(), limite = hoy();
  const patron = /(?<!\d)(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})|(\d{1,2})\s*(?:de\s+)?([a-záéíóú]{3,10})\.?\s*(?:de[l]?\s+)?(\d{4}))(?!\d)/gi;
  for (const linea of (texto || "").split("\n")) {
    for (const m of linea.matchAll(patron)) {
      let [a, mes, d] = m[1] ? [m[1], m[2], m[3]] : m[4] ? [m[6], m[5], m[4]] : [m[9], 0, m[7]];
      if (m[8]) {
        const t = plano(m[8]).replace("setiembre", "septiembre");
        mes = MESES.findIndex((x) => x === t || x.slice(0, 3) === t || (t === "sept" && x === "septiembre")) + 1;
      }
      a = Number(a);
      if (a < 100) a += a + 2000 > Number(limite.slice(0, 4)) ? 1900 : 2000;
      const f = [a, mes, d].map((n) => String(Number(n)).padStart(2, "0")).join("-"), dia = new Date(`${f}T12:00:00Z`);
      if (a < 1930 || !FECHA.test(f) || f > limite || Number.isNaN(dia.getTime()) || dia.toISOString().slice(0, 10) !== f) continue;
      if (!res.has(f)) res.set(f, linea.trim());
    }
  }
  return [...res].map(([fecha, linea]) => ({ fecha, linea }));
}

// ---------------------------------------------------------------- lo tuyo: visionados, títulos nuevos y correcciones
// Cada dato es un registro independiente «clave -> [valor, momento]». Al juntar dos dispositivos gana el cambio
// más reciente de cada registro, así que marcar cosas distintas en el PC y en el móvil nunca se pisa.
//   v|uid|fecha       visionado (1) o quitado (0)        e|uid|temporada|episodio|fecha   capítulo visto
//   t|uid             identificador corregido de TMDB    n|uid   título añadido aquí (0 si se borra)
//   f|uid             datos técnicos del archivo de vídeo
//   d|uid             datos corregidos a mano (título, año…)
//   s|uid             "serie" o "pelicula"             

const CLAVE = /^(v\|[\w-]+\|\d{4}-\d{2}-\d{2}|e\|[\w-]+\|\d{1,3}\|\d{1,4}\|\d{4}-\d{2}-\d{2}|[tnsfd]\|[\w-]+)$/;
const CONSERVAR = /^[a-z]\|[\w|-]{1,120}$/; // lo que no se conozca se guarda igual, sin perderlo
const ARCHIVO = "/filmoteca.json", FORMATO = 2; // 2: datos de archivos. Una versión anterior de la aplicación no lo toca y pide recargar

const mio = {
  registros: new Map(), indice: new Map(), rev: null, pendiente: false, cambios: 0,
  valor(k) { return this.registros.get(k)?.[0]; },
  anotar(k, par) {
    this.registros.set(k, par);
    const [tipo, uid, ...resto] = k.split("|");
    if (tipo !== "v" && tipo !== "e") return;
    let i = this.indice.get(uid);
    if (!i) this.indice.set(uid, i = { v: new Map(), e: new Map() });
    if (tipo === "v") i.v.set(resto[0], par[0]);
    else {
      const ep = `${resto[0]}|${resto[1]}`;
      if (!i.e.has(ep)) i.e.set(ep, new Set());
      i.e.get(ep)[par[0] ? "add" : "delete"](resto[2]);
    }
  },
  async cargar() {
    const g = await local.leer("general", "mio");
    for (const [k, par] of g?.registros ?? []) this.anotar(k, par);
    this.rev = g?.rev ?? null; this.pendiente = g?.pendiente ?? false;
  },
  guardar() { return local.poner("general", "mio", { registros: [...this.registros], rev: this.rev, pendiente: this.pendiente }); },
  async poner(pares) {
    for (const [k, v] of pares) {
      if (!CLAVE.test(k)) throw new ErrorFilmoteca("Dato no válido.");
      this.anotar(k, [v, Math.max(Date.now(), (this.registros.get(k)?.[1] ?? 0) + 1)]);
    }
    this.pendiente = true; this.cambios++;
    await this.guardar();
  },
  // Devuelve [ha llegado algo nuevo, falta algo en Dropbox].
  fusionar(datos) {
    let j;
    try { j = JSON.parse(new TextDecoder().decode(datos)); } catch { j = null; }
    if (!j || typeof j.registros !== "object" || !j.registros) throw new ErrorFilmoteca("filmoteca.json está dañado. No lo toco: recupera una versión anterior desde Dropbox.");
    if (j.formato > FORMATO) throw new ErrorFilmoteca("filmoteca.json es de una versión más nueva. Recarga la página para actualizar la aplicación.");
    let nuevo = false;
    const remoto = new Map(Object.entries(j.registros));
    for (const [k, par] of remoto) {
      if (!CONSERVAR.test(k) || !Array.isArray(par) || !Number.isFinite(par[1])) continue;
      const mia = this.registros.get(k);
      if (!mia || par[1] > mia[1]) { this.anotar(k, [par[0], par[1]]); nuevo = true; }
    }
    let falta = false;
    for (const [k, par] of this.registros) if (!remoto.has(k) || remoto.get(k)[1] < par[1]) { falta = true; break; }
    return [nuevo, falta];
  },
  texto() {
    const orden = [...this.registros].sort(([a], [b]) => (a < b ? -1 : 1));
    return `{"app":"Filmoteca","formato":${FORMATO},"registros":{\n${orden.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",\n")}\n}}\n`;
  },
};

// Baja lo nuevo, fusiona y sube lo pendiente. El catálogo se entrega en cuanto llega, aunque
// después falle filmoteca.json. Devuelve si han llegado datos tuyos de otro dispositivo.
async function sincronizar(alLlegarCatalogo) {
  let recibido = false;
  const archivos = await dropbox.archivos();
  const xml = archivos.filter((f) => f.name.toLowerCase().endsWith(".xml"));
  const f = xml.find((x) => x.name.toLowerCase() === "catalogo.xml") ?? xml.sort((a, b) => b.size - a.size)[0];
  const guardado = await local.leer("general", "catalogo");
  if (f && (guardado?.rev !== f.rev || guardado?.lector !== LECTOR)) {
    if (f.size > 60 * 1024 * 1024) throw new ErrorFilmoteca("El XML del catálogo es demasiado grande.");
    const b = await dropbox.bajar(f.id);
    if (b) {
      const titulos = leerCatalogo(b.datos);
      await local.poner("general", "catalogo", { rev: f.rev, lector: LECTOR, nombre: f.name, titulos });
      alLlegarCatalogo(titulos);
    }
  }
  let remota = archivos.find((x) => x.name.toLowerCase() === "filmoteca.json")?.rev ?? null;
  for (let intento = 0; ; intento++) {
    const cuenta = mio.cambios;
    let falta = mio.pendiente || (!remota && mio.registros.size > 0);
    if (remota && remota !== mio.rev) {
      const b = await dropbox.bajar(ARCHIVO);
      if (!b) { remota = null; continue; }
      const [nuevo, f2] = mio.fusionar(b.datos);
      recibido ||= nuevo; falta = f2; remota = b.rev ?? remota; mio.rev = remota;
    }
    if (falta) {
      try { mio.rev = remota = await dropbox.subir(ARCHIVO, mio.texto(), remota); }
      catch (e) {
        if (!e.conflicto || intento >= 5) throw e;
        const b = await dropbox.bajar(ARCHIVO); // otro dispositivo guardó antes: se fusiona y se repite
        remota = b?.rev ?? null; mio.rev = null;
        continue;
      }
    }
    if (mio.cambios === cuenta) { mio.pendiente = false; await mio.guardar(); return recibido; }
  }
}

// ---------------------------------------------------------------- TheMovieDB: solo rellena huecos

const parecido = (a, b) => { // coeficiente de Dice sobre pares de letras
  const n = (t) => plano(t).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  a = n(a); b = n(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const pares = (t) => { const m = new Map(); for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) ?? 0) + 1); return m; };
  const x = pares(a), y = pares(b);
  let comunes = 0;
  for (const [k, v] of x) comunes += Math.min(v, y.get(k) ?? 0);
  return 2 * comunes / Math.max(1, a.length + b.length - 2);
};

const tmdb = {
  fichas: new Map(), // «uid» -> ficha; «id/temporada» -> capítulos
  enCurso: new Map(),
  clave: () => ajuste.leer("tmdb") || "",
  async pedir(ruta, campos = {}, clave = this.clave()) {
    if (!clave) throw new ErrorFilmoteca("Falta la clave de TheMovieDB. Ponla en ☰ > Ajustes.");
    const larga = clave.length > 40, q = new URLSearchParams({ language: "es-ES", ...campos, ...(larga ? {} : { api_key: clave }) });
    for (let intento = 0; ; intento++) {
      const r = await fetch(`https://api.themoviedb.org/3/${ruta}?${q}`, larga ? { headers: { Authorization: `Bearer ${clave}` } } : {});
      if (r.ok) return r.json();
      if (r.status === 429 && intento < 3) { await new Promise((f) => setTimeout(f, 1500 * (intento + 1))); continue; }
      if (r.status === 401) throw new ErrorFilmoteca("TheMovieDB no acepta la clave. Revísala en ☰ > Ajustes.");
      if (r.status === 404) return null;
      throw new ErrorFilmoteca(`TheMovieDB responde ${r.status}.`);
    }
  },
  async buscar(texto, serie, anio) {
    const d = await this.pedir(`search/${serie ? "tv" : "movie"}`, { query: texto, include_adult: "false", ...(anio ? { [serie ? "first_air_date_year" : "year"]: anio } : {}) });
    return (d?.results ?? []).map((r) => ({
      id: r.id, titulo: r.title ?? r.name ?? "", original: r.original_title ?? r.original_name ?? "",
      anio: Number((r.release_date ?? r.first_air_date ?? "").slice(0, 4)) || null, poster: r.poster_path,
    }));
  },
  async identificar(p) {
    const mia = mio.valor(`t|${p.uid}`);
    if (mia) return mia;
    if (p.tmdb) return p.tmdb;
    p = { ...p, ...p.base, ...(mio.valor(`d|${p.uid}`) || {}), serie: p.serie }; // se busca con tus datos, no con los ya completados
    const nombres = [...new Set([p.original, p.titulo].filter(Boolean))];
    const vistos = new Map();
    for (const [n, a] of [...nombres.map((n) => [n, p.anio]), ...(p.anio ? nombres.map((n) => [n, null]) : [])]) {
      for (const c of await this.buscar(n, p.serie, a)) {
        const s = Math.max(...nombres.flatMap((x) => [parecido(x, c.titulo), parecido(x, c.original)]));
        const d = p.anio && c.anio ? Math.abs(p.anio - c.anio) : null;
        if (s >= (d === null ? 0.9 : d <= 1 ? 0.72 : d <= 2 ? 0.95 : 2)) vistos.set(c.id, { ...c, s: s - (d ?? 0) * 0.05 });
      }
      if ([...vistos.values()].some((c) => c.s > 0.93)) break;
    }
    const orden = [...vistos.values()].sort((a, b) => b.s - a.s);
    const empate = orden.filter((c) => orden[0].s - c.s < 0.04).slice(0, 4);
    if (empate.length > 1 && p.director && !p.serie) { // mismo título y año: decide el director
      for (const c of empate) {
        const d = await this.pedir(`movie/${c.id}/credits`);
        const dir = (d?.crew ?? []).filter((x) => x.job === "Director").map((x) => x.name);
        if (dir.some((x) => partes(p.director).some((y) => parecido(x, y) > 0.8))) return c.id;
      }
    }
    return orden[0]?.id ?? null;
  },
  guardada(p) { // aunque sea antigua: sin conexión es mejor que nada
    const f = this.fichas.get(p.uid), quiero = mio.valor(`t|${p.uid}`);
    return f && f.serie === p.serie && (!quiero || f.id === quiero) ? f : null;
  },
  alDia(p) { return this.guardada(p)?.v === (p.serie ? 3 : 2); },
  vigente(p) {
    const f = this.guardada(p);
    return this.alDia(p) && Date.now() - f.momento < (p.serie || !f.id ? 7 : 60) * 86400000 ? f : null;
  },
  ficha(p) {
    const f = this.vigente(p);
    if (f) return Promise.resolve(f);
    if (!this.enCurso.has(p.uid)) this.enCurso.set(p.uid, this.traer(p).finally(() => this.enCurso.delete(p.uid)));
    return this.enCurso.get(p.uid);
  },
  async traer(p) {
    const id = await this.identificar(p);
    const d = id && await this.pedir(`${p.serie ? "tv" : "movie"}/${id}`, { append_to_response: p.serie ? "aggregate_credits" : "credits" });
    const creditos = d?.credits ?? d?.aggregate_credits ?? {};
    const equipo = (...j) => [...new Set((creditos.crew ?? []).filter((x) => j.includes(x.job)).map((x) => x.name))].join(", ");
    const nombres = (l) => (l ?? []).map((x) => x.name).join(", ");
    const f = !d ? { v: p.serie ? 3 : 2, id: null, serie: p.serie, momento: Date.now() } : {
      v: p.serie ? 3 : 2,
      id, serie: p.serie, momento: Date.now(), titulo: d.title ?? d.name, original: d.original_title ?? d.original_name,
      poster: d.poster_path, fondo: d.backdrop_path, sinopsis: d.overview || "", genero: (d.genres ?? []).map((g) => g.name).join(", "),
      anio: Number((d.release_date ?? d.first_air_date ?? "").slice(0, 4)) || null, duracion: d.runtime || d.episode_run_time?.[0] || null,
      director: p.serie ? (d.created_by ?? []).map((x) => x.name).join(", ") : equipo("Director"),
      reparto: nombres((creditos.cast ?? []).slice(0, 15)), nota: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
      lema: d.tagline || "", estreno: d.release_date || d.first_air_date || "", guion: equipo("Screenplay", "Writer", "Story"), musica: equipo("Original Music Composer"),
      pais: nombres(d.production_countries), productora: nombres(d.production_companies),
      elenco: (creditos.cast ?? []).slice(0, 30).map((x) => ({ id: x.id, nombre: x.name, papel: x.character || x.roles?.[0]?.character || "", foto: x.profile_path })),
      temporadas: (d.seasons ?? []).filter((t) => t.season_number > 0 && t.episode_count > 0).map((t) => ({ n: t.season_number, episodios: t.episode_count, fecha: t.air_date || "" })),
    };
    this.fichas.set(p.uid, f);
    await local.poner("tmdb", p.uid, f);
    this.alLlegar?.(p.uid);
    return f;
  },
  // Datos de una persona y todos sus trabajos, para cruzarlos con tu catálogo.
  async persona({ id, nombre }) {
    if (!id) {
      const r = (await this.pedir("search/person", { query: nombre, include_adult: "false" }))?.results ?? [];
      id = r.find((x) => parecido(x.name, nombre) > 0.9)?.id;
      if (!id) return null;
    }
    const k = `persona/${id}`, g = this.fichas.get(k);
    if (g && Date.now() - g.momento < 30 * 86400000) return g;
    try {
      const d = await this.pedir(`person/${id}`, { append_to_response: "combined_credits,translations" });
      if (!d) return null;
      const ingles = (d.translations?.translations ?? []).find((t) => t.iso_639_1 === "en")?.data?.biography || "";
      const trabajo = (x, papel, dirige) => ({
        id: x.id, serie: x.media_type === "tv", titulo: x.title ?? x.name ?? "", original: x.original_title ?? x.original_name ?? "",
        anio: Number((x.release_date ?? x.first_air_date ?? "").slice(0, 4)) || null, poster: x.poster_path, papel, dirige,
      });
      const f = {
        momento: Date.now(), id, nombre: d.name, foto: d.profile_path, bio: d.biography || ingles, enIngles: !d.biography && Boolean(ingles),
        nace: d.birthday || "", muere: d.deathday || "", lugar: d.place_of_birth || "",
        trabajos: [...(d.combined_credits?.cast ?? []).map((x) => trabajo(x, x.character || "", false)),
          ...(d.combined_credits?.crew ?? []).filter((x) => x.job === "Director").map((x) => trabajo(x, "", true))],
      };
      this.fichas.set(k, f);
      await local.poner("tmdb", k, f);
      return f;
    } catch (e) { if (g) return g; throw e; }
  },
  async capitulos(id, temporada) {
    const k = `${id}/${temporada}`, g = this.fichas.get(k);
    if (g && Date.now() - g.momento < 7 * 86400000) return g.lista;
    try {
      const d = await this.pedir(`tv/${id}/season/${temporada}`);
      const lista = (d?.episodes ?? []).map((e) => ({ n: e.episode_number, nombre: e.name || "", fecha: e.air_date || "" }));
      const f = { momento: Date.now(), lista };
      this.fichas.set(k, f);
      await local.poner("tmdb", k, f);
      return lista;
    } catch (e) { if (g) return g.lista; throw e; }
  },
};
