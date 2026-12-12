/* Mesa Lista · capa nativa para Android (Capacitor)
   Sustituye las capacidades de Claude por: Gemini (IA), voz de Android, dictado de Android
   y almacenamiento en el propio móvil. Expone window.claude.use(nombre) con la misma forma. */
(function(){
"use strict";
const Cap = window.Capacitor || null;
const P = (Cap && Cap.Plugins) || {};
const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());

/* ---------------- ajustes ---------------- */
const CFG_KEY = "ml_ajustes";
function cfg(){ try{ return JSON.parse(localStorage.getItem(CFG_KEY)||"{}"); }catch(e){ return {}; } }
function setCfg(o){ const c=Object.assign(cfg(),o); try{ localStorage.setItem(CFG_KEY, JSON.stringify(c)); }catch(e){} return c; }
window.MLAjustes = { get:cfg, set:setCfg };
document.documentElement.dataset.theme = cfg().tema || "papel";
window.MLLetra = v=>{ document.documentElement.style.fontSize = ({grande:"112.5%", enorme:"125%"})[v] || ""; };
MLLetra(cfg().letra);

/* ---------------- Gemini ---------------- */
const API = "https://generativelanguage.googleapis.com/v1beta";
function err(code, message){ const e=new Error(message||code); e.code=code; return e; }

async function blobToB64(b){
  const buf = new Uint8Array(await b.arrayBuffer()); let s="";
  for(let i=0;i<buf.length;i+=0x8000) s+=String.fromCharCode.apply(null, buf.subarray(i,i+0x8000));
  return btoa(s);
}
function pickModel(list){
  const names = list.map(m=>m.name.replace(/^models\//,""))
    .filter(n=>/flash/.test(n) && !/(lite|image|tts|live|audio|embed|exp|thinking|8b|native)/.test(n));
  const score = n => { const v=parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/)||[])[1]||"0"); return v*10 - (/preview/.test(n)?3:0) - (/-\d{3}$/.test(n)?1:0); };
  names.sort((a,b)=>score(b)-score(a));
  return names[0] || "gemini-2.5-flash";
}
async function listModels(key){
  const r = await fetch(API+"/models?pageSize=200", {headers:{"x-goog-api-key":key}});
  if(r.status===400||r.status===401||r.status===403) throw err("bad_key","La clave de Gemini no es válida.");
  if(!r.ok) throw err("unavailable","No se pudo contactar con Gemini ("+r.status+").");
  const j = await r.json();
  return (j.models||[]).filter(m=>(m.supportedGenerationMethods||[]).includes("generateContent"));
}
async function testKey(key){
  const models = await listModels(key);
  const model = pickModel(models);
  setCfg({key, model});
  return model;
}
window.MLGemini = { testKey, listModels };
/* llamadas a Gemini de hoy, para vigilar el saldo */
window.MLUso = {
  _k(){ const d=new Date(); return "ml_uso_"+d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate(); },
  hoy(){ try{ return JSON.parse(localStorage.getItem(this._k())||'{"busquedas":0,"llamadas":0}'); }catch(e){ return {busquedas:0,llamadas:0}; } },
  sumar(busqueda){ const u=this.hoy(); if(busqueda) u.busquedas++; else u.llamadas++; try{ localStorage.setItem(this._k(), JSON.stringify(u)); }catch(e){} }
};

function pickPro(list){
  const names=list.map(m=>m.name.replace(/^models\//,"")).filter(n=>/pro/.test(n) && /gemini/.test(n) && !/(image|tts|live|audio|embed|vision)/.test(n));
  const score=n=>{ const v=parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/)||[])[1]||"0"); return v*10-(/preview|exp/.test(n)?3:0); };
  names.sort((a,b)=>score(b)-score(a)); return names[0]||"";
}
async function gemini({contents, json=false, search=false, system, heavy=false}){
  const c = cfg();
  if(!c.key) throw err("no_key","Falta la clave de Gemini.");
  let model = c.model || "gemini-2.5-flash";
  if(heavy && c.pago && c.calidad==="pro"){
    if(!c.modelPro){ try{ const mp=pickPro(await listModels(c.key)); if(mp) setCfg({modelPro:mp}); }catch(e){} }
    model = cfg().modelPro || model;
  }
  const body = { contents };
  if(system) body.systemInstruction = {parts:[{text:system}]};
  if(search) body.tools = [{google_search:{}}];
  if(json && !search) body.generationConfig = {responseMimeType:"application/json"};
  let r, lastStatus=0;
  for(let attempt=0; attempt<3; attempt++){
    r = await fetch(API+"/models/"+encodeURIComponent(model)+":generateContent", {
      method:"POST", headers:{"Content-Type":"application/json","x-goog-api-key":c.key}, body:JSON.stringify(body)
    }).catch(()=>null);
    if(!r){ lastStatus=0; await new Promise(z=>setTimeout(z,1200)); continue; }
    lastStatus=r.status;
    if(r.status===503 || r.status===500){ await new Promise(z=>setTimeout(z,1500*(attempt+1))); continue; }
    break;
  }
  if(!r) throw err("offline","Sin conexión a internet.");
  if(r.status===429) throw err("rate_limited","Has llegado al límite gratuito de Gemini por ahora. Espera un minuto.");
  if(r.status===400||r.status===401||r.status===403){
    let m=""; try{ m=(await r.json()).error.message; }catch(e){}
    if(/API key/i.test(m)) throw err("bad_key","La clave de Gemini no es válida.");
    if(r.status===404 || /not found|not supported/i.test(m)){ setCfg({model:""}); }
    throw err("bad_request", m||("Error "+r.status));
  }
  if(r.status===404){ // modelo retirado: elegir otro y reintentar una vez
    const nm = pickModel(await listModels(c.key)); setCfg({model:nm});
    if(nm!==model) return gemini({contents,json,search,system,heavy});
    throw err("bad_request","Modelo no disponible");
  }
  if(!r.ok) throw err("unavailable","Gemini no responde ("+lastStatus+"). Inténtalo de nuevo.");
  MLUso.sumar(search);
  const j = await r.json();
  const cand = (j.candidates||[])[0];
  if(!cand) throw err("blocked","Gemini no ha devuelto respuesta.");
  const text = ((cand.content||{}).parts||[]).map(p=>p.text||"").join("");
  const gm = cand.groundingMetadata || {};
  const fuentes = (gm.groundingChunks||[]).map(x=>x.web).filter(Boolean).map(w=>({titulo:w.title||w.domain||"", url:w.uri}));
  return {text, fuentes};
}
function parseJSON(t){
  try{ return JSON.parse(t); }catch(e){}
  const a=t.indexOf("{"), b=t.lastIndexOf("}");
  if(a>=0 && b>a){ try{ return JSON.parse(t.slice(a,b+1)); }catch(e){} }
  throw err("bad_json","Respuesta de la IA no válida.");
}
async function toContents(input, images, pdf){
  let msgs = typeof input==="string" ? [{role:"user",content:input}] : input.slice();
  const contents = msgs.map(m=>({role: m.role==="assistant"?"model":"user", parts:[{text:String(m.content)}]}));
  if(pdf){ contents[contents.length-1].parts.unshift({inline_data:{mime_type:"application/pdf", data:await blobToB64(pdf)}}); }
  if(images && images.length){
    const last = contents[contents.length-1];
    for(const b of images) last.parts.push({inline_data:{mime_type:b.type||"image/jpeg", data:await blobToB64(b)}});
  }
  return contents;
}
const sample = async function(input, opts={}){
  const res = await gemini({contents: await toContents(input, opts.images, opts.pdf)});
  if(opts.onText) try{ opts.onText({text:res.text, delta:res.text}); }catch(e){}
  return {text:res.text, truncated:false};
};
sample.json = async function(input, opts={}){
  const res = await gemini({contents: await toContents(input, opts.images, opts.pdf), json:true, heavy: opts.modelTier==="default"});
  return parseJSON(res.text);
};
sample.limits = async ()=>({images:true});
sample.search = async function(prompt){ return gemini({contents: await toContents(prompt), search:true}); };

/* ---------------- voz (TTS) ---------------- */
function makeTts(){
  const T = P.TextToSpeech;
  const hasWeb = !!window.speechSynthesis;
  if(!T && !hasWeb) return null;
  let rate = 1, stateCbs=[], lineCbs=[], token=0, state="idle";
  const emit=(s,reason)=>{ state=s; stateCbs.forEach(f=>{ try{ f({state:s,reason}); }catch(e){} }); };
  async function say(text){
    if(T) return T.speak({text, lang:"es-ES", rate, pitch:1, volume:1, category:"playback"});
    return new Promise((res,rej)=>{ const u=new SpeechSynthesisUtterance(text); u.lang="es-ES"; u.rate=rate; u.onend=res; u.onerror=rej; speechSynthesis.speak(u); });
  }
  return {
    async speak(input, opts={}){
      if(opts.rate) rate=opts.rate;
      const lines = Array.isArray(input) ? input : [{text:String(input)}];
      const my=++token; emit("speaking");
      try{
        for(const l of lines){
          if(my!==token) throw {code:"viewer_stopped"};
          lineCbs.forEach(f=>{ try{ f({line:l, id:l.id}); }catch(e){} });
          await say(String(l.text||"").slice(0,3900));
        }
        if(my===token) emit("idle","completed");
      }catch(e){ if(my===token) emit("idle","viewer_stopped"); throw e&&e.code? e : {code:"viewer_stopped"}; }
    },
    stop(){ token++; try{ T? T.stop() : speechSynthesis.cancel(); }catch(e){} emit("idle","viewer_stopped"); },
    setRate(r){ rate=r; },
    onState(f){ stateCbs.push(f); },
    onLine(f){ lineCbs.push(f); },
    onPosition(){}, pause(){}, resume(){}
  };
}

/* ---------------- dictado ---------------- */
function makeDict(){
  const S = P.SpeechRecognition;
  if(!S) return null;
  let partialCbs=[], finalCbs=[], stateCbs=[], last="", listening=false, hooked=false;
  const emitState=(s,reason)=>stateCbs.forEach(f=>{ try{ f({state:s,reason}); }catch(e){} });
  function finish(reason){
    if(!listening) return; listening=false;
    if(last) finalCbs.forEach(f=>{ try{ f({text:last}); }catch(e){} });
    last=""; emitState("idle", reason||"stopped");
  }
  async function hook(){
    if(hooked) return; hooked=true;
    await S.addListener("partialResults", d=>{ const t=(d.matches||[])[0]||""; last=t; partialCbs.forEach(f=>{ try{ f({text:t}); }catch(e){} }); });
    await S.addListener("listeningState", d=>{ if(d.status==="stopped") finish("stopped"); });
  }
  return {
    async start(){
      const av = await S.available().catch(()=>({available:false}));
      if(!av.available) throw {code:"not_available"};
      const p = await S.requestPermissions();
      if(p.speechRecognition!=="granted") throw {code:"not_granted"};
      await hook(); last=""; listening=true; emitState("listening");
      try{ await S.start({language:"es-ES", partialResults:true, popup:false, maxResults:1}); }
      catch(e){ listening=false; emitState("idle","error"); throw e; }
    },
    async stop(){ try{ await S.stop(); }catch(e){} finish("stopped"); },
    onPartial(f){ partialCbs.push(f); }, onFinal(f){ finalCbs.push(f); }, onState(f){ stateCbs.push(f); }
  };
}

/* ---------------- base de datos local (IndexedDB, con migración desde localStorage) ---------------- */
const PFX="ml_db:";
const KV = (()=>{
  const hasIDB = typeof indexedDB!=="undefined";
  let dbp=null;
  function open(){
    if(dbp) return dbp;
    dbp = new Promise((res,rej)=>{ const r=indexedDB.open("mesalista",1); r.onupgradeneeded=()=>r.result.createObjectStore("kv"); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); })
      .then(async d=>{ // pasar lo que hubiera en localStorage
        try{ if(!localStorage.getItem("ml_idb_migrado")){
          const keys=[]; for(let i=0;i<localStorage.length;i++){ const k=localStorage.key(i); if(k&&k.startsWith(PFX)) keys.push(k); }
          await new Promise((res,rej)=>{ const t=d.transaction("kv","readwrite"); const s=t.objectStore("kv"); keys.forEach(k=>{ try{ s.put(JSON.parse(localStorage.getItem(k)), k.slice(PFX.length)); }catch(e){} }); t.oncomplete=res; t.onerror=()=>rej(t.error); });
          keys.forEach(k=>localStorage.removeItem(k)); localStorage.setItem("ml_idb_migrado","1");
        } }catch(e){ console.warn("migración", e); }
        return d; });
    return dbp;
  }
  function req(mode, fn){ return open().then(d=>new Promise((res,rej)=>{ const t=d.transaction("kv",mode); const r=fn(t.objectStore("kv")); t.oncomplete=()=>res(r&&r.result); t.onerror=()=>rej(t.error); t.onabort=()=>rej(t.error||new Error("abort")); })); }
  if(!hasIDB){ // reserva: localStorage
    return {
      get: async k=>{ const r=localStorage.getItem(PFX+k); return r? JSON.parse(r) : undefined; },
      set: async (k,v)=>{ localStorage.setItem(PFX+k, JSON.stringify(v)); },
      del: async k=>{ localStorage.removeItem(PFX+k); },
      list: async p=>{ const out=[]; for(let i=0;i<localStorage.length;i++){ const k=localStorage.key(i); if(k&&k.startsWith(PFX+p)) out.push([k.slice(PFX.length), JSON.parse(localStorage.getItem(k))]); } return out; },
      all: async ()=>KV.list("")
    };
  }
  return {
    get: k=>req("readonly", s=>s.get(k)),
    set: (k,v)=>req("readwrite", s=>s.put(v,k)),
    del: k=>req("readwrite", s=>s.delete(k)),
    list: async p=>{ const range=IDBKeyRange.bound(p, p+"\uffff"); const [ks,vs]=await Promise.all([req("readonly",s=>s.getAllKeys(range)), req("readonly",s=>s.getAll(range))]); return (ks||[]).map((k,i)=>[k,vs[i]]); },
    all: async ()=>{ const [ks,vs]=await Promise.all([req("readonly",s=>s.getAllKeys()), req("readonly",s=>s.getAll())]); return (ks||[]).map((k,i)=>[k,vs[i]]); }
  };
})();
window.MLKV = KV;
function mkSnap(path, data){ return {id:path.split("/").pop(), exists: data!==undefined && data!==null, data:()=>data, metadata:{fromCache:false,hasPendingWrites:false}}; }
function docRef(path){
  return {
    id:path.split("/").pop(), path,
    async get(){ return mkSnap(path, await KV.get(path)); },
    async set(d){ try{ await KV.set(path, JSON.parse(JSON.stringify(d))); }catch(e){ throw err("quota_exceeded","El móvil no tiene más espacio para la app."); } },
    async update(d){ const cur=await KV.get(path); if(cur===undefined) throw err("invalid_argument"); return this.set(Object.assign({}, cur, d)); },
    async delete(){ await KV.del(path); },
    collection(sub){ return colRef(path+"/"+sub); },
    onSnapshot(next){ this.get().then(next); return ()=>{}; }
  };
}
function colRef(path, filters=[], lim=1000){
  const q = {
    path,
    doc(id){ return docRef(path+"/"+(id||("d"+Date.now().toString(36)+Math.random().toString(36).slice(2,7)))); },
    async add(d){ const r=q.doc(); await r.set(d); return r; },
    where(f,op,v){ return colRef(path, filters.concat([[f,op,v]]), lim); },
    orderBy(){ return q; },
    limit(n){ return colRef(path, filters, n); },
    async get(){
      const rows=(await KV.list(path+"/")).filter(([k])=>!k.slice(path.length+1).includes("/"));
      const docs=rows.filter(([k,d])=>filters.every(([f,op,v])=> op==="==" ? (d||{})[f]===v : true)).map(([k,d])=>mkSnap(k,d)).slice(0,lim);
      return {docs, size:docs.length, empty:!docs.length, docChanges:()=>[], metadata:{fromCache:false,hasPendingWrites:false}};
    },
    onSnapshot(next){ q.get().then(next); return ()=>{}; }
  };
  return q;
}
/* copia de seguridad: localStorage + base de datos */
window.MLBackup = {
  async dump(){ const ls={}; for(let i=0;i<localStorage.length;i++){ const k=localStorage.key(i); if(k!=="ml_ajustes") ls[k]=localStorage.getItem(k); } return JSON.stringify({v:2, ls, db:await KV.all()}); },
  async restore(text){ const o=JSON.parse(text);
    if(o.v===2){ Object.entries(o.ls||{}).forEach(([k,v])=>localStorage.setItem(k,v)); for(const [k,v] of (o.db||[])) await KV.set(k,v); }
    else { for(const [k,v] of Object.entries(o)){ if(k.startsWith(PFX)) await KV.set(k.slice(PFX.length), JSON.parse(v)); else localStorage.setItem(k,v); } }
  }
};
const db = { doc: docRef, collection: p=>colRef(p) };
const user = { id: async()=>"local", can: async()=>true, canEdit: async()=>true, isOwner: async()=>true };

/* ---------------- BGG (vía HTTP nativo, sin bloqueo CORS) ---------------- */
async function httpGet(url, accept){
  const H = P.CapacitorHttp;
  if(H){ const r = await H.get({url, headers:{"Accept": accept||"text/html"}, responseType:"text"}); return {status:r.status, text: typeof r.data==="string"? r.data : JSON.stringify(r.data)}; }
  const r = await fetch(url,{headers:{"Accept":accept||"text/html"}}); return {status:r.status, text: await r.text()};
}
async function bggCollectionOficial(username, onMsg){
  onMsg && onMsg("Pidiendo tu colección a BGG (API oficial)…");
  const d=await xmlGet("collection?username="+encodeURIComponent(username.trim())+"&own=1&stats=1");
  const er=d.querySelector("errors error message"); if(er) throw err("bgg_empty", er.textContent);
  const out=[...d.querySelectorAll("items > item")].map(it=>{ const s=it.querySelector("stats");
    const im=((it.querySelector("image")||it.querySelector("thumbnail")||{}).textContent||"").trim();
    return { nombre:(it.querySelector("name")||{}).textContent.trim(), bggId:it.getAttribute("objectid"), anio:Number((it.querySelector("yearpublished")||{}).textContent)||null,
      img: im, minJ: s? Number(s.getAttribute("minplayers"))||null : null, maxJ: s? Number(s.getAttribute("maxplayers"))||null : null,
      tiempo: s? Number(s.getAttribute("playingtime"))||null : null, partidas:Number((it.querySelector("numplays")||{}).textContent)||0,
      expansion: it.getAttribute("subtype")==="boardgameexpansion" }; });
  if(!out.length) throw err("bgg_empty","Esa colección está vacía o es privada.");
  return out;
}
async function bggCollection(username, onMsg){
  if(bggToken()) return bggCollectionOficial(username, onMsg);
  const u = encodeURIComponent(username.trim());
  onMsg && onMsg("Leyendo tu colección de BGG…");
  const r = await httpGet("https://boardgamegeek.com/collection/user/"+u+"?own=1&subtype=boardgame&ff=1");
  if(r.status!==200) throw err("bgg","BGG ha respondido con error "+r.status+".");
  const doc = new DOMParser().parseFromString(r.text, "text/html");
  const rows=[...doc.querySelectorAll('tr[id^="row_"]')]; const seen=new Set(); const out=[];
  rows.forEach(row=>{ const a=row.querySelector("a.primary"); if(!a) return; const id=(a.getAttribute("href")||"").split("/")[2]; if(!id||seen.has(id)) return; seen.add(id);
    const y=row.querySelector(".smallerfont.dull"); out.push({nombre:a.textContent.trim(), bggId:id, anio:Number((y?y.textContent:"").replace(/\D/g,""))||null}); });
  if(!out.length){
    if(/captcha|challenge|cf-/i.test(r.text)) throw err("bgg","BGG ha bloqueado la petición. Usa el CSV.");
    throw err("bgg_empty","No he encontrado juegos en esa colección (¿el usuario es correcto y la colección es pública?).");
  }
  let i=0, done=0;
  async function worker(){ while(i<out.length){ const g=out[i++]; try{
    const x = await httpGet("https://api.geekdo.com/api/geekitems?objectid="+g.bggId+"&objecttype=thing");
    const it = JSON.parse(x.text).item; const im=(it.images||{}).previewthumb||it.imageurl||""; g.img=/pic1657689/.test(im)?"":im; g.minJ=Number(it.minplayers)||null; g.maxJ=Number(it.maxplayers)||null; g.tiempo=Number(it.maxplaytime)||Number(it.minplaytime)||null;
    if(it.subtype==="boardgameexpansion") g.expansion=true;
  }catch(e){} done++; onMsg && onMsg("Completando datos "+done+" de "+out.length); } }
  await Promise.all([worker(),worker(),worker(),worker()]);
  return out;
}
function bggToken(){ return (cfg().bggToken||"").replace(/^\s*(authorization:\s*)?bearer\s+/i,"").trim(); }
/* ---------------- servidor en tu ordenador ---------------- */
window.MLSrv = {
  conf(){ const c=cfg(); const u=String(c.srvUrl||"").trim().replace(/\/+$/,""); return u && c.srvClave ? {url:/^https?:\/\//i.test(u)? u : "http://"+u, clave:String(c.srvClave).trim()} : null; },
  async http(metodo, ruta, cuerpo, opts){
    opts=opts||{}; const c=opts.conf||this.conf(); if(!c) throw err("sin_servidor","Falta la dirección del servidor.");
    const headers={"x-clave":c.clave}; if(cuerpo) headers["Content-Type"]="application/json";
    const url=c.url+ruta; const CH=P.CapacitorHttp||(Cap&&Cap.Plugins&&Cap.Plugins.CapacitorHttp);
    let status, data;
    try{
      if(isNative && CH && CH.request){ const r=await CH.request({url, method:metodo, headers, data:cuerpo||undefined, connectTimeout:8000, readTimeout:opts.largo?120000:20000, responseType:"json"}); status=r.status; data=r.data; if(typeof data==="string"){ try{ data=JSON.parse(data); }catch(e){} } }
      else{ const r=await fetch(url,{method:metodo, headers, body:cuerpo? JSON.stringify(cuerpo):undefined, signal:AbortSignal.timeout(opts.largo?120000:20000)}); status=r.status; try{ data=await r.json(); }catch(e){ data=null; } }
    }catch(e){ throw err("sin_conexion","No llego al servidor: ¿está encendido y en la misma red (o con Tailscale)?"); }
    if(status===401) throw err("clave","La clave del servidor no coincide.");
    if(status<200||status>=300) throw err("servidor","El servidor ha respondido con un error ("+status+").");
    return data;
  },
  async probar(url, clave){
    const c={url:/^https?:\/\//i.test(url)? url.replace(/\/+$/,"") : "http://"+url.replace(/\/+$/,""), clave};
    const p=await this.http("GET","/ping",null,{conf:c}); if(!p||p.app!=="mesalista") throw err("servidor","Ahí no hay un servidor de Mesa Lista.");
    return this.http("GET","/estado",null,{conf:c});
  }
};

window.MLBggProbar = async function(){ const d=await xmlGet("thing?id=13"); const n=d.querySelector('item name[type="primary"]'); if(!n) throw err("bgg","BGG no ha devuelto datos"); return n.getAttribute("value"); };
async function xmlGet(path){
  const url="https://boardgamegeek.com/xmlapi2/"+path; const H=P.CapacitorHttp; const hdr={"Authorization":"Bearer "+bggToken()};
  for(let i=0;i<6;i++){
    let st, tx;
    if(H){ const r=await H.get({url, headers:hdr, responseType:"text"}); st=r.status; tx=typeof r.data==="string"? r.data : String(r.data); }
    else { const r=await fetch(url,{headers:hdr}); st=r.status; tx=await r.text(); }
    if(st===202 || st===429){ await new Promise(z=>setTimeout(z,2500*(i+1))); continue; }
    if(st===401||st===403) throw err("bgg_token","El token de BGG no es válido.");
    if(st!==200) throw err("bgg","BGG ha respondido con error "+st+".");
    return new DOMParser().parseFromString(tx,"text/xml");
  }
  throw err("bgg","BGG está tardando demasiado. Prueba en un rato.");
}
function xmlItem(it){
  const v=(sel)=>{ const e=it.querySelector(sel); return e? (e.getAttribute("value")||e.textContent||"").trim() : ""; };
  const name=(it.querySelector('name[type="primary"]')||it.querySelector("name"));
  const im=(it.querySelector("image")||it.querySelector("thumbnail")||{}).textContent||"";
  return { bggId:it.getAttribute("id")||it.getAttribute("objectid"), nombre: name? (name.getAttribute("value")||name.textContent).trim() : "",
    img: im.trim(), minJ:Number(v("minplayers"))||null, maxJ:Number(v("maxplayers"))||null, tiempo:Number(v("playingtime")||v("maxplaytime"))||null,
    anio:Number(v("yearpublished"))||null, expansion: it.getAttribute("type")==="boardgameexpansion" || it.getAttribute("subtype")==="boardgameexpansion" };
}
async function bggItemsOficial(ids){
  const out={};
  for(let i=0;i<ids.length;i+=20){ const d=await xmlGet("thing?id="+ids.slice(i,i+20).join(","));
    d.querySelectorAll("items > item").forEach(it=>{ const x=xmlItem(it); out[x.bggId]=x; }); }
  return out;
}
async function bggItem(id){
  if(bggToken()){ const r=(await bggItemsOficial([id]))[id]; return r? Object.assign(r,{img:/pic1657689/.test(r.img)? "" : r.img}) : null; } // con token: solo la API oficial
  const x = await httpGet("https://api.geekdo.com/api/geekitems?objectid="+encodeURIComponent(id)+"&objecttype=thing", "application/json");
  const it = JSON.parse(x.text).item || {};
  const im = (it.images||{}).previewthumb || it.imageurl || "";
  return { img: /pic1657689/.test(im)? "" : im, minJ:Number(it.minplayers)||null, maxJ:Number(it.maxplayers)||null,
           tiempo:Number(it.maxplaytime)||Number(it.minplaytime)||null, anio:Number(it.yearpublished)||null, expansion: it.subtype==="boardgameexpansion" };
}
async function bggSearch(name){
  if(bggToken()){ try{ const d=await xmlGet("search?type=boardgame&query="+encodeURIComponent(name)); const items=[...d.querySelectorAll("item")];
    const nn=s=>String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
    const ex=items.find(i=>nn((i.querySelector("name")||{getAttribute:()=>""}).getAttribute("value"))===nn(name)); const f=ex||items[0]; return f? f.getAttribute("id") : null; }catch(e){ if(e.code==="bgg_token") throw e; return null; } }
  const x = await httpGet("https://boardgamegeek.com/search/boardgame?q="+encodeURIComponent(name)+"&nosession=1&showcount=5", "application/json");
  const items = (JSON.parse(x.text).items||[]);
  const n = s=>String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
  const exact = items.find(i=>n(i.name)===n(name));
  return (exact||items[0]||{}).objectid || null;
}
async function bggDetails(id){
  const clean=s=>String(s||"").replace(/<[^>]+>/g," ").replace(/&#10;/g,"\n").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#039;|&#39;/g,"'").replace(/&mdash;/g,"—").replace(/&ndash;/g,"-").replace(/&[a-z]+;/g," ").replace(/[ \t]+/g," ").trim();
  if(bggToken()){
    try{ const d=await xmlGet("thing?id="+encodeURIComponent(id)+"&stats=1"); const it=d.querySelector("items > item");
      if(it){ const v=s=>{ const e=it.querySelector(s); return e? (e.getAttribute("value")||e.textContent||"").trim() : ""; };
        const links=t=>[...it.querySelectorAll('link[type="'+t+'"]')].map(l=>l.getAttribute("value")).slice(0,12);
        return { desc:clean(v("description")).slice(0,4000), cats:links("boardgamecategory"), mecs:links("boardgamemechanic"), dis:links("boardgamedesigner").slice(0,3),
          minJ:Number(v("minplayers"))||null, maxJ:Number(v("maxplayers"))||null, minT:Number(v("minplaytime"))||null, maxT:Number(v("maxplaytime"))||null, edad:Number(v("minage"))||null, anio:Number(v("yearpublished"))||null,
          nota:Number(v("statistics ratings average"))||null, peso:Number(v("statistics ratings averageweight"))||null }; } }catch(e){ throw e; }
    throw err("bgg","BGG no tiene datos de ese juego.");
  }
  const x=await httpGet("https://api.geekdo.com/api/geekitems?objectid="+encodeURIComponent(id)+"&objecttype=thing","application/json");
  const it=JSON.parse(x.text).item||{}; const L=it.links||{}; const names=k=>(L[k]||[]).map(o=>o.name).filter(Boolean);
  const out={ desc:clean(it.description).slice(0,4000), cats:names("boardgamecategory").slice(0,12), mecs:names("boardgamemechanic").slice(0,12), dis:names("boardgamedesigner").slice(0,3),
    minJ:Number(it.minplayers)||null, maxJ:Number(it.maxplayers)||null, minT:Number(it.minplaytime)||null, maxT:Number(it.maxplaytime)||null, edad:Number(it.minage)||null, anio:Number(it.yearpublished)||null, nota:null, peso:null };
  try{ const y=await httpGet("https://api.geekdo.com/api/dynamicinfo?objectid="+encodeURIComponent(id)+"&objecttype=thing","application/json");
    const s=((JSON.parse(y.text).item||{}).stats)||{}; out.nota=Number(s.average)||null; out.peso=Number(s.avgweight)||null; }catch(e){}
  return out;
}
async function bggItems(ids){ if(bggToken()){ const o=await bggItemsOficial(ids); Object.values(o).forEach(r=>{ if(/pic1657689/.test(r.img)) r.img=""; }); return o; } const o={}; for(const id of ids){ try{ o[id]=await bggItem(id); }catch(e){} } return o; }
window.MLBgg = { collection: bggCollection, item: bggItem, items: bggItems, search: bggSearch, details: bggDetails, oficial: ()=>!!bggToken() };

/* ---------------- enlaces externos y compartir ---------------- */
document.addEventListener("click", e=>{
  const a = e.target.closest && e.target.closest('a[href^="http"]');
  if(!a) return;
  e.preventDefault();
  if(P.Browser) P.Browser.open({url:a.href}).catch(()=>{ window.open(a.href,"_system"); });
  else window.open(a.href,"_blank");
}, true);
window.MLShare = async function(title, text){
  if(P.Share){ try{ await P.Share.share({title, text, dialogTitle:"Compartir"}); return true; }catch(e){ return false; } }
  if(navigator.share){ try{ await navigator.share({title,text}); return true; }catch(e){} }
  return false;
};

/* compartir un archivo (PDF, imagen, JSON) */
function blobToB64(blob){ return new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(String(r.result).split(",")[1]||""); r.onerror=()=>rej(r.error); r.readAsDataURL(blob); }); }
window.MLShareFile = async function(name, blob, title){
  if(P.Filesystem && P.Share){
    try{
      const w = await P.Filesystem.writeFile({path:name, data: await blobToB64(blob), directory:"CACHE"});
      await P.Share.share({title, files:[w.uri], dialogTitle:"Compartir"});
      return true;
    }catch(e){ if(/cancel/i.test(String(e&&e.message))) return true; console.warn("share file", e); }
  }
  try{ const f=new File([blob], name, {type:blob.type}); if(navigator.canShare && navigator.canShare({files:[f]})){ await navigator.share({title, files:[f]}); return true; } }catch(e){}
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href), 4000);
  return true;
};

/* imagen remota como dataURL (para dibujar portadas en PDF sin «contaminar» el canvas) */
window.MLImg = {
  async dataUrl(url){
    if(!url) return null;
    try{
      if(P.CapacitorHttp){
        const r = await P.CapacitorHttp.get({url, responseType:"blob", headers:{"User-Agent":"MesaLista/1.0"}});
        if(r.status===200 && r.data){ const ct=(r.headers&&(r.headers["Content-Type"]||r.headers["content-type"]))||"image/jpeg"; return "data:"+ct.split(";")[0]+";base64,"+String(r.data).replace(/\s+/g,""); }
        return null;
      }
      const res = await fetch(url, {mode:"cors"}); if(!res.ok) return null;
      const b = await res.blob(); return await new Promise(ok=>{ const fr=new FileReader(); fr.onload=()=>ok(fr.result); fr.onerror=()=>ok(null); fr.readAsDataURL(b); });
    }catch(e){ return null; }
  }
};

/* copia automática en Documentos/MesaLista del móvil */
window.MLCopia = {
  async guardar(texto, nombre){
    if(!P.Filesystem) throw err("offline","Solo en el móvil");
    const w = await P.Filesystem.writeFile({path:"MesaLista/"+nombre, data:texto, directory:"DOCUMENTS", encoding:"utf8", recursive:true});
    try{ const d = await P.Filesystem.readdir({path:"MesaLista", directory:"DOCUMENTS"});
      const viejas = (d.files||[]).map(f=>typeof f==="string"? f : f.name).filter(n=>/^Copia Mesa Lista .*\.json$/.test(n)).sort().reverse().slice(4);
      for(const n of viejas){ try{ await P.Filesystem.deleteFile({path:"MesaLista/"+n, directory:"DOCUMENTS"}); }catch(e){} } }catch(e){}
    return w.uri;
  }
};

/* actualizaciones sin reinstalar: el código web nuevo se descarga solo y se aplica al salir de la app */
if(P.CapacitorUpdater){ try{ P.CapacitorUpdater.notifyAppReady().catch(()=>{}); }catch(e){} }
window.MLOta = {
  disponible: ()=>!!(P.CapacitorUpdater && window.ML_NATIVO),
  async info(){ const r = await httpGet("https://github.com/MiguelACG97/Mesa-Lista/releases/latest/download/web.json", "application/json"); if(r.status!==200) throw err("offline","No pude mirar si hay versión nueva"); return JSON.parse(r.text); },
  async preparar(version){ const b = await P.CapacitorUpdater.download({url:"https://github.com/MiguelACG97/Mesa-Lista/releases/download/v"+version+"/web.zip", version}); await P.CapacitorUpdater.next({id:b.id}); return b; },
  async aplicarYa(){ try{ await P.CapacitorUpdater.reload(); }catch(e){} }
};

/* avisos de versión nueva (GitHub Releases) */
window.MLUpdate = {
  url: "https://github.com/MiguelACG97/Mesa-Lista/releases/latest/download/MesaLista.apk",
  actual: ()=> window.ML_VERSION || null,
  async ultima(){
    const r = await httpGet("https://api.github.com/repos/MiguelACG97/Mesa-Lista/releases/latest", "application/vnd.github+json");
    if(r.status!==200) throw err("offline","No pude mirar si hay versión nueva");
    const j = JSON.parse(r.text);
    return { version: String(j.tag_name||"").replace(/^v/,""), fecha: j.published_at||"" };
  },
  esMasNueva(a, b){ const x=String(a||"").split(".").map(Number), y=String(b||"").split(".").map(Number); for(let i=0;i<Math.max(x.length,y.length);i++){ const d=(x[i]||0)-(y[i]||0); if(d) return d>0; } return false; },
  abrir(){ if(P.Browser) return P.Browser.open({url:this.url}).catch(()=>window.open(this.url,"_system")); window.open(this.url,"_blank"); }
};

/* trabajar en segundo plano (servicio de Android con notificación) */
window.MLFondo = {
  iniciar(titulo, texto){ if(P.SegundoPlano) P.SegundoPlano.iniciar({titulo, texto}).catch(e=>console.warn("fondo", e)); },
  actualizar(titulo, texto, hecho, total){ if(P.SegundoPlano) P.SegundoPlano.actualizar({titulo, texto, hecho:hecho||0, total:total||0}).catch(()=>{}); },
  parar(){ if(P.SegundoPlano) P.SegundoPlano.parar().catch(()=>{}); },
  avisar(titulo, texto){ if(P.SegundoPlano) P.SegundoPlano.avisar({titulo, texto}).catch(()=>{}); },
  async estado(){ if(!P.SegundoPlano) return null; try{ return await P.SegundoPlano.estado(); }catch(e){ return null; } },
  pedirBateria(){ return P.SegundoPlano ? P.SegundoPlano.pedirBateria().catch(()=>{}) : Promise.resolve(); },
  async instalarApk(url, onPct){ if(!P.SegundoPlano) throw err("offline","Solo en el móvil"); let h=null; try{ h=await P.SegundoPlano.addListener("apkProgreso", e=>onPct&&onPct(e.pct)); }catch(e){} try{ return await P.SegundoPlano.instalarApk({url}); } finally{ try{ h&&h.remove(); }catch(e){} } }
};
/* pantalla siempre encendida mientras haga falta (partida guiada, hoja de puntos, temporizador) */
window.MLDespierto = (()=>{
  const motivos=new Set(); let wl=null;
  async function aplicar(){
    const on=motivos.size>0;
    if(P.SegundoPlano){ P.SegundoPlano.pantalla({encendida:on}).catch(()=>{}); return; }
    try{ if(on && !wl && navigator.wakeLock){ wl=await navigator.wakeLock.request("screen"); wl.addEventListener("release",()=>{ wl=null; }); } else if(!on && wl){ await wl.release(); wl=null; } }catch(e){}
  }
  document.addEventListener("visibilitychange", ()=>{ if(document.visibilityState==="visible" && motivos.size) aplicar(); });
  return { pedir(m){ motivos.add(m); aplicar(); }, soltar(m){ if(motivos.delete(m)) aplicar(); }, activo:()=>[...motivos] };
})();

/* ---------------- recibir archivos compartidos (Compartir → Mesa Lista) ---------------- */
window._mlShared = [];
if(P.CapacitorShareTarget){
  P.CapacitorShareTarget.addListener("shareReceived", async ev=>{
    const files=[];
    for(const f of (ev.files||[])){
      try{
        const u = /^[a-z]+:/.test(f.uri) ? f.uri : "file://"+f.uri;
        const r = await fetch(Cap.convertFileSrc(u)); const b = await r.blob();
        const mime = f.mimeType && f.mimeType!=="application/octet-stream" ? f.mimeType : (/\.pdf$/i.test(f.name||"")? "application/pdf" : b.type);
        files.push({blob:new Blob([b],{type:mime}), name:f.name||"archivo", mime});
      }catch(e){ console.warn("share", e); }
    }
    const item={files, texts:ev.texts||[]};
    window._mlShared.push(item);
    window.dispatchEvent(new CustomEvent("ml-shared",{detail:item}));
  });
}

/* ---------------- botón atrás de Android ---------------- */
if(P.App && P.App.addListener){ P.App.addListener("backButton", ()=>{ const ev=new Event("ml-back",{cancelable:true}); if(!window.dispatchEvent(ev)) return; const m=document.querySelector(".modal:not(.hidden)"); if(m){ if(m.id) m.classList.add("hidden"); else m.remove(); return; }
  const home=document.querySelector("#vHome"); if(home && home.classList.contains("hidden")){ document.querySelector("#goHome").click(); } else if(window.MLPrepActiva && window.MLPrepActiva() && P.App.minimizeApp) P.App.minimizeApp(); else if(P.App.exitApp) P.App.exitApp(); }); }

/* ---------------- punto de entrada compatible ---------------- */
const caps = { sample, tts: makeTts(), dictation: makeDict(), db, user };
window.claude = { use: async name => (name in caps ? caps[name] : null) };
window.MLNative = { isNative };
})();
