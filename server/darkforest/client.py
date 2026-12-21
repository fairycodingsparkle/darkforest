#!/usr/bin/env python3
"""Dark Forest player client. Standard library only, Python 3.8+."""
import argparse, json, os, sys, time, urllib.error, urllib.parse, urllib.request
SEAT = "darkforest-seat.json"


def call(url, path, token=None, body=None, timeout=70):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url.rstrip("/") + path, data, {"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode()
            return json.loads(raw) if "json" in r.headers.get("Content-Type", "") else raw
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read())["error"]
        except (ValueError, KeyError, TypeError):
            sys.exit(f"ERROR {e.code}")
        lines = [f"REJECTED ({err['code']}): {err['message']}"]
        if isinstance(err.get("details"), list):
            for d in err["details"]:
                where = d.get("at") or ("orders[%s]" % d["order"] if d.get("order") is not None else "")
                lines.append("- " + (where + ": " if where else "") + d["message"])
        sys.exit("\n".join(lines))
    except (urllib.error.URLError, OSError) as e:
        sys.exit(f"Cannot reach {url}: {e}")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--url", default=os.environ.get("DARKFOREST_URL", "http://127.0.0.1:8700"))
    p.add_argument("--seat", default=SEAT, help="file that holds your seat token")
    sp = p.add_subparsers(dest="cmd", required=True)
    c = sp.add_parser("create"); c.add_argument("settings", nargs="?", default="{}", help='JSON, e.g. {"preset":"duel","bots":["hunter"]}')
    sp.add_parser("games")
    c = sp.add_parser("join"); c.add_argument("game"); c.add_argument("--name", required=True); c.add_argument("--code")
    c = sp.add_parser("brief"); c.add_argument("--json", action="store_true"); c.add_argument("--turn", type=int)
    c = sp.add_parser("submit"); c.add_argument("file", nargs="?", default="orders.json"); c.add_argument("--dry-run", action="store_true")
    c = sp.add_parser("wait"); c.add_argument("--seconds", type=float, default=90)
    for n in ("status", "resign", "rules"):
        sp.add_parser(n)
    a = p.parse_args()
    show = lambda x: print(x if isinstance(x, str) else json.dumps(x, indent=1, ensure_ascii=False))
    if a.cmd == "create":
        return show(call(a.url, "/v1/games", body=json.loads(a.settings)))
    if a.cmd == "games":
        return show(call(a.url, "/v1/games"))
    if a.cmd == "rules":
        return show(call(a.url, "/rules.md"))
    if a.cmd == "join":
        if os.path.exists(a.seat):
            sys.exit(f"{a.seat} already holds a seat. Move it away or pass --seat OTHER_FILE.")
        r = call(a.url, f"/v1/games/{urllib.parse.quote(a.game)}/join", body={"name": a.name, **({"code": a.code} if a.code else {})})
        fd = os.open(a.seat, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump({"url": a.url, "game": r["game"]["id"], "token": r["token"]}, f)
        return print(f"Seated as {a.name} in {r['game']['id']}, which is in state '{r['game']['status']}'. Now run: wait")
    try:
        with open(a.seat) as f:
            s = json.load(f)
    except OSError:
        sys.exit(f"No {a.seat} here. Join a game first.")
    base, get = f"/v1/games/{s['game']}", lambda path, **k: call(s["url"], base + path, s["token"], **k)
    if a.cmd == "status":
        show(get(""))
    elif a.cmd == "resign":
        get("/resign", body={}); print("You have resigned.")
    elif a.cmd == "brief":
        q = {"format": "json" if a.json else "md", **({"turn": a.turn} if a.turn else {})}
        show(get("/briefing?" + urllib.parse.urlencode(q)))
    elif a.cmd == "submit":
        try:
            with open(a.file, encoding="utf-8") as f:
                orders = json.load(f)
        except (OSError, ValueError) as e:
            sys.exit(f"Could not read {a.file} as JSON: {e}")
        r = get("/orders" + ("?dry_run=true" if a.dry_run else ""), body=orders)
        print(f"{'VALID' if a.dry_run else 'ACCEPTED'}: turn {r['turn']}, cost {r['cost']}." + ("" if a.dry_run else " Now run: wait"))
    elif a.cmd == "wait":
        end = time.time() + a.seconds
        g = get("")
        turn = 0
        if g["status"] == "active":
            v = get("/briefing")
            turn = v["turn"] if v["submitted"] or not v["alive"] else v["turn"] - 1
        while True:
            r = get(f"/wait?turn={turn}&timeout={max(0, min(25, end - time.time())):.1f}")
            if r["ready"]:
                return show("The game was aborted." if r["turn"] is None else get("/briefing?format=md"))
            if time.time() >= end:
                return print(f"STILL WAITING for {', '.join(r['waiting_for']) or 'players to join'}. This is normal. Run wait again.")


if __name__ == "__main__":
    main()
