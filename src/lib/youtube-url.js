// YouTube URL detection and canonicalization.
// Loaded as a classic content script (defines globalThis.YoutubeMpv) and
// imported for side effects by the background module and Node tests.

(function (root) {
  "use strict";

  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;
  const TIME_TOKEN_RE = /^(?=\d)(?:\d+h)?(?:\d+m)?(?:\d+s)?$/;

  function normalizeHostname(hostname) {
    return String(hostname ?? "")
      .trim()
      .toLowerCase()
      .replace(/\.$/, "");
  }

  function isYouTubeHost(hostname) {
    const host = normalizeHostname(hostname);
    if (!host) return false;
    return (
      host === "youtube.com" ||
      host === "youtube-nocookie.com" ||
      host === "youtu.be" ||
      host.endsWith(".youtube.com") ||
      host.endsWith(".youtube-nocookie.com")
    );
  }

  function cleanTime(value) {
    if (value === null || value === undefined) return "";
    const t = String(value).trim();
    if (!t || t.length > 10) return "";
    if (/^\d{1,5}$/.test(t)) return t;
    return TIME_TOKEN_RE.test(t) ? t : "";
  }

  function cleanPlaylist(value) {
    const list = String(value ?? "").trim();
    return PLAYLIST_ID_RE.test(list) ? list : "";
  }

  function buildVideoUrl(videoId, { list, time } = {}) {
    const params = new URLSearchParams();
    params.set("v", videoId);
    const playlist = cleanPlaylist(list);
    if (playlist) params.set("list", playlist);
    const t = cleanTime(time);
    if (t) params.set("t", t);
    return `https://www.youtube.com/watch?${params.toString()}`;
  }

  /**
   * Parse a URL and return a canonical, tracking-free YouTube URL.
   * Only video links (watch, youtu.be, shorts, live, embed) and playlists are
   * accepted; everything else returns null.
   *
   * @returns {null | {url: string, videoId: string, playlistId: string, start: string}}
   */
  function parseYouTubeUrl(input) {
    let url;
    try {
      url = new URL(String(input), "https://www.youtube.com");
    } catch {
      return null;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = normalizeHostname(url.hostname);
    if (!isYouTubeHost(host)) return null;

    const path = url.pathname;
    const params = url.searchParams;
    const rawList = params.get("list") || "";
    const rawTime = params.get("t") || params.get("start") || "";
    const start = cleanTime(rawTime);

    let videoId = "";
    if (host === "youtu.be") {
      const segment = path.split("/").filter(Boolean)[0] || "";
      if (VIDEO_ID_RE.test(segment)) videoId = segment;
      else return null;
    } else if (path === "/watch" || path === "/watch/") {
      const v = params.get("v") || "";
      if (VIDEO_ID_RE.test(v)) videoId = v;
      else return null;
    } else {
      const match = path.match(/^\/(shorts|live|embed|v)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
      if (match) {
        videoId = match[2];
      } else if (path === "/playlist" || path === "/playlist/") {
        const playlistId = cleanPlaylist(params.get("list"));
        if (!playlistId) return null;
        return {
          url: `https://www.youtube.com/playlist?list=${playlistId}`,
          videoId: "",
          playlistId,
          start: "",
        };
      } else {
        return null;
      }
    }

    if (!VIDEO_ID_RE.test(videoId)) return null;
    const playlistId = cleanPlaylist(rawList);
    return {
      url: buildVideoUrl(videoId, { list: playlistId, time: start }),
      videoId,
      playlistId,
      start,
    };
  }

  root.YoutubeMpv = {
    isYouTubeHost,
    parseYouTubeUrl,
    // exported for tests
    _cleanTime: cleanTime,
    _cleanPlaylist: cleanPlaylist,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
