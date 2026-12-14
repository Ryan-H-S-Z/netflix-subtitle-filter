(function exposePlayerTranslation(root) {
  "use strict";

  const messages = {
    off: "已关闭",
    waiting: "正在等待播放器。",
    source_unavailable: "本片没有可读取的所选原字幕，请选择另一种原字幕。",
    bulk_loading: "正在读取字幕…",
    bulk_unavailable: "暂未取得完整文本字幕。可重新加载影片页后再试，或选择其他原字幕。",
    bulk_invalid: "此字幕轨超过整轨翻译支持的大小。",
    bulk_progress: "正在处理字幕",
    bulk_ready: "翻译已完成",
    official_ready: "官方字幕已加载",
    cancelled: "已取消生成字幕。",
    service_token_missing: "请在插件设置中填写服务访问令牌，然后重试。",
    service_token_invalid: "服务访问令牌无效，请重新填写。",
    service_key_missing: "字幕服务器尚未配置 OpenAI Key，请联系管理员。",
    no_key: "请配置字幕服务凭证和服务端密钥，或在弹窗中保存自己的 OpenAI Key。",
    permission: "请在扩展弹窗重新保存密钥，并允许访问 OpenAI。",
    auth: "OpenAI 拒绝了密钥，请在扩展弹窗更换密钥后重新开启翻译。",
    busy: "其他翻译请求正在进行，请稍后点击重试。",
    daily_limit: "字幕服务器已达到每日翻译次数上限。",
    rate_limit: "OpenAI 返回用量或频率限制，请检查 API 额度或稍后再试。",
    network: "暂时无法连接 OpenAI。",
    api: "OpenAI 暂时未能返回译文。",
    invalid: "这段字幕无法翻译。"
  };

  function bounded(value, min, max, fallback) {
    return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
  }

  const assetReasons = {
    restore_failed: "Netflix 未能恢复原先的主字幕，可在播放器的字幕菜单重新选择。",
    image_source: "这条原字幕只有图片。请选择有完整文本的原字幕来翻译。",
    incomplete_track: "只读到少量字幕或影片开头的片段，尚未取得完整对白轨。",
    no_link: "尚未看到此轨的字幕文件。可刷新影片页，让扩展从播放器启动时开始识别。",
    needs_dialogue: "出现可核对的原字幕对白后，扩展会自动重试。",
    dialogue_unconfirmed: "已尝试核对对白，仍无法确认所选字幕轨。可重新选择这条字幕再试。",
    waiting_target_dialogue: "等待下一句主字幕对白，届时会自动再次读取所选轨道。",
    target_unverified: "无法确认所选字幕文件。可在 Netflix 的「字幕」栏暂时选中该语言，出现对白后重试。",
    fetch_failed: "发现了字幕链接，但浏览器未能读取文件。可刷新影片页后重试。",
    invalid_file: "读取到了响应，但其中没有受支持的完整文本时间轴。",
    track_changed: "影片或原字幕已切换，正在重新确认字幕。",
    language_mismatch: "文件标注的语言与所选字幕轨不一致。",
    ambiguous_files: "发现多个字幕文件，当前对白无法区分。请在下一句对白出现时重试。",
    identity_mismatch: "候选文件与当前原字幕的语言或播放时间不符。"
  };

  function mount({ shadow, getVideoId, saveSettings, onUpdate }) {
    const config = root.NetflixSubtitleConfig;
    const defaults = config.DEFAULT_SETTINGS;
    const controls = document.createElement("section");
    controls.className = "translation-controls";
    controls.innerHTML = `
      <details id="nch-secondary" name="nch-panel" open>
        <summary>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M6 11h3m3 0h6M6 15h6m3 0h3"/></svg>
          第二字幕<small id="nch-selected"></small>
        </summary>
        <div class="group-body">
          <div class="field">
            <label for="nch-translate-target">字幕语言</label>
            <select id="nch-translate-target"></select>
          </div>
          <div class="field" id="nch-source-row">
            <label for="nch-translate-source">翻译来源</label>
            <select id="nch-translate-source">
              <option value="original">原语言（自动）</option><option value="current">Netflix 当前字幕</option>
              <option value="en">英语</option><option value="th">泰语</option>
            </select>
          </div>
          <div class="subtitle-actions">
            <button type="button" class="accent" id="nch-translate-start">开始 AI 翻译</button>
            <button type="button" id="nch-translate-stop" aria-label="关闭第二字幕" hidden>关闭</button>
            <p class="translation-status" role="status" hidden></p>
          </div>
          <p id="nch-billing" hidden>AI 翻译会向 OpenAI 发送片名和字幕，按量计费。</p>
        </div>
      </details>
      <details id="nch-style" name="nch-panel">
        <summary>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18 8 5l5 13M5 13h6m10 5v-7m0 3.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z"/></svg>
          字幕样式<small id="nch-style-summary"></small>
        </summary>
        <div class="group-body">
          <div class="field">
            <label for="nch-translate-side">位置</label><select id="nch-translate-side">
              <option value="above">原字幕上方</option><option value="below">原字幕下方</option>
            </select>
          </div>
          <div class="field"><label for="nch-translate-height">高度微调</label>
            <div class="slider"><input type="range" id="nch-translate-height" min="-25" max="25" step="1"><output class="value" for="nch-translate-height"></output></div></div>
          <div class="field"><label for="nch-translate-size">字号</label>
            <div class="slider"><input type="range" id="nch-translate-size" min="16" max="72" step="1"><output class="value" for="nch-translate-size"></output></div></div>
        </div>
      </details>
      <details id="nch-quality" name="nch-panel">
        <summary>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>
          播放清晰度
        </summary>
        <div class="group-body">
          <div class="field"><label for="nch-quality-choice">目标画质</label><select id="nch-quality-choice"></select></div>
          <p id="nch-quality-status" role="status"></p>
          <a href="https://www.netflix.com/settings/playback" target="_blank" rel="noopener noreferrer">Netflix 播放设置 ↗</a>
        </div>
      </details>`;
    shadow.getElementById("watch-controls").prepend(controls);
    const secondaryControls = controls.querySelector("#nch-secondary");
    const styleControls = controls.querySelector("#nch-style");
    const selectedLabel = controls.querySelector("#nch-selected");
    const styleSummary = controls.querySelector("#nch-style-summary");
    const billing = controls.querySelector("#nch-billing");
    const qualityControls = controls.querySelector("#nch-quality");
    const start = controls.querySelector("#nch-translate-start");
    const stop = controls.querySelector("#nch-translate-stop");
    const sourceRow = controls.querySelector("#nch-source-row");
    const source = controls.querySelector("#nch-translate-source");
    const target = controls.querySelector("#nch-translate-target");
    const panel = shadow.getElementById("panel");
    const side = controls.querySelector("#nch-translate-side");
    const height = controls.querySelector("#nch-translate-height");
    const size = controls.querySelector("#nch-translate-size");
    const status = controls.querySelector(".translation-status");
    const layer = document.createElement("div");
    layer.className = "subtitle-layer translation-layer";
    layer.hidden = true;
    const caption = document.createElement("span");
    caption.className = "subtitle-text";
    layer.appendChild(caption);
    shadow.appendChild(layer);
    let enabledFor = null;
    let currentVideo = null;
    let displayed = { text: "", status: "off" };
    let placement = null;
    let stopStartupCheck;
    let horizontalOffset = 0;
    let fontColor = defaults.translationFontColor;
    let textBackground = "rgba(0, 0, 0, .68)";
    let imageSource = null;
    let imageSignature = "";
    let nativeElement = null;
    let nativeCue = null;
    let currentTitle = "";
    let titleWatchId = null;
    let nextTitleCheck = 0;
    let activeKind = "off";
    let activeTarget = "";
    let activeTrackId = "";
    let activeSource = defaults.translationSource;
    let pickerSignature = "";
    let nextMenuCheck = 0;
    let menuCheckUntil = 0;
    let settingsSnapshot = defaults;
    let commandRevision = 0;
    let metadataWatch = null;
    let metadataVideo = null;
    let metadataRequest = null;
    let metadata = {};
    let metadataRetry = 0;
    let primaryApplied = "";
    let primaryPending = null;
    let primaryRetry = 0;
    let secondaryApplied = "";
    let lastPairTracks, lastPairLanguage, lastPairSource;


    const quality = root.NetflixPlayerQuality.create({
      controls, panel, getVideoId, videoQuality: root.NetflixSubtitleAssets.videoQuality
    });

    function menuEnabled() {
      return settingsSnapshot.secondaryEnabled && settingsSnapshot.subtitleMenuEnabled;
    }

    function refreshMenu() {
      if (menuEnabled()) nativeMenu.update();
    }

    function readPlayerMetadata(video, watchId, requested) {
      if (watchId !== metadataWatch || video !== metadataVideo) {
        metadataRequest?.abort();
        metadataRequest = null;
        menuCheckUntil = Date.now() + 2000;
        metadataWatch = watchId;
        metadataVideo = video;
        primaryApplied = secondaryApplied = "";
        primaryPending = null;
        primaryRetry = 0;
        metadata = {};
        metadataRetry = 0;
        pickerSignature = "";
      }
      if (requested && watchId && video && video.readyState > 0 && !metadataRequest && Date.now() >= metadataRetry) {
        const aborter = new AbortController();
        metadataRequest = aborter;
        metadataRetry = Date.now() + (metadata.tracks?.length ? 10000 : 2000);
        root.NetflixSubtitleAssets.describe(video, watchId, aborter.signal).then(result => {
          if (metadataRequest === aborter && getVideoId() === watchId) {
            if (result?.tracks?.length || !metadata.tracks?.length) metadata = result || {};
            updatePickers();
            refreshMenu();
            onUpdate?.();
          }
        }).catch(() => {}).finally(() => {
          if (metadataRequest === aborter) {
            metadataRequest = null;
          }
        });
      }
      return metadata;
    }

    function readTitle(video, watchId) {
      if (watchId !== titleWatchId) {
        currentTitle = "";
        titleWatchId = watchId;
        nextTitleCheck = 0;
      }
      if (!video || currentTitle || Date.now() < nextTitleCheck) return currentTitle;
      nextTitleCheck = Date.now() + 2000;
      const scope = video.closest('.watch-video, [data-uia="player"]') || document;
      const node = scope.querySelector('[data-uia="video-title"], [data-uia="player-title"], .watch-video--title');
      const name = node?.innerText || document.title.replace(/\s*[-|–]\s*Netflix\s*$/i, "");
      currentTitle = /^(?:Netflix)?$/i.test(name.trim()) ? "" : name.replace(/\s+/g, " ").trim().slice(0, 180);
      return currentTitle;
    }

    function clearNative() {
      if (nativeElement) {
        nativeElement.track.mode = "disabled";
        for (const name of ["size", "color", "background"]) {
          nativeElement.parentElement?.style.removeProperty("--nch-online-translation-" + name);
        }
        nativeElement.remove();
        nativeElement = null;
        nativeCue = null;
      }
    }

    // A full-screen video element is painted above the document, including our shadow host.
    function renderVideoFullscreen(video, text, line) {
      if (typeof VTTCue !== "function") return;
      if (nativeElement?.parentNode !== video) {
        clearNative();
        nativeElement = document.createElement("track");
        nativeElement.kind = "captions";
        nativeElement.label = "第二字幕";
        nativeElement.srclang = activeTarget;
        nativeElement.dataset.nchTranslation = "true";
        video.appendChild(nativeElement);
        nativeElement.track.mode = "showing";
      }
      const t = video.currentTime;
      const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const literal = `<c.nch-online-translation>${escaped}</c>`;
      for (const [suffix, value] of [["size", size.value + "px"], ["color", fontColor], ["background", textBackground]]) {
        const property = "--nch-online-translation-" + suffix;
        if (video.style.getPropertyValue(property) !== value) video.style.setProperty(property, value);
      }
      // Chromium can clear a programmatic cue as a newly appended track initializes.
      if (nativeCue && nativeCue.track !== nativeElement.track) nativeCue = null;
      if (!nativeCue || nativeCue.text !== literal || t < nativeCue.startTime || t >= nativeCue.endTime) {
        if (nativeCue) nativeElement.track.removeCue(nativeCue);
        nativeCue = new VTTCue(t, displayed.nextCueTime > t && Number.isFinite(displayed.nextCueTime) ? displayed.nextCueTime : t + 1, literal);
        nativeCue.snapToLines = false;
        nativeElement.track.addCue(nativeCue);
      } else if (!Number.isFinite(displayed.nextCueTime) && nativeCue.endTime < t + 0.5) {
        nativeCue.endTime = t + 1;
      }
      const position = 50 + horizontalOffset;
      if (nativeCue.position !== position) nativeCue.position = position;
      if (nativeCue.positionAlign !== "center") nativeCue.positionAlign = "center";
      const nextLine = Math.min(96, Math.max(0, line));
      if (nativeCue.line !== nextLine) nativeCue.line = nextLine;
    }

    function showImages(track, rows, frameWidth) {
      const signature = JSON.stringify(rows.map(row => row.image));
      if (imageSource !== track || imageSignature !== signature) {
        imageSource = track;
        imageSignature = signature;
        caption.replaceChildren();
        caption.style.background = "transparent";
        caption.style.padding = "0";
        for (const row of rows) {
          const canvas = document.createElement("canvas");
          canvas.style.cssText = "display:block;margin:auto;max-width:100%;height:auto";
          canvas.width = row.width;
          canvas.height = row.height;
          caption.append(canvas);
          track.getImage(row.image).then(bitmap => {
            try {
              if (canvas.parentNode === caption) canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            } finally { bitmap.close(); }
          }).catch(() => {
            if (canvas.parentNode === caption) status.textContent = "此图片字幕无法读取。";
          });
        }
      }
      rows.forEach((row, index) => {
        caption.children[index].style.width = Math.round(frameWidth * row.width / track.width * Number(size.value) / 30) + "px";
      });
    }

    function resetPlacement() {
      stopStartupCheck?.();
      stopStartupCheck = null;
      placement = null;
    }

    function calibrate() {
      const p = placement;
      if (!p || p.calibrated || !currentVideo?.isConnected || p.video !== currentVideo
        || p.watchId !== getVideoId() || p.fullscreen !== document.fullscreenElement) return;
      const anchor = root.NetflixPlayerCaptions.measure(currentVideo, p);
      if (!anchor) return;
      const edge = p.above ? anchor.top - 8 : anchor.bottom + 8;
      // A title card at the very top is not a useful reference for dialogue.
      if (p.above && edge - p.top < Number(size.value) * 1.5) return;
      p.edge = edge;
      p.calibrated = true;
      stopStartupCheck?.();
      stopStartupCheck = null;
    }

    function placeCaption() {
      const { edge, top, bottom, above } = placement;
      const y = edge - (bottom - top) * Number(height.value) / 100;
      positionLayer(y, top, bottom, above);
    }

    function onFirstCaption() {
      if (!placement || placement.calibrated || layer.hidden) return;
      calibrate();
      if (!placement.calibrated) return;
      // Don't shift a visible line unless the reserved space is already in use.
      const { above, edge } = placement;
      const box = layer.getBoundingClientRect();
      if (above ? box.bottom > edge : box.top < edge) placeCaption();
    }

    function positionLayer(y, top, bottom, above) {
      layer.style.top = y + "px";
      // Percentages in translateY refer to the caption's own height, including wrapped lines.
      layer.style.transform = `translateY(clamp(${top - y}px, ${above ? "-100%" : "0px"}, calc(${bottom - y}px - 100%)))`;
    }

    function render() {
      const active = enabledFor && enabledFor === getVideoId();
      const text = active && displayed.text;
      const images = active && displayed.images?.length ? displayed.images : null;
      if (!images && imageSource) {
        imageSource = null;
        imageSignature = "";
        caption.replaceChildren();
        caption.style.removeProperty("background");
        caption.style.removeProperty("padding");
      }
      if ((!text && !images) || !currentVideo?.isConnected) {
        if (layoutDirty || !active || !currentVideo?.isConnected || placement?.video !== currentVideo
          || placement?.fullscreen !== document.fullscreenElement) resetPlacement();
        if (!layer.hidden) layer.hidden = true;
        if (active && currentVideo?.isConnected && document.fullscreenElement === currentVideo && nativeElement?.parentNode === currentVideo) {
          if (nativeCue?.track === nativeElement.track) nativeElement.track.removeCue(nativeCue);
          nativeCue = null;
        } else clearNative();
        return;
      }

      const above = side.value === "above";
      const offset = Number(height.value);
      if (document.fullscreenElement === currentVideo) {
        resetPlacement();
        layer.hidden = true;
        if (text) renderVideoFullscreen(currentVideo, text, (above ? 79 : 94) - offset);
        else {
          clearNative();
          status.textContent = "此浏览器只支持在播放器窗口或播放器全屏中叠加图片字幕。";
        }
        return;
      }
      clearNative();
      // Keep the same baseline across dialogue changes, gaps and control fades.
      // User offsets are relative to that baseline and never trigger remeasurement.
      const fullscreen = document.fullscreenElement;
      if (placement && (placement.video !== currentVideo || placement.watchId !== enabledFor
        || placement.fullscreen !== fullscreen || placement.above !== above)) resetPlacement();
      if (!placement || layoutDirty) {
        const frame = currentVideo.getBoundingClientRect();
        const top = Math.max(0, frame.top);
        const bottom = Math.min(window.innerHeight, frame.bottom);
        const left = Math.max(0, frame.left);
        const right = Math.min(window.innerWidth, frame.right);
        layoutDirty = false;
        if (right <= left || bottom <= top) {
          resetPlacement();
          layer.hidden = true;
          return;
        }
        if (!placement || placement.top !== top || placement.bottom !== bottom
          || placement.left !== left || placement.right !== right) {
          resetPlacement();
          placement = { video: currentVideo, watchId: enabledFor, fullscreen, above, top, bottom, left, right,
            calibrated: false, edge: top + (bottom - top) * (above ? 0.74 : 0.94) };
        }
      }
      if (!placement.calibrated) {
        calibrate();
        if (!placement.calibrated && !stopStartupCheck) {
          stopStartupCheck = root.NetflixPlayerCaptions.watchStartup?.(currentVideo, onFirstCaption);
        }
      }
      const { left, right } = placement;
      const width = right - left;
      if (images) showImages(displayed.imageTrack, images, width);
      else if (caption.textContent !== text) caption.textContent = text;
      // Keep long lines inside the video as the caption center moves sideways.
      const inset = 0.04 + Math.abs(horizontalOffset) / 100;
      layer.style.left = (left + width * (inset + horizontalOffset / 100)) + "px";
      layer.style.width = (width * (1 - 2 * inset)) + "px";
      layer.hidden = false;
      placeCaption();
    }

    function optionDetails() {
      const option = target.selectedOptions[0];
      return { kind: option?.dataset.kind || "ai", target: option?.dataset.language || defaults.translationTarget,
        trackId: option?.dataset.trackId || "" };
    }

    function syncActions() {
      const choice = optionDetails();
      const matches = enabledFor && choice.kind === activeKind && choice.target === activeTarget
        && (activeKind === "official" ? choice.trackId === activeTrackId : sourceRow.hidden || source.value === activeSource);
      const running = ["waiting", "bulk_loading", "bulk_progress", "bulk_ready", "official_ready"].includes(displayed.status);
      start.hidden = Boolean(matches && running);
      billing.hidden = sourceRow.hidden || start.hidden;
      secondaryControls.dataset.draft = String(Boolean(enabledFor && !matches));
    }

    function selectOption(kind, language, trackId = "") {
      const choices = Array.from(target.options);
      const exact = choices.find(option => option.dataset.kind === kind && option.dataset.language === language
        && (!trackId || option.dataset.trackId === trackId));
      const byLanguage = choices.find(option => option.dataset.language === language)
        || choices.find(option => config.matchOfficialLanguage([{ language: option.dataset.language }], language));
      target.value = (exact || byLanguage || choices[0])?.value || "";
      start.disabled = target.disabled = !target.selectedOptions.length;
      if (start.disabled) {
        sourceRow.hidden = billing.hidden = true;
        start.hidden = false;
        start.textContent = "暂无可用字幕";
        return;
      }
      const official = optionDetails().kind === "official";
      const convert = config.traditionalSource(metadata.tracks || [], optionDetails().target);
      sourceRow.hidden = official || Boolean(convert);
      start.textContent = official ? "加载官方字幕" : convert ? "繁体转简体" : "开始 AI 翻译";
      syncActions();
    }

    function updatePickers() {
      const available = metadata.tracks || [];
      const signature = JSON.stringify([available, settingsSnapshot.aiTranslationEnabled, settingsSnapshot.chineseConversionEnabled, settingsSnapshot.secondaryEnabled]);
      if (signature === pickerSignature) return;
      const previous = optionDetails();
      pickerSignature = signature;
      target.replaceChildren();
      function add(group, kind, language, label, id = "") {
        const option = new Option(label, kind + ":" + (id || language));
        Object.assign(option.dataset, { kind, language, trackId: id });
        group.append(option);
      }
      const official = document.createElement("optgroup");
      official.label = "Netflix 官方字幕";
      const ai = document.createElement("optgroup");
      ai.label = "AI 整轨翻译";
      for (const item of available) add(official, "official", item.language, item.label || item.language, item.id);
      for (const item of Object.values(config.LANGUAGES)) {
        if (!config.canGenerate(settingsSnapshot, available, item.code)) continue;
        if (config.traditionalSource(available, item.code)) add(official, "ai", item.code, "简体中文（繁体转换）");
        else if (!config.matchOfficialLanguage(available, item.code)) add(ai, "ai", item.code, item.label);
      }
      if (official.children.length) target.append(official);
      if (ai.children.length) target.append(ai);
      const preferredSource = enabledFor && activeKind === "ai" ? activeSource : settingsSnapshot.translationSource;
      while (source.options.length > 4) source.remove(4);
      for (const item of available) {
        if (!item.isImageBased && ![...source.options].some(option => option.value === item.language)) source.add(new Option(item.label || item.language, item.language));
      }
      source.value = [...source.options].some(option => option.value === preferredSource) ? preferredSource : "original";
      selectOption(enabledFor ? activeKind : previous.kind, enabledFor ? activeTarget : previous.target,
        enabledFor ? activeTrackId : previous.trackId);
    }

    function translate(texts, targetLanguage, context, promptInfo) {
      if (!settingsSnapshot.aiTranslationEnabled || activeKind !== "ai" || !enabledFor || enabledFor !== getVideoId()) return { ok: false, error: "permission" };
      return chrome.runtime.sendMessage({
        type: "NCH_TRANSLATE_CUES", texts, target: targetLanguage, context,
        title: (promptInfo.title || "").trim().slice(0, 180) || undefined, sourceLanguage: promptInfo.sourceLanguage
      });
    }

    async function translateTrack(track, stillActive, onProgress) {
      // Validate the actual source too. It may differ from the inventory seen
      // by the popup while Netflix was still initializing its tracks.
      const allowed = () => stillActive() && String(getVideoId()) === track.watchId
        && config.canGenerate(settingsSnapshot, [{ language: track.source }], track.target);
      if (!allowed()) return {ok:false,error:"cancelled"};
      const lookup = await chrome.runtime.sendMessage({type:"NCH_TRACK_LOOKUP", track});
      if (!lookup?.missing) return lookup;
      if (!allowed()) return {ok:false,error:"cancelled"};
      const port = chrome.runtime.connect({ name: "nch-track-generation" });
      return new Promise(resolve => {
        port.onDisconnect.addListener(() => { void chrome.runtime.lastError; resolve({ok:false,error:"network"}); });
        port.onMessage.addListener(message => {
          if (!allowed()) {
            resolve({ok:false,error:"cancelled"}); port.disconnect(); return;
          }
          if (message.entries) onProgress(message.entries);
          if (message.result) { resolve(message.result); port.disconnect(); }
        });
        port.postMessage({type:"NCH_TRACK_GENERATE", track, payer:lookup.payer});
      });
    }

    let layoutDirty = false;
    function invalidateLayout() {
      layoutDirty = true;
      if (displayed.text || displayed.images?.length) onUpdate?.();
    }
    window.addEventListener("resize", invalidateLayout);
    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(invalidateLayout) : null;
    let lastFullscreen = null;
    let lastVideo = null;
    function present(result) {
      const sameImages = (displayed.images?.length || 0) === (result.images?.length || 0)
        && (!result.images?.length || result.images.every((row, i) => row === displayed.images[i]));
      const fullscreen = document.fullscreenElement;
      const paint = result.text !== displayed.text || result.nextCueTime !== displayed.nextCueTime || !sameImages || displayed.imageTrack !== result.imageTrack
        || currentVideo !== lastVideo || fullscreen !== lastFullscreen || (fullscreen && fullscreen === currentVideo)
        || layoutDirty;
      if (currentVideo !== lastVideo) {
        resizeObserver?.disconnect();
        if (currentVideo) resizeObserver?.observe(currentVideo);
      }
      lastVideo = currentVideo;
      lastFullscreen = fullscreen;
      displayed = result;
      const progress = result.total ? `（${result.done}/${result.total} 条）` : "";
      const batches = result.status === "bulk_progress" && result.inFlight ? ` · ${result.inFlight} 批处理中` : "";
      const message = (assetReasons[result.reason] || messages[result.reason] || messages[result.status] || messages.api) + progress + batches;
      if (status.textContent !== message) {
        status.hidden = result.status === "off";
        status.dataset.error = String(!["off", "waiting", "bulk_loading", "bulk_progress", "bulk_ready", "official_ready"].includes(result.status));
        status.textContent = message;
        syncActions();
      }
      if (paint) {
        render();
        layoutDirty = false;
      }
    }
    const bulk = root.NetflixSubtitlePretranslation.createController({
      loadFile: (video, options) => root.NetflixSubtitleAssets.loadSecondary(video, options), getDialogue: root.NetflixSubtitleAssets.dialogueEvidence, translate, translateTrack, onUpdate
    });
    window.addEventListener("nch-subtitle-asset-ready", bulk.noteAsset);

    function setSettings(values) {
      const previous = settingsSnapshot;
      const settings = settingsSnapshot = { ...defaults, ...values };
      secondaryControls.hidden = !settings.secondaryEnabled;
      styleControls.hidden = !settings.secondaryEnabled || !settings.subtitleStyleEnabled;
      controls.hidden = !settings.secondaryEnabled && !settings.qualityEnabled;
      quality.update(currentVideo, getVideoId(), settings.qualityEnabled);
      if (!menuEnabled()) nativeMenu.dispose?.();
      else if (!previous.subtitleMenuEnabled || !previous.secondaryEnabled) {
        nextMenuCheck = 0;
        menuCheckUntil = Date.now() + 2000;
      }
      if (!settings.secondaryEnabled && !(settings.autoSubtitlesEnabled && settings.primarySubtitleLanguage)) {
        metadataRequest?.abort();
        metadataRequest = null;
        metadataRetry = 0;
      }
      if (["secondaryEnabled", "aiTranslationEnabled", "chineseConversionEnabled"].some(key => previous[key] !== settings[key])) {
        commandRevision++;
        secondaryApplied = "";
        nextMenuCheck = 0;
      }
      if (enabledFor && (!settings.secondaryEnabled
        || (activeKind === "ai" && !config.canGenerate(settings, metadata.tracks || [], activeTarget))
        || (previous.secondarySubtitleLanguage && !settings.secondarySubtitleLanguage))) {
        activate("off");
        secondaryApplied = "";
        bulk.update({ video: currentVideo, watchId: getVideoId(), enabled: false });
        present({ status: "off", text: "" });
      }
      updatePickers();
      if (!enabledFor) {
        const preferred = settings.translationSource;
        source.value = [...source.options].some(option => option.value === preferred) ? preferred : "original";
        selectOption("", settings.translationTarget || defaults.translationTarget);
      }
      const style = settings.subtitleStyleEnabled ? settings : defaults;
      side.value = style.translationPlacement === "below" ? "below" : "above";
      fontColor = /^#[0-9a-f]{6}$/i.test(style.translationFontColor) ? style.translationFontColor : defaults.translationFontColor;
      textBackground = style.translationBackground === false ? "transparent" : "rgba(0, 0, 0, .68)";
      layer.style.setProperty("--translation-color", fontColor);
      layer.style.setProperty("--translation-background", textBackground);
      horizontalOffset = bounded(style.translationHorizontalOffset, -25, 25, 0);
      height.value = bounded(style.translationOffset, -25, 25, defaults.translationOffset);
      size.value = bounded(style.translationFontSize, 16, 72, defaults.translationFontSize);
      previewStyle();
    }

    function moveSubtitle(key) {
      if (!settingsSnapshot.shortcutsEnabled || !settingsSnapshot.subtitleStyleEnabled
        || !enabledFor || enabledFor !== getVideoId()) return null;
      if (key === "w" || key === "s") {
        height.value = bounded(Number(height.value) + (key === "w" ? 1 : -1), -25, 25, 0);
        previewStyle();
        return { translationOffset: Number(height.value) };
      }
      if (key !== "a" && key !== "d") return null;
      horizontalOffset = bounded(horizontalOffset + (key === "d" ? 1 : -1), -25, 25, 0);
      render();
      return { translationHorizontalOffset: horizontalOffset };
    }

    function previewStyle() {
      styleSummary.textContent = (side.value === "below" ? "下方" : "上方") + " · " + size.value + " px";
      height.nextElementSibling.value = height.value + "%";
      size.nextElementSibling.value = size.value + "px";
      layer.style.setProperty("--translation-size", size.value + "px");
      render();
    }

    function applyPair(video, watchId, details) {
      if (!settingsSnapshot.autoSubtitlesEnabled || !video?.readyState || !watchId) return;
      const tracks = details.tracks || [];
      const primary = settingsSnapshot.primarySubtitleLanguage || "";
      if (!primary) primaryApplied = "";
      const first = primary && primaryApplied !== primary && config.matchOfficialLanguage(tracks, primary);
      if (first && !primaryPending && Date.now() >= primaryRetry) {
        const request = root.NetflixSubtitleAssets.setPrimary(video, watchId, first);
        primaryPending = request;
        request.then(applied => {
          if (primaryPending === request && applied) primaryApplied = primary;
        }).catch(() => {}).finally(() => {
          if (primaryPending === request) {
            primaryPending = null;
            primaryRetry = Date.now() + 1500;
          }
        });
      }
      if (!settingsSnapshot.secondaryEnabled) return;
      const language = settingsSnapshot.secondarySubtitleLanguage || "";
      if (!language) {
        if (secondaryApplied) activate("off", "", "", "");
        secondaryApplied = "";
        return;
      }
      if (!tracks.length || primaryPending) return;
      if (secondaryApplied && lastPairTracks === tracks && lastPairLanguage === language
        && lastPairSource === settingsSnapshot.translationSource) return;
      lastPairTracks = tracks;
      lastPairLanguage = language;
      lastPairSource = settingsSnapshot.translationSource;
      const selected = enabledFor === watchId && activeKind === "official"
        && tracks.find(track => track.id === activeTrackId && track.language === language);
      const official = selected || config.matchOfficialLanguage(tracks, language);
      const kind = official ? "official" : "ai";
      if (!official && (!Object.hasOwn(config.LANGUAGES, language) || !config.canGenerate(settingsSnapshot, tracks, language))) {
        secondaryApplied = "disabled";
        if (enabledFor) activate("off");
        return;
      }
      const signature = JSON.stringify([language, kind, official?.id, settingsSnapshot.translationSource]);
      if (signature === secondaryApplied) return;
      secondaryApplied = signature;
      activate(kind, official?.language || language, official?.id, settingsSnapshot.translationSource || "original");
    }

    function activate(kind, language, trackId, original) {
      enabledFor = kind === "off" ? null : getVideoId();
      activeKind = kind;
      activeTarget = language || activeTarget;
      activeTrackId = kind === "official" ? trackId || "" : "";
      activeSource = kind === "ai" ? original : "current";
      stop.hidden = !enabledFor;
      selectedLabel.textContent = enabledFor ? config.LANGUAGES[activeTarget]?.label || activeTarget : "";
      if (enabledFor) {
        if (kind === "ai") source.value = activeSource;
        selectOption(kind, activeTarget, activeTrackId);
      }
    }

    function update(video, watchId) {
      if (enabledFor && enabledFor !== watchId) {
        commandRevision++;
        enabledFor = null;
        activeKind = "off";
        selectedLabel.textContent = "";
        stop.hidden = true;
        setSettings(settingsSnapshot);
      }
      currentVideo = video;
      quality.update(video, watchId, settingsSnapshot.qualityEnabled);
      const { primarySubtitleLanguage, secondarySubtitleLanguage, secondaryEnabled, autoSubtitlesEnabled } = settingsSnapshot;
      const changed = watchId !== metadataWatch || video !== metadataVideo;
      const pairPending = autoSubtitlesEnabled && ((primarySubtitleLanguage && (changed || primaryApplied !== primarySubtitleLanguage))
        || (secondaryEnabled && secondarySubtitleLanguage && (changed || !secondaryApplied)));
      const details = readPlayerMetadata(video, watchId, (secondaryEnabled && !panel.hidden && secondaryControls.open) || pairPending);
      applyPair(video, watchId, details);
      if (watchId && menuEnabled() && Date.now() >= nextMenuCheck && (Date.now() <= menuCheckUntil || nativeMenu.mounted?.())) {
        nativeMenu.update();
        nextMenuCheck = Date.now() + 350;
      }
      // Netflix initializes the media and its own tracks first. A user's
      // early subtitle choice stays pending until the media metadata exists.
      const readyVideo = video?.readyState > 0 ? video : null;
      const result = bulk.update({ video: readyVideo, watchId, source: activeSource, target: activeTarget, kind: activeKind,
        trackId: activeTrackId, enabled: Boolean(enabledFor), title: enabledFor && activeKind === "ai" && readyVideo ? details.title || readTitle(video, watchId) : "" });
      present(enabledFor && !readyVideo ? { status: "waiting", text: "" } : result);
      return result.nextCueTime ?? Infinity;
    }

    // A loaded track is driven by media events and its next cue boundary.
    // Only discovery, pending jobs and visible controls need another poll.
    function needsUpdate() {
      if (!panel.hidden && ((settingsSnapshot.secondaryEnabled && secondaryControls.open)
        || (settingsSnapshot.qualityEnabled && qualityControls.open))) return true;
      if (menuEnabled() && (Date.now() <= menuCheckUntil || nativeMenu.mounted?.())) return true;
      if (settingsSnapshot.autoSubtitlesEnabled && settingsSnapshot.primarySubtitleLanguage && primaryApplied !== settingsSnapshot.primarySubtitleLanguage) {
        if (primaryPending || (Date.now() >= primaryRetry && Date.now() >= metadataRetry)) return true;
      }
      if (!settingsSnapshot.secondaryEnabled) return false;
      if (settingsSnapshot.autoSubtitlesEnabled && settingsSnapshot.secondarySubtitleLanguage && !secondaryApplied) {
        return !primaryPending && (metadata.tracks?.length > 0 || Date.now() >= metadataRetry);
      }
      if (!enabledFor) return false;
      if (displayed.status === "bulk_unavailable") return bulk.needsRetry();
      return ["waiting", "bulk_loading", "bulk_progress"].includes(displayed.status);
    }

    function getState() {
      const watchId = getVideoId();
      const enabled = Boolean(watchId && enabledFor === watchId);
      // This path serves an open native subtitles menu or the extension popup.
      const details = settingsSnapshot.secondaryEnabled && metadataWatch === watchId ? readPlayerMetadata(currentVideo, watchId, true) : {};
      const available = details.tracks || [];
      return { ok: true, watchId, enabled, kind: enabled ? activeKind : "off", mode: "whole",
        source: enabled && activeKind === "ai" ? activeSource : source.value, target: enabled ? activeTarget : optionDetails().target,
        language: enabled ? activeTarget : "", trackId: enabled ? activeTrackId : "",
        currentLanguage: details.currentLanguage || "", currentTrackId: details.currentTrackId || "",
        aiTranslationEnabled: settingsSnapshot.aiTranslationEnabled, chineseConversionEnabled: settingsSnapshot.chineseConversionEnabled,
        available, inventoryReady: Boolean(available.length),
        status: enabled ? displayed.status : "off", reason: enabled ? displayed.reason || "" : "",
        languageMismatch: enabled ? displayed.languageMismatch : undefined,
        statusText: enabled ? status.textContent : messages.off,
        inFlight: enabled ? displayed.inFlight || 0 : 0,
        done: enabled ? displayed.done || 0 : 0, total: enabled ? displayed.total || 0 : 0 };
    }

    async function setFromPopup(message) {
      const watchId = getVideoId();
      if (!watchId || message.watchId !== watchId) return { ok: false, error: "not_watch" };
      const kind = message.kind || (message.enabled ? "ai" : "off");
      if (kind !== "off" && !settingsSnapshot.secondaryEnabled) return { ok: false, error: "disabled" };
      if (!["official", "ai", "off"].includes(kind)) return { ok: false, error: "invalid" };
      const revision = ++commandRevision;
      const available = getState().available;
      const requested = message.target;
      const official = available.find(item => item.language === requested && (!message.trackId || item.id === message.trackId));
      const original = message.source || source.value || "original";
      if (kind === "official" && !official) return { ok: false, error: "invalid" };
      if (kind === "ai" && !config.canGenerate(settingsSnapshot, available, requested)) return { ok: false, error: "disabled" };
      if (kind === "ai" && (!Object.hasOwn(config.LANGUAGES, requested) || config.matchOfficialLanguage(available, requested)
        || (!["original", "current", "en", "th"].includes(original) && !available.some(item => item.language === original)))) {
        return { ok: false, error: "invalid" };
      }
      {
        const preferences = { secondarySubtitleLanguage: kind === "off" ? "" : requested };
        if (kind !== "off") Object.assign(preferences, { translationTarget: requested, translationMode: "whole" });
        if (kind === "ai") preferences.translationSource = original;
        try { await saveSettings(preferences); } catch { return { ok: false, error: "preferences" }; }
        if (revision === commandRevision) settingsSnapshot = { ...settingsSnapshot, ...preferences };
      }
      if (getVideoId() !== watchId) return { ok: false, error: "not_watch" };
      if (revision !== commandRevision) return getState();
      // An explicit retry restarts discovery after a failed read without restarting a healthy job.
      if (enabledFor && !["bulk_loading", "bulk_progress", "bulk_ready", "official_ready"].includes(displayed.status)) {
        bulk.update({ video: currentVideo, watchId, enabled: false, kind: activeKind, source: activeSource,
          target: activeTarget, trackId: activeTrackId });
      }
      secondaryApplied = kind === "off" ? "" : JSON.stringify([requested, kind, official?.id, settingsSnapshot.translationSource]);
      activate(kind, requested, official?.id, original);
      update(metadataWatch === watchId ? currentVideo : null, watchId);
      onUpdate?.();
      refreshMenu();
      return getState();
    }

    const nativeMenu = root.NetflixSecondarySubtitleMenu.create({ document, getState,
      onSelect: choice => setFromPopup({ ...choice, watchId: getVideoId(), enabled: choice.kind !== "off" }) });
    for (const event of ["pointerover", "pointerup", "focusin", "keyup"]) {
      window.addEventListener(event, () => { if (menuEnabled()) menuCheckUntil = Date.now() + 2000; }, { capture: true, passive: true });
    }
    target.addEventListener("change", () => {
      const choice = optionDetails();
      selectOption(choice.kind, choice.target, choice.trackId);
    });
    source.addEventListener("change", syncActions);
    start.addEventListener("click", () => setFromPopup({ ...optionDetails(), watchId: getVideoId(), enabled: true, source: source.value }));
    stop.addEventListener("click", () => setFromPopup({ kind: "off", watchId: getVideoId(), enabled: false }));
    side.addEventListener("change", () => saveSettings({ translationPlacement: side.value }));
    for (const [input, key] of [[height, "translationOffset"], [size, "translationFontSize"]]) {
      input.addEventListener("input", previewStyle);
      input.addEventListener("change", () => saveSettings({ [key]: Number(input.value) }));
    }

    status.textContent = messages.off;
    setSettings(defaults);
    return { update, needsUpdate, setSettings, getState, setFromPopup, moveSubtitle };
  }

  root.NetflixSubtitlePlayerTranslation = Object.freeze({ mount });
})(globalThis);
