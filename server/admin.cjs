"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");
const base = "/netflix-subtitles/admin";
const hash = token => createHash("sha256").update(token).digest("hex");
const today = () => new Date().toISOString().slice(0, 10);
const natural = n => Number.isSafeInteger(n) && n >= 0;

async function openAdmin(config, onChange) {
  const file = path.join(config.cache, "film-limits.json");
  let state = { defaultLimit:0, concurrency:2, users:[{id:"default", name:"默认用户", limit:null}], date:"", films:{} };
  try { state = JSON.parse(await fs.readFile(file, "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  let writes = Promise.resolve();
  function edit(change) {
    const run = writes.then(async () => {
      const next = structuredClone(state);
      const result = change(next);
      if (result === false) return;
      await fs.writeFile(file + ".tmp", JSON.stringify(next), { mode:0o600 });
      await fs.rename(file + ".tmp", file);
      state = next;
      onChange();
    });
    writes = run.catch(() => {});
    return run;
  }
  function identify(authorization) {
    if (!authorization?.startsWith("Bearer ")) return null;
    const token = authorization.slice(7);
    const digest = hash(token);
    if (config.token && timingSafeEqual(Buffer.from(digest),Buffer.from(hash(config.token)))) return "default";
    return state.users.find(user => user.digest === digest)?.id;
  }
  function reserve(id, film) {
    return edit(next => {
      const date = today();
      if (next.date !== date) { next.date = date; next.films = {}; }
      const films = next.films[id] ||= [];
      if (films.includes(film)) return false;
      const limit = next.users.find(user => user.id === id).limit ?? next.defaultLimit;
      if (limit && films.length >= limit) throw Error("daily_limit");
      films.push(film);
    });
  }
  function snapshot() {
    return { defaultLimit:state.defaultLimit, concurrency:state.concurrency, date:today(),
      users:state.users.map(({id,name,limit}) => ({id,name,limit,used:state.date === today() ? state.films[id]?.length || 0 : 0})) };
  }
  async function route(req, res) {
    const json = (status, data) => { res.writeHead(status, {"Content-Type":"application/json; charset=utf-8"}); res.end(JSON.stringify(data)); };
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const assets = new Map([[base,["admin.html","text/html"]],[base+"/",["admin.html","text/html"]],[base+"/app.js",["admin.js","text/javascript"]],[base+"/style.css",["admin.css","text/css"]]]);
    try {
      if (req.method === "GET" && assets.has(req.url)) {
        const [name,type] = assets.get(req.url);
        const body = await fs.readFile(path.join(__dirname,name));
        res.writeHead(200,{"Content-Type":type+"; charset=utf-8"}); res.end(body); return;
      }
      if (req.url !== base+"/settings") return json(404,{error:"not_found"});
      if (!config.adminToken || !timingSafeEqual(Buffer.from(hash(req.headers.authorization || "")),Buffer.from(hash("Bearer "+config.adminToken)))) return json(403,{error:"auth"});
      if (req.method === "GET") return json(200,snapshot());
      if (req.method !== "POST") return json(405,{error:"method"});
      let body = "";
      for await (const chunk of req) { body += chunk.toString("binary"); if (body.length > 4096) return json(413,{error:"invalid"}); }
      const input = JSON.parse(Buffer.from(body,"binary").toString("utf8"));
      let token;
      await edit(next => {
        if (input?.action === "settings" && natural(input.defaultLimit) && natural(input.concurrency) && input.concurrency > 0) {
          next.defaultLimit = input.defaultLimit; next.concurrency = input.concurrency; return;
        }
        if (!input || !(input.limit === null || natural(input.limit))) throw Error("invalid");
        if (input.action === "user") {
          const user = next.users.find(u => u.id === input.id);
          if (!user) throw Error("invalid");
          user.limit = input.limit; return;
        }
        if (input.action !== "create" || typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 80) throw Error("invalid");
        token = randomBytes(32).toString("hex");
        next.users.push({id:randomUUID(), name:input.name.trim(), limit:input.limit, digest:hash(token)});
      });
      json(200,{...snapshot(),token});
    } catch(e) { json(e instanceof SyntaxError || e.message === "invalid" ? 400 : 500,{error:"save_failed"}); }
  }
  return { identify, reserve, route, base, concurrency:() => state.concurrency };
}
module.exports = { openAdmin };
