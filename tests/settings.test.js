import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  QUALITIES,
  COOKIE_BROWSERS,
  normalizeSettings,
  mergeSettings,
  nativeOptions,
} from "../src/lib/settings.js";

test("defaults are sane and safe", () => {
  assert.deepEqual(normalizeSettings(null), {
    enabled: true,
    interceptOnYouTube: true,
    quality: "best",
    cookiesFromBrowser: "none",
  });
  assert.deepEqual(DEFAULT_SETTINGS, normalizeSettings(undefined));
});

test("normalizeSettings repairs junk values", () => {
  const out = normalizeSettings({
    enabled: "yes",
    interceptOnYouTube: 0,
    quality: "4k",
    cookiesFromBrowser: "internet-explorer",
    extra: "ignored",
  });
  assert.deepEqual(out, {
    enabled: true,
    interceptOnYouTube: true,
    quality: "best",
    cookiesFromBrowser: "none",
  });
  for (const q of QUALITIES) assert.equal(normalizeSettings({ quality: q }).quality, q);
  for (const b of COOKIE_BROWSERS) {
    assert.equal(normalizeSettings({ cookiesFromBrowser: b }).cookiesFromBrowser, b);
  }
});

test("mergeSettings applies valid patches and ignores invalid ones", () => {
  const base = normalizeSettings(null);
  const next = mergeSettings(base, { enabled: false, quality: "720" });
  assert.equal(next.enabled, false);
  assert.equal(next.quality, "720");
  assert.equal(base.enabled, true);

  const bad = mergeSettings(next, { quality: "9999", cookiesFromBrowser: "chrome" });
  assert.equal(bad.quality, "720");
  assert.equal(bad.cookiesFromBrowser, "none");
});

test("nativeOptions only passes what the host understands", () => {
  const opts = nativeOptions({ quality: "1080", cookiesFromBrowser: "librewolf", enabled: false });
  assert.deepEqual(opts, { quality: "1080", cookiesFromBrowser: "librewolf" });
});
