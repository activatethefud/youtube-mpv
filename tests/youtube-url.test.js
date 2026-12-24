import test from "node:test";
import assert from "node:assert/strict";
import "../src/lib/youtube-url.js";

const yt = globalThis.YoutubeMpv;
const ID = "dQw4w9WgXcQ";
const LIST = "PL1234567890abcdef";

test("parses canonical and tracking-laden watch URLs", () => {
  assert.deepEqual(yt.parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}`), {
    url: `https://www.youtube.com/watch?v=${ID}`,
    videoId: ID,
    playlistId: "",
    start: "",
  });
  assert.equal(
    yt.parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}&list=${LIST}&t=42s&si=abc&pp=xyz&utm_source=x`)
      .url,
    `https://www.youtube.com/watch?v=${ID}&list=${LIST}&t=42s`,
  );
});

test("parses youtu.be, shorts, live, embed, m., music and nocookie hosts", () => {
  assert.equal(yt.parseYouTubeUrl(`https://youtu.be/${ID}?t=30&si=track`).url, `https://www.youtube.com/watch?v=${ID}&t=30`);
  for (const url of [
    `https://www.youtube.com/shorts/${ID}?feature=share`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/embed/${ID}?list=${LIST}`,
    `https://www.youtube.com/v/${ID}`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}&si=x`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `http://www.youtube.com/watch?v=${ID}`,
  ]) {
    const parsed = yt.parseYouTubeUrl(url);
    assert.ok(parsed, `should parse ${url}`);
    assert.equal(parsed.videoId, ID);
    assert.match(parsed.url, /^https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ/);
  }
});

test("playlist links become canonical playlist URLs", () => {
  const parsed = yt.parseYouTubeUrl(`https://www.youtube.com/playlist?list=${LIST}&si=abc`);
  assert.deepEqual(parsed, {
    url: `https://www.youtube.com/playlist?list=${LIST}`,
    videoId: "",
    playlistId: LIST,
    start: "",
  });
});

test("strips unknown parameters and rejects malformed time values", () => {
  assert.equal(
    yt.parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}&t=not-a-time&si=1&feature=share`).url,
    `https://www.youtube.com/watch?v=${ID}`,
  );
  assert.equal(
    yt.parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}&t=1h2m3s`).url,
    `https://www.youtube.com/watch?v=${ID}&t=1h2m3s`,
  );
  assert.equal(yt.parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}&list=short`).playlistId, "");
});

test("rejects non-YouTube, lookalike, non-video and dangerous URLs", () => {
  const rejects = [
    "https://vimeo.com/12345",
    "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
    "https://evil-youtube.com/watch?v=dQw4w9WgXcQ",
    "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/tooShort",
    "https://www.youtube.com/watch",
    "https://www.youtube.com/watch?v=bad",
    "https://www.youtube.com/playlist",
    "https://www.youtube.com/playlist?list=short",
    "https://www.youtube.com/channel/UC1234567890",
    "https://www.youtube.com/",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "",
    null,
    undefined,
  ];
  for (const url of rejects) {
    assert.equal(yt.parseYouTubeUrl(url), null, `should reject ${String(url)}`);
  }
});

test("isYouTubeHost matches only YouTube hosts", () => {
  assert.equal(yt.isYouTubeHost("youtube.com"), true);
  assert.equal(yt.isYouTubeHost("www.youtube.com"), true);
  assert.equal(yt.isYouTubeHost("music.youtube.com"), true);
  assert.equal(yt.isYouTubeHost("youtu.be"), true);
  assert.equal(yt.isYouTubeHost("youtube.com.evil.test"), false);
  assert.equal(yt.isYouTubeHost("notyoutube.com"), false);
  assert.equal(yt.isYouTubeHost(""), false);
  assert.equal(yt.isYouTubeHost(null), false);
});
