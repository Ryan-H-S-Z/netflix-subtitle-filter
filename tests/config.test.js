"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/config.js");

test("builds the verified Netflix Chinese subtitle catalog URLs", () => {
  assert.equal(
    config.getFilterUrl("zh-hant"),
    "https://www.netflix.com/browse/subtitles/81586250/zh-hant"
  );
  assert.equal(
    config.getFilterUrl("zh-hans"),
    "https://www.netflix.com/browse/subtitles/81582910/zh-hans"
  );
  assert.equal(
    config.getFilterUrl("en"),
    "https://www.netflix.com/browse/subtitles"
  );
});

test("falls back to Traditional Chinese for an unknown language", () => {
  assert.equal(config.getLanguage("unknown").code, "zh-hant");
});

test("recognizes only the main Netflix host", () => {
  assert.equal(config.isNetflixUrl("https://www.netflix.com/watch/123"), true);
  assert.equal(config.isNetflixUrl("https://help.netflix.com/en/node/372"), false);
  assert.equal(config.isNetflixUrl("not a url"), false);
});

test("recognizes every supported Netflix card browsing route", () => {
  for (const path of [
    "/browse",
    "/browse/genre/83",
    "/browse/my-list",
    "/latest",
    "/search",
    "/title/81234567"
  ]) {
    assert.equal(config.isCardFilterPath(path), true, path);
  }

  for (const path of [
    "/browse/subtitles",
    "/browse/subtitles/81586250/zh-hant",
    "/watch/81234567",
    "/account",
    "/"
  ]) {
    assert.equal(config.isCardFilterPath(path), false, path);
  }

  assert.equal(config.isCardFilterPath("/", true), true);
  assert.equal(config.isCardFilterPath("", true), true);
  assert.equal(config.isCardFilterPath("/login", true), false);
  assert.equal(config.isCardFilterPath("/browse/subtitles", true), false);
});

test("requires a high-confidence member surface before activating the root homepage", () => {
  assert.equal(config.isMemberCardSurface(), false);
  assert.equal(config.isMemberCardSurface({ cardLinkCount: 1 }), false);
  assert.equal(config.isMemberCardSurface({ cardLinkCount: 2 }), false);
  assert.equal(config.isMemberCardSurface({ hasMemberBootstrap: true, cardLinkCount: 1 }), false);
  assert.equal(config.isMemberCardSurface({ hasMemberBootstrap: true, cardLinkCount: 2 }), true);
  assert.equal(config.isMemberCardSurface({ hasMemberNavigation: true }), true);
});

test("uses bounded catalog retry delays and never identifies AbortError as retryable", () => {
  assert.deepEqual(config.CATALOG_RETRY_DELAYS_MS, [1000, 3000, 8000]);
  assert.equal(config.catalogRetryDelay(0), 1000);
  assert.equal(config.catalogRetryDelay(2), 8000);
  assert.equal(config.catalogRetryDelay(3), null);
  assert.equal(config.catalogRetryDelay(-1), null);
  assert.equal(config.catalogRetryDelay(1.5), null);
  assert.equal(config.isAbortError({ name: "AbortError" }), true);
  assert.equal(config.isAbortError(new Error("network")), false);
});

test("promotes watch IDs only on the exact movie-only route", () => {
  assert.equal(config.isMovieOnlyPath("/browse/genre/34399"), true);
  assert.equal(config.isMovieOnlyPath("/browse/genre/34399/"), true);
  assert.equal(config.isMovieOnlyPath("/browse/genre/343990"), false);
  assert.equal(config.isMovieOnlyPath("/browse/genre/83"), false);
  assert.equal(config.isMovieOnlyPath("/browse"), false);
});

test("normalizes exact localized titles without fuzzy matching", () => {
  assert.equal(config.normalizeTitle("  我的\n节目  "), "我的 节目");
  assert.equal(config.normalizeTitle("ＡＢＣ"), "abc");
  assert.equal(config.normalizeTitle(""), "");
});

test("defaults to English UI and exposes the latest snapshot store", () => {
  assert.equal(config.DEFAULT_UI_LANGUAGE, "en");
  assert.equal(config.DEFAULT_SETTINGS.uiLanguage, undefined);
  assert.equal(config.LATEST_SNAPSHOTS_KEY, "nchLatestSnapshotsV1");
});

test("second subtitle choices distinguish Chinese scripts and regional targets", () => {
  const tracks = [{ language: "zh-TW" }, { language: "en-GB" }, { language: "fr" }];
  assert.equal(config.matchOfficialLanguage(tracks, "zh-hant"), tracks[0]);
  assert.equal(config.matchOfficialLanguage(tracks, "zh-hans"), undefined);
  assert.equal(config.matchOfficialLanguage([{ language: "zh" }], "zh-hant"), undefined);
  assert.equal(config.matchOfficialLanguage(tracks, "fr-ca"), undefined);
  assert.equal(config.matchOfficialLanguage(tracks, "en"), tracks[1]);
});
