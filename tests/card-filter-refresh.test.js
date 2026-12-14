"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const config = require("../src/config.js");
const filterRules = require("../src/filter-rules.js");
const latestCatalog = require("../src/latest-catalog.js");
const catalog = require("../src/netflix-catalog.js");
const source = fs.readFileSync(require.resolve("../src/card-filter.js"), "utf8");
const scope = "TH:profile:en";

// Exercise the content script's normal startup, browser events and badge output.
// Network access, Chrome storage and layout discovery have their own test suites.
function card(id, inReleaseRow) {
  const row = {};
  return {
    dataset: {},
    classList: { add() {}, remove() {} },
    href: `/browse?jbv=${id}`,
    getAttribute(name) { return name === "href" ? this.href : null; },
    closest(selector) {
      if (selector.includes("windowedNewReleases") && !inReleaseRow) return null;
      return row;
    },
    matches(selector) { return selector.startsWith("a[href"); },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    appendChild() {}
  };
}

async function openPage(path, cards, firstIds = [], {
  catalogService = () => null,
  storedLatest = () => ({ ok: true, generation: 0, snapshot: null }),
  groups = [["en"]],
  loadOtherLanguage = async () => []
} = {}) {
  const index = ids => ({ ids: new Set(ids), builtAt: Date.now(), complete: true, titles: new Set() });
  const indexes = { en: index(firstIds) };
  let nextIds = firstIds;
  let loads = 0;
  let snapshotRequests = 0;
  const frames = [];
  const timers = new Map();
  let nextTimer = 0;
  const listener = {};
  const document = {
    visibilityState: "visible",
    hidden: false,
    addEventListener(name, callback) { listener[name] = callback; },
    getElementById() { return null; },
    documentElement: { appendChild() {} },
    createElement() {
      return {
        dataset: {},
        setAttribute() {},
        attachShadow() { return { getElementById: () => ({ dataset: {} }) }; }
      };
    },
    querySelector(selector) {
      if (selector.includes("windowedNewReleases")) {
        return cards.map(item => item.closest(selector)).find(Boolean) || null;
      }
      return null;
    },
    querySelectorAll(selector) {
      if (selector.startsWith("a[href")) return cards;
      if (selector === "[data-nch-card-filter-state]") return cards.filter(item => item.dataset.nchCardFilterState);
      return [];
    }
  };
  const window = {
    addEventListener(name, callback) { listener[name] = callback; },
    requestAnimationFrame(callback) { frames.push(callback); },
    setInterval() {},
    setTimeout(callback, delay) {
      timers.set(++nextTimer, { callback, delay });
      return nextTimer;
    },
    clearTimeout(id) { timers.delete(id); }
  };
  const filter = { version: 3, enabled: true, unsupportedMode: "mark", groups };
  const location = new URL(`https://www.netflix.com${path}`);
  vm.runInNewContext(source, {
    NetflixSubtitleConfig: config,
    NetflixSubtitleFilterRules: filterRules,
    NetflixSubtitleUiI18n: require("../src/ui-i18n.js"),
    NetflixSubtitleVideoIdentity: require("../src/video-identity.js"),
    NetflixSubtitleCardLayout: { findCardRoot: link => link, extractCardTitle: () => "" },
    NetflixSubtitleMetadataChannel: { getMap: () => new Map(), request() {}, subscribe() {} },
    NetflixSubtitleCatalog: {
      ...catalog,
      extractMemberContext: () => ({ scope }),
      loadIndexes: async (codes, options) => {
        loads++;
        for (const code of codes) {
          indexes[code] = index(code === "en" ? nextIds : await loadOtherLanguage(code));
          options.onLanguageReady({ code, index: indexes[code] });
        }
        return { ...indexes };
      }
    },
    NetflixSubtitleLatestCatalog: {
      ...latestCatalog,
      fetchSnapshot: async document => {
        snapshotRequests++;
        if (!document.querySelector('[data-list-context="windowedNewReleases"]')) {
          latestCatalog.discoverLatestListId(document);
        }
        throw new Error("Latest summary unavailable");
      }
    },
    chrome: {
      storage: {
        sync: { get: async () => ({ cardFilter: filter }) },
        onChanged: { addListener(callback) { listener.storage = callback; } }
      },
      runtime: { sendMessage: async message => message.type === "NCH_CATALOG_SERVICE" ? catalogService(message.data) : storedLatest(message), onMessage: { addListener() {} } }
    },
    document, window, location, URL, AbortController, Date,
    MutationObserver: class { observe() {} disconnect() {} }
  });
  async function settle() {
    await new Promise(resolve => setImmediate(resolve));
    while (frames.length) frames.shift()();
  }
  // Run a single batch so that intentional retry timers never loop in a test.
  async function runTimers(maximumDelay) {
    for (const [id, timer] of Array.from(timers)) {
      if (timer.delay <= maximumDelay && timers.delete(id)) timer.callback();
    }
    await settle();
  }
  await settle();
  return {
    get loads() { return loads; },
    get snapshots() { return snapshotRequests; },
    addToRemoteCatalog(id) { nextIds = [...firstIds, id]; },
    async focus() { listener.focus?.(); await settle(); },
    async localChange(changes) { listener.storage(changes, "local"); await settle(); },
    settle,
    runTimers
  };
}

test("a missing Latest summary does not prevent ordinary cards from being filtered", async () => {
  const ordinary = card("81000001", false);
  const page = await openPage("/latest", [ordinary], ["81000001"]);
  await page.runTimers(1000);
  assert.ok(page.snapshots > 0, "attempted to check Latest");
  assert.ok(page.loads > 0, "loaded the selected subtitle directory despite missing Latest data");
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.MATCH);
});

test("a new release keeps confirmed languages while a missing release stays visible", async () => {
  const confirmed = card("81000001", true);
  const missing = card("81000002", true);
  const ordinaryMiss = card("81000003", false);
  const page = await openPage("/latest", [confirmed, missing, ordinaryMiss], ["81000001"]);
  await page.runTimers(1000);
  assert.equal(confirmed.dataset.nchCardFilterState, filterRules.MATCH);
  assert.equal(missing.dataset.nchCardFilterState, filterRules.UNKNOWN);
  assert.equal(ordinaryMiss.dataset.nchCardFilterState, filterRules.NO_MATCH);
});

test("returning to a browsing tab refreshes an expired catalog and repairs the badge", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const release = card("81000002", false);
  const page = await openPage("/browse", [release], ["81000001"]);
  assert.equal(release.dataset.nchCardFilterState, filterRules.NO_MATCH);
  page.addToRemoteCatalog("81000002");
  now += config.MAX_CATALOG_AGE_MS + 1;
  await page.focus();
  await page.runTimers(1000);
  assert.equal(release.dataset.nchCardFilterState, filterRules.MATCH);
});

test("a release still missing from its subtitle directory is rechecked before the daily refresh", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const release = card("81000002", true);
  const page = await openPage("/browse", [release], ["81000001"]);
  assert.equal(release.dataset.nchCardFilterState, filterRules.UNKNOWN);
  page.addToRemoteCatalog("81000002");
  const initialLoads = page.loads;
  now += 10 * 60 * 1000;
  await page.focus();
  assert.equal(page.loads, initialLoads, "ordinary focus did not repeatedly fetch the catalogs");
  now += 50 * 60 * 1000 + 1;
  await page.focus();
  await page.runTimers(1000);
  assert.equal(release.dataset.nchCardFilterState, filterRules.MATCH);
});

test("a Netflix recent badge in tracking metadata protects new titles outside a release row", async () => {
  const tracking = code => encodeURIComponent("1,0," + encodeURIComponent("boxshot|art,BADGE|" + code + "|zh-Hant"));
  const cases = [
    ["recently.added", filterRules.UNKNOWN],
    ["newcontent:new.season.watch.now", filterRules.UNKNOWN],
    ["newcontent:new.episode.watch.now", filterRules.UNKNOWN],
    ["top10", filterRules.NO_MATCH],
    ["recently.added.extra", filterRules.NO_MATCH]
  ];
  const cards = cases.map(([code], index) => {
    const item = card(String(81000100 + index), false);
    item.href += "&tctx=" + tracking(code);
    return item;
  });
  const malformed = card("81000199", false);
  malformed.href += "&tctx=%25QQ";
  const unrelated = card("81000198", false);
  unrelated.href += "&other=" + tracking("recently.added");
  await openPage("/browse/genre/34399", [...cards, malformed, unrelated]);
  for (const [index, [code, expected]] of cases.entries()) {
    assert.equal(cards[index].dataset.nchCardFilterState, expected, code);
  }
  assert.equal(malformed.dataset.nchCardFilterState, filterRules.NO_MATCH);
  assert.equal(unrelated.dataset.nchCardFilterState, filterRules.NO_MATCH);
});

function releaseSnapshot(id, options = {}) {
  const snapshot = latestCatalog.createSnapshot([id], { scope, listId: "new-releases", ...options });
  return { ...snapshot, epochEvidence: latestCatalog.transitionEvidence(null, snapshot) };
}

test("a fresh stored release protects an ordinary browsing card across page loads", async () => {
  const id = "81000042";
  const ordinary = card(id, false);
  const snapshot = releaseSnapshot(id);
  const messages = [];
  const page = await openPage("/browse", [ordinary], [], {
    storedLatest(message) {
      messages.push(message);
      return { ok: true, generation: 0, snapshot };
    }
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, "NCH_GET_LATEST_SNAPSHOT");
  assert.equal(messages[0].scope, scope);
  assert.equal(page.snapshots, 0);
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.UNKNOWN);
});

function englishRecord(id, builtAt) {
  return {
    version: 5, complete: true, builtAt, scope, code: "en", generation: 0,
    genreId: config.LANGUAGES.en.genreId, ids: [id], titles: [], titlesComplete: false, titleSourceCount: 0
  };
}

test("a bare playback link found in the release list gets the hourly recheck on Home", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const id = "81000042";
  const release = card(id, false);
  release.href = "/watch/" + id;
  const snapshot = releaseSnapshot(id);
  const page = await openPage("/browse", [release], [], {
    storedLatest: () => ({ ok: true, generation: 0, snapshot })
  });
  assert.equal(release.dataset.nchCardFilterState, filterRules.UNKNOWN);
  page.addToRemoteCatalog(id);
  now += 60 * 60 * 1000;
  await page.focus();
  assert.equal(release.dataset.nchCardFilterState, filterRules.MATCH);
});

test("fresh snapshots and selected subtitle records update an already open tab without loading again", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const id = "81000042";
  const ordinary = card(id, false);
  const page = await openPage("/browse", [ordinary]);
  const initialLoads = page.loads;
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.NO_MATCH);
  const sendSnapshot = snapshot => page.localChange({
    [config.LATEST_SNAPSHOTS_KEY]: { newValue: { version: 1, entries: { [scope]: snapshot } } }
  });
  for (const options of [
    { scope: "TH:other:en" }, { generation: 1 }, { capturedAt: now - config.MAX_CATALOG_AGE_MS }
  ]) {
    await sendSnapshot(releaseSnapshot(id, options));
    assert.equal(ordinary.dataset.nchCardFilterState, filterRules.NO_MATCH);
  }
  await sendSnapshot(releaseSnapshot(id));
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.UNKNOWN);

  const key = catalog.cacheRecordStorageKey(scope, "en", 0);
  const record = englishRecord(id, ++now);
  for (const changes of [
    { [key]: { newValue: { ...record, scope: "TH:other:en" } } },
    { [key]: { newValue: { ...record, complete: false } } },
    { [catalog.cacheRecordStorageKey(scope, "en", 1)]: { newValue: { ...record, generation: 1 } } }
  ]) {
    await page.localChange(changes);
    assert.equal(ordinary.dataset.nchCardFilterState, filterRules.UNKNOWN);
  }
  await page.localChange({ [key]: { newValue: record } });
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.MATCH);
  await page.localChange({ [key]: { newValue: { ...record, builtAt: now - 1, ids: ["81000001"] } } });
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.MATCH);
  assert.equal(page.loads, initialLoads);
});

test("a delayed snapshot read cannot restore releases from a cleared generation", async () => {
  const id = "81000042";
  const ordinary = card(id, false);
  let finishOldRead;
  let calls = 0;
  const page = await openPage("/browse", [ordinary], [], {
    storedLatest() {
      if (++calls === 1) return new Promise(resolve => { finishOldRead = resolve; });
      return { ok: true, generation: 1, snapshot: null };
    }
  });
  await page.localChange({
    [config.CATALOG_CACHE_KEY]: { oldValue: { version: 2, generation: 0 }, newValue: { version: 2, generation: 1 } }
  });
  // The late callback arrives before the debounced new-generation rebuild starts.
  finishOldRead({ ok: true, generation: 0, snapshot: releaseSnapshot(id) });
  await page.settle();
  await page.runTimers(150);
  assert.equal(calls, 2);
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.NO_MATCH);
});

test("a newer English catalog from another tab survives the remaining French catalog load", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const id = "81000042";
  const ordinary = card(id, false);
  let finishFrench;
  const page = await openPage("/browse", [ordinary], [], {
    groups: [["en", "fr"]],
    loadOtherLanguage: () => new Promise(resolve => { finishFrench = resolve; })
  });
  const key = catalog.cacheRecordStorageKey(scope, "en", 0);
  await page.localChange({ [key]: { newValue: englishRecord(id, ++now) } });
  finishFrench([]);
  await page.settle();
  assert.equal(page.loads, 1);
  assert.equal(ordinary.dataset.nchCardFilterState, filterRules.MATCH);
});

test("a warm server filters distinct browse IDs without loading the full local catalog", async () => {
  const calls = [];
  const builtAt = Date.now();
  const ordinary = card("81000001", false);
  const duplicate = card("81000001", false);
  const page = await openPage("/browse", [ordinary, duplicate], [], {
    catalogService(data) {
      calls.push(data);
      return {ok:true,times:{en:builtAt},results:data.cards.map(() => ({state:"match",matchedLanguages:["en"]}))};
    }
  });
  await page.settle();
  assert.equal(page.loads,0);
  assert.equal(calls.length,2);
  assert.equal(calls[1].cards.length,1);
  assert.equal(ordinary.dataset.nchCardFilterState,filterRules.MATCH);
  assert.equal(duplicate.dataset.nchCardFilterState,filterRules.MATCH);
});

test("a failed server card query falls back to the existing catalog and playback sends no tag requests", async () => {
  const ordinary = card("81000001", false);
  const page = await openPage("/browse", [ordinary], ["81000001"], {
    catalogService(data) {
      return data.cards?.length === 0 ? {ok:true,times:{en:Date.now()}} : null;
    }
  });
  await page.settle();
  assert.equal(page.loads,1);
  assert.equal(ordinary.dataset.nchCardFilterState,filterRules.MATCH);
  let requests = 0;
  await openPage("/watch/81000001", [], [], {catalogService() { requests++; }});
  assert.equal(requests,0);
});
