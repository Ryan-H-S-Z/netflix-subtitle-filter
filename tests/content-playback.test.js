"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const config = require("../src/config.js");
const toolbar = require("../src/player-toolbar.js");
const subtitles = require("../src/subtitle-parser.js");
const script = readFileSync(require.resolve("../src/content.js"), "utf8");

const allOff = { localSubtitlesEnabled: false, secondaryEnabled: false, qualityEnabled: false };
const sample = new TextEncoder().encode("1\n00:00:01,000 --> 00:00:03,000\nTest\n").buffer;

async function mount(settings) {
  class Element {
    events = {};
    style = { setProperty() {} };
    classList = { toggle() {} };
    addEventListener(type, fn) { (this.events[type] ??= []).push(fn); }
    dispatch(type, event = {}) { for (const fn of this.events[type]) fn(event); }
    matches() { return false; }
    setAttribute() {}
    remove() { this.isConnected = false; }
  }
  const fields = new Map();
  function field(id) {
    if (!fields.has(id)) fields.set(id, new Element());
    return fields.get(id);
  }
  const host = new Element();
  host.attachShadow = () => ({ getElementById: field, querySelectorAll: () => [] });
  const document = new Element();
  document.documentElement = { appendChild(node) { node.parentNode = this; } };
  document.getElementById = () => null;
  document.createElement = tag => {
    if (tag === "div") return host;
    assert.equal(tag, "track");
    const node = new Element();
    node.track = { cues: [], addCue(cue) { this.cues.push(cue); }, removeCue(cue) { this.cues.splice(this.cues.indexOf(cue), 1); } };
    return node;
  };
  const video = {
    tagName: "VIDEO", isConnected: true, currentTime: 1.2, playbackRate: 1, readyState: 4, paused: false,
    getBoundingClientRect: () => ({width: 1280, height: 720}),
    appendChild(node) { this.native = node; node.isConnected = true; }
  };
  let scans = 0, moves = 0, change, message, tick;
  document.querySelectorAll = selector => { assert.equal(selector, "video"); scans++; return [video]; };
  const timers = new Set();
  const window = {
    setInterval(fn) { tick = fn; },
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  };
  const chrome = {
    storage: { sync: { get: async defaults => ({ ...defaults, ...settings }), set: async () => {} },
      onChanged: { addListener(fn) { change = fn; } } },
    runtime: { onMessage: { addListener(fn) { message = fn; } } }
  };
  const player = {
    update(video) { this.video = video; return Infinity; },
    needsUpdate: () => false,
    setSettings(settings) {
      this.settings = { ...settings };
      field("nch-secondary").hidden = !settings.secondaryEnabled;
      field("nch-style").hidden = !settings.secondaryEnabled || !settings.subtitleStyleEnabled;
      field("nch-quality").hidden = !settings.qualityEnabled;
    },
    moveSubtitle() { moves++; return { translationOffset: 1 }; }
  };
  const location = { pathname: "/watch/1" };
  vm.runInNewContext(script, { location, window, document, chrome, Element, performance, VTTCue: class {},
    NetflixSubtitleConfig: config, NetflixSubtitleTools: subtitles, NetflixSubtitlePlayerToolbar: toolbar,
    NetflixSubtitlePlayerTranslation: { mount: () => player } });
  await new Promise(resolve => setImmediate(resolve));
  return {
    document, video, field, player, location, tick, timers, message, scans: () => scans, moves: () => moves,
    set(values) {
      change(Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, {newValue}])), "sync");
    },
    importFile(arrayBuffer = async () => sample) {
      field("subtitle-file").files = [{ name: "test.srt", size: sample.byteLength, arrayBuffer }];
      return field("subtitle-file").events.change[0]();
    },
    key(key) {
      let prevented = false;
      document.dispatch("keydown", { key, composedPath: () => [], stopImmediatePropagation() {},
        preventDefault() { prevented = true; } });
      return prevented;
    }
  };
}

test("popup can open quality alone with no floating button, but respects the quality switch", async () => {
  const f = await mount({...allOff,qualityEnabled:true,showFloatingButton:false});
  const section = f.field("nch-quality");
  let focused = false;
  section.querySelector = () => ({focus() { focused = true; }});
  section.scrollIntoView = () => {};
  assert.equal(f.field("toolbar").hidden,true);
  f.message({type:"NCH_OPEN_PLAYER_PANEL",section:"quality"});
  assert.equal(f.field("toolbar").hidden,false);
  assert.equal(f.field("panel").hidden,false);
  assert.equal(section.open,true);
  assert.equal(focused,true);
  f.field("panel-toggle").dispatch("click");
  f.set({qualityEnabled:false,secondaryEnabled:true});
  f.message({type:"NCH_OPEN_PLAYER_PANEL",section:"quality"});
  assert.equal(f.field("panel").hidden,true);
});

test("the panel prioritizes second subtitles, opens a single group and falls back when a group is disabled", async () => {
  const f = await mount({});
  const ids = ["nch-secondary", "nch-style", "nch-quality", "local-controls"];
  const expanded = () => ids.filter(id => f.field(id).open);
  let focused;
  for (const id of ["nch-translate-side", "subtitle-file"]) {
    f.field(id).focus = () => { focused = id; };
  }
  for (const id of ids) f.field(id).scrollIntoView = () => {};
  f.field("panel-toggle").dispatch("click");
  assert.deepEqual(expanded(), ["nch-secondary"]);
  f.message({ type: "NCH_OPEN_PLAYER_PANEL", section: "style" });
  assert.deepEqual(expanded(), ["nch-style"]);
  assert.equal(focused, "nch-translate-side");
  f.message({ type: "NCH_OPEN_PLAYER_PANEL", section: "file" });
  assert.deepEqual(expanded(), ["local-controls"]);
  assert.equal(focused, "subtitle-file");
  f.set({ localSubtitlesEnabled: false });
  assert.deepEqual(expanded(), ["nch-secondary"]);
  f.set({ secondaryEnabled: false });
  assert.deepEqual(expanded(), ["nch-quality"]);
  f.set({ qualityEnabled: false });
  assert.equal(f.field("panel").hidden, true);
});

test("disabling all player features hides the panel and stops player discovery, even on media events", async () => {
  const f = await mount(allOff);
  f.message({ type: "NCH_OPEN_PLAYER_PANEL", section: "file" });
  assert.equal(f.field("toolbar").hidden, true);
  assert.equal(f.field("local-controls").hidden, true);
  assert.equal(f.field("subtitle-file").disabled, true);
  for (let i = 0; i < 100; i++) f.tick();
  f.document.dispatch("playing", { target: f.video });
  assert.equal(f.scans(), 0);
  f.set({ qualityEnabled: true });
  assert.equal(f.field("toolbar").hidden, false);
  assert.equal(f.field("watch-controls").hidden, false);
  assert.equal(f.field("primary-action").textContent, "播放清晰度");
  f.field("panel-toggle").dispatch("click");
  assert.equal(f.field("panel").hidden, false);
  f.set(allOff);
  assert.equal(f.player.settings.qualityEnabled, false);
  assert.equal(f.field("panel").hidden, true);
  f.video.isConnected = false;
  f.tick();
  assert.equal(f.scans(), 1);
});

test("a primary language preference operates without enabling the toolbar or second subtitles", async () => {
  const f = await mount({ ...allOff, autoSubtitlesEnabled: true, primarySubtitleLanguage: "th" });
  assert.equal(f.field("toolbar").hidden, true);
  assert.equal(f.player.video, f.video);
  assert.equal(f.player.settings.primarySubtitleLanguage, "th");
  f.set({ autoSubtitlesEnabled: false });
  assert.equal(f.player.settings.autoSubtitlesEnabled, false);
  assert.equal(f.player.video, null);
  f.tick();
  assert.equal(f.scans(), 1);
});

test("local subtitles stop in fullscreen and resume on the same title without importing again", async () => {
  const f = await mount({ ...allOff, localSubtitlesEnabled: true });
  await f.importFile();
  assert.equal(f.field("subtitle-text").textContent, "Test");
  assert.equal(f.field("subtitle-layer").hidden, false);
  f.document.fullscreenElement = f.video;
  f.document.dispatch("fullscreenchange");
  const native = f.video.native;
  assert.equal(native.track.cues.length, 1);
  f.set({ localSubtitlesEnabled: false });
  assert.equal(native.isConnected, false);
  assert.equal(native.track.cues.length, 0);
  assert.equal(f.timers.size, 1, "only the import toast remains");
  assert.equal(f.key("a"), false);
  f.document.fullscreenElement = null;
  f.document.dispatch("fullscreenchange");
  assert.equal(f.field("subtitle-layer").hidden, true);
  f.set({ localSubtitlesEnabled: true });
  assert.equal(f.field("subtitle-layer").hidden, false);
  f.set({ localSubtitlesEnabled: false });
  f.location.pathname = "/watch/2";
  f.tick();
  f.set({ localSubtitlesEnabled: true });
  assert.equal(f.field("subtitle-layer").hidden, true);
  assert.equal(f.field("file-status").textContent, "尚未导入字幕");
});

test("turning off imports prevents new reads and discards an outstanding file read", async () => {
  const f = await mount({});
  let finish;
  const reading = f.importFile(() => new Promise(resolve => { finish = resolve; }));
  f.set({ localSubtitlesEnabled: false });
  assert.equal(f.field("local-controls").hidden, true);
  assert.equal(f.field("watch-controls").hidden, false);
  let reads = 0;
  await f.importFile(() => { reads++; return sample; });
  assert.equal(reads, 0);
  f.set({ localSubtitlesEnabled: true });
  finish(sample);
  await reading;
  assert.equal(f.field("subtitle-layer").hidden, true);
  assert.equal(f.field("file-status").textContent, "尚未导入字幕");
});

test("the shortcut switch releases WASD for both subtitle types while keeping local controls usable", async () => {
  const f = await mount({});
  await f.importFile();
  assert.equal(f.key("w"), true);
  assert.equal(f.moves(), 1);
  f.set({ shortcutsEnabled: false });
  assert.equal(f.field("height-shortcuts").hidden, true);
  assert.equal(f.field("timing-shortcuts").hidden, true);
  for (const key of "wasd") assert.equal(f.key(key), false);
  assert.equal(f.moves(), 1);
  f.set({ secondaryEnabled: false, shortcutsEnabled: true });
  assert.equal(f.key("d"), true);
  assert.equal(f.field("offset-value").textContent, "+0.5 秒");
  assert.equal(f.field("subtitle-layer").hidden, true);
  f.set({ shortcutsEnabled: false });
  assert.equal(f.key("a"), false);
  f.field("offset-reset").dispatch("click");
  assert.equal(f.field("subtitle-layer").hidden, false);
});
