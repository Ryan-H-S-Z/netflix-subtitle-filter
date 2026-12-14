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
  const scope = {
    Date: { now: () => clock },
    document: { createElement: makeNode, title: "Fixture" }, window: { innerWidth: 1920, innerHeight: 1080, addEventListener() {} },
    NetflixPlayerCaptions: {
      findAnchor() { anchorChecks++; return anchor; },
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
  vm.runInNewContext(playerCode, scope);
  let id = "83094092";
  const player = scope.NetflixSubtitlePlayerTranslation.mount({
    shadow: { getElementById: field, appendChild(node) { if (node.className === "subtitle-layer translation-layer") layer = node; } }, getVideoId: () => id, saveSettings: async () => {}
  });
  return { player, id, panel, jobs, inventory, primaryChoices, layer, checkOverlap() { startupCheck?.(); }, advance() { clock += 700; }, setAnchor(value) { anchor = value; }, setStatus(status) { playbackStatus = status; }, setText(text) { activeText = text; }, anchorChecks: () => anchorChecks, nextEpisode(next) { id = next; } };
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

test("repeated ticks for the same dialogue reuse the layout and new dialogue updates immediately", async () => {
  const fixture = mountPlayer();
  const video = { readyState: 1, isConnected: true, closest: () => ({querySelector: () => null}),
    getBoundingClientRect: () => ({left:0, right:1920, top:0, bottom:1080}) };
  fixture.player.update(video,fixture.id);
  await fixture.player.setFromPopup({watchId:fixture.id,kind:"ai",source:"en",target:"zh-hans"});
  fixture.setText("First");
  for (let i = 0; i < 6; i++) fixture.player.update(video,fixture.id);
  assert.equal(fixture.anchorChecks(),1);
  fixture.setText("Next");
  fixture.player.update(video,fixture.id);
  assert.equal(fixture.anchorChecks(),2);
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
  f.setAnchor({getBoundingClientRect:()=>({top:610,bottom:660,height:50})});
  f.checkOverlap();
  assert.equal(f.layer.getBoundingClientRect().bottom,497);
});
