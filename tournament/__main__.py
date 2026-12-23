"""Run or resume a private Dark Forest season."""

import argparse
import hashlib
import json
import math
import os
import re
import time
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit

from .agents import (
    NETWORK_ERRORS,
    candidates,
    chat,
    choice_prompt,
    choose,
    plans,
    prompt,
    request,
    scripted,
    submission,
)
from .report import leaderboard, observations, summary, write

DEFAULTS = dict(calls=100, attempts=2, timeout=60, memory_chars=1000, input_bytes=32000, max_tokens=600)


def check_url(url):
    u = urlsplit(url)
    local = u.hostname in ("localhost", "127.0.0.1", "::1")
    if (
        not u.hostname
        or u.username is not None
        or u.query
        or u.fragment
        or (u.scheme != "https" and not (local and u.scheme == "http"))
    ):
        raise ValueError("use HTTPS or loopback HTTP without credentials, query or fragment")
    return local


def validate(config):
    if set(config) - {"name", "seeds", "rotations", "stars", "rules", "limits", "players", "disclosure"}:
        raise ValueError("unknown season setting")
    if config.get("disclosure", "blind") not in ("blind", "roster"):
        raise ValueError("disclosure must be blind or roster")
    players = config["players"]
    if len(players) < 2 or len({p["name"].lower() for p in players}) != len(players):
        raise ValueError("provide at least two players with distinct names")
    for p in players:
        if (
            not 1 <= len(p["name"]) <= 40
            or " ".join(p["name"].split()) != p["name"]
            or not p["name"].isprintable()
        ):
            raise ValueError("invalid seat name")
        if "script" in p:
            if set(p) != {"name", "script"} or p["script"] not in ("builder", "archivist"):
                raise ValueError("unknown script or script setting")
        else:
            if not p.get("model") or set(p) - {
                "name",
                "model",
                "base_url",
                "key_env",
                "json_mode",
                "usd_per_million",
                "mode",
            }:
                raise ValueError("expected model and base_url, optionally key_env")
            if p.get("mode", "orders") not in ("choices", "plans", "orders"):
                raise ValueError("mode must be orders, choices or plans")
            if "usd_per_million" in p:
                rates = p["usd_per_million"]
                if set(rates) != {"prompt", "completion"} or any(
                    type(rate) not in (int, float) or not 0 <= rate < math.inf for rate in rates.values()
                ):
                    raise ValueError("supply nonnegative prompt and completion rates")
            local = check_url(p["base_url"])
            if not local and not p.get("key_env"):
                raise ValueError("hosted models need a key_env")
            if "key_env" in p and not os.environ.get(p["key_env"]):
                raise ValueError("missing environment variable " + p["key_env"])
    if (
        not isinstance(config["seeds"], list)
        or not config["seeds"]
        or not all(isinstance(s, str) and 1 <= len(s.encode()) <= 100 for s in config["seeds"])
    ):
        raise ValueError("provide a list of seeds of 1–100 bytes each")
    if not 1 <= len(config["name"]) <= 45:
        raise ValueError("season name must be 1–45 characters")
    rotations = config.get("rotations", len(players))
    if type(rotations) is not int or not 1 <= rotations <= len(players):
        raise ValueError("rotations must be between 1 and the number of players")
    limits = DEFAULTS | config.get("limits", {})
    if limits.keys() != DEFAULTS.keys() or any(type(v) is not int or v <= 0 for v in limits.values()):
        raise ValueError("limits must be known positive integers")
    return limits


def disclose(config, player, briefing):
    if config.get("disclosure") != "roster":
        return briefing
    # List in stable name order, independent of position or match rotation.
    others = sorted(config["players"], key=lambda p: p["name"])
    opponents = [
        dict(name=p["name"], model=p.get("model", p.get("script")))
        for p in others
        if p["name"] != player["name"]
    ]
    return briefing | {"opponents": opponents}


def schedule(config):
    players = config["players"]
    for seed in config["seeds"]:
        for i in range(config.get("rotations", len(players))):
            yield seed, players[i:] + players[:i]


def game_request(url, token=None, body=None):
    # Never replay a create or join if the response is lost.
    for attempt in range(3):
        try:
            return request(url, token, body)
        except NETWORK_ERRORS as e:
            if body is not None or attempt == 2 or isinstance(e, HTTPError) and e.code < 500:
                raise
            time.sleep(2**attempt)


def menu(url, token, briefing, *, bundles=False):
    options, moves = [], []
    choices = plans(briefing, game_request(url + "/advice", token)) if bundles else candidates(briefing)
    for intent, orders in choices:
        move = dict(turn=briefing["turn"], orders=orders, intent=intent)
        try:
            quote = game_request(url + "/orders?dry_run=true", token, move)
        except HTTPError as exc:
            if exc.code == 422:
                continue
            raise
        options.append(
            dict(
                choice=len(moves),
                action=intent,
                cost=quote["energy_spent"],
                arrivals=[q["arrives"] for q in quote["quotes"] if "arrives" in q],
            )
        )
        moves.append(move)
    return options, moves


def decide(url, player, seat, briefing, rules, limits, save):
    turn = briefing["turn"]
    if seat.get("turn") == turn and seat.get("pending"):
        return seat["pending"]
    if seat.get("turn") != turn:
        seat.update(turn=turn, attempts=0, pending=None)
    stats = seat["stats"]
    for key in ("metered_calls", "prompt_tokens", "completion_tokens"):
        stats.setdefault(key, 0)
    error = ""
    bundles = player.get("mode") == "plans"
    choices = bundles or player.get("mode") == "choices"
    if choices and stats["calls"] < limits["calls"]:
        options, moves = menu(url, seat["token"], briefing, bundles=bundles)
    while seat["attempts"] < limits["attempts"]:
        seat["attempts"] += 1
        if "script" in player:
            answer = scripted(player["script"], briefing, rules)
        else:
            if stats["calls"] >= limits["calls"]:
                error = "call budget exhausted"
                break
            if choices:
                messages = choice_prompt(briefing, options, seat["memory"], error, limits, bundles=bundles)
            else:
                messages = prompt(briefing, rules, seat["memory"], error, limits)
            if not messages:
                error = "input too large"
                break
            stats["calls"] += 1
            save()
            try:
                answer = chat(player, messages, limits, stats)
            except NETWORK_ERRORS as exc:
                stats["errors"] += 1
                error = "model unavailable"
                if isinstance(exc, HTTPError):
                    error = f"model HTTP {exc.code}"
                    if exc.code in (400, 401, 403, 404):
                        break
                if seat["attempts"] < limits["attempts"]:
                    time.sleep(min(4, 2 ** (seat["attempts"] - 1)))
                continue
            except (ValueError, TypeError, KeyError, IndexError, RecursionError):
                stats["errors"] += 1
                error = "Return only valid JSON."
                continue
        try:
            if choices:
                answer = choose(answer, moves)
            move = submission(answer, turn)
        except (ValueError, RecursionError):
            stats["errors"] += 1
            error = (
                "Use a listed integer choice and a short memory string."
                if choices
                else "Return JSON with orders array, nonempty intent and string memory."
            )
            continue
        try:
            if not choices:
                game_request(url + "/orders?dry_run=true", seat["token"], move)
        except HTTPError as exc:
            if exc.code not in (400, 413, 422):
                raise
            stats["rejections"] += 1
            error = "Revise your last move. " + exc.read(1000).decode(errors="replace")
            continue
        seat["memory"] = answer.get("memory", seat["memory"])[: limits["memory_chars"]]
        seat["pending"] = move
        save()
        return move
    stats["fallbacks"] += 1
    reason = "invalid orders" if error.startswith("Revise") else error or "attempts exhausted"
    print(f"{player['name']} turn {turn} holding energy ({reason})", flush=True)
    move = dict(turn=turn, orders=[], intent="Conserve energy while awaiting a valid decision.")
    seat["pending"] = move
    save()
    return move


def play(config, server, out):
    check_url(server)
    limits = validate(config)
    out.mkdir(parents=True, exist_ok=True, mode=0o700)
    public = out / "public"
    public.mkdir(exist_ok=True)
    path = out / "state.json"
    signature = hashlib.sha256(json.dumps([config, server], sort_keys=True).encode()).hexdigest()
    state = json.loads(path.read_text()) if path.exists() else dict(signature=signature, matches=[])
    if state["signature"] != signature:
        raise ValueError("different configuration or server, choose a fresh output directory")

    def save():
        write(path, state)

    for n, (seed, players) in enumerate(schedule(config), 1):
        if n <= len(state["matches"]):
            continue
        if "active" not in state:
            settings = dict(
                name=f"{config['name']} {n}",
                agents=len(players),
                stars=config.get("stars", max(288, 14 * len(players))),
                rules=config.get("rules", {}),
                seed=seed,
                private=True,
                scripted=0,
                pace="ready",
                live_spectators=False,
            )
            game = game_request(server + "/v1/games", body=settings)
            state["active"] = dict(
                id=game["game"]["id"], host=game["host_token"], code=game["join_code"], seats={}
            )
            save()
        active = state["active"]
        if not re.fullmatch(r"[A-Za-z0-9_-]+", active["id"]):
            raise ValueError("invalid game ID")
        url = server + "/v1/games/" + active["id"]
        seats = active["seats"]
        for p in players:
            if p["name"] in seats:
                continue
            joined = game_request(url + "/join", body=dict(name=p["name"], code=active["code"]))
            seats[p["name"]] = dict(
                token=joined["token"],
                memory="",
                model=p.get("model", p.get("script")),
                stats=dict(
                    calls=0,
                    errors=0,
                    rejections=0,
                    fallbacks=0,
                    metered_calls=0,
                    prompt_tokens=0,
                    completion_tokens=0,
                ),
            )
            save()
        while True:
            host = game_request(url + "/host", active["host"])
            game = host["game"]
            if game["status"] == "finished":
                break
            if game["status"] != "active":
                raise ValueError(f"unexpected match status {game['status']}")
            if not host["waiting_for"]:
                time.sleep(0.05)
                continue
            for p in players:
                if p["name"] not in host["waiting_for"]:
                    continue
                seat = seats[p["name"]]
                briefing = game_request(url + "/briefing", seat["token"])["briefing"]
                briefing = disclose(config, p, briefing)
                move = decide(url, p, seat, briefing, game["rules"], limits, save)
                game_request(url + "/orders", seat["token"], move)
        replay = game_request(url + "/replay")
        for p in players:
            stats = seats[p["name"]]["stats"]
            rates = p.get("usd_per_million")
            if rates and stats["calls"] == stats["metered_calls"]:
                stats["estimated_usd"] = (
                    sum(stats[k + "_tokens"] * rates[k] for k in ("prompt", "completion")) / 1_000_000
                )
        result = summary(replay, seats)
        if result["id"] != active["id"]:
            raise ValueError("replay ID mismatch")
        write(public / result["replay"], replay)
        for civ in range(len(players)):
            views = game_request(url + f"/civilizations/{civ}/views?limit=1001")
            result["players"][civ].update(observations(replay, civ, views["views"]))
            write(public / f"{result['id']}.{civ}.json", views)
        state["matches"].append(result)
        del state["active"]
        save()
        print(f"{result['name']} won by {result['winner']} in {result['turns']} turns", flush=True)
        publish(public, config, state)
    return publish(public, config, state)


def publish(public, config, state):
    board = leaderboard(state["matches"])
    modes = {p["name"]: p.get("mode", "script" if "script" in p else "orders") for p in config["players"]}
    write(
        public / "index.json",
        dict(
            name=config["name"],
            matches=state["matches"],
            leaderboard=board,
            disclosure=config.get("disclosure", "blind"),
            modes=modes,
            limits=DEFAULTS | config.get("limits", {}),
        ),
    )
    return board


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("--server", default="http://127.0.0.1:8700")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--disclosure", choices=["blind", "roster"], help="override opponent visibility")
    args = parser.parse_args()
    try:
        config = json.loads(args.config.read_text())
        if args.disclosure:
            config["disclosure"] = args.disclosure
        board = play(config, args.server.rstrip("/"), args.out)
    except (OSError, HTTPException, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    for row in board:
        print(
            f"{row['name']}  {row['wins']}/{row['games']} wins  "
            f"mean legacy {row['mean_legacy']:.2f}  fallbacks {row['fallbacks']}"
        )


if __name__ == "__main__":
    main()
