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
  return { calls, options, replaceFile(newLines) { lines = newLines; }, update(patch) { Object.assign(options, patch); return controller.update(options); },
    advance(ms) { time += ms; },
    finish(i) { calls[i].resolve({ ok: true, translations: calls[i].texts.map(s => "T " + s) }); } };
}

async function finishRemaining(run, first) {
  const maxCalls = first + run.update().total;
  for (let i = first; i < run.calls.length; i++) {
    assert.ok(i < maxCalls, "finishing batches must exhaust the queue");
    run.finish(i);
    await flush();
  }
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

test("each completed batch displays immediately at its original times, even when the first batch is pending", async () => {
  const rows = cues(165);
  rows[81].text = rows[2].text;
  const run = setup(rows);
  run.update(); await flush();
  assert.equal(run.update().inFlight, 2);
  assert.equal(run.calls.length, 2);
  for (const call of run.calls) assert.ok(call.texts.length > 1 && call.texts.length <= 80);
  assert.equal(run.calls[0].texts[0], "Line 0");
  const secondStart = run.calls[0].texts.length;
  assert.equal(run.calls[1].texts[0], rows[secondStart].text);
  assert.deepEqual(run.calls[0].context, []);
  assert.deepEqual(run.calls[1].context, rows.slice(secondStart - 2, secondStart).map(row => row.text));
  run.finish(1); await flush();
  assert.equal(run.calls.length, 3, "the freed slot fills before the player polls again");
  assert.equal(run.update().status, "bulk_progress");
  assert.equal(run.update().done, run.calls[1].texts.length);
  assert.equal(run.update().text, "");
  run.options.video.currentTime = rows[secondStart].start + 0.2;
  assert.equal(run.update().text, "T " + rows[secondStart].text);
  run.options.video.currentTime = rows[secondStart].end;
  assert.equal(run.update().text, "");
  run.finish(0); await flush();
  await finishRemaining(run, 2);
  run.options.video.currentTime = rows[81].start + 0.2;
  assert.equal(run.update().text, "T Line 2");
  assert.equal(run.update().done, 165);
  assert.equal(run.update().inFlight, 0);
  assert.equal(run.update().status, "bulk_ready");
});

test("resuming mid-film prioritizes the playhead, redirects queued work on seek and eventually translates every cue once", async () => {
  const rows = cues(600);
  const run = setup(rows);
  const video = run.options.video;
  video.duration = 1200;
  video.currentTime = rows[183].start + 0.25;
  run.update(); await flush();
  assert.equal(run.calls.length, 2);
  assert.ok(run.calls[0].texts.includes("Line 183"), "the first batch covers the paused playhead");
  for (const row of rows.slice(183, 213)) assert.ok(run.calls[0].texts.includes(row.text), row.text);
  assert.deepEqual(run.calls[0].context, ["Line 181", "Line 182"]);

  video.currentTime = rows[520].start + 0.25;
  assert.equal(run.update().text, "");
  assert.equal(run.calls.length, 2);
  run.finish(0); await flush();
  assert.equal(run.calls.length, 3);
  assert.ok(run.calls[2].texts.includes("Line 520"), "the next available slot serves the new playhead");
  assert.equal(run.update().text, "");
  run.finish(2); await flush();
  assert.equal(run.update().text, "T Line 520");
  video.currentTime = rows[183].start + 0.25;
  assert.equal(run.update().text, "T Line 183");

  run.finish(1); await flush();
  await finishRemaining(run, 3);
  assert.equal(run.update().status, "bulk_ready");
  assert.equal(run.update().done, rows.length);
  const sent = run.calls.flatMap(call => call.texts);
  assert.equal(sent.length, rows.length);
  assert.deepEqual(new Set(sent), new Set(rows.map(row => row.text)));
});

test("in a dialogue gap the first batch starts at the next cue and the overlay stays empty until its timestamp", async () => {
  const rows = cues(180);
  const run = setup(rows);
  run.options.video.currentTime = rows[120].end + 0.5;
  run.update(); await flush();
  assert.equal(run.calls[0].texts[0], rows[121].text);
  run.finish(0); await flush();
  assert.equal(run.update().text, "");
  run.options.video.currentTime = rows[121].start;
  assert.equal(run.update().text, "T Line 121");
  run.options.video.seeking = true;
  assert.equal(run.update().text, "");
});

test("overlapping cues render only the available translations in subtitle order", async () => {
  const rows = cues(150);
  rows[0].end = 299;
  const run = setup(rows);
  run.update(); await flush();
  const secondStart = run.calls[0].texts.length;
  run.options.video.currentTime = rows[secondStart].start + 0.2;
  run.finish(1); await flush();
  assert.equal(run.update().text, "T " + rows[secondStart].text);
  run.finish(0); await flush();
  assert.equal(run.update().text, "T Line 0\nT " + rows[secondStart].text);
});

test("a long-running caption and current dialogue are prioritized together after starting near the end", async () => {
  const rows = cues(600);
  rows[0].end = 1200;
  const run = setup(rows);
  run.options.video.duration = 1200;
  run.options.video.currentTime = rows[520].start + 0.25;
  run.update(); await flush();
  assert.equal(run.calls.length, 2);
  const sent = run.calls.flatMap(call => call.texts);
  assert.ok(sent.includes(rows[0].text));
  for (const row of rows.slice(520, 550)) assert.ok(sent.includes(row.text), row.text);
  const expired = new Set(rows.slice(1, 520).map(row => row.text));
  assert.ok(sent.filter(text => expired.has(text)).length < 10, "expired dialogue should not fill a priority batch");
  run.finish(0); run.finish(1); await flush();
  assert.equal(run.update().text, "T Line 0\nT Line 520");
});

test("stopping prevents new batches; resume preserves completed and in-flight work", async () => {
  const run = setup(cues(250));
  run.update(); await flush(); run.update({ enabled: false });
  run.finish(1); await flush();
  assert.equal(run.calls.length, 2);
  const sentInitially = run.calls.flatMap(call => call.texts);
  assert.equal(run.update({ enabled: true }).done, run.calls[1].texts.length);
  assert.equal(run.calls[2].texts[0], "Line " + sentInitially.length);
  run.finish(0); await flush();
  await finishRemaining(run, 2);
  assert.equal(run.update().done, 250);
  assert.equal(run.calls.flatMap(call => call.texts).length, 250);
});

test("a quota error waits for an explicit retry and does not resend the parallel successful batch", async () => {
  const rows = cues(163);
  const run = setup(rows);
  run.update(); await flush();
  run.calls[0].resolve({ ok: false, error: "rate_limit" }); await flush();
  run.finish(1); await flush();
  run.advance(1_000_000);
  assert.equal(run.update().status, "rate_limit");
  assert.equal(run.calls.length, 2);
  const translatedRow = rows[run.calls[0].texts.length];
  run.options.video.currentTime = translatedRow.start + 0.2;
  assert.equal(run.update().text, "T " + translatedRow.text);
  run.options.video.currentTime = 0.2;
  run.update({ enabled: false }); run.update({ enabled: true });
  assert.equal(run.calls.length, 4);
  assert.deepEqual(run.calls[2].texts, run.calls[0].texts);
  assert.equal(run.calls[3].texts[0], "Line " + (run.calls[0].texts.length + run.calls[1].texts.length));
  await finishRemaining(run, 2);
  assert.equal(run.update().done, 163);
});

test("locally busy requests retry with bounded backoff; no request is scheduled after stop", async () => {
  const run = setup(cues(1));
  run.update(); await flush();
  for (let i = 0; i < 4; i++) {
    assert.equal(run.calls.length, i + 1);
    run.calls[i].resolve({ ok: false, error: "busy" }); await flush();
    run.advance(999 * 2 ** i);
    run.update();
    assert.equal(run.calls.length, i + 1);
    run.advance(2 ** i); run.update();
  }
  assert.equal(run.update().status, "busy");
  assert.equal(run.calls.length, 4);
  run.update({ enabled: false }); run.update({ enabled: true });
  assert.equal(run.calls.length, 5);
  run.finish(4); await flush();
  assert.equal(run.update().status, "bulk_ready");
});

test("resuming the current source reuses exact cue ranges, but a changed primary cannot receive the old translation", async () => {
  const rows = cues(165);
  const run = setup(rows);
  run.update({ source: "current" }); await flush();
  run.update({ enabled: false }); run.finish(1); await flush();
  run.update({ enabled: true }); await flush();
  assert.equal(run.update().done, run.calls[1].texts.length);
  assert.equal(run.calls[2].texts[0], "Line " + (run.calls[0].texts.length + run.calls[1].texts.length));
  const row = rows[run.calls[0].texts.length];
  run.options.video.currentTime = row.start + 0.2;
  assert.equal(run.update().text, "T " + row.text);
  run.update({ enabled: false });
  run.replaceFile([{ start: row.start, end: row.end, text: "Different original" }]);
  assert.equal(run.update({ enabled: true }).text, "");
  await flush();
  assert.equal(run.calls.length, 3, "retired requests still occupy their slots");
  run.finish(0); await flush();
  assert.equal(run.calls[3].texts[0], "Different original");
  run.finish(2); run.finish(3); await flush();
  assert.equal(run.update().done, 1);
  assert.equal(run.update().text, "T Different original");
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
  ctrl.update(options); await flush();
  assert.equal(ctrl.update(options).status, "bulk_unavailable");
  assert.equal(ctrl.needsRetry(), false);
  file = { cues: cues(3), language: "en" };
  ctrl.noteAsset();
  assert.equal(ctrl.needsRetry(), false, "respect the retry delay without dropping the new file");
  clock += 1000;
  assert.equal(ctrl.needsRetry(), true);
  ctrl.update(options); await flush(); ctrl.update(options); await flush();
  assert.equal(requests[0].length, 3);
  assert.equal(ctrl.update(options).status, "bulk_ready");
  assert.equal(ctrl.needsRetry(), false);
});

test("visible dialogue wakes official subtitle verification even after asset retries ran out during silence", async () => {
  let clock = 100, dialogue = "", reads = 0, translations = 0;
  const ctrl = createController({ now: () => clock,
    getDialogue: () => dialogue && { text: dialogue },
    loadFile: async (_video, { onDiagnostic }) => {
      reads++;
      if (dialogue) return { language: "en", cues: cues(3) };
      onDiagnostic("needs_dialogue");
      return null;
    },
    translate: () => { translations++; }
  });
  const options = { video: { currentTime: 0.2 }, watchId: "1", enabled: true, kind: "official", source: "current", target: "en" };
  ctrl.update(options); await flush();
  for (let i = 0; i < 4; i++) {
    clock += 1000; ctrl.noteAsset(); ctrl.update(options); await flush();
  }
  assert.equal(reads, 3);
  dialogue = "This is the first visible dialogue.";
  clock += 1000;
  assert.equal(ctrl.needsRetry(), true, "dialogue checks survive the asset retry limit");
  ctrl.update(options); await flush();
  assert.equal(ctrl.update(options).text, "Line 0");
  assert.equal(reads, 4);
  assert.equal(translations, 0);
});

test("dialogue retries need fresh evidence, stop after two attempts and ignore unrelated diagnoses", async () => {
  let clock = 100, dialogue = "One line", reason = "needs_dialogue", reads = 0;
  const ctrl = createController({ now: () => clock, getDialogue: () => ({ text: dialogue }),
    loadFile: async (_video, { onDiagnostic }) => { reads++; onDiagnostic(reason); return null; },
    translate: () => assert.fail("unverified captions cannot be sent for translation")
  });
  const options = { video: { currentTime: 0 }, watchId: "1", enabled: true, source: "current", target: "th" };
  async function tick() { clock += 1000; ctrl.update(options); await flush(); return ctrl.update(options); }
  await tick(); await tick(); await tick();
  assert.equal(reads, 1);
  dialogue = "Second line";
  assert.equal((await tick()).reason, "needs_dialogue");
  dialogue = "Third line";
  assert.equal((await tick()).reason, "dialogue_unconfirmed");
  clock += 1000;
  assert.equal(ctrl.needsRetry(), false, "stop scanning after the last dialogue retry");
  dialogue = "Another line"; await tick();
  assert.equal(reads, 3);
  reason = "identity_mismatch";
  options.watchId = "2"; await tick();
  dialogue = "Different again"; await tick();
  assert.equal(reads, 4);
});

test("after a silent opening a Japanese primary cue triggers a fresh read of the Chinese official track", async () => {
  let clock = 100, dialogue = null, reads = 0;
  const video = { currentTime: 0, paused: false };
  const options = { video, watchId: "1", enabled: true, kind: "official", source: "current", target: "zh-Hans", trackId: "chinese" };
  const ctrl = createController({ now: () => clock, getDialogue: () => dialogue,
    loadFile: async (_video, request) => {
      reads++;
      assert.equal(request.language, "zh-Hans");
      assert.equal(request.trackId, "chinese");
      assert.equal(request.referenceDialogue, undefined, "primary dialogue is never supplied for target-track validation");
      if (!dialogue) { request.onDiagnostic("target_unverified"); return null; }
      return { language: "zh-Hans", cues: [{ start: 30, end: 34, text: "我现在就过去。" }] };
    },
    translate: () => assert.fail("an official track is never billed")
  });
  ctrl.update(options); await flush();
  clock += 2000;
  assert.equal(ctrl.update(options).reason, "waiting_target_dialogue");
  assert.equal(reads, 1);
  video.currentTime = 31;
  dialogue = { language: "ja", text: "いまから行きます。" };
  clock += 500; ctrl.update(options); await flush();
  assert.equal(reads, 2);
  assert.equal(ctrl.update(options).text, "我现在就过去。");
});

test("a second track that still cannot be verified after new primary lines switches to manual retry", async () => {
  let clock = 100, dialogue = "最初の日本語のセリフ", reads = 0;
  const options = { video: { currentTime: 0, paused: false }, watchId: "1", enabled: true, kind: "official",
    source: "current", target: "zh-Hans", trackId: "chinese" };
  const ctrl = createController({ now: () => clock, getDialogue: () => ({ text: dialogue, language: "ja" }),
    loadFile: async (_video, { onDiagnostic }) => {
      reads++;
      onDiagnostic(reads === 2 ? "no_link" : "target_unverified");
      return null;
    },
    translate: () => assert.fail("an official track is never billed")
  });
  async function tick() { clock += 1000; ctrl.update(options); await flush(); return ctrl.update(options); }
  await tick(); await tick();
  assert.equal(reads, 1, "the primary cue visible before borrowing does not trigger another read");
  dialogue = "二番目の日本語のセリフ";
  assert.equal((await tick()).reason, "waiting_target_dialogue");
  dialogue = "三番目の日本語のセリフ";
  assert.equal((await tick()).reason, "target_unverified");
  dialogue = "四番目の日本語のセリフ"; await tick();
  assert.equal(reads, 3);
  ctrl.update({ ...options, enabled: false });
  assert.equal((await tick()).reason, "waiting_target_dialogue");
  assert.equal(reads, 4);
});

test("a disabled or image-based primary shows the manual prompt without waiting for text", async () => {
  let clock = 100, reads = 0, scans = 0;
  const results = [];
  const video = { currentTime: 0, paused: false, querySelectorAll() { scans++; return []; } };
  const options = { video, watchId: "1", enabled: true, kind: "official",
    source: "current", target: "zh-Hans", trackId: "chinese" };
  const ctrl = createController({ now: () => clock, getDialogue: () => null,
    onUpdate() { results.push(ctrl.update(options)); },
    loadFile: async (_video, { onDiagnostic }) => { reads++; onDiagnostic("target_unverified_terminal"); return null; },
    translate: () => assert.fail("an official track is never billed")
  });
  ctrl.update(options); await flush();
  assert.equal(results.length, 1);
  assert.equal(results[0].reason, "target_unverified");
  ctrl.noteAsset();
  for (let i = 0; i < 100; i++) {
    clock += 600;
    assert.equal(ctrl.needsRetry(), false);
  }
  assert.equal(ctrl.update(options).reason, "target_unverified", "media events cannot restart a terminal read");
  await flush();
  assert.equal(scans, 0);
  assert.equal(reads, 1);
  ctrl.update({ ...options, enabled: false }); ctrl.update(options); await flush();
  assert.equal(reads, 2);
  assert.equal(results.length, 2);
});

test("a short official opening cue renders when the file settles, before the first poll", async () => {
  const options = { video: { currentTime: 0.1 }, watchId: "1", enabled: true, kind: "official", target: "th" };
  const results = [];
  let reads = 0;
  const ctrl = createController({
    loadFile: async () => {
      reads++;
      return { cues: [{ start: 0.05, end: 0.45, text: "First line" }], language: "th" };
    },
    onUpdate() { results.push(ctrl.update(options)); }
  });
  assert.equal(ctrl.update(options).status, "bulk_loading");
  assert.equal(results.length, 0);
  await flush();
  assert.equal(results.length, 1);
  assert.equal(results[0].status, "official_ready");
  assert.equal(results[0].text, "First line");
  assert.equal(results[0].nextCueTime, 0.45);
  assert.equal(reads, 1);
  options.video.currentTime = 0.6;
  assert.equal(ctrl.update(options).text, "");
});

test("disabled and superseded file requests never wake the renderer", async () => {
  const options = { video: { currentTime: 0 }, watchId: "1", enabled: true, kind: "official", target: "th" };
  const pending = [];
  let updates = 0;
  const ctrl = createController({
    loadFile: () => new Promise(resolve => pending.push(resolve)),
    onUpdate() { updates++; }
  });
  ctrl.update(options); await flush();
  ctrl.update({ ...options, enabled: false });
  ctrl.update(options); await flush();
  options.watchId = "2";
  ctrl.update(options); await flush();
  pending[0]({ cues: cues(1) });
  pending[1](null);
  await flush();
  assert.equal(updates, 0);
  pending[2]({ cues: cues(1) });
  await flush();
  assert.equal(updates, 1);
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

test("shows streamed cues at playback time while the rest of the file is pending", async () => {
  const options = setup([]).options;
  options.video.currentTime = 2.2;
  let publish, finish, updates = 0;
  const controller = createController({
    loadFile: async () => ({ cues: cues(3), language: "en" }),
    onUpdate() { updates++; },
    translateTrack(track, active, progress) {
      assert.equal(track.playheadMs, 2200);
      publish = progress;
      return new Promise(resolve => { finish = resolve; });
    }
  });
  controller.update(options); await flush(); controller.update(options);
  publish([[2, "第二条"]]);
  assert.equal(updates, 1);
  const partial = controller.update(options);
  assert.equal(partial.status, "bulk_progress");
  assert.equal(partial.text, "第二条");
  assert.equal(partial.done, 1);
  finish({ok:true, translations:["一", "第二条", "三"]}); await flush();
  assert.equal(updates, 2);
  assert.equal(controller.update(options).status, "bulk_ready");
});

test("estimates the next media-clock change in gaps, overlapping cues, and after seeking", async () => {
  const run = setup([{start:1,end:4,text:"Long"}, {start:2,end:2.15,text:"Short"}, {start:5,end:7,text:"Next"}]);
  run.update(); await flush(); run.update(); run.finish(0); await flush();
  for (const [time, expected] of [[0.1,1], [1.9,2], [2.01,2.15], [2.2,4], [4,5], [8,Infinity], [1,2]]) {
    run.options.video.currentTime = time;
    assert.equal(run.update().nextCueTime, expected);
  }
});
