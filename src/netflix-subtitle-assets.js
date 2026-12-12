(function exposeSubtitleAssets(root) {
  "use strict";

  const parser = typeof module === "object" && module.exports
    ? require("./subtitle-parser.js") : root.NetflixSubtitleTools;
  const config = typeof module === "object" && module.exports ? require("./config.js") : root.NetflixSubtitleConfig;
  const MAX_BYTES = 4 * 1024 * 1024;
  const MAX_CUES = 50000;
  const PARAMS = "http://www.w3.org/ns/ttml#parameter";
  const XML = "http://www.w3.org/XML/1998/namespace";

  function shortLanguage(code) {
    if (typeof code !== "string" || !/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(code)) return "";
    const base = code.toLowerCase().split("-")[0];
    return base.length === 3 ? new Intl.Locale(base).language : base;
  }

  function sameLanguage(a, b) {
    if (shortLanguage(a) !== shortLanguage(b)) return false;
    if (shortLanguage(a) !== "zh") return true;
    const script = code => {
      if (/(?:^|-)(?:hans|cn|sg|my)(?:-|$)/i.test(code)) return "hans";
      if (/(?:^|-)(?:hant|hk|tw|mo)(?:-|$)/i.test(code)) return "hant";
      return "";
    };
    return !script(a) || !script(b) || script(a) === script(b);
  }

  function timeSeconds(value, rates) {
    const clock = /^(\d+):(\d{2}):(\d{2})(?:\.(\d+)|:(\d{2})(?:\.(\d+))?)?$/.exec(value);
    if (clock) {
      const [, h, m, s, fraction, frames, subframes] = clock;
      if (+m >= 60 || +s >= 60) return NaN;
      return +h * 3600 + +m * 60 + +s + Number("0." + (fraction || 0))
        + (Number(frames || 0) + Number(subframes || 0) / rates.subFrame) / rates.frame;
    }
    const offset = /^(\d+(?:\.\d+)?)(ms|h|m|s|t|f)$/.exec(value);
    if (!offset) return NaN;
    const scales = { h: 3600, m: 60, s: 1, ms: 0.001, f: 1 / rates.frame, t: 1 / rates.tick };
    return +offset[1] * scales[offset[2]];
  }

  function parseTtml(xml) {
    const tt = xml.documentElement;
    if (tt?.localName !== "tt" || xml.getElementsByTagName("parsererror").length) return null;
    const parameter = name => tt.getAttributeNS(PARAMS, name) || tt.getAttribute("ttp:" + name);
    if (parameter("timeBase") && parameter("timeBase") !== "media") return null;
    const ratio = (parameter("frameRateMultiplier") || "1 1").split(/\s+/).map(Number);
    const frame = Number(parameter("frameRate") || 30) * ratio[0] / ratio[1];
    const subFrame = Number(parameter("subFrameRate") || 1);
    const tick = Number(parameter("tickRate") || (parameter("frameRate") ? frame * subFrame : 1));
    if (![frame, subFrame, tick].every(x => Number.isFinite(x) && x > 0)) return null;
    const rates = { frame, subFrame, tick };
    const cues = [];
    const paragraphs = tt.getElementsByTagNameNS("*", "p");
    if (!paragraphs.length || paragraphs.length > MAX_CUES) return null;
    const xmlText = (node, depth = 0) => {
      if (depth > 32) throw new Error("Subtitle nesting limit");
      if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue;
      if (node.localName === "br") return "\n";
      return Array.from(node.childNodes, child => xmlText(child, depth + 1)).join("");
    };
    for (const p of paragraphs) {
      const chain = [];
      for (let node = p; node && node !== tt; node = node.parentElement) {
        if (chain.length > 32 || node.getAttribute("timeContainer") === "seq") return null;
        chain.push(node);
      }
      let start = 0;
      let end = Infinity;
      for (const element of chain.reverse()) {
        const parentStart = start;
        if (element.hasAttribute("begin")) start += timeSeconds(element.getAttribute("begin"), rates);
        if (element.hasAttribute("end")) end = Math.min(end, parentStart + timeSeconds(element.getAttribute("end"), rates));
        if (element.hasAttribute("dur")) end = Math.min(end, start + timeSeconds(element.getAttribute("dur"), rates));
      }
      const text = xmlText(p).trim();
      if (!text) continue;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
      cues.push({ start, end, text });
    }
    return { cues: cues.sort((a, b) => a.start - b.start || a.end - b.end),
      language: tt.getAttributeNS(XML, "lang") || "" };
  }

  function parseFile(text) {
    const data = text.replace(/^\uFEFF/, "").trimStart();
    if (/^</.test(data)) {
      if (/<!DOCTYPE/i.test(data)) return null;
      return parseTtml(new DOMParser().parseFromString(data, "application/xml"));
    }
    if (!/^WEBVTT(?:\s|$)/.test(data) && !/^(?:\d+[ \t]*\r?\n)?\d{1,3}:\d\d:\d\d[,.]\d+\s*-->/.test(data)) return null;
    if (/^X-TIMESTAMP-MAP=/im.test(data)) return null;
    const cues = parser.parseSrtOrVtt(data);
    if (cues.length > MAX_CUES) return null;
    const header = data.split(/\r?\n\r?\n/, 1)[0];
    return { cues, language: header.match(/^Language:[ \t]*([\w-]+)/im)?.[1] || "" };
  }

  function allowedUrl(raw, location, native) {
    if (typeof raw !== "string" || !raw || raw.length > 8192) return null;
    const url = new URL(raw, location.href);
    if (url.username || url.password) return null;
    if (url.origin === location.origin && (url.protocol === "https:" || (native && /^(?:blob|http):$/.test(url.protocol)))) return url.href;
    return url.protocol === "https:" && /(?:^|\.)nflxvideo\.net$/i.test(url.hostname) ? url.href : null;
  }

  async function fetchFile(url, signal, image = false, refresh = false) {
    const limit = image ? 32 * 1024 * 1024 : MAX_BYTES;
    if (image && !root.NetflixSubtitleImages?.parse) return null;
    const response = await fetch(url, { mode: "cors", credentials: "omit", redirect: "error", cache: refresh ? "reload" : "default", signal });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Subtitle request failed");
    }
    const range = response.headers.get("content-range")?.match(/^bytes 0-(\d+)\/(\d+)$/i);
    const fullRange = image && response.status === 206 && range && +range[1] + 1 === +range[2] && +range[2] <= limit;
    if ((!fullRange && (response.status !== 200 || response.headers.has("content-range"))) || Number(response.headers.get("content-length")) > limit
      || /^(?:audio\/|video\/|text\/html|application\/(?:json|dash\+xml))/i.test(response.headers.get("content-type") || "")) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body?.getReader();
    if (!reader) return null;
    let size = 0;
    const chunks = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (signal.aborted || size > limit || (image && !chunks.length && value.length >= 4
        && (value[0] !== 80 || value[1] !== 75 || value[2] !== 3 || value[3] !== 4))) {
        await reader.cancel(); return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let cursor = 0;
    for (const chunk of chunks) { bytes.set(chunk, cursor); cursor += chunk.length; }
    if (image) {
      if (bytes[0] !== 80 || bytes[1] !== 75 || bytes[2] !== 3 || bytes[3] !== 4 || (fullRange && size !== +range[2])) return null;
      try {
        const result = await root.NetflixSubtitleImages.parse(bytes);
        return result?.imageTrack && result.cues?.length <= MAX_CUES ? result : null;
      } catch { return null; }
    }
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
    try { return parseFile(new TextDecoder(encoding, { fatal: true }).decode(bytes)); }
    catch { return null; }
  }

  function playerAssets(win, watchId, signal, options = {}) {
    const id = win.crypto.randomUUID();
    return new Promise(resolve => {
      function finish(value) {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        win.removeEventListener("message", receive);
        resolve(value);
      }
      function stop() { finish(null); }
      function receive(event) {
        const data = event.data;
        if (event.source === win && event.origin === win.location.origin && data?.type === "NCH_SUBTITLE_ASSET"
          && data.id === id && data.watchId === watchId && Array.isArray(data.candidates)) finish(data);
      }
      const timer = setTimeout(stop, 650);
      win.addEventListener("message", receive);
      signal?.addEventListener("abort", stop, { once: true });
      if (signal?.aborted) { stop(); return; }
      if (options.command) {
        win.dispatchEvent(new win.CustomEvent("nch-select-subtitle-track", {
          detail: JSON.stringify({ ...options.command, id, watchId })
        }));
      } else {
        win.postMessage({ type: "NCH_GET_SUBTITLE_ASSET", id, watchId, ...options }, win.location.origin);
      }
    });
  }

  async function describe(video, watchId, signal) {
    const doc = video?.ownerDocument;
    const valid = () => video?.isConnected && video.readyState !== 0 && !signal?.aborted && /^\d+$/.test(watchId)
      && doc.location.pathname.match(/^\/watch\/(\d+)(?:\/|$)/)?.[1] === String(watchId);
    if (!valid()) return {};
    try {
      const result = await playerAssets(doc.defaultView, String(watchId), signal, { onlyLanguages: true });
      if (!valid()) return {};
      const tracks = Array.from(result?.tracks || []).filter(entry => shortLanguage(entry?.language) && typeof entry.label === "string")
        .map(entry => ({ id: entry.id, label: entry.label, language: entry.language,
          ...(entry.isImageBased === true ? { isImageBased: true } : {}) }));
      const native = Array.from(video.textTracks || []).filter(officialNative);
      for (const track of native) {
        if (shortLanguage(track.language) && !tracks.some(entry => entry.language === track.language.toLowerCase())) {
          tracks.push({ language: track.language.toLowerCase(), label: track.label || track.language, id: track.id || "" });
        }
      }
      const showing = native.find(track => track.mode === "showing" && shortLanguage(track.language));
      return {
        originalLanguage: shortLanguage(result?.originalLanguage) ? result.originalLanguage : "",
        currentLanguage: shortLanguage(result?.language) ? result.language : showing?.language.toLowerCase() || "",
        currentTrackId: result?.trackId || showing?.id || "",
        defaultLanguage: shortLanguage(result?.defaultLanguage) ? result.defaultLanguage : "", tracks
      };
    } catch { return {}; }
  }

  function dialogueEvidence(video) {
    const scope = video.closest?.('.watch-video, [data-uia="player"]');
    if (!scope || video.seeking) return null;
    let nodes = scope.querySelectorAll('.player-timedtext-text-container, [data-uia="player-timedtext-text-container"]');
    if (!nodes.length) nodes = scope.querySelectorAll('.player-timedtext, [data-uia="player-timedtext"]');
    const lines = Array.from(nodes).filter(node => node.getClientRects().length
      && node.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false);
    // Some player layouts nest the two matching caption selectors around the same line.
    const leaves = lines.filter(node => !lines.some(other => other !== node && node.contains?.(other)));
    const text = dialogueText(leaves.map(node => node.innerText).join(" "));
    // A short interjection or a music glyph is weak evidence of title identity.
    const caption = leaves[0];
    const marked = caption?.closest("[lang]");
    const layer = caption?.closest('.player-timedtext, [data-uia="player-timedtext"]');
    const language = marked === caption || (marked && layer?.contains(marked)) ? marked?.lang : "";
    return text.length >= 12 || (text.match(/[\p{Script=Han}\p{Script=Thai}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length >= 6
      ? { text, time: video.currentTime, language } : null;
  }

  function dialogueText(text) {
    return text.normalize("NFC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, "...").replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim();
  }

  function matchesDialogue(file, sample, language) {
    if (!sample) return false;
    const active = file.cues.filter(cue => cue.start <= sample.time && sample.time < cue.end);
    const text = dialogueText(active.map(cue => cue.text).join(" "));
    if (text === sample.text) return true;
    // Thai wraps without word separators. Netflix can render a soft break as a space
    // even when the source cue has no space between the adjacent Thai characters.
    if (shortLanguage(language) !== "th") return false;
    const wrap = /(\p{Script=Thai}) +(?=\p{Script=Thai})/gu;
    return text.replace(wrap, "$1") === sample.text.replace(wrap, "$1");
  }

  function hasThaiDialogueThroughout(cues) {
    // Sample the whole timeline so a single Thai sign in an English file cannot qualify it.
    const count = Math.min(15, cues.length);
    if (count < 3) return false;
    let thaiLines = 0;
    for (let i = 0; i < count; i++) {
      const text = cues[Math.floor(i * (cues.length - 1) / (count - 1))].text;
      const thai = text.match(/(?=\p{L})\p{Script=Thai}/gu)?.length || 0;
      const letters = text.match(/\p{L}/gu)?.length || 0;
      if (thai >= 4 && thai > letters / 2) thaiLines++;
    }
    return thaiLines >= Math.ceil(count * 0.7);
  }

  function sameCues(a, b) {
    return a === b || (a.length === b.length && a.every((cue, i) =>
      cue.start === b[i].start && cue.end === b[i].end && cue.text === b[i].text));
  }

  function officialNative(track) {
    return track && ["subtitles", "captions"].includes(track.kind) && !["本地字幕", "字幕译文", "第二字幕"].includes(track.label)
      && !/\bforced\b|\[fn\]|强制|強制|บังคับ/i.test(track.label || "");
  }

  async function load(video, { track, source, watchId, language, signal, onDiagnostic, secondary, files = new Map(),
    referenceDialogue, previousText, pinReference, afterSelection, translateConflicts = false } = {}) {
    const doc = video?.ownerDocument;
    if (!doc || !/^\d+$/.test(watchId) || signal?.aborted) return null;
    watchId = String(watchId);
    const src = video.currentSrc;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const current = () => !controller.signal.aborted && video.isConnected && video.currentSrc === src
      && doc.location.pathname.match(/^\/watch\/(\d+)(?:\/|$)/)?.[1] === watchId;
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, 8000);
    const requested = shortLanguage(source) && source !== "und" ? source : "";
    let dialogue = referenceDialogue || dialogueEvidence(video);
    const confirmed = [language, track?.language, dialogue?.language].find(tag => shortLanguage(tag) && tag !== "und") || "";
    const expected = requested || confirmed;
    let reason = "no_link";
    let needsDialogue = false;
    let mismatch;
    function fail(code) {
      try { onDiagnostic?.(code, code === "language_mismatch" ? mismatch : undefined); } catch { /* Diagnostic reporting is optional. */ }
      return null;
    }
    let incomplete = false;
    function incompleteTimeline(cues) {
      // Long titles sometimes expose a signs-only track or just the first segment.
      // Use the media duration so short episodes and trailers can still use short files.
      const duration = video.duration;
      if (!secondary || secondary.allowImages || !Number.isFinite(duration) || duration < 900) return false;
      const sparse = cues.length < duration / 90;
      const openingOnly = cues.every(cue => cue.end < Math.min(300, duration / 10));
      if (!sparse && !openingOnly) return false;
      incomplete = true;
      return true;
    }
    function validated(file, knownLanguage, verifyDialogue, verifiedLanguage, linkedToTrack = false) {
      if (!file?.cues.length) { reason = "invalid_file"; return null; }
      if (incompleteTimeline(file.cues)) return null;
      const declared = shortLanguage(file.language) && shortLanguage(file.language) !== "und" && file.language;
      if (declared && knownLanguage && !sameLanguage(declared, knownLanguage)) {
        mismatch = { expected: knownLanguage, declared };
        if (shortLanguage(knownLanguage) !== "th" || !hasThaiDialogueThroughout(file.cues)) {
          // A displayed track descriptor (or native track element) binds this
          // text to the title even if the menu and file disagree on language.
          if (translateConflicts && linkedToTrack && !file.imageTrack
            && (!verifyDialogue || (dialogue && matchesDialogue(file, dialogue, knownLanguage)))) {
            return { cues: file.cues, language: declared };
          }
          reason = "language_mismatch"; return null;
        }
        if (!linkedToTrack && (!dialogue || (dialogue.text.match(/\p{Script=Thai}/gu)?.length || 0) < 6)) {
          needsDialogue = true; return null;
        }
        if (dialogue && !matchesDialogue(file, dialogue, knownLanguage)) { needsDialogue = true; return null; }
        return { cues: file.cues, language: knownLanguage };
      }
      if (verifyDialogue) {
        if (!dialogue || !knownLanguage || (!declared && !verifiedLanguage)) { needsDialogue = true; return null; }
        if (!matchesDialogue(file, dialogue, knownLanguage)) {
          needsDialogue = true;
          return null;
        }
      }
      return { cues: file.cues, language: declared || knownLanguage, ...(file.imageTrack ? { imageTrack: file.imageTrack } : {}) };
    }
    async function read(raw, knownLanguage, native, verifyDialogue, verifiedLanguage = "", image = false, selected = false) {
      if (!current()) return null;
      const url = allowedUrl(raw, doc.location, native);
      if (!url) return null;
      // The target track can be selected before Netflix paints its first line.
      // Keep the parsed candidate for later dialogue checks in this attempt.
      const cached = files.get(url);
      const cachedLanguage = cached?.file?.language;
      const refresh = afterSelection && selected && !verifyDialogue && !cached?.refreshed
        && shortLanguage(cachedLanguage) && shortLanguage(cachedLanguage) !== "und" && !sameLanguage(cachedLanguage, knownLanguage);
      if (!cached || refresh) {
        try { files.set(url, { file: await fetchFile(url, controller.signal, image, refresh), refreshed: Boolean(refresh) }); }
        catch { files.set(url, { error: "fetch_failed" }); }
      }
      const entry = files.get(url);
      if (entry.error) { reason = entry.error; return null; }
      return current() ? validated(entry.file, knownLanguage, verifyDialogue, verifiedLanguage, !verifyDialogue && (native || selected)) : null;
    }
    try {
      if (!current()) return null;
      const elements = Array.from(video.querySelectorAll("track[src]")).filter(element => {
        const lang = element.srclang || element.track?.language;
        return officialNative(element) && !element.dataset.nchTranslation && !element.dataset.nchLocal
          && (secondary ? !secondary.trackId || element.track?.id === secondary.trackId
            : track ? element.track === track : element.track?.mode === "showing")
          && (!expected || sameLanguage(lang, expected));
      });
      if (elements.length === 1) {
        const node = elements[0];
        if (secondary && node.readyState === 2 && node.parentElement === video) {
          const items = node.track?.cues;
          if (items?.length && items.length <= MAX_CUES) {
            const cues = Array.from(items, cue => ({ start: cue.startTime, end: cue.endTime, text: cue.text }));
            if (!incompleteTimeline(cues) && cues.every(c => Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end > c.start
              && typeof c.text === "string" && c.text.trim())) return { language: node.srclang || node.track.language, cues };
          }
        }
        const native = await read(node.src, node.srclang || node.track.language, true, false);
        if (native && node.parentElement === video && (secondary || node.track.mode !== "disabled")) return native;
      }
      if (!current()) return null;
      const player = await playerAssets(doc.defaultView, watchId, controller.signal, { secondary });
      const active = shortLanguage(player?.language) && player.language;
      if (!current() || (expected && active && !sameLanguage(active, expected))) return fail("track_changed");
      dialogue = pinReference && referenceDialogue ? referenceDialogue
        : (!secondary || player?.displayed ? dialogueEvidence(video) : null) || referenceDialogue;
      if (dialogue && (dialogue.text === previousText || (shortLanguage(dialogue.language) && active
        && !sameLanguage(dialogue.language, active)))) dialogue = null;
      const captured = [];
      const matchingDialogue = [];
      let result;
      for (const item of player?.candidates.slice(0, 8) || []) {
        if (item?.evidence === "captured" && /^\d{1,16}$/.test(item.captureId)) {
          const key = "capture:" + item.captureId;
          if (!files.has(key)) {
            const record = await playerAssets(doc.defaultView, watchId, controller.signal, { captureId: item.captureId });
            if (!current()) return fail("track_changed");
            if (typeof record?.capturedText !== "string" || record.capturedText.length > MAX_BYTES) continue;
            try { files.set(key, { file: parseFile(record.capturedText) }); }
            catch { files.set(key, { file: null }); }
          }
          const { file } = files.get(key);
          if (!file) { reason = "invalid_file"; continue; }
          const unique = item.uniqueTrack === true && shortLanguage(file.language) && active
            && (sameLanguage(file.language, active) || translateConflicts);
          const verifyDialogue = !unique || !!referenceDialogue || (!secondary && !!dialogue);
          const verified = validated(file, active || expected, verifyDialogue, active || confirmed, item.uniqueTrack === true && (!!dialogue || translateConflicts));
          if (verified) (verifyDialogue ? matchingDialogue : captured).push(verified);
        } else if (item?.evidence === "track" || (item?.evidence === "image" && secondary?.allowImages)
          || (item?.evidence === "dialogue" && !captured.length)) {
          const weak = item.evidence === "dialogue";
          const file = await read(item.url, active || expected, false, weak, active || confirmed, item.evidence === "image", player.displayed);
          if (!file) continue;
          if (weak) matchingDialogue.push(file);
          else { result = file; break; }
        }
      }
      if (!result) {
        let matches = captured.length ? captured : matchingDialogue;
        if (matches.some(file => !sameCues(file.cues, matches[0].cues))) {
          // A forced-narrative file can share the current sign with the full
          // dialogue track. A later spoken line can distinguish the two.
          if (!captured.length) return fail("needs_dialogue");
          const verified = matches.filter(file => matchesDialogue(file, dialogue, file.language));
          if (!verified.length || verified.some(file => !sameCues(file.cues, verified[0].cues))) return fail("ambiguous_files");
          matches = verified;
        }
        result = matches[0];
      }
      if (result) {
        if (player.trackId || active) {
          const latest = await playerAssets(doc.defaultView, watchId, controller.signal, { onlyLanguages: true, secondary });
          if (!latest || latest.trackId !== player.trackId || latest.language !== player.language) return fail("track_changed");
        }
        return current() ? result : fail("track_changed");
      }
    } catch { /* Unsupported layouts and CORS failures leave live captions available. */ }
    finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
    return fail(incomplete ? "incomplete_track" : needsDialogue ? "needs_dialogue" : reason);
  }

  const secondaryLoads = new WeakMap();

  function waitForAsset(win, signal) {
    if (signal?.aborted) return Promise.resolve();
    return new Promise(resolve => {
      function done() {
        clearTimeout(timer);
        win.removeEventListener("nch-subtitle-asset-ready", done);
        signal?.removeEventListener("abort", done);
        resolve();
      }
      const timer = setTimeout(done, 150);
      win.addEventListener("nch-subtitle-asset-ready", done, { once: true });
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  async function loadSecondary(video, { language, target, source = "auto", trackId, watchId, signal, onDiagnostic, allowImages = false } = {}) {
    const doc = video?.ownerDocument;
    const win = doc?.defaultView;
    watchId = String(watchId);
    const initialSrc = video?.currentSrc;
    const sameTitle = () => doc?.location.pathname.match(/^\/watch\/(\d+)(?:\/|$)/)?.[1] === watchId;
    const valid = () => sameTitle() && video.isConnected && video.readyState !== 0
      && video.currentSrc === initialSrc && !signal?.aborted;
    let reason = "no_link";
    let mismatch;
    const fail = code => { reason = code; try { onDiagnostic?.(code, code === "language_mismatch" ? mismatch : undefined); } catch {} return null; };
    if (!win || !valid()) return null;
    const meta = await describe(video, watchId, signal);
    const traditional = !allowImages && !trackId && config.traditionalSource(meta.tracks || [], target);
    if (traditional) {
      // Pin the official text track even when the file only declares generic "zh".
      const file = await loadSecondary(video, { language: traditional.language, trackId: traditional.id,
        watchId, signal, onDiagnostic });
      if (!valid() || !file) return null;
      if (!sameLanguage(file.language, traditional.language)) return fail("language_mismatch");
      return { ...file, language: "zh-hant" };
    }
    const native = Array.from(video.textTracks || []).find(track => officialNative(track) && track.mode === "showing");
    const current = meta.currentLanguage || native?.language;
    const requested = language || source;
    const available = (meta.tracks || []).filter(track => allowImages || !track.isImageBased);
    const automatic = [meta.originalLanguage, "en", meta.defaultLanguage, current, available[0]?.language]
      .find(code => code && available.some(track => sameLanguage(track.language, code)));
    const wanted = requested === "current" ? current
      : ["auto", "original"].includes(requested) ? automatic || "en"
      : requested;
    if (!valid()) return null;
    const matches = (meta.tracks || []).filter(entry => (!trackId || entry.id === trackId)
      && (wanted ? sameLanguage(entry.language, wanted) : ["auto", "original"].includes(requested)));
    if (!allowImages && matches.length && matches.every(entry => entry.isImageBased)) return fail("image_source");
    if (!shortLanguage(wanted)) return fail("source_unavailable");
    const selected = available.find(entry => entry.id === meta.currentTrackId && sameLanguage(entry.language, wanted));
    const secondary = { language: wanted, trackId: trackId || selected?.id || "", allowImages: allowImages === true };
    // Keep evidence from the user's selected track before briefly switching
    // through Off. Off can supply a different file in exactly the same language.
    const targetIsPrimary = current && sameLanguage(current, wanted) && (!trackId || meta.currentTrackId === trackId);
    const primaryIsText = current && !(meta.tracks || []).some(entry => entry.id === meta.currentTrackId && entry.isImageBased);
    const initialDialogue = dialogueEvidence(video);
    const referenceDialogue = targetIsPrimary ? initialDialogue : null;
    const previousText = targetIsPrimary ? null : initialDialogue?.text;
    const files = new Map();
    const read = (pinReference = false, afterSelection = false) => load(video, { source: wanted, watchId, signal, secondary, files,
      referenceDialogue, previousText, pinReference, afterSelection, translateConflicts: !allowImages && !trackId, onDiagnostic: (code, detail) => {
        if (code === "language_mismatch") mismatch = detail;
        if (code === "no_link" && reason !== "no_link") return;
        if (code === "needs_dialogue" && !targetIsPrimary) {
          reason = primaryIsText ? "target_unverified" : "target_unverified_terminal";
        } else reason = code;
      } });
    const existing = await read();
    if (existing || !valid()) return existing;
    if (typeof win.CustomEvent !== "function") return fail(reason);
    const previous = secondaryLoads.get(video);
    const work = (async () => {
      if (previous) {
        await previous.catch(() => {});
        if (!valid()) return null;
        const shared = await read();
        if (shared) return shared;
      }
      if (!valid()) return null;
      if (targetIsPrimary && files.size && dialogueEvidence(video)?.text !== referenceDialogue?.text) {
        const refreshed = await read();
        if (refreshed || !valid()) return refreshed;
      }
      const token = win.crypto.randomUUID();
      let issued = false;
      try {
        issued = true; // Release even if cancellation races the acknowledgment.
        const reply = await playerAssets(win, watchId, signal, { command: { action: "borrow", token, ...secondary } });
        if (reply?.selection?.status !== "started") return fail(reply?.selection?.status === "unavailable" ? "source_unavailable" : reason);
        const until = Date.now() + 2450;
        do {
          if (!valid()) return null;
          // Off may still be painting a same-language forced subtitle after
          // the player acknowledges restoration. Keep the pre-switch sample.
          const file = await read(reply.selection.reload === true, true);
          if (file && valid()) return file;
          await waitForAsset(win, signal);
        } while (valid() && Date.now() < until);
        return fail(reason);
      } finally {
        if (issued && sameTitle()) {
          // Restoration still runs if its requesting overlay has been disabled.
          for (let i = 0; i < 28 && sameTitle(); i++) {
            const reply = await playerAssets(win, watchId, null, { command: { action: "release", token } });
            if (reply?.selection?.status === "restore_failed") return fail("restore_failed");
            if (reply?.selection?.status !== "pending") break;
            await new Promise(resolve => setTimeout(resolve, 75));
          }
        }
      }
    })();
    secondaryLoads.set(video, work);
    let file;
    try { file = await work; }
    finally { if (secondaryLoads.get(video) === work) secondaryLoads.delete(video); }
    if (file || !valid() || allowImages || trackId || !["auto", "original"].includes(requested)
      || ["restore_failed", "track_changed"].includes(reason)) return file;

    const english = available.some(entry => !entry.isImageBased && sameLanguage(entry.language, "en"));
    if (!english || sameLanguage(wanted, "en")) return null;
    const restored = await describe(video, watchId, signal);
    if (!valid() || restored.currentTrackId !== meta.currentTrackId) return fail("track_changed");
    return loadSecondary(video, { source: "en", watchId, signal, onDiagnostic });
  }

  async function setPrimary(video, watchId, track) {
    const win = video?.ownerDocument?.defaultView;
    if (!win || !video.isConnected || !video.readyState) return false;
    const result = await playerAssets(win, String(watchId), null, {
      command: { action: "primary", language: track.language, trackId: track.id }
    });
    return result?.selection?.status === "applied";
  }

  async function videoQuality(video, watchId, height = 0) {
    if (!video?.isConnected || !video.readyState) return null;
    const result = await playerAssets(video.ownerDocument.defaultView, String(watchId), null, {
      command: { action: "quality", height }
    });
    return result?.selection || null;
  }

  const api = Object.freeze({ videoQuality, load, describe, parseFile, loadSecondary, setPrimary, dialogueEvidence });
  if (typeof module === "object" && module.exports) module.exports = api;
  root.NetflixSubtitleAssets = api;
})(globalThis);
