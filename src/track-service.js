(function install(root) {
  "use strict";
  const endpoint = "https://service.zkteco.co.th:19999/netflix-subtitles/v1/";
  const files = root.NetflixTrackFile;
  const api = root.NetflixSubtitleTranslationApi;
  const jobs = new Map();
  const personalRequests = new Set();
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== "sync" || (changes.secondaryEnabled?.newValue !== false && changes.aiTranslationEnabled?.newValue !== false)) return;
    for (const controller of personalRequests) controller.abort();
  });

  async function checkEnabled(track) {
    const feature = files.isSimplification(track) ? "chineseConversionEnabled" : "aiTranslationEnabled";
    const settings = await chrome.storage.sync.get(["secondaryEnabled", feature]);
    if (settings.secondaryEnabled === false || settings[feature] === false) throw Error("cancelled");
  }
  function parse(track, vtt) {
    if (typeof vtt !== "string" || !vtt.startsWith("WEBVTT")) throw Error("invalid");
    const { cues } = root.NetflixSubtitleTools.parseSubtitles(vtt, "translation.vtt");
    if (cues.length !== track.rows.length || !cues.every((cue, i) =>
      Math.round(cue.start * 1000) === track.rows[i][0] && Math.round(cue.end * 1000) === track.rows[i][1])) throw Error("invalid");
    return { ok: true, translations: cues.map(cue => cue.text) };
  }
  async function personal(key, track, publish) {
    if (!await chrome.permissions.contains({ origins:["https://api.openai.com/*"] })) throw Error("permission");
    const controller = new AbortController();
    personalRequests.add(controller);
    try {
      await checkEnabled(track);
      return await files.generate(track, async cues => {
        if (controller.signal.aborted) throw Error("cancelled");
        const timer = setTimeout(() => controller.abort("timeout"), 240000);
        try {
          return await requestBatch(cues);
        } finally {
          clearTimeout(timer);
        }
      }, 1, undefined, { playheadMs: track.playheadMs, publish });
    } catch (error) {
      if (controller.signal.aborted && controller.signal.reason !== "timeout") throw Error("cancelled");
      throw error;
    } finally {
      personalRequests.delete(controller);
    }

    async function requestBatch(cues) {
      const body = api.wholeRequest(cues, track);
      body.stream = true;
      const response = await fetch("https://api.openai.com/v1/responses", {
        method:"POST", headers:{Authorization:"Bearer " + key,"Content-Type":"application/json"},
        body:JSON.stringify(body), credentials:"omit", redirect:"error", signal:controller.signal
      });
      if (!response.ok) throw Error(response.status === 429 ? "rate_limit" : response.status === 401 ? "auth" : "api");
      const result = await api.readStreamedResponse(response);
      if (!result) throw Error("api");
      return result;
    }
  }
  async function readStream(response, publish) {
    if (!response.headers.get("Content-Type")?.includes("application/x-ndjson")) return response.text();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const event = JSON.parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
          if (event.error) throw Error(event.error);
          if (typeof event.vtt === "string") return event.vtt;
          if (event.entries) publish(event.entries);
        }
        if (done) throw Error("network");
      }
    } finally { await reader.cancel().catch(() => {}); }
  }
  async function run(message, sender, onProgress) {
    const track = message.track;
    if (!api.isPlaybackSender(sender) || String(track?.watchId) !== new URL(sender.tab.url).pathname.split("/")[2]
      || !Object.hasOwn(root.NetflixSubtitleConfig.LANGUAGES, track.target)) throw Error("permission");
    const name = await files.filename(track);
    const cacheKey = "translated/" + name;
    const local = (await chrome.storage.local.get(cacheKey))[cacheKey];
    if (local) {
      try { return parse(track,local); } catch { await chrome.storage.local.remove(cacheKey); }
    }
    const {openaiTranslationKey:key, subtitleServiceToken:token} = await chrome.storage.session.get(["openaiTranslationKey","subtitleServiceToken"]);
    const convert = files.isSimplification(track);
    await checkEnabled(track);
    async function keep(vtt) {
      const result = parse(track,vtt);
      await chrome.storage.local.set({[cacheKey]:vtt}).catch(() => {});
      return result;
    }
    if (message.type === "NCH_TRACK_LOOKUP") {
      try {
        const response = await fetch(endpoint + name,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(8000)});
        if (response.ok) return keep(await response.text());
        if (response.status !== 404) throw Error("network");
      } catch { if (convert || !key) throw Error("network"); }
      if ((convert || !key) && !token) throw Error("service_token_missing");
      return {ok:false,missing:true,payer:key && !convert ? "personal" : "service"};
    }
    const payer = convert ? "service" : message.payer;
    if (payer === "personal" && !key) throw Error("no_key");
    if (payer !== "personal" && (payer !== "service" || !token)) throw Error("service_token_missing");
    const jobKey = payer + "/" + name;
    if (!jobs.has(jobKey)) {
      const listeners = new Set();
      const ready = new Map();
      function publish(entries) {
        if (!Array.isArray(entries)) throw Error("invalid");
        for (const pair of entries) {
          if (!Array.isArray(pair)) throw Error("invalid");
          const [id, text] = pair;
          if (!Number.isInteger(id) || id < 1 || id > track.rows.length || typeof text !== "string" || !text.trim()) throw Error("invalid");
          ready.set(id, text);
        }
        for (const notify of listeners) notify(entries);
      }
      const generate = async () => {
        if (payer === "personal") return keep(await personal(key, track, publish));
        const response = await fetch(endpoint + name,{
          method:"POST", headers:{Accept:"application/x-ndjson", Authorization:"Bearer " + token,"Content-Type":"application/json"},
          body:JSON.stringify(track),credentials:"omit",redirect:"error"
        });
        if (!response.ok) throw Error(({403:"service_token_invalid",429:"busy",503:"service_key_missing"})[response.status] || "api");
        return keep(await readStream(response, publish));
      };
      jobs.set(jobKey,{ result: generate().finally(() => jobs.delete(jobKey)), listeners, ready });
    }
    const job = jobs.get(jobKey);
    if (onProgress) {
      job.listeners.add(onProgress);
      if (job.ready.size) onProgress([...job.ready]);
    }
    try { return await job.result; }
    finally { job.listeners.delete(onProgress); }
  }
  root.NetflixTrackService = async (message,sender,onProgress) => {
    const timer = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}),20000);
    try { return await run(message,sender,onProgress); }
    catch (e) { return {ok:false,error:["cancelled","auth","invalid","permission","daily_limit","rate_limit","no_key","service_token_missing","service_token_invalid","service_key_missing","busy","api"].includes(e.message) ? e.message : "network"}; }
    finally { clearInterval(timer); }
  };
})(globalThis);
