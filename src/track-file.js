// The browser and the service must derive identical filenames and timestamps.
(function install(root) {
  "use strict";
  const version = "v2";
  const maxCuesPerBatch = 100;
  const encoder = new TextEncoder();
  const lang = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;
  function validate(track) {
    if (!track || !/^\d{1,20}$/.test(track.watchId) || !lang.test(track.source) || !lang.test(track.target)
      || !Array.isArray(track.rows) || !track.rows.length || track.rows.length > 20000) throw Error("invalid");
    let units = 0;
    for (const row of track.rows) {
      if (!Array.isArray(row) || row.length !== 3) throw Error("invalid");
      const [start, end, text] = row;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end >= 3600000000
        || typeof text !== "string" || !text.trim() || text.length > 2000) throw Error("invalid");
      units += text.length;
    }
    if (units > 500000 || (track.title && (typeof track.title !== "string" || track.title.length > 180))) throw Error("invalid");
  }
  function isSimplification(track) {
    return track.target === "zh-hans" && /^zh-(?:hant|tw|hk|mo)(?:-|$)/i.test(track.source);
  }
  async function filename(track) {
    validate(track);
    const identity = [track.source, track.rows];
    if (isSimplification(track)) identity.push("opencc-1");
    const bytes = encoder.encode(JSON.stringify(identity));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return [track.watchId, Array.from(hash, n => n.toString(16).padStart(2, "0")).join(""), track.target, version, "vtt"].join(".");
  }
  function stamp(ms) {
    return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map(n => String(n).padStart(2, "0")).join(":") + "." + String(ms % 1000).padStart(3, "0");
  }
  function vtt(track, translations) {
    return "WEBVTT\n\n" + track.rows.map(([start, end], i) => {
      const text = translations[i].trim().replace(/\r/g, "").replace(/\n\s*\n/g, "\n")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return (i + 1) + "\n" + stamp(start) + " --> " + stamp(end) + "\n" + text;
    }).join("\n\n") + "\n";
  }
  async function generate(track, request, concurrency = 1, report = () => {}, progress = {}) {
    validate(track);
    const allCues = track.rows.map((row, i) => ({ id: i + 1, text: row[2] }));
    const output = progress.saved ?? new Array(allCues.length).fill(null);
    if (!Array.isArray(output) || output.length !== allCues.length ||
      output.some(text => text !== null && (typeof text !== "string" || !text.trim()))) throw Error("invalid_checkpoint");
    const cues = allCues.filter(cue => output[cue.id - 1] === null);
    if (cues.length < allCues.length) report("job_resume", { saved: allCues.length - cues.length, remaining: cues.length });
    const publish = progress.publish;
    if (publish && progress.saved) publish(allCues.filter(c => output[c.id - 1] !== null).map(c => [c.id, output[c.id - 1]]));
    const estimate = cue => 14 + Math.ceil(encoder.encode(cue.text).length * 1.4);
    let failure;
    let sequence = 0;
    async function batch(items, purpose = "translate") {
      if (failure) throw failure;
      const batchId = ++sequence;
      const started = Date.now();
      const log = (event, fields = {}) => report(event, { batchId, ms: Date.now() - started, ...fields });
      log("batch_start", { purpose, count: items.length, first: items[0].id, last: items.at(-1).id });
      let remaining;
      let split = false;
      let stage = "upstream";
      try {
        const response = await request(items, track, log);
        stage = "validation";
        split = response.status === "incomplete" && response.incomplete_details?.reason === "max_output_tokens" && items.length > 1;
        if (!split) {
          if (response.status !== "completed") throw Error("model_incomplete");
          const part = response.output?.flatMap(x => x.type === "message" ? x.content : []).find(x => x.type === "output_text");
          if (!part) throw Error("missing_output_text");
          const result = JSON.parse(part.text).translations;
          if (!Array.isArray(result)) throw Error("invalid_translations");
          remaining = new Set(items.map(c => c.id));
          for (const item of result) {
            if (!remaining.delete(item?.id)) throw Error("unexpected_cue_id");
          }
          for (const item of result) {
            if (item.source === allCues[item.id - 1].text && typeof item.text === "string" && item.text.trim()) {
              output[item.id - 1] = item.text;
            } else remaining.add(item.id);
          }
          if (remaining.size < items.length && progress.save) {
            stage = "checkpoint";
            await progress.save(output);
            stage = "validation";
          }
          if (publish) publish(items.filter(c => !remaining.has(c.id)).map(c => [c.id, output[c.id - 1]]));
          if (remaining.size && purpose === "repair" && items.length === 1) throw Error("missing_cue_ids");
        }
        log("batch_end", { outcome: split ? "split" : remaining.size ? "repair" : "ok", missing: remaining?.size });
      } catch (error) {
        const known = ["api","rate_limit","daily_limit","model_incomplete","missing_output_text","invalid_translations","unexpected_cue_id","empty_translation","missing_cue_ids"];
        const reason = known.includes(error.message) ? error.message : error.name === "SyntaxError" ? "invalid_json"
          : error.name === "TimeoutError" ? "timeout" : stage === "upstream" ? "request_failed" : "invalid_response";
        log("batch_failed", { stage, reason });
        throw error;
      }
      if (split) {
        const middle = Math.ceil(items.length / 2);
        await batch(items.slice(0, middle), "split");
        await batch(items.slice(middle), "split");
      } else if (remaining.size) {
        const missing = items.filter(c => remaining.has(c.id));
        const limit = purpose === "repair" ? Math.ceil(items.length / 2) : 32;
        for (let i = 0; i < missing.length; i += limit) {
          await batch(missing.slice(i, i + limit), "repair");
        }
      }
    }
    async function runGroup(cues) {
      const batches = [];
      let start = 0, size = 0;
      for (let i = 0; i < cues.length; i++) {
        const cost = estimate(cues[i]);
        if (i > start && (i - start >= maxCuesPerBatch || size + cost > 16000)) {
          batches.push(cues.slice(start, i));
          start = i;
          size = 0;
        }
        size += cost;
      }
      if (start < cues.length) batches.push(cues.slice(start));
      let next = 0;
      async function worker() {
        while (!failure && next < batches.length) {
          const items = batches[next++];
          try { await batch(items); }
          catch (error) { failure = error; }
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
      if (failure) throw failure;
    }
    const at = progress.playheadMs;
    if (Number.isSafeInteger(at) && at >= 0) {
      const upcoming = [], preceding = [], rest = [];
      for (const cue of cues) {
        const [start, end] = track.rows[cue.id - 1];
        if (end > at && start <= at + 300000) upcoming.push(cue);
        else if (end > at - 300000 && end <= at) preceding.push(cue);
        else rest.push(cue);
      }
      // Keep the two sides in separate batches so playback can start with the current dialogue.
      await runGroup(upcoming);
      await runGroup(preceding);
      await runGroup(rest);
    } else await runGroup(cues);
    return vtt(track, output);
  }
  const api = { filename, generate, validate, vtt, isSimplification };
  root.NetflixTrackFile = api;
  if (typeof module === "object") module.exports = api;
})(globalThis);
