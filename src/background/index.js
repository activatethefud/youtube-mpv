import { normalizeSettings, mergeSettings, nativeOptions } from "../lib/settings.js";
import "../lib/youtube-url.js";

const api = globalThis.browser;
const yt = globalThis.YoutubeMpv;

const HOST_NAME = "org.activatethefud.youtube_mpv";
const MENU_ID = "youtube-mpv-open";
const NATIVE_TIMEOUT_MS = 5000;

let settings = normalizeSettings(null);
let ready = init();
let flashTimer = null;

async function init() {
  try {
    const stored = await api.storage.local.get("settings");
    settings = normalizeSettings(stored?.settings);
    await api.storage.local.set({ settings });
    console.info("YouTube → mpv background ready");
  } catch (err) {
    console.warn("youtube-mpv: settings init failed", err);
  }
}

async function ensureContextMenu() {
  try {
    await api.contextMenus.removeAll();
    await api.contextMenus.create({
      id: MENU_ID,
      title: "Open link in mpv",
      contexts: ["link"],
    });
  } catch (err) {
    console.warn("youtube-mpv: context menu setup failed", err);
  }
}

function flashBadge(text, title) {
  try {
    api.action.setBadgeText({ text });
    api.action.setBadgeBackgroundColor({ color: "#b91c1c" });
    if (title) api.action.setTitle({ title });
    if (flashTimer !== null) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashTimer = null;
      try {
        api.action.setBadgeText({ text: "" });
        api.action.setTitle({ title: "YouTube → mpv" });
      } catch {
        // ignore
      }
    }, 3500);
  } catch {
    // ignore
  }
}

/** Send one request to the native host and wait for its reply. */
function nativeRequest(message) {
  return new Promise((resolve) => {
    let port;
    let settled = false;
    let timer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      try {
        port?.disconnect();
      } catch {
        // ignore
      }
      resolve(result);
    };

    try {
      port = api.runtime.connectNative(HOST_NAME);
    } catch (err) {
      resolve({ ok: false, error: String(err?.message ?? err) });
      return;
    }

    port.onMessage.addListener((msg) => finish(msg));
    port.onDisconnect.addListener(() => {
      const err = api.runtime.lastError?.message;
      finish({ ok: false, error: err || "Native host disconnected" });
    });

    timer = setTimeout(
      () => finish({ ok: false, error: "Native host timed out" }),
      NATIVE_TIMEOUT_MS,
    );

    try {
      port.postMessage(message);
    } catch (err) {
      finish({ ok: false, error: String(err?.message ?? err) });
    }
  });
}

async function pingHost() {
  const result = await nativeRequest({ type: "ping" });
  if (result && result.ok) {
    return {
      ok: true,
      hostVersion: result.hostVersion ?? null,
      mpv: result.mpv ?? null,
      ytdlp: result.ytdlp ?? null,
    };
  }
  return {
    ok: false,
    error: result?.error || "Native host not installed",
  };
}

async function openUrl(rawUrl) {
  await ready;
  let parsed = null;
  try {
    parsed = yt.parseYouTubeUrl(rawUrl);
  } catch {
    parsed = null;
  }
  if (!parsed) return { ok: false, error: "Not a YouTube video or playlist URL" };

  const result = await nativeRequest({
    type: "open",
    url: parsed.url,
    options: nativeOptions(settings),
  });
  if (!result || !result.ok) {
    const error = result?.error || "Native host error";
    flashBadge("!", `YouTube → mpv: ${error}`);
    return { ok: false, error };
  }
  return { ok: true, mode: result.mode ?? "spawned", url: parsed.url };
}

async function buildState(url) {
  await ready;
  let currentVideo = null;
  if (typeof url === "string" && url) {
    try {
      currentVideo = yt.parseYouTubeUrl(url)?.url ?? null;
    } catch {
      currentVideo = null;
    }
  }
  return {
    settings,
    currentVideo,
    host: await pingHost(),
  };
}

async function handleMessage(message) {
  await ready;
  const msg = message && typeof message === "object" ? message : {};
  switch (msg.type) {
    case "open":
      return openUrl(msg.url);

    case "openUrl":
      // Manual "open current tab" action: bypasses the auto-intercept toggle.
      return openUrl(msg.url);

    case "getState":
      return buildState(msg.url);

    case "setSettings": {
      settings = mergeSettings(settings, msg.patch);
      try {
        await api.storage.local.set({ settings });
      } catch (err) {
        console.warn("youtube-mpv: could not save settings", err);
      }
      return { ok: true, settings };
    }

    case "ping":
      return pingHost();

    default:
      return { ok: false, error: `Unknown message: ${msg.type}` };
  }
}

// Register listeners synchronously so the MV3 event page wakes for them.
api.runtime.onInstalled.addListener(() => {
  void ensureContextMenu();
  void ready;
});

api.runtime.onStartup.addListener(() => {
  void ready;
});

api.contextMenus.onClicked.addListener((info) => {
  if (info?.menuItemId !== MENU_ID) return;
  if (typeof info.linkUrl !== "string") return;
  void openUrl(info.linkUrl);
});

api.runtime.onMessage.addListener((message) => handleMessage(message));
