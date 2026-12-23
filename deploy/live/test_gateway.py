"""Run from deploy/live. Only synthetic records on ephemeral loopback ports."""

from contextlib import contextmanager, ExitStack
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest

from gateway import Gateway, read_allowlist


GAME = "012345abcdef"
TOKEN = "spec_" + "a" * 48
ROW = {"alias": "aurora", "id": GAME, "spectator_token": TOKEN}
PUBLIC = "/v1/games/aurora"


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.calls.append((self.path, self.headers))
        body = self.server.game
        if "/replay?" in self.path:
            body = {"game": body, "civilizations": [], "size": 1, "stars": {}, "turns": []}
        if "/views?" in self.path:
            body = {"views": [], "host_token": TOKEN}
        self.send_response(self.server.status)
        self.send_header("Location", "/v1/games/unlisted")
        self.send_header("Set-Cookie", TOKEN)
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())


@contextmanager
def running(server):
    with server:
        t = Thread(target=server.serve_forever, args=(0.02,))
        t.start()
        try:
            yield server
        finally:
            server.shutdown()
            t.join()


class TestGateway(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.fake = stack.enter_context(running(ThreadingHTTPServer(("127.0.0.1", 0), Fake)))
        self.fake.game = dict(id=GAME, status="active", live_spectators=True, name="Test", turn=1,
                              turns=20, rules={}, stars=1, seed="hidden", host_token=TOKEN)
        self.fake.status, self.fake.calls = 200, []
        self.gateway = stack.enter_context(running(Gateway({"aurora": ROW}, 0, self.fake.server_port)))

    def request(self, path, status=200, method="GET"):
        conn = HTTPConnection("127.0.0.1", self.gateway.server_port, timeout=2)
        conn.request(method, path, headers={"Authorization": "Bearer client", "Cookie": "client"})
        response = conn.getresponse()
        body = response.read().decode()
        conn.close()
        self.assertEqual(response.status, status, path)
        self.assertNotIn(TOKEN, str(response.headers) + body)
        self.assertNotIn(GAME, body)
        self.assertNotIn("hidden", body)
        return json.loads(body) if status == 200 else None

    def test_only_selected_reads(self):
        self.assertEqual(self.request("/matches"), ["aurora"])
        self.assertEqual(self.request(PUBLIC)["id"], "aurora")
        self.assertEqual(self.request(PUBLIC + "/replay?since=0")["game"]["id"], "aurora")
        self.assertEqual(self.request(PUBLIC + "/civilizations/0/views?since=1"), {"views": []})
        for path, headers in self.fake.calls:
            self.assertTrue(path.startswith("/v1/games/" + GAME))
            self.assertIsNone(headers.get("Cookie"))
            self.assertEqual(headers.get("Authorization"), "Bearer " + TOKEN if "?" in path else None)

    def test_denied_requests_never_reach_upstream(self):
        for path in ("/v1/games", "/v1/games/" + GAME, "/v1/games/private", "/matches?x=1",
                     PUBLIC + "/%2e%2e/private", PUBLIC + "/replay?since=0&x=1", PUBLIC + "/stream",
                     PUBLIC + "/replay?since=-1", PUBLIC + "/host", PUBLIC + "/briefing",
                     PUBLIC + "/orders", PUBLIC + "/join", PUBLIC + "/abort"):
            self.request(path, 404)
        for path in ("/v1/games", PUBLIC + "/orders", PUBLIC + "/join", PUBLIC + "/abort"):
            self.request(path, 501, "POST")
        self.assertFalse(self.fake.calls)

    def test_fail_closed(self):
        self.fake.status = 302
        self.request(PUBLIC, 502)
        self.assertEqual(len(self.fake.calls), 1)
        self.fake.status = 200
        for fields in ({"status": "lobby"}, {"status": "aborted"}, {"status": "active", "live_spectators": False},
                       {"live_spectators": True, "name": TOKEN}, {"id": "abcdef123456"}):
            self.fake.game.update(fields)
            self.request(PUBLIC + "/replay?since=0", 502)

    def test_allowlist(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "config"
            path.write_text(json.dumps([ROW]))
            path.chmod(0o644)
            self.assertRaises(ValueError, read_allowlist, path)
            path.chmod(0o600)
            self.assertEqual(read_allowlist(path), {"aurora": ROW})
            for rows in ([ROW, ROW], [dict(ROW, alias="../")], [dict(ROW, spectator_token="host_" + "a" * 48)]):
                path.write_text(json.dumps(rows))
                self.assertRaises(ValueError, read_allowlist, path)
