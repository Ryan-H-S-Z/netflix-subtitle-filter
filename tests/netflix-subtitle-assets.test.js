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
const opaqueUrl = "https://example.oca.nflxvideo.net/?signed=opaque";
const mainSource = fs.readFileSync(require.resolve("../src/netflix-subtitle-assets-main.js"), "utf8");

function setup({ player = null, entries = [], text = cueText, content = webvtt, mime = "text/vtt", observedFetch, PerformanceObserver } = {}) {
  const listeners = new Set();
  const selectionListeners = new Set();
  const events = [];
  class Xhr extends EventTarget { send() {} }
  const originalSend = Xhr.prototype.send;
  const win = {
    URL, TextDecoder, TextEncoder, Event, CustomEvent, PerformanceObserver, fetch: observedFetch, XMLHttpRequest: Xhr,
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
  const unsafeHeaderReads = [];
  function completeXhr({ url = opaqueUrl, type = "application/octet-stream", responseType = "arraybuffer",
    body = webvtt, status = 200, range = "", exposeRange = Boolean(range), deferCompletion = false } = {}) {
    const xhr = new Xhr();
    const bytes = new TextEncoder().encode(body);
    const headers = new Headers({ "content-type": type, "content-length": String(bytes.length) });
    if (exposeRange && range) headers.set("content-range", range);
    Object.assign(xhr, { responseURL: url, status, responseType, response: bytes.buffer, responseText: body,
      getAllResponseHeaders: () => Array.from(headers, ([key, value]) => key + ": " + value + "\r\n").join(""),
      getResponseHeader(key) {
        if (key.toLowerCase() === "content-range" && !exposeRange) unsafeHeaderReads.push(key);
        return headers.get(key);
      } });
    xhr.send();
    const finish = () => xhr.dispatchEvent(new Event("loadend"));
    if (deferCompletion) return finish;
    finish();
  }
  return { win, video, line, tracks, fetch, requests, completeXhr, events, originalSend, unsafeHeaderReads };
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

test("a sign shared by two distinct timing files needs another line, while complete CDN mirrors agree", async t => {
  const shortUrl = subtitleUrl + "-forced";
  const fullUrl = subtitleUrl + "-full";
  const mirrorUrl = subtitleUrl + "-mirror";
  const full = webvtt + "\n00:00:06.000 --> 00:00:09.000\nThey have woken up.\n";
  // Timing candidates are visited newest first, so the short file is checked first.
  const entries = [mirrorUrl, fullUrl, shortUrl].map(name => ({ name, startTime: 100, contentType: "text/vtt" }));
  const f = setup({ entries });
  t.mock.method(globalThis, "fetch", async url => new Response(url === shortUrl ? webvtt : full));
  let reason;
  const options = { watchId: movieId, source: "en", onDiagnostic: value => { reason = value; } };
  assert.equal(await assets.load(f.video, options), null);
  assert.equal(reason, "needs_dialogue");
  f.line.innerText = "They have woken up.";
  f.video.currentTime = 7;
  assert.deepEqual((await assets.load(f.video, options))?.cues.map(cue => cue.text), [cueText, f.line.innerText]);
});

test("starting playback and listing subtitle languages leave Netflix transports and response bodies untouched", async () => {
  const response = new Response("video bytes", { headers: { "content-type": "application/octet-stream" } });
  let clones = 0;
  response.clone = () => { clones++; throw new Error("The startup response should only be read by Netflix"); };
  const promise = Promise.resolve(response);
  const originalFetch = () => promise;
  const f = setup({ observedFetch: originalFetch });
  await assets.describe(f.video, movieId);
  assert.equal(f.win.fetch, originalFetch);
  assert.equal(f.win.XMLHttpRequest.prototype.send, f.originalSend);
  assert.equal(f.win.fetch(opaqueUrl), promise);
  f.completeXhr({ type: "text/xml" });
  assert.equal(await (await promise).text(), "video bytes");
  assert.deepEqual(f.events, []);
  assert.equal(clones, 0);
});

test("completed opaque XML subtitles remain discoverable through Resource Timing without a player transport hook", async t => {
  let notify;
  const originalFetch = () => { throw new Error("Timing observation must not fetch"); };
  class PerformanceObserver {
    constructor(callback) { notify = callback; }
    observe() {}
  }
  const fixture = setup({ observedFetch: originalFetch, PerformanceObserver });
  notify({ getEntries: () => [
    { name: "https://example.oca.nflxvideo.net/range/0-5000", startTime: 50, contentType: "" },
    { name: opaqueUrl, startTime: 51, contentType: "text/xml" }
  ] });
  assert.equal(fixture.win.fetch, originalFetch);
  assert.equal(fixture.win.XMLHttpRequest.prototype.send, fixture.originalSend);
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const options = { watchId: movieId, source: "en", language: "en" };
  assert.equal((await assets.load(fixture.video, options)).cues[0].text, cueText);
  fixture.video.currentTime = 30;
  assert.equal(await assets.load(fixture.video, options), null);
  assert.deepEqual(fixture.requests.map(row => row.url), [opaqueUrl, opaqueUrl]);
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

test("an explicitly requested opaque XHR survives a full ResourceTiming buffer and is scoped to its title", async () => {
  const f = switchingFixture((state, track) => {
    if (track === state.en) state.completeXhr({ type: "text/xml", body: "\uFEFF" + webvtt });
  }, { entries: Array(250).fill({ name: "https://example.oca.nflxvideo.net/range/1-100", startTime: 1, contentType: "" }) });
  const file = await assets.loadSecondary(f.video, { watchId: movieId, language: "en", trackId: "en" });
  assert.deepEqual(file.cues, [{ start: 1, end: 5, text: cueText }]);
  assert.deepEqual(f.events, ["nch-subtitle-asset-ready"]);
  assert.equal(f.win.XMLHttpRequest.prototype.send, f.originalSend);
  assert.deepEqual(f.requests, []);
  f.win.location.pathname = "/watch/98765432";
  assert.equal(await assets.load(f.video, { watchId: "98765432", source: "en" }), null);
});

test("cross-origin subtitle XHRs accept complete 200 and exposed whole-file 206 responses without probing hidden headers", async () => {
  for (const status of [200, 206]) {
    const bytes = Buffer.byteLength(webvtt);
    const f = switchingFixture((state, track) => {
      if (track !== state.en) return;
      const partial = webvtt.replace(cueText, "Partial subtitle");
      state.completeXhr({ body: partial, status: 206, range: "bytes 0-20/999" });
      state.completeXhr({ body: partial, status: 206, range: "bytes 0-20/999", exposeRange: false });
      state.completeXhr({ status, range: status === 206 ? `bytes 0-${bytes - 1}/${bytes}` : "" });
    });
    const file = await assets.loadSecondary(f.video, { watchId: movieId, language: "en", trackId: "en" });
    assert.deepEqual(file?.cues, [{ start: 1, end: 5, text: cueText }]);
    assert.deepEqual(f.events, ["nch-subtitle-asset-ready"]);
    assert.deepEqual(f.unsafeHeaderReads, []);
  }
});

test("two conflicting captures for the same requested track cannot be chosen by language alone", async () => {
  const f = switchingFixture((state, track) => {
    if (track === state.sdh) {
      state.completeXhr();
      state.completeXhr({ body: webvtt + "\n00:01:02.000 --> 00:01:05.000\nAnother line\n" });
    }
  });
  const reasons = [];
  assert.equal(await assets.loadSecondary(f.video, { watchId: movieId, source: "en", trackId: "en-sdh",
    onDiagnostic: code => reasons.push(code) }), null);
  assert.deepEqual(reasons, ["ambiguous_files"]);
  assert.deepEqual(f.requests, []);
});

test("Netflix's localized Off row can share Thai language without counting as an additional Thai subtitle", async () => {
  const f = switchingFixture((state, track) => {
    if (track === state.th) state.completeXhr({ body: webvtt.replace("Language: en", "Language: th") });
  });
  assert.equal((await assets.loadSecondary(f.video, { watchId: movieId, source: "th" })).language, "th");
  assert.equal(f.active, f.off);
  const meta = await assets.describe(f.video, movieId);
  assert.equal(meta.currentLanguage, "");
  assert.equal(meta.tracks.filter(track => track.language === "th").length, 1);
});

test("media, partial byte ranges, foreign hosts and unrecognized bytes cannot be captured even during a subtitle switch", async () => {
  const f = switchingFixture((state, track) => {
    if (track !== state.en) return;
    state.completeXhr({ type: "video/mp4" });
    state.completeXhr({ body: "<html>Sign in</html>" });
    state.completeXhr({ status: 206, range: "bytes 0-20/999" });
    state.completeXhr({ url: "https://example.org/random" });
    state.completeXhr({ url: "https://example.oca.nflxvideo.net/range/20-25" });
    state.completeXhr({ body: "x".repeat(4 * 1024 * 1024 + 1) });
    state.completeXhr({ type: "text/xml" });
  });
  assert.equal((await assets.loadSecondary(f.video, { source: "en", watchId: movieId })).language, "en");
  assert.deepEqual(f.events, ["nch-subtitle-asset-ready"]);
});

test("an explicit subtitle switch can read a Fetch caption without cloning adjacent video segments", async () => {
  const response = new Response(webvtt, { headers: { "content-type": "application/octet-stream" } });
  Object.defineProperty(response, "url", { value: opaqueUrl });
  const video = new Response("original movie bytes", { headers: { "content-type": "application/octet-stream" } });
  Object.defineProperty(video, "url", { value: "https://example.oca.nflxvideo.net/range/1-500" });
  let mediaClones = 0;
  video.clone = () => { mediaClones++; throw new Error("Never clone media streams"); };
  const captionPromise = Promise.resolve(response), videoPromise = Promise.resolve(video);
  function originalFetch(url) { return url === opaqueUrl ? captionPromise : videoPromise; }
  let pageText, pageVideo, returnedPromise;
  const f = switchingFixture((state, track) => {
    if (track !== state.en) return;
    returnedPromise = state.win.fetch(opaqueUrl);
    pageText = returnedPromise.then(result => result.text());
    pageVideo = state.win.fetch(video.url).then(result => result.text());
  }, { observedFetch: originalFetch });
  assert.equal((await assets.loadSecondary(f.video, { watchId: movieId, source: "en" })).language, "en");
  assert.equal(returnedPromise, captionPromise);
  assert.equal(await pageText, webvtt);
  assert.equal(await pageVideo, "original movie bytes");
  assert.equal(mediaClones, 0);
  assert.equal(f.win.fetch, originalFetch);
  assert.equal(f.win.XMLHttpRequest.prototype.send, f.originalSend);
  assert.equal(f.requests.length, 0);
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

function switchingFixture(onSelect, options = {}) {
  const off = { trackId: "off", displayName: "關閉", bcp47: "th", isNoneTrack: false };
  const en = { trackId: "en", displayName: "English", bcp47: "en" };
  const sdh = { trackId: "en-sdh", displayName: "English [CC]", bcp47: "en" };
  const th = { trackId: "th", displayName: "Thai", bcp47: "th" };
  const state = { active: off, calls: [], off, en, sdh, th };
  const player = { getMovieId: () => movieId, getTimedTextTrack: () => state.active, getTimedTextTrackList: () => [off, en, sdh, th],
    setTimedTextTrack(track) { state.calls.push(track.trackId); state.active = track; onSelect?.(state, track); } };
  Object.assign(state, setup({ player, text: "Unrelated primary dialogue.", ...options }));
  return state;
}

test("a captured inactive Thai file is reused without disturbing an English primary subtitle", async () => {
  const f = switchingFixture((state, track) => {
    if (track === state.th) state.completeXhr({ body: webvtt.replace("Language: en", "Language: th") });
  });
  assert.equal((await assets.loadSecondary(f.video, { watchId: movieId, source: "th" })).language, "th");
  f.calls.length = 0;
  f.active = f.en;
  assert.equal((await assets.loadSecondary(f.video, { watchId: movieId, source: "th" })).language, "th");
  assert.equal(f.active, f.en);
  assert.deepEqual(f.calls, []);
});

test("an official timing candidate is read once and checked again after Netflix paints the borrowed language", async t => {
  const entries = [];
  const chinese = "这是一句完整的中文对白";
  const content = webvtt.replace("Language: en", "Language: zh-Hans").replace(cueText, chinese);
  const f = switchingFixture((state, track) => {
    if (track === state.th) entries.push({ name: subtitleUrl, startTime: 100, contentType: "text/vtt" });
  }, { entries, content, text: "まだ日本語の字幕です" });
  Object.assign(f.th, { trackId: "zh-hans-primary", bcp47: "zh-Hans" });
  Object.assign(f.sdh, { trackId: "ja-cc", bcp47: "ja" });
  f.active = f.sdh;
  t.mock.method(globalThis, "fetch", (url, options) => {
    const response = f.fetch(url, options);
    f.line.innerText = chinese;
    return response;
  });
  const result = await assets.loadSecondary(f.video, { watchId: movieId, language: "zh-hans", trackId: f.th.trackId, allowImages: true });
  assert.deepEqual(result?.cues.map(cue => cue.text), [chinese]);
  assert.deepEqual(f.requests.map(request => request.url), [subtitleUrl]);
  assert.equal(f.active, f.sdh);
  assert.deepEqual(f.calls, [f.th.trackId, f.sdh.trackId]);
});

test("a primary dialogue sample is refreshed while verifying a previously read matching-language candidate", async t => {
  const entries = [{ name: subtitleUrl, startTime: 100, contentType: "text/vtt" }];
  const f = switchingFixture(null, { entries, text: "Previously displayed subtitle line." });
  f.active = f.en;
  t.mock.method(globalThis, "fetch", (url, options) => {
    f.line.innerText = cueText;
    return f.fetch(url, options);
  });
  const result = await assets.loadSecondary(f.video, { watchId: movieId, language: "en", trackId: f.en.trackId, allowImages: true });
  assert.equal(result?.cues[0].text, cueText);
  assert.equal(f.requests.length, 1);
  assert.equal(f.active, f.en);
});

test("a quiet borrowed track retains its diagnostic after unrelated languages and an empty timing buffer", async t => {
  const entries = [];
  const japanese = subtitleUrl + "-ja";
  const f = switchingFixture((state, track) => {
    if (track === state.th) {
      entries.push(...[japanese, subtitleUrl].map(name => ({ name, startTime: 100, contentType: "text/vtt" })));
    }
  }, { entries, text: "" });
  f.active = f.en;
  Object.assign(f.th, { trackId: "zh-hans-primary", bcp47: "zh-Hans" });
  t.mock.method(globalThis, "fetch", async url => {
    entries.length = 0;
    return new Response(webvtt.replace("Language: en", "Language: " + (url === japanese ? "ja" : "zh-Hans")));
  });
  let diagnostic;
  const result = await assets.loadSecondary(f.video, { watchId: movieId, language: "zh-hans", trackId: f.th.trackId,
    allowImages: true, onDiagnostic: code => { diagnostic = code; } });
  assert.equal(result, null);
  assert.equal(diagnostic, "target_unverified");
  assert.equal(f.active, f.en);
});

test("an Off or bitmap primary does not promise verification on future text dialogue", async () => {
  await Promise.all(["off", "bitmap"].map(async mode => {
    const f = switchingFixture((state, track) => {
      if (track === state.en) state.completeXhr({ body: webvtt.replace("Language: en\n", "") });
    }, { text: "" });
    f.th.isImageBased = true;
    const primary = mode === "off" ? f.off : f.th;
    f.active = primary;
    let diagnostic;
    const result = await assets.loadSecondary(f.video, { watchId: movieId, language: "en", trackId: f.en.trackId,
      allowImages: true, onDiagnostic: code => { diagnostic = code; } });
    assert.equal(result, null);
    assert.equal(diagnostic, "target_unverified_terminal");
    assert.equal(f.active, primary);
  }));
});

test("a temporary switch captures an exact SDH variant and restores the actual Off descriptor", async () => {
  const f = switchingFixture((state, track) => { if (track === state.sdh) state.completeXhr(); });
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "en", trackId: "en-sdh" });
  assert.equal(file.cues[0].text, cueText);
  assert.deepEqual(f.calls, ["en-sdh", "off"]);
  assert.equal(f.active, f.off);
});

test("an uncaptured current source reloads through Off and returns to the original track", async () => {
  const f = switchingFixture((state, track) => {
    if (track === state.th) state.completeXhr({ body: webvtt.replace("Language: en", "Language: th") });
  }, { text: cueText });
  f.active = f.th;
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "current" });
  assert.equal(file.language, "th");
  assert.equal(f.active, f.th);
  assert.deepEqual(f.calls, ["off", "th"]);
});

test("a delayed same-language forced file requested by Off cannot be attributed to the restored dialogue track", async () => {
  const expected = webvtt.replace("Language: en", "Language: th");
  let finishOff;
  const f = switchingFixture((state, track) => {
    if (track === state.off) {
      finishOff = state.completeXhr({ body: expected.replace(cueText, "A forced sign."), deferCompletion: true });
    } else if (track === state.th) {
      finishOff();
      state.completeXhr({ body: expected });
    }
  }, { text: "" });
  f.active = f.th;
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "current" });
  assert.deepEqual(file?.cues.map(cue => cue.text), [cueText]);
  assert.equal(f.active, f.th);
  assert.equal(f.events.length, 1);
});

test("primary dialogue from before an Off reload rules out a still-painted same-language forced caption", async t => {
  const expected = webvtt.replace("Language: en", "Language: th");
  const forced = expected.replace(cueText, "A forced sign.");
  const entries = [];
  const f = switchingFixture((state, track) => {
    if (track !== state.th) return;
    state.line.innerText = "A forced sign.";
    state.completeXhr({ body: forced });
    entries.push({ name: subtitleUrl, startTime: 100, contentType: "text/vtt" });
  }, { text: cueText, entries, content: expected });
  f.active = f.th;
  t.mock.method(globalThis, "fetch", f.fetch);
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "current" });
  assert.deepEqual(file?.cues, [{ start: 1, end: 5, text: cueText }]);
  assert.deepEqual(f.requests.map(entry => entry.url), [subtitleUrl]);
  assert.equal(f.active, f.th);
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
    getAudioTrackList: () => [{ bcp47: "ja", isOriginal: true }] }, content: webvtt });
  fixture.video.textTracks = [{ label: "第二字幕", id: "synthetic", kind: "captions", language: "ja", mode: "showing" }];
  t.mock.method(globalThis, "fetch", fixture.fetch);
  const metadata = await assets.describe(fixture.video, movieId);
  assert.equal(metadata.currentTrackId, "en");
  assert.deepEqual(metadata.tracks.map(entry => entry.id), ["en", "th"]);
  assert.equal((await assets.loadSecondary(fixture.video, { watchId: movieId, source: "original" })).language, "en");
  assert.deepEqual(fixture.requests.map(entry => entry.url), [en.url]);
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

test("quality picker requests only an advertised resolution on the matching movie", async () => {
  const calls = [];
  const player = {
    getMovieId: () => movieId,
    getVideoTracks: () => [{trackId: "hd", height: 1080}, {trackId: "4ka", height: 2160, bitrate: 6000},
      {trackId: "4kb", height: 2160, bitrate: 9000}],
    setVideoTrack: (...args) => calls.push(args)
  };
  const {video} = setup({player});
  video.readyState = 4;
  const inventory = await assets.videoQuality(video, movieId);
  assert.deepEqual(Array.from(inventory.heights), [2160, 1080]);
  await assets.videoQuality(video, movieId, 720);
  assert.equal(calls.length, 0);
  assert.equal((await assets.videoQuality(video, movieId, 2160)).status, "requested");
  assert.deepEqual(calls, [["4kb", true]]);
  delete player.setVideoTrack;
  assert.equal((await assets.videoQuality(video, movieId)).status, "unsupported");
});

test("automatically uses the selected English track when the Thai original cannot be verified", async t => {
  const th = { trackId:"thai", bcp47:"th", url: subtitleUrl + "-thai" };
  const en = { trackId:"english", bcp47:"en", url: subtitleUrl + "-english" };
  const f = setup({player: { getMovieId: () => movieId, getTimedTextTrack: () => en,
    getTimedTextTrackList: () => [th, en], getAudioTrackList: () => [{bcp47:"th", isOriginal:true}] }});
  t.mock.method(globalThis,"fetch", f.fetch); // Both URLs return an English file, invalid for the Thai track.
  assert.equal(await assets.loadSecondary(f.video,{watchId:movieId,source:"th"}),null);
  const file = await assets.loadSecondary(f.video,{watchId:movieId,source:"original"});
  assert.equal(file?.language,"en");
  assert.equal(file?.cues[0].text,cueText);
});

test("a track-specific captured file can supply English text despite the Thai menu label", async () => {
  const f = switchingFixture((state, track) => {
    if (track === state.th) state.completeXhr({ body: webvtt });
  });
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "th" });
  assert.equal(file?.language, "en");
  assert.equal(file?.cues[0].text, cueText);
  assert.equal(f.active, f.off);
});

test("borrows English after the selected original is unavailable and restores Thai", async () => {
  const f = switchingFixture((state, track) => {
    if (track === state.en) state.completeXhr({ body: webvtt });
  });
  f.active = f.th;
  f.video.ownerDocument.defaultView.netflix.appContext.state.playerApp.getAPI()
    .videoPlayer.getVideoPlayerBySessionId().getAudioTrackList = () => [{ bcp47: "th", isOriginal: true }];
  const file = await assets.loadSecondary(f.video, { watchId: movieId, source: "original" });
  assert.equal(file?.language, "en");
  assert.equal(file?.cues[0].text, cueText);
  assert.ok(f.calls.includes("en"));
  assert.equal(f.active, f.th);
});

test("a paused multilined subtitle still matches nested Netflix caption nodes and typographic quotes", async t => {
  const entries = [{name:subtitleUrl,startTime:100,contentType:"text/vtt"}];
  const f = setup({entries,content:webvtt.replace(cueText,"You can't leave the house..."),text:"You can’t leave\nthe house…"});
  const outer = {...f.line, contains:node=>node===f.line};
  f.video.closest = () => ({querySelectorAll:()=>[outer,f.line]});
  f.video.paused = true;
  t.mock.method(globalThis,"fetch",f.fetch);
  assert.equal((await assets.load(f.video,{watchId:movieId,source:"en",language:"en"}))?.language,"en");
  f.line.innerText = "A different line entirely.";
  assert.equal(await assets.load(f.video,{watchId:movieId,source:"en",language:"en"}),null);
});

test("Thai display wrapping can differ while dialogue characters and timing must match", async t => {
  const entries = [{name:subtitleUrl,startTime:100,contentType:"text/vtt"}];
  const text = "สวัสดีตอนเช้าครับ";
  const content = webvtt.replace("Language: en","Language: th").replace(cueText,text);
  const f = setup({entries,content,text:"สวัสดี\nตอนเช้าครับ"});
  t.mock.method(globalThis,"fetch",f.fetch);
  const options = {watchId:movieId,source:"th",language:"th"};
  assert.equal((await assets.load(f.video,options))?.cues[0].text,text);
  f.line.innerText += "ไหม";
  assert.equal(await assets.load(f.video,options),null);
  f.line.innerText = text;
  f.video.currentTime = 12;
  assert.equal(await assets.load(f.video,options),null);
});

test("Thai ISO aliases agree and an unspecified header retains the verified track language", async t => {
  const th = {trackId:"thai", bcp47:"tha-TH", url:subtitleUrl};
  const f = setup({player:{getMovieId:()=>movieId,getTimedTextTrack:()=>th,getTimedTextTrackList:()=>[th]}});
  let header = "tha";
  t.mock.method(globalThis,"fetch",async()=>new Response(webvtt.replace("Language: en","Language: "+header)));
  const options = {watchId:movieId,source:"th"};
  assert.ok(await assets.loadSecondary(f.video,options));
  header = "und";
  assert.equal((await assets.loadSecondary(f.video,options)).language,"th-th");
  header = "en";
  assert.equal((await assets.loadSecondary(f.video,options)).language,"en");
});

test("rereads a mismarked track URL once after Netflix selects the requested Thai track", async t => {
  const f = switchingFixture();
  f.th.url = subtitleUrl;
  f.active = f.en;
  const reads = [];
  t.mock.method(globalThis,"fetch", async (_url,options)=>{
    reads.push(options.cache);
    return new Response(f.active===f.th ? webvtt.replace("Language: en","Language: th") : webvtt);
  });
  const result = await assets.loadSecondary(f.video,{watchId:movieId,source:"th"});
  assert.equal(result?.language,"th");
  assert.deepEqual(reads,["default","reload"]);
  assert.equal(f.active,f.en);
});

test("reads Thai dialogue from the active descriptor when the menu entry offers English", async t => {
  const selected = {trackId:"thai",bcp47:"th",url:subtitleUrl};
  const listed = {...selected,url:subtitleUrl+"-english"};
  const f = setup({player:{getMovieId:()=>movieId,getTimedTextTrack:()=>selected,getTimedTextTrackList:()=>[listed]},
    text:"สวัสดีตอนเช้าครับ"});
  const thai = webvtt.replace(cueText,"สวัสดีตอนเช้าครับ")
    + "\n00:00:05.000 --> 00:00:07.000\nวันนี้เป็นอย่างไรบ้าง\n\n00:00:08.000 --> 00:00:10.000\nยินดีที่ได้พบกัน\n";
  let content = thai;
  t.mock.method(globalThis,"fetch",async url=>new Response(url===subtitleUrl ? content : webvtt));
  const options = {watchId:movieId,source:"original"};
  const result = await assets.loadSecondary(f.video,options);
  assert.equal(result?.language,"th");
  assert.equal(result.cues.length,3);
  content = thai.replace("วันนี้เป็นอย่างไรบ้าง","How are you today?").replace("ยินดีที่ได้พบกัน","Good to meet you.");
  assert.equal((await assets.loadSecondary(f.video,options)).language,"en");
});

test("an unlinked mislabeled Thai candidate requires Thai dialogue at the exact playback time", async t => {
  const entries = [{name:subtitleUrl,startTime:100,contentType:"text/vtt"}];
  const text = "สวัสดีตอนเช้าครับ";
  const content = webvtt.replace(cueText,text)
    + "\n00:00:06.000 --> 00:00:08.000\nยินดีที่ได้พบกัน\n\n00:00:09.000 --> 00:00:10.000\nแล้วเจอกันใหม่\n";
  const f = setup({entries,text,content});
  t.mock.method(globalThis,"fetch",f.fetch);
  const options = {watchId:movieId,source:"th",language:"th"};
  assert.equal((await assets.load(f.video,options))?.language,"th");
  f.video.currentTime = 7;
  assert.equal(await assets.load(f.video,options),null);
  f.line.innerText = "";
  assert.equal(await assets.load(f.video,options),null);
});

test("a 12-cue signs file cannot mask a full dialogue file for a one-hour episode", async t => {
  const sparse = Array.from({length: 12}, (_, i) => i * 280);
  const full = Array.from({length: 720}, (_, i) => i * 5);
  const vtt = starts => "WEBVTT\nLanguage: en\n\n" + starts.map(seconds => {
    const stamp = n => new Date(n * 1000).toISOString().slice(11, 23);
    return stamp(seconds) + " --> " + stamp(seconds + 2) + "\nLine " + seconds + "\n";
  }).join("\n");
  const en = {trackId: "en", bcp47: "en", url: subtitleUrl};
  const listed = {...en, url: subtitleUrl + "-full"};
  const f = setup({player: {getMovieId: () => movieId, getTimedTextTrack: () => en,
    getTimedTextTrackList: () => [listed]}});
  f.video.duration = 3600;
  t.mock.method(globalThis, "fetch", async url => new Response(vtt(url === en.url ? sparse : full)));
  const file = await assets.loadSecondary(f.video, {watchId: movieId, source: "original"});
  assert.equal(file?.cues.length, 720);
  assert.equal(file.cues[360].start, 1800);
});

test("simplified output prefers a Traditional track with generic Chinese file metadata over Thai", async t => {
  const thai = {trackId:"th",bcp47:"th",url:subtitleUrl+"-th"};
  const trad = {trackId:"tw",bcp47:"zh-TW",url:subtitleUrl+"-tw"};
  const f = setup({player:{getMovieId:()=>movieId,getTimedTextTrack:()=>thai,
    getAudioTrackList:()=>[{bcp47:"th",isOriginal:true}],getTimedTextTrackList:()=>[thai,trad]},
    content:webvtt.replace("Language: en","Language: zh").replace(cueText,"歡迎來到臺灣！")});
  t.mock.method(globalThis,"fetch",f.fetch);
  const file = await assets.loadSecondary(f.video,{watchId:movieId,source:"original",target:"zh-hans"});
  assert.equal(file?.language,"zh-hant");
  assert.equal(file.cues[0].text,"歡迎來到臺灣！");
  assert.deepEqual(f.requests.map(request=>request.url),[trad.url]);
});
