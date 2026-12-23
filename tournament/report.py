"""Summaries derived solely from finished replays and per-seat counters."""

import argparse
import json
import os
import re
import tempfile
from collections import Counter
from pathlib import Path
from statistics import mean


def write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w") as f:
        json.dump(data, f, allow_nan=False)
    os.replace(f.name, path)


def summary(replay, seats):
    game = replay["game"]
    if game["status"] != "finished":
        raise ValueError("only finished games may be exported")
    result = game["outcome"]
    players = []
    for i, player in enumerate(replay["civilizations"]):
        name = player["name"]
        seat = seats[name]
        orders = [o for t in replay["turns"] for o in t["civs"][i]["orders"]]
        players.append(
            dict(
                name=name,
                model=seat["model"],
                civ=i,
                rank=result["ranking"].index(i) + 1,
                legacy=result["legacy"][i],
                qualified=result["qualified"][i],
                orders=Counter(o["do"] for o in orders),
                launches=Counter(o["cargo"] for o in orders if o["do"] == "launch"),
                agreements=sum(o.get("terms", False) for o in orders if o["do"] == "speak"),
                peak_worlds=max(t["civs"][i]["worlds"] for t in replay["turns"]),
                **seat["stats"],
            )
        )
    return dict(
        id=game["id"],
        name=game["name"],
        seed=game["seed"],
        replay=game["id"] + ".json",
        winner=players[result["winner"]]["name"],
        turns=result["last_turn"],
        ending=result["ending"],
        players=players,
    )


def leaderboard(matches):
    groups = {}
    for match in matches:
        for player in match["players"]:
            groups.setdefault(player["name"], []).append(player)
    board = []
    for name, results in groups.items():
        board.append(
            dict(
                name=name,
                model=results[0]["model"],
                games=len(results),
                wins=sum(p["rank"] == 1 for p in results),
                qualified=sum(p["qualified"] for p in results),
                mean_rank=mean(p["rank"] for p in results),
                mean_legacy=mean(p["legacy"] for p in results),
                fallbacks=sum(p["fallbacks"] for p in results),
            )
        )
    return sorted(board, key=lambda r: (-r["wins"], r["mean_rank"], -r["mean_legacy"], r["name"]))


def observations(replay, civ, views):
    """Compare seat-visible evidence with ground truth at decision time."""
    first_contact = None
    likely = correct = 0
    for view in views:
        b = view["briefing"]
        t = b["turn"]
        if not b["alive"] or t > replay["game"]["outcome"]["last_turn"]:
            continue
        before = replay["turns"][t - 1]
        for star in b["nearby"]:
            if star["guess"] == "likely":
                likely += 1
                world = before["worlds"].get(star["star"])
                correct += int(world is not None and world["owner"] != civ)
        if first_contact is None:
            evidence = [
                e["kind"]
                for e in b["events"]
                if e["kind"] in {"contact", "message", "struck", "world_lost", "pinged", "craft_spotted"}
            ]
            if evidence:
                orders = replay["turns"][t]["civs"][civ]["orders"]
                first_contact = dict(turn=t, evidence=evidence, actions=[o["do"] for o in orders])
    return dict(
        first_contact=first_contact,
        likely_readings=likely,
        occupied_readings=correct,
        likely_precision=correct / likely if likely else None,
    )


def refresh(public):
    """Recompute behavioral metrics from a completed offline archive."""
    index = json.loads((public / "index.json").read_text())
    for match in index["matches"]:
        game_id = match["id"]
        if not re.fullmatch(r"[A-Za-z0-9_-]+", game_id):
            raise ValueError("invalid game ID")
        replay = json.loads((public / f"{game_id}.json").read_text())
        if replay["game"]["status"] != "finished" or replay["game"]["id"] != game_id:
            raise ValueError("missing finished replay")
        for civ, player in enumerate(match["players"]):
            views = json.loads((public / f"{game_id}.{civ}.json").read_text())
            player.update(observations(replay, civ, views["views"]))
    index["leaderboard"] = leaderboard(index["matches"])
    write(public / "index.json", index)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=refresh.__doc__)
    parser.add_argument("public", type=Path)
    refresh(parser.parse_args().public)
