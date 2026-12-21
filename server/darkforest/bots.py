"""Scripted opponents. They read the same briefing a player does and nothing more."""
import math

STYLES = {
    "hunter": "Scouts early, arms, and strikes whatever it finds.",
    "expander": "Takes many stars, then turns its economy into weapons.",
    "turtle": "Few stars, heavy defense, low emissions.",
    "herald": "Locates rivals and broadcasts them to the hunters.",
    "shade": "Quiet scouting with probes, quiet killing with missiles.",
}
PLAN = {
    "hunter": [("weapons", 2), ("sensors", 2), ("industry", 1), ("weapons", 4), ("shields", 2), ("weapons", 5), ("sensors", 4), ("stealth", 2)],
    "expander": [("industry", 1), ("sensors", 1), ("shields", 1), ("weapons", 3), ("industry", 2), ("shields", 3), ("weapons", 5)],
    "turtle": [("industry", 1), ("shields", 2), ("stealth", 2), ("shields", 3), ("weapons", 3), ("stealth", 4), ("weapons", 5)],
    "herald": [("sensors", 2), ("shields", 2), ("industry", 1), ("stealth", 2), ("shields", 3), ("sensors", 4)],
    "shade": [("sensors", 1), ("weapons", 2), ("stealth", 2), ("drive", 1), ("weapons", 5), ("shields", 3)],
}
COLONIES = {"hunter": 7, "expander": 9, "turtle": 4, "herald": 5, "shade": 5}


class Bot:
    def __init__(self, style):
        self.style, self.sums, self.asked, self.shot = style, {}, {}, {}

    def orders(self, v):
        t, left, out, style = v["turn"], int(v["energy"]), [], self.style
        mine = [s for s in v["stars"] if s["status"] == "yours"]
        unknown = [s for s in v["stars"] if s["status"] == "unknown"]
        sub = lambda posture="normal": {"turn": t, "posture": posture, "intent": f"[{style} bot]", "orders": out}

        def buy(cost, **order):
            nonlocal left
            if cost > left:
                return False
            left -= cost
            out.append(order)
            return True

        for s in unknown:
            if "signal" in s:
                w = s["signal_sd"] ** -2
                a, b = self.sums.get(s["id"], (0, 0))
                self.sums[s["id"]] = (a + w * s["signal"], b + w)
        if not mine:
            return sub()

        def suspicion(s):
            a, b = self.sums.get(s["id"], (0, 0))
            return (a / b - 1) / math.sqrt(1 / b + {2: .4, 3: 1.4, 4: 3.2, 5: 9}[s["richness"]]) if b else 0

        if not v["capital"]:
            buy(25, type="relocate", star=max(mine, key=lambda s: s["richness"])["id"])
        if v["victory"] == "accord" and style in ("turtle", "expander"):
            for r in v["rivals"]:
                if not r["extinct"] and not r["you_offer_accord"]:
                    buy(0, type="accord", partner=r["name"])
        flying = {(f["kind"], f["star"]) for f in v["in_flight"]}
        landing = {s for k, s in flying if k == "colonize"}
        foes = [s for s in unknown if s["dossier"] and s["dossier"]["owner"]]
        friends = {r["name"] for r in v["rivals"] if r.get("offers_accord") and r.get("you_offer_accord")}
        foes = [s for s in foes if s["dossier"]["owner"] not in friends]
        hit = [e for e in v["events"] if e["kind"] == "struck"]
        small = [e for e in v["events"] if e["kind"] == "track" and e["size"] == "small"]
        cap = next((s for s in mine if s["capital"]), None)
        if cap and cap["fort"] < 2 and (hit or small or (style == "turtle" and t > 8) or t > v["sweep_start"] - 3):
            buy(12, type="fortify", star=cap["id"])

        for s in mine:
            if s["decoy_until"] and s["decoy_until"] > t:
                buy(4, type="scrub", star=s["id"])
        power = 1 + v["tech"]["weapons"]
        for s in sorted(foes, key=lambda s: (not s["dossier"]["capital"], s["dossier"]["defense"])):
            need, sid = s["dossier"]["defense"], s["id"]
            if t - self.shot.get(sid, -99) < 7:
                continue
            if style == "herald":
                if t >= 6 and buy(35, type="broadcast", star=sid):
                    self.shot[sid] = t + 3
                break
            kind, cost = ("missile", 18) if style == "shade" else ("strike", 25)
            salvo = max(1, need + 1 - power + (style == "shade" and t - s["dossier"]["as_of_turn"] > 6))
            if salvo <= 3 and salvo * cost <= left:
                for _ in range(salvo):
                    buy(cost, type=kind, star=sid)
                self.shot[sid] = t

        free = [s for s in unknown if "ship_turns" in s and s["id"] not in landing and not (s["dossier"] and s["dossier"]["owner"]) and suspicion(s) < 1.6]
        ships = 0
        while free and ships < 2 and len(mine) - 1 + len(landing) + ships < COLONIES[style] and t < v["max_turns"] - 8:
            best = max(free, key=lambda s: s["richness"] / (s["ship_turns"] + 2) - 0.02 * s["distance"])
            if not buy(v["next_colony_cost"] + 2 * ships, type="colonize", star=best["id"]):
                break
            free.remove(best)
            ships += 1
        if t > 4 or style in ("hunter", "herald", "shade"):
            for s in sorted(unknown, key=suspicion, reverse=True)[:2]:
                old = s["dossier"] and t - s["dossier"]["as_of_turn"] < 8
                if suspicion(s) > 1.2 and not old and t - self.asked.get(s["id"], -99) > 7 and style != "turtle":
                    quiet = style in ("shade", "herald") and s.get("ship_turns", 9) <= 4
                    if buy(6 if quiet else 8, type="probe" if quiet else "scan", star=s["id"]):
                        self.asked[s["id"]] = t
        reserve = 25 if foes and power >= 3 and style != "turtle" else 0
        funded = set()
        for f, top in PLAN[style]:
            if v["tech"][f] < top and f not in funded:
                funded.add(f)
                e = min(left - reserve, max(1, v["next_level_cost"][f] - v["research_progress"][f]))
                if e >= 1:
                    buy(e, type="research", field=f, energy=int(e))
                    if left - reserve > 10:
                        continue
                break
        if v["sweep_start"] - 2 <= t and t % 6 == 0 and unknown:
            buy(12, type="decoy", star=(foes or sorted(unknown, key=lambda s: -s.get("distance", 0)))[0]["id"])
        # The sweep judges the turn before it strikes.
        judged = t >= v["sweep_start"] - 2
        return sub("dark" if judged and (style in ("turtle", "shade") or t % 3 == 0) else "normal")
