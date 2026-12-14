"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync(require.resolve("../popup/popup.html"), "utf8");
const source = fs.readFileSync(require.resolve("../popup/popup.js"), "utf8");
const keyName = "openaiTranslationKey";

async function openPopup(store, allowPermission, browser = null, legacySession = false) {
  const elements = new Map();
  function makeElement(tag = "div") {
    return {
      value: "", dataset: {}, listeners: {}, children: [], style: {}, tag,
      get options() { return this.children.flatMap(node => node.tag === "optgroup" ? node.children : [node]); },
      addEventListener(event, fn) { this.listeners[event] = fn; },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      append() {}, after() {}, setAttribute() {},
      querySelectorAll() { return []; },
      focus() {}
    };
  }
  for (const match of html.matchAll(/\sid="([^"]+)"/g)) {
    elements.set(match[1], makeElement());
  }
  const element = id => elements.get(id);
  const featureInputs = [...html.matchAll(/id="([^"]+)" data-feature="([^"]+)"/g)].map(([, id, key]) => {
    element(id).dataset.feature = key;
    return element(id);
  });
  const requests = [];
  const timers = new Map();
  let timerId = 0;
  vm.runInNewContext(source, {
    NetflixSubtitleConfig: require("../src/config.js"),
    NetflixSubtitleUiI18n: require("../src/ui-i18n.js"),
    NetflixSubtitleFilterRules: require("../src/filter-rules.js"),
    document: {
      getElementById: element, querySelectorAll: selector => selector === "[data-feature]" ? featureInputs : [], documentElement: {},
      createElement: makeElement, createTextNode: text => text
    },
    window: { close() { browser.closed = true; } },
    URL,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    chrome: {
      tabs: browser?.tabs,
      permissions: {
        request: async ({ origins }) => { requests.push(...origins); return allowPermission; }
      },
      storage: {
        sync: { get: defaults => browser ? Promise.resolve({ ...defaults, ...browser.settings }) : new Promise(() => {}),
          set: async values => {
            if (browser.rejectSave) throw new Error("Storage unavailable");
            Object.assign(browser.settings, values);
          } },
        session: {
          getKeys: legacySession ? undefined : async () => [...store.keys()],
          get: async name => {
            assert.ok(legacySession, "modern Chrome checks presence without reading the stored value");
            return { [name]: store.get(name) };
          },
          set: async values => {
            for (const [name, value] of Object.entries(values)) store.set(name, value);
          },
          remove: async name => store.delete(name)
        }
      }
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  return {
    input: element("translation-key"), clear: element("clear-translation-key"),
    status: element("translation-key-status"), requests,
    save: () => element("translation-key-form").listeners.submit({ preventDefault() {} }),
    element,
    async toggle(id, checked) {
      const input = element(id);
      assert.equal(input.disabled, false, id);
      input.checked = checked;
      await input.listeners.change();
    },
    poll() {
      const [id, fn] = timers.entries().next().value;
      timers.delete(id);
      return fn();
    }
  };
}

test("a key is masked, saved only after a user grant, and never repopulated on reopening", async () => {
  const inputTag = html.match(/<input\b[^>]*\bid="translation-key"[^>]*>/)[0];
  assert.match(inputTag, /type="password"/);
  assert.match(inputTag, /autocomplete="off"/);

  const store = new Map();
  const popup = await openPopup(store, true);
  assert.deepEqual(popup.requests, []);
  assert.equal(popup.clear.hidden, true);
  const testKey = "example-test-value";
  popup.input.value = " " + testKey + " ";
  const saving = popup.save();
  assert.deepEqual(popup.requests, ["https://api.openai.com/*"], "request permission in the submit gesture");
  await saving;
  assert.deepEqual([...store], [[keyName, testKey]]);
  assert.equal(popup.input.value, "");
  assert.equal(popup.status.dataset.i18n, "translationKeySaved");
  const reopened = await openPopup(store, true);
  assert.equal(reopened.input.value, "");
  assert.equal(reopened.status.dataset.i18n, "translationKeySaved");
  assert.equal(reopened.clear.hidden, false);
  await reopened.clear.listeners.click();
  assert.deepEqual([...store], []);
  assert.deepEqual(reopened.requests, []);
  assert.equal(reopened.status.dataset.i18n, "translationKeyCleared");
});

test("empty input and denied permission preserve the previously saved session key", async () => {
  const store = new Map([[keyName, "old-test-value"]]);
  const popup = await openPopup(store, false);
  await popup.save();
  assert.deepEqual(popup.requests, []);
  assert.equal(popup.status.dataset.i18n, "translationKeyInvalid");
  popup.input.value = "replacement-test-value";
  await popup.save();
  assert.deepEqual(popup.requests, ["https://api.openai.com/*"]);
  assert.equal(popup.status.dataset.i18n, "translationPermissionDenied");
  assert.deepEqual([...store], [[keyName, "old-test-value"]]);
  assert.equal(popup.clear.hidden, false);
});

test("older Chrome detects the session key without repopulating the password field", async () => {
  const popup = await openPopup(new Map([[keyName, "test"]]), true, null, true);
  assert.equal(popup.status.dataset.i18n, "translationKeySaved");
  assert.equal(popup.input.value, "");
});

function watchTab(url = "https://www.netflix.com/watch/12345") {
  const browser = {
    url, messages: [],
    state: { ok: true, watchId: "12345", enabled: false, kind: "off", source: "original", target: "zh-hans",
      inventoryReady: true, available: [{ language: "en", id: "en-1", label: "English" }], status: "off" },
    settings: { uiLanguage: "en", secondarySubtitleLanguage: "th" }
  };
  browser.tabs = {
    query: async () => [{ id: 1, url: browser.url }],
    async sendMessage(_id, message, options) {
      if (["NCH_GET_CARD_FILTER_STATUS", "NCH_APPLY_CARD_FILTER"].includes(message.type)) return null;
      assert.equal(options.frameId, 0);
      browser.messages.push(JSON.parse(JSON.stringify(message)));
      if (message.type === "NCH_GET_TRANSLATION_STATE" && browser.delayedRead) return browser.delayedRead;
      if (message.type === "NCH_SET_TRANSLATION") {
        const { watchId, enabled, source, target, kind, trackId } = message;
        browser.state = { ...browser.state, ok: true, watchId, enabled, source, target, kind, trackId,
          language: kind === "official" ? target : "", status: kind === "official" ? "official_ready" : enabled ? "bulk_loading" : "off" };
      }
      return { ...browser.state };
    }
  };
  return browser;
}

test("opening the popup only reads state; starting applies the chosen preferences to the displayed title", async () => {
  const browser = watchTab();
  const popup = await openPopup(new Map([[keyName, "test-session-key"]]), true, browser);
  const el = popup.element;
  assert.deepEqual(browser.messages, [{ type: "NCH_GET_TRANSLATION_STATE" }]);
  assert.equal(el("player-view").hidden, false);
  assert.equal(el("library-view").hidden, true);
  assert.equal(el("translation-target").options.some(o => o.value === "ai:th" && o.textContent === "Thai"), true);
  assert.equal(el("translation-mode"), undefined);
  el("translation-source").value = "en";
  el("translation-target").value = "ai:th";
  el("translation-target").listeners.change();
  assert.equal(el("translation-action").disabled, false);
  await el("translation-action").listeners.click();
  assert.equal(browser.messages[1].type, "NCH_GET_TRANSLATION_STATE", "rechecked current official tracks before AI billing");
  assert.deepEqual(browser.messages[2], {
    type: "NCH_SET_TRANSLATION", watchId: "12345", enabled: true, kind: "ai", source: "en", target: "th"
  });
  assert.equal(el("translation-stop").hidden, false);
  assert.equal(el("translation-action").disabled, true);
  browser.state = { ...browser.state, status: "bulk_progress", done: 12, total: 70 };
  await popup.poll();
  assert.equal(el("translation-run-status").textContent, "Translated 12 of 70 cues.");
  browser.state = { ...browser.state, status: "bulk_unavailable", reason: "needs_dialogue" };
  await popup.poll();
  assert.match(el("translation-run-status").textContent, /source subtitle appears/);
  assert.equal(el("translation-action").disabled, false, "a failed job can be retried");
  browser.state = { ...browser.state, reason: "waiting_target_dialogue" };
  await popup.poll();
  assert.match(el("translation-run-status").textContent, /when the next primary subtitle appears/);
  browser.state = { ...browser.state, reason: "target_unverified" };
  await popup.poll();
  assert.match(el("translation-run-status").textContent, /select its language under Netflix Subtitles/);
  assert.equal(popup.requests.length, 0, "opening, starting and polling did not request permissions or send a secret");
});

test("Stop wins over an older status read and remains available after the key is cleared", async () => {
  const browser = watchTab();
  Object.assign(browser.state, { enabled: true, kind: "ai", source: "current" });
  const popup = await openPopup(new Map(), true, browser);
  const action = popup.element("translation-stop");
  assert.equal(action.disabled, false);
  let finishRead;
  browser.delayedRead = new Promise(resolve => { finishRead = resolve; });
  const staleState = { ...browser.state };
  const polling = popup.poll();
  await new Promise(resolve => setImmediate(resolve));
  await action.listeners.click();
  assert.equal(browser.messages.at(-1).enabled, false);
  finishRead(staleState);
  await polling;
  assert.equal(action.hidden, true);
  assert.equal(browser.messages.at(-1).kind, "off");
  assert.equal(popup.element("translation-action").disabled, false);
  assert.match(popup.element("translation-run-status").textContent, /cached subtitles/);
});

test("non-playback tabs and changed titles never receive a translation start", async () => {
  const store = new Map([[keyName, "test-session-key"]]);
  const home = watchTab("https://www.netflix.com/browse");
  const offPage = await openPopup(store, true, home);
  assert.equal(offPage.element("translation-action").disabled, true);
  assert.deepEqual(home.messages, []);
  const browser = watchTab();
  const popup = await openPopup(store, true, browser);
  browser.url = "https://www.netflix.com/watch/54321";
  await popup.element("translation-action").listeners.click();
  assert.ok(browser.messages.every(m => m.type === "NCH_GET_TRANSLATION_STATE"));
  assert.match(popup.element("translation-run-status").textContent, /title changed/);
});

test("clearing a personal key still allows cache lookup without sending a key to a tab", async () => {
  const store = new Map([[keyName, "test-session-key"]]);
  const browser = watchTab();
  const popup = await openPopup(store, true, browser);
  store.delete(keyName);
  await popup.element("translation-action").listeners.click();
  assert.equal(browser.messages.at(-1).type, "NCH_SET_TRANSLATION");
  assert.ok(browser.messages.every(m => !Object.hasOwn(m, keyName)));
});

test("a Netflix track loads with no key and preserves the chosen caption variant", async () => {
  const browser = watchTab();
  browser.settings.secondarySubtitleLanguage = "en";
  browser.state.available.push({ language: "en", id: "en-cc", label: "English [CC]" });
  const popup = await openPopup(new Map(), false, browser);
  const target = popup.element("translation-target");
  const action = popup.element("translation-action");
  assert.equal(action.textContent, "Load Netflix subtitles");
  assert.equal(action.disabled, false);
  assert.match(html, /id="settings-view"[\s\S]*id="translation-key-settings"/);
  assert.ok(!target.options.some(o => o.value === "ai:en"));
  assert.equal(target.hidden, false);
  assert.ok(!target.options.some(o => o.value === "ai:th"));
  target.value = target.options.find(o => o.textContent === "English [CC]").value;
  target.listeners.change();
  await action.listeners.click();
  assert.deepEqual(browser.messages.at(-1), {
    type: "NCH_SET_TRANSLATION", watchId: "12345", enabled: true, kind: "official",
    source: "original", target: "en", trackId: "en-cc"
  });
  assert.equal(popup.element("translation-run-status").textContent, "Netflix subtitles are loaded.");
  assert.equal(popup.element("translation-stop").disabled, false);
  assert.deepEqual(popup.requests, []);
});

test("an official track published after the popup opens takes priority over a paid request", async () => {
  const browser = watchTab();
  const popup = await openPopup(new Map([[keyName, "local-test-key"]]), true, browser);
  const target = popup.element("translation-target");
  target.value = "ai:th";
  target.listeners.change();
  assert.equal(popup.element("translation-action").textContent, "Load or generate subtitles");
  browser.state.available.push({ language: "th", id: "th-main", label: "ไทย" });
  await popup.element("translation-action").listeners.click();
  assert.ok(browser.messages.every(m => m.type === "NCH_GET_TRANSLATION_STATE"));
  assert.equal(popup.element("translation-action").textContent, "Load Netflix subtitles");
  assert.equal(popup.element("translation-target").hidden, true);
  await popup.element("translation-action").listeners.click();
  assert.equal(browser.messages.at(-1).kind, "official");
});

test("a late first inventory offers a free track when no key is stored", async () => {
  const browser = watchTab();
  browser.state.inventoryReady = false;
  browser.state.available = [];
  const popup = await openPopup(new Map(), false, browser);
  browser.state.available = [{ language: "en", id: "english", label: "English" }, { language: "th", id: "th-main", label: "ไทย" }];
  browser.state.currentTrackId = "english";
  browser.state.currentLanguage = "en";
  browser.state.inventoryReady = true;
  await popup.poll();
  assert.equal(popup.element("translation-action").textContent, "Load Netflix subtitles");
  assert.match(popup.element("translation-target").value, /th-main/);
  assert.equal(popup.element("translation-action").disabled, false);
  assert.match(html, /id="settings-view"[\s\S]*id="translation-key-settings"/);
});

test("available official Chinese variants and AI targets retain their script distinctions", async () => {
  const browser = watchTab();
  browser.settings.secondarySubtitleLanguage = "zh-hans";
  browser.state.available = [{ language: "zh-TW", id: "zh-trad", label: "繁體中文" }];
  const popup = await openPopup(new Map([[keyName, "local-test-key"]]), true, browser);
  const choices = popup.element("translation-target").options.map(o => o.value);
  assert.ok(choices.includes("ai:zh-hans"));
  assert.equal(popup.element("translation-source").hidden, true);
  assert.equal(popup.element("translation-action").dataset.i18n, "simplifyChinese");
  assert.ok(!choices.includes("ai:zh-hant"));
  assert.ok(popup.element("translation-source").options.some(o => o.value === "zh-TW"));
});

test("bitmap-only official subtitles can be displayed but are not offered as AI text sources", async () => {
  const browser = watchTab();
  browser.settings.secondarySubtitleLanguage = "en";
  browser.state.available = [{ language: "en", id: "bitmap", label: "English", isImageBased: true }];
  const popup = await openPopup(new Map(), false, browser);
  assert.ok(popup.element("translation-target").options.some(o => o.textContent === "English"));
  assert.ok(!popup.element("translation-source").options.some(o => o.value === "en"));
});

test("losing the selected official track never silently changes the next click into an AI job", async () => {
  const browser = watchTab();
  browser.state.inventoryReady = false;
  browser.settings.secondarySubtitleLanguage = "en";
  browser.state.target = "en";
  const popup = await openPopup(new Map([[keyName, "local-test-key"]]), true, browser);
  assert.equal(popup.element("translation-action").textContent, "Load Netflix subtitles");
  browser.state.available = [];
  await popup.poll();
  assert.equal(popup.element("translation-target").value, "");
  assert.equal(popup.element("translation-action").disabled, true);
});

test("with second subtitles off the title panel offers no duplicate language or generation action", async () => {
  const browser = watchTab();
  browser.settings.secondarySubtitleLanguage = "";
  const popup = await openPopup(new Map(), true, browser);
  for (const id of ["translation-target", "track-variant-label", "translation-source", "translation-action"]) {
    assert.equal(popup.element(id).hidden, true, id);
  }
});

test("the style tab follows AI and saves second subtitle preferences without starting a job", async () => {
  assert.deepEqual([...html.matchAll(/<button data-view="(\w+)" aria-controls/g)].map(match => match[1]), ["player","style","library"]);
  const browser = watchTab();
  const popup = await openPopup(new Map(), true, browser);
  await popup.element("style-up").listeners.click();
  await popup.element("style-right").listeners.click();
  await popup.element("style-larger").listeners.click();
  popup.element("style-color").value = "#ffd800";
  await popup.element("style-color").listeners.change();
  popup.element("style-background").checked = false;
  await popup.element("style-background").listeners.change();
  assert.equal(browser.settings.translationOffset, 1);
  assert.equal(browser.settings.translationHorizontalOffset, 1);
  assert.equal(browser.settings.translationFontSize, 32);
  assert.equal(browser.settings.translationFontColor, "#ffd800");
  assert.equal(browser.settings.translationBackground, false);
  assert.ok(browser.messages.every(m => m.type !== "NCH_SET_TRANSLATION"));
});

test("feature switches persist independently, including previous floating and banner preferences", async () => {
  const browser = watchTab();
  const popup = await openPopup(new Map(), true, browser);
  assert.equal(popup.element("feature-count").textContent, "12 of 14 on");
  const names = {
    "secondary-enabled":"secondaryEnabled", "auto-subtitles":"autoSubtitlesEnabled",
    "ai-translation":"aiTranslationEnabled", "chinese-conversion":"chineseConversionEnabled",
    "subtitle-style":"subtitleStyleEnabled", "subtitle-menu":"subtitleMenuEnabled",
    "subtitle-shortcuts":"shortcutsEnabled", "local-subtitles":"localSubtitlesEnabled",
    "quality-enabled":"qualityEnabled", "server-catalog":"serverCatalogEnabled",
    "latest-refresh":"latestRefreshEnabled", "show-floating":"showFloatingButton",
    "hide-home-billboard":"hideHomeBillboard"
  };
  for (const [id, key] of Object.entries(names)) {
    const value = key === "hideHomeBillboard";
    assert.equal(popup.element(id).checked, !value);
    await popup.toggle(id, value);
    assert.equal(browser.settings[key], value, key);
  }
  const reopened = await openPopup(new Map(), false, browser);
  assert.equal(reopened.element("feature-count").textContent, "1 of 14 on");
  for (const [id, key] of Object.entries(names)) assert.equal(reopened.element(id).checked, browser.settings[key]);
  assert.equal(reopened.element("secondary-language").disabled, true);
  assert.equal(reopened.element("style-up").disabled, true);
  assert.equal(reopened.element("open-player-panel").disabled, true);
  assert.equal(reopened.element("primary-language").disabled, true);
  assert.equal(reopened.element("secondary-language").value, "th");
  assert.deepEqual(browser.messages, [{ type: "NCH_GET_TRANSLATION_STATE" }], "disabled features do not probe playback or start jobs");
  await reopened.toggle("secondary-enabled", true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reopened.element("secondary-language").disabled, false);
  assert.equal(reopened.element("style-up").disabled, true);
  assert.equal(reopened.element("translation-action").disabled, true);
  assert.equal(reopened.element("player-disabled-label").textContent, "AI translation is off");
  await reopened.toggle("subtitle-style", true);
  assert.equal(reopened.element("style-up").disabled, false);
  await reopened.toggle("ai-translation", true);
  assert.equal(reopened.element("translation-action").disabled, false, "manual generation remains available without auto-apply");
  assert.equal(browser.settings.secondarySubtitleLanguage, "th");
});

test("a disabled converter does not charge AI and official tracks remain available without AI", async () => {
  const browser = watchTab();
  browser.settings.secondarySubtitleLanguage = "zh-hans";
  browser.settings.chineseConversionEnabled = false;
  browser.state.available.push({language: "zh-TW", id:"tw"});
  const popup = await openPopup(new Map(), false, browser);
  assert.equal(popup.element("translation-action").disabled, true);
  await popup.element("translation-action").listeners.click();
  assert.ok(browser.messages.every(m => m.type === "NCH_GET_TRANSLATION_STATE"));
  await popup.toggle("ai-translation", false);
  await popup.toggle("chinese-conversion", true);
  assert.equal(popup.element("translation-action").dataset.i18n, "simplifyChinese");
  assert.equal(popup.element("translation-action").disabled, false);
  popup.element("secondary-language").value = "en";
  await popup.element("secondary-language").listeners.change();
  assert.equal(popup.element("translation-action").disabled, false);
  assert.equal(popup.element("translation-action").dataset.i18n, "translationLoadOfficial");
});

test("filter switches stay synchronized and a failed write restores the previous value", async () => {
  const browser = watchTab();
  browser.settings.cardFilter = { enabled:false, groups:[["ja"], ["es"]] };
  const popup = await openPopup(new Map(), false, browser);
  await popup.toggle("settings-filter-enabled", true);
  assert.equal(popup.element("filter-enabled").checked, true);
  assert.equal(browser.settings.cardFilter.enabled, true);
  assert.deepEqual(browser.settings.cardFilter.groups, [["ja"], ["es"]]);
  await popup.toggle("filter-enabled", false);
  assert.equal(popup.element("settings-filter-enabled").checked, false);
  assert.equal(browser.settings.cardFilter.enabled, false);
  browser.rejectSave = true;
  await popup.toggle("settings-filter-enabled", true);
  await popup.toggle("quality-enabled", false);
  assert.equal(popup.element("settings-filter-enabled").checked, false);
  assert.equal(popup.element("quality-enabled").checked, true);
  assert.equal(popup.element("status").hidden, false);
});

test("the quality shortcut opens only that player section independently of all subtitle entry points", async () => {
  const browser = watchTab();
  Object.assign(browser.settings, { showFloatingButton: false, localSubtitlesEnabled: false, secondaryEnabled: false });
  const popup = await openPopup(new Map(), false, browser);
  const button = popup.element("open-quality-panel");
  assert.equal(popup.element("local-import").hidden, true);
  assert.equal(button.hidden, false);
  assert.equal(button.disabled, false);
  await popup.toggle("quality-enabled", false);
  assert.equal(button.hidden, true);
  assert.equal(button.disabled, true);
  await popup.toggle("quality-enabled", true);
  await button.listeners.click();
  assert.deepEqual(browser.messages, [{ type: "NCH_OPEN_PLAYER_PANEL", section: "quality" }]);
  assert.equal(browser.closed, true);
});

test("service token is never prefilled, empty submission is harmless and clearing is explicit", async () => {
  const values = new Map([["subtitleServiceToken","sample"]]);
  const popup = await openPopup(values, true, watchTab());
  const field = popup.element("service-token");
  const clear = popup.element("clear-service-token");
  const save = () => popup.element("service-token-form").listeners.submit({ preventDefault() {} });
  assert.equal(field.value, "");
  assert.equal(clear.hidden,false);
  await save();
  assert.equal(values.get("subtitleServiceToken"),"sample");
  await clear.listeners.click();
  assert.equal(values.has("subtitleServiceToken"),false);
  assert.equal(clear.hidden,true);
  field.value = "  test  ";
  await save();
  assert.equal(field.value,"");
  assert.equal(clear.hidden,false);
  assert.equal(values.get("subtitleServiceToken"),"test");
});

test("during translation a progress bar replaces the redundant action and failure restores retry",async () => {
  const browser = watchTab();
  const popup = await openPopup(new Map(),true,browser);
  await popup.element("translation-action").listeners.click();
  browser.state = {...browser.state,status:"bulk_progress",done:3,total:24};
  await popup.poll();
  const meter = popup.element("translation-progress");
  assert.equal(meter.hidden,false);
  assert.equal(meter.value,3);
  assert.equal(meter.max,24);
  assert.equal(popup.element("translation-action").hidden,true);
  assert.equal(popup.element("translation-stop").hidden,false);
  browser.state = {...browser.state,status:"network"};
  await popup.poll();
  assert.equal(meter.hidden,true);
  assert.equal(popup.element("translation-action").hidden,false);
  assert.equal(popup.element("translation-action").disabled,false);
});
