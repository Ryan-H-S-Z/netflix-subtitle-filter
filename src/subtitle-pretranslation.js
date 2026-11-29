(function exposePretranslation(root, factory) {
  const parser = typeof module === "object" && module.exports ? require("./subtitle-parser.js") : root.NetflixSubtitleTools;
  const api = factory(parser);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.NetflixSubtitlePretranslation = api;
})(globalThis, function createPretranslationTools(parser) {
  "use strict";

  function createController({ loadFile, translate, now = Date.now }) {
    let job = null;
    let active = false;
    let finishedAI = null;

    function retire() {
      job?.request?.abort();
      job = null;
    }

    function install(state, cues, language, imageTrack) {
      if (!cues?.length) return false;
      if (cues.length > 20000) { state.error = "bulk_invalid"; return false; }
      if (imageTrack && state.kind !== "official") return false;
      const rows = [];
      for (const cue of cues) {
        const start = cue.start ?? cue.startTime;
        const end = cue.end ?? cue.endTime;
        if (imageTrack && cue.image && Number.isFinite(start) && Number.isFinite(end) && end > start) {
          rows.push({ start, end, image: cue.image, width: cue.width, height: cue.height });
          continue;
        }
        const text = parser.cleanCueText(cue.text).trim();
        if (!text || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
        if (state.kind === "ai" && text.length > 2000) { state.error = "bulk_invalid"; return false; }
        rows.push({ start, end, text, translation: "" });
      }
      if (!rows.length) return false;
      rows.sort((a, b) => a.start - b.start || a.end - b.end);
      state.rows = rows;
      state.imageTrack = imageTrack;
      state.language = language || state.language;
      let end = 0;
      for (const row of rows) {
        end = Math.max(end, row.end);
        row.latestEnd = end;
      }
      return true;
    }

    function probe(state) {
      if (state.request || state.rows.length || state.error || now() < state.nextAttempt) return;
      const element = Array.from(state.video.querySelectorAll?.("track[src]") || [])
        .find(node => state.track && node.track === state.track && node.readyState === 2);
      if (element && install(state, element.track.cues, element.srclang || state.language)) return;
      // A later player asset can complete discovery after a silent opening.
      // Never schedule an API request from buffered or currently displayed lines.
      if (state.attempts && !state.assetReady) return;
      if (state.attempts >= 3) return;
      state.assetReady = false;
      state.attempts++;
      const request = new AbortController();
      state.request = request;
      Promise.resolve().then(() => loadFile(state.video, {
        track: state.track, source: state.source, language: state.requestedLanguage,
        trackId: state.trackId, allowImages: state.kind === "official", watchId: state.watchId, signal: request.signal,
        onDiagnostic: reason => { if (state === job && !request.signal.aborted) state.reason = reason; }
      })).then(file => {
        if (state === job && !request.signal.aborted && file) install(state, file.cues, file.language, file.imageTrack);
      }).catch(() => { if (!request.signal.aborted) state.reason = "fetch_failed"; }).finally(() => {
        if (state.request === request) {
          state.request = null;
          state.nextAttempt = now() + 1000;
        }
      });
    }

    async function sendBatch(state) {
      const start = state.done;
      let units = 0;
      const batch = [];
      for (let i = start; i < state.rows.length && batch.length < 80; i++) {
        const text = state.rows[i].text;
        if (units + text.length > 10000) break;
        batch.push(text);
        units += text.length;
      }
      const context = state.rows.slice(Math.max(0, start - 2), start).map(row => row.text);
      while (context.join("").length > 600) context.shift();
      state.sending = true;
      try {
        const response = await translate(batch, state.target, context, { title: state.title, sourceLanguage: state.language || "und" });
        if (state !== job) return;
        if (!response?.ok) { state.error = response?.error || "api"; return; }
        const lines = response.translations;
        if (!Array.isArray(lines) || lines.length !== batch.length || !lines.every(line => typeof line === "string" && line.trim())) {
          state.error = "api";
          return;
        }
        lines.forEach((line, i) => { state.rows[start + i].translation = line.trim(); });
        state.done += lines.length;
      } catch {
        if (state === job) state.error = "network";
      } finally { state.sending = false; }
    }

    function activeRows(rows, time) {
      let lo = 0, hi = rows.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (rows[mid].latestEnd <= time) lo = mid + 1;
        else hi = mid;
      }
      const active = [];
      for (let i = lo; i < rows.length && rows[i].start <= time; i++) {
        if (time < rows[i].end) active.push(rows[i]);
      }
      return active;
    }

    function update({ video, watchId, enabled, kind = "ai", source, target, trackId = "", title, selection = {} }) {
      const official = kind === "official";
      const requestedLanguage = official ? target : selection.language || "";
      if (finishedAI && (finishedAI.watchId !== watchId || (video && finishedAI.video !== video))) finishedAI = null;
      if (job && (job.watchId !== watchId || (video && job.video !== video) || (enabled && (job.kind !== kind
        || job.source !== source || job.target !== target || job.trackId !== trackId)))) {
        if (job.kind === "ai" && job.source !== "current" && job.watchId === watchId && job.video === video
          && job.rows.length && job.done === job.rows.length) finishedAI = job;
        retire();
      }
      if (!enabled || !video || !watchId) {
        if (job?.request) {
          job.request.abort();
          job.request = null;
          job.assetReady = true;
          job.attempts = 0;
        }
        active = false;
        return { status: "off", text: "" };
      }
      if (!active && job?.source === "current" && kind === "ai") retire();
      if (!job && kind === "ai" && finishedAI?.source === source && finishedAI?.target === target) job = finishedAI;
      if (selection.status && selection.status !== "ready") return { status: "source_" + selection.status, text: "" };
      if (!job) {
        job = { video, watchId, kind, source, target, trackId, title, requestedLanguage, track: selection.track,
          language: requestedLanguage, request: null, attempts: 0, nextAttempt: 0, assetReady: false,
          rows: [], done: 0, sending: false, reason: "", error: "" };
      }
      if (!active) { job.error = ""; job.attempts = 0; job.nextAttempt = 0; }
      active = true;
      if (!job.title && title) job.title = title;
      probe(job);
      const total = job.rows.length;
      if (!official && total && !job.sending && !job.error && job.done < total) void sendBatch(job);
      const ready = total > 0 && (official || job.done === total);
      let status = "bulk_loading";
      if (job.error) status = job.error;
      else if (ready) status = official ? "official_ready" : "bulk_ready";
      else if (total) status = "bulk_progress";
      else if (job.attempts && !job.request) status = "bulk_unavailable";
      const rows = ready && !video.seeking && Number.isFinite(video.currentTime) ? activeRows(job.rows, video.currentTime) : [];
      const text = job.imageTrack ? "" : rows.map(row => official ? row.text : row.translation).join("\n");
      return { status, text, images: job.imageTrack ? rows : [], imageTrack: job.imageTrack, reason: status === "bulk_unavailable" ? job.reason : "",
        language: job.language, done: official ? total : job.done, total };
    }

    function noteAsset() {
      if (active && job && !job.rows.length) job.assetReady = true;
    }
    return { update, noteAsset };
  }
  return { createController };
});
