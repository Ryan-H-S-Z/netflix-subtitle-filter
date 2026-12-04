"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const https = require("node:https");
const { timingSafeEqual, randomUUID } = require("node:crypto");
const files = require("../src/track-file.js");
require("../src/translation-api.js");
const prefix = "/netflix-subtitles/v1/";
const filenamePattern = /^\d{1,20}\.[a-f0-9]{64}\.[a-z0-9-]{2,32}\.v1\.vtt$/;
function same(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
async function handler(config, requestModel) {
  await fs.mkdir(config.cache, { recursive: true });
  const jobs = new Map();
  let quota = { date: "", calls: 0 };
  const ledger = path.join(config.cache, "usage.json");
  try { quota = JSON.parse(await fs.readFile(ledger)); } catch (e) { if (e.code !== "ENOENT") throw e; }
  let quotaWrite = Promise.resolve();
  async function request(cues, track) {
    const today = new Date().toISOString().slice(0, 10);
    if (quota.date !== today) quota = { date: today, calls: 0 };
    if (quota.calls >= (config.dailyCalls || 30)) throw Error("rate_limit");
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
    if (!response.ok) throw Error(response.status === 429 ? "rate_limit" : "api");
    return response.json();
  }
  return async (req, res) => {
    const error = (code, message) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify({error:message})); };
    if (req.url === prefix + "health" && req.method === "GET") { res.end('{"ok":true,"version":1}'); return; }
    const name = req.url.slice(prefix.length);
    if (!req.url.startsWith(prefix) || !filenamePattern.test(name)) return error(404,"not_found");
    const dest = path.join(config.cache, name);
    try {
      if (req.method === "GET") {
        const vtt = await fs.readFile(dest);
        res.writeHead(200, { "Content-Type":"text/vtt; charset=utf-8" }); res.end(vtt); return;
      }
      if (req.method !== "POST") return error(405,"method");
      if (!config.token || !same(req.headers.authorization || "", "Bearer " + config.token)) return error(403,"auth");
      if (!config.apiKey && !requestModel) return error(503,"no_key");
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 5000000) return error(413,"invalid");
        chunks.push(chunk);
      }
      const track = JSON.parse(Buffer.concat(chunks).toString());
      if (await files.filename(track) !== name) return error(400,"invalid");
      let done;
      try { done = await fs.readFile(dest, "utf8"); } catch (e) { if(e.code !== "ENOENT") throw e; }
      if (done) { res.writeHead(200,{"Content-Type":"text/vtt"}); res.end(done); return; }
      if (!jobs.has(name)) {
        if (jobs.size >= 2) return error(429,"busy");
        jobs.set(name, files.generate(track,request).then(async vtt => {
          const temp = dest + "." + randomUUID() + ".tmp";
          await fs.writeFile(temp,vtt); await fs.rename(temp,dest); return vtt;
        }).finally(() => jobs.delete(name)));
      }
      // Send headers immediately so the extension worker can await a long generation.
      res.writeHead(200, { "Content-Type": "text/vtt; charset=utf-8" }); res.flushHeaders();
      res.end(await jobs.get(name));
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
  config.apiKey = process.env.OPENAI_API_KEY || config.apiKey;
  const server = https.createServer({cert:await fs.readFile(config.cert),key:await fs.readFile(config.key)},await handler(config));
  server.listen(config.port, config.host || "0.0.0.0");
})().catch(e => { console.error("Startup failed:", e.code || e.name); process.exit(1); });
