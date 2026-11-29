"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const assets = require("../src/netflix-subtitle-assets.js");

const movieId = "12345678";
const cueText = "The fox is asleep.";
const webvtt = "WEBVTT\nLanguage: en\n\n00:00:01.000 --> 00:00:05.000\n" + cueText + "\n";
const subtitleUrl = "https://example.oca.nflxvideo.net/opaque-text-object";
const mainSource = fs.readFileSync(require.resolve("../src/netflix-subtitle-assets-main.js"), "utf8");

function setup({ player = null, entries = [], text = cueText, content = webvtt, mime = "text/vtt", observedFetch } = {}) {
  const listeners = new Set();
  const selectionListeners = new Set();
  const events = [];
  class Xhr extends EventTarget { send() {} }
  const win = {
    URL, TextDecoder, TextEncoder, Event, CustomEvent, fetch: observedFetch, XMLHttpRequest: Xhr,
    setTimeout: (fn, delay) => setTimeout(fn, delay).unref(),
    dispatchEvent(event) {
      if (event.type === "nch-select-subtitle-track") for (const fn of selectionListeners) fn(event);
      else events.push(event.type);
    },
    location: new URL("https://www.netflix.com/watch/" + movieId),
    crypto: require("node:crypto"),
    performance: {
      getEntriesByType: type => type === "navigation" ? [{ name: win.location.href }] : entries,
      now: () => 400
    },
    addEventListener(type, fn) {
      if (type === "message") listeners.add(fn);
      if (type === "nch-select-subtitle-track") selectionListeners.add(fn);
    },
    removeEventListener(type, fn) { listeners.delete(fn); },
    postMessage(data) {
      queueMicrotask(() => {
        for (const fn of [...listeners]) fn({ data, origin: win.location.origin, source: world });
      });
    },
    netflix: { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer: {
      getAllPlayerSessionIds: () => player ? ["watch-session"] : [],
      getVideoPlayerBySessionId: () => player
    } }) } } } }
  };
  const context = vm.createContext(win);
  const world = vm.runInContext("globalThis", context);
  vm.runInContext(mainSource, context);
  const line = { innerText: text, getClientRects: () => [1], closest: () => null };
  const tracks = [];
  const video = { isConnected: true, currentSrc: "blob:movie", currentTime: 2,
    ownerDocument: { defaultView: world, location: win.location },
    closest: () => ({ querySelectorAll: () => [line] }), querySelectorAll: () => tracks };
  const requests = [];
  function fetch(url, options) {
    requests.push({ url, options });
    return Promise.resolve(new Response(content, { headers: { "content-type": mime } }));
  }
  function completeXhr({ url = subtitleUrl, type = "application/octet-stream", responseType = "arraybuffer",
    body = webvtt, status = 200, range = "" } = {}) {
    const xhr = new Xhr();
    const bytes = new TextEncoder().encode(body);
    Object.assign(xhr, { responseURL: url, status, responseType, response: bytes.buffer, responseText: body,
      getResponseHeader: key => new Headers({ "content-type": type, "content-length": bytes.length,
        "content-range": range }).get(key) });
    xhr.send();
    xhr.dispatchEvent(new Event("loadend"));
  }
  return { win, video, tracks, fetch, requests, completeXhr, events };
}

test("a selected HTML track reads all WebVTT cues and preserves sorted SRT timing", async t => {
  const fixture = setup();
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const track = { language: "en", mode: "showing" };
  fixture.tracks.push({ track, srclang: "en", src: subtitleUrl, kind: "subtitles", dataset: {}, parentElement: fixture.video });
  const result = await assets.load(fixture.video, { watchId: movieId, source: "en", track });
  assert.deepEqual(result, { language: "en", cues: [{ start: 1, end: 5, text: cueText }] });
  assert.equal(fixture.requests[0].options.credentials, "omit");
  assert.deepEqual(assets.parseFile("\uFEFF2\r\n00:00:05,000 --> 00:00:06,000\r\nLater\r\n\r\n1\r\n00:00:01,000 --> 00:00:03,000\r\nFirst").cues.map(c => c.text), ["First", "Later"]);
});

test("uses the matching current Netflix title and timed-text track, including its original audio metadata", async t => {
  const selected = { trackId: "caption-en", bcp47: "en" };
  const player = { getMovieId: () => movieId, getTimedTextTrack: () => selected,
    getAudioTrackList: () => [{ bcp47: "zh-Hant", displayName: "中文 [原始]" }],
    getTimedTextTrackList: () => [{ ...selected, isDefault: true, urls: [{ url: subtitleUrl }] },
      { trackId: "unused", bcp47: "th", src: "https://example.oca.nflxvideo.net/unused" }] };
  const fixture = setup({ player });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  assert.deepEqual(await assets.describe(fixture.video, movieId), {
    originalLanguage: "zh-hant", currentLanguage: "en", currentTrackId: "caption-en", defaultLanguage: "en",
    tracks: [{ id: "caption-en", label: "en", language: "en" }, { id: "unused", label: "th", language: "th" }]
  });
  assert.equal(fixture.requests.length, 0);
  assert.equal((await assets.load(fixture.video, { watchId: movieId, source: "original" })).cues[0].text, cueText);
  assert.deepEqual(fixture.requests.map(r => r.url), [subtitleUrl]);
  assert.equal(await assets.load(fixture.video, { watchId: movieId, source: "th" }), null);
  player.getMovieId = () => "99999999";
  assert.equal(await assets.load(fixture.video, { watchId: movieId, source: "en" }), null);
  assert.equal(fixture.requests.length, 1);
});

test("a timed-text performance URL requires matching dialogue, time and language", async t => {
  const entries = [{ name: subtitleUrl, startTime: 100, contentType: "text/vtt" },
    { name: "https://example.oca.nflxvideo.net/video", startTime: 200, contentType: "video/mp4" }];
  const fixture = setup({ entries });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const options = { watchId: movieId, source: "en", language: "en" };
  assert.equal((await assets.load(fixture.video, options)).language, "en");
  fixture.video.currentTime = 25;
  assert.equal(await assets.load(fixture.video, options), null);
  fixture.video.currentTime = 2;
  assert.equal(await assets.load(fixture.video, { ...options, source: "th", language: "th" }), null);
  fixture.video.closest = () => ({ querySelectorAll: () => [] });
  assert.equal(await assets.load(fixture.video, options), null);
  assert.ok(fixture.requests.every(r => r.url === subtitleUrl));
});

test("an already loaded caption can be recognized by MIME without reading Netflix's original response", async t => {
  const original = Promise.resolve({ ok: true, status: 200, url: subtitleUrl, headers: new Headers({ "content-type": "text/vtt" }) });
  const fixture = setup({ observedFetch: () => original });
  assert.equal(fixture.win.fetch(subtitleUrl), original);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const result = await assets.load(fixture.video, { watchId: movieId, source: "en", language: "en" });
  assert.equal(result.cues[0].text, cueText);
  assert.deepEqual(fixture.requests.map(r => r.url), [subtitleUrl]);
});

test("a player track that changes during a response cannot supply cues for the new selection", async t => {
  let active = { trackId: "one", bcp47: "en", url: subtitleUrl };
  const fixture = setup({ player: { getMovieId: () => movieId, getTimedTextTrack: () => active } });
  t.mock.method(globalThis, "fetch", async () => {
    active = { ...active, trackId: "two" };
    return new Response(webvtt);
  });
  assert.equal(await assets.load(fixture.video, { watchId: movieId, source: "en" }), null);
});

test("a large, partial or stale native response cannot become a whole subtitle file", async t => {
  const fixture = setup();
  const track = { language: "en", mode: "showing" };
  fixture.tracks.push({ track, srclang: "en", src: subtitleUrl, kind: "captions", dataset: {}, parentElement: fixture.video });
  const run = () => assets.load(fixture.video, { watchId: movieId, source: "en", track });
  t.mock.method(globalThis, "fetch", async () => new Response(webvtt, { headers: { "content-length": "999999999" } }));
  assert.equal(await run(), null);
  globalThis.fetch.mock.mockImplementation(async () => new Response(webvtt, { status: 206 }));
  assert.equal(await run(), null);
  globalThis.fetch.mock.mockImplementation(async () => {
    fixture.win.location.pathname = "/watch/56789";
    return new Response(webvtt);
  });
  assert.equal(await run(), null);
});

test("nested clear-text profile and CDN maps belong to the selected track only", async t => {
  const active = { trackId: "en-id", language: "en" };
  const descriptor = { new_track_id: "en-id", language: "en", ttDownloadables: {
    "nflx-cmisc": { downloadUrls: { a: subtitleUrl + "-image" } },
    "webvtt-lssdh-ios8": { downloadUrls: { "108": { url: subtitleUrl } } }
  } };
  const other = { new_track_id: "other", language: "th", urls: { "109": subtitleUrl + "-other" } };
  const fixture = setup({ text: "", player: { getMovieId: () => movieId,
    getTimedTextTrack: () => active, getTimedTextTrackList: () => [other, descriptor] } });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  assert.equal((await assets.load(fixture.video, { watchId: movieId, source: "en" })).language, "en");
  assert.deepEqual(fixture.requests.map(r => r.url), [subtitleUrl]);
});

test("an explicitly identified downloadable matches a whole resource path segment or a named query field", async t => {
  const active = { trackId: "one", bcp47: "en", downloadableIds: { "webvtt-lssdh-ios8": "111111", "image": "666666" } };
  const root = "https://example.oca.nflxvideo.net/";
  const entries = ["captions?downloadableId=111111", "range/1111110", "range/1-111111", "?expires=111111",
    "666666", "movie.m4s?downloadableId=111111"].map(path => ({ name: root + path, startTime: 100 }));
  const fixture = setup({ entries, text: "", player: { getMovieId: () => movieId, getTimedTextTrack: () => active } });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  assert.ok(await assets.load(fixture.video, { watchId: movieId, source: "en" }));
  assert.deepEqual(fixture.requests.map(r => r.url), [root + "captions?downloadableId=111111"]);
  entries[0].name = root + "111111";
  assert.ok(await assets.load(fixture.video, { watchId: movieId, source: "en" }));
  assert.equal(fixture.requests.at(-1).url, root + "111111");
});

test("an original opaque CDN XHR supplies a full track even after the ResourceTiming buffer fills", async t => {
  const selected = { bcp47: "en", trackId: "A:0:0;0;en;0;0;0;0;", isImageBased: false };
  const player = { getMovieId: () => movieId, getTimedTextTrack: () => selected,
    getTimedTextTrackList: () => [{ bcp47: "th", trackId: "thai" }, { bcp47: "th", trackId: "thai-sdh" }, selected] };
  const fixture = setup({ player, text: "", entries: Array(250).fill({ name: "https://example.oca.nflxvideo.net/range/1-100",
    startTime: 1, contentType: "" }) });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const opts = { watchId: movieId, source: "en" };
  fixture.completeXhr({ url: "https://example.oca.nflxvideo.net/?signed=opaque", type: "text/xml", body: "\uFEFF" + webvtt });
  assert.deepEqual(fixture.events, ["nch-subtitle-asset-ready"]);
  assert.deepEqual((await assets.load(fixture.video, opts)).cues, [{ start: 1, end: 5, text: cueText }]);
  assert.deepEqual(fixture.requests, []);
  fixture.win.location.pathname = "/watch/98765432";
  assert.equal(await assets.load(fixture.video, { ...opts, watchId: "98765432" }), null);
});

test("two variants of one language require unique timed dialogue in a captured file", async t => {
  const active = { trackId: "en-sdh", bcp47: "en" };
  const player = { getMovieId: () => movieId, getTimedTextTrack: () => active,
    getTimedTextTrackList: () => [active, { trackId: "en", bcp47: "en" }] };
  const fixture = setup({ player });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const reasons = [];
  const opts = { watchId: movieId, source: "en", onDiagnostic: code => reasons.push(code) };
  fixture.completeXhr();
  assert.equal((await assets.load(fixture.video, opts)).language, "en");
  fixture.video.currentTime = 20;
  assert.equal(await assets.load(fixture.video, opts), null);
  assert.deepEqual(reasons, ["identity_mismatch"]);
  fixture.video.currentTime = 2;
  fixture.completeXhr({ body: webvtt + "\n00:01:02.000 --> 00:01:05.000\nAnother line\n" });
  assert.equal(await assets.load(fixture.video, opts), null);
  assert.equal(reasons.at(-1), "identity_mismatch");
  fixture.video.closest = () => null;
  assert.equal(await assets.load(fixture.video, opts), null);
  assert.equal(reasons.at(-1), "needs_dialogue");
  assert.deepEqual(fixture.requests, []);
});

test("Netflix's localized Off menu entry can share Thai language without being a second Thai track", async () => {
  const thai = { bcp47: "th", trackId: "thai-dialogue", displayName: "泰語" };
  const off = { bcp47: "th", trackId: "thai-off-row", displayName: "關閉", isNoneTrack: false };
  let active = thai;
  const fixture = setup({ text: "", player: { getMovieId: () => movieId, getTimedTextTrack: () => active,
    getTimedTextTrackList: () => [off, thai, { bcp47: "en", trackId: "en" }] } });
  fixture.completeXhr({ body: webvtt.replace("Language: en", "Language: th") });
  assert.equal((await assets.load(fixture.video, { watchId: movieId, source: "th" })).language, "th");
  active = off;
  assert.equal((await assets.describe(fixture.video, movieId)).currentLanguage, "");
  assert.equal(await assets.load(fixture.video, { watchId: movieId, source: "th" }), null);
});

test("media, partial byte ranges, foreign hosts and unrecognized bytes cannot be captured", async () => {
  const fixture = setup();
  fixture.completeXhr({ type: "video/mp4" });
  fixture.completeXhr({ body: "<html>Sign in</html>" });
  fixture.completeXhr({ status: 206, range: "bytes 0-20/999" });
  fixture.completeXhr({ url: "https://example.org/random" });
  fixture.completeXhr({ body: "x".repeat(4 * 1024 * 1024 + 1) });
  assert.deepEqual(fixture.events, []);
  const reasons = [];
  assert.equal(await assets.load(fixture.video, { source: "en", watchId: movieId, onDiagnostic: code => reasons.push(code) }), null);
  assert.deepEqual(reasons, ["no_link"]);
});

test("an opaque generic Fetch response can supply its original caption bytes and leave the page body readable", async t => {
  const response = new Response(webvtt, { headers: { "content-type": "application/octet-stream" } });
  Object.defineProperty(response, "url", { value: subtitleUrl });
  const original = Promise.resolve(response);
  const fixture = setup({ observedFetch: () => original });
  const promise = fixture.win.fetch(subtitleUrl);
  assert.equal(promise, original);
  assert.equal(await (await promise).text(), webvtt);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.method(globalThis, "fetch", fixture.fetch);
  assert.equal((await assets.load(fixture.video, { watchId: movieId, source: "en", language: "en" })).language, "en");
  assert.equal(fixture.events.length, 1);
  assert.equal(fixture.requests.length, 0);
});

test("a second official subtitle reads its exact inactive descriptor and lists image tracks for the official picker", async t => {
  const en = { trackId: "en", bcp47: "en", displayName: "English", url: subtitleUrl + "-en" };
  const sdh = { ...en, trackId: "en-sdh", displayName: "English [CC]", url: subtitleUrl + "-sdh" };
  const th = { trackId: "th", bcp47: "th", displayName: "Thai" };
  let calls = 0;
  const player = { getMovieId: () => movieId, getTimedTextTrack: () => th, setTimedTextTrack: () => { calls++; },
    getTimedTextTrackList: () => [th, en, sdh, { ...th, trackId: "off", displayName: "關閉" }, { ...th, trackId: "pix", isImageBased: true }] };
  const fixture = setup({ player });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  assert.deepEqual((await assets.describe(fixture.video, movieId)).tracks.map(entry => entry.id), ["th", "en", "en-sdh", "pix"]);
  assert.deepEqual((await assets.describe(fixture.video, movieId)).tracks.filter(entry => entry.isImageBased).map(entry => entry.id), ["pix"]);
  assert.equal((await assets.loadSecondary(fixture.video, { watchId: movieId, language: "en", trackId: "en-sdh" })).language, "en");
  assert.deepEqual(fixture.requests.map(r => r.url), [sdh.url]);
  const reasons = [];
  assert.equal(await assets.loadSecondary(fixture.video, { watchId: movieId, language: "en", trackId: "th",
    onDiagnostic: reason => reasons.push(reason) }), null);
  assert.deepEqual(reasons, ["source_unavailable"]);
  assert.equal(calls, 0);
});

test("a fully loaded inactive native track supplies its complete cue list without fetching or changing modes", async t => {
  const fixture = setup();
  const track = { id: "eng", kind: "captions", language: "en", mode: "disabled",
    cues: [{ startTime: 2, endTime: 4, text: cueText }, { startTime: 99, endTime: 100, text: "The end." }] };
  fixture.video.textTracks = [track];
  fixture.tracks.push({ track, kind: "captions", srclang: "en", src: subtitleUrl, readyState: 2, dataset: {}, parentElement: fixture.video });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const file = await assets.loadSecondary(fixture.video, { watchId: movieId, language: "en", trackId: "eng" });
  assert.deepEqual(file.cues.map(cue => cue.start), [2, 99]);
  assert.equal(track.mode, "disabled");
  assert.equal(fixture.requests.length, 0);
});

function switchingFixture(onSelect) {
  const off = { trackId: "off", displayName: "關閉", bcp47: "th", isNoneTrack: false };
  const en = { trackId: "en", displayName: "English", bcp47: "en" };
  const sdh = { trackId: "en-sdh", displayName: "English [CC]", bcp47: "en" };
  const th = { trackId: "th", displayName: "Thai", bcp47: "th" };
  const state = { active: off, calls: [], off, en, sdh, th };
  const player = { getMovieId: () => movieId, getTimedTextTrack: () => state.active, getTimedTextTrackList: () => [off, en, sdh, th],
    setTimedTextTrack(track) { state.calls.push(track.trackId); state.active = track; onSelect?.(state, track); } };
  Object.assign(state, setup({ player, text: "Unrelated primary dialogue." }));
  return state;
}

test("a captured inactive Thai file is reused without disturbing an English primary subtitle", async () => {
  const f = switchingFixture();
  f.active = f.th;
  f.completeXhr({ body: webvtt.replace("Language: en", "Language: th") });
  f.active = f.en;
  assert.equal((await assets.loadSecondary(f.video, { watchId: movieId, source: "th" })).language, "th");
  assert.equal(f.active, f.en);
  assert.deepEqual(f.calls, []);
});

test("a temporary switch captures an exact SDH variant and restores the actual Off descriptor", async () => {
  const f = switchingFixture((state, track) => { if (track === state.sdh) state.completeXhr(); });
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "en", trackId: "en-sdh" });
  assert.equal(file.cues[0].text, cueText);
  assert.deepEqual(f.calls, ["en-sdh", "off"]);
  assert.equal(f.active, f.off);
});

test("an uncaptured current source reloads through Off and returns to the original track", async () => {
  const f = switchingFixture((state, track) => { if (track === state.th) state.completeXhr({ body: webvtt.replace("Language: en", "Language: th") }); });
  f.active = f.th;
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "current" });
  assert.equal(file.language, "th");
  assert.equal(f.active, f.th);
  assert.deepEqual(f.calls, ["off", "th"]);
});

test("abort restores a secondary selection unless the user or next title already changed the player", async () => {
  for (const outcome of ["abort", "manual", "navigate"]) {
    const ctl = new AbortController();
    const f = switchingFixture((state, track) => {
      if (track !== state.th) return;
      if (outcome === "manual") state.active = state.sdh;
      if (outcome === "navigate") state.win.location.pathname = "/watch/98765432";
      ctl.abort();
    });
    f.active = f.en;
    assert.equal(await assets.loadSecondary(f.video, { watchId: movieId, source: "th", signal: ctl.signal }), null);
    assert.deepEqual(f.calls, outcome === "abort" ? ["th", "en"] : ["th"]);
    if (outcome === "manual") assert.equal(f.active, f.sdh);
  }
});

test("concurrent secondary reads serialize native changes and keep the public primary language stable", async () => {
  let visiblePrimary;
  const f = switchingFixture((state, track) => {
    if (track === state.off) return;
    visiblePrimary = assets.describe(state.video, movieId);
    setTimeout(() => state.completeXhr({ body: webvtt.replace("Language: en", "Language: " + track.bcp47) }), 15);
  });
  const results = await Promise.all([assets.loadSecondary(f.video, { watchId: movieId, language: "en", trackId: "en" }),
    assets.loadSecondary(f.video, { watchId: movieId, language: "th" })]);
  assert.deepEqual(results.map(file => file.language), ["en", "th"]);
  assert.equal((await visiblePrimary).currentLanguage, "");
  assert.deepEqual(f.calls, ["en", "off", "th", "off"]);
  assert.equal(f.active, f.off);
});

function fakeBitmapParser(t) {
  const file = { language: "ja", imageTrack: { width: 1920, height: 1080 },
    cues: [{ start: 2, end: 4, image: "blob:validated-png", width: 200, height: 60 }] };
  const previous = globalThis.NetflixSubtitleImages;
  globalThis.NetflixSubtitleImages = { parse: bytes => bytes[4] === 42 ? file : null };
  t.after(() => { if (previous) globalThis.NetflixSubtitleImages = previous; else delete globalThis.NetflixSubtitleImages; });
  return file;
}

test("official bitmap packages use the exact highest-resolution link and are excluded from AI sources", async t => {
  const file = fakeBitmapParser(t);
  const en = { trackId: "en", bcp47: "en" };
  const url = "https://example.oca.nflxvideo.net/full.zip";
  const image = { trackId: "ja-png", bcp47: "ja", downloadables: [
    { isImage: true, height: 720, downloadUrls: { cdn: url + "?small" } },
    { isImage: true, height: 1080, urls: [{ url }] }] };
  const fixture = setup({ player: { getMovieId: () => movieId, getTimedTextTrack: () => en, getTimedTextTrackList: () => [en, image] },
    content: Uint8Array.of(80, 75, 3, 4, 42), mime: "application/zip" });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const options = { watchId: movieId, language: "ja", trackId: "ja-png" };
  const reasons = [];
  assert.equal(await assets.loadSecondary(fixture.video, { ...options, onDiagnostic: code => reasons.push(code) }), null);
  assert.deepEqual(reasons, ["image_source"]);
  assert.equal(fixture.requests.length, 0);
  assert.deepEqual(await assets.loadSecondary(fixture.video, { ...options, allowImages: true }), file);
  assert.deepEqual(fixture.requests.map(entry => entry.url), [url]);
  assert.equal(fixture.requests[0].options.credentials, "omit");
});

test("a bitmap ZIP observed during an explicit official track switch restores primary and validates the whole package", async t => {
  const file = fakeBitmapParser(t);
  const en = { trackId: "en", bcp47: "en" };
  const ja = { trackId: "ja", bcp47: "ja", isImageBased: true };
  const url = "https://example.oca.nflxvideo.net/?ordinary-caption-object";
  let active = en;
  const calls = [];
  const fixture = setup({ player: { getMovieId: () => movieId, getTimedTextTrack: () => active, getTimedTextTrackList: () => [en, ja],
    setTimedTextTrack(next) {
      active = next; calls.push(next);
      if (next === ja) {
        fixture.completeXhr({ url: "https://example.oca.nflxvideo.net/range/0-65535", type: "application/octet-stream", body: "PK\x03\x04*" });
        fixture.completeXhr({ url, type: "application/octet-stream", body: "PK\x03\x04*" });
      }
    } }, content: Uint8Array.of(80, 75, 3, 4, 42), mime: "application/octet-stream" });
  t.mock.method(globalThis, "fetch", fixture.fetch);
  fixture.completeXhr({ url: url + "-before-switch", type: "application/zip", body: "PK\x03\x04*" });
  assert.deepEqual(await assets.loadSecondary(fixture.video, { watchId: movieId, language: "ja", allowImages: true }), file);
  assert.deepEqual(calls, [ja, en]);
  assert.deepEqual(fixture.requests.map(entry => entry.url), [url]);
});

test("automatic selection skips an unavailable original language and synthetic fullscreen tracks", async t => {
  const en = { trackId: "en", bcp47: "en", url: subtitleUrl };
  const th = { trackId: "th", bcp47: "th", isDefault: true, url: subtitleUrl + "-th" };
  const fixture = setup({ player: { getMovieId: () => movieId, getTimedTextTrack: () => en, getTimedTextTrackList: () => [en, th],
    getAudioTrackList: () => [{ bcp47: "ja", isOriginal: true }] }, content: webvtt.replace("Language: en", "Language: th") });
  fixture.video.textTracks = [{ label: "第二字幕", id: "synthetic", kind: "captions", language: "ja", mode: "showing" }];
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const metadata = await assets.describe(fixture.video, movieId);
  assert.equal(metadata.currentTrackId, "en");
  assert.deepEqual(metadata.tracks.map(entry => entry.id), ["en", "th"]);
  assert.equal((await assets.loadSecondary(fixture.video, { watchId: movieId, source: "original" })).language, "th");
  assert.deepEqual(fixture.requests.map(entry => entry.url), [th.url]);
});

test("a rejected native restoration is retried against the exact original descriptor", async () => {
  const en = { trackId: "en", bcp47: "en" }, th = { trackId: "th", bcp47: "th" };
  let active = th, restorations = 0;
  const fixture = setup({ player: { getMovieId: () => movieId, getTimedTextTrack: () => active,
    getTimedTextTrackList: () => [th, en], setTimedTextTrack(next) {
      if (next === th && ++restorations === 1) return Promise.reject(new Error("Busy"));
      active = next;
      if (next === en) fixture.completeXhr();
    } } });
  assert.equal((await assets.loadSecondary(fixture.video, { watchId: movieId, source: "en" })).language, "en");
  assert.equal(active, th);
  assert.equal(restorations, 2);
});
