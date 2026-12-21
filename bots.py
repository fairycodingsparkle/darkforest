"""Scripted players. They see only what a real player sees, and exist for demos, tests and empty seats."""
import math


class Bot:
    def __init__(self, style):
        self.style, self.sum, self.known, self.last = style, {}, {}, {}

    def orders(self, v):
        t, left, out = v["turn"], v["energy"], []
        stars = {s["id"]: s for s in v["stars"]}
        mine = [s for s in v["stars"] if s["status"] == "yours"]
        unk = [s for s in v["stars"] if s["status"] == "unknown"]

        def buy(cost, order):
            nonlocal left
            if cost <= left:
                left -= cost
                out.append(order)
                return True
            return False

        for e in v["events"]:
            if e["kind"] in ("scan_result", "contact") and e.get("star"):
                if e["kind"] == "contact" or e.get("owner"):
                    self.known[e["star"]] = e.get("defense") or 0
                else:
                    self.known.pop(e["star"], None)
                    self.sum.pop(e["star"], None)
        for s in unk:
            if "signal" in s:
                w = 1 / s["signal_sd"] ** 2
                a, b = self.sum.get(s["id"], (0, 0))
                self.sum[s["id"]] = (a + w * s["signal"], b + w)

        def suspicion(s):
            a, b = self.sum.get(s["id"], (0, 0))
            return (a / b - 1) * math.sqrt(b) if b else 0

        def research(field, cap):
            if v["tech"][field] < cap and left >= 1:
                need = v["next_level_cost"][field] - v["research_progress"][field]
                buy(int(min(left, max(1, need))), {"type": "research", "field": field, "energy": int(min(left, max(1, need)))})

        style, flying = self.style, {f["to"] for f in v["in_flight"]}
        if mine:
            known = [k for k in self.known if stars[k]["status"] == "unknown"]
            for k in sorted(known, key=lambda k: self.known[k]):
                if style != "turtle" and 1 + v["tech"]["weapons"] > self.known[k] and k not in flying:
                    if buy(30, {"type": "strike", "star": k}):
                        self.known.pop(k)
            limit = {"expander": 8, "hunter": 4, "turtle": 2}[style]
            targets = [s for s in unk if "ship_turns" in s and s["id"] not in flying and suspicion(s) < 2]
            if len(mine) + len(flying) < limit and targets and t < 25:
                best = max(targets, key=lambda s: s["richness"] / (s["ship_turns"] + 2))
                buy(14, {"type": "colonize", "star": best["id"]})
            sus = sorted((s for s in unk if "signal" in s), key=suspicion, reverse=True)
            if style != "turtle" and sus and suspicion(sus[0]) > 2 and t - self.last.get(sus[0]["id"], -9) > 6:
                if buy(8, {"type": "scan", "star": sus[0]["id"]}):
                    self.last[sus[0]["id"]] = t
            plan = {"hunter": [("sensors", 2), ("weapons", 3), ("stealth", 2), ("shields", 2), ("weapons", 5)],
                    "expander": [("shields", 1), ("sensors", 2), ("weapons", 3), ("shields", 3), ("weapons", 5)],
                    "turtle": [("stealth", 3), ("shields", 3), ("stealth", 4)]}[style]
            reserve = 30 if self.known and style != "turtle" and v["tech"]["weapons"] >= 2 else 0
            for f, cap in plan:
                if v["tech"][f] < cap and left > reserve:
                    keep, left = min(reserve, left), left - min(reserve, left)
                    if left >= 1:
                        research(f, cap)
                    left += keep
                    break
            if style == "turtle":
                for s in mine:
                    if s["fort"] < 2:
                        buy(12, {"type": "fortify", "star": s["id"]})
                        break
                if t % 6 == 0 and unk:
                    buy(8, {"type": "decoy", "star": max(unk, key=lambda s: s.get("distance", 0))["id"]})
        posture = "dark" if style == "turtle" or (t >= 19 and t % 2) else "normal"
        return {"turn": t, "posture": posture, "orders": out,
                "intent": f"[{style} bot] {len(mine)} stars, {len(self.known)} known enemy stars"}
