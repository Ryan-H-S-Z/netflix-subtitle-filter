(function exposeConfig(root, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  root.NetflixSubtitleConfig = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createConfig() {
  "use strict";

  const languageEntries = [
    ["zh-hant", "繁體中文", "繁中", "81586250"],
    ["zh-hans", "简体中文", "简中", "81582910"],
    ["en", "英语", "英文", "81582792"],
    ["th", "泰语", "泰文", "81511372"],
    ["ja", "日语", "日文", "81510631"],
    ["ko", "韩语", "韩文", "81511367"],
    ["fr", "法语", "法文", "81582682"],
    ["de", "德语", "德文", "81510841"],
    ["es", "西班牙语", "西语", "81582672"],
    ["pt", "葡萄牙语", "葡语", "81582772"],
    ["it", "意大利语", "意文", "81510847"],
    ["ru", "俄语", "俄文", "81511524"],
    ["uk", "乌克兰语", "乌文", "81628766"],
    ["ar", "阿拉伯语", "阿语", "81509370"],
    ["he", "希伯来语", "希语", "81509373"],
    ["hi", "印地语", "印地", "81508168"],
    ["id", "印度尼西亚语", "印尼", "81510612"],
    ["ms", "马来语", "马来", "81511370"],
    ["vi", "越南语", "越文", "81511560"],
    ["fil", "菲律宾语", "菲语", "81509728"],
    ["ta", "泰米尔语", "泰米尔", "81508170"],
    ["te", "泰卢固语", "泰卢固", "81508172"],
    ["pl", "波兰语", "波兰", "81510848"],
    ["cs", "捷克语", "捷克", "81510845"],
    ["hr", "克罗地亚语", "克语", "81511516"],
    ["ro", "罗马尼亚语", "罗语", "81511522"],
    ["hu", "匈牙利语", "匈语", "81511520"],
    ["el", "希腊语", "希腊", "81510843"],
    ["da", "丹麦语", "丹麦", "81506246"],
    ["fi", "芬兰语", "芬兰", "81506249"],
    ["nb", "挪威语", "挪威", "81506252"],
    ["sv", "瑞典语", "瑞典", "81506257"],
    ["nl", "荷兰语", "荷兰", "81506255"],
    ["is", "冰岛语", "冰岛", "81506259"],
    ["ca", "加泰罗尼亚语", "加泰", "81619048"],
    ["eu", "巴斯克语", "巴斯克", "81619051"],
    ["gl", "加利西亚语", "加利西亚", "81619053"],
    ["fr-ca", "加拿大法语", "加法", "81582685"]
  ];

  const LANGUAGES = Object.freeze(Object.fromEntries(languageEntries.map(
    ([code, label, shortLabel, genreId]) => [
      code,
      Object.freeze({ code, label, shortLabel, genreId })
    ]
  )));

  const DEFAULT_SETTINGS = Object.freeze({
    preferredLanguage: "zh-hant",
    secondaryEnabled: true,
    autoSubtitlesEnabled: true,
    aiTranslationEnabled: true,
    chineseConversionEnabled: true,
    subtitleStyleEnabled: true,
    subtitleMenuEnabled: true,
    shortcutsEnabled: true,
    localSubtitlesEnabled: true,
    qualityEnabled: true,
    serverCatalogEnabled: true,
    latestRefreshEnabled: true,
    showFloatingButton: true,
    hideHomeBillboard: false,
    subtitleEncoding: "auto",
    subtitleFontSize: 38,
    subtitleBottom: 12,
    subtitleOffset: 0,
    subtitleBackground: true,
    primarySubtitleLanguage: "",
    secondarySubtitleLanguage: "",
    translationSource: "original",
    translationMode: "whole",
    translationTarget: "zh-hans",
    translationPlacement: "above",
    translationOffset: 0,
    translationHorizontalOffset: 0,
    translationFontColor: "#ffffff",
    translationBackground: true,
    translationFontSize: 30
  });

  const CATALOG_CACHE_KEY = "nchCatalogCacheV1";
  const LATEST_SNAPSHOTS_KEY = "nchLatestSnapshotsV1";
  const DEFAULT_UI_LANGUAGE = "en";
  const CATALOG_RETRY_DELAYS_MS = Object.freeze([1000, 3000, 8000]);
  const MAX_CATALOG_AGE_MS = 24 * 60 * 60 * 1000;

  function isCatalogFresh(builtAt, now = Date.now()) {
    return Number.isFinite(builtAt) && builtAt > 0
      && builtAt <= now + 5 * 60 * 1000
      && now - builtAt < MAX_CATALOG_AGE_MS;
  }

  function matchOfficialLanguage(tracks, requested) {
    function canonical(code) {
      try { return new Intl.Locale(String(code).replace(/_/g, "-")).baseName.toLowerCase(); }
      catch { return ""; }
    }
    const code = canonical(requested);
    if (!code) return;
    const exact = tracks.find(track => canonical(track.language) === code);
    if (exact) return exact;
    const wanted = new Intl.Locale(code);
    return tracks.find(track => {
      const candidate = canonical(track.language);
      if (!candidate) return false;
      const actual = new Intl.Locale(candidate);
      if (actual.language !== wanted.language) return false;
      if (wanted.region && actual.region !== wanted.region) return false;
      if (wanted.script && !actual.script && !actual.region) return false;
      if (wanted.script && actual.maximize().script !== wanted.script) return false;
      return true;
    });
  }

  function traditionalSource(tracks, target) {
    if (target !== "zh-hans" || matchOfficialLanguage(tracks, target)) return;
    return matchOfficialLanguage(tracks.filter(track => !track.isImageBased), "zh-hant");
  }

  // Disabling conversion must never turn a free conversion into a paid job.
  function canGenerate(settings, tracks, target) {
    if (settings.secondaryEnabled === false) return false;
    return traditionalSource(tracks, target)
      ? settings.chineseConversionEnabled !== false
      : settings.aiTranslationEnabled !== false;
  }

  function getLanguage(code) {
    return LANGUAGES[code] || LANGUAGES[DEFAULT_SETTINGS.preferredLanguage];
  }

  function getFilterUrl(code) {
    const language = getLanguage(code);
    if (language.code === "en") {
      return "https://www.netflix.com/browse/subtitles";
    }
    return `https://www.netflix.com/browse/subtitles/${language.genreId}/${language.code}`;
  }

  function isNetflixUrl(url) {
    try {
      return new URL(url).hostname === "www.netflix.com";
    } catch (_error) {
      return false;
    }
  }

  function isCardFilterPath(pathname, hasMemberSurface = false) {
    const path = String(pathname || "");
    if (/^\/browse\/subtitles(?:\/|$)/.test(path)) {
      return false;
    }
    if (/^\/?$/.test(path)) {
      return hasMemberSurface === true;
    }
    return /^\/(?:browse|latest|search|title)(?:\/|$)/.test(path);
  }

  function isMemberCardSurface({
    hasMemberNavigation = false,
    hasMemberBootstrap = false,
    cardLinkCount = 0
  } = {}) {
    return hasMemberNavigation === true
      || (hasMemberBootstrap === true && Number(cardLinkCount) >= 2);
  }

  function catalogRetryDelay(attempt) {
    const index = Number(attempt);
    return Number.isInteger(index) && index >= 0
      ? CATALOG_RETRY_DELAYS_MS[index] ?? null
      : null;
  }

  function isAbortError(error) {
    return error?.name === "AbortError";
  }

  function isMovieOnlyPath(pathname) {
    return /^\/browse\/genre\/34399\/?$/.test(String(pathname || ""));
  }

  function normalizeTitle(value) {
    const title = String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim();
    if (!title || title.length > 300) {
      return "";
    }
    return title.toLocaleLowerCase();
  }

  return Object.freeze({
    LANGUAGES,
    DEFAULT_SETTINGS,
    DEFAULT_UI_LANGUAGE,
    CATALOG_CACHE_KEY,
    LATEST_SNAPSHOTS_KEY,
    CATALOG_RETRY_DELAYS_MS,
    MAX_CATALOG_AGE_MS,
    isCatalogFresh,
    getLanguage,
    matchOfficialLanguage,
    traditionalSource,
    canGenerate,
    getFilterUrl,
    isNetflixUrl,
    isCardFilterPath,
    isMemberCardSurface,
    catalogRetryDelay,
    isAbortError,
    isMovieOnlyPath,
    normalizeTitle
  });
});
