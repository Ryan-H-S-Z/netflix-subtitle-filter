(function exposePretranslation(root, factory) {
  const parser = typeof module === "object" && module.exports ? require("./subtitle-parser.js") : root.NetflixSubtitleTools;
  const api = factory(parser);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.NetflixSubtitlePretranslation = api;
})(globalThis, function createPretranslationTools(parser) {
  "use strict";

  const MAX_PARALLEL_BATCHES = 2;
  const PLAYHEAD_BATCH_SECONDS = 60;
  const MAX_ASSET_ATTEMPTS = 3;
  const MAX_DIALOGUE_RETRIES = 2;

  function createController({ loadFile, translate, translateTrack, getDialogue, onUpdate, now = Date.now }) {
    let inFlight = 0;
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
      const fileLanguage = language || state.language;
      if (state.recheckSource) {
        // "Current" may refer to a different Netflix track after a stop. Reuse
        // completed and in-flight batches only if the full source still matches.
        state.recheckSource = false;
        if (state.language === fileLanguage && rows.length === state.rows.length && rows.every((row, i) =>
          row.start === state.rows[i].start && row.end === state.rows[i].end && row.text === state.rows[i].text)) return true;
      }
      state.rows = rows;
      state.imageTrack = imageTrack;
      state.language = fileLanguage;
      state.done = 0;
      state.fileComplete = false;
      state.error = "";
      if (state.kind === "ai") {
        state.queue = { remaining: [{ start: 0, end: rows.length }], retry: [], pending: 0, availableAt: 0 };
      }
      let end = 0;
      for (const row of rows) {
        end = Math.max(end, row.end);
        row.latestEnd = end;
      }
      return true;
    }

    function needsDialogue(reason) {
      return ["needs_dialogue", "target_unverified", "ambiguous_files"].includes(reason);
    }

    // The player's idle check must not inspect the DOM or retry a terminal error.
    function nextProbe(state) {
      if (state.request || (state.rows.length && !state.recheckSource) || state.error
        || state.reason === "target_unverified_terminal" || now() < state.nextAttempt) return null;
      if (!state.attempts || (state.assetReady && state.attempts < MAX_ASSET_ATTEMPTS)) return "asset";
      if (needsDialogue(state.reason) && state.dialogueRetries < MAX_DIALOGUE_RETRIES) return "dialogue";
      return state.track ? "native" : null;
    }

    function needsRetry() {
      return Boolean(active && job && nextProbe(job));
    }

    function probe(state) {
      const attempt = nextProbe(state);
      if (!attempt) return;
      const element = state.track && Array.from(state.video.querySelectorAll?.("track[src]") || [])
        .find(node => node.track === state.track && node.readyState === 2);
      if (element && (state.kind === "official" || (state.video.duration > 0 && state.video.duration < 900))
        && install(state, element.track.cues, element.srclang || state.language)) return;
      if (attempt === "native") return;
      const dialogue = getDialogue?.(state.video)?.text || "";
      if (attempt === "dialogue") {
        // A fresh primary cue signals a good time to borrow the target again.
        // Only the loader sees the borrowed track's dialogue and verifies it.
        if (!dialogue || dialogue === state.lastDialogue) {
          state.nextAttempt = now() + 250;
          return;
        }
        state.dialogueRetries++;
      }
      state.lastDialogue = dialogue; // Remember the primary line before loadFile can temporarily switch tracks.
      state.assetReady = false;
      const previousReason = state.reason;
      state.reason = "";
      state.attempts++;
      const request = new AbortController();
      state.request = request;
      Promise.resolve().then(() => loadFile(state.video, {
        track: state.track, source: state.source, target: state.target, language: state.requestedLanguage,
        trackId: state.trackId, allowImages: state.kind === "official", watchId: state.watchId, signal: request.signal,
        onDiagnostic: (reason, detail) => {
          if (state === job && !request.signal.aborted) {
            // An empty inventory on this attempt does not invalidate a previously observed candidate.
            if (reason === "language_mismatch") state.languageMismatch = detail;
            state.reason = needsDialogue(previousReason) && reason === "no_link" ? previousReason : reason;
          }
        }
      })).then(file => {
        if (state === job && !request.signal.aborted && file && install(state, file.cues, file.language, file.imageTrack)) {
          schedule(state);
        }
      }).catch(() => { if (!request.signal.aborted) state.reason = "fetch_failed"; }).finally(() => {
        if (state.request === request) {
          state.request = null;
          state.nextAttempt = now() + 1000;
          // Official tracks and failed reads have no translation stream to wake
          // the renderer. Publish only after settling the request and retry delay.
          if (active && state === job && !request.signal.aborted
            && (state.kind === "official" || state.error || !state.rows.length || state.recheckSource)) onUpdate?.();
        }
      });
    }

    function locateNextBatch(ranges, rows, time) {
      const focus = firstCueAtOrAfter(rows, time);
      for (let index = 0; index < ranges.length; index++) {
        const range = ranges[index];
        let start = Math.max(focus, range.start);
        // A long-running caption can overlap many lines that have already ended.
        while (start < range.end && rows[start].end <= time) start++;
        if (start < range.end) return { index, start };
      }
      // Everything ahead has been claimed. Backfill any lines skipped by a seek.
      return { index: 0, start: ranges[0].start };
    }

    function nextBatch(state) {
      const queue = state.queue;
      if (queue.retry.length) return queue.retry.shift();
      if (!queue.remaining.length) return null;
      const rows = state.rows;
      const time = Number.isFinite(state.video.currentTime) ? state.video.currentTime : 0;
      const { index, start } = locateNextBatch(queue.remaining, rows, time);
      const range = queue.remaining[index];
      const atPlayhead = rows[start].end > time && (start === 0 || rows[start - 1].start <= time);
      const until = atPlayhead ? Math.max(time, rows[start].start) + PLAYHEAD_BATCH_SECONDS : Infinity;
      let end = start;
      let units = 0;
      while (end < range.end && end - start < 80) {
        if (end > start && (rows[end].start >= until || (atPlayhead && rows[end].end <= time))) break;
        const length = rows[end].text.length;
        if (units + length > 10000) break;
        units += length;
        end++;
      }
      const remaining = [];
      if (range.start < start) remaining.push({ start: range.start, end: start });
      if (end < range.end) remaining.push({ start: end, end: range.end });
      queue.remaining.splice(index, 1, ...remaining);
      return { start, end, busyRetries: 0 };
    }

    async function fetchTrack(state) {
      const queue = state.queue;
      queue.pending = 1;
      try {
        const result = await translateTrack({
          watchId: String(state.watchId), source: state.language || "und", target: state.target,
          title: (state.title || "").slice(0, 180),
          playheadMs: Math.max(0, Math.round((state.video.currentTime || 0) * 1000)),
          rows: state.rows.map(row => {
            const start = Math.round(row.start * 1000);
            return [start, Math.max(start + 1, Math.round(row.end * 1000)), row.text];
          })
        }, () => active && job === state && state.queue === queue, entries => {
          if (!active || job !== state || state.queue !== queue) return;
          for (const [id, text] of entries) {
            const row = state.rows[id - 1];
            if (!row.translation) state.done++;
            row.translation = text;
          }
          onUpdate?.();
        });
        if (job !== state || state.queue !== queue) return;
        if (!result?.ok || !Array.isArray(result.translations) || result.translations.length !== state.rows.length
          || !result.translations.every(line => typeof line === "string" && line.trim())) {
          state.error = result?.error || "api"; return;
        }
        state.rows.forEach((row, i) => { row.translation = result.translations[i]; });
        state.done = state.rows.length;
        state.fileComplete = true;
      } catch { if (state.queue === queue) state.error = "network"; }
      finally {
        queue.pending = 0;
        if (active && job === state && state.queue === queue) onUpdate?.();
      }
    }

    function schedule(state) {
      if (state !== job || !active || !state.queue || state.recheckSource || state.video.seeking) return;
      if (translateTrack) {
        if (!state.error && !state.queue.pending && state.rows.length && !state.fileComplete) void fetchTrack(state);
        return;
      }
      while (inFlight < MAX_PARALLEL_BATCHES && !state.error && now() >= state.queue.availableAt) {
        const batch = nextBatch(state);
        if (!batch) return;
        void sendBatch(state, batch);
      }
    }

    async function sendBatch(state, batch) {
      const queue = state.queue;
      const { start, end } = batch;
      const texts = state.rows.slice(start, end).map(row => row.text);
      const context = state.rows.slice(Math.max(0, start - 2), start).map(row => row.text);
      while (context.join("").length > 600) context.shift();
      inFlight++;
      queue.pending++;
      let error = "";
      try {
        const response = await translate(texts, state.target, context, { title: state.title, sourceLanguage: state.language || "und" });
        if (state !== job || state.queue !== queue) return;
        const lines = response?.translations;
        if (!response?.ok) error = response?.error || "api";
        else if (!Array.isArray(lines) || lines.length !== texts.length || !lines.every(line => typeof line === "string" && line.trim())) error = "api";
        else {
          lines.forEach((line, i) => { state.rows[start + i].translation = line.trim(); });
          state.done += lines.length;
        }
      } catch {
        error = "network";
      } finally {
        inFlight--;
        queue.pending--;
        if (error && state === job && state.queue === queue) {
          queue.retry.push(batch);
          // "busy" means the worker never sent the request. An actual API
          // limit or network failure needs an explicit retry from the user.
          if (error === "busy" && batch.busyRetries < 3) {
            queue.availableAt = Math.max(queue.availableAt, now() + 1000 * 2 ** batch.busyRetries);
            batch.busyRetries++;
          } else state.error ||= error;
        }
        if (job) schedule(job);
      }
    }

    function firstCueAtOrAfter(rows, time) {
      let lo = 0, hi = rows.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (rows[mid].latestEnd <= time) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    function activeRows(rows, time) {
      const active = [];
      let next = Infinity;
      let i = firstCueAtOrAfter(rows, time);
      for (; i < rows.length && rows[i].start <= time; i++) {
        if (time < rows[i].end) {
          active.push(rows[i]);
          next = Math.min(next, rows[i].end);
        }
      }
      return { rows: active, next: Math.min(next, rows[i]?.start ?? Infinity) };
    }

    function update({ video, watchId, enabled, kind = "ai", source, target, trackId = "", title, selection = {} }) {
      const official = kind === "official";
      const requestedLanguage = official ? target : selection.language || "";
      if (finishedAI && (finishedAI.watchId !== watchId || (video && finishedAI.video !== video))) finishedAI = null;
      if (job && (job.watchId !== watchId || (video && job.video !== video) || (enabled && (job.kind !== kind
        || job.source !== source || job.target !== target || job.trackId !== trackId)))) {
        if (job.kind === "ai" && job.source !== "current" && job.watchId === watchId && job.video === video
          && job.rows.length && (translateTrack ? job.fileComplete : job.done === job.rows.length)) finishedAI = job;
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
      if (!job && kind === "ai" && finishedAI?.source === source && finishedAI?.target === target) job = finishedAI;
      if (selection.status && selection.status !== "ready") {
        active = false;
        return { status: "source_" + selection.status, text: "" };
      }
      if (!job) {
        job = { video, watchId, kind, source, target, trackId, title, requestedLanguage, track: selection.track,
          language: requestedLanguage, request: null, attempts: 0, nextAttempt: 0, assetReady: false,
          dialogueRetries: 0, lastDialogue: "", rows: [], done: 0, queue: null, recheckSource: false, reason: "", error: "" };
      }
      if (!active) {
        job.error = "";
        job.reason = "";
        job.attempts = 0;
        job.nextAttempt = 0;
        job.dialogueRetries = 0;
        if (kind === "ai" && source === "current" && job.rows.length) job.recheckSource = true;
        if (job.queue) {
          job.queue.availableAt = 0;
          for (const batch of job.queue.retry) batch.busyRetries = 0;
        }
      }
      active = true;
      if (!job.title && title) job.title = title;
      probe(job);
      const total = job.recheckSource ? 0 : job.rows.length;
      schedule(job);
      const complete = total > 0 && (official || (translateTrack ? job.fileComplete : job.done === total));
      let status = "bulk_loading";
      if (job.error) status = job.error;
      else if (complete) status = official ? "official_ready" : "bulk_ready";
      else if (total) status = "bulk_progress";
      else if (job.attempts && !job.request) status = "bulk_unavailable";
      const { rows, next } = total && !video.seeking && Number.isFinite(video.currentTime)
        ? activeRows(job.rows, video.currentTime) : { rows: [], next: Infinity };
      const text = job.imageTrack ? "" : rows.map(row => official ? row.text : row.translation).filter(Boolean).join("\n");
      let reason = status === "bulk_unavailable" ? job.reason : "";
      if (reason === "needs_dialogue" && job.dialogueRetries >= MAX_DIALOGUE_RETRIES) reason = "dialogue_unconfirmed";
      if (reason === "target_unverified" && job.dialogueRetries < MAX_DIALOGUE_RETRIES) reason = "waiting_target_dialogue";
      if (reason === "target_unverified_terminal") reason = "target_unverified";
      return { status, text, nextCueTime: next, images: job.imageTrack ? rows : [], imageTrack: job.imageTrack, reason,
        languageMismatch: reason === "language_mismatch" ? job.languageMismatch : undefined,
        language: job.language, done: official ? total : Math.min(total, job.done), total, inFlight: job.queue?.pending || 0 };
    }

    function noteAsset() {
      if (active && job && (!job.rows.length || job.recheckSource)) job.assetReady = true;
    }
    return { update, noteAsset, needsRetry };
  }
  return { createController };
});
