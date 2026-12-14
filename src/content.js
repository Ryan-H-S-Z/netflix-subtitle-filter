(function startNetflixChineseHelper() {
  "use strict";

  const config = globalThis.NetflixSubtitleConfig;
  const subtitleTools = globalThis.NetflixSubtitleTools;
  const toolbarTools = globalThis.NetflixSubtitlePlayerToolbar;
  const MAX_SUBTITLE_FILE_BYTES = 16 * 1024 * 1024;
  const MAX_SUBTITLE_CUES = 50_000;

  if (!config || !subtitleTools || !toolbarTools || document.getElementById("nch-extension-host")) {
    return;
  }

  const state = {
    settings: { ...config.DEFAULT_SETTINGS },
    settingsLoaded: false,
    cues: [],
    fileName: "",
    format: "",
    offset: 0,
    currentVideoId: null,
    loadedVideoId: null,
    lastFileBuffer: null,
    lastFileName: "",
    importRevision: 0,
    maxCueDuration: 0,
    lastRenderedText: "",
    panelOpen: false,
    forcedToolbarVisible: false,
    toastTimer: null,
    videoElement: null,
    lastVideoScanAt: -Infinity,
    nativeTrack: null,
    nativeTrackElement: null,
    nativeTrackVideo: null,
    nativeTrackSignature: "",
    lastToolbarPointerRevealAt: 0
  };

  const host = document.createElement("div");
  host.id = "nch-extension-host";
  const shadow = host.attachShadow({ mode: "closed" });

  shadow.innerHTML = `
    <style>
      :host, *, *::before, *::after { box-sizing: border-box; }
      :host { color-scheme: dark; font-family: Inter, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; }
      button, select, input { font: inherit; }
      button { border: 0; }
      [hidden] { display: none !important; }

      .subtitle-layer {
        align-items: flex-end;
        bottom: var(--nch-subtitle-bottom, 12vh);
        display: flex;
        justify-content: center;
        left: 6vw;
        pointer-events: none;
        position: fixed;
        right: 6vw;
        text-align: center;
        z-index: 20;
      }

      .subtitle-text {
        background: var(--nch-subtitle-bg, rgba(0, 0, 0, .68));
        border-radius: 7px;
        color: #fff;
        display: inline;
        font-size: var(--nch-subtitle-size, 38px);
        font-weight: 650;
        letter-spacing: .015em;
        line-height: 1.42;
        max-width: min(1200px, 92vw);
        padding: .12em .38em .18em;
        text-shadow: 0 2px 5px #000, 0 0 2px #000;
        white-space: pre-line;
      }
      .translation-layer { bottom: auto; right: auto; }
      .translation-layer .subtitle-text { font-size: var(--translation-size, 30px); color: var(--translation-color, white);
        background: var(--translation-background, rgba(0, 0, 0, .68)); max-width: 100%; }
      .toolbar {
        --red: #da263b;
        --muted: #bbbabe;
        --line: #37373c;
        --control: #303035;
        position: fixed;
        right: 18px;
        bottom: 18px;
        z-index: 30;
        display: flex;
        align-items: center;
        color-scheme: dark;
        color: #faf8f6;
        font: 13px/1.45 Inter, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
        background: rgba(25,25,28,.95);
        border: 1px solid rgba(255,255,255,.18);
        border-radius: 22px;
        box-shadow: 0 4px 16px #0005;
        pointer-events: auto;
      }
      .pill {
        background: transparent;
        color: inherit;
        cursor: pointer;
        padding: 0;
        height: 38px;
        border-radius: 20px;
      }
      .pill.primary {
        padding-left: 15px;
        max-width: 190px;
        white-space: nowrap;
        font-weight: 600;
        overflow: hidden;
        transition: max-width .16s, opacity .16s, padding .16s;
      }
      .toolbar.is-collapsed .pill.primary {
        max-width: 0;
        padding: 0;
        opacity: 0;
        pointer-events: none;
        visibility: hidden;
      }
      .pill.icon { display: grid; place-items: center; width: 38px; }
      .pill svg { width: 21px; height: 21px; }
      .pill:hover, .pill[aria-expanded="true"] { color: #ff8998; }
      .toolbar :focus-visible, .file-label:focus-within { outline: 2px solid #ff9da9; outline-offset: 2px; }

      .panel {
        position: absolute;
        bottom: 48px;
        right: -1px;
        width: min(328px, calc(100vw - 24px));
        max-height: calc(100dvh - 88px);
        padding: 3px 16px;
        overflow: auto;
        overscroll-behavior: contain;
        background: #1b1b1e;
        border: 1px solid #424246;
        border-radius: 15px;
        box-shadow: 0 12px 38px #0007;
      }
      .panel details { min-width: 0; }
      .panel details:not([hidden]) ~ details, #watch-controls:not([hidden]) + details { border-top: 1px solid var(--line); }
      .panel summary {
        list-style: none;
        display: flex;
        align-items: center;
        gap: 10px;
        margin: 0 -7px;
        padding: 0 7px;
        min-height: 46px;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        border-radius: 4px;
      }
      .panel summary::-webkit-details-marker { display: none; }
      .panel summary:focus-visible { outline: 1px solid #ac6670; outline-offset: -3px; border-radius: 10px; }
      .panel summary::after {
        content: "";
        width: 6px;
        height: 6px;
        flex: none;
        margin: 0 3px 0 auto;
        border: solid var(--muted);
        border-width: 0 1.6px 1.6px 0;
        transform: rotate(-45deg);
      }
      .panel details[open] summary::after { transform: rotate(45deg); margin-bottom: 3px; }
      .panel summary svg {
        width: 19px;
        height: 19px;
        flex: none;
        fill: none;
        stroke: #c6c6cb;
        stroke-width: 1.7;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .panel details[open] summary svg, .panel summary:hover svg { stroke: #ff6479; }
      .panel summary:hover { color: #ffb2bc; }
      .panel summary small {
        margin-left: auto;
        font-weight: 400;
        font-size: 12px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 53%;
        color: var(--muted);
      }
      .panel summary:has(small)::after { margin-left: 3px; }
      #nch-style[open] summary small, #nch-secondary[open]:not([data-draft="true"]) summary small,
      #local-controls[open]:has(#remove-subtitles:not([hidden])) summary small { visibility: hidden; }
      .group-body { display: grid; gap: 9px; padding: 1px 0 15px; }
      .field { display: grid; grid-template-columns: 69px minmax(0,1fr); align-items: center; gap: 8px; }
      .field label, .control-row > span { color: #dfdfe3; }
      .actions, .control-row, .stepper { display: flex; align-items: center; gap: 8px; }
      .control-row { justify-content: space-between; min-height: 30px; }
      .actions > :first-child { flex: 1; }
      .subtitle-actions { display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: 8px; }
      #nch-translate-stop { grid-area: 1 / 2; }
      .subtitle-actions:has(#nch-translate-stop[hidden]) #nch-translate-start,
      .translation-status { grid-column: 1 / -1; }
      #nch-translate-start[hidden] ~ .translation-status { grid-area: 1 / 1; }
      .panel button, .file-label, .panel select {
        min-width: 0;
        min-height: 34px;
        padding: 6px 10px;
        color: inherit;
        background: var(--control);
        border: 1px solid transparent;
        border-radius: 8px;
        cursor: pointer;
      }
      .panel select { width: 100%; border-color: #404045; text-overflow: ellipsis; }
      .panel button:not(:disabled):hover, .file-label:hover, .panel select:not(:disabled):hover { background: #404046; }
      .panel :disabled { opacity: .55; cursor: default; }
      .panel button.accent, .file-label { background: var(--red); font-weight: 600; }
      .panel button.accent:not(:disabled):hover, .file-label:hover { background: #ef3048; }
      .panel button.danger { color: #ffabb5; }
      .panel p, .file-status, .panel a, .control-row small {
        margin: 0;
        font-size: 12px;
        color: var(--muted);
        overflow-wrap: anywhere;
      }
      .panel p:empty { display: none; }
      .panel a { justify-self: start; color: #e4e4e9; text-underline-offset: 3px; }
      .panel p[data-error="true"] { color: #ffa0af; }
      .panel input { margin: 0; accent-color: var(--red); cursor: pointer; }
      .panel input[type="range"] { min-width: 0; width: 100%; }
      .slider { display: grid; grid-template-columns: 1fr 43px; align-items: center; gap: 9px; min-height: 26px; }
      .value { font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; }
      .file-label { position: relative; display: grid; place-items: center; }
      .file-label input { clip-path: inset(50%); position: absolute; width: 1px; height: 1px; }
      .stepper { gap: 0; background: var(--control); border-radius: 8px; }
      .stepper button { min-height: 31px; width: 36px; padding: 0; font-size: 16px; }
      .stepper .value { display: block; width: 68px; font-size: 12px; text-align: center; }
      .switch { cursor: pointer; }
      .switch input { appearance: none; width: 32px; height: 19px; border-radius: 12px; background: #646469; padding: 3px; }
      .switch input::before { content: ""; display: block; width: 13px; height: 13px; border-radius: 50%; background: white; }
      .switch input:checked { background: var(--red); }
      .switch input:checked::before { transform: translateX(13px); }

      .toast {
        background: rgba(16, 16, 16, .96);
        border: 1px solid rgba(255, 255, 255, .2);
        border-radius: 10px;
        bottom: 76px;
        color: #fff;
        font-size: 13px;
        left: 50%;
        max-width: min(520px, calc(100vw - 32px));
        padding: 10px 14px;
        pointer-events: none;
        position: fixed;
        transform: translateX(-50%);
        z-index: 40;
      }

      @media (max-width: 700px) {
        .toolbar { bottom: 10px; right: 10px; }
        .subtitle-layer { left: 3vw; right: 3vw; }
        .subtitle-text { font-size: min(var(--nch-subtitle-size, 38px), 7vw); }
      }

      @media (max-height: 570px) {
        .toolbar { bottom: 10px; }
        .panel { max-height: calc(100dvh - 74px); }
        .panel summary { min-height: 39px; }
        .group-body { gap: 6px; padding-bottom: 11px; }
      }

      @media (prefers-reduced-motion: reduce) {
        .pill, .pill.primary, .toolbar.is-collapsed .pill.primary { transition: none; }
      }
    </style>

    <div class="subtitle-layer" id="subtitle-layer" hidden>
      <span class="subtitle-text" id="subtitle-text"></span>
    </div>

    <div class="toolbar" id="toolbar" hidden>
      <button class="pill primary" id="primary-action" type="button" aria-controls="panel" aria-expanded="false"></button>
      <button class="pill icon" id="panel-toggle" type="button" aria-label="播放设置" aria-controls="panel" aria-expanded="false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm0 2v10h16V7H4Zm2 3h5v2H6v-2Zm0 4h8v2H6v-2Zm10-4h2v2h-2v-2Z"/></svg>
      </button>

      <section class="panel" id="panel" aria-label="播放设置" hidden>
        <div id="watch-controls" hidden></div>
        <details id="local-controls" name="nch-panel" hidden>
          <summary>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l5 5v13H5V3h1Zm8 0v6h5M9 13h6m-6 4h4"/></svg>
            本地字幕<small id="local-summary">SRT · VTT · ASS · SSA</small>
          </summary>
          <div class="group-body">
            <div class="actions">
              <label class="file-label" title="仅在本机读取">
                选择字幕文件
                <input id="subtitle-file" type="file" accept=".srt,.vtt,.ass,.ssa,text/vtt,application/x-subrip,text/plain">
              </label>
              <button id="remove-subtitles" class="danger" type="button" hidden>移除</button>
            </div>
            <div class="file-status" id="file-status" role="status" hidden></div>
            <div class="field">
              <label for="encoding">文件编码</label>
              <select id="encoding">
                <option value="auto">自动</option>
                <option value="utf-8">UTF-8</option>
                <option value="gb18030">简中 GB18030</option>
                <option value="big5">繁中 Big5</option>
                <option value="utf-16le">UTF-16 LE</option>
              </select>
            </div>
            <div class="control-row">
              <span>时间偏移 <small id="timing-shortcuts">A / D</small></span>
              <div class="stepper">
                <button type="button" data-offset="-0.5" aria-label="提前 0.5 秒">−</button>
                <button type="button" id="offset-reset" class="value" aria-label="重置时间偏移" title="重置时间偏移"><span id="offset-value">0.0 秒</span></button>
                <button type="button" data-offset="0.5" aria-label="延后 0.5 秒">＋</button>
              </div>
            </div>
            <div class="control-row">
              <span>字号</span>
              <div class="stepper">
                <button type="button" data-font="-2" aria-label="减小字体">−</button>
                <span class="value" id="font-value"></span>
                <button type="button" data-font="2" aria-label="增大字体">＋</button>
              </div>
            </div>
            <div class="control-row">
              <span>字幕高度 <small id="height-shortcuts">W / S</small></span>
              <div class="stepper">
                <button type="button" data-bottom="-2" aria-label="降低字幕">↓</button>
                <span class="value" id="bottom-value"></span>
                <button type="button" data-bottom="2" aria-label="升高字幕">↑</button>
              </div>
            </div>
            <label class="control-row switch">
              <span>黑色背景</span>
              <input id="subtitle-background" type="checkbox" role="switch">
            </label>
          </div>
        </details>
      </section>
    </div>

    <div class="toast" id="toast" role="status" aria-live="polite" hidden></div>
  `;

  const elements = {
    subtitleLayer: shadow.getElementById("subtitle-layer"),
    subtitleText: shadow.getElementById("subtitle-text"),
    toolbar: shadow.getElementById("toolbar"),
    primaryAction: shadow.getElementById("primary-action"),
    panelToggle: shadow.getElementById("panel-toggle"),
    panel: shadow.getElementById("panel"),
    watchControls: shadow.getElementById("watch-controls"),
    localControls: shadow.getElementById("local-controls"),
    localSummary: shadow.getElementById("local-summary"),
    timingShortcuts: shadow.getElementById("timing-shortcuts"),
    heightShortcuts: shadow.getElementById("height-shortcuts"),
    fileInput: shadow.getElementById("subtitle-file"),
    fileStatus: shadow.getElementById("file-status"),
    encoding: shadow.getElementById("encoding"),
    offsetValue: shadow.getElementById("offset-value"),
    fontValue: shadow.getElementById("font-value"),
    bottomValue: shadow.getElementById("bottom-value"),
    background: shadow.getElementById("subtitle-background"),
    removeSubtitles: shadow.getElementById("remove-subtitles"),
    toast: shadow.getElementById("toast")
  };

  const toolbarAutoCollapse = toolbarTools.createAutoCollapseController({
    onChange(collapsed) {
      toolbarTools.applyCollapsedState(elements, collapsed);
    },
    setTimer: window.setTimeout.bind(window),
    clearTimer: window.clearTimeout.bind(window)
  });
  let translationFrame = 0;
  const playerTranslation = globalThis.NetflixSubtitlePlayerTranslation.mount({
    shadow, getVideoId, saveSettings, onUpdate() {
      if (translationFrame) return;
      translationFrame = requestAnimationFrame(() => {
        translationFrame = 0;
        renderSubtitles();
      });
    }
  });

  function isWatchPage() {
    return /^\/watch\/\d+/.test(location.pathname);
  }

  function hasPlayerControls() {
    const { secondaryEnabled, localSubtitlesEnabled, qualityEnabled } = state.settings;
    return state.settingsLoaded && (secondaryEnabled || localSubtitlesEnabled || qualityEnabled);
  }

  // A saved Netflix primary language can apply without any visible controls.
  function needsVideo() {
    const { autoSubtitlesEnabled, primarySubtitleLanguage } = state.settings;
    return hasPlayerControls() || Boolean(state.settingsLoaded && autoSubtitlesEnabled && primarySubtitleLanguage);
  }

  function hasLocalSubtitles(watchId) {
    return Boolean(state.settings.localSubtitlesEnabled && watchId && state.cues.length && state.loadedVideoId === watchId);
  }

  function getVideoId() {
    return location.pathname.match(/^\/watch\/(\d+)/)?.[1] || null;
  }

  function mountHost() {
    const fullscreenElement = document.fullscreenElement;
    const target = fullscreenElement && fullscreenElement.tagName !== "VIDEO"
      ? fullscreenElement
      : document.documentElement;

    if (target && host.parentNode !== target) {
      target.appendChild(host);
    }
  }

  function isVideoFullscreen(video) {
    const fullscreenElement = document.fullscreenElement;
    if (!fullscreenElement || fullscreenElement.tagName !== "VIDEO") {
      return false;
    }
    return !video || fullscreenElement === video;
  }

  function removeNativeTrackCues(track) {
    if (!track?.cues) {
      return;
    }

    for (const cue of Array.from(track.cues)) {
      try {
        track.removeCue(cue);
      } catch (_error) {
        // A detached video can invalidate its TextTrack while Netflix switches playback.
      }
    }
  }

  function destroyNativeTrack() {
    if (state.nativeTrack) {
      removeNativeTrackCues(state.nativeTrack);
      state.nativeTrack.mode = "disabled";
    }

    state.nativeTrackElement?.remove();
    state.nativeTrack = null;
    state.nativeTrackElement = null;
    state.nativeTrackVideo = null;
    state.nativeTrackSignature = "";
  }

  function ensureNativeTrack(video) {
    if (!video || typeof VTTCue !== "function") {
      destroyNativeTrack();
      return null;
    }

    if (
      state.nativeTrack
      && state.nativeTrackElement?.isConnected
      && state.nativeTrackVideo === video
    ) {
      return state.nativeTrack;
    }

    destroyNativeTrack();

    const trackElement = document.createElement("track");
    trackElement.kind = "subtitles";
    trackElement.label = "本地字幕";
    trackElement.srclang = "zh";
    video.appendChild(trackElement);

    state.nativeTrackElement = trackElement;
    state.nativeTrack = trackElement.track;
    state.nativeTrackVideo = video;
    state.nativeTrack.mode = "showing";
    return state.nativeTrack;
  }

  function updateNativeFullscreenCues(video, currentCues) {
    if (!video || !isVideoFullscreen(video) || !hasLocalSubtitles(getVideoId())) {
      destroyNativeTrack();
      return;
    }

    const track = ensureNativeTrack(video);
    if (!track) {
      return;
    }

    const subtitleTime = video.currentTime - state.offset;
    const activeCues = currentCues ?? findActiveCues(subtitleTime).active;
    const signature = `${state.settings.subtitleBottom}:` + activeCues
      .map((cue) => `${cue.start}|${cue.end}|${cue.text}`)
      .join("\u0000");

    if (signature !== state.nativeTrackSignature) {
      removeNativeTrackCues(track);

      for (const cue of activeCues) {
        const start = Math.max(0, cue.start + state.offset);
        const end = cue.end + state.offset;
        if (end <= start) {
          continue;
        }

        try {
          const nativeCue = new VTTCue(start, end, cue.text);
          nativeCue.snapToLines = false;
          nativeCue.line = 100 - Number(state.settings.subtitleBottom);
          track.addCue(nativeCue);
        } catch (_error) {
          // Ignore a malformed current cue while keeping playback usable.
        }
      }

      state.nativeTrackSignature = signature;
    }

    if (track.mode !== "showing") track.mode = "showing";
  }

  function syncFullscreenPresentation() {
    mountHost();

    const fullscreenVideo = document.fullscreenElement?.tagName === "VIDEO"
      ? document.fullscreenElement
      : null;

    if (fullscreenVideo && hasLocalSubtitles(getVideoId())) {
      state.videoElement = fullscreenVideo;
      updateNativeFullscreenCues(fullscreenVideo);
      elements.subtitleLayer.hidden = true;
    } else {
      destroyNativeTrack();
    }

    if (fullscreenVideo && state.panelOpen) {
      setPanelOpen(false);
    }
    updateMode();
    renderSubtitles();
  }

  function showToast(message, duration = 2600) {
    window.clearTimeout(state.toastTimer);
    elements.toast.textContent = message;
    elements.toast.hidden = false;
    state.toastTimer = window.setTimeout(() => {
      elements.toast.hidden = true;
    }, duration);
  }

  const sections = {
    secondary: shadow.getElementById("nch-secondary"),
    style: shadow.getElementById("nch-style"),
    quality: shadow.getElementById("nch-quality"),
    file: elements.localControls
  };
  function expandSection(selected) {
    for (const section of Object.values(sections)) {
      if (section.open && section !== selected) section.open = false;
    }
    if (!selected.open) selected.open = true;
  }
  // Group disclosures explicitly in older Chrome versions without details[name].
  for (const section of Object.values(sections)) {
    section.addEventListener("toggle", () => {
      if (section.open && !section.hidden && state.panelOpen) {
        expandSection(section);
        if (section === sections.secondary) renderSubtitles();
      }
    });
  }

  function setPanelOpen(open, requested) {
    if (open && elements.toolbar.hidden) return;
    state.panelOpen = Boolean(open);
    elements.panel.hidden = !state.panelOpen;
    elements.panelToggle.setAttribute("aria-expanded", String(state.panelOpen));
    elements.primaryAction.setAttribute("aria-expanded", String(state.panelOpen));

    if (state.panelOpen) {
      toolbarAutoCollapse.hold("panel");
      const visible = Object.values(sections).filter(section => !section.hidden);
      const selected = visible.find(section => section === sections[requested])
        || visible.find(section => section.open) || visible[0];
      if (selected) {
        expandSection(selected);
        elements.panel.scrollTop = 0;
        if (requested) {
          const focus = requested === "file" ? elements.fileInput
            : requested === "style" ? shadow.getElementById("nch-translate-side")
            : selected.querySelector("summary");
          focus.focus({ preventScroll: true });
          selected.scrollIntoView({ block: "nearest" });
        }
      }
    } else {
      toolbarAutoCollapse.release("panel");
    }

    if (!state.panelOpen && state.forcedToolbarVisible) {
      state.forcedToolbarVisible = false;
      updateMode();
    }
  }

  function updateStyleControls() {
    playerTranslation.setSettings(state.settings);
    const fontSize = Number(state.settings.subtitleFontSize);
    const bottom = Number(state.settings.subtitleBottom);
    host.style.setProperty("--nch-subtitle-size", `${fontSize}px`);
    host.style.setProperty("--nch-subtitle-bottom", `${bottom}vh`);
    host.style.setProperty(
      "--nch-subtitle-bg",
      state.settings.subtitleBackground ? "rgba(0, 0, 0, .68)" : "transparent"
    );
    elements.fontValue.textContent = `${fontSize}px`;
    elements.bottomValue.textContent = `${bottom}%`;
    elements.background.checked = Boolean(state.settings.subtitleBackground);
    elements.encoding.value = state.settings.subtitleEncoding;
  }

  function updateOffsetLabel() {
    const prefix = state.offset > 0 ? "+" : "";
    elements.offsetValue.textContent = `${prefix}${state.offset.toFixed(1)} 秒`;
  }

  function updateFileStatus() {
    elements.fileStatus.hidden = elements.removeSubtitles.hidden = !state.cues.length;
    elements.localSummary.textContent = state.cues.length ? state.fileName : "SRT · VTT · ASS · SSA";
    if (!state.cues.length) {
      elements.fileStatus.textContent = "尚未导入字幕";
      return;
    }

    elements.fileStatus.textContent = `${state.fileName} · ${state.cues.length} 条 · ${state.format.toUpperCase()}`;
  }

  function restoreToolbarInteractionHolds() {
    if (elements.toolbar.matches(":hover")) {
      toolbarAutoCollapse.hold("pointer");
    }
    if (shadow.activeElement && elements.toolbar.contains(shadow.activeElement)) {
      toolbarAutoCollapse.hold("focus");
    }
    if (document.hidden) {
      toolbarAutoCollapse.hold("document-hidden");
    }
    if (state.panelOpen) {
      toolbarAutoCollapse.hold("panel");
    }
  }

  function updateMode() {
    const watching = isWatchPage();
    const nextVideoId = getVideoId();
    const previousVideoId = state.currentVideoId;
    const changedAwayFromImportedVideo = Boolean(
      state.cues.length
      && state.loadedVideoId
      && state.loadedVideoId !== nextVideoId
    );

    if (changedAwayFromImportedVideo) {
      const movedToAnotherVideo = Boolean(nextVideoId);
      clearSubtitles(false);
      if (movedToAnotherVideo && state.settings.localSubtitlesEnabled) {
        showToast("影片已切换，请为新影片重新导入字幕");
      }
    }

    state.currentVideoId = nextVideoId;
    const { secondaryEnabled, localSubtitlesEnabled, qualityEnabled, shortcutsEnabled } = state.settings;
    if (!localSubtitlesEnabled || previousVideoId !== nextVideoId) state.importRevision++;
    elements.watchControls.hidden = !watching || !(secondaryEnabled || qualityEnabled);
    elements.localControls.hidden = !watching || !localSubtitlesEnabled;
    if (state.panelOpen && Object.values(sections).some(section => section.open && section.hidden)) {
      const first = Object.values(sections).find(section => !section.hidden);
      if (first) expandSection(first);
    }
    elements.fileInput.disabled = !localSubtitlesEnabled;
    elements.timingShortcuts.hidden = elements.heightShortcuts.hidden = !shortcutsEnabled;
    const loaded = hasLocalSubtitles(nextVideoId);
    if (!loaded) {
      elements.subtitleLayer.hidden = true;
      if (state.nativeTrack) destroyNativeTrack();
    }

    const label = secondaryEnabled ? "字幕与翻译" : localSubtitlesEnabled ? "本地字幕" : "播放清晰度";
    elements.primaryAction.textContent = loaded ? "本地字幕已加载" : label;
    elements.panelToggle.setAttribute("aria-label", label + "设置");
    const showToolbar = watching && hasPlayerControls()
      && (state.settings.showFloatingButton || state.forcedToolbarVisible)
      && !isVideoFullscreen();

    if (!showToolbar && state.panelOpen) {
      setPanelOpen(false);
    }
    elements.toolbar.hidden = !showToolbar;

    if (!showToolbar) {
      toolbarAutoCollapse.stop();
    } else if (!toolbarAutoCollapse.isActive() || previousVideoId !== nextVideoId) {
      toolbarAutoCollapse.start();
      restoreToolbarInteractionHolds();
    }
  }

  function chooseLargestVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (!videos.length) {
      return null;
    }

    return videos
      .map((video) => {
        const rect = video.getBoundingClientRect();
        return { video, area: rect.width * rect.height };
      })
      .filter(({ video, area }) => video.isConnected && area > 10_000)
      .sort((a, b) => b.area - a.area)[0]?.video || null;
  }

  function findActiveCues(time) {
    const earliestPossibleStart = time - state.maxCueDuration;
    let low = 0;
    let high = state.cues.length;

    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (state.cues[middle].start < earliestPossibleStart) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    const active = [];
    let next = Infinity;
    for (let index = low; index < state.cues.length; index += 1) {
      const cue = state.cues[index];
      if (cue.start > time) {
        next = Math.min(next, cue.start);
        break;
      }
      if (cue.end > time) {
        next = Math.min(next, cue.end);
        active.push(cue);
      }
    }

    return {active, next};
  }

  let cueTimer = null;
  function scheduleBoundary(video, next) {
    if (!video || video.paused || video.seeking || video.readyState < 3 || !(video.playbackRate > 0)) return;
    const delay = (next - video.currentTime) * 1000 / video.playbackRate;
    if (Number.isFinite(delay)) {
      cueTimer = window.setTimeout(renderSubtitles, Math.min(2147483647, Math.max(16, Math.ceil(delay))));
    }
  }

  function renderSubtitles() {
    window.clearTimeout(cueTimer);
    const watchId = getVideoId();
    if (!watchId || !needsVideo()) {
      state.videoElement = null;
      state.lastVideoScanAt = -Infinity;
      playerTranslation.update(null, null);
      if (!elements.subtitleLayer.hidden) {
        elements.subtitleLayer.hidden = true;
      }
      return;
    }

    const now = performance.now();
    if (state.lastVideoScanAt === -Infinity || (state.videoElement && !state.videoElement.isConnected)
      || ((!state.videoElement || state.videoElement.paused) && now - state.lastVideoScanAt > 1200)) {
      const nextVideo = chooseLargestVideo();
      if (nextVideo !== state.videoElement) {
        state.videoElement = nextVideo;
        if (state.nativeTrackVideo && state.nativeTrackVideo !== nextVideo) {
          destroyNativeTrack();
        }
      }
      state.lastVideoScanAt = now;
    }

    const video = state.videoElement;
    const next = playerTranslation.update(video, watchId);
    if (!hasLocalSubtitles(watchId)) {
      if (!elements.subtitleLayer.hidden) elements.subtitleLayer.hidden = true;
      scheduleBoundary(video, next);
      return;
    }
    if (!video || !Number.isFinite(video.currentTime)) {
      elements.subtitleLayer.hidden = true;
      return;
    }

    const {active, next: localNext} = findActiveCues(video.currentTime - state.offset);
    scheduleBoundary(video, Math.min(next, localNext + state.offset));
    if (isVideoFullscreen(video)) {
      updateNativeFullscreenCues(video, active);
      elements.subtitleLayer.hidden = true;
      return;
    }

    if (state.nativeTrack) {
      destroyNativeTrack();
    }

    const activeText = active.map((cue) => cue.text).join("\n");

    if (activeText !== state.lastRenderedText) {
      state.lastRenderedText = activeText;
      elements.subtitleText.textContent = activeText;
    }

    elements.subtitleLayer.hidden = !activeText;
  }

  function clearSubtitles(withToast = true) {
    state.cues = [];
    state.fileName = "";
    state.format = "";
    state.offset = 0;
    state.loadedVideoId = null;
    state.lastFileBuffer = null;
    state.lastFileName = "";
    state.maxCueDuration = 0;
    state.lastRenderedText = "";
    destroyNativeTrack();
    elements.subtitleText.textContent = "";
    elements.subtitleLayer.hidden = true;
    updateFileStatus();
    updateOffsetLabel();
    updateMode();

    if (withToast) {
      showToast("本地字幕已移除");
    }
  }

  function parseSubtitleBuffer(buffer, fileName, resetOffset) {
    const text = subtitleTools.decodeSubtitle(
      buffer,
      state.settings.subtitleEncoding,
      state.settings.preferredLanguage
    );
    const result = subtitleTools.parseSubtitles(text, fileName);

    if (!result.cues.length) {
      throw new Error("没有识别到有效的字幕时间轴");
    }

    if (result.cues.length > MAX_SUBTITLE_CUES) {
      throw new Error(`字幕条目超过 ${MAX_SUBTITLE_CUES.toLocaleString()} 条限制`);
    }

    state.cues = result.cues;
    state.fileName = fileName;
    state.format = result.format;
    state.loadedVideoId = getVideoId();
    state.lastFileBuffer = buffer;
    state.lastFileName = fileName;
    state.maxCueDuration = result.cues.reduce(
      (maximum, cue) => Math.max(maximum, cue.end - cue.start),
      0
    );
    state.lastRenderedText = "";

    if (resetOffset) {
      state.offset = 0;
    }

    state.videoElement = chooseLargestVideo();
    state.lastVideoScanAt = performance.now();
    updateFileStatus();
    updateOffsetLabel();
    updateMode();

    renderSubtitles();
    return result;
  }

  async function importSubtitleFile(file) {
    const watchId = getVideoId();
    if (!file || !watchId || !state.settings.localSubtitlesEnabled) {
      elements.fileInput.value = "";
      return;
    }

    const revision = ++state.importRevision;
    try {
      if (file.size > MAX_SUBTITLE_FILE_BYTES) {
        throw new Error("字幕文件不能超过 16 MB");
      }

      const buffer = await file.arrayBuffer();
      if (revision !== state.importRevision || getVideoId() !== watchId) return;
      const result = parseSubtitleBuffer(buffer, file.name, true);
      showToast(`已导入 ${result.cues.length} 条字幕`);
    } catch (error) {
      if (revision === state.importRevision && getVideoId() === watchId) {
        showToast(`字幕导入失败：${error.message || "文件格式不支持"}`, 4200);
      }
    } finally {
      elements.fileInput.value = "";
    }
  }

  function reparseImportedSubtitle() {
    if (!hasLocalSubtitles(getVideoId()) || !state.lastFileBuffer || !state.lastFileName) {
      return;
    }

    try {
      const result = parseSubtitleBuffer(state.lastFileBuffer, state.lastFileName, false);
      showToast(`已用新编码重新读取 ${result.cues.length} 条字幕`);
    } catch (error) {
      showToast(`重新读取失败：${error.message || "编码不兼容"}`, 4200);
    }
  }

  async function saveSettings(partial) {
    Object.assign(state.settings, partial);
    updateStyleControls();
    updateMode();
    await chrome.storage.sync.set(partial);
  }

  function adjustSubtitleOffset(delta) {
    state.offset = Math.max(-30, Math.min(30, state.offset + delta));
    updateOffsetLabel();
    state.nativeTrackSignature = "";
    renderSubtitles();
  }

  let subtitlePositionSaveTimer = null;
  function adjustSubtitlePosition(delta) {
    const next = Math.max(4, Math.min(40, Number(state.settings.subtitleBottom) + delta));
    state.settings.subtitleBottom = next;
    updateStyleControls();
    state.nativeTrackSignature = "";
    renderSubtitles();
    // Coalesce held-key repeats into one storage write.
    window.clearTimeout(subtitlePositionSaveTimer);
    subtitlePositionSaveTimer = window.setTimeout(() => {
      chrome.storage.sync.set({ subtitleBottom: state.settings.subtitleBottom }).catch(() => {
        showToast("字幕位置已调整，但未能保存设置");
      });
    }, 350);
  }

  let translationPositionTimer;
  const pendingPositionKeys = new Set();
  function handleSubtitleShortcut(event) {
    if (!state.settings.shortcutsEnabled || !hasPlayerControls() || !isWatchPage()
      || event.defaultPrevented || event.isComposing || event.keyCode === 229
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return;
    }
    // A closed shadow root retargets document events to its host. Inspect its
    // active element as well so typing in the subtitle panel is also ignored.
    const targets = [...event.composedPath(), shadow.activeElement];
    if (targets.some((target) => target instanceof Element && (
      target.matches("input, textarea, select, [role='textbox'], [role='searchbox'], [role='combobox']")
      || target.isContentEditable
    ))) {
      return;
    }
    const key = event.key.toLowerCase();
    if (!["w", "s", "a", "d"].includes(key)) {
      return;
    }
    const moved = state.settings.secondaryEnabled && state.settings.subtitleStyleEnabled && playerTranslation.moveSubtitle(key);
    if (!moved && !hasLocalSubtitles(getVideoId())) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (moved) {
      Object.assign(state.settings, moved);
      for (const name of Object.keys(moved)) pendingPositionKeys.add(name);
      window.clearTimeout(translationPositionTimer);
      translationPositionTimer = window.setTimeout(() => {
        const changes = Object.fromEntries([...pendingPositionKeys].map(name => [name, state.settings[name]]));
        pendingPositionKeys.clear();
        chrome.storage.sync.set(changes).catch(() => showToast("第二字幕位置已调整，但未能保存设置"));
      }, 350);
      return;
    }
    if (key === "w" || key === "s") {
      adjustSubtitlePosition(key === "w" ? 2 : -2);
      showToast(`字幕高度：${state.settings.subtitleBottom}%`);
    } else {
      adjustSubtitleOffset(key === "a" ? -0.5 : 0.5);
      showToast(`字幕时间：${state.offset > 0 ? "+" : ""}${state.offset.toFixed(1)} 秒`);
    }
  }

  document.addEventListener("keydown", handleSubtitleShortcut, true);

  elements.primaryAction.addEventListener("click", () => {
    if (isWatchPage()) {
      setPanelOpen(!state.panelOpen);
    }
  });

  elements.panelToggle.addEventListener("click", () => setPanelOpen(!state.panelOpen));

  elements.toolbar.addEventListener("pointerenter", () => {
    toolbarAutoCollapse.hold("pointer");
  });

  elements.toolbar.addEventListener("pointerleave", () => {
    toolbarAutoCollapse.release("pointer");
  });

  elements.toolbar.addEventListener("focusin", () => {
    toolbarAutoCollapse.hold("focus");
  });

  elements.toolbar.addEventListener("focusout", (event) => {
    if (!elements.toolbar.contains(event.relatedTarget)) {
      toolbarAutoCollapse.release("focus");
    }
  });

  document.addEventListener("pointermove", (event) => {
    if (elements.toolbar.hidden) return;
    const revealWidth = Math.min(320, Math.max(220, window.innerWidth * 0.18));
    const nearToolbar = event.clientX >= window.innerWidth - revealWidth
      && event.clientY >= window.innerHeight - 150;
    const now = performance.now();
    if (nearToolbar && now - state.lastToolbarPointerRevealAt >= 300) {
      state.lastToolbarPointerRevealAt = now;
      toolbarAutoCollapse.reveal(2_800);
    }
  }, { passive: true });

  document.addEventListener("pointerdown", (event) => {
    if (state.panelOpen && !event.composedPath().includes(host)) {
      setPanelOpen(false);
    }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.panelOpen) {
      event.preventDefault();
      setPanelOpen(false);
      elements.panelToggle.focus();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      toolbarAutoCollapse.hold("document-hidden");
    } else {
      toolbarAutoCollapse.release("document-hidden");
    }
  });

  elements.fileInput.addEventListener("change", () => importSubtitleFile(elements.fileInput.files?.[0]));

  elements.encoding.addEventListener("change", async () => {
    if (!state.settings.localSubtitlesEnabled) return;
    await saveSettings({ subtitleEncoding: elements.encoding.value });
    reparseImportedSubtitle();
  });

  shadow.querySelectorAll("[data-offset]").forEach((button) => {
    button.addEventListener("click", () => {
      adjustSubtitleOffset(Number(button.dataset.offset));
    });
  });

  shadow.getElementById("offset-reset").addEventListener("click", () => {
    adjustSubtitleOffset(-state.offset);
  });

  shadow.querySelectorAll("[data-font]").forEach((button) => {
    button.addEventListener("click", () => {
      const next = Math.max(18, Math.min(72, Number(state.settings.subtitleFontSize) + Number(button.dataset.font)));
      saveSettings({ subtitleFontSize: next });
    });
  });

  shadow.querySelectorAll("[data-bottom]").forEach((button) => {
    button.addEventListener("click", () => {
      adjustSubtitlePosition(Number(button.dataset.bottom));
    });
  });

  elements.background.addEventListener("change", () => {
    saveSettings({ subtitleBackground: elements.background.checked });
  });

  elements.removeSubtitles.addEventListener("click", () => clearSubtitles(true));

  document.addEventListener("fullscreenchange", syncFullscreenPresentation);

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") {
      return;
    }

    let playerSettingChanged = false;
    for (const [key, change] of Object.entries(changes)) {
      if (key in state.settings && change.newValue !== undefined) {
        state.settings[key] = change.newValue;
        playerSettingChanged = true;
      }
    }

    if (playerSettingChanged) {
      updateStyleControls();
      updateMode();
      if (getVideoId()) renderSubtitles();
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === "NCH_GET_TRANSLATION_STATE" || message?.type === "NCH_SET_TRANSLATION") {
      if (sender?.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup/popup.html")) return;
      settingsReady.then(() => {
        if (!isWatchPage()) return { ok: false, error: "not_watch" };
        return message.type === "NCH_SET_TRANSLATION" ? playerTranslation.setFromPopup(message) : playerTranslation.getState();
      }).then(respond, () => respond({ ok: false, error: "preferences" }));
      return true;
    }
    if (
      message?.type === "NCH_OPEN_PLAYER_PANEL"
      && isWatchPage()
      && !isVideoFullscreen()
      && hasPlayerControls()
      && (message.section !== "file" || state.settings.localSubtitlesEnabled)
      && (message.section !== "quality" || state.settings.qualityEnabled)
      && (message.section !== "style" || (state.settings.secondaryEnabled && state.settings.subtitleStyleEnabled))
    ) {
      state.forcedToolbarVisible = true;
      updateMode();
      setPanelOpen(true, message.section);
    }
  });

  let previousWatchRoute = `${isWatchPage()}:${getVideoId() || ""}`;
  window.setInterval(() => {
    const nextWatchRoute = `${isWatchPage()}:${getVideoId() || ""}`;
    if (nextWatchRoute !== previousWatchRoute) {
      previousWatchRoute = nextWatchRoute;
      if (!getVideoId()) { window.clearTimeout(cueTimer); playerTranslation.update(null, null); }
      state.videoElement = null;
      state.lastVideoScanAt = -Infinity;
      setPanelOpen(false);
      updateMode();
    }
    mountHost();
    if (needsVideo() && getVideoId() && (!state.videoElement?.isConnected || playerTranslation.needsUpdate())) renderSubtitles();
  }, 600);

  for (const type of ["loadedmetadata", "playing", "seeked", "seeking", "ratechange", "pause", "waiting", "ended"]) {
    document.addEventListener(type, event => {
      if (!needsVideo() || event.target.tagName !== "VIDEO" || !getVideoId()) return;
      if (event.target !== state.videoElement) state.lastVideoScanAt = -Infinity;
      renderSubtitles();
    }, true);
  }

  mountHost();
  updateFileStatus();
  updateOffsetLabel();

  const settingsReady = chrome.storage.sync.get(config.DEFAULT_SETTINGS).then((savedSettings) => {
    Object.assign(state.settings, savedSettings);
    state.settingsLoaded = true;
    updateStyleControls();
    updateMode();
    if (getVideoId()) renderSubtitles();
  }).catch(() => {
    state.settingsLoaded = true;
    updateStyleControls();
    updateMode();
  });
})();
