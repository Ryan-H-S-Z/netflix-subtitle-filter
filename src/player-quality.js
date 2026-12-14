(function exposePlayerQuality(root) {
  "use strict";

  // Only ask for tracks the current player advertises. A request may be
  // accepted while the decoder is still showing a different representation.
  function create({ controls, panel, getVideoId, videoQuality }) {
    const section = controls.querySelector("#nch-quality");
    const choice = controls.querySelector("#nch-quality-choice");
    const status = controls.querySelector("#nch-quality-status");
    let video, watchId, target = 0, revision = 0, timer = null;
    let busy = false, loaded = false, note = "", retryTimes = [];
    let nextSample = 0, frameStats = "";
    const events = ["resize", "playing", "pause", "seeking", "seeked"];

    function show() {
      if (section.hidden || !section.open || panel.hidden) return;
      if (Date.now() >= nextSample) {
        nextSample = Date.now() + 1000;
        const frames = video?.getVideoPlaybackQuality?.();
        frameStats = frames?.totalVideoFrames ? ` · 累计丢帧 ${frames.droppedVideoFrames}/${frames.totalVideoFrames}` : "";
      }
      const dimensions = video?.videoWidth ? video.videoWidth + " × " + video.videoHeight : "读取中";
      const goal = target ? " · 目标 " + target + "p" : "";
      const message = "实际画质 " + dimensions + goal + frameStats + (note ? " · " + note : "");
      if (status.textContent !== message) status.textContent = message;
    }

    function cancelTimer() {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    }

    function canRestore() {
      return target && video?.isConnected && watchId === getVideoId() && !video.paused && !video.seeking
        && video.videoHeight > 0 && video.videoHeight !== target && !busy;
    }

    // A video resize signals a change in the decoded resolution. There is no
    // background poll. Allow short adaptive changes to settle before retrying.
    function checkResolution() {
      if (!canRestore()) {
        cancelTimer();
        if (target && video.videoHeight === target && !busy) note = "";
      } else if (timer === null) {
        retryTimes = retryTimes.filter(t => Date.now() - t < 60000);
        if (retryTimes.length >= 2) {
          note = "未能维持目标，已暂停重试";
        } else {
          note = "等待画质恢复";
          timer = window.setTimeout(() => {
            timer = null;
            if (!canRestore()) return;
            retryTimes.push(Date.now());
            void query(target, true);
          }, retryTimes.length ? 15000 : 8000);
        }
      }
      show();
    }

    function disarm() {
      cancelTimer();
      if (target) for (const name of events) video.removeEventListener(name, checkResolution);
      target = 0;
    }

    async function query(height = 0, retry = false) {
      if (section.hidden || busy || !video?.readyState || !watchId || watchId !== getVideoId()) return;
      const request = ++revision;
      busy = true;
      choice.disabled = true;
      note = height ? "正在请求 " + height + "p" : "读取可选清晰度中";
      show();
      const result = await videoQuality(video, watchId, height).catch(() => null);
      if (request !== revision || watchId !== getVideoId()) return;
      busy = false;
      loaded = true;
      const heights = (Array.isArray(result?.heights) ? result.heights : [])
        .filter(h => Number.isSafeInteger(h) && h > 0 && h <= 8640);
      const accepted = height && heights.includes(height) && result?.status === "requested";
      if (accepted) {
        disarm();
        target = height;
        if (!retry) retryTimes = [];
        for (const name of events) video.addEventListener(name, checkResolution);
      } else if (retry || (target && !heights.includes(target))) {
        disarm();
      }
      choice.replaceChildren(new Option(target ? "自动（刷新播放页）" : "自动", "0"),
        ...heights.map(h => new Option(h === 2160 ? "4K（2160p）" : h + "p", String(h))));
      choice.value = String(target);
      choice.disabled = !heights.length;
      note = !heights.length ? "播放器未提供可选清晰度" : height && !accepted ? "播放器未接受切换请求" : "";
      if (accepted || (!height && target)) checkResolution();
      else show();
    }

    section.addEventListener("toggle", () => {
      if (section.open) void query();
    });
    choice.addEventListener("change", () => {
      if (section.hidden || busy) return;
      const height = Number(choice.value);
      if (height) void query(height);
      else if (target) {
        disarm();
        window.location.reload();
      }
    });

    function update(nextVideo, nextId, enabled) {
      if (section.hidden !== !enabled || nextVideo !== video || watchId !== nextId) {
        disarm();
        section.hidden = !enabled;
        revision++;
        watchId = nextId;
        video = nextVideo;
        loaded = busy = false;
        nextSample = 0;
        note = frameStats = "";
        choice.disabled = true;
        choice.replaceChildren();
      }
      if (!enabled || !section.open || panel.hidden) return;
      if (!loaded && !busy && video?.readyState) void query();
      show();
    }
    return { update };
  }

  root.NetflixPlayerQuality = Object.freeze({ create });
})(globalThis);
