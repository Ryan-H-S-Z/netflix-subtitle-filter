(function exposeFilterRules(root, factory) {
  const config = typeof module === "object" && module.exports
    ? require("./config.js")
    : root.NetflixSubtitleConfig;
  const api = factory(config);

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  root.NetflixSubtitleFilterRules = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createFilterRules(config) {
  "use strict";

  const MATCH = "match";
  const NO_MATCH = "no-match";
  const UNKNOWN = "unknown";
  const UNSUPPORTED_MODE_HIDE = "hide";
  const UNSUPPORTED_MODE_MARK = "mark";
  const MAX_GROUPS = 6;
  const MAX_LANGUAGES_PER_GROUP = 8;
  const MAX_UNIQUE_LANGUAGES = 8;

  const DEFAULT_CARD_FILTER = Object.freeze({
    version: 3,
    enabled: false,
    showBadges: true,
    unsupportedMode: UNSUPPORTED_MODE_HIDE,
    groups: Object.freeze([
      Object.freeze(["zh-hant", "zh-hans"])
    ])
  });

  function knownLanguageCodes(explicitCodes) {
    const codes = explicitCodes || Object.keys(config?.LANGUAGES || {});
    return new Set(codes);
  }

  function normalizeFilter(value, explicitCodes) {
    const knownCodes = knownLanguageCodes(explicitCodes);
    const sourceVersion = Number.isFinite(Number(value?.version))
      ? Number(value.version)
      : 0;
    const legacyBadgesOff = sourceVersion < 3 && value?.showBadges === false;
    const hasExplicitGroups = Array.isArray(value?.groups);
    const sourceGroups = hasExplicitGroups
      ? value.groups
      : DEFAULT_CARD_FILTER.groups;
    const groups = [];
    const globallyUsed = new Set();

    for (const sourceGroup of sourceGroups.slice(0, MAX_GROUPS)) {
      const sourceLanguages = Array.isArray(sourceGroup)
        ? sourceGroup
        : sourceGroup?.languages;

      if (!Array.isArray(sourceLanguages)) {
        continue;
      }

      const group = [];
      for (const rawCode of sourceLanguages) {
        const code = String(rawCode || "").toLowerCase();
        if (
          !knownCodes.has(code)
          || group.includes(code)
          || group.length >= MAX_LANGUAGES_PER_GROUP
        ) {
          continue;
        }

        if (!globallyUsed.has(code) && globallyUsed.size >= MAX_UNIQUE_LANGUAGES) {
          continue;
        }

        group.push(code);
        globallyUsed.add(code);
      }

      if (group.length) {
        groups.push(group);
      }
    }

    const hasValidGroups = groups.length > 0;
    if (!hasValidGroups) {
      groups.push([...DEFAULT_CARD_FILTER.groups[0]]);
    }

    return {
      version: 3,
      enabled: Boolean(value?.enabled) && (!hasExplicitGroups || hasValidGroups),
      // Kept in storage for backward compatibility. Language evidence is now
      // always shown so an old false value cannot silently remove card info.
      showBadges: true,
      // In v1/v2, turning language badges off was the closest available
      // expression of "show all cards without positive labels". Migrate that
      // preference to the new show-and-red-mark mode.
      unsupportedMode: legacyBadgesOff
        || value?.unsupportedMode === UNSUPPORTED_MODE_MARK
        ? UNSUPPORTED_MODE_MARK
        : UNSUPPORTED_MODE_HIDE,
      groups
    };
  }

  function getSelectedLanguages(filter) {
    return Array.from(new Set(normalizeFilter(filter).groups.flat()));
  }

  function hasId(index, titleId) {
    if (index?.ids instanceof Set) {
      return index.ids.has(titleId);
    }
    if (Array.isArray(index?.ids)) {
      return index.ids.includes(titleId);
    }
    return false;
  }

  function hasTitle(index, title) {
    if (index?.titles instanceof Set) {
      return index.titles.has(title);
    }
    if (Array.isArray(index?.titles)) {
      return index.titles.includes(title);
    }
    return false;
  }

  function evaluateLanguage(titleId, index) {
    if (hasId(index, titleId)) {
      return MATCH;
    }
    const canExclude = index?.complete === true && index.stale !== true
      && config.isCatalogFresh(index.builtAt);
    return canExclude ? NO_MATCH : UNKNOWN;
  }

  function evaluateLanguageIdentity(titleId, title, index, watchCandidateId) {
    if (titleId) {
      return evaluateLanguage(String(titleId), index);
    }
    // A bare watch link can point to an episode. An exact catalog ID confirms
    // a title, but an absent episode ID says nothing about the parent show.
    if (watchCandidateId && hasId(index, String(watchCandidateId))) {
      return MATCH;
    }
    if (title && hasTitle(index, title)) {
      return MATCH;
    }
    // Netflix can display an alias or a season/episode title on a card.
    // Exhausting catalog names does not establish the card's identity.
    return UNKNOWN;
  }

  function combineOr(states) {
    if (states.includes(MATCH)) {
      return MATCH;
    }
    if (states.length && states.every((state) => state === NO_MATCH)) {
      return NO_MATCH;
    }
    return UNKNOWN;
  }

  function combineAnd(states) {
    if (states.includes(NO_MATCH)) {
      return NO_MATCH;
    }
    if (states.length && states.every((state) => state === MATCH)) {
      return MATCH;
    }
    return UNKNOWN;
  }

  function evaluateTitle(titleId, filter, indexes = {}, titleName = "", watchCandidateId = null) {
    const normalized = normalizeFilter(filter);
    if (!normalized.enabled) {
      return { state: MATCH, matchedLanguages: [], groupStates: [] };
    }

    const normalizedTitle = config.normalizeTitle(titleName);

    const matchedLanguages = [];
    const groupStates = normalized.groups.map((group) => {
      const languageStates = group.map((code) => {
        const state = evaluateLanguageIdentity(
          titleId ? String(titleId) : "",
          normalizedTitle,
          indexes[code],
          watchCandidateId
        );
        if (state === MATCH) {
          matchedLanguages.push(code);
        }
        return state;
      });
      return combineOr(languageStates);
    });

    return {
      state: combineAnd(groupStates),
      matchedLanguages: Array.from(new Set(matchedLanguages)),
      groupStates
    };
  }

  function resolveCardDisplay(resultState, filter = DEFAULT_CARD_FILTER) {
    const isUnsupported = resultState === NO_MATCH;
    const markUnsupported = isUnsupported
      && filter?.unsupportedMode === UNSUPPORTED_MODE_MARK;

    return {
      hidden: isUnsupported && !markUnsupported,
      markUnsupported,
      showLanguageBadge: !isUnsupported
    };
  }

  function unsupportedModeFromHideToggle(hideUnsupported) {
    return hideUnsupported ? UNSUPPORTED_MODE_HIDE : UNSUPPORTED_MODE_MARK;
  }

  return Object.freeze({
    MATCH,
    NO_MATCH,
    UNKNOWN,
    UNSUPPORTED_MODE_HIDE,
    UNSUPPORTED_MODE_MARK,
    MAX_GROUPS,
    MAX_LANGUAGES_PER_GROUP,
    MAX_UNIQUE_LANGUAGES,
    DEFAULT_CARD_FILTER,
    normalizeFilter,
    getSelectedLanguages,
    evaluateLanguage,
    evaluateLanguageIdentity,
    combineOr,
    combineAnd,
    evaluateTitle,
    resolveCardDisplay,
    unsupportedModeFromHideToggle
  });
});
