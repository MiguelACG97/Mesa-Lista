/* Mesa Lista · diagnóstico de conexión con Google. Solo mira; no cambia nada. */
"use strict";
const dns = require("dns"), net = require("net"), https = require("https");
const HOST = "generativelanguage.googleapis.com";
const p = (...a) => console.log(...a);
const ms = t => (Date.now() - t) + " ms";
function tcp(ip, port){ return new Promise(ok => { const t = Date.now(); const s = net.connect({host: ip, port, timeout: 8000});
  s.on("connect", () => { s.destroy(); ok("conecta (" + ms(t) + ")"); }); s.on("timeout", () => { s.destroy(); ok("NO conecta: tiempo agotado"); }); s.on("error", e => ok("NO conecta: " + (e.code || e.message))); }); }
function web(family){ return new Promise(ok => { const t = Date.now();
  const req = https.request({hostname: HOST, path: "/v1beta/models?pageSize=1", method: "GET", family, agent: false, timeout: 15000}, res => { res.resume(); res.on("end", () => ok("responde HTTP " + res.statusCode + " (" + ms(t) + ")" + (res.statusCode === 403 ? ": es lo normal sin clave, hay conexión" : ""))); });
  req.on("timeout", () => { req.destroy(); ok("NO responde: tiempo agotado"); }); req.on("error", e => ok("NO responde: " + (e.code || e.message))); req.end(); }); }
(async () => {
  p("=== Diagnóstico de Mesa Lista ===");
  p("Node:", process.version, "| sistema:", process.platform, process.arch);
  const prox = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "ALL_PROXY"].filter(k => process.env[k]).map(k => k + "=" + process.env[k]);
  p("Variables de proxy:", prox.length ? prox.join(" ") : "ninguna");
  let v4 = [], v6 = [];
  try{ v4 = await dns.promises.resolve4(HOST); }catch(e){ p("DNS IPv4: falla (" + (e.code || e.message) + ")"); }
  try{ v6 = await dns.promises.resolve6(HOST); }catch(e){ p("DNS IPv6: falla (" + (e.code || e.message) + ")"); }
  p("Direcciones IPv4:", v4.slice(0, 3).join(", ") || "ninguna");
  p("Direcciones IPv6:", v6.slice(0, 2).join(", ") || "ninguna");
  if(v4[0]) p("Conexión TCP IPv4 " + v4[0] + ":443 ->", await tcp(v4[0], 443));
  if(v6[0]) p("Conexión TCP IPv6 [" + v6[0] + "]:443 ->", await tcp(v6[0], 443));
  p("HTTPS por IPv4 ->", await web(4));
  p("HTTPS por IPv6 ->", await web(6));
  try{ const t = Date.now(); const r = await fetch("https://" + HOST + "/v1beta/models?pageSize=1", {signal: AbortSignal.timeout(15000)}); p("fetch de Node -> HTTP " + r.status + " (" + ms(t) + ")"); }
  catch(e){ p("fetch de Node -> FALLA:", (e.cause && (e.cause.code || e.cause.message)) || e.message); }
  p("=== Fin. Copia todo lo de arriba y pásaselo a Claude ===");
})();
