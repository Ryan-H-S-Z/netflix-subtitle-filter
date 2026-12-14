(function startPopup() {
  "use strict";

  const config = globalThis.NetflixSubtitleConfig;
  const uiI18n = globalThis.NetflixSubtitleUiI18n;
  const rules = globalThis.NetflixSubtitleFilterRules;
  const catalog = globalThis.NetflixSubtitleCatalog;
  const filterEnabledInput = document.getElementById("filter-enabled");
  const settingsFilterInput = document.getElementById("settings-filter-enabled");
  const featureInputs = Array.from(document.querySelectorAll("[data-feature]"));
  const features = { ...config.DEFAULT_SETTINGS };
  const hideUnsupportedInput = document.getElementById("hide-unsupported");
  const groupsContainer = document.getElementById("filter-groups");
  const addGroupButton = document.getElementById("add-group");
  const applyFilterButton = document.getElementById("apply-filter");
  const refreshFilterButton = document.getElementById("refresh-filter");
  const presets = [
    ["preset-chinese", "presetChinese", [["zh-hant", "zh-hans"]]],
    ["preset-chinese-english", "presetChineseEnglish", [["zh-hant", "zh-hans"], ["en"]]],
    ["preset-chinese-thai", "presetChineseThai", [["zh-hant", "zh-hans"], ["th"]]],
    ["preset-simplified-english", "presetSimplifiedEnglish", [["zh-hans"], ["en"]]],
    ["preset-traditional-english", "presetTraditionalEnglish", [["zh-hant"], ["en"]]]
  ];
  const presetButtons = presets.map(([id]) => document.getElementById(id));
  const markUnsupported = document.getElementById("mark-unsupported");
  const openPlayerPanelButton = document.getElementById("open-player-panel");
  const openQualityPanelButton = document.getElementById("open-quality-panel");
  const openOfficialCatalogButton = document.getElementById("open-official-catalog");
  const filterStateLabel = document.getElementById("filter-state-label");
  const status = document.getElementById("status");
  const uiLanguageSelect = document.getElementById("ui-language");
  const translationKeyInput = document.getElementById("translation-key");
  const translationKeyStatus = document.getElementById("translation-key-status");
  const saveKeyButton = document.getElementById("save-translation-key");
  const clearKeyButton = document.getElementById("clear-translation-key");
  const translationSource = document.getElementById("translation-source");
  const translationTarget = document.getElementById("translation-target");
  const sourceLabel = document.getElementById("translation-source-label");
  const variantLabel = document.getElementById("track-variant-label");
  const stopTranslation = document.getElementById("translation-stop");
  const translationAction = document.getElementById("translation-action");
  const translationRunStatus = document.getElementById("translation-run-status");
  const translationKeyName = "openaiTranslationKey";
  const preferredLanguageInputs = Array.from(document.querySelectorAll('input[name="preferred-language"]'));
  const languageList = Object.values(config.LANGUAGES);
  let uiLanguage = uiI18n.DEFAULT_UI_LANGUAGE;
  let preferredLanguage = config.DEFAULT_SETTINGS.preferredLanguage;
  let filterDraft = rules.normalizeFilter(rules.DEFAULT_CARD_FILTER);
  let initialized = false;
  let filterDraftDirty = false;
  let filterDraftRevision = 0;
  let busyOperation = null;
  let nextBusyOperationId = 0;
  let playbackTab = null;
  let translationState = null;
  let translationActionPending = false;
  let translationReadRevision = 0;
  let translationPoll = null;
  let tracksInPicker = new Map();
  let pickerSignature = "";
  let subtitleDraftChanged = false;
  let translationMessage = "statusSettingsLoading";

  let view = "player";
  let settingsReturnView = "player";
  let featureReturnView = "settings";
  let navigated = false;
  let savedFilter = rules.normalizeFilter(rules.DEFAULT_CARD_FILTER);

  function showView(next, userAction = true) {
    if (userAction) navigated = true;
    if (next === "features") featureReturnView = view;
    if (next === "settings" && view !== "settings" && view !== "features") settingsReturnView = view;
    if ((view === "custom" || (view === "settings" && settingsReturnView === "custom")) && ["library", "player", "style"].includes(next) && filterDraftDirty) {
      filterDraft = rules.normalizeFilter(savedFilter);
      filterEnabledInput.checked = filterDraft.enabled;
      filterDraftDirty = false;
      renderGroups();
      updateFilterStateLabel();
    }
    view = next;
    for (const tab of document.querySelectorAll(".view-tabs button")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.view === next || (tab.dataset.view === "library" && next === "custom")));
    }
    for (const name of ["library", "player", "style", "custom", "settings", "features"]) {
      document.getElementById(name + "-view").hidden = name !== next;
    }
    status.hidden = true;
    if (next === "library") readFilterStatus();
    if (next !== "player") clearTimeout(translationPoll);
    else if (userAction && initialized) void inspectPlayer(false);
    document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
    if (userAction) document.querySelector?.("#" + next + "-view h1")?.focus();
  }

  for (const button of document.querySelectorAll("[data-view]")) {
    button.addEventListener("click", () => {
      showView(view === "features" ? featureReturnView : button.dataset.view);
    });
  }
  document.getElementById("settings-button").addEventListener("click", () =>
    showView(view === "settings" ? settingsReturnView : "settings"));
  document.getElementById("settings-back").addEventListener("click", () => showView(settingsReturnView));

  function t(key, values) {
    return uiI18n.t(uiLanguage, key, values);
  }

  function languageLabel(code, short = false) {
    return uiI18n.languageName(uiLanguage, code, { short });
  }

  function setKeyStatus(messageKey) {
    translationKeyStatus.dataset.i18n = messageKey;
    translationKeyStatus.textContent = t(messageKey);
  }

  function lockKeyControls(locked) {
    translationKeyInput.disabled = locked;
    saveKeyButton.disabled = locked;
    clearKeyButton.disabled = locked;
  }

  async function hasCredential(name) {
    const session = chrome.storage.session;
    if (typeof session.getKeys === "function") return (await session.getKeys()).includes(name);
    // Older Chrome versions only support get(). The stored value stays in the trusted popup.
    return Boolean((await session.get(name))[name]);
  }

  async function showStoredKeyStatus() {
    try {
      const hasTranslationKey = await hasCredential(translationKeyName);
      clearKeyButton.hidden = !hasTranslationKey;
      setKeyStatus(hasTranslationKey ? "translationKeySaved" : "translationKeyEmpty");
    } catch {
      clearKeyButton.hidden = false;
      setKeyStatus("translationKeyStorageError");
    } finally {
      lockKeyControls(false);
      renderTranslationState();
    }
  }

  document.getElementById("translation-key-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (saveKeyButton.disabled) return;
    const key = translationKeyInput.value.trim();
    if (!key || /\s/.test(key)) {
      setKeyStatus("translationKeyInvalid");
      translationKeyInput.focus();
      return;
    }
    lockKeyControls(true);
    try {
      // Request optional host access while the user's submit gesture is active.
      const allowed = await chrome.permissions.request({ origins: ["https://api.openai.com/*"] })
        .catch(() => false);
      if (!allowed) {
        setKeyStatus("translationPermissionDenied");
        return;
      }
      await chrome.storage.session.set({ [translationKeyName]: key });
      if (translationMessage === "translationNeedKey") translationMessage = "";
      translationKeyInput.value = "";
      clearKeyButton.hidden = false;
      setKeyStatus("translationKeySaved");
    } catch {
      setKeyStatus("translationKeyStorageError");
    } finally {
      lockKeyControls(false);
      renderTranslationState();
    }
  });

  clearKeyButton.addEventListener("click", async () => {
    if (clearKeyButton.disabled) return;
    lockKeyControls(true);
    try {
      await chrome.storage.session.remove(translationKeyName);
      translationKeyInput.value = "";
      clearKeyButton.hidden = true;
      setKeyStatus("translationKeyCleared");
    } catch {
      setKeyStatus("translationKeyStorageError");
    } finally {
      lockKeyControls(false);
      renderTranslationState();
    }
  });

  function applyStaticTranslations() {
    document.documentElement.lang = uiI18n.UI_LANGUAGE_TAGS[uiLanguage];
    for (const element of document.querySelectorAll("[data-i18n]")) {
      element.textContent = t(element.dataset.i18n);
    }
    for (const element of document.querySelectorAll("[data-i18n-aria-label]")) {
      element.setAttribute("aria-label", t(element.dataset.i18nAriaLabel));
    }
    updateFeatureCount();
    renderPair();
    if (initialized) renderStyle();
    if (pickerSignature) setSubtitleChoices(subtitleChoice());
    renderTranslationState();
  }

  function localizedFilterStatus(filterStatus) {
    if (!filterStatus) {
      return null;
    }
    if (filterStatus.phase === "error") {
      return t("filterStatusError");
    }
    if (filterStatus.phase === "loading") {
      return t("filterStatusLoading");
    }
    if (filterStatus.phase === "partial") {
      if (Number(filterStatus.marked || 0) > 0) {
        return t("filterStatusPartialMarked", {
          matched: Number(filterStatus.matched || 0),
          marked: Number(filterStatus.marked || 0),
          unknown: Number(filterStatus.unknown || 0)
        });
      }
      return t("filterStatusPartial", {
        matched: Number(filterStatus.matched || 0),
        unknown: Number(filterStatus.unknown || 0)
      });
    }
    if (filterStatus.phase === "ready") {
      if (Number(filterStatus.marked || 0) > 0) {
        return t("filterStatusReadyMarked", {
          matched: Number(filterStatus.matched || 0),
          marked: Number(filterStatus.marked || 0)
        });
      }
      return t("filterStatusReady", {
        matched: Number(filterStatus.matched || 0),
        total: Number(filterStatus.total || 0)
      });
    }
    return null;
  }

  function setStatus(message, isError = false) {
    status.hidden = false;
    status.textContent = message;
    status.style.color = isError ? "#ff9ca2" : "#b9e8c9";
    status.style.background = isError ? "rgba(229, 9, 20, .1)" : "rgba(70, 199, 120, .1)";
    status.style.borderColor = isError ? "rgba(229, 9, 20, .3)" : "rgba(70, 199, 120, .23)";
  }

  function updateFeatureCount() {
    const count = featureInputs.filter(input => features[input.dataset.feature]).length + Number(savedFilter.enabled);
    document.getElementById("feature-count").textContent = t("featureCount", { count, total: featureInputs.length + 1 });
  }

  function featureNotice(view, key) {
    const button = document.getElementById(view + "-disabled");
    button.hidden = !key;
    if (key) document.getElementById(view + "-disabled-label").textContent = t("featureOff", { name: t(key) });
  }

  function updateFilterStateLabel() {
    settingsFilterInput.checked = savedFilter.enabled;
    updateFeatureCount();
    filterStateLabel.textContent = filterDraftDirty
      ? t("statePending")
      : (filterEnabledInput.checked ? t("stateOn") : t("stateOff"));
  }

  function markFilterDraftChanged() {
    filterDraftDirty = true;
    filterDraftRevision += 1;
    updateFilterStateLabel();
    syncControlStates();
    setStatus(t("draftChanged"));
  }

  function controlsLocked() {
    return !initialized || busyOperation !== null;
  }

  function syncControlStates() {
    const locked = controlsLocked();
    const globallySelected = selectedCodes();

    markUnsupported.disabled = locked;
    markUnsupported.checked = !hideUnsupportedInput.checked;
    document.getElementById("settings-button").disabled = locked;
    for (const button of document.querySelectorAll("[data-view]")) button.disabled = locked;
    uiLanguageSelect.disabled = locked;
    filterEnabledInput.disabled = locked;
    hideUnsupportedInput.disabled = locked;
    settingsFilterInput.disabled = locked;
    for (const input of featureInputs) input.disabled = locked;
    presetButtons.forEach((button) => {
      button.disabled = locked;
    });
    applyFilterButton.disabled = locked;
    refreshFilterButton.disabled = locked || filterDraftDirty;
    preferredLanguageInputs.forEach((input) => {
      input.disabled = locked;
    });
    document.getElementById("local-import").hidden = !features.localSubtitlesEnabled;
    openPlayerPanelButton.disabled = locked || !features.localSubtitlesEnabled;
    openQualityPanelButton.hidden = !features.qualityEnabled;
    openQualityPanelButton.disabled = locked || !features.qualityEnabled;
    openOfficialCatalogButton.disabled = locked;

    addGroupButton.disabled = locked
      || filterDraft.groups.length >= rules.MAX_GROUPS
      || globallySelected.size >= rules.MAX_UNIQUE_LANGUAGES;
    for (const button of groupsContainer.querySelectorAll(".group-remove")) {
      button.disabled = locked || filterDraft.groups.length === 1;
    }
    for (const button of groupsContainer.querySelectorAll(".chip button")) {
      button.disabled = locked;
    }
    for (const select of groupsContainer.querySelectorAll(".add-language-row select")) {
      select.disabled = locked;
    }
    for (const button of groupsContainer.querySelectorAll(".add-language-row button")) {
      const select = button.parentElement?.querySelector("select");
      button.disabled = locked
        || !select
        || select.options.length <= 1
        || globallySelected.size >= rules.MAX_UNIQUE_LANGUAGES;
    }
  }

  function beginBusyOperation(name) {
    if (!initialized || busyOperation !== null) {
      return null;
    }
    const operation = {
      id: ++nextBusyOperationId,
      name
    };
    busyOperation = operation;
    filterDraftRevision += 1;
    syncControlStates();
    return operation;
  }

  function endBusyOperation(operation) {
    if (!operation || busyOperation?.id !== operation.id) {
      return;
    }
    busyOperation = null;
    syncControlStates();
  }

  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  async function getPlaybackTab() {
    const tab = await getActiveTab();
    if (!Number.isInteger(tab?.id) || !config.isNetflixUrl(tab.url)) return null;
    const url = new URL(tab.url);
    const match = /^\/watch\/(\d+)\/?$/.exec(url.pathname);
    return url.origin === "https://www.netflix.com" && match ? { id: tab.id, watchId: match[1] } : null;
  }

  function subtitleChoice() {
    const value = translationTarget.value || "";
    const track = tracksInPicker.get(value);
    return {
      kind: track ? "official" : value.startsWith("ai:") ? "ai" : "",
      target: track?.language || value.slice(3), trackId: track?.id, source: translationSource.value
    };
  }

  function officialValue(track) {
    return "official:" + JSON.stringify([track.language, track.id || ""]);
  }

  function addOption(parent, value, label) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    parent.appendChild(option);
    return option;
  }

  function setSubtitleChoices(choice) {
    const tracks = Array.isArray(translationState?.available) ? translationState.available : [];
    const requested = pair.secondarySubtitleLanguage || "";
    const signature = JSON.stringify([uiLanguage, tracks, requested]);
    if (signature !== pickerSignature) {
      pickerSignature = signature;
      tracksInPicker = new Map();
      translationTarget.replaceChildren();
      addOption(translationTarget, "", t("translationChooseTarget")).disabled = true;
      const official = document.createElement("optgroup");
      official.label = t("translationOfficialGroup");
      const ai = document.createElement("optgroup");
      ai.label = t("translationAIGroup");
      translationSource.replaceChildren();
      addOption(translationSource, "original", t("translationOriginal"));
      addOption(translationSource, "current", t("translationCurrent"));
      const sources = new Set();
      for (const track of tracks) {
        const value = officialValue(track);
        if (tracksInPicker.has(value) || !track.language) continue;
        if (requested && config.matchOfficialLanguage([track], requested)) {
          addOption(official, value, track.label || languageLabel(track.language));
          tracksInPicker.set(value, track);
        }
        if (!track.isImageBased && !sources.has(track.language)) {
          addOption(translationSource, track.language, languageLabel(track.language));
          sources.add(track.language);
        }
      }
      for (const code of ["en", "th"]) {
        if (!sources.has(code) && !config.matchOfficialLanguage(tracks, code)?.isImageBased) {
          addOption(translationSource, code, languageLabel(code));
        }
      }
      if (tracksInPicker.size) translationTarget.appendChild(official);
      if (!tracksInPicker.size && Object.hasOwn(config.LANGUAGES, requested)) {
        addOption(ai, "ai:" + requested, languageLabel(requested));
      }
      if (ai.children.length) translationTarget.appendChild(ai);
    }

    const matching = (choice.trackId && [...tracksInPicker.values()].find(item => item.id === choice.trackId))
      || config.matchOfficialLanguage(tracks, requested);
    // If a chosen official track disappears, require a new choice before spending API credit.
    translationTarget.value = matching ? officialValue(matching)
      : choice.kind !== "official" && Object.hasOwn(config.LANGUAGES, requested) ? "ai:" + requested : "";
    const source = choice.source || config.DEFAULT_SETTINGS.translationSource;
    translationSource.value = source;
    if (!translationSource.value) translationSource.value = config.DEFAULT_SETTINGS.translationSource;
  }

  const translationStatusKeys = {
    waiting: "translationWaiting", source_selecting: "translationFinding", bulk_loading: "translationFinding",
    source_unsupported: "translationNoSource", source_unavailable: "translationNoSource",
    bulk_unavailable: "translationWholeUnavailable", bulk_invalid: "translationWholeUnavailable",
    bulk_ready: "translationComplete", bulk_buffered: "translationBuffered",
    auth: "translationAuth", busy: "translationBusy", rate_limit: "translationRateLimit", daily_limit: "translationDailyLimit", network: "translationNetworkError",
    service_token_missing: "serviceTokenMissing", service_token_invalid: "serviceTokenInvalid", service_key_missing: "serviceKeyMissing",
    cancelled: "stateOff", no_key: "translationNeedKey", permission: "translationPermissionDenied",
    api: "translationFailed", invalid: "translationFailed"
  };
  const subtitleReadErrors = {
    incomplete_track: "translationIncompleteTrack", no_link: "translationNoFile", needs_dialogue: "translationNeedDialogue", dialogue_unconfirmed: "translationDialogueUnconfirmed",
    language_mismatch: "translationLanguageMismatch", ambiguous_files: "translationAmbiguousFiles",
    waiting_target_dialogue: "translationWaitingForTargetDialogue", target_unverified: "translationTargetUnverified",
    fetch_failed: "translationFileFetch",
    invalid_file: "translationFileInvalid", image_source: "translationImageSource",
    track_changed: "translationTrackChanged", restore_failed: "translationRestoreFailed", identity_mismatch: "translationFileMismatch"
  };

  function renderTranslationState() {
    const choice = subtitleChoice();
    const active = features.secondaryEnabled && translationState?.enabled === true;
    const locked = !initialized || !features.secondaryEnabled || !translationState || translationActionPending;
    const official = choice.kind === "official";
    const convert = choice.kind === "ai" && config.traditionalSource(translationState?.available || [], choice.target);

    const blocked = choice.kind === "ai" && !config.canGenerate(features, translationState?.available || [], choice.target);
    featureNotice("player", !features.secondaryEnabled ? "translationSetup"
      : blocked ? (convert ? "chineseConversion" : "aiTab") : "");

    translationTarget.hidden = variantLabel.hidden = !official || tracksInPicker.size < 2;
    const healthyJob = active && ["bulk_loading", "bulk_progress", "bulk_ready", "official_ready"].includes(translationState.status);
    const alreadyLoaded = healthyJob && choice.kind === translationState.kind && (official
      ? choice.target === (translationState.language || translationState.target)
        && (!translationState.trackId || choice.trackId === translationState.trackId)
      : choice.target === translationState.target && choice.source === translationState.source);
    translationAction.disabled = locked || blocked || !choice.kind || alreadyLoaded;
    translationAction.dataset.i18n = official ? "translationLoadOfficial" : convert ? "simplifyChinese" : "translationStart";
    translationAction.textContent = t(translationAction.dataset.i18n);
    stopTranslation.hidden = !active;
    stopTranslation.disabled = locked || !active;
    translationTarget.disabled = locked;
    translationSource.disabled = locked || blocked || official;
    translationSource.hidden = sourceLabel.hidden = blocked || choice.kind !== "ai" || Boolean(convert);
    translationAction.hidden = blocked || !choice.kind || alreadyLoaded || translationMessage === "openWatchFirst";

    const fileError = active && translationState.status === "bulk_unavailable" && subtitleReadErrors[translationState.reason];
    const key = translationMessage || fileError || (active
      ? translationState.status === "official_ready" ? "translationOfficialLoaded"
        : translationStatusKeys[translationState.status] || "translationFinding"
      : !choice.kind ? "translationChooseTarget" : official ? "translationOfficialFree"
        : translationState?.inventoryReady === false ? "translationCheckingTracks"
        : "trackLookupHint");
    const progress = !translationMessage && active && translationState.status === "bulk_progress" && translationState.total > 0;
    const meter = document.getElementById("translation-progress");
    meter.hidden = !progress;
    if (progress) {
      meter.max = translationState.total;
      meter.value = translationState.done || 0;
    }
    document.getElementById("translation-body").hidden = !features.secondaryEnabled;
    translationRunStatus.hidden = !features.secondaryEnabled || (blocked && !active)
      || (!progress && ["trackLookupHint","translationChooseTarget","translationOfficialFree"].includes(key));
    translationRunStatus.textContent = progress
      ? t("translationProgress", { done: translationState.done || 0, total: translationState.total })
      : key === "translationLanguageMismatch" && translationState.languageMismatch
        ? t("translationLanguagePair", translationState.languageMismatch) : t(key);
  }

  function scheduleTranslationPoll() {
    clearTimeout(translationPoll);
    if (view === "player" && features.secondaryEnabled && translationState && (translationState.enabled || !translationState.inventoryReady)) {
      translationPoll = setTimeout(() => inspectPlayer(false), 1500);
    }
  }

  for (const control of [translationSource, translationTarget]) {
    control.addEventListener("change", () => {
      subtitleDraftChanged = true;
      translationMessage = "";
      renderTranslationState();
    });
  }

  async function inspectPlayer(initial) {
    if (!features.secondaryEnabled) return;
    const revision = ++translationReadRevision;
    try {
      const tab = await getPlaybackTab();
      if (revision !== translationReadRevision) return;
      let response;
      if (tab && (initial || (tab.id === playbackTab?.id && tab.watchId === playbackTab.watchId))) {
        if (initial) {
          // Show the playback controls first when the popup is opened on a title.
          if (!navigated) showView("player", false);
        }
        response = await chrome.tabs.sendMessage(tab.id, { type: "NCH_GET_TRANSLATION_STATE" }, { frameId: 0 });
      }
      if (revision !== translationReadRevision) return;
      if (response?.ok && response.watchId === tab?.watchId) {
        const preserve = !initial && (subtitleDraftChanged || (!response.enabled && !translationState?.enabled));
        let choice = preserve ? subtitleChoice() : response;
        playbackTab = tab;
        translationState = response;
        renderPair();
        translationMessage = "";
        setSubtitleChoices(choice);
      } else {
        translationState = null;
        translationMessage = !tab ? "openWatchFirst" : initial ? "refreshWatchFirst" : "translationTitleChanged";
      }
    } catch {
      if (revision !== translationReadRevision) return;
      translationState = null;
      translationMessage = "refreshWatchFirst";
    }
    renderTranslationState();
    scheduleTranslationPoll();
  }

  async function applySubtitleChoice(stopping) {
    if ((stopping ? stopTranslation : translationAction).disabled || !translationState || !playbackTab) return;
    const choice = subtitleChoice();
    const kind = stopping ? "off" : choice.kind;
    if (!kind) return;
    translationActionPending = true;
    translationReadRevision++;
    clearTimeout(translationPoll);
    renderTranslationState();
    try {
      const tab = await getPlaybackTab();
      if (tab?.id !== playbackTab.id || tab.watchId !== playbackTab.watchId) {
        translationState = null;
        translationMessage = "translationTitleChanged";
        return;
      }
      if (kind === "ai") {
        // The player can discover official tracks after the popup first opens.
        const latest = await chrome.tabs.sendMessage(tab.id, { type: "NCH_GET_TRANSLATION_STATE" }, { frameId: 0 });
        if (!latest?.ok || latest.watchId !== tab.watchId) {
          translationState = null;
          translationMessage = "translationTitleChanged";
          return;
        }
        if (config.matchOfficialLanguage(latest.available || [], choice.target)) {
          translationState = latest;
          setSubtitleChoices(choice);
          translationMessage = "translationOfficialFree";
          return;
        }
        if (!config.canGenerate(features, latest.available || [], choice.target)) {
          translationState = latest;
          setSubtitleChoices(choice);
          return;
        }
      }
      if (!features.secondaryEnabled) return;
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: "NCH_SET_TRANSLATION", watchId: tab.watchId, enabled: !stopping, kind,
        target: choice.target || translationState.target, source: choice.source,
        ...(kind === "official" && choice.trackId ? { trackId: choice.trackId } : {})
      }, { frameId: 0 });
      if (!response?.ok) {
        if (response?.error === "not_watch") translationState = null;
        translationMessage = response?.error === "not_watch" ? "translationTitleChanged"
          : response?.error === "preferences" ? "translationPreferencesFailed"
          : response?.error === "invalid" ? "translationInvalidOptions"
          : response?.error === "official_available" ? "translationOfficialFree"
          : response?.error === "unavailable" ? "translationNoSource" : "refreshWatchFirst";
        return;
      }
      if (response.watchId !== tab.watchId) {
        translationState = null;
        translationMessage = "translationTitleChanged";
        return;
      }
      translationState = response;
      translationMessage = "";
      subtitleDraftChanged = false;
      setSubtitleChoices(stopping ? choice : response);
    } catch {
      translationMessage = "refreshWatchFirst";
    } finally {
      translationActionPending = false;
      renderTranslationState();
      scheduleTranslationPoll();
    }
  }
  translationAction.addEventListener("click", () => applySubtitleChoice(false));
  stopTranslation.addEventListener("click", () => applySubtitleChoice(true));

  async function sendToActiveNetflix(message) {
    try {
      const tab = await getActiveTab();
      if (!tab?.id || !config.isNetflixUrl(tab.url || "")) {
        return null;
      }
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch (_error) {
      return null;
    }
  }

  async function openNetflixUrl(url) {
    const tab = await getActiveTab();
    if (tab?.id && config.isNetflixUrl(tab.url || "")) {
      await chrome.tabs.update(tab.id, { url });
    } else {
      await chrome.tabs.create({ url });
    }
    window.close();
  }

  function selectedCodes() {
    return new Set(filterDraft.groups.flat());
  }

  function applyPreset(groups) {
    filterDraft = rules.normalizeFilter({
      ...filterDraft,
      enabled: true,
      groups
    });
    filterEnabledInput.checked = true;
    updateFilterStateLabel();
    renderGroups();
    markFilterDraftChanged();
  }

  function removeLanguage(groupIndex, code) {
    const group = filterDraft.groups[groupIndex];
    if (group.length === 1) {
      if (filterDraft.groups.length > 1) {
        filterDraft.groups.splice(groupIndex, 1);
        renderGroups();
        markFilterDraftChanged();
      } else {
        setStatus(t("groupNeedsLanguage"), true);
      }
      return;
    }
    filterDraft.groups[groupIndex] = group.filter((item) => item !== code);
    renderGroups();
    markFilterDraftChanged();
  }

  function createChip(groupIndex, language) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const label = languageLabel(language.code, true);
    chip.append(document.createTextNode(label));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.setAttribute("aria-label", t("removeLanguage", { language: label }));
    remove.title = t("removeLanguage", { language: languageLabel(language.code) });
    remove.textContent = "×";
    remove.disabled = controlsLocked();
    remove.addEventListener("click", () => removeLanguage(groupIndex, language.code));
    chip.appendChild(remove);
    return chip;
  }

  function createGroup(group, groupIndex, globallySelected) {
    const wrapper = document.createElement("section");
    wrapper.className = "condition-group";

    const head = document.createElement("div");
    head.className = "group-head";
    const title = document.createElement("div");
    title.className = "group-title";
    title.textContent = t("groupNumber", { number: groupIndex + 1 });
    const hint = document.createElement("small");
    hint.textContent = t("anyLanguage");
    head.appendChild(title);

    const removeGroup = document.createElement("button");
    removeGroup.className = "group-remove";
    removeGroup.type = "button";
    removeGroup.textContent = t("delete");
    removeGroup.disabled = controlsLocked() || filterDraft.groups.length === 1;
    removeGroup.addEventListener("click", () => {
      filterDraft.groups.splice(groupIndex, 1);
      renderGroups();
      markFilterDraftChanged();
    });
    head.append(hint, removeGroup);
    wrapper.appendChild(head);

    const chips = document.createElement("div");
    chips.className = "chips";
    for (const code of group) {
      const language = config.LANGUAGES[code];
      if (language) {
        chips.appendChild(createChip(groupIndex, language));
      }
    }
    wrapper.appendChild(chips);

    const addRow = document.createElement("div");
    addRow.className = "add-language-row";
    const select = document.createElement("select");
    select.setAttribute("aria-label", t("addLanguageAria", { number: groupIndex + 1 }));
    select.disabled = controlsLocked();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = t("chooseLanguage");
    select.appendChild(placeholder);

    const available = languageList.filter((language) => !globallySelected.has(language.code));
    for (const language of available) {
      const option = document.createElement("option");
      option.value = language.code;
      option.textContent = `${languageLabel(language.code)} (${language.code})`;
      select.appendChild(option);
    }

    const addLanguage = document.createElement("button");
    addLanguage.type = "button";
    addLanguage.textContent = t("addToGroup");
    addLanguage.disabled = controlsLocked()
      || !available.length
      || globallySelected.size >= rules.MAX_UNIQUE_LANGUAGES;
    addLanguage.addEventListener("click", () => {
      if (!select.value) {
        setStatus(t("chooseLanguageFirst"), true);
        return;
      }
      filterDraft.groups[groupIndex].push(select.value);
      renderGroups();
      markFilterDraftChanged();
    });
    addRow.append(select, addLanguage);
    const picker = document.createElement("details");
    const toggle = document.createElement("summary");
    toggle.textContent = t("addShort");
    picker.append(toggle, addRow);
    wrapper.appendChild(picker);
    return wrapper;
  }

  function renderGroups() {
    renderRuleSummary();
    groupsContainer.replaceChildren();
    const globallySelected = selectedCodes();

    filterDraft.groups.forEach((group, groupIndex) => {
      if (groupIndex > 0) {
        const divider = document.createElement("div");
        divider.className = "and-divider";
        divider.textContent = t("andDivider");
        groupsContainer.appendChild(divider);
      }
      groupsContainer.appendChild(createGroup(group, groupIndex, globallySelected));
    });

    syncControlStates();
  }

  function ruleSignature(groups) {
    return groups.map(group => [...group].sort().join("|")).sort().join("&");
  }

  function renderRuleSummary() {
    const signature = ruleSignature(filterDraft.groups);
    const preset = presets.find(([, , groups]) => ruleSignature(groups) === signature);
    document.getElementById("rule-summary").hidden = preset !== undefined && presets.indexOf(preset) < 3;
    const expression = filterDraft.groups.map(group => group
      .map(code => languageLabel(code, true)).join(t("orWord"))).join(t("requiredTogether"));
    document.getElementById("rule-title").textContent = preset ? t(preset[1]) : t("custom");
    document.getElementById("rule-expression").textContent = expression;
    document.getElementById("custom-expression").textContent = expression;
    presets.forEach((entry, index) => presetButtons[index].setAttribute("aria-pressed", String(entry === preset)));
  }

  function expressionLabel(filter) {
    return filter.groups
      .map((group) => {
        const labels = group.map((code) => languageLabel(code, true));
        return labels.length > 1 ? `(${labels.join(t("orWord"))})` : labels[0];
      })
      .join(t("andWord"));
  }

  async function saveFilter(errorMessageKey, settingsToggle = false) {
    const operation = beginBusyOperation("save-filter");
    if (!operation) {
      return;
    }
    applyFilterButton.textContent = t("saving");
    setStatus(t("savingStatus"));
    try {
      // A settings switch must not commit an unfinished custom rule.
      const filterToSave = settingsToggle ? { ...savedFilter, enabled: settingsFilterInput.checked } : rules.normalizeFilter({
        ...filterDraft,
        enabled: filterEnabledInput.checked,
        showBadges: true,
        unsupportedMode: rules.unsupportedModeFromHideToggle(hideUnsupportedInput.checked)
      });
      await chrome.storage.sync.set({ cardFilter: filterToSave });
      savedFilter = filterToSave;
      if (settingsToggle && filterDraftDirty) {
        filterDraft.enabled = filterToSave.enabled;
      } else {
        filterDraft = rules.normalizeFilter(filterToSave);
        filterDraftDirty = false;
      }
      filterEnabledInput.checked = filterToSave.enabled;
      updateFilterStateLabel();

      const active = await sendToActiveNetflix({ type: "NCH_APPLY_CARD_FILTER" });
      if (!active) {
        setStatus(t("savedOpenNetflix", { expression: expressionLabel(filterToSave) }));
      } else if (!filterToSave.enabled) {
        setStatus(t("filterDisabled"));
      } else if (!active.supportedRoute) {
        setStatus(t("savedEnterBrowse", { expression: expressionLabel(filterToSave) }));
      } else if (localizedFilterStatus(active)) {
        setStatus(localizedFilterStatus(active), active.phase === "error");
      } else {
        setStatus(t("savedFiltering", { expression: expressionLabel(filterToSave) }));
      }
      return true;
    } catch (_error) {
      if (view !== "custom" && !settingsToggle) {
        filterDraft = rules.normalizeFilter(savedFilter);
        filterEnabledInput.checked = filterDraft.enabled;
        hideUnsupportedInput.checked = filterDraft.unsupportedMode === rules.UNSUPPORTED_MODE_HIDE;
        renderGroups();
      }
      if (!settingsToggle) filterDraftDirty = view === "custom";
      updateFilterStateLabel();
      setStatus(t(errorMessageKey), true);
    } finally {
      applyFilterButton.textContent = t("apply");
      endBusyOperation(operation);
    }
  }

  addGroupButton.addEventListener("click", () => {
    const used = selectedCodes();
    const preferredOrder = ["en", "th", "ja", "ko", "fr", "de", "es", "pt"];
    const nextCode = preferredOrder.find((code) => !used.has(code))
      || languageList.find((language) => !used.has(language.code))?.code;
    if (!nextCode) {
      setStatus(t("maxLanguages"), true);
      return;
    }
    filterDraft.groups.push([nextCode]);
    renderGroups();
    markFilterDraftChanged();
  });

  presets.forEach(([, , groups], index) => {
    presetButtons[index].addEventListener("click", () => {
      applyPreset(groups);
      if (view === "library") void saveFilter("saveFailed");
    });
  });

  applyFilterButton.addEventListener("click", async () => {
    if (await saveFilter("saveFailed")) showView("library");
  });

  settingsFilterInput.addEventListener("change", () => saveFilter("toggleFailed", true));

  filterEnabledInput.addEventListener("change", () => {
    if (!initialized) {
      return;
    }
    updateFilterStateLabel();
    return saveFilter("toggleFailed");
  });

  for (const input of [hideUnsupportedInput, markUnsupported]) {
    input.addEventListener("change", () => {
      if (initialized) void saveFilter("saveFailed");
    });
  }

  uiLanguageSelect.addEventListener("change", async () => {
    if (!initialized) {
      return;
    }
    const previousUiLanguage = uiLanguage;
    const requestedUiLanguage = uiI18n.normalizeUiLanguage(uiLanguageSelect.value);
    const operation = beginBusyOperation("ui-language");
    if (!operation) {
      uiLanguageSelect.value = previousUiLanguage;
      return;
    }
    try {
      const saveUiLanguage = chrome.storage.sync.set({
        uiLanguage: requestedUiLanguage
      });
      uiLanguage = requestedUiLanguage;
      uiLanguageSelect.value = uiLanguage;
      applyStaticTranslations();
      updateFilterStateLabel();
      renderGroups();
      await saveUiLanguage;
      setStatus(t("uiLanguageSaved"));
    } catch (_error) {
      uiLanguage = previousUiLanguage;
      uiLanguageSelect.value = uiLanguage;
      applyStaticTranslations();
      updateFilterStateLabel();
      renderGroups();
      setStatus(t("saveFailed"), true);
    } finally {
      endBusyOperation(operation);
    }
  });

  refreshFilterButton.addEventListener("click", async () => {
    const operation = beginBusyOperation("manual-refresh");
    if (!operation) {
      return;
    }
    try {
      setStatus(t("refreshing"));
      const response = await sendToActiveNetflix({ type: "NCH_REFRESH_CARD_FILTER" });
      if (!response) {
        await catalog.clearCache();
        setStatus(t("cacheClearedOpen"));
      } else if (response.phase === "error") {
        setStatus(t("refreshFailed"), true);
        return;
      } else if (!response.enabled) {
        setStatus(t("cacheClearedEnable"));
      } else if (!response.supportedRoute || !response.started) {
        setStatus(t("cacheClearedEnter"));
      } else {
        setStatus(t("refreshStarted"));
      }
    } catch (_error) {
      setStatus(t("refreshUnavailable"), true);
    } finally {
      endBusyOperation(operation);
    }
  });

  preferredLanguageInputs.forEach((input) => {
    input.addEventListener("change", async () => {
      if (!input.checked) {
        return;
      }
      const previousPreferredLanguage = preferredLanguage;
      const requestedPreferredLanguage = input.value;
      const operation = beginBusyOperation("preferred-language");
      if (!operation) {
        const previousInput = preferredLanguageInputs.find((item) => item.value === previousPreferredLanguage);
        if (previousInput) {
          previousInput.checked = true;
        }
        return;
      }
      try {
        await chrome.storage.sync.set({ preferredLanguage: requestedPreferredLanguage });
        preferredLanguage = requestedPreferredLanguage;
        setStatus(t("encodingPriority", { language: languageLabel(preferredLanguage) }));
      } catch (_error) {
        const previousInput = preferredLanguageInputs.find((item) => item.value === previousPreferredLanguage);
        if (previousInput) {
          previousInput.checked = true;
        }
        setStatus(t("saveFailed"), true);
      } finally {
        endBusyOperation(operation);
      }
    });
  });

  function applyFeatures(settings) {
    let changed = false;
    const previousSecondary = features.secondaryEnabled;
    for (const input of featureInputs) {
      const key = input.dataset.feature;
      if (!(key in settings)) continue;
      const enabled = settings[key] ?? config.DEFAULT_SETTINGS[key];
      if (enabled !== features[key]) changed = true;
      input.checked = features[key] = enabled;
    }
    if (!initialized || !changed) return;
    if (previousSecondary !== features.secondaryEnabled) {
      clearTimeout(translationPoll);
      translationReadRevision++;
      translationState = null;
      if (features.secondaryEnabled) void inspectPlayer(true);
    }
    updateFeatureCount();
    syncControlStates();
    renderPair();
    renderStyle();
    renderTranslationState();
  }

  for (const input of featureInputs) {
    const key = input.dataset.feature;
    input.addEventListener("change", async () => {
      const change = { [key]: input.checked };
      const operation = beginBusyOperation(key);
      if (!operation) {
        input.checked = features[key];
        return;
      }
      try {
        await chrome.storage.sync.set(change);
        applyFeatures(change);
        status.hidden = true;
        if (key === "hideHomeBillboard") setStatus(t(input.checked ? "homeBillboardHidden" : "homeBillboardShown"));
      } catch {
        input.checked = features[key];
        setStatus(t("saveFailed"), true);
      } finally {
        endBusyOperation(operation);
      }
    });
  }

  async function openPlayerPanel(section) {
    try {
      const tab = await getActiveTab();
      if (!tab?.id || !config.isNetflixUrl(tab.url || "") || !/^\/watch\/\d+/.test(new URL(tab.url).pathname)) {
        setStatus(t("openWatchFirst"), true);
        return;
      }
      await chrome.tabs.sendMessage(tab.id, { type: "NCH_OPEN_PLAYER_PANEL", section }, { frameId: 0 });
      window.close();
    } catch (_error) {
      setStatus(t("refreshWatchFirst"), true);
    }
  }
  openPlayerPanelButton.addEventListener("click", () => openPlayerPanel("file"));
  openQualityPanelButton.addEventListener("click", () => openPlayerPanel("quality"));

  openOfficialCatalogButton.addEventListener("click", () => {
    openNetflixUrl(config.getFilterUrl(preferredLanguage)).catch(() => {
      setStatus(t("officialCatalogFailed"), true);
    });
  });

  const languagePickers = [
    ["primarySubtitleLanguage", document.getElementById("primary-language"), "netflixDefault"],
    ["secondarySubtitleLanguage", document.getElementById("secondary-language"), "stateOff"]
  ];
  const pair = {};
  function canSelectLanguage(key) {
    return initialized && (key === "primarySubtitleLanguage" ? features.autoSubtitlesEnabled : features.secondaryEnabled);
  }
  function renderPair() {
    for (const [key, select, emptyLabel] of languagePickers) {
      select.replaceChildren();
      addOption(select, "", t(emptyLabel));
      const codes = new Set([...languageList.map(language => language.code), ...(translationState?.available || []).map(track => track.language).filter(Boolean), ...(pair[key] ? [pair[key]] : [])]);
      for (const code of codes) addOption(select, code, languageLabel(code));
      select.value = pair[key] || "";
      select.disabled = !canSelectLanguage(key);
    }
  }
  for (const [key, select] of languagePickers) {
    select.addEventListener("change", async () => {
      if (!canSelectLanguage(key)) return;
      const value = select.value;
      select.disabled = true;
      try {
        await chrome.storage.sync.set({ [key]: value });
        pair[key] = value;
        setSubtitleChoices({ source: translationSource.value });
        renderTranslationState();
        if (playbackTab) void inspectPlayer(false);
      } catch { select.value = pair[key] || ""; setStatus(t("saveFailed"), true); }
      finally { select.disabled = !canSelectLanguage(key); }
    });
  }
  const styleKeys = ["translationPlacement", "translationOffset", "translationHorizontalOffset", "translationFontSize", "translationFontColor", "translationBackground"];
  const style = {};
  const styleInput = id => document.getElementById("style-" + id);
  const styleSteps = [
    ["left", "translationHorizontalOffset", -1, -25, 25], ["right", "translationHorizontalOffset", 1, -25, 25],
    ["up", "translationOffset", 1, -25, 25], ["down", "translationOffset", -1, -25, 25],
    ["smaller", "translationFontSize", -2, 16, 72], ["larger", "translationFontSize", 2, 16, 72]
  ];
  function renderStyle() {
    const locked = !initialized || !features.secondaryEnabled || !features.subtitleStyleEnabled;
    featureNotice("style", !features.secondaryEnabled ? "translationSetup" : !features.subtitleStyleEnabled ? "subStyle" : "");
    document.getElementById("style-controls").hidden = !features.secondaryEnabled || !features.subtitleStyleEnabled;
    styleInput("size").textContent = style.translationFontSize + " px";
    styleInput("color").value = style.translationFontColor;
    styleInput("background").checked = style.translationBackground;
    styleInput("placement").value = style.translationPlacement;
    for (const id of ["placement", "background", "color"]) styleInput(id).disabled = locked;
    for (const [id, key, step, min, max] of styleSteps) {
      styleInput(id).disabled = locked || (step < 0 ? style[key] <= min : style[key] >= max);
    }
  }
  async function saveStyle(key, value) {
    if (!initialized || !features.secondaryEnabled || !features.subtitleStyleEnabled) return;
    const old = style[key];
    style[key] = value;
    renderStyle();
    try { await chrome.storage.sync.set({ [key]: value }); }
    catch {
      if (style[key] === value) style[key] = old;
      renderStyle();
      setStatus(t("saveFailed"), true);
    }
  }
  for (const [id, key, step, min, max] of styleSteps) {
    styleInput(id).addEventListener("click", () => saveStyle(key, Math.max(min, Math.min(max, style[key] + step))));
  }
  for (const [id, key] of [["placement", "translationPlacement"], ["color", "translationFontColor"], ["background", "translationBackground"]]) {
    const input = styleInput(id);
    input.addEventListener("change", () => saveStyle(key, id === "background" ? input.checked : input.value));
  }
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== "sync") return;
    if (initialized && changes.cardFilter && busyOperation?.name !== "save-filter") {
      savedFilter = rules.normalizeFilter(changes.cardFilter.newValue);
      if (!filterDraftDirty) {
        filterDraft = rules.normalizeFilter(savedFilter);
        filterEnabledInput.checked = filterDraft.enabled;
        hideUnsupportedInput.checked = filterDraft.unsupportedMode === rules.UNSUPPORTED_MODE_HIDE;
        renderGroups();
      }
      updateFilterStateLabel();
    }
    if (featureInputs.some(input => input.dataset.feature in changes)) {
      applyFeatures(Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.newValue])));
    }
    if (styleKeys.some(key => key in changes)) {
      for (const key of styleKeys) if (key in changes) style[key] = changes[key].newValue ?? config.DEFAULT_SETTINGS[key];
      renderStyle();
    }
    if (languagePickers.some(([key]) => key in changes)) {
      for (const [key] of languagePickers) if (key in changes) pair[key] = changes[key].newValue || "";
      renderPair();
      setSubtitleChoices({ source: translationSource.value });
      renderTranslationState();
    }
  });

  const serviceForm = document.getElementById("service-token-form");
  const clearToken = document.getElementById("clear-service-token");
  hasCredential("subtitleServiceToken").then(saved => { clearToken.hidden = !saved; }).catch(() => {});
  async function updateToken(value) {
    try {
      if (value) await chrome.storage.session.set({ subtitleServiceToken: value });
      else await chrome.storage.session.remove("subtitleServiceToken");
      document.getElementById("service-token").value = "";
      clearToken.hidden = !value;
      setStatus(t("serviceSaved"));
    } catch { setStatus(t("saveFailed"), true); }
  }
  clearToken.addEventListener("click", () => updateToken(""));
  serviceForm.addEventListener("submit", async event => {
    event.preventDefault();
    const field = document.getElementById("service-token");
    if (!field.value.trim()) return field.focus();
    await updateToken(field.value.trim());
  });

  const storageDefaults = {
    ...config.DEFAULT_SETTINGS,
    uiLanguage: config.DEFAULT_UI_LANGUAGE,
    cardFilter: rules.DEFAULT_CARD_FILTER
  };

  function finishInitialization(settings, loadFailed = false) {
    uiLanguage = uiI18n.normalizeUiLanguage(settings.uiLanguage);
    applyFeatures(settings);
    for (const [key] of languagePickers) pair[key] = settings[key] || "";
    setSubtitleChoices({ source: settings.translationSource });
    uiLanguageSelect.value = uiLanguage;
    applyStaticTranslations();
    preferredLanguage = settings.preferredLanguage;
    filterDraft = rules.normalizeFilter(settings.cardFilter);
    savedFilter = rules.normalizeFilter(filterDraft);
    filterEnabledInput.checked = filterDraft.enabled;
    filterDraftDirty = false;
    updateFilterStateLabel();
    hideUnsupportedInput.checked = filterDraft.unsupportedMode === rules.UNSUPPORTED_MODE_HIDE;

    const preferredInput = preferredLanguageInputs.find((input) => input.value === preferredLanguage);
    if (preferredInput) {
      preferredInput.checked = true;
    }
    initialized = !loadFailed;
    for (const key of styleKeys) style[key] = settings[key];
    renderStyle();
    renderPair();
    renderGroups();
    syncControlStates();

    if (loadFailed) {
      translationMessage = "settingsLoadFailed";
      renderTranslationState();
      setStatus(t("settingsLoadFailed"), true);
      return;
    }

    renderTranslationState();
    void inspectPlayer(true);
  }

  function readFilterStatus() {
    const statusRevision = filterDraftRevision;
    sendToActiveNetflix({ type: "NCH_GET_CARD_FILTER_STATUS" }).then((filterStatus) => {
      if (filterDraftRevision !== statusRevision || view !== "library") {
        return;
      }
      if (localizedFilterStatus(filterStatus)) {
        setStatus(localizedFilterStatus(filterStatus), filterStatus.phase === "error");
      } else {
        status.hidden = true;
      }
    });
  }

  applyStaticTranslations();
  syncControlStates();
  showStoredKeyStatus();
  chrome.storage.sync.get(storageDefaults).then((settings) => {
    finishInitialization(settings);
  }).catch(() => {
    finishInitialization(storageDefaults, true);
  });
})();
