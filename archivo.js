"use strict";
// Lee los datos técnicos de un vídeo (MKV/WebM, MP4/MOV y AVI) desde su cabecera.
// Solo lee unos pocos KB en este dispositivo: el vídeo no se copia ni se envía a ningún sitio.

const leerArchivo = (() => {
  const TOPE = 64 * 1024 * 1024; // máximo que se carga en memoria de una cabecera
  const VIDEO = [[/HEVC|hvc1|hev1|x265|h\.?265|dvh/i, "H.265"], [/AVC|avc[13]|x264|h\.?264/i, "H.264"], [/AV1|av01/i, "AV1"], [/VP0?9/i, "VP9"], [/VP0?8/i, "VP8"],
    [/MPEG2|mp2v/i, "MPEG-2"], [/WVC1|VC-?1/i, "VC-1"], [/xvid/i, "XviD"], [/divx|dx50|div3/i, "DivX"], [/ASP|mp4v|MPEG4/i, "MPEG-4"]];
  const AUDIO = [[/TRUEHD|mlpa/i, "Dolby TrueHD"], [/EAC3|ec-3|ddp|e-ac-?3/i, "Dolby Digital+"], [/AC-?3/i, "Dolby Digital"], [/DTS|dtsc|dtsh|dtsl/i, "DTS"], [/AAC|mp4a/i, "AAC"],
    [/FLAC/i, "FLAC"], [/OPUS/i, "Opus"], [/VORBIS/i, "Vorbis"], [/L3|mp3/i, "MP3"], [/PCM|sowt|lpcm|twos/i, "PCM"]];
  const buscar = (tabla, t) => tabla.find(([r]) => r.test(t || ""))?.[1] ?? "";
  const texto = (b) => new TextDecoder().decode(b).replace(/\0+$/, "");
  const trozo = async (f, desde, largo) => new Uint8Array(await f.slice(desde, desde + largo).arrayBuffer());
  const vista = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

  // ---- Matroska: elementos «identificador, tamaño, datos»
  function entero(b, i, esId) {
    let largo = 1;
    while (largo <= 8 && !(b[i] & (0x80 >> (largo - 1)))) largo++;
    if (largo > 8 || i + largo > b.length) return null;
    let v = esId ? b[i] : b[i] & (0xff >> largo), unos = !esId && v === (0xff >> largo);
    for (let k = 1; k < largo; k++) { v = v * 256 + b[i + k]; unos &&= b[i + k] === 0xff; }
    return { v: unos ? Infinity : v, largo };
  }
  function* hijos(b) {
    for (let i = 0; i < b.length;) {
      const id = entero(b, i, true), t = id && entero(b, i + id.largo, false);
      if (!t) return;
      const desde = i + id.largo + t.largo, hasta = Math.min(b.length, desde + t.v);
      yield [id.v, b.subarray(desde, hasta)];
      i = hasta;
    }
  }
  const mapa = (b) => { const m = new Map(); for (const [id, d] of hijos(b)) if (!m.has(id)) m.set(id, d); return m; };
  const num = (b, d = 0) => (b ? b.reduce((s, x) => s * 256 + x, 0) : d);
  const real = (b) => (b?.length === 8 ? vista(b).getFloat64(0) : b?.length === 4 ? vista(b).getFloat32(0) : 0);
  async function mkv(f) {
    const inicio = await trozo(f, 0, 4096), cab = entero(inicio, 4, false);
    let pos = 4 + cab.largo + cab.v;
    let c = await trozo(f, pos, 16), id = entero(c, 0, true);
    if (id?.v !== 0x18538067) return null;
    pos += id.largo + entero(c, id.largo, false).largo;
    let info = null, pistas = null;
    for (let n = 0; n < 5000 && pos < f.size && !(info && pistas); n++) {
      c = await trozo(f, pos, 16); id = entero(c, 0, true);
      const t = id && entero(c, id.largo, false);
      if (!t || t.v === Infinity) break;
      const desde = pos + id.largo + t.largo;
      if ((id.v === 0x1549A966 || id.v === 0x1654AE6B) && t.v < TOPE) { const d = await trozo(f, desde, t.v); if (id.v === 0x1549A966) info = mapa(d); else pistas = d; }
      pos = desde + t.v;
    }
    if (!pistas) return null;
    const r = { dur: info ? real(info.get(0x4489)) * num(info.get(0x2AD7B1), 1000000) / 1e9 : 0, audio: [], subs: [] };
    for (const [tipo, d] of hijos(pistas)) {
      if (tipo !== 0xAE) continue;
      const p = mapa(d), clase = num(p.get(0x83)), codec = p.has(0x86) ? texto(p.get(0x86)) : "", nombre = p.has(0x536E) ? texto(p.get(0x536E)) : "";
      const idioma = p.has(0x22B59D) ? texto(p.get(0x22B59D)) : p.has(0x22B59C) ? texto(p.get(0x22B59C)) : "eng"; // «eng» es el valor por defecto del formato
      if (clase === 1 && !r.ancho && p.has(0xE0)) {
        const v = mapa(p.get(0xE0)), color = v.has(0x55B0) ? mapa(v.get(0x55B0)) : new Map();
        r.ancho = num(v.get(0xB0)); r.alto = num(v.get(0xBA));
        r.ar = num(v.get(0x54B0), r.ancho) / num(v.get(0x54BA), r.alto);
        r.video = buscar(VIDEO, /FOURCC/.test(codec) && p.has(0x63A2) ? texto(p.get(0x63A2).subarray(16, 20)) : codec);
        const extra = [...hijos(d)].filter(([k]) => k === 0x41E4).map(([, x]) => num(mapa(x).get(0x41E7)));
        r.hdr = hdr(num(color.get(0x55BA)), extra.some((x) => x === 0x64766343 || x === 0x64767643));
      } else if (clase === 2) {
        const a = p.has(0xE1) ? mapa(p.get(0xE1)) : new Map();
        r.audio.push({ c: detalle(buscar(AUDIO, codec), nombre), ch: canales(num(a.get(0x9F), 1)), i: idioma, d: num(p.get(0x88), 1) === 1 });
      } else if (clase === 17) r.subs.push(idioma);
    }
    r.audio.sort((x, y) => y.d - x.d);
    return r;
  }
  const hdr = (transferencia, dolby) => (dolby ? "Dolby Vision" : transferencia === 16 ? "HDR10" : transferencia === 18 ? "HLG" : "");
  const canales = (n) => ({ 1: "1.0", 2: "2.0", 3: "2.1", 6: "5.1", 7: "6.1", 8: "7.1" }[n] ?? (n ? `${n} canales` : ""));
  // El códec no distingue DTS-HD ni Atmos; a veces lo dice el nombre de la pista.
  function detalle(c, nombre) {
    if (c === "DTS" && /DTS[-: ]?X\b/i.test(nombre)) return "DTS:X";
    if (c === "DTS" && /HD|MA\b/i.test(nombre)) return "DTS-HD";
    return c.startsWith("Dolby") && /atmos/i.test(nombre) ? `${c} Atmos` : c;
  }

  // ---- MP4 / MOV: cajas «tamaño, tipo, datos»
  function* cajas(b) {
    const d = vista(b);
    for (let i = 0; i + 8 <= b.length;) {
      let t = d.getUint32(i), cab = 8;
      if (t === 1 && i + 16 <= b.length) { t = Number(d.getBigUint64(i + 8)); cab = 16; }
      if (t === 0) t = b.length - i;
      if (t < cab) return;
      yield [texto(b.subarray(i + 4, i + 8)), b.subarray(i + cab, Math.min(b.length, i + t))];
      i += t;
    }
  }
  const caja = (b, ...ruta) => ruta.reduce((x, n) => { if (x) for (const [t, d] of cajas(x)) if (t === n) return d; return null; }, b);
  const tiempo = (b) => { const d = vista(b), v1 = b[0] === 1; return (v1 ? Number(d.getBigUint64(24)) : d.getUint32(16)) / (d.getUint32(v1 ? 20 : 12) || 1); };
  function canalesMp4(tipo, dentro, n) {
    const ac3 = caja(dentro, "dac3"), ec3 = caja(dentro, "dec3"), esds = caja(dentro, "esds");
    const suma = (modo, lfe) => [2, 1, 2, 3, 3, 4, 4, 5][modo] + lfe;
    if (ac3?.length >= 3) return suma((ac3[1] >> 3) & 7, (ac3[1] >> 2) & 1);
    if (ec3?.length >= 5) return suma((ec3[3] >> 1) & 7, ec3[3] & 1);
    if (esds) for (let i = 4; i < esds.length - 4; i++) if (esds[i] === 5) { // configuración AAC
      let k = i + 1; while (esds[k] & 0x80) k++;
      const x = (esds[k + 2] >> 3) & 15;
      if (esds[k] >= 2 && esds[k] < 64 && x) return x === 7 ? 8 : x;
    }
    return n;
  }
  async function mp4(f) {
    let pos = 0, moov = null;
    for (let n = 0; n < 1000 && pos + 8 <= f.size; n++) {
      const c = await trozo(f, pos, 16), d = vista(c);
      let t = d.getUint32(0), cab = 8;
      if (t === 1) { t = Number(d.getBigUint64(8)); cab = 16; } else if (t === 0) t = f.size - pos;
      if (t < cab) break;
      if (texto(c.subarray(4, 8)) === "moov") { if (t < TOPE) moov = await trozo(f, pos + cab, t - cab); break; }
      pos += t;
    }
    if (!moov) return null;
    const r = { dur: tiempo(caja(moov, "mvhd")), audio: [], subs: [] };
    for (const [tipo, pista] of cajas(moov)) {
      if (tipo !== "trak") continue;
      const mdia = caja(pista, "mdia"), clase = texto(caja(mdia, "hdlr").subarray(8, 12)), mdhd = caja(mdia, "mdhd");
      const l = vista(mdhd).getUint16(mdhd[0] === 1 ? 32 : 20), idioma = l >= 0x400 && l !== 0x7fff ? String.fromCharCode(...[10, 5, 0].map((x) => ((l >> x) & 31) + 96)) : "und";
      const stsd = caja(mdia, "minf", "stbl", "stsd"), [codec, e] = stsd ? cajas(stsd.subarray(8)).next().value ?? ["", null] : ["", null];
      if (clase === "vide" && e && !r.ancho) {
        const d = vista(e), dentro = e.subarray(78), colr = caja(dentro, "colr"), tkhd = caja(pista, "tkhd"), t = vista(tkhd);
        r.ancho = d.getUint16(24); r.alto = d.getUint16(26);
        const w = t.getUint32(tkhd.length - 8), h = t.getUint32(tkhd.length - 4);
        r.ar = w && h ? w / h : r.ancho / r.alto;
        r.video = buscar(VIDEO, codec);
        r.hdr = hdr(colr && /nclx|nclc/.test(texto(colr.subarray(0, 4))) ? vista(colr).getUint16(6) : 0, /^dv/.test(codec) || Boolean(caja(dentro, "dvcC") ?? caja(dentro, "dvvC")));
      } else if (clase === "soun" && e) {
        const v = vista(e).getUint16(8), dentro = e.subarray(v === 1 ? 44 : v === 2 ? 64 : 28);
        r.audio.push({ c: buscar(AUDIO, codec), ch: canales(canalesMp4(codec, dentro, vista(e).getUint16(16))), i: idioma });
      } else if (["sbtl", "subt", "text"].includes(clase) && codec !== "text") r.subs.push(idioma);
    }
    return r;
  }

  // ---- AVI
  async function avi(f) {
    const b = await trozo(f, 0, 262144), d = vista(b), r = { audio: [], subs: [] };
    let clase = "";
    for (let i = 12; i + 8 <= b.length;) {
      const t = texto(b.subarray(i, i + 4)), n = d.getUint32(i + 4, true), x = i + 8;
      if (t === "LIST") { if (texto(b.subarray(x, x + 4)) === "movi") break; i = x + 4; continue; }
      if (x + Math.min(n, 40) > b.length) break;
      if (t === "avih") { r.dur = d.getUint32(x, true) * d.getUint32(x + 16, true) / 1e6; r.ancho = d.getUint32(x + 32, true); r.alto = d.getUint32(x + 36, true); r.ar = r.ancho / r.alto; }
      if (t === "strh") { clase = texto(b.subarray(x, x + 4)); if (clase === "vids") r.video ||= buscar(VIDEO, texto(b.subarray(x + 4, x + 8))); }
      if (t === "strf" && clase === "vids") r.video ||= buscar(VIDEO, texto(b.subarray(x + 16, x + 20)));
      if (t === "strf" && clase === "auds") r.audio.push({ c: { 0x55: "MP3", 0x2000: "Dolby Digital", 0x2001: "DTS", 0xff: "AAC", 1: "PCM" }[d.getUint16(x, true)] ?? "", ch: canales(d.getUint16(x + 2, true)), i: "und" });
      i = x + n + (n % 2);
    }
    return r.ancho ? r : null;
  }

  // Si el formato no se puede leer (ISO, TS, WMV…), se aprovecha lo que diga el nombre.
  function porNombre(n) {
    const alto = Number(/\b(2160|1080|720|576|480)[pi]\b/i.exec(n)?.[1] ?? (/\b(4k|uhd)\b/i.test(n) ? 2160 : 0));
    const ch = /\b([257]\.[01])\b/.exec(n)?.[1] ?? "", c = buscar(AUDIO, /\b(truehd|ddp|e-?ac-?3|ac-?3|dts|aac|flac)/i.exec(n)?.[0]);
    return { nominal: alto, video: buscar(VIDEO, /\b(x26[45]|h\.?26[45]|hevc|avc|av1|xvid|divx)\b/i.exec(n)?.[0]), hdr: /dolby.?vision|\bdv\b/i.test(n) ? "Dolby Vision" : /\bhdr/i.test(n) ? "HDR10" : "", audio: c || ch ? [{ c, ch, i: "und" }] : [], subs: [], parcial: true };
  }
  return async function (f) {
    const b = await trozo(f, 0, 12), firma = b.length < 12 ? "" : String.fromCharCode(...b);
    let r = null;
    try {
      if (firma.startsWith("\x1a\x45\xdf\xa3")) r = await mkv(f);
      else if (["ftyp", "moov", "mdat", "free", "wide", "skip"].includes(firma.slice(4, 8))) r = await mp4(f);
      else if (firma.startsWith("RIFF") && firma.slice(8, 11) === "AVI") r = await avi(f);
    } catch (e) { if (e.name === "NotReadableError" || e.name === "NotFoundError") throw new ErrorFilmoteca("No se puede leer el archivo. Si es una carpeta, arrastra el vídeo que hay dentro."); console.warn("Cabecera no reconocida", e.message); }
    r ??= porNombre(f.name);
    for (const a of r.audio) delete a.d;
    return { ...r, dur: Math.round(r.dur || 0) || null, ar: r.ar ? Math.round(r.ar * 100) / 100 : null, nombre: f.name.slice(0, 250), tam: f.size };
  };
})();

const reloj3 = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
const enTamano = (b) => (b >= 1e9 ? `${(b / 1e9).toLocaleString("es", { maximumFractionDigits: 1 })} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
function resolucion(a) {
  const w = a.ancho ?? 0, h = a.alto ?? a.nominal ?? 0;
  return w > 5000 ? "8K" : w >= 3200 || h >= 1800 ? "4K" : w >= 1800 || h >= 900 ? "1080p" : w >= 1200 || h >= 680 ? "720p" : h >= 560 ? "576p" : h ? "480p" : "";
}
const IDIOMA_B = { alb: "sq", arm: "hy", baq: "eu", bur: "my", chi: "zh", cze: "cs", dut: "nl", fre: "fr", geo: "ka", ger: "de", gre: "el", ice: "is", mac: "mk", may: "ms", per: "fa", rum: "ro", slo: "sk", tib: "bo", wel: "cy" };
function idioma(c) {
  if (!c || c === "und") return "";
  try { const n = new Intl.DisplayNames("es", { type: "language" }).of(IDIOMA_B[c] ?? c); return n[0].toUpperCase() + n.slice(1); } catch { return c; }
}
const banderasDeArchivo = (a) => [a.dur && reloj3(a.dur), a.video, resolucion(a), a.hdr, a.ar && `${a.ar.toFixed(2)}:1`, a.audio?.[0]?.c, a.audio?.[0]?.ch].filter(Boolean);
// «The.Movie.2019.1080p.x265.mkv» -> { titulo: "The Movie", anio: 2019 }
function tituloDeArchivo(nombre) {
  let t = nombre.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/^\s*(\[[^\]]*\]|www\.\S+)\s*/i, "").replace(/[._]+/g, " ");
  const ep = /\bS(\d{1,2}) ?E\d{1,3}\b|\b(\d{1,2})x\d{2,3}\b|\b(temporada|season|cap[ií]tulo)\b/i.exec(t);
  if (ep) t = t.slice(0, ep.index);
  const anios = [...t.matchAll(/\b(19[1-9]\d|20[0-4]\d)\b/g)].filter((m) => m.index > 0), a = anios.at(-1);
  const corte = /\b(2160p|1080[pi]|720p|576p|480p|4k|uhd|blu-?ray|bdrip|brrip|bdremux|remux|web-?dl|web-?rip|hdtv|dvdrip|hdrip|x26[45]|h ?26[45]|hevc|xvid|divx|castellano|spanish|dual|extended|vose?)\b/i.exec(t);
  const fin = Math.min(a?.index ?? Infinity, corte?.index || Infinity);
  t = t.slice(0, fin).replace(/[([{\s-]+$/, "").replace(/\s+/g, " ").trim();
  return { titulo: t || nombre, anio: a ? Number(a[0]) : null, serie: Boolean(ep) };
}
