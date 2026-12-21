import itertools, json, math, random
import pytest
from darkforest.bots import Bot, STYLES
from darkforest.engine import *
from darkforest.orders import Submission

A, B, C = CODENAMES[:3]


def sub(g, *orders, **kw):
    return Submission.model_validate({"turn": g.turn, "orders": list(orders), **kw}).model_dump(exclude_none=True)


def go(g, turns=1, **subs):
    for _ in range(turns):
        for n, s in subs.items():
            assert not g.validate(n, s)[0], g.validate(n, s)
        g.resolve(subs)
        subs = {}


def home(g, n):
    return g.stars[g.civs[n]["home"]]


def rich(g, *names):
    for n in names or g.civs:
        g.civs[n]["energy"] = 5000.0


def empty(g, near):
    return min((s for s in g.stars.values() if not s["owner"] and s["alive"]), key=lambda s: dist(s, near))


def kinds(g, n):
    return [e["kind"] for e in g.civs[n]["inbox"]]


def test_same_orders_same_game():
    def run(log=None):
        g, bots, out = Game("d"), {n: Bot(s) for n, s in zip(CODENAMES, STYLES)}, []
        while not g.result:
            o = log[g.turn - 1] if log else {n: bots[n].orders(g.view(n)) for n in g.living()}
            out.append(json.loads(json.dumps(o)))
            g.resolve(o)
        return g, out
    g, log = run()
    h, _ = run(log)
    assert g.history == h.history and g.result == h.result


@pytest.mark.parametrize("players", [2, 3, 4, 5, 6])
def test_maps(players):
    for i in range(5):
        g = Game(f"map{i}", players)
        assert len(g.stars) == 8 * players and len({c["home"] for c in g.civs.values()}) == players


@pytest.mark.parametrize("gap,result", [(1, "destroyed"), (0, "crippled"), (-1, "withstood")])
def test_strike_outcomes_and_warning(gap, result):
    g = Game("s"); a, b = home(g, A), home(g, B)
    rich(g); g.civs[B]["tech"]["shields"] = 1                      # defense 3
    g.civs[A]["tech"]["weapons"] = 2 + gap
    k = light_turns(dist(a, b))
    go(g, k, **{A: sub(g, {"type": "strike", "star": b["id"]})})
    row = next(s for s in g.view(B)["stars"] if s["id"] == a["id"])
    assert row["signal_from_turn"] == 1 and g.emission[1][a["id"]] > 25 and b["alive"]
    go(g)
    assert g.civs[B]["inbox"][0]["result"] == result
    assert b["alive"] == (result != "destroyed")
    if result == "crippled":
        assert g.star_income(b) == 0 and g.defense(b) == 1
        lost = 1
        while g.star_income(b) == 0:
            go(g); lost += 1
        assert lost == CRIPPLED_TURNS


def test_fortify_in_time_saves_the_star():
    g = Game("s"); a, b = home(g, A), home(g, B); rich(g); g.civs[A]["tech"]["weapons"] = 2
    go(g, light_turns(dist(a, b)), **{A: sub(g, {"type": "strike", "star": b["id"]})})
    go(g, **{B: sub(g, *[{"type": "fortify", "star": b["id"]}] * 2)})
    assert b["alive"] and b["fort"] == 1
    assert g.validate(B, sub(g, *[{"type": "fortify", "star": b["id"]}] * 3))[0]


def test_mutual_strikes_both_land_and_tie_break():
    g = Game("two", 2); a, b = home(g, A), home(g, B); rich(g)
    for n in (A, B):
        g.civs[n]["tech"]["weapons"] = 5
    g.civs[A]["energy"] = 9000.0
    go(g, light_turns(dist(a, b)) + 1, **{A: sub(g, {"type": "strike", "star": b["id"]}), B: sub(g, {"type": "strike", "star": a["id"]})})
    assert not a["alive"] and not b["alive"] and g.result["reason"] == "mutual_annihilation" and g.result["winners"] == [A]


def test_missile_is_quiet_slow_and_trackable():
    g = Game("m"); a, b = home(g, A), home(g, B); rich(g)
    g.civs[B]["tech"]["sensors"] = 4
    go(g, **{A: sub(g, {"type": "missile", "star": b["id"]})})
    f = g.flights[0]
    assert f["arrives"] - f["launched"] >= max(2, light_turns(dist(a, b))) and g.emission[1][a["id"]] < 8
    seen = 0
    while g.turn <= f["arrives"]:
        go(g)
        seen += kinds(g, B).count("track")
    assert seen and "struck" in kinds(g, B)


def test_scan_probe_and_dossier():
    g = Game("p"); b = home(g, B); rich(g)
    go(g, **{A: sub(g, {"type": "scan", "star": b["id"]}, {"type": "probe", "star": b["id"]})})
    seenA, seenB = [], []
    for _ in range(14):
        go(g); seenA += kinds(g, A); seenB += kinds(g, B)
    assert "scan_result" in seenA and "probe_report" in seenA and "scanned" in seenB
    d = g.civs[A]["dossier"][b["id"]]
    assert d["owner"] == B and d["capital"]


def test_beam_gift_intel_and_relay():
    g = Game("b"); a, b, c = home(g, A), home(g, B), home(g, C); rich(g)
    fact = g.fact(c); g.learn(A, fact)
    via = empty(g, a)
    o = {"type": "beam", "star": b["id"], "text": "hello", "energy": 100, "intel": [c["id"]], "relay": via["id"]}
    before = g.civs[A]["energy"]
    go(g, **{A: sub(g, o)})
    assert g.civs[A]["energy"] == before - 100 - COST["beam"] - RELAY_COST + g.civs[A]["income"]
    while "message" not in kinds(g, B):
        go(g)
    m = next(e for e in g.civs[B]["inbox"] if e["kind"] == "message")
    assert m["energy"] == 75 and m["certified_intel"] == [fact] and g.civs[B]["dossier"][c["id"]] == fact
    assert abs((m["bearing"] - bearing(b, via) + 180) % 360 - 180) < 25
    assert g.validate(A, sub(g, {**o, "intel": [b["id"]]}))[0]     # only facts you really hold
    assert "via" not in json.dumps(g.view(B))


def test_redirect_keeps_position_and_speed():
    g = Game("r"); a = home(g, A); rich(g)
    far = max((s for s in g.stars.values() if not s["owner"]), key=lambda s: dist(s, a))
    near = empty(g, a)
    go(g, 2, **{A: sub(g, {"type": "colonize", "star": far["id"]})})
    f = g.flights[0]; pos = g.position(f, g.turn - f["launched"])
    assert dist(pos, a) == pytest.approx(2 * SHIP)
    go(g, **{A: sub(g, {"type": "redirect", "flight": f["id"], "star": near["id"]})})
    if near["owner"] != A:
        assert f["arrives"] == 3 + max(1, math.ceil(dist(pos, near) / SHIP - 1e-9))
        while near["owner"] != A:
            go(g)
    assert g.validate(B, sub(g, {"type": "redirect", "flight": f["id"], "star": near["id"]}))[0]


def test_decoy_is_noticed_and_scrubbed():
    g = Game("y"); b = home(g, B); rich(g)
    go(g, light_turns(dist(home(g, A), b)) + 1, **{A: sub(g, {"type": "decoy", "star": b["id"]})})
    assert "decoy_found" in kinds(g, B) and g.emission[g.turn - 1][b["id"]] > DECOY_SIGNAL
    go(g, **{B: sub(g, {"type": "scrub", "star": b["id"]})})
    assert g.emission[g.turn - 1][b["id"]] < DECOY_SIGNAL
    assert g.validate(B, sub(g, {"type": "scrub", "star": b["id"]}))[0]


def test_broadcast_hits_at_most_once_and_stealth_can_evade():
    hits = evades = 0
    for i in range(60):
        g = Game(f"bc{i}", sweep_start=99); b = home(g, B); rich(g); g.civs[B]["tech"].update(shields=3, stealth=4 if i % 2 else 0)
        go(g, **{A: sub(g, {"type": "broadcast", "star": b["id"]})})
        n = e = 0
        for _ in range(14):
            go(g); n += kinds(g, B).count("struck"); e += kinds(g, B).count("hunters_missed")
        assert n + e <= 1 and not (e and i % 2 == 0)
        hits += n; evades += e
    assert hits > 25 and evades > 4


def test_dead_star_keeps_shining_until_its_light_has_passed():
    g = Game("s"); a, b, c = home(g, A), home(g, B), home(g, C); rich(g); g.civs[A]["tech"]["weapons"] = 5
    k = light_turns(dist(a, b))
    go(g, k, **{A: sub(g, {"type": "strike", "star": b["id"]})})
    go(g, **{B: sub(g, {"type": "strike", "star": c["id"]})})       # its dying act, on the turn it is destroyed
    assert not b["alive"] and g.emission[b["died"]][b["id"]] > 25
    d = light_turns(dist(c, b))
    while g.turn < b["died"] + d:
        go(g)
    row = lambda: next(s for s in g.view(C)["stars"] if s["id"] == b["id"])
    assert row()["status"] == "destroyed" and row()["signal_from_turn"] == b["died"] and row()["signal"] > 15
    go(g)
    assert "signal" not in row()


def test_capital_loss_relocate_and_deadman():
    g = Game("s"); a, b, c = home(g, A), home(g, B), home(g, C); rich(g)
    col = empty(g, b)
    go(g, 1, **{B: sub(g, {"type": "deadman", "targets": [a["id"]]}, {"type": "colonize", "star": col["id"]})})
    go(g, 6)
    g.civs[A]["tech"]["weapons"] = 5
    go(g, light_turns(dist(a, b)) + 1, **{A: sub(g, {"type": "strike", "star": b["id"], "origin": a["id"]})})
    assert g.civs[B]["capital"] is None and any(m["star"] == a["id"] for m in g.marks) and g.star_income(col) == col["richness"] / 2
    go(g, **{B: sub(g, {"type": "relocate", "star": col["id"]})})
    assert g.civs[B]["capital"] == col["id"] and g.star_income(col) == col["richness"] + 3


def test_sweeps_have_no_safe_parity():
    turns = {t % 2 for i in range(20) for g in [Game(f"sw{i}", 2)] for _ in [[g.resolve({}) for _ in range(35) if not g.result]]
             for h in g.history for e in h["events"] for t in [h["turn"]] if "unknown hunters" in e["text"]}
    assert turns == {0, 1}


def test_accord_victory_and_betrayal():
    def allied():
        g = Game("acc", victory="accord", sweep_start=99); rich(g)
        go(g, **{n: sub(g, *[{"type": "accord", "partner": m} for m in g.civs if m != n]) for n in g.civs})
        return g
    g = allied()
    while not g.result:
        go(g)
    assert g.result["reason"] == "accord" and len(g.result["winners"]) == 3 and g.turn - 1 == ACCORD_FROM
    g = allied()
    go(g, 6, **{A: sub(g, {"type": "strike", "star": home(g, B)["id"]})})
    assert B not in g.civs[A]["accords"] and A not in g.civs[B]["accords"] and C in g.civs[A]["accords"]
    assert Game("x").validate(A, {"turn": 1, "orders": [{"type": "accord", "partner": B, "active": True}]})[0]


def test_views_do_not_leak():
    g = Game("leak"); rich(g)
    go(g, 3, **{A: sub(g, {"type": "colonize", "star": empty(g, home(g, A))["id"]}, intent="SECRET-PLAN")})
    text = json.dumps(g.view(B))
    assert not any(w in text for w in ("SECRET-PLAN", "natural", "home\"", "marked", "owner"))
    allowed = {"id", "x", "y", "type", "richness", "status", "dossier", "nearest_own", "distance", "light_turns", "ship_turns", "signal", "signal_sd", "signal_from_turn"}
    assert all(set(s) <= allowed for s in g.view(B)["stars"] if s["status"] != "yours")


def test_random_legal_play_never_breaks_the_engine():
    """Fuzz: random well-formed orders are either rejected or resolved, and invariants hold."""
    for seed in range(12):
        r, g = random.Random(seed), Game(f"fuzz{seed}", 2 + seed % 5, victory="accord" if seed % 2 else "last_standing")
        ids, tried, ok = list(g.stars), 0, 0
        while not g.result:
            subs = {}
            for n in g.living():
                if r.random() < 0.2:
                    g.civs[n]["energy"] += 100
                own, orders = [s["id"] for s in g.owned(n)], []
                for _ in range(8):
                    t = r.choice(list(COST) + ["colonize", "research"])
                    o = {"type": t, "star": r.choice(own if own and t in ("fortify", "relocate", "scrub") else ids)}
                    if t in ("hail", "accord", "deadman", "research"):
                        del o["star"]
                    o.update({"research": {"field": r.choice(list(MAX_LEVEL)), "energy": r.randint(1, 30)}, "hail": {"text": "x"}, "accord": {"partner": r.choice(CODENAMES), "active": r.random() < .7},
                              "deadman": {"targets": r.sample(ids, 2)}, "beam": {"text": "x", "energy": r.randint(0, 9), "relay": r.choice(ids), "intel": list(g.civs[n]["dossier"])[:2]},
                              "redirect": {"flight": f"F{r.randint(1, g.flight_no + 1)}"}}.get(t, {}))
                    if g.validate(n, sub(g, *orders, o))[0] == []:
                        orders.append(o); ok += 1
                    tried += 1
                subs[n] = sub(g, *orders, posture=r.choice(["normal", "dark"]))
                if r.random() < 0.003:
                    subs[n] = {"turn": g.turn, "resign": True, "orders": []}
            g.resolve(subs)
            for n, c in g.civs.items():
                assert c["energy"] >= 0 and all(0 <= c["tech"][f] <= m for f, m in MAX_LEVEL.items())
                json.dumps(g.view(n))
            assert all(0 <= s["fort"] <= MAX_CAPITAL_FORT and (s["alive"] or not s["owner"]) for s in g.stars.values())
        assert ok > 50 and g.result["winners"]
