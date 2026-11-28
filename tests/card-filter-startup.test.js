"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const manifest = require("../manifest.json");

test("the metadata bridge and card filter start when Chrome skips a shared script URL in the second world", async () => {
  const location = new URL("https://www.netflix.com/browse");
  const hosts = new Map();
  const messageListeners = [];
  const document = {
    addEventListener() {},
    documentElement: { appendChild(node) { hosts.set(node.id, node); } },
    getElementById(id) { return hosts.get(id); },
    createElement() {
      return {
        dataset: {},
        attachShadow() { return { getElementById: () => ({ dataset: {} }) }; }
      };
    }
  };
  const main = vm.createContext({ document, location, addEventListener() {} });
  const isolated = vm.createContext({
    document, location, AbortController,
    addEventListener() {},
    requestAnimationFrame() {},
    setInterval() {},
    clearTimeout() {},
    MutationObserver: class { observe() {} },
    chrome: {
      runtime: { onMessage: { addListener(listener) { messageListeners.push(listener); } } },
      storage: { sync: { get: async defaults => defaults }, onChanged: { addListener() {} } }
    }
  });
  isolated.window = isolated;

  // Run the actual three declarations involved in card-filter startup. On the
  // affected browser the MAIN document_start declaration claimed the URL first.
  const entries = ["src/netflix-metadata-bridge.js", "src/netflix-metadata-channel.js", "src/card-filter.js"];
  const firstWorld = new Map();
  for (const entry of entries) {
    const declaration = manifest.content_scripts.find(group => group.js.includes(entry));
    assert.ok(declaration, entry);
    const world = declaration.world === "MAIN" ? main : isolated;
    for (const file of declaration.js) {
      if (firstWorld.has(file) && firstWorld.get(file) !== world) continue;
      firstWorld.set(file, world);
      const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
      vm.runInContext(source, world, { filename: file });
    }
  }
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(main.__nchMetadataBridgeInstalled, true);
  assert.equal(typeof isolated.NetflixSubtitleMetadataChannel?.getMap, "function");
  assert.ok(hosts.has("nch-card-filter-host"));
  let response;
  for (const listener of messageListeners) {
    listener({ type: "NCH_GET_CARD_FILTER_STATUS" }, {}, result => { response = result; });
  }
  assert.equal(response?.supportedRoute, true);
  assert.equal(response.enabled, false);
  assert.equal(response.phase, "disabled");
});
