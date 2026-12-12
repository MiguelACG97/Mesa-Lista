/* Mesa Lista · servidor para Windows (y cualquier PC con Node 18 o superior).
   Prepara en tu ordenador las explicaciones de tus juegos con Gemini y las deja listas para que la app
   se las lleve cuando se conecte. No necesita instalar paquetes. Los datos se guardan en la carpeta "datos". */
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const DIR = __dirname, DATOS = path.join(DIR, "datos");
const API = process.env.MESALISTA_API || "https://generativelanguage.googleapis.com/v1beta";
const VERSION = 4;
/* Windows con IPv6 roto o con VPN (Tailscale): probar primero IPv4 y no quedarse colgado */
try{ require("dns").setDefaultResultOrder("ipv4first"); }catch(e){}


/* ---------- configuración ---------- */
function leerConfig(){
  const f = path.join(DIR, "config.json");
  let c = {};
  try{ c = JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, "")); }catch(e){ throw new Error("No puedo leer config.json. Ejecuta de nuevo la instalación."); }
  if(!c.geminiKey) throw new Error("Falta la clave de Gemini en config.json.");
  if(!c.clave) throw new Error("Falta la clave de acceso en config.json.");
  return Object.assign({puerto: 8787, pago: false}, c);
}
const cfg = leerConfig();

/* ---------- utilidades ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const arr = x => Array.isArray(x) ? x.filter(v => v != null && v !== "") : (x ? [x] : []);
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const slug = s => norm(s).replace(/ /g, "-").slice(0, 80) || ("juego-" + Date.now());
function log(...a){
  const l = new Date().toISOString().replace("T", " ").slice(0, 19) + " " + a.join(" ");
  console.log(l);
  try{
    fs.mkdirSync(DATOS, {recursive: true});
    const f = path.join(DATOS, "servidor.log");
    if(fs.existsSync(f) && fs.statSync(f).size > 1500000) fs.renameSync(f, f + ".viejo");
    fs.appendFileSync(f, l + "\n");
  }catch(e){}
}
function leerJson(f, def){ try{ return JSON.parse(fs.readFileSync(f, "utf8")); }catch(e){ return def; } }
function escribirJson(f, o){
  fs.mkdirSync(path.dirname(f), {recursive: true});
  const t = f + ".tmp"; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f);
}

/* ---------- estado ---------- */
const F_ESTADO = path.join(DATOS, "estado.json");
const est = Object.assign({modo: "fav", juegos: [], hechos: {}, fallos: {}, modelo: "", uso: {}}, leerJson(F_ESTADO, {}));
const guardarEstado = () => escribirJson(F_ESTADO, est);
function usoHoy(){ const d = new Date().toISOString().slice(0, 10); if(!est.uso[d]){ est.uso = {[d]: {busquedas: 0, llamadas: 0}}; } return est.uso[d]; }
if(est.vServidor !== VERSION){ Object.keys(est.fallos).forEach(k => { if(est.fallos[k].estado === "error") delete est.fallos[k]; }); est.vServidor = VERSION; }
const vivo = {preparando: null, mensaje: "", pausaHasta: 0, ultimoSync: 0};

/* ---------- Gemini (igual que en la app) ---------- */
function err(code, message){ const e = new Error(message || code); e.code = code; return e; }
function causa(e){ const c = e && e.cause; return (c && (c.code || c.message)) || (e && (e.name === "TimeoutError" ? "tiempo agotado" : e.message)) || "desconocida"; }
/* Conexión propia con el módulo https de Node (más fiable que fetch en algunos Windows):
   primero IPv4 y, si no llega a conectar, IPv6. Cualquier fallo de red es «sin conexión»: nunca culpa al juego. */
const https = require("https");
function unaVez(url, o, family){
  return new Promise((ok, ko) => {
    const u = new URL(url); const mod = u.protocol === "http:" ? http : https; let conectado = false, fin = false;
    const cabeceras = Object.assign({}, o.headers); if(o.body) cabeceras["Content-Length"] = Buffer.byteLength(o.body);
    const req = mod.request({hostname: u.hostname, port: u.port || (u.protocol === "http:" ? 80 : 443), path: u.pathname + u.search, method: o.method || "GET", headers: cabeceras, family, agent: false}, res => {
      const trozos = []; res.on("data", d => trozos.push(d));
      res.on("end", () => { if(fin) return; fin = true; clearTimeout(t); const txt = Buffer.concat(trozos).toString("utf8");
        ok({status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, text: async () => txt, json: async () => JSON.parse(txt)}); });
      res.on("error", e => { if(!fin){ fin = true; clearTimeout(t); e.conectado = true; ko(e); } });
    });
    const parar = (msg, code) => { if(fin) return; fin = true; clearTimeout(t); const e = new Error(msg); e.code = code; e.conectado = conectado; ko(e); req.destroy(); };
    const t = setTimeout(() => { if(!conectado) parar("no conecta", "ETIMEDOUT"); }, 15000);
    req.on("socket", s => s.on("connect", () => { conectado = true; clearTimeout(t); }));
    req.setTimeout(o.timeout || 30000, () => parar("tiempo agotado", "ETIMEDOUT"));
    req.on("error", e => { if(fin) return; fin = true; clearTimeout(t); e.conectado = conectado; ko(e); });
    if(o.body) req.write(o.body); req.end();
  });
}
async function red(url, o){
  o = o || {}; let primero = null;
  for(const fam of [4, 0]){
    try{ return await unaVez(url, o, fam); }
    catch(e){ primero = primero || e; if(e.conectado) break; }
  }
  throw err("offline", "No llego a Google (" + ((primero && (primero.code || primero.message)) || "desconocida") + ")");
}
function elegirModelo(lista){
  const names = lista.map(m => m.name.replace(/^models\//, "")).filter(n => /flash/.test(n) && !/(lite|image|tts|live|audio|embed|exp|thinking|8b|native)/.test(n));
  const score = n => { const v = parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || "0"); return v * 10 - (/preview/.test(n) ? 3 : 0) - (/-\d{3}$/.test(n) ? 1 : 0); };
  names.sort((a, b) => score(b) - score(a));
  return names[0] || "gemini-2.5-flash";
}
async function listarModelos(){
  const r = await red(API + "/models?pageSize=200", {headers: {"x-goog-api-key": cfg.geminiKey}, timeout: 30000});
  if([400, 401, 403].includes(r.status)) throw err("bad_key", "La clave de Gemini no es válida.");
  if(!r.ok) throw err("unavailable", "Gemini no responde (" + r.status + ").");
  return ((await r.json()).models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent"));
}
async function gemini({prompt, json = false, search = false}){
  if(!est.modelo){
    try{ est.modelo = elegirModelo(await listarModelos()); }
    catch(e){ if(e.code === "bad_key") throw e; est.modelo = "gemini-2.5-flash"; log("No pude listar los modelos (" + e.message + "): uso " + est.modelo); }
    guardarEstado(); log("Modelo de Gemini:", est.modelo);
  }
  const body = {contents: [{role: "user", parts: [{text: prompt}]}]};
  if(search) body.tools = [{google_search: {}}];
  if(json && !search) body.generationConfig = {responseMimeType: "application/json"};
  let r = null, ultimo = 0, fallo = null;
  for(let i = 0; i < 3; i++){
    r = await red(API + "/models/" + encodeURIComponent(est.modelo) + ":generateContent", {
      method: "POST", headers: {"Content-Type": "application/json", "x-goog-api-key": cfg.geminiKey}, body: JSON.stringify(body), timeout: 240000
    }).catch(e => { fallo = e; return null; });
    if(!r){ ultimo = 0; await sleep(2000); continue; }
    ultimo = r.status;
    if(r.status === 500 || r.status === 503){ await sleep(1500 * (i + 1)); continue; }
    break;
  }
  if(!r) throw err("offline", (fallo && fallo.message) || "No llego a Google");
  if(r.status === 429) throw err("rate_limited", "Gemini pide esperar.");
  if([400, 401, 403].includes(r.status)){
    let m = ""; try{ m = (await r.json()).error.message; }catch(e){}
    if(/API key/i.test(m)) throw err("bad_key", "La clave de Gemini no es válida.");
    if(/not found|not supported/i.test(m)){ est.modelo = ""; guardarEstado(); }
    throw err("bad_request", m || ("Error " + r.status));
  }
  if(r.status === 404){ est.modelo = ""; guardarEstado(); throw err("bad_request", "Modelo no disponible: reintento con otro."); }
  if(r.status === 402){ let m = ""; try{ m = (await r.json()).error.message; }catch(e){} throw err("sin_saldo", "Gemini pide pago (402)" + (m ? ": " + String(m).slice(0, 200) : "") + ". Revisa la facturación o el saldo de tu clave en Google AI Studio"); }
  if(!r.ok){ let m = ""; try{ m = (await r.json()).error.message; }catch(e){} throw err("unavailable", "Gemini no responde (" + (r.status || ultimo) + ")" + (m ? ": " + String(m).slice(0, 160) : "") + "."); }
  const u = usoHoy(); if(search) u.busquedas++; else u.llamadas++; guardarEstado();
  const j = await r.json(); const cand = (j.candidates || [])[0];
  if(!cand) throw err("blocked", "Gemini no ha devuelto respuesta.");
  const text = ((cand.content || {}).parts || []).map(p => p.text || "").join("");
  const gm = cand.groundingMetadata || {};
  const fuentes = (gm.groundingChunks || []).map(x => x.web).filter(Boolean).map(w => ({titulo: w.title || w.domain || "", url: w.uri}));
  return {text, fuentes};
}
function parseJSON(t){
  try{ return JSON.parse(t); }catch(e){}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if(a >= 0 && b > a){ try{ return JSON.parse(t.slice(a, b + 1)); }catch(e){} }
  throw err("bad_json", "Respuesta de la IA no válida.");
}

/* ---------- reglamentos ---------- */
const D_REGLAS = path.join(DATOS, "reglas");
function todasLasReglas(){
  try{ return fs.readdirSync(D_REGLAS).filter(f => f.endsWith(".json")).map(f => leerJson(path.join(D_REGLAS, f), null)).filter(Boolean); }catch(e){ return []; }
}
function buscarReglas(nombre){
  const n = norm(nombre); if(!n) return null;
  const todas = todasLasReglas().sort((a, b) => (/^pdf/.test(b.origen || "") ? 1 : 0) - (/^pdf/.test(a.origen || "") ? 1 : 0));
  const nombres = r => [r.nombre].concat(arr(r.alias)).map(norm);
  return todas.find(r => nombres(r).includes(n)) || todas.find(r => nombres(r).some(m => m.length > 3 && (n.startsWith(m + " ") || m.startsWith(n + " ")))) || null;
}
async function buscarEnInternet(nombre, bggId){
  const prompt = "Busca en internet el REGLAMENTO OFICIAL del juego de mesa «" + nombre + "»" + (bggId ? " (BoardGameGeek id " + bggId + ")" : "") +
    ". Prioriza, por este orden: el PDF o la web de reglas de la editorial (mejor la edición en español), la página de archivos y foros de BoardGameGeek, y las FAQ o erratas oficiales. " +
    "Con lo que encuentres, escribe en español un reglamento COMPLETO y FIEL, con estos apartados: Edición consultada; Objetivo; Componentes; Preparación (incluyendo cambios según el número de jugadores); Desarrollo del turno; Acciones y cartas especiales; Fin de la partida; Puntuación y desempates; Variantes oficiales; Aclaraciones y FAQ oficiales. " +
    "No inventes nada: si un punto no aparece en las fuentes, escribe «No encontrado en las fuentes». Si no encuentras el reglamento de este juego en concreto, responde solo: NO_ENCONTRADO.";
  const r = await gemini({prompt, search: true});
  const t = (r.text || "").trim();
  if(!t || /^NO_ENCONTRADO/i.test(t) || t.length < 400) return null;
  const ed = (t.match(/Edici[oó]n consultada[:*\s]*([^\n]{3,80})/i) || [])[1] || "";
  const doc = {nombre, alias: [nombre], texto: t.slice(0, 60000), fuentes: arr(r.fuentes).slice(0, 10), edicion: ed.replace(/[*_#]/g, "").trim(), actualizado: Date.now(), origen: "busqueda"};
  escribirJson(path.join(D_REGLAS, slug(nombre) + ".json"), doc);
  return doc;
}

/* ---------- explicación (mismo texto que usa la app) ---------- */
const DESC_RAPIDA = "Explicación rápida de 2-3 minutos hablando: solo lo imprescindible para empezar a jugar ya; el resto se aprende jugando.";
const MESA_SCHEMA = `{
  "centro": [{"tipo":"tablero|mazo|descarte|fila|losetas|fichas|dados|bolsa|reloj|otro", "nombre":"nombre corto", "detalle":"cuántos y cómo se colocan (boca arriba o abajo)", "visibles": número de cartas o losetas boca arriba en una fila (0 si no aplica), "por_jugadores": {"2":"cambio para 2 jugadores", "3":"..."}}],
  "jugador": [{"tipo":"mano|tablero|fichas|cartas_mesa|mazo|pantalla|otro", "nombre":"nombre corto", "detalle":"qué recibe cada jugador", "cantidad": número (p. ej. cartas en mano), "oculto": true si los demás no lo ven, "por_jugadores": {"2": número o texto, "...": "..."}}],
  "notas": ["diferencias de la preparación según el número de jugadores"]
}`;
const SCHEMA = `{
 "titulo": "nombre del juego",
 "jugadores": "p. ej. 2-4", "duracion": "p. ej. 30-45 min", "edad": "p. ej. 8+",
 "dificultad": 1-5 (número),
 "gancho": "1-2 frases para enganchar a la mesa: de qué va y por qué mola",
 "objetivo": "cómo se gana, en 1-3 frases",
 "componentes": [{"nombre":"", "cantidad":"p. ej. 60 cartas", "para_que":"para qué sirve, en pocas palabras"}],
 "preparacion": ["paso de preparación", "..."],
 "turno": [{"paso":"título corto", "detalle":"explicación"}],
 "acciones": [{"nombre":"", "detalle":""}],
 "fin_partida": "cuándo termina la partida",
 "puntuacion": ["cómo se puntúa / desempates"],
 "inicio_rapido": ["3 a 5 frases cortas: lo mínimo para empezar a jugar en 2 minutos"],
 "errores": [{"mal":"lo que la gente suele hacer mal", "bien":"cómo es de verdad según el reglamento"}],
 "reglas_olvidadas": ["reglas que la gente suele olvidar o hacer mal"],
 "consejos": ["consejos para la primera partida"],
 "variantes": ["ajustes según nº de jugadores o variantes oficiales"],
 "faq": [{"p":"pregunta típica", "r":"respuesta"}],
 "dudas_manual": ["cosas ambiguas o que el manual no deja claras (vacío si no hay)"],
 "guion": ["párrafo 1 del guion para leer en voz alta", "párrafo 2", "..."],
 "chuleta": {"turno":["resumen ultracorto de cada fase"], "puntos":["cómo se puntúa en corto"], "recuerda":["lo que más se olvida"]},
 "referencia": "resumen detallado y fiel de TODAS las reglas (hasta ~1500 palabras), para poder resolver dudas después",
 "mesa": ${MESA_SCHEMA}
}`;
function promptExplicacion(nombre, texto){
  return `Eres un experto explicando juegos de mesa a grupos de amigos. Tu trabajo es convertir un reglamento en una explicación clara, ordenada y fácil de transmitir.

JUEGO: ${nombre}
ESTILO: ${DESC_RAPIDA}


REGLAS DEL JUEGO (texto extraído del manual, puede tener ruido de maquetación):
<<<
${String(texto).slice(0, 100000)}
>>>

Instrucciones:
- Escribe TODO en español de España, natural y cercano, aunque el manual esté en otro idioma. Traduce los nombres de componentes si el juego tiene edición en español; si no, deja el original.
- Sé fiel al reglamento: no inventes reglas. Si algo no está claro, ponlo en "dudas_manual".
- Orden recomendado para explicar: de qué va → cómo se gana → componentes → preparación → turno → fin y puntuación.
- "guion": texto para que una persona lo lea en voz alta a la mesa, en segunda persona del plural ("vais a…"), en párrafos cortos (3-8 párrafos según el estilo), sin listas ni emojis.
- Ajusta la longitud al estilo pedido. En "rápida", listas cortas.
- "mesa": cómo queda la mesa al terminar la preparación, según el reglamento. Pon en "centro" lo compartido (tablero, mazo de robo, descarte, filas de cartas boca arriba, reservas de fichas, dados…) y en "jugador" lo que tiene delante cada jugador. Usa las cantidades exactas del reglamento y, si cambian con el número de jugadores, ponlas en "por_jugadores". Como mucho 7 elementos en el centro y 5 por jugador.
- En "componentes", sé escueto: nombre, cantidad y para qué sirve en pocas palabras.
- Responde SOLO con un objeto JSON válido con esta forma:
${SCHEMA}`;
}
async function explicar(nombre, regla){
  let g;
  try{ g = parseJSON((await gemini({prompt: promptExplicacion(nombre, regla.texto), json: true})).text); }
  catch(e){
    if(["rate_limited", "bad_key", "offline"].includes(e.code)) throw e;
    g = parseJSON((await gemini({prompt: promptExplicacion(nombre, regla.texto) + "\n\nIMPORTANTE: solo el JSON, sin texto antes ni después."})).text);
  }
  if(!g || typeof g !== "object") throw err("bad_json");
  g.titulo = nombre;
  g._meta = {estilo: "rapida", fuente: "reglamento oficial" + (/^pdf/.test(regla.origen || "") ? " (PDF)" : "") + (regla.edicion ? ", " + regla.edicion : ""), creado: Date.now(), preparada: true, servidor: true};
  g._fuenteTexto = ""; g._fuentesReglas = arr(regla.fuentes).slice(0, 8);
  return g;
}

/* ---------- cola de trabajo ---------- */
const D_EXPL = path.join(DATOS, "explicaciones");
function pendientes(){
  Object.keys(est.fallos).forEach(k => { const f = est.fallos[k]; if(f.estado === "error" && Date.now() - (f.cuando || 0) > 3600000) delete est.fallos[k]; });
  const soloFav = est.modo === "fav";
  return est.juegos.filter(j => !j.expansion && !j.tiene && !j.omitido && !est.hechos[slug(j.nombre)] && !est.fallos[slug(j.nombre)] && (!soloFav || j.fav))
    .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0));
}
let trabajando = false; const intentos = {};
async function bucle(){
  if(trabajando) return; trabajando = true;
  let seguidos429 = 0;
  try{
    while(true){
      if(Date.now() < vivo.pausaHasta){ await sleep(15000); continue; }
      const j = pendientes()[0];
      if(!j){ vivo.preparando = null; vivo.mensaje = ""; await sleep(5000); continue; }
      const k = slug(j.nombre); vivo.preparando = j.nombre; vivo.mensaje = "";
      try{
        log("Preparando", j.nombre);
        let regla = buscarReglas(j.nombre);
        if(!regla) regla = await buscarEnInternet(j.nombre, j.bggId);
        if(!regla){ est.fallos[k] = {estado: "sin_reglamento", nombre: j.nombre, cuando: Date.now()}; guardarEstado(); log("Sin reglamento:", j.nombre); continue; }
        await sleep(cfg.pago ? 500 : 4000);
        const g = await explicar(j.nombre, regla);
        const id = "juego_" + Date.now() + "_" + crypto.randomBytes(2).toString("hex");
        escribirJson(path.join(D_EXPL, k + ".json"), {nombre: j.nombre, bggId: j.bggId || null, id, creado: Date.now(), datos: JSON.stringify(g).slice(0, 240000), regla});
        est.hechos[k] = {id, creado: Date.now()}; delete est.fallos[k]; guardarEstado();
        seguidos429 = 0; log("Listo:", j.nombre);
        await sleep(cfg.pago ? 500 : 4000);
      }catch(e){
        if(e.code === "rate_limited"){
          seguidos429++;
          if(seguidos429 >= (cfg.pago ? 5 : 2)){ vivo.pausaHasta = Date.now() + 3600000; vivo.mensaje = "Gemini ha llegado a su límite. Reintento en una hora."; log(vivo.mensaje); seguidos429 = 0; }
          else { vivo.mensaje = "Gemini pide una pausa de un minuto."; await sleep(65000); }
        }else if(e.code === "sin_saldo"){ vivo.pausaHasta = Date.now() + 1800000; vivo.mensaje = e.message + ". Reintento en 30 minutos."; log(vivo.mensaje); }
        else if(e.code === "bad_key"){ vivo.pausaHasta = Date.now() + 600000; vivo.mensaje = "La clave de Gemini no es válida. Corrígela en config.json."; log(vivo.mensaje); }
        else if(e.code === "offline"){ vivo.pausaHasta = Date.now() + 120000; vivo.mensaje = e.message + ". Reintento en 2 minutos."; log(vivo.mensaje); }
        else{
          intentos[k] = (intentos[k] || 0) + 1;
          log("Fallo con", j.nombre + " (" + intentos[k] + "):", e.message);
          if(intentos[k] >= 2){ est.fallos[k] = {estado: "error", nombre: j.nombre, cuando: Date.now()}; delete intentos[k]; guardarEstado(); }
          await sleep(3000);
        }
      }
    }
  }finally{ trabajando = false; setTimeout(bucle, 5000); }
}

/* ---------- API ---------- */
function autorizado(req){
  const a = Buffer.from(String(req.headers["x-clave"] || "")), b = Buffer.from(cfg.clave);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function responder(res, code, o){
  const t = typeof o === "string" ? o : JSON.stringify(o);
  res.writeHead(code, {"Content-Type": typeof o === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-clave, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS"});
  res.end(t);
}
function leerCuerpo(req){
  return new Promise((ok, ko) => { let n = 0; const c = [];
    req.on("data", d => { n += d.length; if(n > 25e6){ ko(new Error("grande")); req.destroy(); } else c.push(d); });
    req.on("end", () => { try{ ok(JSON.parse(Buffer.concat(c).toString("utf8") || "{}")); }catch(e){ ko(e); } });
    req.on("error", ko); });
}
function resumen(){
  const base = est.juegos.filter(j => !j.expansion); const p = pendientes();
  const u = usoHoy();
  return {version: VERSION, preparando: vivo.pausaHasta > Date.now() ? null : vivo.preparando, mensaje: vivo.mensaje, pausadoHasta: vivo.pausaHasta > Date.now() ? vivo.pausaHasta : 0,
    modo: est.modo, juegos: base.length, listosEnServidor: Object.keys(est.hechos).length, enCola: p.length,
    sinReglamento: Object.values(est.fallos).filter(f => f.estado === "sin_reglamento").length, conError: Object.values(est.fallos).filter(f => f.estado === "error").length,
    segundosPorJuego: cfg.pago ? 25 : 55, hoy: u, pago: !!cfg.pago, modelo: est.modelo};
}
function paraLaApp(juegosApp){
  const salida = {tipo: "mesalista-biblioteca", v: 1, creado: Date.now(), juegos: [], kv: []};
  for(const j of juegosApp){
    if(j.tiene || salida.juegos.length >= 12) continue;
    const k = slug(j.nombre); if(!est.hechos[k]) continue;
    const f = leerJson(path.join(D_EXPL, k + ".json"), null); if(!f) continue;
    salida.juegos.push({nombre: j.nombre, bggId: j.bggId || f.bggId || null, id: f.id, datos: f.datos});
    if(f.regla) salida.kv.push(["reglas/" + k, f.regla]);
  }
  return salida;
}
const servidor = http.createServer(async (req, res) => {
  try{
    const url = new URL(req.url, "http://x");
    if(req.method === "OPTIONS") return responder(res, 204, "");
    if(url.pathname === "/" || url.pathname === "/ping") return responder(res, 200, url.pathname === "/" ? "Mesa Lista: servidor activo" : {ok: true, app: "mesalista", version: VERSION});
    if(!autorizado(req)){ await sleep(600); return responder(res, 401, {error: "clave"}); }
    if(url.pathname === "/estado" && req.method === "GET") return responder(res, 200, resumen());
    if(url.pathname === "/sync" && req.method === "POST"){
      const b = await leerCuerpo(req);
      if(b.modo === "fav" || b.modo === "todo") est.modo = b.modo;
      if(Array.isArray(b.juegos)){
        est.juegos = b.juegos.filter(j => j && j.nombre).slice(0, 5000).map(j => ({nombre: String(j.nombre).slice(0, 200), bggId: j.bggId ? String(j.bggId) : null, fav: !!j.fav, expansion: !!j.expansion, tiene: !!j.tiene, omitido: !!j.omitido}));
        // lo que la app vuelve a poner en la cola (reintentar) borra el fallo del servidor
        arr(b.reintentar).forEach(n => { delete est.fallos[slug(n)]; });
      }
      vivo.ultimoSync = Date.now(); guardarEstado();
      const pedir = arr(b.reglas).filter(r => r && r.slug && /^pdf/.test(r.origen || "") && !fs.existsSync(path.join(D_REGLAS, String(r.slug).replace(/[^a-z0-9-]/g, "") + ".json"))).map(r => r.slug);
      const fallos = Object.entries(est.fallos).map(([k, f]) => ({nombre: f.nombre, estado: f.estado})).filter(f => f.estado === "sin_reglamento" || f.estado === "error");
      setImmediate(bucle);
      return responder(res, 200, {ok: true, estado: resumen(), biblioteca: paraLaApp(est.juegos), fallos, pedirReglas: pedir.slice(0, 40)});
    }
    if(url.pathname === "/reglas" && req.method === "POST"){
      const b = await leerCuerpo(req); let n = 0;
      for(const d of arr(b.docs)){
        const s = String((d && d.slug) || "").replace(/[^a-z0-9-]/g, ""); const doc = d && d.doc;
        if(!s || !doc || !doc.texto || String(doc.texto).length < 200) continue;
        escribirJson(path.join(D_REGLAS, s + ".json"), {nombre: doc.nombre, alias: arr(doc.alias), texto: String(doc.texto).slice(0, 60000), fuentes: arr(doc.fuentes).slice(0, 10), edicion: doc.edicion || "", actualizado: doc.actualizado || Date.now(), origen: doc.origen || "pdf"});
        const k = slug(doc.nombre || s); delete est.fallos[k]; n++;
      }
      guardarEstado(); return responder(res, 200, {ok: true, guardadas: n});
    }
    responder(res, 404, {error: "no existe"});
  }catch(e){ log("Error en la petición:", e.message); try{ responder(res, 500, {error: "interno"}); }catch(x){} }
});

/* arranque */
for(const d of [D_REGLAS, D_EXPL]) fs.mkdirSync(d, {recursive: true});
servidor.listen(cfg.puerto, "0.0.0.0", () => { log("Servidor de Mesa Lista en el puerto " + cfg.puerto + (cfg.pago ? " (plan de pago)" : " (plan gratis)")); setTimeout(bucle, 2000);
  setTimeout(async () => { try{ await listarModelos(); log("Conexión con Gemini correcta."); }catch(e){ log("Prueba de conexión con Gemini fallida: " + e.message); } }, 500); });
servidor.on("error", e => { log("No puedo abrir el puerto " + cfg.puerto + ": " + e.message); process.exit(1); });
process.on("uncaughtException", e => log("Error no controlado:", e.stack || e.message));
process.on("unhandledRejection", e => log("Promesa rechazada:", e && e.message));
