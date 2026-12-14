(function exposeSecondaryMenu(root, factory) {
  const config = typeof module === "object" && module.exports ? require("./config.js") : root.NetflixSubtitleConfig;
  const api = factory(config);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.NetflixSecondarySubtitleMenu = api;
})(globalThis, function createSecondaryMenuTools(config) {
  "use strict";

  const menuSelector = '[data-uia="selector-audio-subtitle"]';
  const subtitleRow = '[data-uia^="subtitle-item-"]';
  const labels = {
    en: { convert: "Simplified Chinese (converted)", heading: "Second subtitles", off: "Off", ai: "AI translation", billing: "New translations use service credit or your OpenAI key." },
    hans: { convert: "繁体转简体", heading: "第二字幕", off: "关闭", ai: "AI 翻译", billing: "生成新译文会使用服务额度或个人 OpenAI 密钥。" },
    hant: { convert: "繁體轉簡體", heading: "第二字幕", off: "關閉", ai: "AI 翻譯", billing: "產生新譯文會使用服務額度或個人 OpenAI 金鑰。" }
  };

  function menuLabels(locale) {
    if (!/^zh/i.test(locale)) return labels.en;
    return /hant|tw|hk|mo/i.test(locale) ? labels.hant : labels.hans;
  }

  function listChoices(available, inventoryReady, locale, settings) {
    const copy = menuLabels(locale);
    const choices = [{ kind: "off", label: copy.off }];
    for (const track of available) {
      if (!track?.language) continue;
      choices.push({ kind: "official", target: track.language, trackId: track.id, label: track.label || track.language });
    }
    if (!inventoryReady) return choices;
    let names;
    try { names = new Intl.DisplayNames([locale], { type: "language" }); } catch { /* Use the configured label. */ }
    for (const { code, label } of Object.values(config.LANGUAGES)) {
      if (config.matchOfficialLanguage(available, code) || !config.canGenerate(settings, available, code)) continue;
      const name = names?.of(code) || label;
      const convert = Boolean(config.traditionalSource(available, code));
      choices.push({ kind: "ai", target: code, label: convert ? copy.convert : name, billed: !convert });
    }
    return choices;
  }

  function create({ document: doc, getState, onSelect }) {
    let column;
    let list;
    let heading;
    let status;
    let buttons = [];
    let choices = [];
    let signature = "";
    let selected = -1;

    function dispose() {
      column?.remove();
      column = list = heading = status = null;
      buttons = [];
      choices = [];
      signature = "";
      selected = -1;
    }

    function moveTabStop(index) {
      buttons.forEach((button, i) => { button.tabIndex = i === index ? 0 : -1; });
    }

    function keydown(event) {
      const index = buttons.indexOf(event.target);
      if (index < 0) return;
      // Use the browser's native button activation for Space and Enter. Arrow
      // navigation moves focus only, so exploring AI choices creates no request.
      if (event.key === "Enter" || event.key === " ") {
        event.stopPropagation();
        return;
      }
      const next = { ArrowDown: Math.min(index + 1, buttons.length - 1), ArrowUp: Math.max(index - 1, 0),
        Home: 0, End: buttons.length - 1 }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      event.stopPropagation();
      buttons[next].focus();
    }

    function mount(sibling) {
      column = doc.createElement("section");
      column.dataset.nchSecondaryMenu = "";
      heading = doc.createElement("h3");
      list = doc.createElement("div");
      list.setAttribute("role", "listbox");
      list.addEventListener("keydown", keydown);
      status = doc.createElement("div");
      status.setAttribute("role", "status");
      column.append(heading, list, status);
      sibling.after(column);
    }

    function buildOptions(available, ready, locale, settings) {
      const oldFocus = choices[buttons.indexOf(doc.activeElement)];
      const copy = menuLabels(locale);
      heading.textContent = copy.heading;
      list.setAttribute("aria-label", copy.heading);
      choices = listChoices(available, ready, locale, settings);
      buttons = choices.map(({ kind, target, trackId, label, billed }, index) => {
        const button = doc.createElement("button");
        button.type = "button";
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", "false");
        button.tabIndex = -1;
        button.textContent = label;
        if (billed) {
          button.dataset.nchAi = "";
          button.setAttribute("aria-label", label + " · " + copy.ai);
          button.title = copy.billing;
        }
        button.addEventListener("focus", () => moveTabStop(index));
        button.addEventListener("click", event => {
          event.stopPropagation();
          if (!event.isTrusted || selected === index) return;
          const choice = { kind };
          if (target) choice.target = target;
          if (trackId != null) choice.trackId = trackId;
          onSelect(choice);
        });
        return button;
      });
      list.replaceChildren(...buttons);
      selected = -1;
      if (oldFocus) {
        const index = choices.findIndex(item => item.kind === oldFocus.kind && item.target === oldFocus.target
          && item.trackId === oldFocus.trackId);
        buttons[Math.max(0, index)].focus();
      }
    }

    function update() {
      const onPlayer = /^\/watch\/\d+\/?$/.test(doc.location.pathname);
      const host = onPlayer && doc.querySelector(menuSelector);
      let sibling = host && host.querySelector(subtitleRow);
      while (sibling && sibling.parentElement !== host) sibling = sibling.parentElement;
      if (!sibling) {
        if (column) dispose();
        return;
      }
      if (!column || column.parentElement !== host) {
        dispose();
        mount(sibling);
      }
      const state = getState();
      const available = state.available || [];
      const locale = state.locale || doc.documentElement.lang || "en";
      const next = JSON.stringify([locale, state.inventoryReady, state.aiTranslationEnabled, state.chineseConversionEnabled, available.map(item => [item.language, item.label, item.id])]);
      if (signature !== next) {
        signature = next;
        buildOptions(available, state.inventoryReady, locale, state);
      }
      const kind = state.enabled === false ? "off" : state.kind;
      const trackId = String(state.trackId ?? "");
      const official = kind === "official" && ((trackId && available.find(item => String(item.id ?? "") === trackId))
        || config.matchOfficialLanguage(available, state.language || state.target));
      const index = choices.findIndex(item => item.kind === kind && (kind === "off"
        || (kind === "ai" ? item.target === state.target : official && item.target === official.language && item.trackId === official.id)));
      if (selected !== index || !buttons.some(button => button.tabIndex === 0)) {
        buttons[selected]?.setAttribute("aria-selected", "false");
        buttons[index]?.setAttribute("aria-selected", "true");
        selected = index;
        if (!list.contains(doc.activeElement)) moveTabStop(Math.max(0, index));
      }
      const text = kind === "off" ? "" : state.statusText || "";
      if (status.textContent !== text) status.textContent = text;
    }
    return { update, dispose, mounted: () => Boolean(column?.isConnected) };
  }

  return { create };
});
