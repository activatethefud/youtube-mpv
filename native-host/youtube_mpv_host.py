#!/usr/bin/env python3
"""Native messaging host for the YouTube → mpv Firefox-family extension.

Reads length-prefixed JSON messages on stdin, validates YouTube URLs, and
either queues them into a running mpv (via its JSON IPC socket) or starts a
detached mpv process. Writes length-prefixed JSON replies on stdout.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HOST_VERSION = "0.1.0"

MAX_MESSAGE_BYTES = 1024 * 1024  # 1 MiB, same cap as Firefox native messaging

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
PLAYLIST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,64}$")
TIME_TOKEN_RE = re.compile(r"^(?=\d)(?:\d+h)?(?:\d+m)?(?:\d+s)?$")
PATH_VIDEO_RE = re.compile(r"^/(shorts|live|embed|v)/([A-Za-z0-9_-]{11})(?:/|$)")

ALLOWED_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
}

QUALITY_FORMATS = {
    "1080": "bv*[height<=?1080]+ba/b[height<=?1080]/b",
    "720": "bv*[height<=?720]+ba/b[height<=?720]/b",
    "480": "bv*[height<=?480]+ba/b[height<=?480]/b",
}

COOKIE_BROWSERS = {"firefox", "librewolf", "chromium", "brave"}


# --------------------------------------------------------------------------- helpers


def _clean_time(value: object) -> str:
    if value is None:
        return ""
    t = str(value).strip()
    if not t or len(t) > 10:
        return ""
    if re.fullmatch(r"\d{1,5}", t):
        return t
    return t if TIME_TOKEN_RE.fullmatch(t) else ""


def _clean_playlist(value: object) -> str:
    playlist = str(value or "").strip()
    return playlist if PLAYLIST_ID_RE.fullmatch(playlist) else ""


def canonicalize_youtube_url(value: object) -> dict | None:
    """Validate and canonicalize a YouTube video or playlist URL.

    Returns {"url", "videoId", "playlistId", "start"} or None. Only known
    YouTube hosts, https/http schemes, and well-formed video/playlist ids are
    accepted. Tracking/unknown query parameters are dropped.
    """
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or len(value) > 2048:
        return None
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme not in ("http", "https"):
        return None
    if parts.username or parts.password:
        return None
    host = (parts.hostname or "").lower().rstrip(".")
    if host not in ALLOWED_HOSTS:
        return None
    if port not in (None, 80, 443):
        return None

    path = parts.path or "/"
    query = parse_qs(parts.query, keep_blank_values=True)

    def first(key: str) -> str:
        values = query.get(key) or [""]
        return values[0]

    start = _clean_time(first("t") or first("start"))
    raw_playlist = first("list")

    if host == "youtu.be":
        segments = [seg for seg in path.split("/") if seg]
        if not segments or not VIDEO_ID_RE.fullmatch(segments[0]):
            return None
        video_id = segments[0]
    elif path in ("/watch", "/watch/"):
        candidate = first("v")
        if not VIDEO_ID_RE.fullmatch(candidate):
            return None
        video_id = candidate
    else:
        match = PATH_VIDEO_RE.match(path)
        if match:
            video_id = match.group(2)
        elif path in ("/playlist", "/playlist/"):
            playlist_id = _clean_playlist(first("list"))
            if not playlist_id:
                return None
            return {
                "url": f"https://www.youtube.com/playlist?list={playlist_id}",
                "videoId": "",
                "playlistId": playlist_id,
                "start": "",
            }
        else:
            return None

    playlist_id = _clean_playlist(raw_playlist)
    url = f"https://www.youtube.com/watch?v={video_id}"
    if playlist_id:
        url += f"&list={playlist_id}"
    if start:
        url += f"&t={start}"
    return {"url": url, "videoId": video_id, "playlistId": playlist_id, "start": start}


def default_socket_path() -> str:
    runtime_dir = os.environ.get("XDG_RUNTIME_DIR")
    base = Path(runtime_dir) if runtime_dir and os.path.isdir(runtime_dir) else Path(tempfile.gettempdir())
    return str(base / f"youtube-mpv-{os.getuid()}.sock")


def build_mpv_command(
    url: str,
    options: object = None,
    *,
    mpv_path: str = "mpv",
    sock: str | None = None,
) -> list[str]:
    opts = options if isinstance(options, dict) else {}
    argv = [mpv_path, "--force-window=yes"]
    if sock:
        argv.append(f"--input-ipc-server={sock}")

    quality = opts.get("quality", "best")
    if isinstance(quality, str) and quality in QUALITY_FORMATS:
        argv.append(f"--ytdl-format={QUALITY_FORMATS[quality]}")

    cookies = opts.get("cookiesFromBrowser", "none")
    if isinstance(cookies, str) and cookies in COOKIE_BROWSERS:
        argv.append(f"--ytdl-raw-options=cookies-from-browser={cookies}")

    argv.append(url)
    return argv


def queue_via_ipc(url: str, socket_path: str) -> bool:
    """Queue the URL into an already-running mpv. Returns False if none is reachable."""
    if not socket_path or not os.path.exists(socket_path):
        return False
    client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        client.settimeout(0.5)
        client.connect(socket_path)
        command = json.dumps({"command": ["loadfile", url, "append-play"]}) + "\n"
        client.sendall(command.encode("utf-8"))
        return True
    except OSError:
        return False
    finally:
        try:
            client.close()
        except OSError:
            pass


def spawn_detached(argv: list[str]) -> subprocess.Popen:
    return subprocess.Popen(
        argv,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
        close_fds=True,
    )


def open_youtube_url(
    url: object,
    options: object = None,
    *,
    socket_path: str | None = None,
    which=shutil.which,
    queue=queue_via_ipc,
    spawn=spawn_detached,
) -> dict:
    canonical = canonicalize_youtube_url(url)
    if canonical is None:
        return {"ok": False, "error": "Not a valid YouTube URL"}

    mpv_path = which("mpv")
    if not mpv_path:
        return {"ok": False, "error": "mpv was not found in PATH. Install mpv and yt-dlp."}

    sock = socket_path or default_socket_path()

    if queue(canonical["url"], sock):
        return {"ok": True, "mode": "queued", "url": canonical["url"]}

    # Remove a stale socket left behind by a dead mpv instance.
    try:
        if sock and os.path.exists(sock):
            os.unlink(sock)
    except OSError:
        pass

    argv = build_mpv_command(canonical["url"], options, mpv_path=mpv_path, sock=sock)
    try:
        spawn(argv)
    except OSError as exc:
        return {"ok": False, "error": f"Failed to start mpv: {exc}"}
    return {"ok": True, "mode": "spawned", "url": canonical["url"]}


def ping(which=shutil.which) -> dict:
    return {
        "ok": True,
        "hostVersion": HOST_VERSION,
        "mpv": which("mpv"),
        "ytdlp": which("yt-dlp"),
        "socket": default_socket_path(),
    }


def handle_message(message: object) -> dict:
    if not isinstance(message, dict):
        return {"ok": False, "error": "Invalid message"}
    msg_type = message.get("type")
    if msg_type == "ping":
        return ping()
    if msg_type == "open":
        options = message.get("options") if isinstance(message.get("options"), dict) else {}
        return open_youtube_url(message.get("url"), options)
    return {"ok": False, "error": f"Unknown message type: {msg_type}"}


# --------------------------------------------------------------------------- framing


def _read_exact(stream, count: int) -> bytes | None:
    chunks = []
    remaining = count
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            return None if not chunks else b"".join(chunks)
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def read_message(stream) -> object | None:
    header = _read_exact(stream, 4)
    if header is None or len(header) < 4:
        return None
    (length,) = struct.unpack("=I", header)
    if length == 0 or length > MAX_MESSAGE_BYTES:
        raise ValueError(f"Invalid native message length: {length}")
    payload = _read_exact(stream, length)
    if payload is None or len(payload) < length:
        return None
    return json.loads(payload.decode("utf-8"))


def write_message(stream, payload: object) -> None:
    data = json.dumps(payload).encode("utf-8")
    stream.write(struct.pack("=I", len(data)))
    stream.write(data)
    stream.flush()


def main() -> int:
    debug = os.environ.get("YOUTUBE_MPV_DEBUG") == "1"
    while True:
        try:
            message = read_message(sys.stdin.buffer)
        except Exception as exc:  # malformed framing: report once then exit
            if debug:
                print(f"youtube-mpv host: read error: {exc}", file=sys.stderr)
            try:
                write_message(sys.stdout.buffer, {"ok": False, "error": f"Invalid message: {exc}"})
            except Exception:
                pass
            return 1
        if message is None:
            return 0
        try:
            response = handle_message(message)
        except Exception as exc:  # never crash silently
            if debug:
                print(f"youtube-mpv host: handler error: {exc}", file=sys.stderr)
            response = {"ok": False, "error": str(exc)}
        try:
            write_message(sys.stdout.buffer, response)
        except Exception as exc:
            if debug:
                print(f"youtube-mpv host: write error: {exc}", file=sys.stderr)
            return 1


if __name__ == "__main__":
    sys.exit(main())
