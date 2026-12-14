"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const code = fs.readFileSync(require.resolve("../src/player-quality.js"), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  let id = "25", clock = 0, timerId = 0, reloads = 0;
  const timers = new Map();
  const scope = {
    Date: {now: () => clock},
    Option: class { constructor(text, value) { Object.assign(this, {text, value}); } },
    window: {
      setTimeout(callback, ms) { timers.set(++timerId, {callback, ms}); return timerId; },
      clearTimeout(handle) { timers.delete(handle); },
      location: { reload() { reloads++; } }
    }
  };
  vm.runInNewContext(code, scope);
  const requests = [], panel = {hidden:false}, section = new EventTarget(), choice = new EventTarget(), status = {};
  const video = Object.assign(new EventTarget(), {readyState:4, isConnected:true, videoHeight:1080, videoWidth:1920});
  choice.replaceChildren = (...options) => { choice.options = options; };
  const fields = {"#nch-quality":section, "#nch-quality-choice":choice, "#nch-quality-status":status};
  const player = scope.NetflixPlayerQuality.create({
    controls:{querySelector: key => fields[key]}, panel, getVideoId:() => id,
    async videoQuality(media, watch, height) {
      requests.push({media, watch, height});
      return f.answer || {status: height ? "requested" : "available", heights:[2160,1080,720]};
    }
  });
  const f = {status, section, choice, video, panel, requests, timers,
    update(enabled = true) { player.update(video, id, enabled); },
    async open() { section.open = true; section.dispatchEvent(new Event("toggle")); await flush(); },
    async select(height) { choice.value = String(height); choice.dispatchEvent(new Event("change")); await flush(); },
    resize(height) { video.videoHeight = height; video.dispatchEvent(new Event("resize")); },
    async fireTimer() {
      const [key,{callback,ms}] = [...timers][0];
      timers.delete(key);
      clock += ms;
      callback();
      await flush();
    },
    next() { id = "26"; f.update(); },
    reloads: () => reloads,
    heights: () => requests.map(request => request.height)
  };
  f.update();
  return f;
}

test("automatic playback stays passive, a sustained drop after selecting a track restores it even with the panel closed", async () => {
  const f = fixture();
  f.resize(720);
  f.update();
  assert.deepEqual(f.requests, []);
  await f.open();
  assert.deepEqual(f.heights(), [0]);
  assert.equal(f.choice.options[1].text, "4K（2160p）");
  f.resize(1080);
  await f.select(1080);
  assert.equal(f.timers.size,0);
  assert.match(f.status.textContent,/1920 × 1080.*目标 1080p/);
  f.panel.hidden = true;
  f.resize(720);
  f.resize(720);
  assert.equal(f.timers.size,1);
  f.resize(1080);
  assert.equal(f.timers.size,0);
  f.resize(720);
  await f.fireTimer();
  f.resize(1080);
  assert.deepEqual(f.heights(),[0,1080,1080]);
  assert.equal(f.timers.size,0);
  assert.equal(f.reloads(),0);
});

test("a rejected or ineffective resolution change never causes a tight retry loop",async () => {
  const f = fixture();
  await f.open();
  await f.select(2160);
  await f.fireTimer();
  await f.fireTimer();
  for (let i=0;i<20;i++) { f.resize(720); f.update(); }
  assert.equal(f.timers.size,0);
  assert.deepEqual(f.heights(),[0,2160,2160,2160]);
  assert.match(f.status.textContent,/已暂停重试/);
  f.answer = {status:"unsupported", heights:[]};
  await f.open();
  assert.equal(f.choice.disabled,true);
  assert.match(f.status.textContent,/未提供/);
  f.resize(720);
  assert.equal(f.timers.size,0);
});

test("pause, disabling the feature and a new episode cancel pending quality work",async () => {
  const f = fixture();
  await f.open();
  await f.select(2160);
  f.video.paused = true;
  f.video.dispatchEvent(new Event("pause"));
  assert.equal(f.timers.size,0);
  f.video.paused = false;
  f.video.dispatchEvent(new Event("playing"));
  assert.equal(f.timers.size,1);
  f.update(false);
  assert.equal(f.section.hidden,true);
  f.resize(720);
  assert.equal(f.timers.size,0);
  assert.equal(f.reloads(),0);
  f.update();
  await flush();
  assert.equal(f.choice.value,"0");
  await f.select(1080);
  f.next();
  await flush();
  assert.equal(f.choice.value,"0");
  assert.equal(f.timers.size,0);
  f.resize(720);
  assert.deepEqual(f.heights(), [0,2160,0,1080,0]);
});

test("discard a pending quality response when the switch changes",async () => {
  const f = fixture();
  await f.open();
  let release;
  f.answer = new Promise(resolve => { release = resolve; });
  const pending = f.select(2160);
  f.update(false);
  release({status:"requested",heights:[2160]});
  await pending;
  f.resize(720);
  assert.equal(f.timers.size,0);
  assert.equal(f.choice.disabled,true);
});

test("refreshing the track list during a pending retry resumes restoration", async () => {
  const f = fixture();
  await f.open();
  await f.select(2160);
  let resolveInventory;
  f.answer = new Promise(resolve => { resolveInventory = resolve; });
  const pending = f.open();
  await f.fireTimer();
  assert.equal(f.timers.size, 0);
  resolveInventory({status:"available", heights:[2160,1080]});
  await pending;
  await flush();
  assert.equal(f.timers.size, 1);
  f.answer = null;
  await f.fireTimer();
  assert.deepEqual(f.heights(), [0,2160,0,2160]);
});
