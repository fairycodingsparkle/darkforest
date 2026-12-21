"""python3 test_game.py  -- rules checks plus a seat- and strategy-balance report."""
import collections, itertools, json, os, sys
from concurrent.futures import ProcessPoolExecutor
from engine import *
from bots import Bot


def play(seed, styles, rotate=0):
    g, bots = Game(seed, rotate), dict(zip(CODENAMES, map(Bot, styles)))
    log = []
    while not g.result:
        o = {}
        for n, b in bots.items():
            if g.civs[n]["alive"]:
                o[n] = b.orders(json.loads(json.dumps(g.view(n))))
                errs, _ = g.validate(n, o[n])
                assert not errs, (seed, g.turn, n, errs, o[n])
        log.append(o)
        g.resolve(o)
        assert all(c["energy"] >= 0 for c in g.civs.values())
    return g, log


def hold(g, turns=1, **orders):
    for _ in range(turns):
        g.resolve(orders)
        orders = {}


def two_homes(g):
    a, b = CODENAMES[:2]
    return a, b, g.stars[g.civs[a]["home"]], g.stars[g.civs[b]["home"]]


def checks():
    # Determinism: replaying orders rebuilds the identical game (this is also how saves work).
    g, log = play("det", ["hunter", "expander", "turtle"])
    h = Game("det")
    for o in log:
        h.resolve(o)
    assert h.history == g.history and h.result == g.result

    # Strike: flash is visible one decision before impact; result matches power vs defense.
    for weapons, dead in ((0, False), (5, True)):
        g = Game("s")
        a, b, ha, hb = two_homes(g)
        g.civs[a]["tech"]["weapons"] = weapons
        k = g.delay(ha, hb)
        o = {"turn": 1, "intent": "x", "orders": [{"type": "strike", "star": hb["id"]}]}
        assert g.validate(a, o)[0] == []
        hold(g, k - 0, **{a: o})
        assert g.turn == 1 + k and hb["alive"]
        row = [s for s in g.view(b)["stars"] if s["id"] == ha["id"]][0]
        assert row["signal_from_turn"] == 1 and g.emission[1][ha["id"]] > 25
        hold(g)
        assert hb["alive"] != dead and g.civs[b]["alive"] != dead
        assert any(e["kind"] == "struck" for e in g.civs[b]["inbox"])

    # Simultaneous strikes kill both sides: nobody benefits from being resolved first.
    g = Game("s")
    a, b, ha, hb = two_homes(g)
    for n in (a, b):
        g.civs[n]["tech"]["weapons"] = 5
    st = lambda s: {"intent": "x", "orders": [{"type": "strike", "star": s["id"]}]}
    hold(g, g.delay(ha, hb) + 1, **{a: st(hb), b: st(ha)})
    assert not ha["alive"] and not hb["alive"] and g.result["winner"] == CODENAMES[2]

    # Views never leak hidden facts.
    g = Game("leak")
    v = json.dumps(g.view(CODENAMES[0]))
    assert not any(w in v for w in ("natural", "home_of", "owner"))
    assert all(set(s) <= {"id", "x", "y", "richness", "status", "nearest_own", "distance", "light_turns", "ship_turns",
                          "signal", "signal_sd", "signal_from_turn"} for s in g.view(CODENAMES[0])["stars"] if s["status"] != "yours")

    # Garbage orders are rejected, never crash.
    g = Game("bad")
    junk = [None, [], 3, "x", {}, {"type": []}, {"type": "strike"}, {"type": "strike", "star": []}, {"type": "research", "field": {}, "energy": 5},
            {"type": "research", "field": "weapons", "energy": -5}, {"type": "research", "field": "weapons", "energy": True},
            {"type": "beam", "star": "S01", "text": 5}, {"type": "hail", "text": "x", "signed": 9}, {"type": "deadman", "targets": [{}]},
            {"type": "scan", "star": "S99"}, {"type": "hail", "text": "x", "from": []}]
    for j in junk:
        assert g.validate(CODENAMES[0], j)[0]
        assert g.validate(CODENAMES[0], {"turn": 1, "intent": "x", "orders": [j]})[0], j
    assert g.validate(CODENAMES[0], {"turn": 1, "intent": "x", "orders": [{"type": "strike", "star": s} for s in g.stars if s != g.civs[CODENAMES[0]]["home"]][:2]})[0]
    print("rules checks passed")


def match(job):
    seed, styles = job
    g, _ = play(seed, styles)
    return styles, g.result["winner"], g.result["how"], g.turn - 1


if __name__ == "__main__":
    checks()
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 40
    mixed = [(s, p) for s in range(n) for p in itertools.permutations(["hunter", "expander", "turtle"])]
    mirror = [(f"m{s}", ("hunter",) * 3) for s in range(n * 6)]
    with ProcessPoolExecutor(max(1, min(6, (os.cpu_count() or 2) // 2))) as ex:
        done = list(ex.map(match, mixed + mirror, chunksize=8))
    a, b = done[:len(mixed)], done[len(mixed):]
    count = collections.Counter
    print("wins by strategy:", dict(count(st[CODENAMES.index(w)] if w else "judge" for st, w, _, _ in a)))
    print("wins by seat:", dict(count(w or "judge" for _, w, _, _ in a)))
    print("endings:", dict(count(h for _, _, h, _ in a)))
    ls = [t for *_, t in a]
    print("game length min/mean/max:", min(ls), round(sum(ls) / len(ls), 1), max(ls))
    print("mirror match (all hunters) wins by seat:", dict(count(w or "judge" for _, w, _, _ in b)))
