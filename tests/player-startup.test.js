"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const config = require("../src/config.js");
const assets = require("../src/netflix-subtitle-assets.js");
const playerCode = readFileSync(require.resolve("../src/player-translation.js"), "utf8");

function mountPlayer(tracks = []) {
  const primaryChoices = [];
  const fields = new Map();
  const inventory = [];
  const jobs = [];
  let activeText = "";
  let playbackStatus = "off";
  let clock = 0;
  let anchorChecks = 0;
  let anchor = null;
  let startupCheck;
  const listeners = {};
  let layer;
  const makeNode = () => ({
    children: [], dataset: {}, selectedOptions: [], options: [], nextElementSibling: {}, style: { setProperty() {} }, getBoundingClientRect: () => ({height: 24}),
    addEventListener() {}, append(...nodes) { this.children.push(...nodes); }, appendChild() {}, prepend() {},
    replaceChildren() { this.children.length = 0; }, add(option) { this.options.push(option); }, querySelector: field
  });
  function field(selector) {
    if (!fields.has(selector)) fields.set(selector, makeNode());
    return fields.get(selector);
  }
  const panel = field("panel");
  panel.hidden = true;
  field("#nch-secondary").open = true;
  const scope = {
    Date: { now: () => clock },
    document: { createElement: makeNode, title: "Fixture" }, window: { innerWidth: 1920, innerHeight: 1080, addEventListener(type, listener) { listeners[type] = listener; } },
    NetflixPlayerCaptions: {
      measure() { anchorChecks++; return anchor?.getBoundingClientRect(); },
      watchStartup(video, check) { startupCheck = check; return () => { startupCheck = null; }; }
    },
    AbortController, Option: class { constructor() { this.dataset = {}; } },
    NetflixSubtitleConfig: config,
    NetflixSubtitlePretranslation: { createController: () => ({
      update(options) { jobs.push(options); return { status: playbackStatus, text: activeText }; }
    }) },
    NetflixSecondarySubtitleMenu: { create: () => ({ update() {} }) },
    NetflixSubtitleAssets: {
      async describe(video) { inventory.push(video); return { tracks }; },
      async setPrimary(video, watchId, track) { primaryChoices.push([watchId, track.id]); return true; }
    }
  };
  vm.runInNewContext(readFileSync(require.resolve("../src/player-quality.js"), "utf8"), scope);
  vm.runInNewContext(playerCode, scope);
  let id = "83094092";
  const player = scope.NetflixSubtitlePlayerTranslation.mount({
    shadow: { getElementById: field, appendChild(node) { if (node.className === "subtitle-layer translation-layer") layer = node; } }, getVideoId: () => id, saveSettings: async () => {}
  });
  return { player, id, panel, jobs, inventory, primaryChoices, layer, field, scope, resize: () => listeners.resize(),
    watching: () => !!startupCheck, checkOverlap() { startupCheck?.(); }, advance() { clock += 700; }, setAnchor(value) { anchor = value; }, setStatus(status) { playbackStatus = status; }, setText(text) { activeText = text; }, anchorChecks: () => anchorChecks, nextEpisode(next) { id = next; } };
}

test("an idle watch tab does not probe Netflix inventory; opening the subtitle picker requests it after metadata", () => {
  const { player, id, panel, inventory } = mountPlayer();
  const video = { readyState: 0 };
  player.update(video, id);
  player.getState();
  assert.deepEqual(inventory, []);
  video.readyState = 1;
  player.update(video, id);
  assert.deepEqual(inventory, []);
  panel.hidden = false;
  player.update(video, id);
  assert.deepEqual(inventory, [video]);
});

test("an early subtitle start waits for media metadata and resumes on a paused player", async () => {
  const { player, id, jobs } = mountPlayer();
  const video = { readyState: 0, paused: true, closest: () => ({ querySelector: () => null }) };
  player.update(video, id);
  const pending = await player.setFromPopup({ watchId: id, kind: "ai", source: "en", target: "zh-hans" });
  assert.equal(pending.status, "waiting");
  assert.equal(jobs.at(-1).video, null);
  video.readyState = 1;
  player.update(video, id);
  assert.equal(jobs.at(-1).enabled, true);
  assert.equal(jobs.at(-1).video, video);
});

test("asset acquisition cannot issue player or temporary track commands for a video still starting", async () => {
  let bridgeCalls = 0;
  const win = { crypto: { randomUUID() { bridgeCalls++; throw new Error("Premature player request"); } } };
  const video = { isConnected: true, readyState: 0, currentSrc: "blob:film",
    ownerDocument: { location: new URL("https://www.netflix.com/watch/1"), defaultView: win } };
  assert.deepEqual(await assets.describe(video, "1"), {});
  assert.equal(await assets.loadSecondary(video, { watchId: "1", language: "en" }), null);
  assert.equal(bridgeCalls, 0);
});

test("saved language pair applies once per episode with the popup closed", async () => {
  const tracks = [{language:"en", id:"first"}, {language:"th", id:"second"}];
  const fixture = mountPlayer(tracks);
  const { player, jobs, primaryChoices } = fixture;
  const video = { readyState: 1, closest: () => ({querySelector: () => null}) };
  const preferences = { ...config.DEFAULT_SETTINGS, primarySubtitleLanguage:"en", secondarySubtitleLanguage:"th" };
  player.setSettings(preferences);
  for (const episode of [fixture.id, "83094093"]) {
    fixture.nextEpisode(episode);
    for (let tick = 0; tick < 4; tick++) {
      player.update(video, episode);
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(jobs.at(-1).kind, "official");
    assert.equal(jobs.at(-1).trackId, "second");
    assert.equal(jobs.at(-1).enabled, true);
  }
  assert.deepEqual(primaryChoices, [[fixture.id, "first"], ["83094093", "first"]]);
  player.setSettings({...preferences, secondarySubtitleLanguage:""});
  player.update(video, "83094093");
  assert.equal(jobs.at(-1).enabled, false);
});

test("dialogue changes, gaps, controls and manual offsets reuse the layout until the frame changes", async () => {
  const fixture = mountPlayer();
  let bottom = 1080, reads = 0;
  const video = { readyState: 1, isConnected: true, closest: () => ({querySelector: () => null}),
    getBoundingClientRect() { reads++; return {left:0, right:1920, top:0, bottom}; } };
  fixture.player.update(video,fixture.id);
  await fixture.player.setFromPopup({watchId:fixture.id,kind:"ai",source:"en",target:"zh-hans"});
  fixture.setText("First");
  fixture.setAnchor({getBoundingClientRect: () => ({top:840, bottom:940})});
  for (let i = 0; i < 6; i++) fixture.player.update(video,fixture.id);
  assert.equal(fixture.anchorChecks(),1);
  assert.equal(fixture.watching(), false);
  assert.equal(fixture.layer.style.top, "832px");
  fixture.setAnchor({getBoundingClientRect: () => ({top:670, bottom:760})});
  fixture.setText("");
  fixture.player.update(video,fixture.id);
  fixture.setText("Next");
  fixture.player.update(video,fixture.id);
  assert.equal(fixture.layer.style.top, "832px");
  fixture.player.moveSubtitle("w");
  assert.equal(fixture.layer.style.top, "821.2px");
  assert.equal(reads,1);
  assert.equal(fixture.anchorChecks(),1);
  bottom = 800;
  fixture.resize();
  fixture.player.update(video,fixture.id);
  assert.equal(fixture.layer.style.top, "654px");
  assert.equal(fixture.anchorChecks(),2);
  fixture.scope.document.fullscreenElement = {};
  fixture.player.update(video,fixture.id);
  assert.equal(fixture.anchorChecks(),3);
});

test("a late Netflix caption cannot move a visible translation; later cues remember the measured height", async () => {
  const f = mountPlayer();
  const video = { readyState: 1, isConnected: true, closest: () => ({querySelector: () => null}),
    getBoundingClientRect: () => ({left:0, right:1920, top:0, bottom:1080}) };
  f.player.setSettings(config.DEFAULT_SETTINGS);
  f.player.update(video, f.id);
  await f.player.setFromPopup({watchId:f.id, kind:"ai", source:"en", target:"zh-hans"});
  f.setText("第一句");
  f.player.update(video, f.id);
  const initial = f.layer.style.top;
  f.setAnchor({getBoundingClientRect: () => ({top:650, bottom:700, height:50})});
  f.advance();
  f.player.update(video, f.id);
  assert.equal(f.layer.style.top, initial);
  f.setText("第二句");
  f.player.update(video, f.id);
  const anchored = f.layer.style.top;
  assert.notEqual(anchored, initial);
  f.setAnchor(null);
  f.setText("第三句");
  f.player.update(video, f.id);
  assert.equal(f.layer.style.top, anchored);
});

test("WASD moves the active second subtitle relative to its current position", async () => {
  const f = mountPlayer();
  const video = { readyState: 1, isConnected: true, closest: () => ({querySelector: () => null}),
    getBoundingClientRect: () => ({left:0, right:1920, top:0, bottom:1080}) };
  f.player.update(video, f.id);
  assert.equal(f.player.moveSubtitle("a"), null);
  await f.player.setFromPopup({watchId:f.id, kind:"ai", source:"en", target:"zh-hans"});
  f.setText("字幕");
  f.player.update(video, f.id);
  const center = () => parseFloat(f.layer.style.left) + parseFloat(f.layer.style.width) / 2;
  const x = center(), y = parseFloat(f.layer.style.top);
  assert.equal(f.player.moveSubtitle("w").translationOffset, 1);
  assert.ok(parseFloat(f.layer.style.top) < y);
  f.player.moveSubtitle("s");
  assert.equal(parseFloat(f.layer.style.top), y);
  assert.equal(f.player.moveSubtitle("a").translationHorizontalOffset, -1);
  assert.ok(center() < x);
  f.player.moveSubtitle("d");
  assert.equal(center(), x);
});

test("ready subtitles stop periodic updates after menu discovery and reuse geometry", async () => {
  const f = mountPlayer([{id:"th", language:"th"}]);
  let measurements = 0;
  const video = { readyState: 4, isConnected: true,
    getBoundingClientRect() { measurements++; return {left:0, right:1920, top:0, bottom:1080}; }
  };
  f.player.setSettings({...config.DEFAULT_SETTINGS, secondarySubtitleLanguage:"th"});
  f.player.update(video, f.id);
  await new Promise(resolve => setImmediate(resolve));
  f.setText("สวัสดี");
  f.setStatus("official_ready");
  f.player.update(video, f.id);
  for (let i = 0; i < 6; i++) {
    f.advance();
    f.player.update(video, f.id);
  }
  assert.equal(f.player.needsUpdate(), false);
  assert.equal(measurements, 1);
  assert.equal(f.inventory.length, 1);
  f.panel.hidden = false;
  assert.equal(f.player.needsUpdate(), true);
  f.field("#nch-secondary").open = false;
  f.field("#nch-style").open = true;
  assert.equal(f.player.needsUpdate(), false, "editing style does not poll the subtitle inventory");
  f.field("#nch-quality").open = true;
  assert.equal(f.player.needsUpdate(), true, "expanded quality keeps the live measurements visible");
});

test("startup adjusts a late two-line primary only while it overlaps the second subtitle", async () => {
  const f = mountPlayer();
  const video = {readyState:4, isConnected:true, closest:()=>({querySelector:()=>null}),
    getBoundingClientRect:()=>({left:0,right:1280,top:0,bottom:720})};
  f.player.update(video,f.id);
  await f.player.setFromPopup({watchId:f.id,kind:"ai",source:"en",target:"zh-hans"});
  f.setText("第一句");
  f.player.update(video,f.id);
  f.layer.getBoundingClientRect = () => {
    const bottom = parseFloat(f.layer.style.top);
    return {top:bottom-50,bottom,height:50};
  };
  f.setAnchor({getBoundingClientRect:()=>({top:505,bottom:590,height:85})});
  f.checkOverlap();
  assert.equal(f.layer.getBoundingClientRect().bottom,497);
  assert.equal(f.watching(), false);
  f.setAnchor({getBoundingClientRect:()=>({top:610,bottom:660,height:50})});
  f.checkOverlap();
  assert.equal(f.layer.getBoundingClientRect().bottom,497);
});

test("automatic preferences can be disabled without blocking manual choices or reapplying them on the next episode", async () => {
  const f = mountPlayer([{language:"en",id:"eng"}, {language:"th",id:"thai"}]);
  const video = {readyState:4};
  const saved = {...config.DEFAULT_SETTINGS, primarySubtitleLanguage:"en", secondarySubtitleLanguage:"th",
    autoSubtitlesEnabled:false, subtitleMenuEnabled:false};
  f.player.setSettings(saved);
  f.player.update(video, f.id);
  assert.equal(f.inventory.length, 0);
  assert.equal(f.player.needsUpdate(), false);
  f.player.getState();
  await new Promise(resolve => setImmediate(resolve));
  const selected = await f.player.setFromPopup({watchId:f.id,kind:"official",target:"th",trackId:"thai"});
  assert.equal(selected.enabled, true);
  assert.deepEqual(f.primaryChoices, []);
  f.nextEpisode("83094093");
  f.player.update(video, "83094093");
  assert.equal(f.jobs.at(-1).enabled, false);
  assert.equal(f.inventory.length, 1);
});

test("disabling second subtitles stops an active job and suppresses discovery without clearing preferences", async () => {
  const f = mountPlayer([{language:"th",id:"thai"}]);
  const video = {readyState:4};
  const saved = {...config.DEFAULT_SETTINGS, secondarySubtitleLanguage:"th", subtitleMenuEnabled:false};
  f.player.setSettings(saved);
  f.player.update(video, f.id);
  await new Promise(resolve => setImmediate(resolve));
  f.player.update(video, f.id);
  assert.equal(f.jobs.at(-1).enabled, true);
  f.player.setSettings({...saved,secondaryEnabled:false});
  assert.equal(f.jobs.at(-1).enabled, false);
  assert.equal(f.player.needsUpdate(), false);
  assert.equal(f.field("#nch-secondary").hidden, true);
  assert.equal(f.field("#nch-quality").hidden, false);
  const request = {watchId:f.id,kind:"official",target:"th",trackId:"thai"};
  assert.equal((await f.player.setFromPopup(request)).error, "disabled");
  assert.equal(f.player.getState().enabled,false);
  assert.equal(f.inventory.length,1);
  f.player.setSettings(saved);
  f.player.update(video,f.id);
  assert.equal(f.jobs.at(-1).enabled, true);
  assert.equal(f.jobs.at(-1).kind,"official");
});

test("switches allow conversion independently of AI and never silently replace conversion with paid generation",async () => {
  const f = mountPlayer([{language:"zh-hant",id:"traditional"}]);
  const video = {readyState:4, closest: () => ({querySelector:()=>null})};
  const saved = {...config.DEFAULT_SETTINGS, secondarySubtitleLanguage:"zh-hans", aiTranslationEnabled:false,
    subtitleMenuEnabled:false};
  f.player.setSettings(saved);
  f.player.update(video,f.id);
  await new Promise(resolve => setImmediate(resolve));
  f.player.update(video,f.id);
  assert.equal(f.jobs.at(-1).enabled,true);
  assert.equal(f.jobs.at(-1).target,"zh-hans");
  assert.equal((await f.player.setFromPopup({watchId:f.id,kind:"ai",target:"fr",source:"en"})).error,"disabled");
  f.player.setSettings({...saved, aiTranslationEnabled:true, chineseConversionEnabled:false});
  f.player.update(video,f.id);
  assert.equal(f.jobs.at(-1).enabled,false);
  assert.equal(f.player.needsUpdate(),false);
  assert.equal((await f.player.setFromPopup({watchId:f.id,kind:"ai",target:"zh-hans",source:"en"})).error,"disabled");
  f.player.setSettings(saved);
  f.player.update(video,f.id);
  assert.equal(f.jobs.at(-1).enabled,true);
});

test("turning off custom style restores defaults temporarily and keeps the saved offsets", async () => {
  const f = mountPlayer();
  const video = {readyState:4,isConnected:true,closest:()=>({querySelector:()=>null}),
    getBoundingClientRect:()=>({left:0,right:1280,top:0,bottom:720})};
  await f.player.setFromPopup({watchId:f.id,kind:"ai",target:"th",source:"en"});
  f.setText("First");
  f.setAnchor({getBoundingClientRect:()=>({top:550,bottom:620})});
  const saved = {...config.DEFAULT_SETTINGS, secondarySubtitleLanguage:"th", translationOffset:5, translationFontSize:46};
  f.player.setSettings(saved);
  f.player.update(video, f.id);
  assert.equal(f.layer.style.top,"506px");
  f.player.setSettings({...saved,subtitleStyleEnabled:false});
  assert.equal(f.layer.style.top,"542px");
  assert.equal(f.field("#nch-translate-size").value,30);
  assert.equal(f.player.moveSubtitle("w"),null);
  f.player.setSettings(saved);
  assert.equal(f.layer.style.top,"506px");
  assert.equal(f.field("#nch-translate-size").value,46);
});
