// The browser and the service must derive identical filenames and timestamps.
(function install(root) {
  "use strict";
  const version = "v1";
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
  async function filename(track) {
    validate(track);
    const bytes = encoder.encode(JSON.stringify([track.source, track.rows]));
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
  async function generate(track, request) {
    validate(track);
    const cues = track.rows.map((row, i) => ({ id: i + 1, text: row[2] }));
    const output = new Array(cues.length);
    const estimate = cue => 14 + Math.ceil(encoder.encode(cue.text).length * 1.4);
    async function batch(items, repair = false) {
      const response = await request(items, track);
      if (response.status === "incomplete" && response.incomplete_details?.reason === "max_output_tokens" && items.length > 1) {
        const middle = Math.ceil(items.length / 2);
        await batch(items.slice(0, middle)); await batch(items.slice(middle)); return;
      }
      if (response.status !== "completed") throw Error("api");
      const part = response.output?.flatMap(x => x.type === "message" ? x.content : []).find(x => x.type === "output_text");
      const result = JSON.parse(part?.text || "{}").translations;
      if (!Array.isArray(result)) throw Error("api");
      const pending = new Set(items.map(c => c.id));
      for (const item of result) {
        if (!pending.delete(item.id) || typeof item.text !== "string" || !item.text.trim()) throw Error("api");
        output[item.id - 1] = item.text;
      }
      if (pending.size) {
        if (repair) throw Error("api");
        await batch(items.filter(c => pending.has(c.id)), true);
      }
    }
    let start = 0, size = 0;
    for (let i = 0; i < cues.length; i++) {
      const cost = estimate(cues[i]);
      if (i > start && size + cost > 29000) { await batch(cues.slice(start, i)); start = i; size = 0; }
      size += cost;
    }
    await batch(cues.slice(start));
    return vtt(track, output);
  }
  const api = { filename, generate, validate, vtt };
  root.NetflixTrackFile = api;
  if (typeof module === "object") module.exports = api;
})(globalThis);
