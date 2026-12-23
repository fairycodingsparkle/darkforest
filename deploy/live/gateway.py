"""Loopback-only gateway for the dedicated public exhibition server."""

import argparse
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import stat
import threading


ALIAS = r"[a-z][a-z0-9-]{0,31}"
ROUTE = re.compile(rf"/v1/games/({ALIAS})(?:(/replay|/civilizations/[0-9]{{1,3}}/views)\?since=([0-9]{{1,4}}))?")
MAX_RESPONSE = 32 * 1024 * 1024


def read_allowlist(path):
    with path.open() as f:
        if stat.S_IMODE(os.fstat(f.fileno()).st_mode) & 0o077:
            raise ValueError("Allowlist must be private (mode 0600).")
        rows = json.load(f)
    result = {}
    if not isinstance(rows, list):
        raise ValueError("Expected a list of public matches.")
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"alias", "id", "spectator_token"}:
            raise ValueError("Expected alias, id and spectator_token only.")
        alias = row["alias"]
        if (not all(isinstance(v, str) for v in row.values())
                or not re.fullmatch(ALIAS, alias) or alias in result
                or not re.fullmatch("[a-f0-9]{12}", row["id"])
                or not re.fullmatch("spec_[a-f0-9]{48}", row["spectator_token"])):
            raise ValueError("Invalid public alias, game ID or spectator token.")
        result[alias] = row
    return result


def fetch(port, row, suffix):
    # No caller-supplied headers, cookies, URIs, proxy settings or redirects.
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
    try:
        headers = {"Authorization": "Bearer " + row["spectator_token"]} if suffix else {}
        conn.request("GET", "/v1/games/" + row["id"] + suffix, headers=headers)
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError("Upstream refused request.")
        body = response.read(MAX_RESPONSE + 1)
        if len(body) > MAX_RESPONSE:
            raise ValueError("Response too large.")
        result = json.loads(body)
        if not isinstance(result, dict):
            raise ValueError("Expected JSON object.")
        return result
    finally:
        conn.close()


def public_game(game, row):
    if (game.get("id") != row["id"] or game.get("status") not in ("active", "finished")
            or game.get("live_spectators") is not True):
        raise ValueError("Not a public exhibition.")
    fields = ("name", "status", "turn", "turns", "stars", "rules", "live_spectators")
    if game["status"] == "finished":
        fields += ("outcome", "civilizations")
    return {"id": row["alias"], **{name: game[name] for name in fields}}


def publish(port, row, resource, since):
    game = public_game(fetch(port, row, ""), row)
    if not resource:
        return game
    record = fetch(port, row, resource + "?since=" + since + "&limit=1001")
    if resource == "/replay":
        record["game"] = public_game(record["game"], row)
        return {key: record[key] for key in ("game", "civilizations", "size", "stars", "turns")}
    return {"views": record["views"]}


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass  # Never log query strings, headers or upstream errors.

    def reply(self, code, body):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/matches":
            return self.reply(200, json.dumps(list(self.server.games)).encode())
        m = ROUTE.fullmatch(self.path)
        if not m or m[1] not in self.server.games:
            return self.reply(404, b'{}')
        row = self.server.games[m[1]]
        try:
            result = publish(self.server.port, row, m[2], m[3])
            body = json.dumps(result, allow_nan=False, separators=(",", ":")).encode()
            if re.search(rb"(?:host|seat|spec)_[a-f0-9]{48}", body):
                raise ValueError("Unexpected credential in response.")
        except (ValueError, KeyError, TypeError, OSError, http.client.HTTPException):
            return self.reply(502, b'{}')
        self.reply(200, body)


class Gateway(ThreadingHTTPServer):
    def __init__(self, games, listen=8702, upstream=8701):
        self.games, self.port = games, upstream
        self.slots = threading.BoundedSemaphore(8)
        super().__init__(("127.0.0.1", listen), Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        super().process_request(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("allowlist", type=Path)
    args = parser.parse_args()
    with Gateway(read_allowlist(args.allowlist)) as server:
        server.serve_forever()
