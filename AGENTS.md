# AGENTS.md

Map and invariants for whoever (person or agent) changes this repo next.

## What it is

Three moving parts that must agree on one contract:

1. **Content script** (`src/content/content.js` + `src/lib/youtube-url.js`) —
   intercepts captured clicks on YouTube anchors, canonicalizes the URL, asks
   the background to open it.
2. **Background event page** (`src/background/index.js`) — MV3 module; talks to
   the native host by Native Messaging (`org.activatethefud.youtube_mpv`) and
   exposes the settings/context-menu/popup messages.
3. **Native host** (`native-host/youtube_mpv_host.py`) — stdio JSON framing;
   re-validates the URL; queues into a running mpv via Unix IPC socket or spawns
   a detached mpv (`mpv` resolved via `PATH`).

`native-host/install.py` writes the host launcher + native messaging manifests
for both Firefox (`~/.mozilla/native-messaging-hosts`) and LibreWolf
(`~/.librewolf/native-messaging-hosts`) on Linux (and the macOS equivalents).

## Invariants

- **The host never uses a shell and never passes user-controlled strings as
  options.** Arguments are built as an argv list; the only positional arg is a
  canonical YouTube URL validated independently in JS and Python
  (`src/lib/youtube-url.js` ↔ `canonicalize_youtube_url` in the host). If you
  change URL rules, change both and add tests to both suites.
- **No network in the extension** (content script, background, popup, options).
  Only `mpv`/yt-dlp fetches media.
- **Native messaging manifest name / extension id must match everywhere:**
  `HOST_NAME = org.activatethefud.youtube_mpv` in background and installer,
  `EXTENSION_ID = youtube-mpv@nikola.local` in installer and `manifest.json`.
- **MV3 Firefox**: event page via `background.scripts` + `type: module` (no
  `service_worker`); listeners registered synchronously.
- **Content scripts cannot be ES modules**: `src/lib/youtube-url.js` is a
  classic script that sets `globalThis.YoutubeMpv` and is also imported for
  side effects by the background/tests. Keep it dependency-free and free of
  top-level ESM syntax.
- **Settings** are normalized in `src/lib/settings.js` (invalid patches keep
  the previous value). The content script reads only `enabled` and
  `interceptOnYouTube` from `storage.local`.
- **Host stdout is protocol only**; debug output, if any, goes to stderr behind
  `YOUTUBE_MPV_DEBUG=1`. Native messages are 4-byte native-endian length +
  UTF-8 JSON, 1 MiB cap.

## Layout

| Path | What it is |
|---|---|
| `manifest.json` | MV3 manifest: `nativeMessaging`, `storage`, `contextMenus`, `activeTab`, `<all_urls>` host permission, content script `document_start` all frames |
| `src/lib/youtube-url.js` | URL parser/canonicalizer (watch, youtu.be, shorts, live, embed, v, playlist; tracking stripped) |
| `src/lib/settings.js` | Defaults/merge/nativeOptions |
| `src/content/content.js` | Click + auxclick capture, modifier bypass, toast, storage listener |
| `src/background/index.js` | `connectNative` request/response, context menu, popup/options state, badge error flash |
| `src/popup/`, `src/options/` | UI (shared styles in `src/ui/common.css`) |
| `native-host/youtube_mpv_host.py` | Host: validation, command builder, IPC queue, detached spawn, framing |
| `native-host/install.py` | Install/uninstall/status, Linux + macOS browser paths, launcher wrapper with absolute Python |
| `tests/`, `native-host/test_host.py` | Node + Python unit suites (37 tests) |
| `tools/`, `scripts/` | icons, screenshots (headless Chromium CDP + mock browser), xpi build |

## Commands

```sh
npm test         # node tests + python unittest suite
npm run lint     # web-ext lint (ignore list covers repo scaffolding)
npm run build    # dist/youtube-mpv.xpi
npm run icons && npm run screenshots
python3 native-host/install.py [--status|--uninstall]
```

## Gotchas

- Editing the extension after installing the native host does not require
  reinstalling the host; editing `native-host/youtube_mpv_host.py` **does** —
  the installer copies it to `~/.local/share/youtube-mpv/`. Re-run
  `python3 native-host/install.py`.
- Queued files (`loadfile … append-play`) inherit the flags of the already
  running mpv; per-file option overrides are not sent over IPC.
- Strict min Firefox 142 is needed for `data_collection_permissions` (none);
  keep it in sync with package.json version (checked by lint/release habits).
