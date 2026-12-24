// Generates README screenshots from the real UI pages using a mock `browser`
// API and headless Chromium (CDP). Dev-only; no runtime dependency.
// Usage: node tools/take-screenshots.mjs
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, mkdtempSync } from "node:fs";
import { resolve, dirname, join, normalize, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:http";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "docs/screenshots");
const workDir = mkdtempSync(join(tmpdir(), "youtube-mpv-shots-"));
const profileDir = join(workDir, "chromium-profile");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIDEO_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

const state = {
  settings: {
    enabled: true,
    interceptOnYouTube: true,
    quality: "best",
    cookiesFromBrowser: "none",
  },
  currentVideo: VIDEO_URL,
  host: {
    ok: true,
    hostVersion: "0.1.0",
    mpv: "/run/current-system/sw/bin/mpv",
    ytdlp: "/home/nikola/.local/bin/yt-dlp",
  },
};

cpSync(resolve(root, "src"), join(workDir, "src"), { recursive: true });
const mock = `(() => {
  const state = ${JSON.stringify(state)};
  globalThis.browser = {
    tabs: { query: async () => [{ id: 1, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }] },
    runtime: {
      sendMessage: async (msg) => {
        if (!msg) return { ok: false };
        switch (msg.type) {
          case "getState": return JSON.parse(JSON.stringify(state));
          case "setSettings":
            Object.assign(state.settings, msg.patch || {});
            return { ok: true, settings: JSON.parse(JSON.stringify(state.settings)) };
          case "open":
          case "openUrl":
            return { ok: true, mode: "spawned", url: state.currentVideo };
          case "ping": return JSON.parse(JSON.stringify(state.host));
          default: return { ok: true };
        }
      },
      onMessage: { addListener: () => {} },
      openOptionsPage: () => {},
      getManifest: () => ({ version: "0.1.0" }),
    },
  };
})();
`;
writeFileSync(join(workDir, "mock-browser.js"), mock);

for (const page of ["src/popup/popup.html", "src/options/options.html"]) {
  const full = join(workDir, page);
  const html = readFileSync(full, "utf8");
  const patched = html.replace(
    '<script type="module"',
    '<script src="../../mock-browser.js"></script>\n    <script type="module"',
  );
  if (patched === html) throw new Error(`could not inject mock into ${page}`);
  writeFileSync(full, patched);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function waitForPageTarget(port) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // not up yet
    }
    await sleep(100);
  }
  throw new Error("chromium devtools endpoint did not come up");
}

async function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener("open", () => resolve(new Cdp(ws)));
    ws.addEventListener("error", (err) => reject(err));
  });
}

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}

async function capture(cdp, { url, viewportWidth, file }) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewportWidth,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await cdp.send("Page.navigate", { url });
  for (let i = 0; i < 80; i += 1) {
    await sleep(100);
    if ((await evaluate(cdp, "document.readyState")) === "complete") break;
  }
  await sleep(450);
  const size = await evaluate(
    cdp,
    `JSON.stringify({
      w: Math.max(document.body ? document.body.getBoundingClientRect().width : 0, ${viewportWidth}),
      h: Math.ceil((document.body ? document.body.getBoundingClientRect().height : 0) + 16)
    })`,
  );
  const { w, h } = JSON.parse(size);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: Math.round(w),
    height: Math.round(h),
    deviceScaleFactor: 2,
    mobile: false,
  });
  await sleep(150);
  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: Math.round(w), height: Math.round(h), scale: 1 },
  });
  writeFileSync(resolve(outDir, file), Buffer.from(shot.data, "base64"));
  console.log(`${file}: ${Math.round(w)}x${Math.round(h)} (2x)`);
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    const relPath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const full = normalize(join(workDir, relPath));
    if (!full.startsWith(workDir + sep)) {
      res.writeHead(403).end();
      return;
    }
    const data = readFileSync(full);
    const ext = full.slice(full.lastIndexOf("."));
    res.writeHead(200, { "content-type": mime[ext] ?? "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const httpPort = server.address().port;

const port = 9334;
const chrome = spawn(
  "chromium",
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);

try {
  mkdirSync(outDir, { recursive: true });
  const wsUrl = await waitForPageTarget(port);
  const cdp = await connect(wsUrl);
  await cdp.send("Page.enable");
  const pageUrl = (rel) => `http://127.0.0.1:${httpPort}/${rel}`;

  await capture(cdp, { url: pageUrl("src/popup/popup.html"), viewportWidth: 340, file: "popup.png" });
  await capture(cdp, { url: pageUrl("src/options/options.html"), viewportWidth: 900, file: "options.png" });
  await cdp.send("Browser.close").catch(() => {});
} finally {
  chrome.kill("SIGKILL");
  server.close();
  rmSync(workDir, { recursive: true, force: true });
}
