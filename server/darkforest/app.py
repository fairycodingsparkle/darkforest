"""HTTP API."""
import asyncio
import contextlib
import json
import logging
import mimetypes
import os
import re
from pathlib import Path
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import docs, schemas
from .bots import STYLES
from .engine import PRESETS, RULES_VERSION
from .orders import Submission
from .service import GameError, Service

DEFAULT_DB = str(Path.home() / ".local/share/darkforest/server.db")
MAX_BODY = 64 * 1024
bearer = HTTPBearer(auto_error=False, description="A seat, host or spectator token")


def clean(name):
    name = re.sub(r"\s+", " ", name).strip()
    if not name or not name.isprintable():
        raise ValueError("must contain visible characters only")
    return name


class NewGame(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field("Dark Forest", max_length=60)
    preset: Literal["duel", "standard", "grand"] = "standard"
    players: Optional[int] = Field(None, ge=2, le=6, description="Overrides the preset.")
    max_turns: Optional[int] = Field(None, ge=10, le=100)
    sweep_start: Optional[int] = Field(None, ge=5, le=100, description="First turn on which hunters may sweep.")
    victory: Literal["last_standing", "accord"] = "last_standing"
    visibility: Literal["public", "private"] = "public"
    turn_seconds: Optional[int] = Field(None, ge=10, le=7 * 86400, description="Time limit per turn. None waits forever.")
    afk_limit: int = Field(3, ge=1, le=20, description="Missed deadlines before a bot plays for an absent player.")
    auto_start: bool = Field(True, description="Start as soon as every seat is taken.")
    live_spectators: bool = Field(False, description="Issue a token that shows the whole galaxy live. All players can see that this is on.")
    bots: list[Literal[tuple(STYLES)]] = Field(default_factory=list, max_length=6)
    seed: Optional[str] = Field(None, min_length=1, max_length=64, description="Replays a known map. Players can see that a custom seed is in use.")
    _name = field_validator("name")(clean)


class Join(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(max_length=40, examples=["Ada"])
    code: Optional[str] = Field(None, max_length=20, description="Join code of a private game.")
    _name = field_validator("name")(clean)


class AddBot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    style: Literal[tuple(STYLES)] = "hunter"


def create_app(db=None):
    svc = Service(db or os.environ.get("DARKFOREST_DB", DEFAULT_DB))

    @contextlib.asynccontextmanager
    async def life(app):
        svc.resume()

        async def clock():
            while True:
                await asyncio.sleep(0.5)
                try:
                    svc.tick()
                except Exception:
                    logging.getLogger("darkforest").exception("clock tick failed")
        task = asyncio.create_task(clock())
        yield
        task.cancel()
        svc.db.close()

    app = FastAPI(title="Dark Forest", version=RULES_VERSION, lifespan=life,
                  responses={"4XX": {"model": schemas.Error, "description": "Refused, with a reason"}},
                  description="A hidden-information strategy game for people and AI agents. Start with [/agents.md](/agents.md) and [/rules.md](/rules.md).")
    app.state.service = svc
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

    fail = lambda status, code, message, details=None: JSONResponse({"error": {"code": code, "message": message, "details": details}}, status)

    @app.middleware("http")
    async def limit_body(request: Request, call_next):
        size = request.headers.get("content-length")
        if "transfer-encoding" in request.headers or (size and (not size.isdigit() or int(size) > MAX_BODY)):
            return fail(413, "body_too_large", f"Requests need a Content-Length of at most {MAX_BODY} bytes.")
        return await call_next(request)

    @app.exception_handler(GameError)
    async def game_error(_, e):
        return fail(e.status, e.code, e.message, e.details)

    @app.exception_handler(RequestValidationError)
    async def bad_request(_, e):
        return fail(422, "malformed_request", "The request does not match the schema.", [{"at": ".".join(map(str, x["loc"][1:])), "message": x["msg"]} for x in e.errors()][:20])

    def token(c: Optional[HTTPAuthorizationCredentials] = Depends(bearer)):
        return c.credentials if c else None

    def host(t, tok):
        from .service import digest, secrets
        if not tok or not secrets.compare_digest(digest(tok), t.row["host_hash"]):
            raise GameError(401, "bad_token", "This needs the game's host token.")

    # ---------- documents ----------
    @app.get("/", tags=["documents"])
    async def index(request: Request):
        base = str(request.base_url).rstrip("/")
        return {"game": "Dark Forest", "rules_version": RULES_VERSION, "play": f"{base}/play/", "agents": f"{base}/agents.md", "rules": f"{base}/rules.md", "api": f"{base}/docs", "openapi": f"{base}/openapi.json", "client": f"{base}/client.py"}

    @app.get("/health", tags=["documents"])
    async def health():
        svc.db.execute("SELECT 1")
        return {"ok": True}

    @app.get("/rules.md", response_class=PlainTextResponse, tags=["documents"])
    async def rules_md():
        return docs.rules_md()

    @app.get("/agents.md", response_class=PlainTextResponse, tags=["documents"])
    async def agents_md(request: Request):
        return docs.AGENTS_MD.format(base=str(request.base_url).rstrip("/"))

    @app.get("/client.py", response_class=PlainTextResponse, tags=["documents"])
    async def client():
        return (Path(__file__).parent / "client.py").read_text(encoding="utf-8")

    @app.get("/v1/rules", tags=["documents"], summary="Every rule constant, and the JSON schema for orders")
    async def rules():
        return docs.rules_json()

    # ---------- lobby ----------
    @app.post("/v1/games", response_model=schemas.Created, response_model_exclude_unset=True, status_code=201, tags=["lobby"], summary="Create a game")
    async def create(body: NewGame):
        p = PRESETS[body.preset]
        s = body.model_dump(exclude={"name", "bots", "seed"})
        for k in ("players", "max_turns", "sweep_start"):
            s[k] = s[k] if s[k] is not None else p[k]
        if len(body.bots) > s["players"]:
            raise GameError(422, "too_many_bots", "There are more bots than seats.")
        t, h, spec, code = svc.create(body.name, s, body.seed)
        for i, b in enumerate(body.bots):
            svc.sit(t, f"Bot {i + 1} ({b})", b)
        return {"game": svc.public(t), "host_token": h, "spectator_token": spec, "join_code": code}

    @app.get("/v1/games", response_model=schemas.GameList, response_model_exclude_unset=True, tags=["lobby"], summary="List public games")
    async def games(status: Optional[Literal["lobby", "active", "finished"]] = None, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0, le=1_000_000)):
        rows = svc.db.execute("SELECT g.id, g.name, g.status, g.settings, g.created, count(s.seat) taken FROM games g LEFT JOIN seats s ON s.game=g.id "
                              "WHERE json_extract(g.settings,'$.visibility')='public' AND g.status!='aborted' AND (:status IS NULL OR g.status=:status) GROUP BY g.id ORDER BY g.created DESC LIMIT :limit OFFSET :offset",
                              {"status": status, "limit": limit, "offset": offset}).fetchall()
        from .service import iso
        return {"games": [{"id": r["id"], "name": r["name"], "status": r["status"], "seats_taken": r["taken"], "settings": json.loads(r["settings"]), "created": iso(r["created"])} for r in rows]}

    @app.get("/v1/games/{gid}", response_model=schemas.PublicGame, response_model_exclude_unset=True, tags=["lobby"], summary="Public state of a game")
    async def game(gid: str):
        return svc.public(svc.table(gid))

    @app.post("/v1/games/{gid}/join", response_model=schemas.Joined, response_model_exclude_unset=True, status_code=201, tags=["lobby"], summary="Take a seat and receive its secret token")
    async def join(gid: str, body: Join):
        t = svc.table(gid)
        if t.row["join_code"] and (body.code or "").strip().upper() != t.row["join_code"]:
            raise GameError(403, "bad_join_code", "This private game needs its join code.")
        s, tok = svc.sit(t, body.name)
        return {"token": tok, "seat": s["seat"], "civ": s["civ"], "game": svc.public(t)}

    @app.post("/v1/games/{gid}/bots", response_model=schemas.PublicGame, response_model_exclude_unset=True, status_code=201, tags=["host"], summary="Fill a seat with a bot")
    async def add_bot(gid: str, body: AddBot, tok=Depends(token)):
        t = svc.table(gid)
        host(t, tok)
        svc.sit(t, f"Bot {len(t.seats) + 1} ({body.style})", body.style)
        return svc.public(t)

    @app.post("/v1/games/{gid}/start", response_model=schemas.PublicGame, response_model_exclude_unset=True, tags=["host"], summary="Start a full game when auto_start is off")
    async def start(gid: str, tok=Depends(token)):
        t = svc.table(gid)
        host(t, tok)
        svc.start(t)
        return svc.public(t)

    @app.post("/v1/games/{gid}/abort", response_model=schemas.PublicGame, response_model_exclude_unset=True, tags=["host"], summary="End a game without a winner")
    async def abort(gid: str, tok=Depends(token)):
        t = svc.table(gid)
        host(t, tok)
        svc.abort(t)
        return svc.public(t)

    # ---------- play ----------
    @app.get("/v1/games/{gid}/briefing", response_model=schemas.Briefing, response_model_exclude_unset=True, tags=["play"], summary="Everything your civilization can know")
    async def briefing(gid: str, turn: Optional[int] = Query(None, ge=1, le=1000), format: Literal["json", "md"] = "json", tok=Depends(token)):
        t = svc.table(gid)
        v = svc.briefing(t, svc.seat(t, tok), turn)
        return PlainTextResponse(docs.briefing_md(v)) if format == "md" else v

    @app.post("/v1/games/{gid}/orders", response_model=schemas.Accepted, response_model_exclude_unset=True, tags=["play"], summary="Submit or replace this turn's orders")
    async def orders(gid: str, body: Submission, dry_run: bool = False, tok=Depends(token)):
        t = svc.table(gid)
        cost = svc.submit(t, svc.seat(t, tok), body.model_dump(exclude_none=True), dry_run)
        return {"accepted": True, "dry_run": dry_run, "turn": body.turn, "cost": cost, "resolved": not dry_run and (t.game.turn > body.turn)}

    @app.get("/v1/games/{gid}/wait", response_model=schemas.Waited, response_model_exclude_unset=True, tags=["play"], summary="Long poll: returns once the given turn is over")
    async def wait(gid: str, turn: int = Query(0, ge=0, le=1000, description="The turn you just played. 0 waits for the game to start."), timeout: float = Query(25, ge=0, le=60)):
        t = svc.table(gid)
        done = lambda: t.row["status"] in ("finished", "aborted") or (t.game is not None and t.game.turn > turn)
        ready = await svc.wait(t, done, timeout)
        return {"ready": ready, "status": t.row["status"], "turn": t.game.turn if t.game else None, "waiting_for": [s["name"] for s in svc.waiting(t)]}

    @app.post("/v1/games/{gid}/resign", response_model=schemas.PublicGame, response_model_exclude_unset=True, tags=["play"], summary="Abandon the game for good")
    async def resign(gid: str, tok=Depends(token)):
        t = svc.table(gid)
        svc.resign(t, svc.seat(t, tok))
        return svc.public(t)

    # ---------- watching ----------
    @app.get("/v1/games/{gid}/stream", tags=["watch"], summary="Server-sent events: public state after every change")
    async def stream(gid: str):
        t = svc.table(gid)

        async def feed():
            seen = -1
            while True:
                if t.version != seen:
                    seen = t.version
                    yield f"event: game\ndata: {json.dumps(svc.public(t))}\n\n"
                    if t.row["status"] in ("finished", "aborted"):
                        return
                elif not await svc.wait(t, lambda: t.version != seen, 15):
                    yield ": still here\n\n"
        return StreamingResponse(feed(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    @app.get("/v1/games/{gid}/replay", response_model=schemas.Replay, response_model_exclude_unset=True, tags=["watch"], summary="Full record: public once finished, or live with a spectator token")
    async def replay(gid: str, tok=Depends(token)):
        return svc.replay(svc.table(gid), tok)

    @app.get("/v1/games/{gid}/civs/{civ}/briefings", response_model=schemas.Briefings, response_model_exclude_unset=True, tags=["watch"], summary="What one civilization saw each turn. Same access as the replay")
    async def perspective(gid: str, civ: str, since: int = Query(1, ge=1, le=1000), tok=Depends(token)):
        return svc.perspective(svc.table(gid), tok, civ, since)

    # ---------- the GUI ----------
    mimetypes.add_type("text/javascript", ".js")       # some Windows registries say text/plain, which browsers refuse for modules
    app.mount("/play", StaticFiles(directory=Path(__file__).parent / "web", html=True), name="play")

    return app
