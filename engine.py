"""Dark Forest rules engine. Pure and deterministic: seed + orders => the same game, always."""
import hashlib
import math
import random

LIGHT = 25.0            # distance light, scans, messages and strikes cover per turn
SHIP = 15.0             # distance a colony ship covers per turn
MAX_TURNS = 40
SWEEP_START, SWEEP_EVERY = 20, 2
N_STARS = 24
MAX_LEVEL = {"weapons": 5, "shields": 3, "sensors": 4, "stealth": 4}
MAX_FORT = 2
HOME_DEFENSE = 2
HOME_INCOME = 10
COST = {"colonize": 14, "fortify": 12, "listen": 2, "scan": 8, "decoy": 8,
        "strike": 30, "broadcast": 25, "deadman": 10, "beam": 1, "hail": 2}
HUNTER_POWER = 6
CODENAMES = ["VEIL", "CAIRN", "LANTERN"]
MSG_LIMIT = 400


def dist(a, b):
    return math.hypot(a["x"] - b["x"], a["y"] - b["y"])


def bearing(a, b):
    return math.degrees(math.atan2(b["y"] - a["y"], b["x"] - a["x"])) % 360


def make_map(seed):
    """Rejection-sample a galaxy whose three home systems have comparable prospects."""
    rng = random.Random(f"{seed}:map")
    while True:
        pts, tries = [], 0
        while len(pts) < N_STARS and tries < 4000:
            tries += 1
            p = {"x": round(rng.uniform(2, 98), 1), "y": round(rng.uniform(2, 98), 1)}
            if all(dist(p, q) >= 11 for q in pts):
                pts.append(p)
        if len(pts) < N_STARS:
            continue
        for p in pts:
            p["richness"] = rng.randint(2, 5)
        for _ in range(300):
            homes = rng.sample(range(N_STARS), 3)
            h = [pts[i] for i in homes]
            ds = [dist(h[0], h[1]), dist(h[1], h[2]), dist(h[0], h[2])]
            if min(ds) < 45 or max(ds) > 78 or max(ds) - min(ds) > 14:
                continue
            value = [sum(p["richness"] / math.ceil(dist(x, p) / SHIP)
                         for p in pts if p not in h) for x in h]
            if max(value) / min(value) > 1.12:
                continue
            stars = {}
            for i, p in enumerate(pts):
                stars[f"S{i + 1:02d}"] = {**p, "id": f"S{i + 1:02d}", "owner": None, "fort": 0,
                                          "alive": True, "natural": rng.gauss(0, 1.2),
                                          "decoy_until": -1, "home_of": None}
            return stars, [f"S{i + 1:02d}" for i in homes]


class Game:
    def __init__(self, seed, rotate=0):
        self.seed, self.rotate, self.turn = str(seed), rotate, 1
        self.stars, homes = make_map(self.seed)
        self.civs, self.flights, self.mail, self.exposed = {}, [], [], []
        self.emission = {}          # turn -> {star: emitted signature}
        self.history, self.result = [], None
        for i, name in enumerate(CODENAMES):
            home = homes[(i + rotate) % 3]
            self.stars[home].update(owner=name, home_of=name)
            self.civs[name] = {"name": name, "home": home, "energy": 30.0, "alive": True,
                               "tech": {f: 0 for f in MAX_LEVEL}, "progress": {f: 0.0 for f in MAX_LEVEL},
                               "deadman": [], "posture": "normal", "kills": 0, "listen": [],
                               "inbox": [], "dead_stars": [], "died": None, "income": HOME_INCOME}
        self.snapshot([], {})

    # ---------- helpers ----------
    def rng(self, label):
        return random.Random(f"{self.seed}:{self.turn}:{label}")

    def commitment(self):
        return hashlib.sha256(f"darkforest:{self.seed}:{self.rotate}".encode()).hexdigest()

    def owned(self, name):
        return [s for s in self.stars.values() if s["owner"] == name]

    def nearest(self, name, target):
        own = self.owned(name)
        return min(own, key=lambda s: (dist(s, target), s["id"])) if own else None

    def delay(self, a, b):
        return max(1, math.ceil(dist(a, b) / LIGHT))

    def capital(self, name):
        c, own = self.civs[name], self.owned(name)
        if self.stars[c["home"]]["owner"] == name:
            return self.stars[c["home"]]
        return own[0] if own else None

    def defense(self, star):
        c = self.civs.get(star["owner"])
        if not c:
            return 0
        return star["fort"] + c["tech"]["shields"] + (HOME_DEFENSE if star["home_of"] == c["name"] else 0)

    def tell(self, name, kind, text, **data):
        self.civs[name]["inbox"].append({"kind": kind, "text": text, **data})

    def tell_later(self, name, at, kind, text, **data):
        self.mail.append({"to": name, "at": at, "event": {"kind": kind, "text": text, **data}})

    def announce(self, site, kind, text, skip=(), **data):
        """Everyone sees something bright happen at `site`, delayed by light travel time."""
        for c in self.civs.values():
            if c["alive"] and c["name"] not in skip:
                near = self.nearest(c["name"], site)
                k = self.delay(near, site) if near else 2
                self.tell_later(c["name"], self.turn + k, kind, text, **data)

    # ---------- order validation ----------
    def validate(self, name, payload):
        """Return (errors, total_cost). Never reveals anything the civ does not already know."""
        errs, total, c = [], 0, self.civs[name]
        if not isinstance(payload, dict):
            return ["Top level must be a JSON object."], 0
        if payload.get("turn") != self.turn:
            errs.append(f'"turn" must be {self.turn}.')
        if payload.get("posture", "normal") not in ("normal", "dark"):
            errs.append('"posture" must be "normal" or "dark".')
        intent = payload.get("intent")
        if not isinstance(intent, str) or not intent.strip():
            errs.append('"intent" is required: a short private explanation of your plan.')
        orders = payload.get("orders", [])
        if not isinstance(orders, list) or len(orders) > 20:
            return errs + ['"orders" must be a list of at most 20 orders.'], 0
        mine, forts, fields = {s["id"] for s in self.owned(name)}, {}, set()
        counts = {}
        for i, o in enumerate(orders):
            def bad(msg):
                errs.append(f"orders[{i}]: {msg}")
            if not isinstance(o, dict):
                bad("must be an object.")
                continue
            t = o.get("type")
            if not isinstance(t, str) or (t not in COST and t != "research"):
                bad(f"unknown type {t!r}. Valid: research, {', '.join(COST)}.")
                continue
            counts[t] = counts.get(t, 0) + 1
            if t == "research":
                f, e = o.get("field"), o.get("energy")
                if not isinstance(f, str) or f not in MAX_LEVEL:
                    bad(f"field must be one of {', '.join(MAX_LEVEL)}.")
                elif c["tech"][f] >= MAX_LEVEL[f]:
                    bad(f"{f} is already at its maximum level.")
                elif f in fields:
                    bad(f"only one research order per field per turn ({f}).")
                if isinstance(e, bool) or not isinstance(e, int) or e < 1:
                    bad("energy must be a positive whole number.")
                else:
                    total += e
                if isinstance(f, str):
                    fields.add(f)
                continue
            total += COST[t]
            if not mine:
                bad("you hold no stars, so you can only wait for your ships to land.")
                continue
            if t == "deadman":
                ts = o.get("targets")
                if (not isinstance(ts, list) or not 1 <= len(ts) <= 3
                        or any(not isinstance(x, str) or x not in self.stars for x in ts)):
                    bad("targets must list 1 to 3 star ids.")
                continue
            if t in ("beam", "hail"):
                m = o.get("text")
                if not isinstance(m, str) or not m.strip() or len(m) > MSG_LIMIT:
                    bad(f"text must be 1 to {MSG_LIMIT} characters.")
                if not isinstance(o.get("signed", ""), str) or len(o.get("signed", "")) > 40:
                    bad("signed must be a string of at most 40 characters.")
            if "from" in o and (not isinstance(o["from"], str) or o["from"] not in mine):
                bad('"from" must be a star you hold.')
            if t == "hail":
                continue
            s = o.get("star")
            if not isinstance(s, str) or s not in self.stars:
                bad("star must be a valid star id.")
                continue
            if t == "fortify":
                forts[s] = forts.get(s, 0) + 1
                if s not in mine:
                    bad("you can only fortify a star you hold.")
                elif self.stars[s]["fort"] + forts[s] > MAX_FORT:
                    bad(f"{s} would exceed {MAX_FORT} fortifications.")
            elif t in ("colonize", "scan", "strike", "beam", "listen") and s in mine:
                bad(f"cannot {t} your own star.")
            elif s in c["dead_stars"]:
                bad(f"{s} has been destroyed.")
        for t, cap in (("listen", 3), ("deadman", 1), ("hail", 1), ("beam", 3)):
            if counts.get(t, 0) > cap:
                errs.append(f"at most {cap} {t} order(s) per turn.")
        if total > c["energy"]:
            errs.append(f"orders cost {total} but you have {c['energy']:g} energy.")
        return errs, total

    # ---------- turn resolution ----------
    def resolve(self, all_orders):
        """Resolve one turn. `all_orders` maps civ name -> validated payload; missing means hold."""
        t, events = self.turn, []
        spend = {}                                   # star -> activity-driven emission
        flash = {}                                   # star -> emission that stealth cannot hide

        def add(d, sid, v):
            d[sid] = d.get(sid, 0) + v

        for name, c in self.civs.items():
            c["inbox"], c["listen"] = [], []
            if not c["alive"]:
                continue
            p = all_orders.get(name) or {}
            c["posture"] = p.get("posture", "normal")
            cap = self.capital(name)
            for i, o in enumerate(p.get("orders", [])):
                k = o["type"]
                cost = o["energy"] if k == "research" else COST[k]
                c["energy"] -= cost
                r = self.rng(f"{name}:{i}")
                if k == "research":
                    f = o["field"]
                    c["progress"][f] += cost
                    lucky = cost >= 5 and r.random() < 0.08
                    if lucky:
                        c["progress"][f] = max(c["progress"][f], 10 * (c["tech"][f] + 1))
                        self.tell(name, "breakthrough", f"TECHNOLOGICAL EXPLOSION: a breakthrough completes the next {f} level.")
                    while c["tech"][f] < MAX_LEVEL[f] and c["progress"][f] >= 10 * (c["tech"][f] + 1):
                        c["progress"][f] -= 10 * (c["tech"][f] + 1)
                        c["tech"][f] += 1
                        events.append(f"{name} reaches {f} level {c['tech'][f]}" + (" by breakthrough" if lucky else ""))
                    if cap:
                        add(spend, cap["id"], cost / 10)
                    continue
                target = self.stars.get(o.get("star"))
                if o.get("from"):
                    origin = self.stars[o["from"]]
                elif target and k != "fortify":
                    origin = self.nearest(name, target)
                else:
                    origin = cap
                if k == "fortify":
                    target["fort"] += 1
                    add(spend, target["id"], cost / 10)
                    events.append(f"{name} fortifies {target['id']} to {target['fort']}")
                    continue
                if k == "listen":
                    c["listen"].append(target["id"])
                    continue
                if k == "deadman":
                    c["deadman"] = list(dict.fromkeys(o["targets"]))
                    add(spend, cap["id"], cost / 10)
                    events.append(f"{name} arms a dead man's switch on {', '.join(c['deadman'])}")
                    continue
                if k == "hail":
                    add(flash, origin["id"], 8)
                    events.append(f"{name} hails the galaxy from {origin['id']}: {o['text']!r}")
                    for other in self.civs.values():
                        near = self.nearest(other["name"], origin)
                        if other["name"] == name or not near:
                            continue
                        b = (bearing(near, origin) + self.rng(f"{name}:{i}:{other['name']}").gauss(0, 12)) % 360
                        self.tell_later(other["name"], t + self.delay(near, origin), "message",
                                        f"Open hail, heard at {near['id']} from bearing {b:.0f} (error sd 12).",
                                        message=o["text"], signed=o.get("signed", "unsigned"),
                                        heard_at=near["id"], bearing=round(b))
                    continue
                if k == "broadcast":
                    add(flash, origin["id"], 30)
                    events.append(f"{name} BROADCASTS the coordinates of {target['id']} from {origin['id']}")
                    self.expose(target)
                    self.announce(origin, "broadcast", f"A galaxy-wide broadcast claims {target['id']} is inhabited. Hunters heard it too.",
                                  skip=(name,), star=target["id"])
                    continue
                # Everything left travels from origin to target.
                d = dist(origin, target)
                eta = max(1, math.ceil(d / SHIP)) if k == "colonize" else self.delay(origin, target)
                fl = {"kind": k, "owner": name, "from": origin["id"], "to": target["id"],
                      "launched": t, "arrives": t + eta}
                if k == "strike":
                    fl["power"] = 1 + c["tech"]["weapons"]
                    add(flash, origin["id"], 25)
                if k in ("colonize", "decoy"):
                    add(spend, origin["id"], cost / 10)
                if k == "scan":
                    add(flash, origin["id"], 2)
                if k == "beam":
                    fl["text"], fl["signed"] = o["text"], o.get("signed", "unsigned")
                self.flights.append(fl)
                if k == "beam":
                    events.append(f"{name} beams {target['id']}: {o['text']!r}")
                else:
                    events.append(f"{name} launches {k} {origin['id']} -> {target['id']}, arrives turn {t + eta}")

        arrivals = [f for f in self.flights if f["arrives"] == t]
        self.flights = [f for f in self.flights if f["arrives"] > t]
        self.land(arrivals, events)
        self.impacts(arrivals, events)
        self.probes(arrivals, events)

        # What each star emitted this turn. Light carries this outward.
        em = {}
        for s in self.stars.values():
            v = 0.0
            c = self.civs.get(s["owner"])
            if c and s["alive"]:
                v = ((4.0 if s["home_of"] == c["name"] else 1.5) + spend.get(s["id"], 0)) * 0.8 ** c["tech"]["stealth"]
                if c["posture"] == "dark":
                    v *= 0.35
            v += flash.get(s["id"], 0)
            if s["decoy_until"] >= t and s["alive"]:
                v += 8
            em[s["id"]] = v
        self.emission[t] = em

        for name, c in self.civs.items():
            if c["alive"] and not self.owned(name) and not any(
                    f["owner"] == name and f["kind"] == "colonize" for f in self.flights):
                c.update(alive=False, died=t)
                events.append(f"{name} IS EXTINCT")
                for other in self.civs.values():
                    if other["name"] != name and other["alive"]:
                        self.tell(other["name"], "extinction", f"The signals of {name} have ceased. That civilization is extinct.")
            c["income"] = 0
            if c["alive"]:
                own = self.owned(name)
                inc = sum(HOME_INCOME if s["home_of"] == name else s["richness"] for s in own)
                c["income"] = math.floor(inc * (0.6 if c["posture"] == "dark" else 1))
                c["energy"] += c["income"]

        self.turn += 1
        for m in [m for m in self.mail if m["at"] <= self.turn]:
            c = self.civs[m["to"]]
            ev = m["event"]
            if ev["kind"] == "star_destroyed" and ev["star"] not in c["dead_stars"]:
                c["dead_stars"].append(ev["star"])
            c["inbox"].append(ev)
        self.mail = [m for m in self.mail if m["at"] > self.turn]
        self.check_end(events)
        self.snapshot(events, all_orders)

    def expose(self, star):
        self.exposed.append({"star": star["id"], "from": self.turn + 3, "until": self.turn + 10})

    def land(self, arrivals, events):
        ships = {}
        for f in arrivals:
            if f["kind"] == "colonize":
                ships.setdefault(f["to"], []).append(f)
        for sid, group in ships.items():
            s, names = self.stars[sid], sorted({f["owner"] for f in group})
            if not s["alive"]:
                for f in group:
                    self.tell(f["owner"], "colony_failed", f"Your ship reached {sid} and found only debris. It is lost.")
                    c = self.civs[f["owner"]]
                    if sid not in c["dead_stars"]:
                        c["dead_stars"].append(sid)
            elif s["owner"] is None and len(names) == 1:
                s["owner"], s["fort"] = names[0], 0
                self.tell(names[0], "colony", f"Colony established at {sid}.")
                events.append(f"{names[0]} colonizes {sid}")
            elif s["owner"] is None:
                for n in names:
                    self.tell(n, "contact", f"Your ship met a ship of {' and '.join(x for x in names if x != n)} at {sid}. Both were destroyed.")
                events.append(f"Colony ships of {', '.join(names)} annihilate each other at {sid}")
            else:
                for n in names:
                    if n == s["owner"]:
                        self.tell(n, "colony", f"A second ship reached your colony {sid}. It is absorbed.")
                        continue
                    self.tell(n, "contact", f"Your ship reached {sid} and was destroyed by its owner, {s['owner']}.", star=sid)
                    self.tell(s["owner"], "contact", f"A colony ship of {n} blundered into {sid}. You destroyed it. They know you are there.", star=sid)
                    events.append(f"{n}'s colony ship finds {s['owner']} at {sid} and is destroyed")

    def impacts(self, arrivals, events):
        t, salvos = self.turn, {}
        for f in arrivals:
            if f["kind"] == "strike":
                salvos.setdefault((f["to"], f["owner"]), []).append(f)
        shots = [{"star": sid, "by": o, "power": max(f["power"] for f in fs) + len(fs) - 1, "from": fs[0]["from"]}
                 for (sid, o), fs in sorted(salvos.items())]
        for x in list(self.exposed):
            if x["from"] <= t <= x["until"] and self.stars[x["star"]]["alive"]:
                if self.rng(f"hunter:{x['star']}").random() < 0.25:
                    shots.append({"star": x["star"], "by": None, "power": HUNTER_POWER, "from": None})
                    self.exposed.remove(x)
            elif t > x["until"]:
                self.exposed.remove(x)
        prev = self.emission.get(t - 1, {})
        if t >= SWEEP_START and (t - SWEEP_START) % SWEEP_EVERY == 0:
            loud = [s for s in self.stars if self.stars[s]["alive"] and prev.get(s, 0) > 0]
            if loud:
                sid = max(loud, key=lambda s: (prev[s], self.rng(f"tie:{s}").random()))
                shots.append({"star": sid, "by": None, "power": 5 + (t - SWEEP_START) // 4, "from": None})
        doomed = {}
        # Judge every shot against the defenses as they stood, then apply all damage together.
        for x in shots:
            s, who = self.stars[x["star"]], x["by"] or "an unknown hunter"
            if not s["alive"]:
                if x["by"]:
                    self.tell(x["by"], "strike_report", f"Your strike passed through the debris of {s['id']}.")
                continue
            d = self.defense(s)
            hit = x["power"] > d or (x["power"] == d and self.rng(f"hit:{s['id']}:{who}").random() < 0.5)
            if hit:
                doomed.setdefault(s["id"], []).append(x)
            else:
                events.append(f"{s['id']} ({s['owner']}) withstands a power {x['power']} strike by {who}")
            if s["owner"]:
                if x["from"]:
                    b = (bearing(s, self.stars[x["from"]]) + self.rng(f"brg:{s['id']}:{who}").gauss(0, 5)) % 360
                    src = f"It came from bearing {b:.0f} (error sd 5)."
                else:
                    src = "It came from outside the known galaxy."
                verb = "DESTROYED" if hit else "withstood"
                self.tell(s["owner"], "struck", f"{s['id']} {'was ' if hit else ''}{verb} {'by ' if hit else ''}a relativistic strike. {src}", star=s["id"])
            if not hit:
                s["fort_hit"] = True
        for s in self.stars.values():
            if s.pop("fort_hit", False) and s["fort"]:
                s["fort"] -= 1
        lost_homes = []
        for sid, xs in doomed.items():
            s, owner = self.stars[sid], self.stars[sid]["owner"]
            by = sorted({x["by"] or "unknown hunters" for x in xs})
            events.append(f"{sid} IS DESTROYED by {' and '.join(by)}" + (f", killing a {'HOMEWORLD' if s['home_of'] == owner else 'colony'} of {owner}" if owner else " (uninhabited)"))
            if owner:
                for x in xs:
                    if x["by"] and x["by"] != owner:
                        self.civs[x["by"]]["kills"] += 1
                self.civs[owner]["dead_stars"].append(sid)
                if s["home_of"] == owner:
                    lost_homes.append(owner)
            s.update(alive=False, owner=None, fort=0)
        for sid in doomed:
            self.announce(self.stars[sid], "star_destroyed", f"The light of {sid} went out. The star has been destroyed.", star=sid)
        for owner in lost_homes:
            for sid in self.civs[owner]["deadman"]:
                events.append(f"{owner}'s dead man's switch fires: {sid} is exposed")
                self.expose(self.stars[sid])
                self.announce(self.stars[self.civs[owner]["home"]], "broadcast",
                              f"A dying civilization's dead man's switch claims {sid} is inhabited. Hunters heard it too.", star=sid)
            self.civs[owner]["deadman"] = []

    def probes(self, arrivals, events):
        t = self.turn
        for i, f in enumerate(arrivals):
            s, src = self.stars[f["to"]], self.stars[f["from"]]
            if f["kind"] == "decoy":
                s["decoy_until"] = max(s["decoy_until"], t + 5)
            elif f["kind"] == "scan":
                owner = s["owner"]
                if not s["alive"]:
                    txt = f"Scan of {s['id']} (as of turn {t}): destroyed."
                elif owner:
                    txt = f"Scan of {s['id']} (as of turn {t}): INHABITED by {owner}, {'homeworld' if s['home_of'] == owner else 'colony'}, total defense {self.defense(s)}."
                else:
                    txt = f"Scan of {s['id']} (as of turn {t}): uninhabited."
                self.tell_later(f["owner"], t + self.delay(src, s), "scan_result", txt, star=s["id"],
                                owner=owner, defense=self.defense(s) if owner else None)
                if owner and owner != f["owner"]:
                    b = (bearing(s, src) + self.rng(f"scan:{i}").gauss(0, 8)) % 360
                    self.tell(owner, "scanned", f"{s['id']} was swept by an active scan from bearing {b:.0f} (error sd 8). Someone knows.",
                              star=s["id"], bearing=round(b))
            elif f["kind"] == "beam" and s["owner"] and s["owner"] != f["owner"]:
                b = (bearing(s, src) + self.rng(f"beam:{i}").gauss(0, 4)) % 360
                self.tell(s["owner"], "message", f"Tight beam received at {s['id']} from bearing {b:.0f} (error sd 4).",
                          message=f["text"], signed=f["signed"], heard_at=s["id"], bearing=round(b))

    # ---------- ending ----------
    def score(self, name):
        c = self.civs[name]
        if not c["alive"]:
            return 0.0
        own = self.owned(name)
        return round(3 * len(own) + (10 if self.stars[c["home"]]["owner"] == name else 0)
                     + 2 * sum(c["tech"].values()) + 5 * c["kills"] + c["energy"] / 20, 1)

    def check_end(self, events):
        alive = [n for n, c in self.civs.items() if c["alive"]]
        if len(alive) == 1:
            self.result = {"winner": alive[0], "how": "last civilization standing"}
        elif not alive:
            last = max(c["died"] for c in self.civs.values())
            self.result = {"winner": None, "how": "mutual annihilation; the judge decides",
                           "contenders": [n for n, c in self.civs.items() if c["died"] == last]}
        elif self.turn > MAX_TURNS:
            rank = sorted(alive, key=self.score, reverse=True)
            a, b = self.score(rank[0]), self.score(rank[1])
            if b >= 0.9 * a:
                self.result = {"winner": None, "how": "time limit, scores within 10%; the judge decides",
                               "contenders": [n for n in rank if self.score(n) >= 0.9 * a]}
            else:
                self.result = {"winner": rank[0], "how": "time limit, highest score among survivors"}
        if self.result:
            self.result["scores"] = {n: self.score(n) for n in self.civs}
            events.append(f"GAME OVER: {self.result['winner'] or 'UNDECIDED'} ({self.result['how']})")

    # ---------- views ----------
    def view(self, name):
        """Everything this civilization is entitled to know. The only channel to a player."""
        c, own = self.civs[name], self.owned(name)
        stars = []
        for s in self.stars.values():
            row = {"id": s["id"], "x": s["x"], "y": s["y"], "richness": s["richness"]}
            if s["owner"] == name:
                row.update(status="yours", home=s["home_of"] == name, defense=self.defense(s), fort=s["fort"],
                           decoy_active=s["decoy_until"] >= self.turn)
            elif s["id"] in c["dead_stars"]:
                row["status"] = "destroyed"
            else:
                row["status"] = "unknown"
                if own:
                    near = self.nearest(name, s)
                    d, k = dist(near, s), self.delay(near, s)
                    sd = 4 * (0.5 + d / 50) * 0.75 ** c["tech"]["sensors"] * (0.5 if s["id"] in c["listen"] else 1)
                    past = self.emission.get(self.turn - k, {}).get(s["id"], 0) + s["natural"]
                    row.update(nearest_own=near["id"], distance=round(d, 1), light_turns=k,
                               ship_turns=max(1, math.ceil(d / SHIP)),
                               signal=round(past + self.rng(f"obs:{name}:{s['id']}").gauss(0, sd), 1),
                               signal_sd=round(sd, 1), signal_from_turn=self.turn - k)
            stars.append(row)
        return {"turn": self.turn, "max_turns": MAX_TURNS, "you": name, "alive": c["alive"],
                "rivals": [{"name": n, "extinct": not o["alive"]} for n, o in self.civs.items() if n != name],
                "energy": c["energy"], "last_income": c["income"], "posture": c["posture"],
                "tech": c["tech"], "research_progress": c["progress"],
                "next_level_cost": {f: 10 * (l + 1) if l < MAX_LEVEL[f] else None for f, l in c["tech"].items()},
                "deadman": c["deadman"], "stars_destroyed_by_you": c["kills"],
                "in_flight": [{k: f[k] for k in ("kind", "from", "to", "launched", "arrives")}
                              for f in self.flights if f["owner"] == name],
                "events": c["inbox"], "stars": stars}

    def snapshot(self, events, orders):
        """Omniscient record for the spectator and the judge."""
        self.history.append({
            "turn": self.turn - 1, "events": events,
            "stars": {k: {"owner": s["owner"], "alive": s["alive"], "fort": s["fort"], "home_of": s["home_of"],
                          "decoy": s["decoy_until"] >= self.turn - 1,
                          "emission": round(self.emission.get(self.turn - 1, {}).get(k, 0), 1)}
                      for k, s in self.stars.items()},
            "civs": {n: {"alive": c["alive"], "energy": c["energy"], "income": c["income"], "tech": dict(c["tech"]),
                         "posture": c["posture"], "stars": len(self.owned(n)), "score": self.score(n),
                         "kills": c["kills"], "deadman": list(c["deadman"]),
                         "intent": (orders.get(n) or {}).get("intent", "")} for n, c in self.civs.items()},
            "flights": [{k: f[k] for k in ("kind", "owner", "from", "to", "launched", "arrives")} for f in self.flights]})
