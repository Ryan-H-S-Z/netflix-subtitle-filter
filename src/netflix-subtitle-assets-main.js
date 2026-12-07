(function observeSubtitleAssets(win) {
  "use strict";

  const requestType = "NCH_GET_SUBTITLE_ASSET";
  const replyType = "NCH_SUBTITLE_ASSET";
  const observed = new Map();
  const captures = new Map();
  const imageUrls = new Map();
  const maxFileBytes = 4 * 1024 * 1024;
  let nextCapture = 0;
  let currentId = null;
  let since = 0;
  let temporary = null;
  let observation = null;

  function watchId() {
    return win.location.pathname.match(/^\/watch\/(\d+)(?:\/|$)/)?.[1] || "";
  }

  function activeTitle() {
    const id = watchId();
    if (id !== currentId) {
      observation?.stop();
      observed.clear();
      captures.clear();
      imageUrls.clear();
      temporary = null;
      const navigation = win.performance.getEntriesByType("navigation")[0];
      since = currentId === null && navigation && new URL(navigation.name).pathname === win.location.pathname
        ? 0 : win.performance.now();
      currentId = id;
    }
    return id;
  }

  function captionUrl(value) {
    if (typeof value !== "string" || !/^(?:https:\/\/|\/[^/])/i.test(value) || value.length > 8192) return null;
    try {
      const url = new URL(value, win.location.href);
      if (url.username || url.password || url.protocol !== "https:") return null;
      return url.origin === win.location.origin || /(?:^|\.)nflxvideo\.net$/i.test(url.hostname)
        ? url.href : null;
    } catch { return null; }
  }

  function isCaptionType(type) {
    return /^(?:text\/(?:vtt|srt)|application\/(?:webvtt|ttml\+xml|dfxp\+xml|x-subrip))(?:;|$)/i.test(type || "");
  }

  function genericTextType(type) {
    return /^(?:$|(?:application\/(?:octet-stream|xml)|text\/(?:plain|xml))(?:;|$))/i.test(type || "");
  }

  function isZipType(type) {
    return /^application\/(?:zip|x-zip(?:-compressed)?)(?:;|$)/i.test(type || "");
  }

  function isCaptionFilename(url) {
    const path = new URL(url).pathname;
    return /\.(?:webvtt|vtt|dfxp|ttml|srt)$/i.test(path)
      || /\/(?:timedtext|subtitles)\/[^/]+\.xml$/i.test(path);
  }

  function timedResource(url, type) {
    if (isCaptionType(type) || isCaptionFilename(url)) return true;
    const address = new URL(url);
    return /^(?:text|application)\/xml(?:;|$)/i.test(type || "")
      && address.pathname === "/" && /(?:^|\.)nflxvideo\.net$/i.test(address.hostname);
  }

  function selectedId(entry) {
    const id = entry?.trackId ?? entry?.new_track_id ?? entry?.newTrackId ?? entry?.id;
    return ["number", "string"].includes(typeof id) ? String(id).slice(0, 256) : "";
  }

  function clearTextProfile(profile) {
    return typeof profile === "string" && /^(?:webvtt|vtt|dfxp|ttml|srt)(?:[-_.]|$)/i.test(profile)
      && !/(?:^|[-_.])(?:enc|encrypted|drm)(?:[-_.]|$)/i.test(profile);
  }

  function imageProfile(profile) {
    return /^(?:simplesdh(?:i|[0-9]+)?|nflx-cmisc|imsc[0-9]*-image|ttml[0-9]*-image)(?:[-_.]|$)/i.test(profile || "");
  }

  function imageBased(track) {
    if (!track) return false;
    if (track.isImageBased === true || track.isImage === true || imageProfile(track.contentProfile || track.profile)) return true;
    const profiles = Object.keys(track.ttDownloadables || {}).concat(Object.keys(track.downloadableIds || {}));
    const formats = Object.values(track.downloadables || {});
    return (profiles.some(imageProfile) || formats.some(item => item?.isImage === true))
      && !profiles.some(clearTextProfile) && !formats.some(item => clearTextProfile(item?.profile || item?.contentProfile));
  }

  // Only descend through a selected text track's named download fields. CDN
  // maps can use server IDs as keys, while array entries carry their own URL.
  function trackDownloads(entry, add, ids, image = false) {
    if (!entry || imageBased(entry) !== image || entry.isEncrypted || entry.isDrm) return;
    const evidence = image ? "image" : "track";
    const profileAllowed = image ? imageProfile : clearTextProfile;
    function endpoints(values) {
      if (!values) return;
      if (typeof values === "string") { add(values, evidence); return; }
      if (typeof values !== "object") return;
      if (values.url || values.src) { add(values.url || values.src, evidence); return; }
      for (const value of Object.values(values).slice(0, 12)) {
        add(typeof value === "string" ? value : value?.url || value?.src, evidence);
      }
    }
    function addId(raw) {
      if ((typeof raw === "string" || Number.isSafeInteger(raw)) && /^[0-9]{5,20}$/.test(String(raw))) ids.add(String(raw));
    }
    function item(profile, data) {
      if (!data || (!profileAllowed(profile) && !(image && data.isImage === true)) || data.isEncrypted || data.isDrm) return;
      addId(data.downloadableId ?? data.downloadable_id);
      endpoints(data.url);
      endpoints(data.urls);
      endpoints(data.downloadUrls);
    }
    const profile = entry.contentProfile || entry.profile;
    if (!profile || profileAllowed(profile)) {
      endpoints(entry.src);
      endpoints(entry.url);
      endpoints(entry.urls);
      endpoints(entry.downloadUrls);
      if (profile) addId(entry.downloadableId ?? entry.downloadable_id);
    }
    for (const group of [entry.ttDownloadables, entry.downloadables]) {
      if (!group || typeof group !== "object") continue;
      const formats = Object.entries(group).slice(0, 20);
      if (image) formats.sort((a, b) => (Number(b[1]?.height) || 0) - (Number(a[1]?.height) || 0));
      for (const [key, data] of formats) {
        item(data?.contentProfile || data?.profile || key, data);
      }
    }
    const profileIds = entry.downloadableIds || entry.downloadable_ids;
    if (profileIds && typeof profileIds === "object") {
      for (const [key, value] of Object.entries(profileIds).slice(0, 20)) {
        if (profileAllowed(key)) addId(value);
      }
    }
  }

  function matchesDownloadId(raw, ids) {
    if (!ids.size) return false;
    const url = new URL(raw);
    if (!/(?:^|\.)nflxvideo\.net$/i.test(url.hostname) || /\.(?:mp4|m4[asv]|webm|ts|mpd)$/i.test(url.pathname)) return false;
    for (const key of ["downloadableId", "downloadable_id"]) {
      if (ids.has(url.searchParams.get(key))) return true;
    }
    return url.pathname.split("/").some(segment => ids.has(segment.replace(/\.(?:vtt|webvtt|ttml|dfxp|srt)$/i, "")));
  }

  function languageOf(track) {
    const code = track?.bcp47 || track?.language || "";
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(code) || /^(?:und|zxx)(?:-|$)/i.test(code)) return "";
    return code.toLowerCase().replace(/^[a-z]{3}(?=-|$)/, base => new Intl.Locale(base).language);
  }

  function offTrack(track) {
    return !!track && (track.isNoneTrack || /^(?:off|none)$/i.test(selectedId(track))
      || /^(?:off|關閉|关闭|ปิด|オフ|끄기|aus|désactivé|desactivado|desligado)$/i.test(String(track.displayName || "").trim()));
  }

  function selectable(track, allowImages = false) {
    return !!selectedId(track) && !!languageOf(track) && (allowImages || !imageBased(track)) && !track.isEncrypted && !track.isDrm;
  }

  function playerTrack(id) {
    const api = win.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
    const sessions = api?.getAllPlayerSessionIds?.() || [];
    if (sessions.length > 16) return null;
    let found = null;
    for (const session of sessions.slice(0, 16)) {
      const player = api.getVideoPlayerBySessionId(session);
      if (String(player?.getMovieId?.()) !== id) continue;
      if (found) return null;
      // The player can give its Off menu row a real BCP-47 language and
      // isNoneTrack=false. It is not an alternate subtitle variant.
      const realTrack = track => track && !offTrack(track) && !track.isForcedNarrative && track.isForced !== true
        && !/\bforced\b|\[fn\]|强制|強制|บังคับ/i.test(track.displayName || "")
        && ![track.trackType, track.rawTrackType, track.subType].some(value => /^(?:forced|forced[-_ ]?narrative)$/i.test(value || ""));
      const allTracks = (player.getTimedTextTrackList?.() || []).slice(0, 100);
      const tracks = allTracks.filter(realTrack);
      const selected = player.getTimedTextTrack?.() || player.getCurrentTimedTextTrack?.();
      const active = realTrack(selected) ? selected : null;
      const key = selectedId(active);
      const matches = key ? tracks.filter(track => selectedId(track) === key) : [];
      const listed = matches.length === 1 ? matches[0] : null;
      const unique = entries => {
        const codes = new Set(entries.map(languageOf).filter(Boolean));
        return codes.size === 1 ? [...codes][0] : "";
      };
      const audio = (player.getAudioTrackList?.() || []).slice(0, 100);
      const originalLanguage = unique(audio.filter(track => track.isOriginal === true || track.isOriginalLanguage === true
        || /[\[(](?:original|原始|原版|原文|ต้นฉบับ)[\])]/i.test(track.displayName || "")));
      const defaultLanguage = unique(tracks.filter(track => track.isDefault === true || track.isDefaultTrack === true));
      const language = languageOf(active) || languageOf(listed);
      found = { session, player, allTracks, tracks, selected, language, originalLanguage, defaultLanguage, active, listed };
    }
    return found;
  }

  function currentTrackId(id) {
    try { return selectedId(playerTrack(id)?.active); }
    catch { return ""; } // The response can finish before the player API is ready.
  }

  function requestedLanguageMatches(actual, wanted) {
    if (!actual || actual.split("-")[0] !== wanted.split("-")[0]) return false;
    if (wanted.startsWith("zh-")) {
      const script = code => /-(?:hans|cn|sg|my)(?:-|$)/.test(code) ? "hans"
        : /-(?:hant|tw|hk|mo)(?:-|$)/.test(code) ? "hant" : "";
      if (script(wanted)) return script(wanted) === script(actual);
    }
    return true;
  }

  function resolveTrack(state, language, trackId, allowImages = false) {
    const wanted = languageOf({ language });
    if (!wanted || !state?.tracks.length || !(state.player.getTimedTextTrack || state.player.getCurrentTimedTextTrack)) {
      return { status: "unsupported" };
    }
    const supported = state.tracks.filter(track => selectable(track, allowImages));
    const matching = supported.filter(track => (!trackId || selectedId(track) === trackId) && requestedLanguageMatches(languageOf(track), wanted));
    if (!matching.length) {
      const complete = state.tracks.every(track => selectedId(track) && languageOf(track));
      // A generic zh entry can be disambiguated by its visible menu label.
      const generic = wanted.startsWith("zh-") && supported.some(track => languageOf(track) === "zh");
      return { status: complete && !generic ? "unavailable" : "unsupported" };
    }
    function rank(track) {
      const assistive = /(?:^|\W)(?:sdh|cc|assistive|commentary)(?:\W|$)/i.test(
        [track.trackType, track.rawTrackType, track.subType, track.displayName].join(" "));
      return (assistive ? 0 : 2) + (languageOf(track) === wanted ? 1 : 0);
    }
    const best = matching.find(track => selectedId(track) === selectedId(state.active))
      || matching.reduce((a, b) => rank(b) > rank(a) ? b : a);
    const targetId = selectedId(best);
    if (state.tracks.filter(track => selectedId(track) === targetId).length !== 1) return { status: "unsupported" };
    return { best, targetId };
  }

  function checkTemporary(job) {
    if (temporary !== job) return;
    try {
      const state = activeTitle() === job.watchId && playerTrack(job.watchId);
      if (!state || state.session !== job.session) { temporary = null; return; }
      const current = selectedId(state.selected);
      if (current === job.appliedId) job.seen = true;
      if (current !== job.appliedId && (current !== job.previousId || job.seen)) {
        temporary = null; // The user selected another subtitle, or restoration completed.
        return;
      }
      if (Date.now() >= job.releaseAt) job.releasing = true;
      if (job.releasing && current === job.appliedId && (job.restoreAttempts || 0) < 3
        && (!job.restoreIssued || Date.now() - job.lastRestoreAt >= 800)) {
        const prior = state.allTracks.filter(track => selectedId(track) === job.previousId);
        if (prior.length !== 1 || activeTitle() !== job.watchId) { temporary = null; return; }
        job.restoreIssued = true;
        job.lastRestoreAt = Date.now();
        job.restoreAttempts = (job.restoreAttempts || 0) + 1;
        try { Promise.resolve(state.player.setTimedTextTrack(prior[0])).catch(() => { job.restoreIssued = false; }); }
        catch { job.restoreIssued = false; }
        if (selectedId(playerTrack(job.watchId)?.selected) === job.previousId) temporary = null;
      }
    } catch { /* A subsequent observation can see the stable player. */ }
    if (Date.now() > job.releaseAt + 2000) temporary = null;
  }

  function temporarySelection(id, command) {
    if (command.action === "release") {
      if (observation?.job.token === command.token) observation.stop();
      if (!temporary || temporary.token !== command.token || temporary.watchId !== id) return { status: "released" };
      temporary.releasing = true;
      checkTemporary(temporary);
      if (temporary && temporary.restoreAttempts >= 3 && !temporary.restoreIssued) return { status: "restore_failed" };
      return { status: temporary ? "pending" : "released" };
    }
    if (temporary) return { status: "busy" };
    if (typeof command.token !== "string" || !/^[a-z0-9-]{8,64}$/i.test(command.token)) return { status: "unsupported" };
    const state = playerTrack(id);
    const { best, targetId, status } = resolveTrack(state, command.language, command.trackId, command.allowImages === true);
    if (!best) return { status };
    const previousId = selectedId(state.selected);
    if (!previousId || state.allTracks.filter(track => selectedId(track) === previousId).length !== 1
      || typeof state.player.setTimedTextTrack !== "function") return { status: "unsupported" };
    // To reload an already selected track, use the player's Off choice and
    // immediately restore the original once Netflix acknowledges that choice.
    const off = state.allTracks.filter(track => offTrack(track) && selectedId(track));
    const reload = previousId === targetId;
    const applied = reload ? (off.length === 1 && off[0]) : best;
    if (!applied) return { status: "unsupported" };
    const job = { token: command.token, watchId: id, session: state.session, previousId,
      targetId, image: imageBased(best), appliedId: selectedId(applied), releaseAt: Date.now() + 3000, releasing: reload, reload };
    temporary = job;
    observeSelection(job);
    try {
      Promise.resolve(state.player.setTimedTextTrack(applied)).catch(() => { job.releasing = true; });
    } catch {
      if (selectedId(playerTrack(id)?.selected) === previousId) {
        observation?.stop();
        temporary = null;
        return { status: "unsupported" };
      }
      job.releasing = true;
    }
    function observe() {
      if (temporary !== job) return;
      checkTemporary(job);
      if (temporary === job) win.setTimeout(observe, 75);
    }
    observe();
    return { status: "started", targetId, reload };
  }

  function describe(id, onlyLanguages, secondary) {
    const state = playerTrack(id);
    const advertised = (state?.tracks || []).filter(track => selectable(track, true)).map(track => ({
      id: selectedId(track), language: languageOf(track), label: String(track.displayName || languageOf(track)).slice(0, 128),
      ...(imageBased(track) ? { isImageBased: true } : {})
    }));
    let track = state;
    const borrowed = temporary?.watchId === id && temporary.session === state?.session
      && selectedId(state.selected) === temporary.appliedId;
    if (secondary || borrowed) {
      const chosen = secondary ? resolveTrack(state, secondary.language, secondary.trackId, secondary.allowImages === true).best
        : state.tracks.find(entry => selectedId(entry) === temporary.previousId);
      const language = languageOf(chosen);
      // The selected descriptor can contain download URLs omitted from the menu entry.
      const selected = chosen && selectedId(state?.active) === selectedId(chosen) ? state.active : chosen;
      track = { ...state, active: selected, listed: chosen, language };
    }
    const languages = {
      language: track?.language || "", originalLanguage: track?.originalLanguage || "",
      defaultLanguage: track?.defaultLanguage || "", trackId: selectedId(track?.active), tracks: advertised,
      displayed: !!track?.active && selectedId(state?.active) === selectedId(track.active)
    };
    if (onlyLanguages || (secondary && !track?.active)) return { ...languages, candidates: [] };
    const candidates = new Map();
    const add = (raw, evidence) => {
      const url = captionUrl(raw);
      if (url && candidates.size < 5 && !candidates.has(url)) candidates.set(url, { url, evidence });
    };
    const ids = new Set();
    const image = secondary?.allowImages === true && imageBased(track?.active);
    for (const entry of [track?.active, track?.listed]) trackDownloads(entry, add, ids, image);
    const resources = win.performance.getEntriesByType("resource").slice(-500).reverse()
      .filter(entry => entry.startTime >= since && (isCaptionType(entry.contentType) || genericTextType(entry.contentType)
        || (image && isZipType(entry.contentType))))
      .map(entry => ({ url: captionUrl(entry.name), type: entry.contentType })).filter(entry => entry.url);
    for (const { url } of resources) {
      if (matchesDownloadId(url, ids)) add(url, image ? "image" : "track");
    }
    if (image) {
      for (const [url, owner] of imageUrls) if (owner === languages.trackId) add(url, "image");
      return { ...languages, candidates: [...candidates.values()] };
    }
    for (const [url, owner] of [...observed].reverse()) {
      if ((!secondary || languages.displayed) && (!owner || owner === languages.trackId)) add(url, "dialogue");
    }
    for (const { url, type } of resources) {
      if ((!secondary || languages.displayed) && timedResource(url, type)) add(url, "dialogue");
    }
    const captured = [...captures].reverse().map(([captureId, file]) => ({
      captureId, evidence: "captured", uniqueTrack: file.requested.has(languages.trackId)
    }));
    return { ...languages, candidates: [...candidates.values()].filter(x => x.evidence === "track")
      .concat(captured, [...candidates.values()].filter(x => x.evidence !== "track")) };
  }

  function remember(id, url, type, ttmlDocument = false) {
    if (!id || id !== activeTitle()) return;
    const safe = captionUrl(url);
    if (!safe || !(isCaptionType(type) || (genericTextType(type) && (ttmlDocument || isCaptionFilename(safe))))) return;
    observed.set(safe, currentTrackId(id));
    if (observed.size > 8) observed.delete(observed.keys().next().value);
  }

  function completeResponse(status, range) {
    if (!range) return status === 200;
    const match = /^bytes 0-(\d+)\/(\d+)$/i.exec(range);
    return (status === 200 || status === 206) && match && Number(match[1]) + 1 === Number(match[2]);
  }

  function eligible(id, raw, type, size) {
    const url = captionUrl(raw);
    if (!id || id !== activeTitle() || !url || Number(size) > maxFileBytes) return false;
    const { hostname, pathname } = new URL(url);
    if (!/(?:^|\.)nflxvideo\.net$/i.test(hostname) || /\/range(?:\/|$)|\.(?:mp4|m4[asv]|webm|ts|mpd)$/i.test(pathname)) return false;
    if (isCaptionType(type) || (genericTextType(type) && isCaptionFilename(url))) return true;
    if (/^(?:text|application)\/xml(?:;|$)/i.test(type || "")) return true;
    return pathname === "/" && genericTextType(type);
  }

  function rememberImage(id, raw, type, size, job, bytes) {
    if (!job?.image || job.watchId !== id || id !== activeTitle() || size > 32 * 1024 * 1024 || Date.now() > job.releaseAt) return;
    const url = captionUrl(raw);
    if (!url || !/(?:^|\.)nflxvideo\.net$/i.test(new URL(url).hostname)) return;
    const path = new URL(url).pathname;
    const typed = isZipType(type) || (genericTextType(type) && /\.zip$/i.test(path));
    // An opaque subtitle endpoint may return octet-stream. Check only the ZIP
    // signature for an explicit image-track request on the CDN root itself.
    const signature = !typed && path === "/" && genericTextType(type) && bytes?.byteLength >= 4
      && bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4;
    if (!typed && !signature) return;
    imageUrls.set(url, job.targetId);
    if (imageUrls.size > 6) imageUrls.delete(imageUrls.keys().next().value);
    win.dispatchEvent(new Event("nch-subtitle-asset-ready"));
  }

  function captionPrefix(text) {
    return /^\s*(?:WEBVTT(?:\s|$)|(?:\d+[ \t]*\r?\n)?\d{1,3}:\d\d:\d\d[,.]\d+\s*-->)/.test(text)
      || /^\s*(?:<\?xml\s[^?]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?tt(?=[\s/>])/.test(text);
  }

  function decoder(bytes) {
    const codec = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
    return new TextDecoder(codec, { fatal: true });
  }

  function hasPrefix(bytes) {
    try { return captionPrefix(decoder(bytes).decode(bytes.subarray(0, 2048), { stream: true })); }
    catch { return false; }
  }

  function retain(id, text, job) {
    if (id !== activeTitle() || observation?.job !== job || Date.now() > job.releaseAt
      || !text || text.length > maxFileBytes || !captionPrefix(text.slice(0, 2048))) return;
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > maxFileBytes) return;
    let file = [...captures.values()].find(entry => entry.text === text);
    if (!file) {
      const cost = Math.max(bytes, text.length * 2);
      let total = cost;
      for (const entry of captures.values()) total += entry.cost;
      while (captures.size && (total > 2 * maxFileBytes || captures.size >= 3)) {
        const oldest = captures.keys().next().value;
        total -= captures.get(oldest).cost;
        captures.delete(oldest);
      }
      file = { text, requested: new Set(), cost };
      captures.set(String(++nextCapture), file);
    } else if (file.requested.has(job.targetId)) {
      return;
    }
    file.requested.add(job.targetId);
    win.dispatchEvent(new Event("nch-subtitle-asset-ready"));
  }

  async function captureXhr(id, xhr, type, size, job) {
    if (!eligible(id, xhr.responseURL, type, size)) return;
    if (xhr.responseType === "arraybuffer" && xhr.response && xhr.response.byteLength <= maxFileBytes) {
      const bytes = new Uint8Array(xhr.response);
      if (hasPrefix(bytes)) retain(id, decoder(bytes).decode(bytes), job);
    } else if ((xhr.responseType === "text" || xhr.responseType === "") && size > 0) {
      retain(id, xhr.responseText, job);
    } else if (xhr.responseType === "document" && xhr.response?.documentElement?.localName === "tt") {
      if (size > 0) retain(id, new XMLSerializer().serializeToString(xhr.response), job);
    } else if (xhr.responseType === "blob" && xhr.response && xhr.response.size <= maxFileBytes) {
      const blob = xhr.response;
      const prefix = new Uint8Array(await blob.slice(0, 2048).arrayBuffer());
      if (hasPrefix(prefix)) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        retain(id, decoder(bytes).decode(bytes), job);
      }
    }
  }

  async function captureFetch(id, response, type, job, readers) {
    if (job?.image) {
      const safe = captionUrl(response.url);
      const size = Number(response.headers.get("content-length"));
      if (readers.size >= 4 || !response.body || id !== activeTitle() || !genericTextType(type)
        || !safe || !/^https:\/\/[^/]*\.nflxvideo\.net\/(?:\?|$)/i.test(safe) || size > 32 * 1024 * 1024) return;
      const reader = response.clone().body.getReader();
      readers.add(reader);
      try {
        const head = new Uint8Array(4);
        let count = 0;
        while (count < head.length) {
          const { done, value } = await reader.read();
          if (done || !value?.length) return;
          const part = value.subarray(0, head.length - count);
          head.set(part, count); count += part.length;
        }
        rememberImage(id, safe, type, size, job, head);
      } finally {
        readers.delete(reader);
        reader.cancel().catch(() => {});
      }
      return;
    }
    if (readers.size >= 4 || !eligible(id, response.url, type, response.headers.get("content-length")) || !response.body) return;
    const reader = response.clone().body.getReader();
    readers.add(reader);
    try {
      let size = 0;
      let checked = false;
      const chunks = [];
      const prefix = new Uint8Array(2048);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.byteLength > maxFileBytes || id !== activeTitle()) return;
        if (!checked && size < prefix.length) {
          prefix.set(value.subarray(0, prefix.length - size), size);
          if (size + value.byteLength >= prefix.length) {
            if (!hasPrefix(prefix)) return;
            checked = true;
          }
        }
        size += value.byteLength;
        chunks.push(value);
      }
      if (!size || (!checked && !hasPrefix(prefix.subarray(0, size)))) return;
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      retain(id, decoder(bytes).decode(bytes), job);
    } finally {
      readers.delete(reader);
      reader.cancel().catch(() => {});
    }
  }

  // Resource Timing observes completed requests without opening their bodies.
  // Keep subtitle URL hints even when Netflix fills the browser timing buffer.
  // The isolated loader verifies a hinted file against the active dialogue.
  if (typeof win.PerformanceObserver === "function") {
    try {
      new win.PerformanceObserver(list => {
        const id = activeTitle();
        if (!id) return;
        for (const entry of list.getEntries()) {
          const url = captionUrl(entry.name);
          if (entry.startTime < since || !url || observed.has(url) || !timedResource(url, entry.contentType)) continue;
          observed.set(url, "");
          if (observed.size > 8) observed.delete(observed.keys().next().value);
        }
      }).observe({ type: "resource", buffered: true });
    } catch { /* The player's timed resource buffer is also checked on demand. */ }
  }

  // Netflix initializes its player with the original network functions. Only
  // temporarily observe a specific user-requested subtitle switch that could
  // not be satisfied from a track URL, native cues or Resource Timing.
  function observeSelection(job) {
    observation?.stop();
    const restore = [];
    const readers = new Set();
    const session = { job, stop() {
      if (observation !== session) return;
      observation = null;
      for (const undo of restore) undo();
      for (const reader of readers) reader.cancel().catch(() => {});
    } };
    observation = session;
    function active() {
      return observation === session && Date.now() <= job.releaseAt && activeTitle() === job.watchId;
    }
    // Switching through Off can request a separate forced-narrative file.
    // Associate a request with its selection when sent, even if it completes
    // after the player switches back to the full dialogue track.
    function requestingTarget() {
      return active() && (job.reload ? job.restoreIssued : !job.releasing);
    }
    function observe(owner, name, handler) {
      const original = owner?.[name];
      if (typeof original !== "function") return;
      // Preserve any existing wrappers, function properties and this binding.
      const wrapper = new Proxy(original, { apply: handler });
      try {
        owner[name] = wrapper;
        restore.push(() => {
          try { if (owner[name] === wrapper) owner[name] = original; } catch { /* The page may have locked it. */ }
        });
      } catch { /* Read-only page transports still support direct track links. */ }
    }
    observe(win, "fetch", (original, receiver, args) => {
      const capture = requestingTarget();
      const result = Reflect.apply(original, receiver, args);
      try {
        if (capture) result.then(async response => {
          if (!active() || !response.ok || !completeResponse(response.status, response.headers.get("content-range"))) return;
          const type = response.headers.get("content-type");
          rememberImage(job.watchId, response.url, type, Number(response.headers.get("content-length")), job);
          remember(job.watchId, response.url, type);
          await captureFetch(job.watchId, response, type, job, readers);
        }).catch(() => {});
      } catch { /* Preserve the original return value. */ }
      return result;
    });
    observe(win.XMLHttpRequest?.prototype, "send", (send, xhr, args) => {
      try {
        if (requestingTarget()) xhr.addEventListener("loadend", event => {
          try {
            if (!active() || (xhr.status !== 200 && xhr.status !== 206)) return;
            // XHR logs a CORS warning when asked directly for an unexposed header.
            const range = /^content-range:[ \t]*([^\r\n]*)/im.exec(xhr.getAllResponseHeaders())?.[1].trim();
            if (!completeResponse(xhr.status, range)) return;
            const mime = xhr.getResponseHeader("Content-Type");
            const size = Math.max(event.loaded || 0, Number(xhr.getResponseHeader("Content-Length")) || 0);
            if (job.image) {
              const head = xhr.responseType === "arraybuffer" && xhr.response?.byteLength >= 4
                ? new Uint8Array(xhr.response, 0, 4) : null;
              rememberImage(job.watchId, xhr.responseURL, mime, size, job, head);
            }
            const xml = eligible(job.watchId, xhr.responseURL, mime, size) && size > 0
              && /^(?:application|text)\/xml(?:;|$)/i.test(mime || "") && ["", "document"].includes(xhr.responseType)
              && xhr.responseXML?.documentElement?.localName === "tt";
            remember(job.watchId, xhr.responseURL, mime, xml);
            captureXhr(job.watchId, xhr, mime, size, job).catch(() => {});
          } catch { /* A completed response may no longer be readable. */ }
        }, { once: true });
      } catch { /* Preserve the original send below. */ }
      return Reflect.apply(send, xhr, args);
    });
    // Restore even if the overlay disappears before it can release its token.
    win.setTimeout(session.stop, Math.max(0, job.releaseAt - Date.now()));
  }
  // Dispatch the selection synchronously so an aborted isolated request cannot
  // leave a queued page-world operation behind. Only the confirming reads poll.
  win.addEventListener("nch-select-subtitle-track", async event => {
    if (typeof event.detail !== "string" || event.detail.length > 512) return;
    try {
      const command = JSON.parse(event.detail);
      const { id, watchId } = command;
      if (!/^[a-z0-9-]{8,64}$/i.test(id) || !watchId || watchId !== activeTitle()) return;
      let selection = { status: "unsupported" };
      try {
        if (command.action === "quality") {
          const player = playerTrack(watchId)?.player;
          if (typeof player?.getVideoTracks === "function" && typeof player.setVideoTrack === "function") {
            const tracks = player.getVideoTracks();
            const variants = Array.isArray(tracks) ? tracks.filter(t => t && ["string", "number"].includes(typeof t.trackId)
              && Number.isSafeInteger(t.height) && t.height > 0 && t.height <= 8640) : [];
            const heights = [...new Set(variants.map(t => t.height))].sort((a, b) => b - a);
            selection = { status: heights.length ? "available" : "unsupported", heights };
            if (command.height && heights.includes(command.height)) {
              const matches = variants.filter(t => t.height === command.height);
              const best = matches.reduce((a, b) => (Number(b.bitrate) || 0) > (Number(a.bitrate) || 0) ? b : a);
              const accepted = await player.setVideoTrack(best.trackId, true);
              selection.status = accepted === false ? "unsupported" : "requested";
            }
          }
        }
        if (command.action === "primary") {
          if (temporary) selection = { status: "busy" };
          else {
            const state = playerTrack(watchId);
            const { best, targetId } = resolveTrack(state, command.language, command.trackId, true);
            if (best && typeof state.player.setTimedTextTrack === "function") {
              if (selectedId(state.active) !== targetId) await state.player.setTimedTextTrack(best);
              selection = { status: "applied" };
            }
          }
        }
        if (command.action === "borrow" || command.action === "release") selection = temporarySelection(watchId, command);
      } catch { /* No compatible player. */ }
      win.postMessage({ type: replyType, id, watchId, selection, candidates: [] }, win.location.origin);
    } catch { /* Ignore unrelated DOM events. */ }
  });

  win.addEventListener("message", event => {
    const data = event.data;
    if (event.source !== win || event.origin !== win.location.origin || data?.type !== requestType
      || typeof data.id !== "string" || !/^[a-z0-9-]{8,64}$/i.test(data.id) || !data.watchId || data.watchId !== activeTitle()) return;
    let result = { language: "", candidates: [] };
    try {
      if (typeof data.captureId === "string") {
        const entry = captures.get(data.captureId);
        if (entry) result.capturedText = entry.text;
      } else {
        result = describe(data.watchId, data.onlyLanguages === true, data.secondary);
      }
    } catch { /* The app may be changing titles. */ }
    win.postMessage({ type: replyType, id: data.id, watchId: data.watchId, ...result }, win.location.origin);
  });
})(globalThis);
