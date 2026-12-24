// Extension settings: defaults, normalization, and pure helpers.
export const QUALITIES = ["best", "1080", "720", "480"];
export const COOKIE_BROWSERS = ["none", "firefox", "librewolf", "chromium", "brave"];

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  interceptOnYouTube: true,
  quality: "best",
  cookiesFromBrowser: "none",
});

export function normalizeSettings(saved) {
  const input = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  return {
    enabled: typeof input.enabled === "boolean" ? input.enabled : DEFAULT_SETTINGS.enabled,
    interceptOnYouTube:
      typeof input.interceptOnYouTube === "boolean"
        ? input.interceptOnYouTube
        : DEFAULT_SETTINGS.interceptOnYouTube,
    quality: QUALITIES.includes(input.quality) ? input.quality : DEFAULT_SETTINGS.quality,
    cookiesFromBrowser: COOKIE_BROWSERS.includes(input.cookiesFromBrowser)
      ? input.cookiesFromBrowser
      : DEFAULT_SETTINGS.cookiesFromBrowser,
  };
}

export function mergeSettings(saved, patch) {
  const next = normalizeSettings(saved);
  const updates = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
  if (typeof updates.enabled === "boolean") next.enabled = updates.enabled;
  if (typeof updates.interceptOnYouTube === "boolean") {
    next.interceptOnYouTube = updates.interceptOnYouTube;
  }
  if (QUALITIES.includes(updates.quality)) next.quality = updates.quality;
  if (COOKIE_BROWSERS.includes(updates.cookiesFromBrowser)) {
    next.cookiesFromBrowser = updates.cookiesFromBrowser;
  }
  return next;
}

/** Options object sent to the native host. */
export function nativeOptions(settings) {
  const s = normalizeSettings(settings);
  return {
    quality: s.quality,
    cookiesFromBrowser: s.cookiesFromBrowser,
  };
}
