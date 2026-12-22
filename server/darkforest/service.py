"""Games, seats, deadlines and storage. Runs in one event loop: every method without `await` is atomic."""
import asyncio
import hashlib
import json
import os
import random
import secrets
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path

from .bots import Bot
from .engine import CODENAMES, RULES_VERSION, Game

SCHEMA = """
CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY, name TEXT, status TEXT, settings TEXT, seed TEXT, rules TEXT, host_hash TEXT, spectator_hash TEXT, join_code TEXT,
  created REAL, started REAL, finished REAL, result TEXT);
CREATE TABLE IF NOT EXISTS seats(game TEXT, seat INTEGER, name TEXT, token_hash TEXT, civ TEXT, bot TEXT, misses INTEGER DEFAULT 0, autopilot INTEGER DEFAULT 0, resigned INTEGER DEFAULT 0,
  PRIMARY KEY(game, seat));
CREATE TABLE IF NOT EXISTS turns(game TEXT, turn INTEGER, orders TEXT, PRIMARY KEY(game, turn));
CREATE TABLE IF NOT EXISTS pending(game TEXT, civ TEXT, orders TEXT, PRIMARY KEY(game, civ));
"""
LOBBY_HOURS = 24


def setting(name, default):
    return int(os.environ.get("DARKFOREST_" + name, default))


class GameError(Exception):
    def __init__(self, status, code, message, details=None):
        self.status, self.code, self.message, self.details = status, code, message, details


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds") if ts else None


class Table:
    """One game in memory. The database holds enough to rebuild it exactly."""

    def __init__(self, row, seats):
        self.row, self.seats = dict(row), [dict(s) for s in seats]
        self.settings = json.loads(row["settings"])
        self.game, self.pending, self.views, self.bots, self.deadline, self.version = None, {}, {}, {}, None, 0
        self.changed, self.touched = asyncio.Event(), time.time()

    @property
    def id(self):
        return self.row["id"]

    def bump(self):
        """Wake everyone waiting on this game."""
        self.version += 1
        self.changed.set()
        self.changed = asyncio.Event()

    def record_views(self):
        for civ in self.game.civs:
            self.views.setdefault(civ, {})[self.game.turn] = self.game.view(civ)


class Service:
    def __init__(self, path):
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.db = sqlite3.connect(path, check_same_thread=False)      # created at startup, then used only by the event loop
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(SCHEMA)
        self.tables = {}
        self.max_open, self.idle_hours, self.cache = setting("MAX_GAMES", 500), setting("IDLE_HOURS", 168), setting("CACHE", 200)

    # ---------- loading ----------
    def table(self, gid):
        if gid in self.tables:
            return self.tables[gid]
        row = self.db.execute("SELECT * FROM games WHERE id=?", (gid,)).fetchone()
        if not row:
            raise GameError(404, "game_not_found", "There is no game with that id.")
        t = Table(row, self.db.execute("SELECT * FROM seats WHERE game=? ORDER BY seat", (gid,)))
        if row["started"]:
            if row["rules"] != RULES_VERSION:
                raise GameError(409, "rules_changed", f"This game was played under rules {row['rules']}; the server now runs {RULES_VERSION}.")
            self.build(t)
            for r in self.db.execute("SELECT orders FROM turns WHERE game=? ORDER BY turn", (gid,)):
                self.think(t)                      # rebuilds bot memory; the logged orders are what count
                t.pending = {}
                t.game.resolve(json.loads(r["orders"]))
                t.record_views()
            if row["status"] == "active":
                t.pending = {r["civ"]: json.loads(r["orders"]) for r in self.db.execute("SELECT * FROM pending WHERE game=?", (gid,))}
                self.set_deadline(t)
        if len(self.tables) >= self.cache:
            for k in [k for k, x in self.tables.items() if x.row["status"] in ("finished", "aborted")][:self.cache // 2]:
                del self.tables[k]
        self.tables[gid] = t
        return t

    def resume(self):
        """After a restart, bring back every game in progress."""
        for r in self.db.execute("SELECT id FROM games WHERE status='active'").fetchall():
            try:
                self.advance(self.table(r["id"]))
            except GameError:
                pass

    def build(self, t):
        s = t.settings
        t.game = Game(t.row["seed"], s["players"], s["max_turns"], s["sweep_start"], s["victory"])
        t.bots = {x["civ"]: Bot(x["bot"]) for x in t.seats if x["bot"]}
        t.record_views()

    def set_deadline(self, t):
        t.deadline = time.time() + t.settings["turn_seconds"] if t.settings["turn_seconds"] and t.row["status"] == "active" else None

    # ---------- lobby ----------
    def create(self, name, settings, seed=None):
        # Games in progress under older rules can't be loaded, so they take no memory and don't count.
        if self.db.execute("SELECT count(*) FROM games WHERE status='lobby' OR (status='active' AND rules=?)", (RULES_VERSION,)).fetchone()[0] >= self.max_open:
            raise GameError(503, "server_full", "Too many open games. Try again later.")
        gid, host = secrets.token_hex(6), "host_" + secrets.token_urlsafe(24)
        spec = "spec_" + secrets.token_urlsafe(24) if settings["live_spectators"] else None
        code = None if settings["visibility"] == "public" else secrets.token_hex(4).upper()
        settings = {**settings, "custom_seed": seed is not None}
        with self.db:
            self.db.execute("INSERT INTO games(id,name,status,settings,seed,rules,host_hash,spectator_hash,join_code,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
                            (gid, name, "lobby", json.dumps(settings), seed or secrets.token_hex(16), RULES_VERSION, digest(host), spec and digest(spec), code, time.time()))
        return self.table(gid), host, spec, code

    def sit(self, t, name, bot=None):
        if t.row["status"] != "lobby":
            raise GameError(409, "already_started", "This game is no longer accepting players.")
        if len(t.seats) >= t.settings["players"]:
            raise GameError(409, "game_full", "Every seat is taken.")
        if any(s["name"].casefold() == name.casefold() for s in t.seats):
            raise GameError(409, "name_taken", "Another player in this game has that name.")
        token = None if bot else "seat_" + secrets.token_urlsafe(24)
        s = {"game": t.id, "seat": len(t.seats) + 1, "name": name, "token_hash": token and digest(token), "civ": None, "bot": bot, "misses": 0, "autopilot": 0, "resigned": 0}
        with self.db:
            self.db.execute("INSERT INTO seats(game,seat,name,token_hash,bot) VALUES(?,?,?,?,?)", (t.id, s["seat"], name, s["token_hash"], bot))
        t.seats.append(s)
        t.bump()
        if len(t.seats) == t.settings["players"] and t.settings["auto_start"]:
            self.start(t)
        return s, token

    def start(self, t):
        if t.row["status"] != "lobby":
            raise GameError(409, "already_started", "This game has already started or ended.")
        if len(t.seats) < t.settings["players"]:
            raise GameError(409, "seats_empty", f"{t.settings['players'] - len(t.seats)} seat(s) are still empty. Add bots or wait for players.")
        civs = CODENAMES[:len(t.seats)]
        random.SystemRandom().shuffle(civs)
        t.row.update(status="active", started=time.time())
        t.touched = time.time()
        for s, civ in zip(t.seats, civs):
            s["civ"] = civ
        with self.db:
            self.db.execute("UPDATE games SET status='active', started=? WHERE id=?", (t.row["started"], t.id))
            self.db.executemany("UPDATE seats SET civ=? WHERE game=? AND seat=?", [(s["civ"], t.id, s["seat"]) for s in t.seats])
        self.build(t)
        self.set_deadline(t)
        t.bump()
        self.advance(t)

    def abort(self, t):
        if t.row["status"] not in ("lobby", "active"):
            raise GameError(409, "already_over", "This game is already over.")
        self.finish(t, "aborted", None)

    def finish(self, t, status, result):
        t.row.update(status=status, finished=time.time(), result=json.dumps(result))
        t.deadline = None
        with self.db:
            self.db.execute("UPDATE games SET status=?, finished=?, result=? WHERE id=?", (status, t.row["finished"], t.row["result"], t.id))
            self.db.execute("DELETE FROM pending WHERE game=?", (t.id,))
        t.bump()

    # ---------- play ----------
    def seat(self, t, token):
        h = digest(token or "")
        for s in t.seats:
            if s["token_hash"] and secrets.compare_digest(h, s["token_hash"]):
                return s
        raise GameError(401, "bad_token", "Send your seat token as 'Authorization: Bearer ...'.")

    def submit(self, t, s, sub, dry_run=False):
        if t.row["status"] != "active":
            raise GameError(409, "not_active", f"The game is {t.row['status']}.")
        if s["resigned"] or not t.game.civs[s["civ"]]["alive"]:
            raise GameError(409, "extinct", "Your civilization is gone. You have no more moves.")
        if sub["turn"] != t.game.turn:
            raise GameError(409, "wrong_turn", f"It is turn {t.game.turn}, not turn {sub['turn']}.", {"turn": t.game.turn})
        errs, cost = t.game.validate(s["civ"], sub)
        if errs:
            raise GameError(422, "invalid_orders", "The orders were rejected. Nothing was changed.", errs)
        if not dry_run:
            t.touched = time.time()
            self.store(t, s["civ"], sub)
            if s["misses"] or s["autopilot"]:
                self.presence(s, 0, 0)
            t.bump()
            self.advance(t)
        return cost

    def store(self, t, civ, sub):
        t.pending[civ] = sub
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO pending VALUES(?,?,?)", (t.id, civ, json.dumps(sub)))

    def presence(self, s, misses, autopilot):
        s.update(misses=misses, autopilot=autopilot)
        with self.db:
            self.db.execute("UPDATE seats SET misses=?, autopilot=? WHERE game=? AND seat=?", (misses, autopilot, s["game"], s["seat"]))

    def resign(self, t, s):
        if t.row["status"] != "active" or s["resigned"] or not t.game.civs[s["civ"]]["alive"]:
            raise GameError(409, "not_active", "You are not playing an active game.")
        s["resigned"] = 1
        with self.db:
            self.db.execute("UPDATE seats SET resigned=1 WHERE game=? AND seat=?", (t.id, s["seat"]))
        self.store(t, s["civ"], {"turn": t.game.turn, "resign": True, "orders": []})
        t.bump()
        self.advance(t)

    def think(self, t):
        """Let bots, and autopilots of absent players, choose orders from their own briefings."""
        for s in t.seats:
            civ = s["civ"]
            if not (s["bot"] or s["autopilot"]) or civ in t.pending or not t.game.civs[civ]["alive"]:
                continue
            sub = t.bots.setdefault(civ, Bot("turtle")).orders(t.views[civ][t.game.turn])
            t.pending[civ] = sub if not t.game.validate(civ, sub)[0] else {"turn": t.game.turn, "orders": []}

    def waiting(self, t):
        if t.row["status"] != "active":
            return []
        return [s for s in t.seats if t.game.civs[s["civ"]]["alive"] and s["civ"] not in t.pending and not s["bot"] and not s["autopilot"]]

    def advance(self, t, force=False):
        """Resolve turns for as long as nobody is left to wait for."""
        while t.row["status"] == "active":
            if not force and self.waiting(t):
                return
            force = False
            self.think(t)
            turn, orders = t.game.turn, t.pending
            t.game.resolve(orders)
            t.pending = {}
            with self.db:
                self.db.execute("INSERT INTO turns VALUES(?,?,?)", (t.id, turn, json.dumps(orders)))
                self.db.execute("DELETE FROM pending WHERE game=?", (t.id,))
            t.record_views()
            if t.game.result:
                self.finish(t, "finished", t.game.result)
            else:
                self.set_deadline(t)
                t.bump()

    def tick(self):
        """Enforce turn deadlines and clear out stale lobbies and abandoned games."""
        now = time.time()
        for t in list(self.tables.values()):
            if t.deadline and now >= t.deadline:
                for s in self.waiting(t):
                    n = s["misses"] + 1
                    self.presence(s, n, int(n >= t.settings["afk_limit"]))
                self.advance(t, force=True)
            if t.row["status"] == "active" and now - t.touched > self.idle_hours * 3600 + (t.settings["turn_seconds"] or 0):
                self.abort(t)
        for r in self.db.execute("SELECT id FROM games WHERE status='lobby' AND created<?", (now - LOBBY_HOURS * 3600,)).fetchall():
            self.abort(self.table(r["id"]))

    async def wait(self, t, done, timeout):
        """Sleep until done() or the timeout. Returns whether done() held."""
        end = time.monotonic() + timeout
        while not done():
            left = end - time.monotonic()
            if left <= 0:
                return False
            try:
                await asyncio.wait_for(t.changed.wait(), left)
            except asyncio.TimeoutError:
                pass
        return True

    # ---------- what may be shown ----------
    def public(self, t):
        over = t.row["status"] == "finished"
        waiting = {s["seat"] for s in self.waiting(t)}
        return {"id": t.id, "name": t.row["name"], "status": t.row["status"], "settings": t.settings, "rules_version": t.row["rules"],
                "turn": t.game.turn if t.game else None, "deadline": iso(t.deadline), "created": iso(t.row["created"]), "started": iso(t.row["started"]), "finished": iso(t.row["finished"]),
                "seats": [{"seat": s["seat"], "name": s["name"], "bot": s["bot"], "ready": s["seat"] not in waiting if t.row["status"] == "active" else None, "autopilot": bool(s["autopilot"]),
                           **({"civ": s["civ"]} if over else {})} for s in t.seats],
                "seed_commitment": t.game.commitment() if t.game else None, "result": json.loads(t.row["result"]) if over else None, **({"seed": t.row["seed"]} if over else {})}

    def briefing(self, t, s, turn=None):
        if not t.game:
            raise GameError(409, "not_started", "The game has not started yet.")
        views, now = t.views[s["civ"]], t.game.turn
        turn = turn or now
        if turn not in views:
            raise GameError(404, "no_such_turn", f"Briefings exist for turns 1 to {now}.")
        v, live = views[turn], turn == now and t.row["status"] == "active"
        return {**v, "game": t.id, "status": t.row["status"], "your_move": live and v["alive"] and not s["resigned"], "submitted": live and s["civ"] in t.pending,
                "deadline": iso(t.deadline) if live else None, "result": t.game.result if turn == now else None}

    def watcher(self, t, token):
        """Hidden information is open to everyone once a game is over, and before that only to its spectator token."""
        if t.row["status"] != "finished":
            if not (t.game and token and t.row["spectator_hash"] and secrets.compare_digest(digest(token), t.row["spectator_hash"])):
                raise GameError(403, "replay_locked", "The full record opens when the game finishes, or to holders of its spectator token.")

    def perspective(self, t, token, civ, since):
        self.watcher(t, token)
        s = next((s for s in t.seats if s["civ"] == civ), None)
        if not s:
            raise GameError(404, "no_such_civ", "No civilization in this game has that name.")
        return {"briefings": [self.briefing(t, s, n) for n in t.views[civ] if n >= since]}

    def replay(self, t, token):
        self.watcher(t, token)
        g = t.game
        return {"game": self.public(t), "civs": {s["civ"]: s["name"] for s in t.seats}, "galaxy_size": g.side,
                "stars": {k: {x: s[x] for x in ("x", "y", "type", "richness")} for k, s in g.stars.items()}, "history": g.history}
