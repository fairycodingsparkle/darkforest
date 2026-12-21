"""Bot self-play report: python tests/balance.py [games per matchup]. Looks for dominant strategies and unfair seats."""
import collections, itertools, os, sys, time
from concurrent.futures import ProcessPoolExecutor
from darkforest.bots import Bot, STYLES
from darkforest.engine import CODENAMES, Game


def play(job):
    seed, styles, kw = job
    g = Game(seed, players=len(styles), **kw)
    bots = {n: Bot(s) for n, s in zip(CODENAMES, styles)}
    used = collections.Counter()
    while not g.result:
        subs = {}
        for n in g.living():
            subs[n] = bots[n].orders(g.view(n))
            errs, _ = g.validate(n, subs[n])
            assert not errs, (job, g.turn, n, errs, subs[n])
            used.update(o["type"] for o in subs[n]["orders"])
        g.resolve(subs)
        assert all(c["energy"] >= 0 for c in g.civs.values())
    kills = collections.Counter("hunters" if "unknown hunters" in e["by"] else "players" for h in g.history for e in h["events"] if e.get("kind") == "destroyed" and e["victim"])
    return styles, [CODENAMES.index(w) for w in g.result["winners"]], g.result["reason"], g.turn - 1, kills, used


if __name__ == "__main__":
    n, t0 = int(sys.argv[1]) if len(sys.argv) > 1 else 12, time.time()
    trio = [(f"b{i}{p}", p, {}) for i in range(n) for p in itertools.permutations(STYLES, 3)]
    mirror = [(f"m{i}{s}", (s,) * 3, {}) for i in range(n * 8) for s in STYLES]
    duel = [(f"d{i}{p}", p, {"max_turns": 36, "sweep_start": 18}) for i in range(n) for p in itertools.permutations(STYLES, 2)]
    grand = [(f"g{i}", tuple(STYLES)[i % 5:] + tuple(STYLES)[:i % 5], {"max_turns": 50, "sweep_start": 24}) for i in range(n * 5)]
    with ProcessPoolExecutor(max(1, min(8, (os.cpu_count() or 2) // 2))) as ex:
        groups = {}
        for label, jobs in dict(trio=trio, mirror=mirror, duel=duel, grand=grand).items():
            groups[label] = list(ex.map(play, jobs, chunksize=8))
    for label, rs in groups.items():
        won, seen, seat, how, kills = (collections.Counter() for _ in range(5))
        for styles, ws, why, turns, k, used in rs:
            seen.update(styles); how[why] += 1; kills.update(k)
            for w in ws:
                won[styles[w]] += 1 / len(ws); seat[CODENAMES[w]] += 1 / len(ws)
        size = len(rs[0][0])
        print(f"\n{label}: {len(rs)} games, fair share {100 / size:.0f}%, mean length {sum(r[3] for r in rs) / len(rs):.1f}")
        if label != "mirror":
            print("  win rate when present:", {s: f"{100 * won[s] / seen[s]:.0f}%" for s in STYLES})
        print("  wins by seat:", {s: round(c) for s, c in sorted(seat.items())}, "\n  endings:", dict(how), "| stars killed by:", dict(kills))
    print(f"\n{time.time() - t0:.0f}s")
