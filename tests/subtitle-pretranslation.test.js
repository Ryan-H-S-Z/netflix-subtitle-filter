"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createController } = require("../src/subtitle-pretranslation");
const flush = () => new Promise(resolve => setImmediate(resolve));
const cues = n => Array.from({ length: n }, (_, i) => ({ start: i * 2, end: i * 2 + 1, text: "Line " + i }));
function setup(lines, track = null) {
  let time = 100;
  const calls = [];
  const options = { enabled: true, video: { currentTime: 0.2, duration: 400, paused: true }, watchId: "1234",
    source: "en", target: "th", title: "Example", selection: { status: "ready", language: "en", track } };
  const controller = createController({
    now: () => time,
    loadFile: async () => lines && { cues: lines, language: "en" },
    translate(texts, target, context, meta) {
      return new Promise(resolve => calls.push({ texts, target, context, meta, resolve }));
    }
  });
  return { calls, options, update(patch) { Object.assign(options, patch); return controller.update(options); },
    advance(ms) { time += ms; },
    finish(i) { calls[i].resolve({ ok: true, translations: calls[i].texts.map(s => "T " + s) }); } };
}

test("a short full track is translated before playback in one request and uses original times on seek", async () => {
  const run = setup(cues(6));
  run.update(); await flush(); run.update();
  assert.equal(run.calls.length, 1);
  assert.deepEqual(run.calls[0].texts, cues(6).map(c => c.text));
  assert.deepEqual(run.calls[0].meta, { title: "Example", sourceLanguage: "en" });
  assert.equal(run.calls[0].target, "th");
  run.finish(0); await flush();
  assert.equal(run.update().text, "T Line 0");
  run.options.video.currentTime = 7.1;
  assert.equal(run.update().text, "");
  run.options.video.currentTime = 8.4;
  assert.equal(run.update().text, "T Line 4");
  run.update({ enabled: false }); run.update({ enabled: true });
  assert.equal(run.calls.length, 1);
});

test("whole-title batches keep dialogue order and withhold partial translations, including when paused or stopped", async () => {
  const rows = cues(165);
  rows[81].text = rows[2].text;
  const run = setup(rows);
  run.options.video.currentTime = 167;
  run.update(); await flush(); run.update();
  assert.equal(run.calls[0].texts.length, 80);
  assert.equal(run.calls[0].texts[0], "Line 0");
  assert.deepEqual(run.calls[0].context, []);
  run.update({ enabled: false }); run.finish(0); await flush(); run.update();
  assert.equal(run.calls.length, 1);
  run.options.video.currentTime = 0.1;
  run.update({ enabled: true });
  assert.equal(run.calls[1].texts[0], "Line 80");
  assert.deepEqual(run.calls[1].context, ["Line 78", "Line 79"]);
  assert.equal(run.update().text, "");
  run.finish(1); await flush(); run.update();
  assert.equal(run.calls[2].texts.length, 5);
  run.finish(2); await flush();
  assert.equal(run.update().done, 165);
});

test("unavailable full subtitles never fall back to per-line API calls and stale jobs cannot show translations", async () => {
  const run = setup(null);
  for (let i = 0; i < 4; i++) { run.update(); await flush(); run.advance(4500); }
  assert.equal(run.update().status, "bulk_unavailable");
  assert.equal(run.calls.length, 0);
  const loaded = setup(cues(5));
  loaded.update(); await flush(); loaded.update();
  loaded.update({ watchId: "another", enabled: false }); loaded.finish(0); await flush();
  assert.equal(loaded.update().text, "");
});

test("buffered playback cues alone never trigger a translation request", async () => {
  const track = { language: "en", cues: cues(83).map(r => ({ startTime: r.start, endTime: r.end, text: r.text })) };
  const run = setup(null, track);
  run.update(); await flush(); run.advance(5000);
  assert.equal(run.update().status, "bulk_unavailable");
  assert.equal(run.calls.length, 0);
});

test("a newly captured file can wake up a title after an unavailable result", async () => {
  let file = null, clock = 100;
  const requests = [];
  const ctrl = createController({ now: () => clock, loadFile: async () => file,
    translate: async texts => { requests.push(texts); return { ok: true, translations: texts }; } });
  const options = { video: { currentTime: 0 }, watchId: "1", enabled: true, source: "en", target: "th" };
  ctrl.update(options); await flush(); clock += 3000;
  assert.equal(ctrl.update(options).status, "bulk_unavailable");
  file = { cues: cues(3), language: "en" };
  ctrl.noteAsset();
  ctrl.update(options); await flush(); ctrl.update(options); await flush();
  assert.equal(requests[0].length, 3);
  assert.equal(ctrl.update(options).status, "bulk_ready");
});

test("official second subtitles follow seeks without sending text to a translator", async () => {
  const run = setup(cues(7));
  run.update({ kind: "official", target: "en" }); await flush();
  assert.equal(run.update().status, "official_ready");
  assert.equal(run.update().text, "Line 0");
  run.options.video.currentTime = 6.5;
  assert.equal(run.update().text, "Line 3");
  assert.equal(run.calls.length, 0);
  assert.equal(run.update({ enabled: false }).text, "");
});

test("an already loaded browser subtitle file starts translation immediately without downloading it again", () => {
  let downloads = 0;
  const calls = [];
  const track = { language: "en", cues: [{ startTime: 2, endTime: 3, text: "Hi!" }] };
  const video = { currentTime: 0, duration: 60, querySelectorAll: () => [{ track, readyState: 2 }] };
  const ctrl = createController({
    loadFile: () => { downloads++; },
    translate: async texts => { calls.push(texts); return { ok: true, translations: ["你好"] }; }
  });
  ctrl.update({ enabled: true, watchId: "1", source: "en", target: "zh-hans", video, selection: { track, status: "ready" } });
  assert.equal(downloads, 0);
  assert.deepEqual(calls, [["Hi!"]]);
});

test("switching back to a completed AI track reuses it within the same title", async () => {
  const run = setup(cues(2));
  run.update(); await flush(); run.update(); run.finish(0); await flush();
  assert.equal(run.update().status, "bulk_ready");
  run.update({ kind: "official", target: "en" }); await flush();
  assert.equal(run.update().status, "official_ready");
  assert.equal(run.update({ kind: "ai", target: "th" }).text, "T Line 0");
  assert.equal(run.calls.length, 1);
  run.update({ watchId: "another" }); await flush(); run.update();
  assert.equal(run.calls.length, 2);
});
