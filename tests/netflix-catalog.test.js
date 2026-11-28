"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const catalog = require("../src/netflix-catalog.js");
const LATEST_EVIDENCE = "1797aa77:1800000000000:1000,2000>33839491:10462789";
const OTHER_LATEST_EVIDENCE = "1797aa77:1800000000100:1000,2000>33839491:10462789";

test("builds the Falcor genre reference path", () => {
  assert.deepEqual(catalog.buildCatalogPath("81582792", 200, 399), [
    "genres",
    81582792,
    "su",
    { from: 200, to: 399 },
    "reference"
  ]);
});

test("builds a bounded Falcor title keyset path", () => {
  assert.deepEqual(catalog.buildTitlePath(["1000", "2000", "1000"]), [
    "videos",
    [1000, 2000],
    "title"
  ]);
  assert.throws(() => catalog.buildTitlePath(["bad"]), /无效编号/);
});

test("parses a complete localized title batch and rejects partial data", () => {
  const payload = {
    paths: [["videos"]],
    jsonGraph: {
      videos: {
        1000: { title: { $type: "atom", value: "  整部电视剧  " } },
        2000: { title: { $type: "atom", value: "ＡＢＣ" } }
      }
    }
  };
  assert.deepEqual(catalog.parseTitleBatch(payload, ["1000", "2000"]), [
    "整部电视剧",
    "abc"
  ]);
  assert.throws(
    () => catalog.parseTitleBatch(payload, ["1000", "3000"]),
    /不完整/
  );
  assert.deepEqual(
    catalog.parseTitleBatchEvidence(payload, ["1000", "3000"]),
    {
      titles: ["整部电视剧"],
      resolvedIds: ["1000"],
      missingIds: ["3000"],
      complete: false
    }
  );
});

test("extracts only validated video references from a catalog response", () => {
  const payload = {
    jsonGraph: {
      genres: {
        "81582792": {
          su: {
            0: { reference: { $type: "ref", value: ["videos", "81414001"] } },
            1: { $type: "ref", value: ["videos", "70155590"] },
            2: { reference: { $type: "ref", value: ["people", "12"] } },
            3: { reference: { $type: "ref", value: ["videos", "bad"] } }
          }
        }
      }
    }
  };

  assert.deepEqual(catalog.extractVideoIds(payload, "81582792"), {
    ids: ["81414001", "70155590"],
    referenceCount: 3,
    slotCount: 4,
    hasError: true
  });
});

test("rejects an invalid video reference ID instead of completing the catalog", () => {
  const payload = {
    paths: [["genres"]],
    jsonGraph: {
      genres: {
        "81582792": {
          su: {
            0: { reference: { $type: "ref", value: ["videos", "81414001"] } },
            1: { reference: { $type: "ref", value: ["videos", "bad"] } }
          }
        }
      }
    }
  };

  assert.throws(
    () => catalog.parseCatalogRange(payload, "81582792", 0, 1),
    /不完整/
  );
});

test("rejects a malformed HTTP 200 body instead of treating it as an empty complete catalog", () => {
  assert.throws(
    () => catalog.parseCatalogRange({ paths: [], jsonGraph: {} }, "81582792", 0, 1),
    /无法识别/
  );

  const emptyFirstRange = {
    paths: [["genres"]],
    jsonGraph: {
      genres: {
        "81582792": {
          su: {
            0: { reference: { $type: "atom" } },
            1: { reference: { $type: "atom" } }
          }
        }
      }
    }
  };
  assert.throws(
    () => catalog.parseCatalogRange(emptyFirstRange, "81582792", 0, 1),
    /空结果/
  );

  const validSlotsWithTopLevelError = {
    ...emptyFirstRange,
    errors: [{ message: "partial Falcor failure" }]
  };
  assert.throws(
    () => catalog.parseCatalogRange(validSlotsWithTopLevelError, "81582792", 0, 1),
    /无法识别/
  );

  const invalidErrorShape = {
    ...emptyFirstRange,
    errors: { message: "partial Falcor failure" }
  };
  assert.throws(
    () => catalog.parseCatalogRange(invalidErrorShape, "81582792", 0, 1),
    /无法识别/
  );

  const wrongNumericRange = {
    paths: [["genres"]],
    jsonGraph: {
      genres: {
        "81582792": {
          su: {
            200: { reference: { $type: "ref", value: ["videos", "81414001"] } },
            999: { reference: { $type: "atom" } }
          }
        }
      }
    }
  };
  assert.throws(
    () => catalog.parseCatalogRange(wrongNumericRange, "81582792", 200, 201),
    /不完整/
  );
});

test("accepts only consecutive video references followed by materialized terminal atoms", () => {
  const validTerminalRange = {
    paths: [["genres"]],
    jsonGraph: {
      genres: {
        "81582792": {
          su: {
            200: { reference: { $type: "ref", value: ["videos", "81414001"] } },
            201: { reference: { $type: "ref", value: ["videos", "70155590"] } },
            202: { reference: { $type: "atom" } },
            203: { reference: { $type: "atom" } }
          }
        }
      }
    }
  };

  assert.deepEqual(
    catalog.parseCatalogRange(validTerminalRange, "81582792", 200, 203),
    {
      ids: ["81414001", "70155590"],
      referenceCount: 2,
      slotCount: 4,
      hasError: false
    }
  );

  const allTerminalRange = {
    paths: [["genres"]],
    jsonGraph: {
      genres: {
        "81582792": {
          su: {
            400: { reference: { $type: "atom" } },
            401: { reference: { $type: "atom" } }
          }
        }
      }
    }
  };
  assert.deepEqual(
    catalog.parseCatalogRange(allTerminalRange, "81582792", 400, 401),
    { ids: [], referenceCount: 0, slotCount: 2, hasError: false }
  );

  const videoAfterTerminal = structuredClone(validTerminalRange);
  videoAfterTerminal.jsonGraph.genres["81582792"].su[203] = {
    reference: { $type: "ref", value: ["videos", "80000001"] }
  };
  assert.throws(
    () => catalog.parseCatalogRange(videoAfterTerminal, "81582792", 200, 203),
    /不完整/
  );

  const nonVideoReference = structuredClone(validTerminalRange);
  nonVideoReference.jsonGraph.genres["81582792"].su[201] = {
    reference: { $type: "ref", value: ["people", "70155590"] }
  };
  assert.throws(
    () => catalog.parseCatalogRange(nonVideoReference, "81582792", 200, 203),
    /不完整/
  );

  const unknownAtomShape = structuredClone(validTerminalRange);
  unknownAtomShape.jsonGraph.genres["81582792"].su[202] = {
    reference: { $type: "atom", value: null }
  };
  assert.throws(
    () => catalog.parseCatalogRange(unknownAtomShape, "81582792", 200, 203),
    /不完整/
  );
});

test("requires both country and profile scope before using the catalog cache", () => {
  const completeDocument = {
    documentElement: { lang: "zh-Hant" },
    scripts: [{
      src: "",
      textContent: '{"authURL":"auth","currentCountry":"TH","user":"user: profile-a"}'
    }]
  };
  const context = catalog.extractMemberContext(completeDocument);
  assert.equal(context.country, "TH");
  assert.equal(context.locale, "zh-hant");
  assert.match(context.scope, /^TH-/);
  assert.doesNotMatch(context.scope, /profile-a/);

  const missingCountry = structuredClone(completeDocument);
  missingCountry.scripts[0].textContent = '{"authURL":"auth","user":"user: profile-a"}';
  assert.throws(
    () => catalog.extractMemberContext(missingCountry),
    /暂停字幕筛选/
  );

  const missingProfile = structuredClone(completeDocument);
  missingProfile.scripts[0].textContent = '{"authURL":"auth","currentCountry":"TH"}';
  assert.throws(
    () => catalog.extractMemberContext(missingProfile),
    /暂停字幕筛选/
  );

  const missingLocale = structuredClone(completeDocument);
  missingLocale.documentElement.lang = "";
  assert.throws(
    () => catalog.extractMemberContext(missingLocale),
    /界面语言/
  );
});

test("decodes Netflix inline-script escape sequences without evaluating code", () => {
  assert.equal(
    catalog.decodeEmbeddedString("https:\\x2F\\x2Fwww.netflix.com\\/browse"),
    "https://www.netflix.com/browse"
  );
});

test("distinguishes an internal catalog timeout from a user-initiated abort", () => {
  const abortError = Object.assign(new Error("aborted"), { name: "AbortError" });
  assert.equal(catalog.normalizeLanguageLoadError(abortError, false), abortError);

  const timeoutError = catalog.normalizeLanguageLoadError(abortError, true);
  assert.equal(timeoutError.name, "TimeoutError");
  assert.match(timeoutError.message, /超时/);
});

test("allows larger subtitle catalogs and never treats a truncated index as ready", () => {
  assert.equal(catalog.MAX_CATALOG_ITEMS, 50_000);

  const incomplete = {
    ids: new Set(["1000"]),
    complete: false,
    error: "catalog truncated"
  };
  const error = catalog.languageIndexError(incomplete);
  assert.equal(error.name, "IncompleteCatalogError");
  assert.equal(error.message, "catalog truncated");
  assert.equal(catalog.languageIndexError({ complete: true }), null);
});

test("keeps a freshly fetched complete index authoritative when only caching fails", () => {
  const fetched = {
    ids: new Set(["1000", "2000"]),
    titles: new Set(["one", "two"]),
    complete: true,
    titlesComplete: true
  };
  const index = catalog.uncachedFetchedIndex(fetched, "storage full");

  assert.equal(index.complete, true);
  assert.equal(index.titlesComplete, true);
  assert.equal(index.cached, false);
  assert.equal(index.uncached, true);
  assert.equal(index.cacheError, "storage full");
  assert.equal(catalog.languageIndexError(index), null);
});

test("retains structurally valid old cache records for positive evidence on refresh failure", () => {
  const now = Date.now();
  const record = {
    version: 5,
    generation: 4,
    code: "en",
    scope: "TH-test",
    genreId: "81582792",
    complete: true,
    ids: ["1000"],
    titles: ["whole show"],
    titlesComplete: true,
    titleSourceCount: 1,
    builtAt: now - (365 * 24 * 60 * 60 * 1000)
  };

  assert.equal(catalog.validCacheRecord(record, "en", "TH-test", now, 4), true);
  assert.equal(catalog.validCacheRecord(record, "en", "TH-test", now, 5), false);
  assert.equal(catalog.validCacheRecord({ ...record, complete: false }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({
    ...record,
    ids: [],
    titles: [],
    titlesComplete: false,
    titleSourceCount: 0
  }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord(record, "en", "TH-other", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, ids: ["bad"] }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, ids: [1000] }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, ids: ["1000", "1000"], titleSourceCount: 2 }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, titles: [""] }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, titles: [], titlesComplete: true }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, titleSourceCount: 0 }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, titleSourceCount: 2 }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({
    ...record,
    titlesComplete: false,
    titleSourceCount: 0
  }, "en", "TH-test", now), true);
  assert.equal(catalog.validCacheRecord({ ...record, genreId: "old" }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({
    ...record,
    latestEvidence: LATEST_EVIDENCE
  }, "en", "TH-test", now), true);
  assert.equal(catalog.validCacheRecord({ ...record, latestEvidence: "invalid" }, "en", "TH-test", now), false);
  assert.equal(catalog.validCacheRecord({ ...record, version: 4 }, "en", "TH-test", now), false);
});

test("a forced refresh rejects its starting cache but accepts a newer concurrent record", () => {
  const startingRecord = { builtAt: 1_800_000_000_000 };
  const concurrentRecord = { builtAt: 1_800_000_000_001 };
  const snapshotCapturedAt = 1_800_000_000_100;

  assert.equal(
    catalog.forcedMinimumBuiltAt(true, startingRecord, snapshotCapturedAt),
    snapshotCapturedAt,
    "a latest refresh must be bound to the newer B snapshot"
  );
  assert.equal(
    catalog.forcedMinimumBuiltAt(true, startingRecord, startingRecord.builtAt - 1),
    startingRecord.builtAt + 1
  );
  assert.equal(catalog.forcedMinimumBuiltAt(false, startingRecord, snapshotCapturedAt), null);
  assert.equal(catalog.requestedMinimumBuiltAt(snapshotCapturedAt), snapshotCapturedAt);
  assert.equal(catalog.requestedMinimumBuiltAt(0), null);
  assert.equal(
    catalog.requestedLatestEvidence(LATEST_EVIDENCE),
    LATEST_EVIDENCE
  );
  assert.equal(catalog.requestedLatestEvidence("not-evidence"), null);

  assert.equal(catalog.recordMeetsMinimumBuiltAt(startingRecord, null), true);
  assert.equal(
    catalog.recordMeetsMinimumBuiltAt(startingRecord, startingRecord.builtAt + 1),
    false,
    "force must not reuse the record that caused the refresh"
  );
  assert.equal(
    catalog.recordMeetsMinimumBuiltAt(concurrentRecord, startingRecord.builtAt + 1),
    true,
    "another tab may satisfy the same refresh with a newer record"
  );
  assert.equal(
    catalog.recordMeetsLatestEvidence(
      { ...startingRecord, latestEvidence: LATEST_EVIDENCE },
      snapshotCapturedAt,
      LATEST_EVIDENCE,
      snapshotCapturedAt
    ),
    true,
    "tabs verifying the same exact latest set may share the earlier record"
  );
  assert.equal(
    catalog.recordMeetsLatestEvidence(
      { ...startingRecord, latestEvidence: LATEST_EVIDENCE },
      snapshotCapturedAt,
      OTHER_LATEST_EVIDENCE,
      snapshotCapturedAt
    ),
    false
  );
});

test("uses generation-specific per-language storage keys", () => {
  assert.equal(
    catalog.cacheRecordStorageKey("TH-test", "en", 4),
    `${catalog.CACHE_RECORD_PREFIX}g4:TH-test:en`
  );
});

test("keeps stale complete names only as positive evidence when name refresh fails", () => {
  const refreshed = {
    code: "zh-hant",
    ids: new Set(["1000", "2000"]),
    titles: new Set(),
    complete: true,
    titlesComplete: false,
    titleSourceCount: 0
  };
  const staleRecord = {
    ids: ["1000", "2000"],
    titles: ["old localized show"],
    titlesComplete: true,
    titleSourceCount: 1
  };

  const merged = catalog.preserveStalePositiveTitles(refreshed, staleRecord);
  assert.deepEqual(Array.from(merged.ids), ["1000", "2000"]);
  assert.deepEqual(Array.from(merged.titles), ["old localized show"]);
  assert.equal(merged.titlesComplete, false);
  assert.equal(merged.staleTitles, true);

  const partialUnion = catalog.preserveStalePositiveTitles({
    ...refreshed,
    titles: new Set(["new partial show"]),
    titleSourceCount: 2
  }, {
    ids: ["1000", "2000"],
    titles: ["old partial show"],
    titlesComplete: false,
    titleSourceCount: 2
  });
  assert.deepEqual(
    Array.from(partialUnion.titles),
    ["new partial show", "old partial show"]
  );
  assert.equal(partialUnion.titleSourceCount, 2);

  const completeRefresh = {
    ...refreshed,
    titles: new Set(["new localized show"]),
    titlesComplete: true,
    titleSourceCount: 2
  };
  assert.equal(
    catalog.preserveStalePositiveTitles(completeRefresh, staleRecord),
    completeRefresh
  );
});

test("converts a serialized cache winner back into an authoritative index", () => {
  const record = {
    ids: ["1000", "2000"],
    titles: ["show one"],
    titlesComplete: false,
    titleSourceCount: 1,
    builtAt: 1234
  };
  const index = catalog.cacheRecordToIndex(record, true);
  assert.deepEqual(Array.from(index.ids), ["1000", "2000"]);
  assert.deepEqual(Array.from(index.titles), ["show one"]);
  assert.equal(index.complete, true);
  assert.equal(index.titlesComplete, false);
  assert.equal(index.cached, true);
});

function catalogFixture({ builtAt, ids, failFetch = false, shiftSecondPage = false }) {
  const config = require("../src/config.js");
  const document = {
    documentElement: { lang: "zh-Hant" },
    scripts: [{ textContent: '{"authURL":"fixture","currentCountry":"TH","user":"user: test"}' }]
  };
  const { scope } = catalog.extractMemberContext(document);
  const key = catalog.cacheRecordStorageKey(scope, "en");
  const genre = config.LANGUAGES.en.genreId;
  const cache = {
    [key]: {
      version: 5, generation: 0, code: "en", scope, genreId: genre,
      ids: ["1000"], titles: ["old"], titleSourceCount: 1, complete: true,
      titlesComplete: true, builtAt, latestEvidence: LATEST_EVIDENCE
    }
  };
  const ranges = [];
  let writes = 0;
  const sandbox = {
    NetflixSubtitleConfig: config, document,
    location: { origin: "https://www.netflix.com" }, URL, URLSearchParams, AbortController,
    setTimeout, clearTimeout, setInterval, clearInterval,
    window: { setTimeout: fn => queueMicrotask(fn) },
    chrome: {
      storage: { local: { get: async () => cache } },
      runtime: {
        async sendMessage(msg) {
          switch (msg.type) {
            case "NCH_GET_CATALOG_CACHE_META": return { ok: true, meta: { version: 2, generation: 0 } };
            case "NCH_ACQUIRE_CATALOG_FETCH_LEASE": return { ok: true, acquired: true, token: "fixture" };
            case "NCH_RELEASE_CATALOG_FETCH_LEASE": return { ok: true };
            case "NCH_WRITE_CATALOG_CACHE_RECORD":
              cache[key] = msg.record;
              writes++;
              return { ok: true, written: true, record: msg.record };
            default: throw new Error("Unexpected background message " + msg.type);
          }
        }
      }
    },
    async fetch(url, request) {
      const path = JSON.parse(request.body.get("path"));
      let jsonGraph;
      if (path[0] === "genres") {
        const { from, to } = path[3];
        ranges.push([from, to]);
        if (failFetch) throw new Error("Catalog unavailable");
        const su = {};
        for (let i = from; i <= to; i++) {
          const id = ids[i - (from > 0 && shiftSecondPage ? 1 : 0)];
          su[i] = { reference: id ? { $type: "ref", value: ["videos", id] } : { $type: "atom" } };
        }
        jsonGraph = { genres: { [genre]: { su } } };
      } else {
        jsonGraph = { videos: Object.fromEntries(path[1].map(id => [id, { title: { $type: "atom", value: String(id) } }])) };
      }
      return { ok: true, json: async () => ({ paths: [path], jsonGraph }) };
    }
  };
  const source = require("node:fs").readFileSync(require.resolve("../src/netflix-catalog.js"), "utf8");
  require("node:vm").runInNewContext(source, sandbox);
  return { load: async () => (await sandbox.NetflixSubtitleCatalog.loadIndexes(["en"], {
    latestEvidence: LATEST_EVIDENCE
  })).en, ranges, writeCount: () => writes };
}

test("refreshes a day-old language catalog even when its Latest evidence still matches", async () => {
  const ids = Array.from({ length: 201 }, (_, index) => String(1000 + index));
  const fixture = catalogFixture({ builtAt: Date.now() - catalog.MAX_CATALOG_AGE_MS, ids });
  const refreshed = await fixture.load();
  assert.equal(refreshed.complete, true);
  assert.equal(refreshed.ids.has("1200"), true);
  assert.deepEqual(fixture.ranges, [[0, 199], [199, 398]]);
  assert.equal(fixture.writeCount(), 1);
  assert.equal((await fixture.load()).cached, true);
  assert.equal(fixture.ranges.length, 2);
});

test("an expired lookup that fails cannot reuse the old catalog as proof of absence", async () => {
  const fixture = catalogFixture({ builtAt: Date.now() - catalog.MAX_CATALOG_AGE_MS, ids: [], failFetch: true });
  const fallback = await fixture.load();
  assert.equal(fallback.ids.has("1000"), true);
  assert.equal(fallback.complete, false);
  assert.equal(fallback.stale, true);
  assert.equal(fixture.writeCount(), 0);
});

test("when insertions shift a pagination boundary, keeps positives but rejects negative evidence", async () => {
  const ids = Array.from({ length: 210 }, (_, index) => String(1000 + index));
  const fixture = catalogFixture({ builtAt: Date.now() - catalog.MAX_CATALOG_AGE_MS, ids, shiftSecondPage: true });
  const partial = await fixture.load();
  assert.equal(partial.ids.has("1000"), true);
  assert.equal(partial.complete, false);
  assert.equal(fixture.writeCount(), 0);
});
