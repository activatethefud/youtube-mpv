import importlib.util
import io
import json
import os
import socket
import struct
import tempfile
import threading
import unittest
from pathlib import Path

import youtube_mpv_host as host

ID = "dQw4w9WgXcQ"
LIST = "PL1234567890abcdef"

HERE = Path(__file__).resolve().parent


def load_installer():
    spec = importlib.util.spec_from_file_location("youtube_mpv_install", HERE / "install.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestFraming(unittest.TestCase):
    def test_roundtrip_multiple_messages(self):
        stream = io.BytesIO()
        host.write_message(stream, {"type": "ping"})
        host.write_message(stream, {"ok": True, "n": 2})
        stream.seek(0)
        self.assertEqual(host.read_message(stream), {"type": "ping"})
        self.assertEqual(host.read_message(stream), {"ok": True, "n": 2})
        self.assertIsNone(host.read_message(stream))

    def test_empty_stream_returns_none(self):
        self.assertIsNone(host.read_message(io.BytesIO(b"")))

    def test_truncated_payload_returns_none(self):
        raw = struct.pack("=I", 20) + b'{"type":'
        self.assertIsNone(host.read_message(io.BytesIO(raw)))

    def test_oversized_length_rejected(self):
        raw = struct.pack("=I", host.MAX_MESSAGE_BYTES + 1)
        with self.assertRaises(ValueError):
            host.read_message(io.BytesIO(raw))

    def test_written_framing_is_little_endian_length_prefixed_json(self):
        stream = io.BytesIO()
        host.write_message(stream, {"ok": True})
        raw = stream.getvalue()
        (length,) = struct.unpack("=I", raw[:4])
        self.assertEqual(length, len(raw) - 4)
        self.assertEqual(json.loads(raw[4:].decode("utf-8")), {"ok": True})


class TestCanonicalize(unittest.TestCase):
    def test_watch_url(self):
        result = host.canonicalize_youtube_url(
            f"https://www.youtube.com/watch?v={ID}&list={LIST}&t=42s&si=x&pp=y"
        )
        self.assertEqual(result["url"], f"https://www.youtube.com/watch?v={ID}&list={LIST}&t=42s")
        self.assertEqual(result["videoId"], ID)
        self.assertEqual(result["playlistId"], LIST)
        self.assertEqual(result["start"], "42s")

    def test_alternate_hosts(self):
        for url in [
            f"https://youtu.be/{ID}?t=30",
            f"https://www.youtube.com/shorts/{ID}?feature=share",
            f"https://www.youtube.com/live/{ID}",
            f"https://www.youtube.com/embed/{ID}?list={LIST}",
            f"https://m.youtube.com/watch?v={ID}",
            f"https://music.youtube.com/watch?v={ID}&si=x",
            f"http://www.youtube.com/watch?v={ID}",
        ]:
            result = host.canonicalize_youtube_url(url)
            self.assertIsNotNone(result, url)
            self.assertEqual(result["videoId"], ID, url)
            self.assertTrue(result["url"].startswith(f"https://www.youtube.com/watch?v={ID}"), url)

    def test_playlist(self):
        result = host.canonicalize_youtube_url(f"https://www.youtube.com/playlist?list={LIST}&si=x")
        self.assertEqual(result["url"], f"https://www.youtube.com/playlist?list={LIST}")
        self.assertEqual(result["playlistId"], LIST)

    def test_time_and_playlist_validation(self):
        self.assertEqual(
            host.canonicalize_youtube_url(f"https://www.youtube.com/watch?v={ID}&t=bogus")["url"],
            f"https://www.youtube.com/watch?v={ID}",
        )
        self.assertEqual(
            host.canonicalize_youtube_url(f"https://www.youtube.com/watch?v={ID}&list=short")["playlistId"],
            "",
        )

    def test_rejects_bad_urls(self):
        for url in [
            None,
            123,
            "",
            "https://vimeo.com/1",
            f"https://youtube.com.evil.test/watch?v={ID}",
            f"https://evil-youtube.com/watch?v={ID}",
            "https://youtu.be/short",
            "https://www.youtube.com/watch",
            "https://www.youtube.com/playlist",
            "https://www.youtube.com/playlist?list=x",
            "https://www.youtube.com/channel/UC1234567890",
            "javascript:alert(1)",
            "file:///etc/passwd",
            f"--version",
            f"https://user:pass@www.youtube.com/watch?v={ID}",
            f"https://www.youtube.com:8443/watch?v={ID}",
            "https://www.youtube.com/watch?v=" + "A" * 5000,
        ]:
            self.assertIsNone(host.canonicalize_youtube_url(url), repr(url))

    def test_unknown_query_params_are_dropped(self):
        self.assertEqual(
            host.canonicalize_youtube_url(f"https://www.youtube.com/watch?v={ID}&foo=bar&si=x")["url"],
            f"https://www.youtube.com/watch?v={ID}",
        )


class TestCommand(unittest.TestCase):
    def test_default_command(self):
        argv = host.build_mpv_command(f"https://www.youtube.com/watch?v={ID}", {}, mpv_path="/usr/bin/mpv")
        self.assertEqual(
            argv,
            ["/usr/bin/mpv", "--force-window=yes", f"https://www.youtube.com/watch?v={ID}"],
        )

    def test_quality_and_cookies_and_socket(self):
        argv = host.build_mpv_command(
            f"https://www.youtube.com/watch?v={ID}",
            {"quality": "720", "cookiesFromBrowser": "librewolf"},
            mpv_path="mpv",
            sock="/tmp/sock",
        )
        self.assertEqual(argv[0], "mpv")
        self.assertIn("--force-window=yes", argv)
        self.assertIn("--input-ipc-server=/tmp/sock", argv)
        self.assertIn(f"--ytdl-format={host.QUALITY_FORMATS['720']}", argv)
        self.assertIn("--ytdl-raw-options=cookies-from-browser=librewolf", argv)
        self.assertEqual(argv[-1], f"https://www.youtube.com/watch?v={ID}")

    def test_invalid_options_are_ignored(self):
        argv = host.build_mpv_command(
            f"https://www.youtube.com/watch?v={ID}",
            {"quality": "4k", "cookiesFromBrowser": "evil; rm -rf /"},
            mpv_path="mpv",
        )
        self.assertEqual(argv, ["mpv", "--force-window=yes", f"https://www.youtube.com/watch?v={ID}"])


class TestOpen(unittest.TestCase):
    def test_invalid_url_does_not_probe_or_spawn(self):
        calls = []
        result = host.open_youtube_url(
            "https://example.com",
            which=lambda name: calls.append(("which", name)) or "/usr/bin/mpv",
            spawn=lambda argv: calls.append(("spawn", argv)),
            queue=lambda url, sock: calls.append(("queue", url)) or False,
        )
        self.assertFalse(result["ok"])
        self.assertEqual(calls, [])

    def test_missing_mpv(self):
        result = host.open_youtube_url(
            f"https://www.youtube.com/watch?v={ID}",
            which=lambda name: None,
            spawn=lambda argv: None,
            queue=lambda url, sock: False,
        )
        self.assertFalse(result["ok"])
        self.assertIn("mpv", result["error"])

    def test_queues_when_existing_mpv_socket_reachable(self):
        spawned = []
        result = host.open_youtube_url(
            f"https://youtu.be/{ID}?t=10&si=x",
            {"quality": "1080"},
            socket_path="/tmp/fake.sock",
            which=lambda name: "/usr/bin/mpv",
            queue=lambda url, sock: url == f"https://www.youtube.com/watch?v={ID}&t=10" and sock == "/tmp/fake.sock",
            spawn=lambda argv: spawned.append(argv),
        )
        self.assertEqual(result, {"ok": True, "mode": "queued", "url": f"https://www.youtube.com/watch?v={ID}&t=10"})
        self.assertEqual(spawned, [])

    def test_spawns_detached_with_expected_argv(self):
        spawned = []
        result = host.open_youtube_url(
            f"https://www.youtube.com/watch?v={ID}",
            {"quality": "480", "cookiesFromBrowser": "firefox"},
            socket_path="/tmp/nonexistent-youtube-mpv-test.sock",
            which=lambda name: "/usr/bin/mpv",
            queue=lambda url, sock: False,
            spawn=lambda argv: spawned.append(argv),
        )
        self.assertTrue(result["ok"])
        self.assertEqual(result["mode"], "spawned")
        self.assertEqual(len(spawned), 1)
        argv = spawned[0]
        self.assertEqual(argv[0], "/usr/bin/mpv")
        self.assertIn("--input-ipc-server=/tmp/nonexistent-youtube-mpv-test.sock", argv)
        self.assertIn(f"--ytdl-format={host.QUALITY_FORMATS['480']}", argv)
        self.assertIn("--ytdl-raw-options=cookies-from-browser=firefox", argv)
        self.assertEqual(argv[-1], f"https://www.youtube.com/watch?v={ID}")

    def test_spawn_failure_is_reported(self):
        def boom(argv):
            raise OSError("no such file")

        result = host.open_youtube_url(
            f"https://www.youtube.com/watch?v={ID}",
            which=lambda name: "/usr/bin/mpv",
            queue=lambda url, sock: False,
            spawn=boom,
        )
        self.assertFalse(result["ok"])
        self.assertIn("Failed to start mpv", result["error"])


class TestIpcQueue(unittest.TestCase):
    def test_no_socket_returns_false(self):
        self.assertFalse(host.queue_via_ipc(f"https://www.youtube.com/watch?v={ID}", "/tmp/does-not-exist-xyz.sock"))

    def test_stale_socket_returns_false(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "stale.sock")
            server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            server.bind(path)
            server.close()
            # A bound-but-closed socket path exists but refuses connections.
            self.assertFalse(host.queue_via_ipc(f"https://www.youtube.com/watch?v={ID}", path))

    def test_sends_loadfile_command_to_listening_mpv(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "mpv.sock")
            server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            server.bind(path)
            server.listen(1)
            received = {}

            def accept():
                conn, _ = server.accept()
                with conn:
                    data = conn.recv(4096).decode("utf-8")
                    received["command"] = json.loads(data.strip())

            thread = threading.Thread(target=accept)
            thread.start()
            url = f"https://www.youtube.com/watch?v={ID}"
            try:
                self.assertTrue(host.queue_via_ipc(url, path))
            finally:
                thread.join(timeout=3)
                server.close()
            self.assertEqual(received["command"], {"command": ["loadfile", url, "append-play"]})


class TestHandleMessage(unittest.TestCase):
    def test_ping(self):
        response = host.handle_message({"type": "ping"})
        self.assertTrue(response["ok"])
        self.assertEqual(response["hostVersion"], host.HOST_VERSION)
        self.assertIn("socket", response)

    def test_unknown_type_and_bad_payloads(self):
        self.assertFalse(host.handle_message({"type": "nope"})["ok"])
        self.assertFalse(host.handle_message(None)["ok"])
        self.assertFalse(host.handle_message({"type": "open", "url": "https://example.com"})["ok"])


class TestInstaller(unittest.TestCase):
    def test_install_writes_both_manifests_and_uninstall_removes_them(self):
        installer = load_installer()
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            home.mkdir()
            old_xdg = os.environ.get("XDG_DATA_HOME")
            os.environ["XDG_DATA_HOME"] = str(Path(tmp) / "xdg-data")
            try:
                result = installer.install(home=home, platform="linux", python="/usr/bin/python3")
                manifests = result["manifests"]
                self.assertEqual(
                    manifests,
                    [
                        home / ".mozilla" / "native-messaging-hosts" / f"{installer.HOST_NAME}.json",
                        home / ".librewolf" / "native-messaging-hosts" / f"{installer.HOST_NAME}.json",
                    ],
                )
                for path in manifests:
                    self.assertTrue(path.is_file())
                    data = json.loads(path.read_text(encoding="utf-8"))
                    self.assertEqual(data["name"], installer.HOST_NAME)
                    self.assertEqual(data["type"], "stdio")
                    self.assertEqual(data["allowed_extensions"], [installer.EXTENSION_ID])
                    self.assertTrue(Path(data["path"]).is_file())
                    self.assertEqual(data["path"], str(result["launcher"]))

                self.assertTrue(result["host_path"].is_file())
                self.assertTrue(os.access(result["launcher"], os.X_OK))
                launcher = result["launcher"].read_text(encoding="utf-8")
                self.assertIn("/usr/bin/python3", launcher)
                self.assertIn(str(result["host_path"]), launcher)

                status = installer.status(home=home, platform="linux")
                self.assertTrue(all(row["exists"] for row in status))
                self.assertTrue(all(row.get("hostExists") for row in status))

                removed = installer.uninstall(home=home, platform="linux")
                self.assertFalse(manifests[0].exists())
                self.assertFalse(manifests[1].exists())
                self.assertFalse(result["host_path"].exists())
                self.assertTrue(removed["removed"])
            finally:
                if old_xdg is None:
                    os.environ.pop("XDG_DATA_HOME", None)
                else:
                    os.environ["XDG_DATA_HOME"] = old_xdg

    def test_macos_manifest_dirs(self):
        installer = load_installer()
        home = Path("/home/demo")
        dirs = installer.manifest_dirs(home=home, platform="darwin")
        self.assertEqual(
            dirs,
            [
                home / "Library" / "Application Support" / "Mozilla" / "NativeMessagingHosts",
                home / "Library" / "Application Support" / "LibreWolf" / "NativeMessagingHosts",
            ],
        )

    def test_unsupported_platform_raises(self):
        installer = load_installer()
        with self.assertRaises(RuntimeError):
            installer.manifest_dirs(home=Path("/tmp/x"), platform="win32")


if __name__ == "__main__":
    unittest.main()
