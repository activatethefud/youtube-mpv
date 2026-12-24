// Intercepts clicks on YouTube links anywhere on the web and asks the
// background page to open them in mpv.
(() => {
  "use strict";

  const api = globalThis.browser;
  const yt = globalThis.YoutubeMpv;
  if (!api || !yt) return;

  const DEFAULTS = { enabled: true, interceptOnYouTube: true };
  let settings = { ...DEFAULTS };
  let toastEl = null;
  let toastTimer = null;

  function applySettings(stored) {
    const s = stored && typeof stored === "object" ? stored : {};
    settings = {
      enabled: s.enabled !== false,
      interceptOnYouTube: s.interceptOnYouTube !== false,
    };
  }

  function loadSettings() {
    try {
      api.storage.local
        .get("settings")
        .then((result) => applySettings(result?.settings))
        .catch(() => {});
    } catch {
      // ignore
    }
  }

  function showToast(text, ok = true) {
    try {
      if (!toastEl) {
        toastEl = document.createElement("div");
        toastEl.id = "youtube-mpv-toast";
        toastEl.setAttribute("role", "status");
        Object.assign(toastEl.style, {
          position: "fixed",
          right: "16px",
          bottom: "16px",
          zIndex: "2147483647",
          padding: "8px 12px",
          borderRadius: "8px",
          font: "13px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
          color: "#f8fafc",
          background: "#0f172a",
          boxShadow: "0 4px 16px rgba(0,0,0,0.35)",
          opacity: "0",
          transition: "opacity 0.15s ease",
          pointerEvents: "none",
          maxWidth: "320px",
        });
        (document.body || document.documentElement).appendChild(toastEl);
      }
      toastEl.textContent = text;
      toastEl.style.background = ok ? "#0f172a" : "#b91c1c";
      toastEl.style.opacity = "1";
      if (toastTimer !== null) clearTimeout(toastTimer);
      toastTimer = setTimeout(
        () => {
          if (toastEl) toastEl.style.opacity = "0";
          toastTimer = null;
        },
        ok ? 1600 : 4500,
      );
    } catch {
      // never break the page over a toast
    }
  }

  function findYouTubeLink(event) {
    if (!settings.enabled) return null;
    // Let power users bypass interception with modifier keys.
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return null;

    const target = event.target;
    const anchor = target && typeof target.closest === "function" ? target.closest("a[href]") : null;
    if (!anchor) return null;

    let parsed = null;
    try {
      parsed = yt.parseYouTubeUrl(anchor.href);
    } catch {
      return null;
    }
    if (!parsed) return null;
    if (settings.interceptOnYouTube === false && yt.isYouTubeHost(location.hostname)) return null;
    return parsed;
  }

  function handlePointer(event, isAux) {
    if (isAux) {
      if (event.button !== 1) return;
    } else if (event.button !== 0) {
      return;
    }
    const parsed = findYouTubeLink(event);
    if (!parsed) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    api.runtime
      .sendMessage({ type: "open", url: parsed.url })
      .then((result) => {
        if (result && result.ok) {
          showToast(result.mode === "queued" ? "Added to mpv queue" : "Opening in mpv");
        } else {
          showToast(`mpv: ${result?.error || "could not open link"}`, false);
        }
      })
      .catch((err) => {
        showToast(`mpv: ${err?.message || "could not reach background"}`, false);
      });
  }

  loadSettings();
  try {
    api.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.settings) applySettings(changes.settings.newValue);
    });
  } catch {
    // ignore
  }

  window.addEventListener("click", (event) => handlePointer(event, false), true);
  window.addEventListener("auxclick", (event) => handlePointer(event, true), true);
  // Suppress Firefox's middle-click "open link in new tab" default before it
  // fires; auxclick then sends the URL to mpv.
  window.addEventListener(
    "mousedown",
    (event) => {
      if (event.button !== 1) return;
      if (findYouTubeLink(event)) event.preventDefault();
    },
    true,
  );
})();
