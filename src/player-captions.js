(function exposePlayerCaptions(root) {
  "use strict";
  const CAPTION_LAYER = '.player-timedtext, [data-uia="player-timedtext"]';
  const CAPTION_LINES = '.player-timedtext-text-container, [data-uia="player-timedtext-text-container"]';

  function findAnchor(video, placement) {
    const scope = video.closest?.('.watch-video, [data-uia="player"]') || video.ownerDocument;
    const layers = Array.from(scope?.querySelectorAll(CAPTION_LAYER) || []);
    const lines = Array.from(scope?.querySelectorAll(CAPTION_LINES) || []);
    lines.push(...layers.filter(layer => !layer.querySelector(CAPTION_LINES)));
    const frame = video.getBoundingClientRect?.();
    let anchor = null;
    const below = placement === "below";
    let anchorEdge = below ? -Infinity : Infinity;
    for (const line of lines) {
      if (!line.getClientRects().length || line.checkVisibility?.({
        checkOpacity: true, checkVisibilityCSS: true
      }) === false) continue;
      const box = frame && line.getBoundingClientRect();
      if (box && (box.right <= frame.left || box.left >= frame.right || box.bottom <= frame.top || box.top >= frame.bottom)) continue;
      const text = line.innerText?.trim();
      if (text) {
        const edge = below ? box?.bottom : box?.top;
        if (!anchor || (below ? edge > anchorEdge : edge < anchorEdge)) {
          anchor = line;
          anchorEdge = edge;
        }
      }
    }
    return anchor;
  }

  root.NetflixPlayerCaptions = Object.freeze({ findAnchor });
})(globalThis);
