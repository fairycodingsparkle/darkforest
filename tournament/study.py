"""Run alternating blind and roster trials or summarize completed pairs offline."""
import argparse
from collections import Counter
from http.client import HTTPException
import json
from pathlib import Path
from statistics import mean

from .__main__ import play, validate
from .report import write
from .review import review


def schedule(config):
    seeds = config["seeds"]
    if len(set(seeds)) != len(seeds):
        raise ValueError("use a distinct seed for every pair")
    seats = len(config["players"])
    if config.get("rotations", seats) != seats:
        raise ValueError("use one rotation per player for a paired study")
    for i, seed in enumerate(seeds, start=1):
        order = ["blind", "roster"] if i % 2 else ["roster", "blind"]
        for arm in order:
            yield i, arm, config | {"seeds": [seed], "disclosure": arm}


def run(config, server, folder):
    validate(config)
    for i, arm, trial in schedule(config):
        print(f"Map {i} · {arm}", flush=True)
        play(trial, server, folder / f"{i}-{arm}")
    return summarize(folder, len(config["seeds"]))


def describe(rows):
    def total(key):
        return sum(r[key] for r in rows)

    likely = total("likely_readings")
    return dict(
        games=len(rows),
        wins=sum(r["rank"] == 1 for r in rows),
        qualified=total("qualified"),
        mean_legacy=round(mean(r["legacy"] for r in rows), 4),
        mean_rank=round(total("rank") / len(rows), 4),
        calls=total("calls"),
        fallbacks=total("fallbacks"),
        errors=total("errors"),
        rejections=total("rejections"),
        games_with_contact=sum(r["first_contact"] is not None for r in rows),
        messages=sum(r["orders"].get("speak", 0) for r in rows),
        weapons=sum(r["launches"].get("weapon", 0) for r in rows),
        likely_readings=likely,
        occupied_readings=total("occupied_readings"),
        likely_precision=round(total("occupied_readings") / likely, 4) if likely else None,
    )


def summarize(folder, count):
    if count < 1:
        raise ValueError("at least one map is required")
    roster = settings = None
    rows = {"blind": [], "roster": []}
    seeds = set()
    maps = []
    for i in range(1, count + 1):
        blind = folder / f"{i}-blind/public"
        paired = folder / f"{i}-roster/public"
        pairs = review(blind, paired)["matches"]
        index = json.loads((blind / "index.json").read_text())
        if not pairs:
            raise ValueError(f"map {i} has no games")
        first = pairs[0]
        names = sorted((r["name"], r["model"]) for r in first["players"])
        if len(pairs) != len(names) or len({name for name, _ in names}) != len(names):
            raise ValueError(f"map {i} needs a full rotation")
        if roster is None:
            roster = names
        if roster != names:
            raise ValueError("different players or models across maps")
        openings = []
        for game in pairs:
            replay = json.loads((blind / (game["id"] + ".json")).read_text())
            spec = (replay["game"]["rules"], len(replay["stars"]), index["limits"], index["modes"])
            if settings is None:
                settings = spec
            if settings != spec:
                raise ValueError("different settings across maps")
            if sorted((p["name"], p["model"]) for p in game["players"]) != names:
                raise ValueError("inconsistent entrants across rotations")
            openings.append((replay["game"]["seed"], replay["stars"], replay["turns"][0]))
            rows["blind"].extend(game["players"])
            rows["roster"].extend(game["roster"]["players"])
        seed = openings[0][0]
        if any(x != openings[0] for x in openings) or seed in seeds:
            raise ValueError("use identical openings within a map and unique seeds across maps")
        seeds.add(seed)
        differences = {}
        for name, _ in names:
            positions = [p["civ"] for game in pairs for p in game["players"] if p["name"] == name]
            if sorted(positions) != list(range(len(names))):
                raise ValueError("an entrant did not occupy each seat exactly once")
            deltas = [p["legacy"] for game in pairs for p in game["roster_minus_blind"] if p["name"] == name]
            differences[name] = round(mean(deltas), 4)
        maps.append(dict(seed=seed, roster_minus_blind=differences))
    results = []
    for name, model in roster:
        arms = {arm: describe([r for r in games if r["name"] == name]) for arm, games in rows.items()}
        differences = [m["roster_minus_blind"][name] for m in maps]
        signs = Counter("higher" if d > 0 else "lower" if d < 0 else "equal" for d in differences)
        results.append(dict(name=name, model=model, **arms, legacy_change=round(mean(differences), 4),
                            maps={k: signs[k] for k in ("higher", "lower", "equal")}))
    return dict(maps=maps, players=results)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--run", type=Path, help="run both arms using this config (may call paid providers)")
    mode.add_argument("--report", type=int, help="offline only, summarize this many complete map pairs")
    parser.add_argument("--server", default="http://127.0.0.1:8700")
    args = parser.parse_args()
    try:
        if args.run:
            report = run(json.loads(args.run.read_text()), args.server.rstrip("/"), args.folder)
        else:
            report = summarize(args.folder, args.report)
        write(args.folder / "study.json", report)
        for row in report["players"]:
            print(row["name"], "mean legacy change", row["legacy_change"], row["maps"])
    except (OSError, HTTPException, KeyError, TypeError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
