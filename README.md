# YouTube → mpv

**Status: v0.1.0 — first working version.** Firefox-family extension (MV3) plus
a local native messaging host that opens YouTube links directly in `mpv` when
you click them.

## Screenshots

<p align="center">
  <img src="docs/screenshots/popup.png" width="300" alt="Popup: current page controls, open in mpv button, and interception toggles" />
  <img src="docs/screenshots/options.png" width="520" alt="Options: native host status, link interception settings, playback quality and cookie options" />
</p>

<p align="center"><sub>Popup (left) and options page (right). Regenerate with <code>npm run screenshots</code>.</sub></p>

## What it does

- Intercepts plain **left-clicks** (and middle-clicks) on YouTube video and
  playlist links anywhere on the web — including on `youtube.com` itself — and
  opens them in `mpv` instead of the browser.
- Normalizes links before sending them: tracking parameters (`si`, `pp`,
  `feature`, `utm_*`…) are stripped, short links (`youtu.be/…`), Shorts, Live,
  Embed, `m.` and `music.` hosts are converted to canonical
  `https://www.youtube.com/watch?v=…` URLs (playlist IDs and timestamps kept).
- If an mpv started by this addon is still running, the link is **queued** into
  it via its JSON IPC socket (`append-play`); otherwise a new detached mpv is
  spawned with the same IPC socket ready for the next click.
- Right-click any YouTube link → **Open link in mpv** (works even when
  auto-interception is off).
- Modifier clicks are never intercepted, so `Ctrl`-click / middle-click
  behaviour can still be used to open a link in the browser when needed.
- Toolbar popup: host status, “Open in mpv” for the current tab, interception
  toggles. Options: quality cap, optional cookies-from-browser, host status.
- Zero network requests from the extension, zero telemetry, no page-content
  reading beyond finding and reading the clicked link.

## Requirements

- **Desktop** Firefox-family browser, version **142+** — LibreWolf and Firefox
  ESR / Developer Edition / Nightly recommended, see install notes below.
  (Android/IronFox is not supported: Native Messaging needs a desktop OS.)
- [`mpv`](https://mpv.io/) and [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) on
  `PATH`. Tested with mpv 0.41 and yt-dlp; mpv uses yt-dlp for YouTube playback.
- Python 3 (for the native host and installer).

## Install

**→ [Download `youtube-mpv.xpi` from the repo](https://github.com/activatethefud/youtube-mpv/raw/main/dist/youtube-mpv.xpi)** · **→ [Latest release](https://github.com/activatethefud/youtube-mpv/releases/latest/download/youtube-mpv.xpi)**

> [!WARNING]
> The extension is **unsigned** (not on AMO yet). Standard Firefox Release and Beta refuse to install it persistently. Use **LibreWolf** (recommended; honours `xpinstall.signatures.required = false`), or Firefox ESR ≥ 142 / Developer Edition / Nightly with that same preference. Firefox Release/Beta can only load it temporarily via `about:debugging` (removed on restart).

### 1. Install the native host

From the repo root:

```sh
python3 native-host/install.py
```

This copies the host launcher to `~/.local/share/youtube-mpv/` and writes the
native messaging manifest (`org.activatethefud.youtube_mpv`) for:

- **Firefox** — `~/.mozilla/native-messaging-hosts/`
- **LibreWolf** — `~/.librewolf/native-messaging-hosts/`

On macOS it writes to `~/Library/Application Support/Mozilla/NativeMessagingHosts/`
and `~/Library/Application Support/LibreWolf/NativeMessagingHosts/`.
Check with `python3 native-host/install.py --status`, remove with `--uninstall`.

The extension cannot reach the host until this step is done; the popup and
options pages show **Host missing** with a reminder when it is not set up.

### 2. Build and install the extension

```sh
npm run build        # → dist/youtube-mpv.xpi
```

Install using **LibreWolf** (recommended):

1. In LibreWolf open `about:config` and set `xpinstall.signatures.required` to
   `false`, then restart.
2. `about:addons` → gear → **Install Add-on From File…** → pick
   `dist/youtube-mpv.xpi` (or drag it into the window).
3. Reload the add-on if you installed the native host after the add-on.

**Firefox ESR ≥ 142, Developer Edition or Nightly:** same preference
`xpinstall.signatures.required = false` in `about:config`, then
**Install Add-on From File…**. Plain Beta does not allow this.

**Any Firefox desktop (temporary):** `about:debugging#/runtime/this-firefox` →
**Load Temporary Add-on…** → pick the `.xpi` (gone when Firefox restarts).

## Usage

- Click a YouTube link on any page → mpv opens it (or queues it if your mpv
  session is running).
- Right-click a link → **Open link in mpv**.
- `Ctrl`/`Shift`/`Alt`/`Meta` + click is left to the browser, so you can still
  open a link in a tab.
- Popup:
  - **Open in mpv** for the current tab if it is a YouTube video/playlist.
  - Toggle **Open YouTube links in mpv** (master switch).
  - Toggle **Also on youtube.com** — turn off to leave YouTube's own site
    alone while still intercepting links on other sites.
- Options:
  - Maximum quality: best / 1080p / 720p / 480p (passed to `--ytdl-format`).
  - Cookies from browser: none (default) / Firefox / LibreWolf / Chromium /
    Brave — passed to yt-dlp's `--cookies-from-browser` for members-only or
    age-gated videos. This gives the local mpv process access to that browser's
    cookies, so leave it on **None** unless needed.

Queued links inherit the flags of the mpv instance that is already running;
new settings take effect on the next freshly spawned mpv.

## How it works

```
click on <a href="https://youtu.be/…">
        │
        ▼
content script (all frames, capture phase)
  • parse + canonicalize URL (src/lib/youtube-url.js)
  • respect toggles / modifier keys
  • preventDefault + message background
        │
        ▼
background event page (MV3 module)
  • re-validates URL, merges settings
  • runtime.connectNative("org.activatethefud.youtube_mpv")
        │  length-prefixed JSON over stdio
        ▼
native-host/youtube_mpv_host.py
  • validates/canonicalizes URL again (defense in depth)
  • tries existing mpv JSON IPC socket → {"command":["loadfile", url, "append-play"]}
  • otherwise spawns detached mpv:
      mpv --force-window=yes --input-ipc-server=<runtime>/youtube-mpv-<uid>.sock \
          [--ytdl-format=…] [--ytdl-raw-options=cookies-from-browser=…] <url>
```

**Security properties**

- The host never uses a shell (`subprocess.Popen` with an argv list), and only
  accepts canonical YouTube URLs with validated 11-character video IDs /
  playlist IDs / timestamps. Unknown hosts, schemes, credentials, non-standard
  ports, and option-like strings are rejected.
- The only executable launched is `mpv` (looked up via `shutil.which`).
- The content script only reads the `href` of an anchor the user clicked; it
  does not inspect page content or send anything anywhere else.
- The extension makes no network requests. The native host makes none either
  (mpv/yt-dlp does its own fetching when playing).
- Native host IPC socket lives in `$XDG_RUNTIME_DIR` (or `/tmp`) as
  `youtube-mpv-<uid>.sock`.

## Development

```sh
npm test             # Node tests (URL/settings) + Python tests (host, installer, framing)
npm run lint         # web-ext lint (0 warnings expected)
npm run build        # dist/youtube-mpv.xpi
npm run screenshots  # regenerate docs/screenshots from the real UI + mock browser
```

Layout:

| Path | What it is |
|---|---|
| `manifest.json` | Firefox MV3 manifest (event-page background, content script, popup, options) |
| `src/lib/youtube-url.js` | YouTube URL detection/canonicalization (shared content script + tests) |
| `src/lib/settings.js` | Settings defaults/normalization (background + tests) |
| `src/content/content.js` | Click/auxclick capture, toggles, small toast feedback |
| `src/background/index.js` | Native messaging bridge, context menu, settings, messages |
| `src/popup/`, `src/options/`, `src/ui/` | UI pages and shared styles |
| `native-host/youtube_mpv_host.py` | Native messaging host (ping/open, IPC queue, detached spawn) |
| `native-host/install.py` | Installs/uninstalls manifests for Firefox + LibreWolf, `--status` |
| `native-host/test_host.py`, `tests/` | 37 tests total (10 Node + 27 Python) |
| `tools/make-icons.mjs`, `tools/take-screenshots.mjs` | Zero-dependency icon and screenshot generators |
| `scripts/build-xpi.sh` | Clean xpi build |

Test the native host directly without the browser:

```sh
python3 - <<'PY'
import json, struct, subprocess
msg = json.dumps({"type": "ping"}).encode()
p = subprocess.run(["python3", "native-host/youtube_mpv_host.py"],
                   input=struct.pack("=I", len(msg)) + msg, capture_output=True)
n = struct.unpack("=I", p.stdout[:4])[0]
print(json.loads(p.stdout[4:4+n]))
PY
```

## Troubleshooting

- **Host missing / Native host disconnected** — run
  `python3 native-host/install.py`, then reload the add-on in `about:addons`
  (or restart the browser). `python3 native-host/install.py --status` shows
  whether manifests and host files exist.
- **mpv not found** — the native host resolves `mpv` from the browser's `PATH`.
  Check `which mpv` in a terminal launched the same way as your desktop
  session, reinstall mpv/yt-dlp, and re-run the installer if needed.
  `python3 native-host/install.py` uses your absolute Python path in the
  launcher, so it does not depend on Python being on the browser's `PATH`.
- **Nothing happens on click** — check the popup toggles and the “Also on
  youtube.com” setting; modifier keys bypass interception; only links with a
  real YouTube watch/shorts/live/embed/playlist `href` are intercepted
  (JavaScript-only buttons on YouTube that aren't anchors are left alone).
  `about:debugging` → inspect the extension → background console shows host
  errors.
- **Video fails to play / bot check** — update yt-dlp; YouTube changes break
  older yt-dlp versions.
- **Queued link uses old quality/cookies** — that is expected: queued files
  run in the already-running mpv with its startup flags. Change settings and
  close mpv to apply them to a fresh window.
- **Cookies from browser fails** — yt-dlp may not read the cookie database
  while the browser is locked/running or the profile directory is unusual;
  try with the browser closed or use the Firefox/LibreWolf profile that yt-dlp
  knows.
- **DRM/rental content** does not play in mpv.

## Limitations

- Desktop only (no Android/IronFox support — Native Messaging is desktop-only).
- Only intercepts anchor clicks on canonical YouTube video/playlist URLs;
  YouTube's internal JS-only navigation controls (comments, menus, non-link
  buttons) behave as usual.
- Opening a link spawns a detached mpv; there is no per-video browser tab or
  history entry.
- Unsigned `.xpi`: standard Firefox Release/Beta cannot install it persistently
  (see Install).
