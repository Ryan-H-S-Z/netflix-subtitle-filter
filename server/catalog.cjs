"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("../src/config.js");
const rules = require("../src/filter-rules.js");

function createCatalog(cache, admin) {
  const directory = path.join(cache, "catalogs");
  const memory = new Map();
  let writing = Promise.resolve();

  function remember(file, data) {
    if (memory.size >= 24) memory.delete(memory.keys().next().value);
    memory.set(file, { builtAt:data.builtAt, complete:true, ids:new Set(data.ids), titles:new Set(data.titles) });
  }
  async function read(file) {
    if (!memory.has(file)) {
      try {
        const data = JSON.parse(await fs.readFile(file, "utf8"));
        if (!memory.has(file)) remember(file, data);
      }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    return memory.get(file);
  }
  async function store(file, data) {
    const previous = await read(file);
    if (previous && previous.builtAt >= data.builtAt) return;
    await fs.mkdir(directory, {recursive:true});
    await fs.writeFile(file + ".tmp", JSON.stringify(data));
    await fs.rename(file + ".tmp", file);
    remember(file, data);
  }
  return async function catalog(req, res) {
    function send(status, data) {
      res.writeHead(status, {"Content-Type":"application/json", "Cache-Control":"no-store"});
      res.end(JSON.stringify(data));
    }
    if (req.method !== "POST") return send(405,{});
    const user = admin.identify(req.headers.authorization);
    if (!user) return send(403,{});
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) return send(413,{});
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString());
      if (typeof data?.scope !== "string" || !/^[A-Z]{2}-[a-z0-9]{1,7}-[a-z0-9]{1,7}$/.test(data.scope)) return send(400,{});
      const file = code => path.join(directory, user + "_" + data.scope + "_" + code + ".json");
      const validId = id => typeof id === "string" && /^\d{4,20}$/.test(id);
      if (data.action === "store") {
        const {code, ids, titles, builtAt} = data;
        if (typeof code !== "string" || !Object.hasOwn(config.LANGUAGES,code) || !config.isCatalogFresh(builtAt)
          || !Number.isSafeInteger(builtAt) || !Array.isArray(ids) || !ids.length || ids.length > 50000
          || !ids.every(validId) || !Array.isArray(titles) || titles.length > 50000
          || !titles.every(title => typeof title === "string" && title.length <= 1024)) return send(400,{});
        const task = writing.then(() => store(file(code), {builtAt,ids,titles}));
        writing = task.catch(() => {});
        await task;
        return send(200,{ok:true});
      }
      if (data.action !== "query" || !Array.isArray(data.cards) || data.cards.length > 300) return send(400,{});
      const filter = rules.normalizeFilter({enabled:true, groups:data.groups});
      const indexes = {};
      const times = {};
      for (const code of rules.getSelectedLanguages(filter)) {
        const index = await read(file(code));
        if (!index || !config.isCatalogFresh(index.builtAt)) return send(200,{missing:true});
        indexes[code] = index;
        times[code] = index.builtAt;
      }
      const results = [];
      for (const card of data.cards) {
        if (!card || (card.id && !validId(card.id)) || (card.watch && !validId(card.watch))
          || typeof card.title !== "string" || card.title.length > 1024) return send(400,{});
        const {state, matchedLanguages} = rules.evaluateTitle(card.id, filter, indexes, card.title, card.watch);
        results.push({state,matchedLanguages});
      }
      send(200,{ok:true,times,results});
    } catch (error) { send(error instanceof SyntaxError ? 400 : 500,{}); }
  };
}
module.exports = {createCatalog};
