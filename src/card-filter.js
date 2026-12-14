(function startNetflixCardFilter() {
  "use strict";

  const config = globalThis.NetflixSubtitleConfig;
  const uiI18n = globalThis.NetflixSubtitleUiI18n;
  const rules = globalThis.NetflixSubtitleFilterRules;
  const catalog = globalThis.NetflixSubtitleCatalog;
  const latestCatalog = globalThis.NetflixSubtitleLatestCatalog;
  const videoIdentity = globalThis.NetflixSubtitleVideoIdentity;
  const metadataChannel = globalThis.NetflixSubtitleMetadataChannel;
  const cardLayout = globalThis.NetflixSubtitleCardLayout;
  const HOST_ID = "nch-card-filter-host";
  const LATEST_REQUEST_TIMEOUT_MS = 20_000;
  const LATEST_RETRY_DELAY_MS = 30_000;
  const RELEASE_RECHECK_MS = 60 * 60 * 1000;
  const CARD_LINK_SELECTOR = 'a[href*="jbv="], a[href*="/watch/"], a[href*="/title/"]';
  const CARD_TITLE_TEXT_SELECTOR = cardLayout?.TITLE_TEXT_SELECTORS?.join(",") || "";
  const CARD_TITLE_IMAGE_SELECTOR = cardLayout?.TITLE_IMAGE_SELECTOR || "";
  const TRUSTED_CARD_LINK_SELECTOR = cardLayout?.TRUSTED_CARD_LINK_SELECTORS?.join(",") || "";
  const CARD_CONTENT_SIGNAL_SELECTOR = [
    CARD_LINK_SELECTOR,
    CARD_TITLE_TEXT_SELECTOR,
    CARD_TITLE_IMAGE_SELECTOR
  ].filter(Boolean).join(",");
  const MEMBER_SURFACE_SELECTOR = [
    ".lolomo",
    ".lolomoRow",
    '[data-uia="slider"]',
    '[data-uia="billboard"]',
    '[data-uia="member-header"]',
    ".pinning-header .secondary-navigation",
    ".main-header .secondary-navigation",
    ".account-dropdown-button",
    'a[href="/browse/my-list"]'
  ].join(", ");
  let memberBootstrapDetected = false;

  if (
    !config
    || !uiI18n
    || !rules
    || !catalog
    || !latestCatalog
    || !videoIdentity
    || !metadataChannel
    || !cardLayout
    || typeof cardLayout.extractCardTitle !== "function"
    || typeof uiI18n.languageBadgePresentation !== "function"
    || typeof uiI18n.unsupportedBadgePresentation !== "function"
    || typeof uiI18n.createUiLanguageController !== "function"
    || document.getElementById(HOST_ID)
  ) {
    return;
  }

  const state = {
    uiLanguage: uiI18n.DEFAULT_UI_LANGUAGE,
    filter: rules.normalizeFilter(rules.DEFAULT_CARD_FILTER),
    serverCatalogEnabled: null,
    latestRefreshEnabled: null,
    indexes: {},
    pendingCatalogRecords: new Map(),
    videoIdMap: metadataChannel.getMap(),
    loadSequence: 0,
    previousHref: location.href,
    previousPathname: location.pathname,
    routeActive: isCardRoute(),
    status: {
      phase: "disabled",
      text: "",
      total: 0,
      matched: 0,
      hidden: 0,
      marked: 0,
      unknown: 0
    },
    statusLocalization: null,
    renderScheduled: false,
    loading: false,
    cacheMode: "none",
    abortController: null,
    retryTimer: null,
    storageRebuildTimer: null,
    cacheRebuildTimer: null,
    suppressFilterSignature: null,
    localCacheRefreshActive: false,
    selfRefreshGeneration: null,
    latestSyncTimer: null,
    latestSyncTimerDueAt: null,
    latestSyncInProgress: false,
    latestAbortController: null,
    latestSyncRerunRequested: false,
    latestSyncRerunDelay: null,
    latestBackoffUntil: 0,
    latestCatalogRetryAttempt: 0,
    latestCatalogBarrier: null,
    latestSyncSequence: 0,
    latestProcessedHash: null,
    memberScope: null,
    cacheGeneration: null,
    releaseWindow: null,
    hasUnresolvedRelease: false,
    nextCatalogCheck: 0
  };
  const uiLanguageController = uiI18n.createUiLanguageController(
    state.uiLanguage,
    (nextLanguage) => {
      state.uiLanguage = nextLanguage;
      relocalizeBadges();
      relocalizeStatus();
    }
  );

  const statusHost = document.createElement("div");
  statusHost.id = HOST_ID;
  const statusShadow = statusHost.attachShadow({ mode: "closed" });
  statusShadow.innerHTML = `
    <style>
      :host { all: initial; }
      .status {
        align-items: center;
        backdrop-filter: blur(14px);
        background: rgba(18, 18, 18, .94);
        border: 1px solid rgba(255, 255, 255, .2);
        border-radius: 999px;
        bottom: 18px;
        box-shadow: 0 9px 26px rgba(0, 0, 0, .46);
        color: #fff;
        display: flex;
        font: 650 12px/1.25 Inter, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
        gap: 8px;
        max-width: min(430px, calc(100vw - 32px));
        min-height: 40px;
        padding: 0 14px;
        pointer-events: none;
        position: fixed;
        right: 18px;
        z-index: 2147483646;
      }
      .status[hidden] { display: none; }
      .dot { background: #777; border-radius: 50%; height: 8px; width: 8px; }
      .status[data-phase="loading"] .dot { animation: pulse 1s infinite alternate; background: #f5b642; }
      .status[data-phase="ready"] .dot { background: #46c778; }
      .status[data-phase="partial"] .dot { background: #f5b642; }
      .status[data-phase="error"] .dot { background: #ff6b72; }
      @keyframes pulse { to { opacity: .35; } }
      @media (max-width: 700px) { .status { bottom: 10px; right: 10px; } }
    </style>
    <div class="status" id="status" hidden>
      <span class="dot" aria-hidden="true"></span>
      <span id="status-text"></span>
    </div>
  `;

  const statusElement = statusShadow.getElementById("status");
  const statusText = statusShadow.getElementById("status-text");
  document.documentElement.appendChild(statusHost);

  function hasMemberBootstrap() {
    if (memberBootstrapDetected) {
      return true;
    }
    memberBootstrapDetected = Array.from(document.scripts || []).some((script) => {
      const text = !script.src && typeof script.textContent === "string"
        ? script.textContent
        : "";
      return text.includes('"authURL"')
        && text.includes('"currentCountry"')
        && /"user":"user:(?:\\x20|\s)*((?:\\.|[^"\\])+?)"/.test(text);
    });
    return memberBootstrapDetected;
  }

  function isCardRoute() {
    const hasMemberSurface = location.pathname === "/" && config.isMemberCardSurface({
      hasMemberNavigation: Boolean(document.querySelector(MEMBER_SURFACE_SELECTOR)),
      hasMemberBootstrap: hasMemberBootstrap(),
      cardLinkCount: document.querySelectorAll(CARD_LINK_SELECTOR).length
    });
    return config.isCardFilterPath(location.pathname, hasMemberSurface);
  }

  function t(key, values) {
    return uiI18n.t(state.uiLanguage, key, values);
  }

  function languageLabel(code, short = false) {
    return uiI18n.languageName(state.uiLanguage, code, { short });
  }

  function setStatus(phase, text, counts = {}) {
    state.statusLocalization = null;
    Object.assign(state.status, counts, { phase, text });
    statusHost.dataset.nchPhase = phase;
    statusHost.dataset.nchTotal = String(state.status.total || 0);
    statusHost.dataset.nchMatched = String(state.status.matched || 0);
    statusHost.dataset.nchHidden = String(state.status.hidden || 0);
    statusHost.dataset.nchMarked = String(state.status.marked || 0);
    statusHost.dataset.nchUnknown = String(state.status.unknown || 0);
    statusElement.dataset.phase = phase;
    statusText.textContent = text;
    statusElement.hidden = phase === "disabled" || !isCardRoute();
  }

  function setLocalizedStatus(
    phase,
    key,
    valuesOrFactory = {},
    counts = {},
    suffixKey = ""
  ) {
    const values = typeof valuesOrFactory === "function"
      ? valuesOrFactory()
      : valuesOrFactory;
    setStatus(phase, `${t(key, values)}${suffixKey ? t(suffixKey) : ""}`, counts);
    state.statusLocalization = {
      phase,
      key,
      valuesOrFactory,
      counts: { ...counts },
      suffixKey
    };
  }

  function relocalizeStatus() {
    const localization = state.statusLocalization;
    if (!localization) {
      return;
    }
    setLocalizedStatus(
      localization.phase,
      localization.key,
      localization.valuesOrFactory,
      localization.counts,
      localization.suffixKey
    );
  }

  function statusSnapshot(extra = {}) {
    const supportedRoute = isCardRoute();
    return {
      ...state.status,
      supportedRoute,
      enabled: state.filter.enabled,
      started: supportedRoute && state.filter.enabled,
      ...extra
    };
  }

  function cardLinksWithin(element) {
    const links = [];
    if (element.matches?.(CARD_LINK_SELECTOR)) {
      links.push(element);
    }
    links.push(...element.querySelectorAll(CARD_LINK_SELECTOR));
    return links;
  }

  function identitiesWithin(element, cache) {
    if (cache?.has(element)) {
      return cache.get(element);
    }
    const explicitIds = new Set();
    const watchIds = new Set();
    for (const link of cardLinksWithin(element)) {
      const identity = videoIdentity.idsFromHref(link.getAttribute("href") || link.href, location.href);
      identity.explicitIds.forEach((id) => explicitIds.add(id));
      // A Netflix link can contain both a canonical jbv/title ID and an
      // episode watch ID. The explicit ID is authoritative for that link;
      // counting both makes one homepage card look like a compound card.
      if (!identity.explicitIds.length && identity.watchId) {
        watchIds.add(identity.watchId);
      }
    }
    const result = {
      explicitIds,
      watchIds,
      structuralIds: videoIdentity.resolveStructuralIds(
        explicitIds,
        watchIds,
        state.videoIdMap
      )
    };
    cache?.set(element, result);
    return result;
  }

  function resolveCardScope(link) {
    return link.closest(
      'section, [data-uia="slider"], .lolomoRow, main, [role="main"], #appMountPoint'
    );
  }

  function hasRecentReleaseSignal(root, links) {
    if (root.closest('[data-list-context="windowedNewReleases"], [data-list-context="windowedComingSoon"]')) {
      return true;
    }
    return links.some((link) => {
      const href = link.getAttribute("href") || link.href;
      if (!href?.includes("tctx=")) {
        return false;
      }
      try {
        const url = new URL(href, location.href);
        if (url.origin !== location.origin) {
          return false;
        }
        // URLSearchParams decodes the outer query; Netflix encodes the
        // artwork and BADGE segments a second time inside the tracking field.
        const tracking = decodeURIComponent(url.searchParams.get("tctx") || "");
        return /(?:^|,)BADGE\|(?:recently\.added|newcontent:new\.(?:episode|season)(?:\.watch\.now)?)\|/.test(tracking);
      } catch {
        return false;
      }
    });
  }

  function collectCards() {
    const cards = new Map();
    const identityCache = new WeakMap();
    const requestedStructuralIds = new Set();
    const links = document.querySelectorAll(CARD_LINK_SELECTOR);

    for (const link of links) {
      const identity = videoIdentity.idsFromHref(
        link.getAttribute("href") || link.href,
        location.href
      );
      if (identity.explicitIds.length) {
        identity.explicitIds.forEach((id) => requestedStructuralIds.add(id));
      } else if (identity.watchId) {
        requestedStructuralIds.add(identity.watchId);
      }
    }
    metadataChannel.request(requestedStructuralIds);

    for (const link of links) {
      const scope = resolveCardScope(link);
      if (!scope) {
        continue;
      }

      const root = cardLayout.findCardRoot(
        link,
        scope,
        (element) => identitiesWithin(element, identityCache).structuralIds
      );
      if (!root) {
        continue;
      }

      const rootIdentity = identitiesWithin(root, identityCache);
      let titleId = null;
      let watchCandidateId = null;
      if (rootIdentity.explicitIds.size) {
        const canonicalExplicitIds = new Set(
          Array.from(rootIdentity.explicitIds, (id) => state.videoIdMap.get(id) || id)
        );
        if (canonicalExplicitIds.size === 1) {
          titleId = Array.from(canonicalExplicitIds)[0];
        }
      } else if (rootIdentity.watchIds.size === 1) {
        const watchId = Array.from(rootIdentity.watchIds)[0];
        titleId = state.videoIdMap.get(watchId)
          || (config.isMovieOnlyPath(location.pathname) ? watchId : null);
        if (!titleId) {
          watchCandidateId = watchId;
        }
      }

      if (!cards.has(root)) {
        const cardLinks = cardLinksWithin(root);
        cards.set(root, {
          root,
          scope,
          titleId,
          watchCandidateId,
          isRecent: state.latestRefreshEnabled && hasRecentReleaseSignal(root, cardLinks),
          title: cardLayout.extractCardTitle(
            root,
            cardLinks,
            config.normalizeTitle
          )
        });
      }
    }

    return { cards: Array.from(cards.values()), candidateCount: links.length };
  }

  function clearAppliedState() {
    for (const element of document.querySelectorAll("[data-nch-card-filter-state]")) {
      element.classList.remove(
        "nch-card-filter-hidden",
        "nch-card-filter-match",
        "nch-card-filter-marked",
        "nch-card-filter-unknown"
      );
      delete element.dataset.nchCardFilterState;
      element.querySelector(":scope > [data-nch-language-badge]")?.remove();
      element.querySelector(":scope > [data-nch-unsupported-badge]")?.remove();
    }
  }

  function addBadge(root, languageCodes) {
    if (!languageCodes.length) {
      return;
    }

    const presentation = uiI18n.languageBadgePresentation(state.uiLanguage, languageCodes);
    if (!presentation.text) {
      return;
    }

    const badge = document.createElement("span");
    badge.dataset.nchLanguageBadge = "true";
    badge.dataset.nchLanguageCodes = presentation.codes.join(",");
    badge.className = "nch-card-filter-badge";
    badge.lang = presentation.lang;
    badge.textContent = presentation.text;
    badge.title = presentation.title;
    badge.setAttribute("aria-hidden", "true");
    root.appendChild(badge);
  }

  function addUnsupportedBadge(root) {
    const presentation = uiI18n.unsupportedBadgePresentation(state.uiLanguage);
    const badge = document.createElement("span");
    badge.dataset.nchUnsupportedBadge = "true";
    badge.className = "nch-card-filter-badge nch-card-filter-unsupported-badge";
    badge.lang = presentation.lang;
    badge.textContent = presentation.text;
    badge.title = presentation.title;
    badge.setAttribute("aria-hidden", "true");
    root.appendChild(badge);
  }

  function relocalizeBadges() {
    for (const badge of document.querySelectorAll("[data-nch-language-badge]")) {
      const codes = String(badge.dataset.nchLanguageCodes || "")
        .split(",")
        .filter(Boolean);
      const presentation = uiI18n.languageBadgePresentation(state.uiLanguage, codes);
      if (!presentation.text) {
        badge.remove();
        continue;
      }
      badge.lang = presentation.lang;
      badge.textContent = presentation.text;
      badge.title = presentation.title;
    }
    for (const badge of document.querySelectorAll("[data-nch-unsupported-badge]")) {
      const presentation = uiI18n.unsupportedBadgePresentation(state.uiLanguage);
      badge.lang = presentation.lang;
      badge.textContent = presentation.text;
      badge.title = presentation.title;
    }
  }

  function applyUiLanguage(value) {
    return uiLanguageController.apply(value);
  }

  let remoteCatalog = null;
  let pendingCatalogRequests = 0;

  async function catalogRequest(data) {
    if (!state.serverCatalogEnabled || !state.filter.enabled || !isCardRoute()) return null;
    pendingCatalogRequests++;
    try {
      return await chrome.runtime.sendMessage({type:"NCH_CATALOG_SERVICE", data});
    } catch {
      return null;
    } finally {
      pendingCatalogRequests--;
    }
  }

  async function cancelCatalogRequests() {
    if (!pendingCatalogRequests) return;
    try {
      await chrome.runtime.sendMessage({ type: "NCH_CANCEL_CATALOG_SERVICE" });
    } catch { /* The extension may have been reloaded during navigation. */ }
  }

  function serverCatalogTimes(reply) {
    // Only an explicit cache miss invites a full upload. A missing token,
    // timeout or invalid response must leave the local indexes in the tab.
    if (reply?.missing === true) return {};
    if (reply?.ok !== true) return null;
    const selected = rules.getSelectedLanguages(state.filter);
    return selected.every(code => Number.isSafeInteger(reply.times?.[code]) && reply.times[code] > 0)
      ? reply.times : null;
  }

  function requestCardTags(cards) {
    const remote = remoteCatalog;
    if (!remote || remote.pending || remote.filter !== state.filter) return;
    const batch = new Map();
    for (const card of cards) {
      if (remote.tags.has(card.tagKey)) continue;
      batch.set(card.tagKey, {id:card.titleId, watch:card.watchCandidateId,
        title:card.titleId ? "" : card.title || ""});
      if (batch.size === 300) break;
    }
    if (!batch.size) return;
    remote.pending = true;
    catalogRequest({action:"query", scope:state.memberScope, groups:state.filter.groups,
      cards:[...batch.values()]}).then(reply => {
      if (remote !== remoteCatalog) return;
      remote.pending = false;
      if (remote.filter !== state.filter || !isCardRoute()) return;
      if (!reply?.ok || !Array.isArray(reply.results) || reply.results.length !== batch.size
        || reply.results.some(result => ![rules.MATCH, rules.NO_MATCH, rules.UNKNOWN].includes(result?.state)
          || !Array.isArray(result.matchedLanguages))
        || Object.keys(remote.times).some(code => reply.times?.[code] !== remote.times[code])) {
        rebuildIndexes({ knownServerTimes: serverCatalogTimes(reply) });
        return;
      }
      let index = 0;
      for (const key of batch.keys()) remote.tags.set(key, reply.results[index++]);
      scheduleApply();
    });
  }

  function applyFilter() {
    clearAppliedState();
    state.hasUnresolvedRelease = false;

    if (!state.filter.enabled || !isCardRoute()) {
      metadataChannel.request([]);
      setStatus("disabled", "");
      return;
    }

    const collection = collectCards();
    const cards = collection.cards;
    if (remoteCatalog) {
      for (const card of cards) card.tagKey = card.titleId || JSON.stringify([card.watchCandidateId,card.title]);
      requestCardTags(cards);
    }
    const recentIds = new Set();
    for (const card of cards) {
      const id = card.titleId || card.watchCandidateId;
      if (card.isRecent && id) recentIds.add(id);
    }
    const windowIds = config.isCatalogFresh(state.releaseWindow?.capturedAt) ? state.releaseWindow.ids : null;
    let matched = 0;
    let hidden = 0;
    let marked = 0;
    let unknown = 0;

    for (const card of cards) {
      const result = remoteCatalog
        ? { ...(remoteCatalog.tags.get(card.tagKey) || {state:rules.UNKNOWN, matchedLanguages:[]}) }
        : rules.evaluateTitle(card.titleId, state.filter, state.indexes, card.title, card.watchCandidateId);
      // The subtitle directory can lag the release row, including after a successful crawl.
      const id = card.titleId || card.watchCandidateId;
      const recent = card.isRecent || recentIds.has(id) || windowIds?.has(id);
      if (recent && result.state !== rules.MATCH && (!remoteCatalog || remoteCatalog.tags.has(card.tagKey))) {
        result.state = rules.UNKNOWN;
        state.hasUnresolvedRelease = true;
      }
      const display = rules.resolveCardDisplay(result.state, state.filter);
      card.root.dataset.nchCardFilterState = result.state;

      if (display.hidden) {
        card.root.classList.add("nch-card-filter-hidden");
        hidden += 1;
      } else if (display.markUnsupported) {
        card.root.classList.add("nch-card-filter-marked");
        addUnsupportedBadge(card.root);
        marked += 1;
      } else if (result.state === rules.MATCH) {
        card.root.classList.add("nch-card-filter-match");
        if (display.showLanguageBadge) {
          addBadge(card.root, result.matchedLanguages);
        }
        matched += 1;
      } else {
        card.root.classList.add("nch-card-filter-unknown");
        // An incomplete AND condition can still contain languages that were
        // positively confirmed. Show that truthful partial evidence while the
        // card itself remains visible under the fail-open policy.
        if (display.showLanguageBadge) {
          addBadge(card.root, result.matchedLanguages);
        }
        unknown += 1;
      }

    }

    const counts = { total: cards.length, matched, hidden, marked, unknown };
    if (state.loading) {
      Object.assign(state.status, counts);
    } else if (!cards.length && collection.candidateCount) {
      setLocalizedStatus("partial", "pageNoIdentity", {}, counts);
    } else if (unknown) {
      setLocalizedStatus(
        "partial",
        marked ? "filterStatusPartialMarked" : "filterStatusPartial",
        { matched, marked, unknown },
        counts,
        state.cacheMode === "cached" ? "pageCachedSuffix" : ""
      );
    } else {
      setLocalizedStatus(
        "ready",
        marked ? "filterStatusReadyMarked" : "filterStatusReady",
        { matched, marked, total: cards.length },
        counts,
        state.cacheMode === "cached" ? "pageCachedSuffix" : ""
      );
    }
    if (state.hasUnresolvedRelease && !state.loading) {
      checkCatalogAge();
    }
  }

  function observeDom() {
    if (/^\/watch\//.test(location.pathname)) return;
    observer.observe(document.body || document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "aria-label", "alt", "data-uia"],
      attributeOldValue: true
    });
  }

  function scheduleApply() {
    if (state.renderScheduled) {
      return;
    }
    state.renderScheduled = true;
    window.requestAnimationFrame(() => {
      state.renderScheduled = false;
      observer.disconnect();
      applyFilter();
      observeDom();
    });
  }

  function containsCardContentSignal(node) {
    if (node?.nodeType === 3) {
      return Boolean(node.parentElement?.matches?.(CARD_TITLE_TEXT_SELECTOR));
    }
    return node instanceof Element && (
      node.matches(CARD_CONTENT_SIGNAL_SELECTOR)
      || Boolean(node.querySelector(CARD_CONTENT_SIGNAL_SELECTOR))
      || node.hasAttribute("data-nch-card-filter-state")
    );
  }

  const observer = new MutationObserver((records) => {
    const nextRouteActive = isCardRoute();
    if (nextRouteActive !== state.routeActive) {
      state.routeActive = nextRouteActive;
      rebuildIndexes();
      return;
    }

    if (!nextRouteActive) return;

    const relevant = records.some((record) => {
      if (record.type === "attributes") {
        if (!(record.target instanceof Element)) {
          return false;
        }
        if (record.attributeName === "href") {
          return record.target.tagName === "A"
            && (
              record.target.matches(CARD_LINK_SELECTOR)
              || /(?:jbv=|\/watch\/|\/title\/)/.test(record.oldValue || "")
            );
        }
        if (record.attributeName === "aria-label") {
          return record.target.tagName === "A" && record.target.matches(CARD_LINK_SELECTOR);
        }
        if (record.attributeName === "data-uia") {
          return record.target.tagName === "A"
            && record.target.matches(CARD_LINK_SELECTOR)
            && (
              Boolean(TRUSTED_CARD_LINK_SELECTOR && record.target.matches(TRUSTED_CARD_LINK_SELECTOR))
              || /^(?:standard|progress|ranked)-card$/.test(record.oldValue || "")
            );
        }
        return record.attributeName === "alt"
          && record.target.tagName === "IMG"
          && Boolean(record.target.closest("[data-nch-card-filter-state]"));
      }
      if (record.type === "characterData") {
        return Boolean(record.target.parentElement?.matches?.(CARD_TITLE_TEXT_SELECTOR));
      }
      return (
        record.target instanceof Element
        && (
          record.target.matches(CARD_TITLE_TEXT_SELECTOR)
          // Netflix may reconcile a card after we append a badge and remove
          // that foreign child. Re-apply when a managed root's direct
          // children change so the selected language/red badge is restored.
          || record.target.hasAttribute("data-nch-card-filter-state")
        )
      ) || [...record.addedNodes, ...record.removedNodes].some(containsCardContentSignal);
    });
    if (relevant) {
      scheduleApply();
      scheduleLatestSync();
    }
  });

  function completeFailedLoad({
    indexes = {},
    errors = [],
    retryAttempt = 0,
    suppressAutomaticRetry = false,
    minimumBuiltAt = null
  } = {}) {
    state.indexes = indexes;
    state.loading = false;
    state.nextCatalogCheck = Date.now() + RELEASE_RECHECK_MS;
    state.cacheMode = "none";
    observer.disconnect();
    applyFilter();
    observeDom();

    const wasAborted = errors.some((error) => config.isAbortError(error));
    if (suppressAutomaticRetry) {
      setLocalizedStatus("error", "filterStatusError");
      return;
    }
    const delay = wasAborted ? null : config.catalogRetryDelay(retryAttempt);
    if (delay == null) {
      setLocalizedStatus("error", "filterStatusError");
      return;
    }

    setLocalizedStatus("error", "filterStatusRetrying", {
      seconds: Math.ceil(delay / 1000),
      attempt: retryAttempt + 1,
      max: config.CATALOG_RETRY_DELAYS_MS.length
    });
    state.retryTimer = window.setTimeout(() => {
      state.retryTimer = null;
      if (state.filter.enabled && isCardRoute()) {
        rebuildIndexes({ retryAttempt: retryAttempt + 1, minimumBuiltAt });
      }
    }, delay);
  }

  async function rebuildIndexes({
    force = false,
    minimumBuiltAt = null,
    minimumBuiltAtCodes = null,
    latestEvidence = null,
    retryAttempt = 0,
    skipLatestSync = false,
    latestOwnsRetry = false,
    knownServerTimes
  } = {}) {
    remoteCatalog = null;
    cancelCatalogRequests();
    window.clearTimeout(state.retryTimer);
    state.retryTimer = null;
    state.abortController?.abort();
    const abortController = new AbortController();
    state.abortController = abortController;
    const sequence = state.loadSequence + 1;
    state.loadSequence = sequence;
    state.pendingCatalogRecords.clear();
    state.loading = false;
    state.cacheMode = "none";
    scheduleApply();

    state.routeActive = isCardRoute();
    if (!state.filter.enabled || !state.routeActive) {
      state.indexes = {};
      setStatus("disabled", "");
      scheduleLatestSync();
      return statusSnapshot({ started: false });
    }

    const selected = rules.getSelectedLanguages(state.filter);
    const ready = new Set();
    const cached = new Set();
    const languageErrors = [];
    state.loading = true;
    setLocalizedStatus("loading", "pageLoadingCatalogs", { ready: 0, total: selected.length });

    const previousIndexes = state.indexes;
    state.indexes = {};
    try {
      const context = catalog.extractMemberContext(document);
      if (context.scope !== state.memberScope) {
        state.releaseWindow = null;
        state.cacheGeneration = null;
        state.memberScope = context.scope;
      } else if (!force) {
        // Keep confirmed badges visible while the selected catalogs are being refreshed.
        for (const code of selected) {
          if (previousIndexes[code]) {
            state.indexes[code] = { ...previousIndexes[code], complete: false };
          }
        }
      }
      hydrateCacheMetadata(sequence);
      // Reuse the outcome of a failed card query, including null for an unavailable
      // service. Latest and manual refreshes can load locally while the probe runs.
      const serverTimes = knownServerTimes === undefined
        ? catalogRequest({action:"query", scope:context.scope, groups:state.filter.groups, cards:[]}).then(serverCatalogTimes)
        : Promise.resolve(knownServerTimes);
      if (state.serverCatalogEnabled && knownServerTimes === undefined
        && !force && !minimumBuiltAt && !latestEvidence && !onLatestRoute()) {
        const times = await serverTimes;
        if (state.loadSequence !== sequence || !isCardRoute()) return statusSnapshot({started:false});
        if (times && selected.every(code => config.isCatalogFresh(times[code]))) {
          remoteCatalog = {filter:state.filter, tags:new Map(), times, pending:false};
          state.indexes = Object.fromEntries(selected.map(code => [code, {complete:true,builtAt:times[code]}]));
          state.loading = false;
          state.cacheMode = "cached";
          state.nextCatalogCheck = 0;
          scheduleApply();
          return statusSnapshot({catalogsReady:true});
        }
      }
      const indexes = await catalog.loadIndexes(selected, {
        context,
        force,
        minimumBuiltAt,
        minimumBuiltAtCodes,
        latestEvidence,
        signal: abortController.signal,
        onProgress: ({ code, loaded }) => {
          if (state.loadSequence === sequence) {
            setLocalizedStatus("loading", "pageLoadingLanguage", () => ({
              language: languageLabel(code, true),
              count: loaded.toLocaleString(uiI18n.UI_LANGUAGE_TAGS[state.uiLanguage])
            }));
          }
        },
        onLanguageReady: ({ code, cached: usedCache, index }) => {
          ready.add(code);
          if (usedCache) {
            cached.add(code);
          }
          if (state.loadSequence === sequence) {
            if (index) {
              state.indexes = { ...state.indexes, [code]: index };
              scheduleApply();
            }
            setLocalizedStatus("loading", "pageLoadingCatalogs", {
              ready: ready.size,
              total: selected.length
            });
          }
        },
        onLanguageError: ({ code, error, index }) => {
          ready.add(code);
          languageErrors.push(error);
          if (state.loadSequence === sequence && index) {
            state.indexes = { ...state.indexes, [code]: index };
            scheduleApply();
          }
        }
      });

      if (state.loadSequence !== sequence) {
        return statusSnapshot({ started: false });
      }

      state.indexes = mergePendingCatalogRecords(indexes);
      void serverTimes.then(times => {
        if (!times || !state.serverCatalogEnabled || state.loadSequence !== sequence
          || !state.filter.enabled || !isCardRoute()) return;
        for (const code of selected) {
          const index = state.indexes[code];
          if (index?.complete && !index.stale && config.isCatalogFresh(index.builtAt)
            && (times[code] ?? 0) < index.builtAt) {
            void catalogRequest({action:"store", scope:context.scope, code, builtAt:index.builtAt,
              ids:Array.from(index.ids), titles:Array.from(index.titles || [])});
          }
        }
      });
      state.loading = false;
      state.nextCatalogCheck = 0;
      state.cacheMode = selected.length > 0 && cached.size === selected.length
        ? "cached"
        : "updated";
      if (languageErrors.length) {
        completeFailedLoad({
          indexes,
          errors: languageErrors,
          retryAttempt,
          minimumBuiltAt,
          suppressAutomaticRetry: latestOwnsRetry
        });
        return statusSnapshot({ catalogsReady: false });
      }
      scheduleApply();
      const persistedCodes = selected.filter((code) => (
        indexes[code]?.complete === true
        && indexes[code]?.uncached !== true
      ));
      return statusSnapshot({
        catalogsReady: true,
        catalogsPersisted: persistedCodes.length === selected.length,
        persistedCodes
      });
    } catch (error) {
      if (state.loadSequence === sequence) {
        completeFailedLoad({
          indexes: mergePendingCatalogRecords(state.indexes),
          errors: [error],
          retryAttempt,
          minimumBuiltAt,
          suppressAutomaticRetry: latestOwnsRetry
        });
      }
      return statusSnapshot({ catalogsReady: false });
    } finally {
      if (!skipLatestSync && state.loadSequence === sequence) {
        scheduleLatestSync();
      }
    }
  }

  function onLatestRoute() {
    return state.latestRefreshEnabled && /^\/latest(?:\/|$)/.test(location.pathname);
  }

  function verifiedLanguages(snapshot) {
    return new Set(Array.isArray(snapshot?.verifiedLanguages)
      ? snapshot.verifiedLanguages.filter((code) => config.LANGUAGES[code])
      : []);
  }

  function selectedLanguageSignature(codes, snapshot) {
    return `${snapshot.hash}:${snapshot.ids.join(",")}:${Array.from(codes).sort().join(",")}`;
  }

  function filterLanguageSignature(filter) {
    return rules.getSelectedLanguages(filter).slice().sort().join(",");
  }

  function invalidateLatestSync() {
    state.latestSyncSequence += 1;
    state.latestProcessedHash = null;
    state.latestAbortController?.abort();
    state.latestAbortController = null;
    state.latestSyncRerunRequested = false;
    state.latestSyncRerunDelay = null;
    state.latestBackoffUntil = 0;
    state.latestCatalogRetryAttempt = 0;
    state.latestCatalogBarrier = null;
    window.clearTimeout(state.latestSyncTimer);
    state.latestSyncTimer = null;
    state.latestSyncTimerDueAt = null;
  }

  function rememberReleases(snapshot) {
    if (!state.latestRefreshEnabled || !snapshot || snapshot.scope !== state.memberScope
      || snapshot.generation !== state.cacheGeneration || !config.isCatalogFresh(snapshot.capturedAt)
      || snapshot.capturedAt < (state.releaseWindow?.capturedAt || 0)) {
      return;
    }
    state.releaseWindow = { capturedAt: snapshot.capturedAt, ids: new Set(snapshot.ids) };
    scheduleApply();
  }

  function checkCatalogAge() {
    if (document.hidden || !state.filter.enabled || !isCardRoute()
      || state.loading || state.latestSyncInProgress || state.retryTimer
      || state.localCacheRefreshActive || state.cacheRebuildTimer || state.storageRebuildTimer) {
      return;
    }
    const now = Date.now();
    if (onLatestRoute() && state.latestProcessedHash
      && now - (state.releaseWindow?.capturedAt || 0) >= RELEASE_RECHECK_MS) {
      invalidateLatestSync();
      scheduleLatestSync();
    }
    if (now < state.nextCatalogCheck) {
      return;
    }
    const minimum = state.latestRefreshEnabled && state.hasUnresolvedRelease ? now - RELEASE_RECHECK_MS + 1 : null;
    const due = rules.getSelectedLanguages(state.filter).some(code => {
      const index = state.indexes[code];
      return !index?.complete || !config.isCatalogFresh(index.builtAt, now)
        || (minimum !== null && index.builtAt < minimum);
    });
    if (due) {
      rebuildIndexes({ minimumBuiltAt: minimum });
    }
  }

  function scheduleLatestSync(delay = 700) {
    if (
      !onLatestRoute()
      || state.latestProcessedHash
    ) {
      return;
    }
    const requestedDelay = Math.max(0, Number(delay) || 0);
    const backoffDelay = Math.max(0, Number(state.latestBackoffUntil) - Date.now());
    const effectiveDelay = Math.max(requestedDelay, backoffDelay);
    if (state.latestSyncInProgress) {
      state.latestSyncRerunRequested = true;
      state.latestSyncRerunDelay = state.latestSyncRerunDelay === null
        ? effectiveDelay
        : Math.min(Number(state.latestSyncRerunDelay), effectiveDelay);
      return;
    }
    if (state.latestSyncTimer) {
      const requestedDueAt = Date.now() + effectiveDelay;
      if (Number(state.latestSyncTimerDueAt) <= requestedDueAt) {
        return;
      }
      window.clearTimeout(state.latestSyncTimer);
      state.latestSyncTimer = null;
      state.latestSyncTimerDueAt = null;
    }
    state.latestSyncTimerDueAt = Date.now() + effectiveDelay;
    state.latestSyncTimer = window.setTimeout(() => {
      state.latestSyncTimer = null;
      state.latestSyncTimerDueAt = null;
      syncLatestSnapshot().catch(() => undefined);
    }, effectiveDelay);
  }

  function scheduleLatestRetry(delay = LATEST_RETRY_DELAY_MS) {
    const retryDelay = Math.max(0, Number(delay) || 0);
    state.latestBackoffUntil = Date.now() + retryDelay;
    if (state.latestSyncInProgress) {
      // A real request/protocol failure owns the retry delay. Ordinary DOM
      // mutations must not turn this into a rapid retry loop.
      state.latestSyncRerunRequested = true;
      state.latestSyncRerunDelay = retryDelay;
      return;
    }
    scheduleLatestSync(retryDelay);
  }

  async function syncLatestSnapshot() {
    if (state.latestSyncInProgress) {
      state.latestSyncRerunRequested = true;
      state.latestSyncRerunDelay = state.latestSyncRerunDelay === null
        ? 700
        : Math.min(Number(state.latestSyncRerunDelay), 700);
      return;
    }
    if (state.loading || !onLatestRoute()) {
      return;
    }

    const sequence = state.latestSyncSequence + 1;
    state.latestSyncSequence = sequence;
    state.latestSyncInProgress = true;
    const latestAbortController = new AbortController();
    state.latestAbortController = latestAbortController;
    const latestTimeoutTimer = window.setTimeout(() => {
      latestAbortController.abort();
    }, LATEST_REQUEST_TIMEOUT_MS);
    try {
      const context = catalog.extractMemberContext(document);
      const stored = await chrome.runtime.sendMessage({
        type: "NCH_GET_LATEST_SNAPSHOT",
        scope: context.scope
      });
      if (
        !stored?.ok
        || !Number.isInteger(stored.generation)
      ) {
        throw new Error("Latest snapshot store is unavailable");
      }
      if (
        sequence !== state.latestSyncSequence
        || !onLatestRoute()
      ) {
        return;
      }

      const snapshot = await latestCatalog.fetchSnapshot(document, {
        generation: stored.generation,
        // The inline bootstrap is current on a hard load but can become stale
        // after leaving and re-entering /latest within Netflix's SPA. This
        // tiny summary request guarantees that every route visit uses the
        // current complete list length before requesting its IDs.
        requireFreshSummary: true,
        signal: latestAbortController.signal
      });
      if (
        sequence !== state.latestSyncSequence
        || !onLatestRoute()
        || snapshot.scope !== context.scope
      ) {
        return;
      }
      state.latestBackoffUntil = 0;
      if (state.memberScope === context.scope) {
        state.cacheGeneration = stored.generation;
        rememberReleases(snapshot);
      }

      const selected = state.filter.enabled
        ? rules.getSelectedLanguages(state.filter)
        : [];
      const current = stored.snapshot;
      const sameSet = latestCatalog.sameSnapshotSet(current, snapshot);
      const currentVerified = verifiedLanguages(current);
      const missingLanguages = selected.filter((code) => !currentVerified.has(code));
      const signature = selectedLanguageSignature(selected, snapshot);
      if (
        sameSet
        && missingLanguages.length === 0
      ) {
        if (!config.isCatalogFresh(current.capturedAt)
          || snapshot.capturedAt - current.capturedAt >= RELEASE_RECHECK_MS) {
          const commit = await chrome.runtime.sendMessage({
            type: "NCH_COMMIT_LATEST_SNAPSHOT", scope: context.scope, generation: stored.generation,
            expectedSnapshot: current, snapshot: { ...current, capturedAt: snapshot.capturedAt }
          });
          if (sequence !== state.latestSyncSequence) return;
          if (!commit?.ok) {
            scheduleLatestRetry();
            return;
          }
        }
        state.latestProcessedHash = signature;
        return;
      }
      if (state.latestProcessedHash === signature && sameSet) {
        return;
      }

      const difference = current
        ? latestCatalog.diffSnapshots(current, snapshot)
        : { added: snapshot.ids.slice(), removed: [], changed: true };
      const transitionEvidence = sameSet
        && latestCatalog.validTransitionEvidence(current?.epochEvidence, snapshot)
        ? current.epochEvidence
        : latestCatalog.transitionEvidence(current, snapshot);
      if (!state.filter.enabled) {
        const passiveSnapshot = {
          ...snapshot,
          epochEvidence: transitionEvidence,
          verifiedLanguages: current && difference.added.length === 0
            ? Array.from(currentVerified).sort()
            : []
        };
        const passiveCommit = await chrome.runtime.sendMessage({
          type: "NCH_COMMIT_LATEST_SNAPSHOT",
          scope: context.scope,
          generation: stored.generation,
          expectedSnapshot: current,
          snapshot: passiveSnapshot
        });
        if (sequence !== state.latestSyncSequence || !onLatestRoute()) {
          return;
        }
        const passiveCommittedOrWonRace = passiveCommit?.ok === true
          || (
            passiveCommit?.conflict === true
            && latestCatalog.sameSnapshotSet(passiveCommit.snapshot, snapshot)
            && passiveCommit.snapshot?.epochEvidence === transitionEvidence
          );
        if (passiveCommittedOrWonRace) {
          state.latestProcessedHash = signature;
        } else {
          scheduleLatestRetry();
        }
        return;
      }
      if (
        !sameSet
        && current
        && difference.added.length === 0
        && missingLanguages.length === 0
      ) {
        // A title leaving Netflix's rolling New Releases window is not a
        // deletion signal. Advance only the small Latest checkpoint and keep
        // every language-cache entry untouched.
        const reducedSnapshot = {
          ...snapshot,
          epochEvidence: transitionEvidence,
          verifiedLanguages: Array.from(currentVerified).sort()
        };
        const reducedCommit = await chrome.runtime.sendMessage({
          type: "NCH_COMMIT_LATEST_SNAPSHOT",
          scope: context.scope,
          generation: stored.generation,
          expectedSnapshot: current,
          snapshot: reducedSnapshot
        });
        if (sequence !== state.latestSyncSequence || !onLatestRoute()) {
          return;
        }
        if (reducedCommit?.ok) {
          state.latestProcessedHash = signature;
        } else {
          scheduleLatestRetry();
        }
        return;
      }

      const sameBarrier = state.latestCatalogBarrier?.hash === snapshot.hash
        && state.latestCatalogBarrier?.evidence === transitionEvidence;
      if (!sameBarrier) {
        state.latestCatalogRetryAttempt = 0;
      }
      const barrier = sameBarrier
        ? state.latestCatalogBarrier
        : {
          hash: snapshot.hash,
          capturedAt: snapshot.capturedAt,
          evidence: transitionEvidence
        };
      state.latestCatalogBarrier = barrier;
      const refreshCodes = current && difference.added.length === 0
        ? missingLanguages
        : selected;
      const refreshResult = await rebuildIndexes({
        minimumBuiltAt: barrier.capturedAt,
        minimumBuiltAtCodes: refreshCodes,
        latestEvidence: barrier.evidence,
        skipLatestSync: true,
        latestOwnsRetry: true
      });
      if (
        sequence !== state.latestSyncSequence
        || !onLatestRoute()
      ) {
        return;
      }
      if (refreshResult?.catalogsReady !== true) {
        state.latestSyncRerunRequested = false;
        state.latestSyncRerunDelay = null;
        const retryAttempt = state.latestCatalogRetryAttempt;
        const retryDelay = config.catalogRetryDelay(retryAttempt);
        if (retryDelay == null) {
          // Fail open for the remainder of this route visit. Re-entering
          // /latest resets the bounded retry budget and tries again.
          state.latestProcessedHash = signature;
          state.latestCatalogBarrier = null;
          scheduleApply();
          return;
        }
        state.latestCatalogRetryAttempt = retryAttempt + 1;
        setLocalizedStatus("error", "filterStatusRetrying", {
          seconds: Math.ceil(retryDelay / 1000),
          attempt: retryAttempt + 1,
          max: config.CATALOG_RETRY_DELAYS_MS.length
        });
        scheduleLatestRetry(retryDelay);
        return;
      }
      state.latestCatalogRetryAttempt = 0;

      const canCarryForwardVerified = sameSet
        || (Boolean(current) && difference.added.length === 0);
      const persistedCodes = Array.isArray(refreshResult.persistedCodes)
        ? refreshResult.persistedCodes
        : [];
      const nextVerified = canCarryForwardVerified
        ? Array.from(new Set([...currentVerified, ...persistedCodes])).sort()
        : persistedCodes.slice().sort();
      const committedSnapshot = {
        ...snapshot,
        epochEvidence: barrier.evidence,
        verifiedLanguages: nextVerified
      };
      const commit = await chrome.runtime.sendMessage({
        type: "NCH_COMMIT_LATEST_SNAPSHOT",
        scope: context.scope,
        generation: stored.generation,
        expectedSnapshot: current,
        catalogEvidence: barrier.evidence,
        snapshot: committedSnapshot
      });
      if (sequence !== state.latestSyncSequence || !onLatestRoute()) {
        return;
      }
      const committedOrWonRace = commit?.ok === true
        || (
          commit?.conflict === true
          && latestCatalog.sameSnapshotSet(commit.snapshot, snapshot)
          && commit.snapshot?.epochEvidence === barrier.evidence
          && nextVerified.every((code) => verifiedLanguages(commit.snapshot).has(code))
        );
      if (!committedOrWonRace) {
        if (refreshResult.catalogsPersisted === true) {
          // The language data is already durable. Retrying the small snapshot
          // commit reuses it through the fixed B barrier instead of fetching
          // the language catalogs again.
          scheduleLatestRetry();
          return;
        }
        // A complete uncached result is authoritative for this page, but it
        // is deliberately not checkpointed as verified. Stop retrying this
        // visit; the next /latest entry can try persistence again.
      }
      state.latestCatalogBarrier = null;
      state.latestProcessedHash = signature;
      scheduleApply();
    } catch {
      if (sequence === state.latestSyncSequence && onLatestRoute()) {
        scheduleLatestRetry();
      }
    } finally {
      window.clearTimeout(latestTimeoutTimer);
      if (state.latestAbortController === latestAbortController) {
        state.latestAbortController = null;
      }
      state.latestSyncInProgress = false;
      const rerunRequested = state.latestSyncRerunRequested;
      const rerunDelay = Number(state.latestSyncRerunDelay || 700);
      state.latestSyncRerunRequested = false;
      state.latestSyncRerunDelay = null;
      if (
        rerunRequested
        && !state.latestProcessedHash
        && onLatestRoute()
      ) {
        scheduleLatestSync(rerunDelay);
      }
    }
  }

  function rememberStoredReleases(snapshot) {
    if (latestCatalog.validSnapshot(snapshot, state.memberScope, state.cacheGeneration)
      && latestCatalog.validTransitionEvidence(snapshot.epochEvidence, snapshot)) {
      rememberReleases(snapshot);
    }
  }

  async function hydrateCacheMetadata(sequence) {
    const scope = state.memberScope;
    if (!scope) return;
    try {
      const withReleases = state.latestRefreshEnabled;
      if (!withReleases && state.cacheGeneration !== null) return;
      // Cross-tab updates still need the local cache generation when release
      // checks are disabled. Do not fetch a release snapshot in that mode.
      const stored = await chrome.runtime.sendMessage(withReleases
        ? { type: "NCH_GET_LATEST_SNAPSHOT", scope }
        : { type: "NCH_GET_CATALOG_CACHE_META" });
      const generation = withReleases ? stored?.generation : stored?.meta?.generation;
      if (sequence !== state.loadSequence || scope !== state.memberScope || !stored?.ok
        || !Number.isInteger(generation) || generation < 0
        || (state.cacheGeneration !== null && state.cacheGeneration !== generation)) {
        return;
      }
      state.cacheGeneration = generation;
      if (withReleases) rememberStoredReleases(stored.snapshot);
    } catch {
      // Browsing and the selected subtitle directories work without a Latest snapshot.
    }
  }

  function handleCacheGenerationChange(change) {
    const meta = change.newValue;
    const generation = meta?.version === 2 && Number.isInteger(meta.generation) && meta.generation >= 0
      ? meta.generation : null;
    const initialized = change.oldValue?.generation == null && generation === 0
      && (state.cacheGeneration === null || state.cacheGeneration === 0);
    if (state.cacheGeneration !== generation) {
      state.releaseWindow = null;
      state.cacheGeneration = generation;
    }
    if (initialized || (generation !== null && generation === state.selfRefreshGeneration)) return;

    invalidateLatestSync();
    state.loadSequence++;
    remoteCatalog = null;
    cancelCatalogRequests();
    state.pendingCatalogRecords.clear();
    state.abortController?.abort();
    state.indexes = {};
    state.loading = false;
    state.nextCatalogCheck = 0;
    window.clearTimeout(state.retryTimer);
    state.retryTimer = null;
    scheduleApply();
    window.clearTimeout(state.cacheRebuildTimer);
    state.cacheRebuildTimer = null;
    if (!state.localCacheRefreshActive) {
      state.cacheRebuildTimer = window.setTimeout(() => {
        state.cacheRebuildTimer = null;
        rebuildIndexes();
      }, 150);
    }
  }

  function mergePendingCatalogRecords(indexes) {
    for (const [code, record] of state.pendingCatalogRecords) {
      const current = indexes[code];
      const builtAt = current?.builtAt || 0;
      if (record.builtAt > builtAt || (record.builtAt === builtAt
        && (!current.complete || (record.titlesComplete && !current.titlesComplete)))) {
        indexes[code] = catalog.cacheRecordToIndex(record);
      }
    }
    state.pendingCatalogRecords.clear();
    return indexes;
  }

  function adoptStoredCatalogs(changes) {
    const scope = state.memberScope;
    const generation = state.cacheGeneration;
    if (!scope || generation === null || !state.filter.enabled || !isCardRoute()) return;
    const latestStore = changes[config.LATEST_SNAPSHOTS_KEY]?.newValue;
    if (state.latestRefreshEnabled && latestStore?.version === 1) {
      rememberStoredReleases(latestStore.entries?.[scope]);
    }

    if (state.localCacheRefreshActive) return;
    const now = Date.now();
    for (const code of rules.getSelectedLanguages(state.filter)) {
      const key = catalog.cacheRecordStorageKey(scope, code, generation);
      const record = changes[key]?.newValue;
      if (record && record.builtAt >= (state.indexes[code]?.builtAt || 0)
        && config.isCatalogFresh(record.builtAt, now)
        && catalog.validCacheRecord(record, code, scope, now, generation)) {
        if (state.loading) {
          // Another tab may refresh a language already loaded while we wait for the rest.
          if (record.builtAt >= (state.pendingCatalogRecords.get(code)?.builtAt || 0)) {
            state.pendingCatalogRecords.set(code, record);
          }
        } else {
          if (remoteCatalog) {
            rebuildIndexes({ knownServerTimes: remoteCatalog.times });
            return;
          }
          state.indexes = { ...state.indexes, [code]: catalog.cacheRecordToIndex(record) };
          scheduleApply();
        }
      }
    }
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local") {
      if (changes[config.CATALOG_CACHE_KEY]) {
        handleCacheGenerationChange(changes[config.CATALOG_CACHE_KEY]);
      }
      adoptStoredCatalogs(changes);
      return;
    }

    if (areaName !== "sync") {
      return;
    }
    if (changes.uiLanguage) {
      applyUiLanguage(changes.uiLanguage.newValue);
    }
    let featureChanged = false;
    for (const key of ["serverCatalogEnabled", "latestRefreshEnabled"]) {
      if (!changes[key]) continue;
      const enabled = changes[key].newValue !== false;
      if (state[key] !== enabled) {
        state[key] = enabled;
        featureChanged = true;
      }
    }
    if (!featureChanged && !changes.cardFilter) return;
    const previousFilter = state.filter;
    const nextFilter = changes.cardFilter ? rules.normalizeFilter(changes.cardFilter.newValue) : state.filter;
    if (changes.cardFilter && JSON.stringify(nextFilter) === state.suppressFilterSignature) {
      state.suppressFilterSignature = null;
      if (!featureChanged) return;
    }
    state.filter = nextFilter;
    if (
      featureChanged || previousFilter.enabled !== nextFilter.enabled
      || filterLanguageSignature(previousFilter) !== filterLanguageSignature(nextFilter)
    ) {
      invalidateLatestSync();
    }
    window.clearTimeout(state.storageRebuildTimer);
    if (featureChanged) {
      // Invalidate outstanding work immediately, including a pending server probe.
      state.storageRebuildTimer = null;
      if (!state.latestRefreshEnabled) {
        state.releaseWindow = null;
        state.hasUnresolvedRelease = false;
      }
      rebuildIndexes();
      return;
    }
    state.storageRebuildTimer = window.setTimeout(() => {
      state.storageRebuildTimer = null;
      rebuildIndexes();
    }, 100);
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "NCH_GET_CARD_FILTER_STATUS") {
      sendResponse(statusSnapshot());
      return;
    }

    if (message?.type === "NCH_APPLY_CARD_FILTER") {
      window.clearTimeout(state.storageRebuildTimer);
      state.storageRebuildTimer = null;
      chrome.storage.sync.get({ cardFilter: rules.DEFAULT_CARD_FILTER }).then(({ cardFilter }) => {
        window.clearTimeout(state.storageRebuildTimer);
        state.storageRebuildTimer = null;
        const nextFilter = rules.normalizeFilter(cardFilter);
        if (
          state.filter.enabled !== nextFilter.enabled
          || filterLanguageSignature(state.filter) !== filterLanguageSignature(nextFilter)
        ) {
          invalidateLatestSync();
        }
        state.filter = nextFilter;
        const suppressedSignature = JSON.stringify(state.filter);
        state.suppressFilterSignature = suppressedSignature;
        window.setTimeout(() => {
          if (state.suppressFilterSignature === suppressedSignature) {
            state.suppressFilterSignature = null;
          }
        }, 1000);
        const started = isCardRoute() && state.filter.enabled;
        rebuildIndexes();
        sendResponse(statusSnapshot({ started }));
      });
      return true;
    }

    if (message?.type === "NCH_REFRESH_CARD_FILTER") {
      window.clearTimeout(state.storageRebuildTimer);
      state.storageRebuildTimer = null;
      chrome.storage.sync.get({ cardFilter: rules.DEFAULT_CARD_FILTER })
        .then(async ({ cardFilter }) => {
          window.clearTimeout(state.storageRebuildTimer);
          state.storageRebuildTimer = null;
          state.filter = rules.normalizeFilter(cardFilter);
          invalidateLatestSync();
          const suppressedSignature = JSON.stringify(state.filter);
          state.suppressFilterSignature = suppressedSignature;
          window.setTimeout(() => {
            if (state.suppressFilterSignature === suppressedSignature) {
              state.suppressFilterSignature = null;
            }
          }, 1000);
          state.localCacheRefreshActive = true;
          let refreshedGeneration;
          try {
            refreshedGeneration = await catalog.clearCache();
          } finally {
            state.localCacheRefreshActive = false;
          }
          state.selfRefreshGeneration = refreshedGeneration;
          window.setTimeout(() => {
            if (state.selfRefreshGeneration === refreshedGeneration) {
              state.selfRefreshGeneration = null;
            }
          }, 2000);
          window.clearTimeout(state.storageRebuildTimer);
          state.storageRebuildTimer = null;
          window.clearTimeout(state.cacheRebuildTimer);
          state.cacheRebuildTimer = null;
          const started = isCardRoute() && state.filter.enabled;
          rebuildIndexes({ force: true });
          sendResponse(statusSnapshot({ started }));
        })
        .catch((error) => sendResponse({
          ...statusSnapshot({ started: false }),
          phase: "error",
          text: t("refreshFailed")
        }));
      return true;
    }
  });

  window.setInterval(() => {
    if (location.href === state.previousHref) {
      return;
    }
    const previousPathname = state.previousPathname;
    const pathnameChanged = previousPathname !== location.pathname;
    state.previousHref = location.href;
    state.previousPathname = location.pathname;
    if (pathnameChanged) {
      invalidateLatestSync();
    }
    const nextRouteActive = isCardRoute();
    if (nextRouteActive !== state.routeActive) {
      state.routeActive = nextRouteActive;
      rebuildIndexes();
    } else if (pathnameChanged && nextRouteActive) {
      rebuildIndexes();
    } else if (nextRouteActive && state.status.phase === "error") {
      rebuildIndexes();
    } else {
      scheduleApply();
    }
    scheduleLatestSync();
  }, 700);

  window.addEventListener("focus", checkCatalogAge);
  window.addEventListener("pagehide", cancelCatalogRequests);
  document.addEventListener("visibilitychange", checkCatalogAge);
  window.setInterval(checkCatalogAge, 60_000);

  metadataChannel.subscribe((map) => {
    state.videoIdMap = map;
    scheduleApply();
    scheduleLatestSync();
  });
  observeDom();
  const initialUiLanguageRevision = uiLanguageController.revision;
  chrome.storage.sync.get({
    cardFilter: rules.DEFAULT_CARD_FILTER,
    uiLanguage: uiI18n.DEFAULT_UI_LANGUAGE,
    serverCatalogEnabled: config.DEFAULT_SETTINGS.serverCatalogEnabled,
    latestRefreshEnabled: config.DEFAULT_SETTINGS.latestRefreshEnabled
  }).then(({ cardFilter, uiLanguage, serverCatalogEnabled, latestRefreshEnabled }) => {
    state.serverCatalogEnabled ??= serverCatalogEnabled !== false;
    state.latestRefreshEnabled ??= latestRefreshEnabled !== false;
    uiLanguageController.hydrate(uiLanguage, initialUiLanguageRevision);
    const nextFilter = rules.normalizeFilter(cardFilter);
    if (
      state.filter.enabled !== nextFilter.enabled
      || filterLanguageSignature(state.filter) !== filterLanguageSignature(nextFilter)
    ) {
      invalidateLatestSync();
    }
    state.filter = nextFilter;
    rebuildIndexes();
  });
})();
