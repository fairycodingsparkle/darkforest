#!/usr/bin/env python3
"""Player console. Commands: brief | submit [orders.json] | wait [seconds] | status"""
import json, os, sys, time, uuid
HERE = os.path.dirname(os.path.abspath(__file__))
P = lambda n: os.path.join(HERE, n)


def load(name):
    for _ in range(20):
        try:
            with open(P(name), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            time.sleep(0.1)
    return None


def brief():
    with open(P("briefing.md"), encoding="utf-8") as f:
        print(f.read())


def submit(path):
    try:
        with open(path, encoding="utf-8") as f:
            orders = json.load(f)
    except (OSError, ValueError) as e:
        sys.exit(f"REJECTED: could not read {path} as JSON: {e}")
    rid = uuid.uuid4().hex
    with open(P("outbox.tmp"), "w", encoding="utf-8") as f:
        json.dump({"id": rid, "orders": orders}, f)
    os.replace(P("outbox.tmp"), P("outbox.json"))
    end = time.time() + 15
    while time.time() < end:
        r = load("receipt.json") if os.path.exists(P("receipt.json")) else None
        if r and r.get("id") == rid:
            print(r["message"])
            sys.exit(0 if r["ok"] else 1)
        time.sleep(0.2)
    try:
        os.remove(P("outbox.json"))
    except OSError:
        pass
    sys.exit("NO RECEIPT: the referee is not responding. Ask your human to check that referee.py is running, then submit again.")


def wait(seconds):
    end = time.time() + seconds
    while True:
        s = load("status.json") or {}
        if s.get("state") != "submitted":
            return brief()
        if time.time() >= end:
            print(f"STILL WAITING on rivals for turn {s.get('turn')}. This is normal. Run `python3 df.py wait` again.")
            return
        time.sleep(0.5)


if __name__ == "__main__":
    a = sys.argv[1:] or ["brief"]
    if a[0] == "brief":
        brief()
    elif a[0] == "submit":
        submit(a[1] if len(a) > 1 else P("orders.json"))
    elif a[0] == "wait":
        wait(float(a[1]) if len(a) > 1 else 90)
    elif a[0] == "status":
        print(json.dumps(load("status.json")))
    else:
        sys.exit(__doc__)
