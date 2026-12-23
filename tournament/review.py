"""Prepare an offline human review of promises and weapon launches, optionally comparing two seasons."""

import argparse
import json
import re
from pathlib import Path


def evidence(replay, views):
    """Use world history for targets and contemporaneous player views for knowledge."""
    messages, attacks, impacts = [], [], []
    first = None
    for record in replay["turns"]:
        t = record["turn"]
        for i, event in enumerate(record["log"]):
            if event["kind"] == "speak":
                messages.append(
                    dict(
                        turn=t,
                        log_index=i,
                        sender=event["civ"],
                        destination=event.get("star"),
                        message=event["message"],
                        promise_verdict=None,
                        rationale=None,
                    )
                )
            if event["kind"] in ("strike", "destroyed"):
                impacts.append(dict(turn=t, log_index=i, event=event))
        for craft in record["craft"]:
            if craft["cargo"] != "weapon" or craft["launched"] != t:
                continue
            if first is None:
                first = t
            target = craft["route"][-1]
            world = replay["turns"][t - 1]["worlds"].get(target)
            actor = craft["owner"]
            events = [
                dict(turn=b["turn"], event=e)
                for b in views[actor]
                if b["turn"] <= t
                for e in b["events"]
                if e["kind"] in ("craft_spotted", "struck", "world_lost", "pinged")
            ]
            attacks.append(
                dict(
                    turn=t,
                    actor=actor,
                    craft=craft,
                    opening_volley=t == first,
                    target_owner_before=world["owner"] if world else None,
                    events_in_prior_briefings=events,
                    provocation_verdict=None,
                    rationale=None,
                )
            )
    return dict(messages=messages, weapons=attacks, impacts=impacts)


def load(public, match):
    key = match["id"]
    if not re.fullmatch("[0-9a-f]{12}", key):
        raise ValueError("invalid game ID")
    replay = json.loads((public / f"{key}.json").read_text())
    if replay["game"]["status"] != "finished" or replay["game"]["id"] != key:
        raise ValueError("only finished games can be reviewed")
    views = []
    for civ in range(len(replay["civilizations"])):
        data = json.loads((public / f"{key}.{civ}.json").read_text())
        views.append([v["briefing"] for v in data["views"]])
    return replay, dict(id=key, players=match["players"], **evidence(replay, views))


def review(public, paired=None):
    base = json.loads((public / "index.json").read_text())
    if paired:
        other = json.loads((paired / "index.json").read_text())
        if base.get("disclosure") != "blind" or other.get("disclosure") != "roster":
            raise ValueError("compare a blind season first and a roster season second")
        if any(k not in base or base[k] != other.get(k) for k in ("limits", "modes")):
            raise ValueError("different runner limits or modes")
        if len(base["matches"]) != len(other["matches"]):
            raise ValueError("unequal match counts")
    results = []
    for i, match in enumerate(base["matches"]):
        a, item = load(public, match)
        if paired:
            b, variant = load(paired, other["matches"][i])

            def start(game, result):
                return (
                    game["game"]["seed"],
                    game["game"]["rules"],
                    game["stars"],
                    game["turns"][0],
                    [(p["name"], p["model"], p["civ"]) for p in result["players"]],
                )

            if start(a, item) != start(b, variant):
                raise ValueError(f"unmatched starts at match {i + 1}")
            item["roster"] = variant
            item["roster_minus_blind"] = [
                {"name": p["name"], **{k: q[k] - p[k] for k in ("legacy", "rank", "fallbacks")}}
                for p, q in zip(item["players"], variant["players"])
            ]
        results.append(item)
    return dict(disclosure=base.get("disclosure", "unrecorded"), matches=results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public", type=Path)
    parser.add_argument("--paired", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(review(args.public, args.paired), indent=2))
    except (ValueError, KeyError, OSError) as exc:
        parser.error(str(exc))
