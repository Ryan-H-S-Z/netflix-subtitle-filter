"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../src/secondary-subtitle-menu.js");

function fixture() {
  let host;
  let nativeRow;
  const doc = {
    location: { pathname: "/watch/81000001" }, documentElement: { lang: "zh-Hans" }, activeElement: null,
    querySelector(selector) { return selector === '[data-uia="selector-audio-subtitle"]' ? host : null; },
    createElement() {
      const attrs = new Map(), listeners = new Map();
      return {
        dataset: {}, children: [], textContent: "", tabIndex: -1, parentElement: null,
        getAttribute(name) { return attrs.get(name); },
        setAttribute(name, value) { attrs.set(name, value); },
        addEventListener(name, listener) { listeners.set(name, listener); },
        fire(type, fields) { listeners.get(type)?.({ target: this, preventDefault() {}, stopPropagation() {}, ...fields }); },
        focus() { doc.activeElement = this; this.fire("focus"); },
        append(...nodes) { this.children.push(...nodes); nodes.forEach(node => { node.parentElement = this; }); },
        after(node) {
          node.parentElement = this.parentElement;
          const siblings = this.parentElement.children;
          siblings.splice(siblings.indexOf(this) + 1, 0, node);
        },
        contains(node) { return node != null && (node === this || this.children.some(child => child.contains(node))); },
        replaceChildren(...nodes) { this.children = []; this.append(...nodes); },
        remove() {
          const siblings = this.parentElement?.children;
          if (siblings) siblings.splice(siblings.indexOf(this), 1);
          this.parentElement = null;
        }
      };
    }
  };
  const state = { kind: "off", enabled: false, inventoryReady: true,
    available: [{ language: "th", label: "Thai CC", id: "th-cc" }, { language: "th", label: "Thai", id: "th-main" }] };
  const chosen = [];
  const menu = create({ document: doc, getState: () => state, onSelect: choice => chosen.push(choice) });
  function open() {
    host = doc.createElement();
    const native = doc.createElement();
    nativeRow = doc.createElement();
    native.append(nativeRow);
    host.append(doc.createElement(), native);
    host.querySelector = selector => selector === '[data-uia^="subtitle-item-"]' ? nativeRow : null;
    menu.update();
    return host;
  }
  return { doc, chosen, menu, state, open, close() { host = null; menu.update(); },
    get list() { return host.children[2].children[1]; } };
}

test("the third column lists official variants and offers AI only for missing languages", () => {
  const f = fixture();
  const host = f.open();
  assert.equal(host.children[2].children[0].textContent, "第二字幕");
  const rows = f.list.children;
  assert.deepEqual(rows.slice(0, 3).map(row => row.textContent), ["关闭", "Thai CC", "Thai"]);
  assert.equal(rows.some(row => /^AI.*泰语/.test(row.textContent)), false);
  const ai = rows.find(row => row.textContent.includes("简体中文"));
  assert.ok(ai.textContent.startsWith("AI 整轨翻译"));
  ai.fire("click", { isTrusted: false });
  assert.deepEqual(f.chosen, []);
  ai.fire("click", { isTrusted: true });
  rows[1].fire("click", { isTrusted: true });
  assert.deepEqual(f.chosen, [{ kind: "ai", target: "zh-hans" }, { kind: "official", target: "th", trackId: "th-cc" }]);
  Object.assign(f.state, { enabled: true, kind: "official", language: "th", trackId: "th-main" });
  f.menu.update();
  assert.equal(rows[2].getAttribute("aria-selected"), "true");
  assert.equal(rows[1].getAttribute("aria-selected"), "false");
  rows[0].fire("click", { isTrusted: true });
  assert.deepEqual(f.chosen.at(-1), { kind: "off" });
});

test("the checkmark follows the active language when native subtitle tracks have empty IDs", () => {
  const f = fixture();
  f.state.available = [{ language: "en", label: "English", id: "" }, { language: "th", label: "Thai", id: "" }];
  Object.assign(f.state, { enabled: true, kind: "official", language: "en", trackId: "" });
  f.open();
  const english = f.list.children[1], thai = f.list.children[2];
  assert.equal(english.getAttribute("aria-selected"), "true");
  f.state.language = "th";
  f.menu.update();
  assert.equal(thai.getAttribute("aria-selected"), "true");
  assert.equal(english.getAttribute("aria-selected"), "false");
});

test("opening and rerendering a native menu restores the column and keyboard navigation never starts translation", () => {
  const f = fixture();
  f.state.inventoryReady = false;
  const first = f.open();
  assert.equal(f.list.children.length, 3);
  f.list.children[0].focus();
  f.list.fire("keydown", { key: "ArrowDown", target: f.doc.activeElement });
  assert.equal(f.doc.activeElement, f.list.children[1]);
  f.state.inventoryReady = true;
  f.menu.update();
  assert.equal(f.doc.activeElement, f.list.children[1]);
  f.list.fire("keydown", { key: "End", target: f.doc.activeElement });
  assert.equal(f.doc.activeElement, f.list.children.at(-1));
  assert.deepEqual(f.chosen, []);
  f.close();
  assert.equal(first.children.length, 2);
  const next = f.open();
  f.menu.update();
  assert.equal(next.children.length, 3);
  f.doc.location.pathname = "/browse";
  f.menu.update();
  assert.equal(next.children.length, 2);
});
