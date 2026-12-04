(function install(root) {
  "use strict";
  const endpoint = "https://service.zkteco.co.th:19999/netflix-subtitles/v1/";
  const files = root.NetflixTrackFile;
  const api = root.NetflixSubtitleTranslationApi;
  const jobs = new Map();
  function parse(track, vtt) {
    if (typeof vtt !== "string" || !vtt.startsWith("WEBVTT")) throw Error("invalid");
    const { cues } = root.NetflixSubtitleTools.parseSubtitles(vtt, "translation.vtt");
    if (cues.length !== track.rows.length || !cues.every((cue, i) =>
      Math.round(cue.start * 1000) === track.rows[i][0] && Math.round(cue.end * 1000) === track.rows[i][1])) throw Error("invalid");
    return { ok: true, translations: cues.map(cue => cue.text) };
  }
  async function personal(key, track) {
    if (!await chrome.permissions.contains({ origins:["https://api.openai.com/*"] })) throw Error("permission");
    return files.generate(track, async cues => {
      const body = api.wholeRequest(cues, track);
      body.stream = true;
      const response = await fetch("https://api.openai.com/v1/responses", {
        method:"POST", headers:{Authorization:"Bearer " + key,"Content-Type":"application/json"},
        body:JSON.stringify(body), credentials:"omit", redirect:"error", signal:AbortSignal.timeout(240000)
      });
      if (!response.ok) throw Error(response.status === 429 ? "rate_limit" : response.status === 401 ? "auth" : "api");
      const result = await api.readStreamedResponse(response);
      if (!result) throw Error("api");
      return result;
    });
  }
  async function run(message, sender) {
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
      } catch { if (!key) throw Error("network"); }
      if (!key && !token) throw Error("service_token_missing");
      return {ok:false,missing:true,payer:key ? "personal" : "service"};
    }
    const payer = message.payer;
    if (payer === "personal" && !key) throw Error("no_key");
    if (payer !== "personal" && (payer !== "service" || !token)) throw Error("service_token_missing");
    const jobKey = payer + "/" + name;
    if (!jobs.has(jobKey)) {
      const generate = async () => {
        if (payer === "personal") return keep(await personal(key, track));
        const response = await fetch(endpoint + name,{
          method:"POST", headers:{Authorization:"Bearer " + token,"Content-Type":"application/json"},
          body:JSON.stringify(track),credentials:"omit",redirect:"error",signal:AbortSignal.timeout(900000)
        });
        if (!response.ok) throw Error(({403:"service_token_invalid",429:"busy",503:"service_key_missing"})[response.status] || "api");
        return keep(await response.text());
      };
      jobs.set(jobKey,generate().finally(() => jobs.delete(jobKey)));
    }
    return jobs.get(jobKey);
  }
  root.NetflixTrackService = async (message,sender) => {
    const timer = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}),20000);
    try { return await run(message,sender); }
    catch (e) { return {ok:false,error:["auth","invalid","permission","rate_limit","no_key","service_token_missing","service_token_invalid","service_key_missing","busy","api"].includes(e.message) ? e.message : "network"}; }
    finally { clearInterval(timer); }
  };
})(globalThis);
