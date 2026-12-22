import json, os, subprocess, sys, threading, time, socket, urllib.request
import pytest
from fastapi.testclient import TestClient
from darkforest.app import create_app
from darkforest.bots import Bot


@pytest.fixture
def api(tmp_path):
    with TestClient(create_app(str(tmp_path / "t.db"))) as c:
        yield c


H = lambda t: {"Authorization": f"Bearer {t}"}


def make(api, joiners=2, **kw):
    g = api.post("/v1/games", json={"preset": "duel", **kw}).json()
    gid = g["game"]["id"]
    seats = [api.post(f"/v1/games/{gid}/join", json={"name": f"P{i}", "code": g["join_code"]}).json()["token"] for i in range(joiners)]
    return g, f"/v1/games/{gid}", seats


def code(r):
    return r.status_code, r.json()["error"]["code"]


def test_documents(api):
    for p in ("/", "/health", "/rules.md", "/agents.md", "/client.py", "/v1/rules", "/openapi.json"):
        assert api.get(p).status_code == 200, p
    assert "http://testserver" in api.get("/agents.md").text and "{base}" not in api.get("/agents.md").text


def test_gui_is_served(api):
    page = api.get("/play/")
    assert page.status_code == 200 and "app.js" in page.text and "script-src 'self'" in page.text
    assert api.get("/play").url.path == "/play/" and api.get("/").json()["play"].endswith("/play/")
    for f in ("app.js", "api.js", "map.js", "field.js"):
        assert api.get(f"/play/{f}").headers["content-type"].startswith("text/javascript"), f       # browsers refuse modules of any other type
    assert "fn splat" in api.get("/play/field.wgsl").text and api.get("/play/../app.py").status_code == 404
    assert not [f for f in ("app.js", "map.js") if "innerHTML" in api.get(f"/play/{f}").text]       # other players write names and messages


def test_full_game_and_replay(api):
    g, u, seats = make(api)
    bots = [Bot("hunter"), Bot("expander")]
    assert code(api.get(u + "/replay")) == (403, "replay_locked") and code(api.get(u + "/replay", headers=H(g["host_token"]))) == (403, "replay_locked")
    while True:
        vs = [api.get(u + "/briefing", headers=H(s)).json() for s in seats]
        if vs[0]["result"]:
            break
        assert "seed" not in api.get(u).json() and all("civ" not in s for s in api.get(u).json()["seats"])
        for s, b, v in zip(seats, bots, vs):
            if v["your_move"]:
                r = api.post(u + "/orders", json=b.orders(v), headers=H(s))
                assert r.status_code == 200, r.text
    pub, rep = api.get(u).json(), api.get(u + "/replay").json()
    assert pub["status"] == "finished" and pub["result"]["winners"] and pub["seed"] and len(rep["history"]) == vs[0]["turn"]
    assert "GAME OVER" in api.get(u + "/briefing?format=md", headers=H(seats[0])).text
    assert api.get(u + "/briefing?turn=3", headers=H(seats[0])).json()["turn"] == 3
    assert code(api.post(u + "/orders", json={"turn": 1}, headers=H(seats[0]))) == (409, "not_active")


def test_orders_are_secret_replaceable_and_checked(api):
    _, u, (a, b) = make(api)
    assert code(api.get(u + "/briefing")) == (401, "bad_token") and code(api.get(u + "/briefing", headers=H("seat_x"))) == (401, "bad_token")
    post = lambda body, t=a, q="": api.post(u + "/orders" + q, json=body, headers=H(t))
    assert code(post({"turn": 2})) == (409, "wrong_turn")
    assert code(post({"turn": 1, "orders": [{"type": "nuke"}]})) == (422, "malformed_request")
    assert code(post({"turn": 1, "orders": [{"type": "research", "field": "weapons", "energy": 99}]})) == (422, "invalid_orders")
    assert code(post({"turn": 1, "orders": [{"type": "scan", "star": "S99"}]})) == (422, "invalid_orders")
    assert post({"turn": 1, "orders": [{"type": "hail", "text": "x"}]}, q="?dry_run=true").json()["cost"] == 2
    assert not api.get(u + "/briefing", headers=H(a)).json()["submitted"]
    assert post({"turn": 1, "intent": "SECRET", "orders": [{"type": "hail", "text": "SECRET"}]}).json()["resolved"] is False
    assert post({"turn": 1, "orders": [{"type": "research", "field": "drive", "energy": 8}]}).status_code == 200     # replaces the hail
    assert "SECRET" not in api.get(u + "/briefing", headers=H(b)).text + api.get(u).text
    assert post({"turn": 1}, b).json()["resolved"] is True
    v = api.get(u + "/briefing", headers=H(a)).json()
    assert v["turn"] == 2 and v["tech"]["drive"] == 1 and v["energy"] == 32


def test_response_models_match_the_data_exactly(api):
    """The published schema must neither drop nor invent fields."""
    g, u, seats = make(api, players=3, bots=["herald"], victory="accord")
    t, bots = api.app.state.service.table(g["game"]["id"]), [Bot("hunter"), Bot("shade")]
    svc, plain = api.app.state.service, lambda x: json.loads(json.dumps(x))
    while t.row["status"] == "active":
        for tok, bot in zip(seats, bots):
            got, raw = api.get(u + "/briefing", headers=H(tok)).json(), svc.briefing(t, svc.seat(t, tok))
            assert got == plain(raw)
            if got["your_move"]:
                api.post(u + "/orders", json=bot.orders(got), headers=H(tok))
    assert api.get(u + "/replay").json() == plain(svc.replay(t, None)) and api.get(u).json() == plain(svc.public(t))


def test_lobby_rules(api):
    g, u, _ = make(api, 1, visibility="private", auto_start=False)
    join = lambda **k: api.post(u + "/join", json=k)
    assert code(join(name="X")) == (403, "bad_join_code") and code(join(name="p0", code=g["join_code"])) == (409, "name_taken")
    assert code(join(name=" \u0007 ", code=g["join_code"])) == (422, "malformed_request")
    assert api.get("/v1/games").json()["games"] == []
    assert code(api.post(u + "/start", headers=H(g["host_token"]))) == (409, "seats_empty") and code(api.post(u + "/bots", json={})) == (401, "bad_token")
    assert api.post(u + "/bots", json={"style": "shade"}, headers=H(g["host_token"])).status_code == 201
    assert code(join(name="Y", code=g["join_code"])) == (409, "game_full")
    assert api.post(u + "/start", headers=H(g["host_token"])).json()["status"] == "active"
    assert api.post(u + "/abort", headers=H(g["host_token"])).json()["status"] == "aborted" and code(api.get("/v1/games/none")) == (404, "game_not_found")
    assert api.post("/v1/games", content=b"x" * 70000).status_code == 413
    assert code(api.post("/v1/games", json={"players": 2, "bots": ["hunter"] * 3})) == (422, "too_many_bots")


def test_restart_restores_everything(tmp_path):
    db = str(tmp_path / "r.db")
    with TestClient(create_app(db)) as api:
        g, u, (a, b) = make(api, players=3, bots=["herald"])
        bots = [Bot("hunter"), Bot("shade")]
        for _ in range(9):
            for s, bot in zip((a, b), bots):
                assert api.post(u + "/orders", json=bot.orders(api.get(u + "/briefing", headers=H(s)).json()), headers=H(s)).status_code == 200
        api.post(u + "/orders", json={"turn": 10}, headers=H(a))
        before = [api.get(u + "/briefing", headers=H(s)).json() for s in (a, b)] + [api.get(u).json()]
    with TestClient(create_app(db)) as api:
        assert before == [api.get(u + "/briefing", headers=H(s)).json() for s in (a, b)] + [api.get(u).json()]
        assert api.post(u + "/orders", json={"turn": 10}, headers=H(b)).json()["resolved"]


def test_deadline_autopilot_and_return(api):
    g, u, (a, b) = make(api, turn_seconds=10, afk_limit=2)
    svc = api.app.state.service
    t = svc.table(g["game"]["id"])
    for turn in (1, 2, 3):
        api.post(u + "/orders", json={"turn": turn}, headers=H(a))
        if t.game.turn == turn:
            t.deadline = time.time() - 1
        for _ in range(40):
            if t.game.turn > turn: break
            time.sleep(0.05)
        assert t.game.turn == turn + 1
    assert api.get(u).json()["seats"][1]["autopilot"] is True
    api.post(u + "/orders", json={"turn": 4}, headers=H(b))
    assert api.get(u).json()["seats"][1]["autopilot"] is False


def test_resign_and_live_spectator(api):
    g, u, (a, b) = make(api, live_spectators=True)
    assert api.get(u).json()["settings"]["live_spectators"] is True
    assert api.get(u + "/replay", headers=H(g["spectator_token"])).json()["history"][0]["turn"] == 0
    assert code(api.get(u + "/replay", headers=H(a))) == (403, "replay_locked")
    see = lambda t, civ="VEIL", q="": api.get(f"{u}/civs/{civ}/briefings{q}", headers=H(t))
    assert code(see(a)) == code(see(g["host_token"])) == (403, "replay_locked") and code(see(g["spectator_token"], "NOBODY")) == (404, "no_such_civ")
    assert [b["turn"] for b in see(g["spectator_token"]).json()["briefings"]] == [1] and see(g["spectator_token"], q="?since=2").json() == {"briefings": []}
    assert see(g["spectator_token"]).json()["briefings"][0] in [api.get(u + "/briefing", headers=H(t)).json() for t in (a, b)]
    api.post(u + "/resign", headers=H(a)); api.post(u + "/orders", json={"turn": 1}, headers=H(b))
    r = api.get(u).json()
    assert r["status"] == "finished" and r["result"]["reason"] == "last_standing"


def test_open_games_are_capped_and_abandoned_ones_end(tmp_path, monkeypatch):
    monkeypatch.setenv("DARKFOREST_MAX_GAMES", "2"); monkeypatch.setenv("DARKFOREST_IDLE_HOURS", "1")
    with TestClient(create_app(str(tmp_path / "c.db"))) as api:
        (_, idle, _), (_, timed, _) = make(api), make(api, turn_seconds=7200)
        assert code(api.post("/v1/games", json={})) == (503, "server_full")
        svc = api.app.state.service
        for t in svc.tables.values():
            t.touched -= 2 * 3600                          # past the idle limit, but not past a two-hour turn as well
        svc.tick()
        assert api.get(idle).json()["status"] == "aborted" and api.get(timed).json()["status"] == "active"
        assert api.post("/v1/games", json={}).status_code == 201 and code(api.post("/v1/games", json={})) == (503, "server_full")
        late = next(t for t in svc.tables.values() if t.row["status"] == "lobby")
        late.touched -= 2 * 3600
        for n in "abc":
            svc.sit(late, n)
        svc.tick()
        assert late.row["status"] == "active"              # time spent in the lobby is not idle play
        svc.db.execute("UPDATE games SET rules='0'")       # games under older rules can't be loaded, so they stop counting
        assert [api.post("/v1/games", json={}).status_code for _ in range(3)] == [201, 201, 503]


def test_bot_exhibition_finishes_at_once(api):
    r = api.post("/v1/games", json={"preset": "grand", "bots": ["hunter", "expander", "turtle", "herald", "shade"]}).json()
    assert r["game"]["status"] == "finished"


def test_real_server_with_client_wait_and_stream(tmp_path):
    """The shipped client, in separate processes, against a real server."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    srv = subprocess.Popen([sys.executable, "-m", "darkforest", "--port", str(port), "--db", str(tmp_path / "s.db")], stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try: urllib.request.urlopen(url + "/health"); break
            except OSError: time.sleep(0.1)
        (tmp_path / "df.py").write_bytes(urllib.request.urlopen(url + "/client.py").read())
        def df(seat, *a, ok=True):
            d = tmp_path / seat; d.mkdir(exist_ok=True)
            r = subprocess.run([sys.executable, str(tmp_path / "df.py"), "--url", url, *a], cwd=d, capture_output=True, text=True, timeout=60)
            assert (r.returncode == 0) == ok, r.stdout + r.stderr
            return r.stdout + r.stderr
        gid = json.loads(df("host", "create", '{"preset":"duel","max_turns":10}'))["game"]["id"]
        events = []
        def listen():
            with urllib.request.urlopen(f"{url}/v1/games/{gid}/stream") as r:
                events.extend(json.loads(l[6:]) for l in r if l.startswith(b"data: "))
        th = threading.Thread(target=listen, daemon=True); th.start()
        for s in "ab":
            assert "Seated" in df(s, "join", gid, "--name", s)
        if os.name == "posix":         # Windows has no Unix file modes; see "Limits" in the README
            assert oct((tmp_path / "a" / "darkforest-seat.json").stat().st_mode)[-3:] == "600"
        (tmp_path / "a" / "orders.json").write_text('{"turn":1,"orders":[{"type":"scan"}]}')
        assert "REJECTED" in df("a", "submit", ok=False)
        def play(s, bot):
            while True:
                v = json.loads(df(s, "brief", "--json"))
                if not v["your_move"]: return
                (tmp_path / s / "orders.json").write_text(json.dumps(bot.orders(v)))
                assert "ACCEPTED" in df(s, "submit"); df(s, "wait", "--seconds", "20")
        ts = [threading.Thread(target=play, args=(s, Bot(b))) for s, b in (("a", "hunter"), ("b", "turtle"))]
        [t.start() for t in ts]; [t.join(60) for t in ts]; th.join(10)
        assert "GAME OVER" in df("a", "brief") and "GAME OVER" in df("b", "wait")
        assert events[0]["status"] == "lobby" and events[-1]["status"] == "finished"
    finally:
        srv.terminate(); srv.wait(10)
