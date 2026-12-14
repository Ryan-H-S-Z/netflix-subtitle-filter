(function exposePlayerCaptions(root) {
  "use strict";
  const CAPTION_LAYER = '.player-timedtext, [data-uia="player-timedtext"]';
  const CAPTION_LINES = '.player-timedtext-text-container, [data-uia="player-timedtext-text-container"]';

  // Measure once per player layout. Netflix may use separate containers for
  // each row, or wrap text inside a single container. Text fragments distinguish
  // the latter from a tall single line without assuming a particular font size.
  function measure(video, frame) {
    const scope = video.closest?.('.watch-video, [data-uia="player"]') || video.ownerDocument;
    const lines = Array.from(scope?.querySelectorAll(CAPTION_LINES) || []);
    if (!lines.length) lines.push(...scope?.querySelectorAll(CAPTION_LAYER) || []);
    let top = Infinity, bottom = -Infinity, rowHeight = 0;
    const limit = (frame.bottom - frame.top) / 2;
    for (const line of lines) {
      if (!line.textContent?.trim() || line.checkVisibility?.({
        checkOpacity: true, checkVisibilityCSS: true
      }) === false) continue;
      const box = line.getBoundingClientRect();
      if (!box.height || box.height >= limit || box.right <= frame.left || box.left >= frame.right
        || box.bottom <= frame.top || box.top >= frame.bottom) continue;
      const range = video.ownerDocument.createRange();
      range.selectNodeContents(line);
      const fragments = Array.from(range.getClientRects()).filter(rect => rect.width && rect.height);
      // Inline spans and their text can produce multiple rects on the same row.
      const wrapped = fragments.length > 1 && Math.max(...fragments.map(rect => rect.top))
        >= Math.min(...fragments.map(rect => rect.bottom));
      rowHeight = Math.max(rowHeight, wrapped ? box.height / 2 : box.height);
      top = Math.min(top, box.top);
      bottom = Math.max(bottom, box.bottom);
    }
    if (!rowHeight || bottom - top >= limit) return null;
    return { top: Math.min(top, bottom - 2 * rowHeight), bottom };
  }

  // Wait briefly for a late first caption. The caller disconnects on success.
  function watchStartup(video, check) {
    const scope = video.closest?.('.watch-video, [data-uia="player"]') || video.parentElement;
    if (!scope) return;
    const selectors = CAPTION_LAYER + ", " + CAPTION_LINES;
    let frame = 0;
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        check();
      });
    }
    const observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.target.closest?.(selectors) || record.target.parentElement?.closest(selectors)
          || Array.from(record.addedNodes).some(node => node.matches?.(selectors) || node.querySelector?.(selectors))) {
          schedule();
          return;
        }
      }
    });
    observer.observe(scope, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:["style","class"]});
    const timer = setTimeout(stop, 3000);
    function stop() {
      observer.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    }
    return stop;
  }

  root.NetflixPlayerCaptions = Object.freeze({ measure, watchStartup });
})(globalThis);
