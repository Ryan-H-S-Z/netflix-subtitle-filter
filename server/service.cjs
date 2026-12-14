"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const https = require("node:https");
const { randomUUID } = require("node:crypto");
const files = require("../src/track-file.js");
require("../src/translation-api.js");
const OpenCC = require("opencc-js/t2cn");
const simplify = OpenCC.Converter({ from:"tw", to:"cn" });
const prefix = "/netflix-subtitles/v1/";
const filenamePattern = /^\d{1,20}\.[a-f0-9]{64}\.[a-z0-9-]{2,32}\.v[12]\.vtt$/;
const { openAdmin } = require("./admin.cjs");
async function handler(config, requestModel) {
  await fs.mkdir(config.cache, { recursive: true });
  const jobs = new Map();
  let running = 0;
  const waiting = [];
  const admin = await openAdmin(config, drain);
  const catalog = require("./catalog.cjs").createCatalog(config.cache, admin);
  function drain() {
    while (waiting.length && running < admin.concurrency()) {
      running++;
      waiting.shift()();
    }
  }
  async function runJob(translate) {
    await new Promise(resolve => { waiting.push(resolve); drain(); });
    try { return await translate(); }
    finally { running--; drain(); }
  }
  const logFile = path.join(config.cache, "translation-events.jsonl");
  let logQueue = Promise.resolve();
  function record(event, fields = {}) {
    const line = JSON.stringify({ at: new Date().toISOString(), event, ...fields }) + "\n";
    logQueue = logQueue.then(() => fs.appendFile(logFile, line)).catch(() => console.error("Subtitle diagnostic write failed"));
    return logQueue;
  }
  await record("service_ready");
  let quota = { date: "", calls: 0 };
  const ledger = path.join(config.cache, "usage.json");
  try { quota = JSON.parse(await fs.readFile(ledger)); } catch (e) { if (e.code !== "ENOENT") throw e; }
  let quotaWrite = Promise.resolve();
  async function request(cues, track, log) {
    const today = new Date().toISOString().slice(0, 10);
    if (quota.date !== today) quota = { date: today, calls: 0 };
    quota.calls++;
    const snapshot = JSON.stringify(quota);
    quotaWrite = quotaWrite.then(async () => {
      await fs.writeFile(ledger + ".tmp", snapshot);
      await fs.rename(ledger + ".tmp", ledger);
    });
    await quotaWrite;
    if (requestModel) return requestModel(cues, track);
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: "Bearer " + config.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(globalThis.NetflixSubtitleTranslationApi.wholeRequest(cues, track)), signal: AbortSignal.timeout(240000)
    });
    log("api_headers", { httpStatus: response.status });
    if (!response.ok) throw Error(response.status === 429 ? "rate_limit" : "api");
    const body = await response.json();
    log("api_body", { status: ["completed", "failed", "incomplete"].includes(body.status) ? body.status : "unknown",
      outputTokens: Number(body.usage?.output_tokens) || 0 });
    return body;
  }
  return async (req, res) => {
    const error = (code, message) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify({error:message})); };
    if (req.url === prefix + "health" && req.method === "GET") { res.end('{"ok":true,"version":1}'); return; }
    if (req.url === admin.base || req.url.startsWith(admin.base + "/")) return admin.route(req, res);
    if (req.url === prefix + "catalog") return catalog(req, res);
    const name = req.url.slice(prefix.length);
    if (!req.url.startsWith(prefix) || !filenamePattern.test(name)) return error(404,"not_found");
    const dest = path.join(config.cache, name);
    try {
      if (req.method === "GET") {
        const vtt = await fs.readFile(dest);
        res.writeHead(200, { "Content-Type":"text/vtt; charset=utf-8" }); res.end(vtt); return;
      }
      if (req.method !== "POST") return error(405,"method");
      const user = admin.identify(req.headers.authorization);
      if (!user) return error(403,"auth");
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 5000000) return error(413,"invalid");
        chunks.push(chunk);
      }
      const track = JSON.parse(Buffer.concat(chunks).toString());
      const currentName = await files.filename(track);
      const legacy = name.endsWith(".v1.vtt");
      if ((legacy ? currentName.replace(/\.v2\.vtt$/, ".v1.vtt") : currentName) !== name) return error(400,"invalid");
      let done;
      try { done = await fs.readFile(dest, "utf8"); } catch (e) { if(e.code !== "ENOENT") throw e; }
      if (done) { res.writeHead(200,{"Content-Type":"text/vtt"}); res.end(done); return; }
      const convert = files.isSimplification(track);
      if (!convert && !config.apiKey && !requestModel) return error(503,"no_key");
      try { if (!convert) await admin.reserve(user, String(track.watchId)); }
      catch (e) {
        if (e.message !== "daily_limit") throw e;
        if (req.headers.accept !== "application/x-ndjson") return error(429,"daily_limit");
        res.writeHead(200, {"Content-Type":"application/x-ndjson"});
        res.end(JSON.stringify({error:"daily_limit"}) + "\n"); return;
      }
      if (!jobs.has(name)) {
        const jobId = randomUUID();
        const started = Date.now();
        const log = (event, fields) => record(event, { jobId, ...fields });
        log("job_start", { cues: track.rows.length, target: track.target, mode: convert ? "opencc" : "ai" });
        let stage = "translation";
        const partial = dest + (legacy ? ".aligned.partial.json" : ".partial.json");
        const listeners = new Set();
        const ready = [];
        function publish(entries) {
          if (!entries.length) return;
          for (const entry of entries) ready.push(entry);
          for (const notify of listeners) notify(entries);
        }
        let pendingWrite = Promise.resolve();
        function save(output) {
          const snapshot = JSON.stringify(output);
          pendingWrite = pendingWrite.then(async () => {
            await fs.writeFile(partial + ".tmp", snapshot);
            await fs.rename(partial + ".tmp", partial);
          });
          return pendingWrite;
        }
        async function translate() {
          if (convert) return files.vtt(track, track.rows.map(row => simplify(row[2])));
          let saved;
          try { saved = JSON.parse(await fs.readFile(partial, "utf8")); }
          catch (error) { if (error.code !== "ENOENT") throw error; }
          return files.generate(track, request, 2, log, { saved, save, publish, playheadMs: track.playheadMs });
        }
        const result = (convert ? translate() : runJob(translate)).then(async vtt => {
          stage = "cache_write";
          const temp = dest + "." + randomUUID() + ".tmp";
          await fs.writeFile(temp, vtt);
          await fs.rename(temp, dest);
          await fs.rm(partial, { force: true }).catch(() => log("checkpoint_cleanup_failed"));
          await log("job_complete", { ms: Date.now() - started, bytes: Buffer.byteLength(vtt) });
          return vtt;
        }).catch(async error => {
          await log("job_failed", { stage, ms: Date.now() - started });
          throw error;
        }).finally(() => jobs.delete(name));
        jobs.set(name, { jobId, result, listeners, ready });
      }
      const { jobId, result, listeners, ready } = jobs.get(name);
      res.once("close", () => {
        if (!res.writableFinished) record("client_disconnected", { jobId });
      });
      if (req.headers.accept === "application/x-ndjson") {
        res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
        res.flushHeaders();
        const send = event => {
          if (res.destroyed) return;
          if (res.writableLength > 8000000) { res.destroy(); return; }
          res.write(JSON.stringify(event) + "\n");
        };
        const notify = entries => send({ entries });
        listeners.add(notify);
        if (ready.length) notify(ready);
        const heartbeat = setInterval(() => send({}), 15000);
        const detach = () => { clearInterval(heartbeat); listeners.delete(notify); };
        res.once("close", detach);
        try { send({ vtt: await result }); }
        catch (e) { send({ error: ["daily_limit", "rate_limit"].includes(e.message) ? e.message : "api" }); }
        finally { detach(); res.end(); }
        return;
      }
      // Send headers immediately so the extension worker can await a long generation.
      res.writeHead(200, { "Content-Type": "text/vtt; charset=utf-8" }); res.flushHeaders();
      res.end(await result);
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; }
      if (e.code === "ENOENT") return error(404,"not_found");
      error(e.message === "invalid" || e instanceof SyntaxError ? 400 : 502,"request_failed");
    }
  };
}
module.exports = { handler };
if (require.main === module) (async () => {
  const config = JSON.parse((await fs.readFile(process.argv[2],"utf8")).replace(/^\uFEFF/,""));
  const adminPath = path.join(path.dirname(process.argv[2]), "admin-token.txt");
  try { await fs.writeFile(adminPath, require("node:crypto").randomBytes(32).toString("hex"), { flag:"wx", mode:0o600 }); }
  catch (e) { if (e.code !== "EEXIST") throw e; }
  config.adminToken = (await fs.readFile(adminPath, "utf8")).trim();
  config.apiKey = process.env.OPENAI_API_KEY || config.apiKey;
  const server = https.createServer({cert:await fs.readFile(config.cert),key:await fs.readFile(config.key)},await handler(config));
  server.listen(config.port, config.host || "0.0.0.0");
})().catch(e => { console.error("Startup failed:", e.code || e.name); process.exit(1); });
