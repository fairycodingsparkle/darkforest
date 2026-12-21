"""Dark Forest rules engine: pure and deterministic. The same seed and orders always give the same game."""
import hashlib
import math
import random

RULES_VERSION = "2.0"
LIGHT, SHIP, SLOW = 25.0, 15.0, 12.5            # distance per turn: light, colony ships, missiles and probes
TRACK_RANGE = 25.0
COST = {"fortify": 12, "relocate": 25, "listen": 2, "scan": 8, "probe": 6, "decoy": 12, "scrub": 4, "redirect": 6, "strike": 25, "missile": 18,
        "broadcast": 35, "deadman": 10, "beam": 1, "hail": 2, "accord": 0}
RELAY_COST = 7
COLONY_BASE, COLONY_STEP = 12, 2                # the nth colony costs more than the last
MAX_LEVEL = {"weapons": 5, "shields": 3, "sensors": 4, "stealth": 4, "drive": 3, "industry": 3}
LIMIT = {"listen": 3, "deadman": 1, "hail": 1, "beam": 3, "broadcast": 1, "relocate": 1}
LEVEL_COST = {"weapons": 10, "shields": 15, "sensors": 10, "stealth": 10, "drive": 8, "industry": 12}     # times the level being bought
STAR_TYPES = {                                  # richness, spread of the fixed natural offset in its signal
    "dwarf": (2, 0.6), "yellow": (3, 1.2), "bright": (4, 1.8), "giant": (5, 3.0)}
START_ENERGY, CAPITAL_INCOME, CAPITAL_DEFENSE = 30, 10, 2
MAX_FORT, MAX_CAPITAL_FORT = 2, 3
CAPITAL_GLOW, COLONY_GLOW = 4.0, 2.0
CRIPPLED_TURNS, CRIPPLED_PENALTY = 4, 2
DECOY_SIGNAL, DECOY_TURNS, PROBE_TURNS = 8, 6, 8
GIFT_KEPT = 0.75
MARK_DELAY, MARK_TURNS, MARK_CHANCE, BACKLASH = 3, 8, 0.25, 0.30
STEALTH_EVADE = 0.12                            # chance per stealth level that hunters miss a marked star
SWEEP_CHANCE, SWEEP_WINDOW = 0.35, 3
HUNTER_CAP = 6
THIN_FROM, THIN_NOISE = 0.75, 0.6               # late in the game the fog thins
ACCORD_TURNS, ACCORD_FROM = 5, 15
CODENAMES = ["VEIL", "CAIRN", "LANTERN", "EMBER", "HOLLOW", "TIDE"]
PRESETS = {
    "duel": {"players": 2, "max_turns": 36, "sweep_start": 18},
    "standard": {"players": 3, "max_turns": 40, "sweep_start": 20},
    "grand": {"players": 5, "max_turns": 50, "sweep_start": 24},
}


def dist(a, b):
    return math.hypot(a["x"] - b["x"], a["y"] - b["y"])


def bearing(a, b):
    return math.degrees(math.atan2(b["y"] - a["y"], b["x"] - a["x"])) % 360


def light_turns(d):
    return max(1, math.ceil(d / LIGHT - 1e-9))


def make_map(seed, players):
    """Sample galaxies until every homeworld has comparable room and comparable neighbours."""
    rng = random.Random(f"{seed}:map")
    count, side = 8 * players, 100 * math.sqrt(players / 3)
    while True:
        pts, tries = [], 0
        while len(pts) < count and tries < 6000:
            tries += 1
            p = {"x": round(rng.uniform(0, side), 1), "y": round(rng.uniform(0, side), 1)}
            if all(dist(p, q) >= 11 for q in pts):
                pts.append(p)
        if len(pts) < count:
            continue
        for p in pts:
            p["type"] = rng.choice(list(STAR_TYPES))
            p["richness"] = STAR_TYPES[p["type"]][0]
        for _ in range(200):
            order, homes = rng.sample(range(count), count), []
            for i in order:
                if len(homes) < players and all(dist(pts[i], pts[j]) >= 36 for j in homes):
                    homes.append(i)
            if len(homes) < players:
                continue
            near = [min(dist(pts[i], pts[j]) for j in homes if j != i) for i in homes]
            if max(near) > 80 or max(near) - min(near) > 22:
                continue
            value = [sum(p["richness"] / math.ceil(dist(pts[i], p) / SHIP) for k, p in enumerate(pts) if k not in homes) for i in homes]
            if max(value) / min(value) > 1.15:
                continue
            stars = {}
            for i, p in enumerate(pts):
                sid = f"S{i + 1:02d}"
                stars[sid] = {**p, "id": sid, "owner": None, "fort": 0, "alive": True, "died": None, "decoy_until": -1, "crippled_until": -1,
                              "natural": rng.gauss(0, STAR_TYPES[p["type"]][1])}
            return stars, [f"S{i + 1:02d}" for i in homes], round(side, 1)


class Game:
    def __init__(self, seed, players=3, max_turns=40, sweep_start=20, victory="last_standing"):
        self.seed, self.n, self.max_turns, self.sweep_start, self.victory = str(seed), players, max_turns, sweep_start, victory
        self.turn, self.stars = 1, None
        self.stars, homes, self.side = make_map(self.seed, players)
        self.civs, self.flights, self.mail, self.marks, self.probes = {}, [], [], [], []
        self.emission, self.history, self.result, self.accord_run, self.flight_no = {}, [], None, 0, 0
        for name, home in zip(CODENAMES, homes):
            self.stars[home]["owner"] = name
            self.civs[name] = {"name": name, "home": home, "capital": home, "energy": float(START_ENERGY), "alive": True, "died": None,
                               "tech": dict.fromkeys(MAX_LEVEL, 0), "progress": dict.fromkeys(MAX_LEVEL, 0), "deadman": [], "posture": "normal",
                               "kills": 0, "listen": [], "inbox": [], "dead_stars": [], "dossier": {}, "income": 0, "accords": [], "last_score": 0.0, "produced": 0}
        self.snapshot([], {})

    # ---------- helpers ----------
    def rng(self, label):
        return random.Random(f"{self.seed}:{self.turn}:{label}")

    def commitment(self):
        return hashlib.sha256(f"darkforest:{RULES_VERSION}:{self.seed}".encode()).hexdigest()

    def owned(self, name):
        return [s for s in self.stars.values() if s["owner"] == name]

    def living(self):
        return [n for n, c in self.civs.items() if c["alive"]]

    def nearest(self, name, target):
        own = self.owned(name)
        return min(own, key=lambda s: (dist(s, target), s["id"])) if own else None

    def seat_of(self, name):
        """The star where civilization-wide spending shows: the capital, or any colony if it has fallen."""
        c, own = self.civs[name], self.owned(name)
        return self.stars[c["capital"]] if c["capital"] else (own[0] if own else None)

    def is_capital(self, s):
        return bool(s["owner"]) and self.civs[s["owner"]]["capital"] == s["id"]

    def crippled(self, s):
        return s["crippled_until"] >= self.turn

    def defense(self, s):
        if not s["owner"]:
            return 0
        d = s["fort"] + self.civs[s["owner"]]["tech"]["shields"] + (CAPITAL_DEFENSE if self.is_capital(s) else 0)
        return max(0, d - (CRIPPLED_PENALTY if self.crippled(s) else 0))

    def colony_cost(self, name, already=0):
        fleet = sum(f["owner"] == name and f["kind"] == "colonize" for f in self.flights)
        return COLONY_BASE + COLONY_STEP * max(0, len(self.owned(name)) - 1 + fleet + already)

    def star_income(self, s):
        """Energy per turn. Colonies far from the capital, in light time, are harder to govern."""
        c = self.civs[s["owner"]]
        if self.crippled(s):
            return 0.0
        if self.is_capital(s):
            base = float(CAPITAL_INCOME if s["id"] == c["home"] else s["richness"] + 3)
        elif c["capital"]:
            base = s["richness"] * max(0.4, 1 - 0.15 * (light_turns(dist(s, self.stars[c["capital"]])) - 1))
        else:
            base = s["richness"] * 0.5
        return base * (1 + 0.1 * c["tech"]["industry"])

    def tell(self, name, kind, text, **data):
        self.civs[name]["inbox"].append({"kind": kind, "text": text, **data})

    def tell_later(self, name, at, kind, text, fact=None, energy=0, **data):
        self.mail.append({"to": name, "at": at, "fact": fact, "energy": energy, "event": {"kind": kind, "text": text, **data}})

    def announce(self, site, kind, text, skip=(), **data):
        for c in self.civs.values():
            if c["alive"] and c["name"] not in skip:
                near = self.nearest(c["name"], site)
                self.tell_later(c["name"], self.turn + (light_turns(dist(near, site)) if near else 2), kind, text, **data)

    def fact(self, s):
        return {"star": s["id"], "as_of_turn": self.turn, "owner": s["owner"], "capital": self.is_capital(s),
                "defense": self.defense(s) if s["owner"] else None, "destroyed": not s["alive"]}

    def learn(self, name, fact):
        old = self.civs[name]["dossier"].get(fact["star"])
        if not old or old["as_of_turn"] <= fact["as_of_turn"]:
            self.civs[name]["dossier"][fact["star"]] = dict(fact)
        if fact["destroyed"] and fact["star"] not in self.civs[name]["dead_stars"]:
            self.civs[name]["dead_stars"].append(fact["star"])

    def mark(self, sid):
        if not any(m["star"] == sid for m in self.marks):
            self.marks.append({"star": sid, "from": self.turn + MARK_DELAY, "until": self.turn + MARK_DELAY + MARK_TURNS - 1})

    def hunter_power(self):
        return min(HUNTER_CAP, 2 + self.turn // 8)

    def fort_cap(self, s):
        return MAX_CAPITAL_FORT if self.is_capital(s) else MAX_FORT

    def position(self, f, turns):
        """Where a craft is after some turns of flight."""
        a, b = f["start"], self.stars[f["star"]]
        q = min(1, turns * f["speed"] / max(dist(a, b), 1e-9))
        return {"x": a["x"] + (b["x"] - a["x"]) * q, "y": a["y"] + (b["y"] - a["y"]) * q}

    # ---------- validation ----------
    def validate(self, name, sub):
        """Check an already well-formed submission. Returns (errors, cost) and reveals nothing the civ does not know."""
        c, errs, total = self.civs[name], [], 0
        if sub["turn"] != self.turn:
            errs.append({"order": None, "message": f"It is turn {self.turn}, not turn {sub['turn']}."})
        mine = {s["id"] for s in self.owned(name)}
        counts, fields, forts, ships, turned = {}, set(), {}, 0, set()
        for i, o in enumerate(sub["orders"]):
            t = o["type"]

            def bad(msg):
                errs.append({"order": i, "message": msg})
            counts[t] = counts.get(t, 0) + 1
            if counts[t] == LIMIT.get(t, 99) + 1:
                bad(f"At most {LIMIT[t]} {t} order(s) per turn.")
            if t == "research":
                total += o["energy"]
                if o["field"] in fields:
                    bad(f"Only one research order per field per turn ({o['field']}).")
                elif c["tech"][o["field"]] >= MAX_LEVEL[o["field"]]:
                    bad(f"{o['field']} is already at its maximum level.")
                fields.add(o["field"])
                continue
            if t == "colonize":
                total += self.colony_cost(name, ships)
                ships += 1
            else:
                total += COST[t] + (o.get("energy", 0) + (RELAY_COST if o.get("relay") else 0) if t == "beam" else 0)
            if t == "accord":
                if self.victory != "accord":
                    bad("Accords are not part of this game's victory mode.")
                elif o["partner"] not in self.civs or o["partner"] == name or not self.civs[o["partner"]]["alive"]:
                    bad("partner must be another living civilization.")
                continue
            if t == "redirect":
                f = next((f for f in self.flights if f["id"] == o["flight"] and f["owner"] == name and f["kind"] == "colonize"), None)
                if not f or f["id"] in turned:
                    bad("flight must be one of your colony ships in flight, redirected once per turn.")
                elif o["star"] not in self.stars or o["star"] in c["dead_stars"] or o["star"] == f["star"]:
                    bad("star must be a different star that you do not know to be destroyed.")
                turned.add(o["flight"])
                continue
            if not mine:
                bad("You hold no stars. You can only wait for your colony ships to land.")
                continue
            if o.get("origin") and o["origin"] not in mine:
                bad("origin must be a star you hold.")
            if t == "deadman":
                if any(x not in self.stars for x in o["targets"]):
                    bad("targets contains an unknown star.")
                elif not c["capital"]:
                    bad("A dead man's switch needs a capital to guard.")
                continue
            if t == "hail":
                continue
            s = o["star"]
            if s not in self.stars:
                bad(f"Unknown star {s}.")
                continue
            if t in ("fortify", "relocate", "scrub"):
                if s not in mine:
                    bad(f"You can only {t} a star you hold.")
                elif t == "fortify":
                    forts[s] = forts.get(s, 0) + 1
                    if self.stars[s]["fort"] + forts[s] > self.fort_cap(self.stars[s]):
                        bad(f"{s} cannot exceed {self.fort_cap(self.stars[s])} fortifications.")
                elif t == "scrub":
                    if self.stars[s]["decoy_until"] < self.turn:
                        bad(f"There is no decoy at {s}.")
                elif c["capital"]:
                    bad("You still have a capital.")
            elif s in c["dead_stars"]:
                bad(f"{s} has been destroyed.")
            elif s in mine and t not in ("decoy", "broadcast"):
                bad(f"You cannot {t} your own star.")
            if t == "beam" and o.get("relay") and (o["relay"] not in self.stars or o["relay"] in c["dead_stars"] or o["relay"] == s):
                bad("relay must be another star that you do not know to be destroyed.")
            if t == "beam" and any(x not in c["dossier"] for x in o.get("intel", [])):
                bad("intel may only list stars in your dossier.")
        if total > c["energy"]:
            errs.append({"order": None, "message": f"Orders cost {total} but you have {c['energy']:g} energy."})
        return errs, total

    # ---------- turn resolution ----------
    def resolve(self, submissions):
        """Resolve one turn from validated submissions. A missing civilization holds. {'resign': True} gives up."""
        t, events, spend, flash = self.turn, [], {}, {}

        def add(d, sid, v):
            d[sid] = d.get(sid, 0) + v

        def log(text, **data):
            events.append({"text": text, **data})

        for name, c in self.civs.items():
            c["last_score"] = self.score(name)
            c["inbox"], c["listen"] = [], []
            sub = submissions.get(name) or {}
            if c["alive"] and sub.get("resign"):
                for s in self.owned(name):
                    s.update(owner=None, fort=0)
                self.flights = [f for f in self.flights if f["owner"] != name]
                c.update(capital=None, resigned=True)
                log(f"{name} abandons its worlds", kind="resign", civ=name)
        for name, c in self.civs.items():
            if c["alive"] and not c.get("resigned"):
                self.apply(name, submissions.get(name) or {}, log, add, spend, flash)

        before = {s["id"]: (s["owner"], self.is_capital(s)) for s in self.stars.values()}
        arrivals = [f for f in self.flights if f["arrives"] == t]
        self.flights = [f for f in self.flights if f["arrives"] > t]
        self.land(arrivals, log)
        self.impacts(arrivals, log)
        self.arrive(arrivals, log)
        self.run_probes()
        self.track()

        em = {}
        for s in self.stars.values():
            v = 0.0
            owner, cap = (s["owner"], self.is_capital(s)) if s["alive"] or s["died"] != t else before[s["id"]]
            if owner:                                           # a star's last light includes its final turn of activity
                c = self.civs[owner]
                v = ((CAPITAL_GLOW if cap else COLONY_GLOW) + spend.get(s["id"], 0)) * 0.8 ** c["tech"]["stealth"] * (0.35 if c["posture"] == "dark" else 1)
            em[s["id"]] = v + flash.get(s["id"], 0) + (DECOY_SIGNAL if s["alive"] and s["decoy_until"] >= t else 0)
        self.emission[t] = em

        for name, c in self.civs.items():
            if c["alive"] and not self.owned(name) and not any(f["owner"] == name and f["kind"] == "colonize" for f in self.flights):
                c.update(alive=False, died=t)
                log(f"{name} is extinct", kind="extinct", civ=name)
                for other in self.living():
                    self.tell(other, "extinction", f"The signals of {name} have ceased. That civilization is extinct.", civ=name)
            c["income"] = 0
            if c["alive"]:
                c["income"] = math.floor(sum(map(self.star_income, self.owned(name))) * (0.6 if c["posture"] == "dark" else 1) + 1e-9)
                c["energy"] += c["income"]
                c["produced"] += c["income"]

        self.turn += 1
        for m in [m for m in self.mail if m["at"] <= self.turn]:
            c = self.civs[m["to"]]
            if not c["alive"]:
                continue
            c["inbox"].append(m["event"])
            c["energy"] += m["energy"]
            for f in m["fact"] or []:
                self.learn(c["name"], f)
        self.mail = [m for m in self.mail if m["at"] > self.turn]
        self.check_end(log)
        self.snapshot(events, submissions)

    def apply(self, name, sub, log, add, spend, flash):
        c, t = self.civs[name], self.turn
        c["posture"] = sub.get("posture", "normal")
        for i, o in enumerate(sub.get("orders", [])):
            k, r = o["type"], self.rng(f"{name}:{i}")
            seat = self.seat_of(name)
            if k == "research":
                f, cost = o["field"], o["energy"]
                c["energy"] -= cost
                c["progress"][f] += cost
                need = lambda: LEVEL_COST[f] * (c["tech"][f] + 1)
                lucky = cost >= 5 and r.random() < 0.08 and c["progress"][f] < need()
                if lucky:
                    c["progress"][f] = need()
                    self.tell(name, "breakthrough", f"TECHNOLOGICAL EXPLOSION: a breakthrough completes the next {f} level.", field=f)
                while c["tech"][f] < MAX_LEVEL[f] and c["progress"][f] >= need():
                    c["progress"][f] -= need()
                    c["tech"][f] += 1
                    log(f"{name} reaches {f} {c['tech'][f]}" + (" by breakthrough" if lucky else ""), kind="tech", civ=name, field=f, level=c["tech"][f])
                if seat:
                    add(spend, seat["id"], cost / 10)
                continue
            cost = self.colony_cost(name) if k == "colonize" else COST[k]
            c["energy"] -= cost + (o.get("energy", 0) + (RELAY_COST if o.get("relay") else 0) if k == "beam" else 0)
            if k == "accord":
                p, was = o["partner"], o["partner"] in c["accords"]
                if o.get("active", True) != was:
                    (c["accords"].remove if was else c["accords"].append)(p)
                    self.tell(p, "accord", f"{name} has {'withdrawn its' if was else 'offered you an'} accord.", civ=name, active=not was)
                    log(f"{name} {'withdraws its accord with' if was else 'offers an accord to'} {p}", kind="accord", civ=name, partner=p, active=not was)
                continue
            if k == "redirect":
                f = next(f for f in self.flights if f["id"] == o["flight"])
                f["start"], f["star"], old = self.position(f, t - f["launched"]), o["star"], f["star"]
                f["launched"], f["arrives"] = t, t + max(1, math.ceil(dist(f["start"], self.stars[f["star"]]) / f["speed"] - 1e-9))
                log(f"{name} redirects a colony ship from {old} to {f['star']}, arriving turn {f['arrives']}", kind="redirect", civ=name, star=f["star"], arrives=f["arrives"])
                continue
            if k == "listen":
                c["listen"].append(o["star"])
                continue
            if k == "deadman":
                c["deadman"] = list(dict.fromkeys(o["targets"]))
                add(spend, seat["id"], cost / 10)
                log(f"{name} arms a dead man's switch on {', '.join(c['deadman'])}", kind="deadman", civ=name, stars=c["deadman"])
                continue
            target = self.stars.get(o.get("star"))
            if k == "scrub":
                target["decoy_until"] = t - 1
                log(f"{name} scrubs the decoy at {target['id']}", kind="scrub", civ=name, star=target["id"])
                continue
            if k == "fortify":
                target["fort"] += 1
                add(spend, target["id"], cost / 10)
                log(f"{name} fortifies {target['id']} to {target['fort']}", kind="fortify", civ=name, star=target["id"])
                continue
            if k == "relocate":
                c["capital"] = target["id"]
                add(spend, target["id"], cost / 10)
                log(f"{name} raises a new capital at {target['id']}", kind="relocate", civ=name, star=target["id"])
                continue
            origin = self.stars[o["origin"]] if o.get("origin") else (self.nearest(name, target) if target else seat)
            if k == "hail":
                add(flash, origin["id"], 8)
                log(f"{name} hails the galaxy from {origin['id']}", kind="hail", civ=name, origin=origin["id"], message=o["text"], signed=o.get("signed", "unsigned"))
                for other in self.living():
                    near = self.nearest(other, origin)
                    if other != name and near:
                        b = round(bearing(near, origin) + self.rng(f"{name}:{i}:{other}").gauss(0, 12)) % 360
                        self.tell_later(other, t + light_turns(dist(near, origin)), "message", f"Open hail heard at {near['id']} from bearing {b} (error sd 12).",
                                        channel="hail", message=o["text"], signed=o.get("signed", "unsigned"), heard_at=near["id"], bearing=b)
                continue
            if k == "broadcast":
                add(flash, origin["id"], 30)
                self.mark(target["id"])
                back = r.random() < BACKLASH
                if back:
                    self.mark(origin["id"])
                log(f"{name} BROADCASTS {target['id']} from {origin['id']}" + (", and hunters trace the signal back" if back else ""),
                    kind="broadcast", civ=name, star=target["id"], origin=origin["id"], backlash=back)
                self.tell(name, "broadcast_sent", f"Broadcast sent. Hunters may strike {target['id']} once, between turns {t + MARK_DELAY} and {t + MARK_DELAY + MARK_TURNS - 1}. Rivals hear it at light speed.", star=target["id"])
                self.announce(origin, "broadcast", f"A galaxy-wide broadcast claims {target['id']} is inhabited. Hunters heard it too.", skip=(name,), star=target["id"])
                continue
            d = dist(origin, target)
            speed = {"colonize": SHIP, "missile": SLOW, "probe": SLOW}.get(k, LIGHT) * (1 + 0.2 * c["tech"]["drive"] if k in ("colonize", "missile", "probe") else 1)
            eta = max(2 if k == "missile" else 1, math.ceil(d / speed - 1e-9))
            via = self.stars[o["relay"]] if k == "beam" and o.get("relay") else None
            if via:
                eta = max(1, math.ceil(dist(origin, via) / SLOW - 1e-9)) + light_turns(dist(via, target))
            self.flight_no += 1
            f = {"id": f"F{self.flight_no}", "start": {"x": origin["x"], "y": origin["y"]}, "via": via and via["id"], "kind": k, "owner": name, "origin": origin["id"], "star": target["id"], "launched": t, "arrives": t + eta, "speed": speed}
            if k in ("strike", "missile"):
                f["power"] = 1 + c["tech"]["weapons"]
            if k == "beam":
                f.update(text=o["text"], signed=o.get("signed", "unsigned"), energy=o.get("energy", 0), intel=[dict(c["dossier"][x]) for x in o.get("intel", [])])
            if k in ("colonize", "decoy", "probe"):
                add(spend, origin["id"], cost / 10)
            else:
                add(flash, origin["id"], {"strike": 25, "missile": 3, "scan": 2, "beam": o.get("energy", 0) / 10}.get(k, 0))
            self.flights.append(f)
            what = {"colonize": "a colony ship", "beam": "a message"}.get(k, f"a {k}")
            log(f"{name} sends {what} from {origin['id']} to {target['id']}, arriving turn {t + eta}", kind=k, civ=name, origin=origin["id"], star=target["id"], arrives=t + eta,
                **({"message": o["text"], "signed": f["signed"], "energy": f["energy"], "intel": [x["star"] for x in f["intel"]]} if k == "beam" else {}))

    def land(self, arrivals, log):
        ships = {}
        for f in arrivals:
            if f["kind"] == "colonize":
                ships.setdefault(f["star"], []).append(f["owner"])
        for sid, owners in ships.items():
            s, names = self.stars[sid], sorted(set(owners))
            if not s["alive"]:
                for n in names:
                    self.tell(n, "colony_lost", f"Your ship reached {sid} and found only debris. It is lost.", star=sid)
                    self.learn(n, self.fact(s))
            elif s["owner"] is None and len(names) == 1:
                s.update(owner=names[0], fort=0, crippled_until=-1)
                self.tell(names[0], "colony", f"Colony established at {sid}.", star=sid)
                log(f"{names[0]} colonizes {sid}", kind="colony", civ=names[0], star=sid)
            elif s["owner"] is None:
                for n in names:
                    self.tell(n, "contact", f"Your ship met a ship of {' and '.join(x for x in names if x != n)} at {sid}. All were destroyed.", star=sid)
                log(f"Colony ships of {', '.join(names)} destroy each other at {sid}", kind="collision", star=sid)
            else:
                for n in names:
                    if n == s["owner"]:
                        self.tell(n, "colony_lost", f"A ship reached {sid}, which you already hold. It is absorbed.", star=sid)
                        continue
                    self.learn(n, self.fact(s))
                    self.tell(n, "contact", f"Your ship reached {sid} and was destroyed by its owner, {s['owner']}.", star=sid, civ=s["owner"])
                    self.tell(s["owner"], "contact", f"A colony ship of {n} blundered into {sid} and was destroyed. They know you are there.", star=sid, civ=n)
                    log(f"{n}'s colony ship is destroyed by {s['owner']} at {sid}", kind="contact", civ=n, star=sid)

    def impacts(self, arrivals, log):
        t, salvos = self.turn, {}
        for f in arrivals:
            if f["kind"] in ("strike", "missile"):
                salvos.setdefault((f["star"], f["owner"]), []).append(f)
        shots = [{"star": sid, "by": o, "power": max(f["power"] for f in fs) + len(fs) - 1, "from": fs[0]["origin"]} for (sid, o), fs in sorted(salvos.items())]
        for m in list(self.marks):
            if t > m["until"] or not self.stars[m["star"]]["alive"]:
                self.marks.remove(m)
            elif t >= m["from"] and self.rng(f"mark:{m['star']}").random() < MARK_CHANCE:
                owner = self.stars[m["star"]]["owner"]
                if owner and self.rng(f"evade:{m['star']}").random() < STEALTH_EVADE * self.civs[owner]["tech"]["stealth"]:
                    self.marks.remove(m)
                    self.tell(owner, "hunters_missed", f"Hunters came for {m['star']} and lost it in the dark. Your stealth held.", star=m["star"])
                    log(f"Hunters miss {m['star']} ({owner})", kind="evaded", star=m["star"], civ=owner)
                    continue
                shots.append({"star": m["star"], "by": None, "power": self.hunter_power(), "from": None})
                self.marks.remove(m)
        r = self.rng("sweep")
        if t >= self.sweep_start and r.random() < SWEEP_CHANCE:
            past = {s: sum(self.emission.get(t - k, {}).get(s, 0) for k in range(1, SWEEP_WINDOW + 1)) / SWEEP_WINDOW for s in self.stars}
            pool = {s: v ** 2 for s, v in past.items() if self.stars[s]["alive"] and v > 0}
            for _ in range(max(1, round(self.n / 3))):
                if pool:
                    sid = r.choices(list(pool), list(pool.values()))[0]
                    del pool[sid]
                    shots.append({"star": sid, "by": None, "power": self.hunter_power(), "from": None})
        doomed, crippled, chipped = {}, set(), set()
        for x in shots:                                         # all judged against defenses as they stood
            s, who = self.stars[x["star"]], x["by"] or "unknown hunters"
            if not s["alive"]:
                if x["by"]:
                    self.tell(x["by"], "strike_report", f"Your weapon passed through the debris of {s['id']}.", star=s["id"])
                continue
            d, owner = self.defense(s), s["owner"]
            result = "destroyed" if x["power"] > d else "crippled" if x["power"] == d else "withstood"
            {"destroyed": lambda: doomed.setdefault(s["id"], []).append(x), "crippled": lambda: crippled.add(s["id"]), "withstood": lambda: chipped.add(s["id"])}[result]()
            if owner:
                b = round(bearing(s, self.stars[x["from"]]) + self.rng(f"brg:{s['id']}:{who}").gauss(0, 5)) % 360 if x["from"] else None
                src = f"It came from bearing {b} (error sd 5)." if x["from"] else "It came from outside the known galaxy."
                what = {"destroyed": "was DESTROYED by", "crippled": "was CRIPPLED by", "withstood": "withstood"}[result]
                self.tell(owner, "struck", f"{s['id']} {what} a weapon of power {x['power']}. {src}", star=s["id"], result=result, power=x["power"], bearing=b)
                if x["by"] and x["by"] != owner:
                    for a, b2 in ((x["by"], owner), (owner, x["by"])):
                        if b2 in self.civs[a]["accords"]:
                            self.civs[a]["accords"].remove(b2)
                            self.tell(a, "accord", f"Your accord with {b2} is void: one of you has fired on the other.", civ=b2, active=False)
            if result != "destroyed":
                log(f"{s['id']} ({owner}) {'is crippled by' if result == 'crippled' else 'withstands'} power {x['power']} from {who}", kind="hit", star=s["id"], civ=x["by"], result=result)
        for sid in (crippled | chipped) - set(doomed):
            s = self.stars[sid]
            if sid in crippled:
                s.update(fort=0, crippled_until=t + CRIPPLED_TURNS - 1)
            else:
                s["fort"] = max(0, s["fort"] - 1)
        fallen = []
        for sid, xs in doomed.items():
            s, owner = self.stars[sid], self.stars[sid]["owner"]
            by = sorted({x["by"] or "unknown hunters" for x in xs})
            cap = self.is_capital(s)
            log(f"{sid} IS DESTROYED by {' and '.join(by)}" + (f", a {'CAPITAL' if cap else 'colony'} of {owner}" if owner else " (uninhabited)"),
                kind="destroyed", star=sid, victim=owner, capital=cap, by=by)
            if owner:
                for x in xs:
                    if x["by"] and x["by"] != owner:
                        self.civs[x["by"]]["kills"] += 2 if cap else 1
                if cap:
                    fallen.append(owner)
            s.update(alive=False, owner=None, fort=0, died=t)
            if owner:
                self.learn(owner, self.fact(s))
        for sid in doomed:
            self.announce(self.stars[sid], "star_destroyed", f"The light of {sid} went out. The star has been destroyed.", star=sid, fact=[self.fact(self.stars[sid])])
        for owner in fallen:
            c = self.civs[owner]
            old, c["capital"] = c["capital"], None
            for sid in c["deadman"]:
                self.mark(sid)
                log(f"{owner}'s dead man's switch exposes {sid}", kind="deadman_fired", civ=owner, star=sid)
                self.announce(self.stars[old], "broadcast", f"A dying world's dead man's switch claims {sid} is inhabited. Hunters heard it too.", star=sid)
            c["deadman"] = []

    def arrive(self, arrivals, log):
        t = self.turn
        for i, f in enumerate(arrivals):
            s, src, name, owner = self.stars[f["star"]], self.stars[f["origin"]], f["owner"], self.stars[f["star"]]["owner"]
            back = t + light_turns(dist(src, s))
            if f["kind"] == "decoy":
                s["decoy_until"] = max(s["decoy_until"], t + DECOY_TURNS - 1)
                if owner and owner != name:
                    self.tell(owner, "decoy_found", f"Something is imitating heavy activity at {s['id']}. It is a decoy, and hunters will see it. You can scrub it.", star=s["id"])
            elif f["kind"] == "probe" and s["alive"]:
                self.probes.append({"owner": name, "star": s["id"], "origin": src["id"], "until": t + PROBE_TURNS - 1})
            elif f["kind"] == "scan":
                self.tell_later(name, back, "scan_result", f"Scan of {s['id']}, as of turn {t}: {self.describe(s)}", fact=[self.fact(s)], **self.fact(s))
                if owner and owner != name:
                    b = round(bearing(s, src) + self.rng(f"scan:{i}").gauss(0, 8)) % 360
                    self.tell(owner, "scanned", f"{s['id']} was swept by an active scan from bearing {b} (error sd 8). Someone knows.", star=s["id"], bearing=b)
            elif f["kind"] == "beam" and owner and owner != name:
                src = self.stars[f["via"]] if f["via"] else src
                b, got = round(bearing(s, src) + self.rng(f"beam:{i}").gauss(0, 4)) % 360, math.floor(f["energy"] * GIFT_KEPT)
                self.tell(owner, "message", f"Tight beam received at {s['id']} from bearing {b} (error sd 4)." + (f" It carried {got} energy." if got else ""),
                          channel="beam", message=f["text"], signed=f["signed"], heard_at=s["id"], bearing=b, energy=got, certified_intel=f["intel"])
                self.civs[owner]["energy"] += got
                for x in f["intel"]:
                    self.learn(owner, x)

    def describe(self, s):
        if not s["alive"]:
            return "destroyed."
        return f"inhabited by {s['owner']}, {'capital' if self.is_capital(s) else 'colony'}, defense {self.defense(s)}." if s["owner"] else "uninhabited."

    def run_probes(self):
        t = self.turn
        for i, p in enumerate(list(self.probes)):
            s, near = self.stars[p["star"]], self.nearest(p["owner"], self.stars[p["star"]])
            if t > p["until"] or not self.civs[p["owner"]]["alive"] or s["owner"] == p["owner"]:
                self.probes.remove(p)
                continue
            if near:
                self.tell_later(p["owner"], t + light_turns(dist(near, s)), "probe_report", f"Probe at {s['id']}, as of turn {t}: {self.describe(s)}", fact=[self.fact(s)], **self.fact(s))
            if not s["alive"]:
                self.probes.remove(p)
            elif s["owner"] and self.rng(f"probe:{i}:{s['id']}").random() < 0.15 + 0.1 * self.civs[s["owner"]]["tech"]["sensors"]:
                b = round(bearing(s, self.stars[p["origin"]]) + self.rng(f"pb:{i}").gauss(0, 10)) % 360
                self.tell(s["owner"], "probe_found", f"You found and destroyed a spy probe at {s['id']}. It came from bearing {b} (error sd 10).", star=s["id"], bearing=b)
                self.probes.remove(p)

    def track(self):
        """Slow craft can be spotted when they pass near an inhabited star."""
        for i, f in enumerate(self.flights):
            gone = self.turn - f["launched"]
            if f["kind"] not in ("colonize", "missile") or gone < 1:
                continue
            a, b, pos = f["start"], self.stars[f["star"]], self.position(f, gone)
            for name in self.living():
                near = self.nearest(name, pos) if name != f["owner"] else None
                if not near or dist(near, pos) > TRACK_RANGE:
                    continue
                r = self.rng(f"track:{f['owner']}:{f['origin']}:{f['star']}:{f['launched']}:{i}:{name}")
                if r.random() < min(0.95, 0.4 + 0.12 * self.civs[name]["tech"]["sensors"]):
                    size, h = "large" if f["kind"] == "colonize" else "small", round(bearing(a, b) + r.gauss(0, 4)) % 360
                    x, y = round(pos["x"] + r.gauss(0, 1.5), 1), round(pos["y"] + r.gauss(0, 1.5), 1)
                    self.tell(name, "track", f"A {size} craft was tracked near ({x}, {y}) on turn {self.turn}, heading {h} at speed {f['speed']:g}.",
                              size=size, x=x, y=y, heading=h, speed=f["speed"], seen_on_turn=self.turn)

    # ---------- ending ----------
    def score(self, name):
        c = self.civs[name]
        if not c["alive"]:
            return 0.0
        return round(4 * len(self.owned(name)) + (10 if c["capital"] == c["home"] else 5 if c["capital"] else 0) + sum(c["tech"].values()) + 5 * c["kills"] + c["produced"] / 40 + c["energy"] / 40, 1)

    def check_end(self, log):
        alive = self.living()
        paired = len(alive) > 1 and all(b in self.civs[a]["accords"] for a in alive for b in alive if a != b)
        self.accord_run = self.accord_run + 1 if paired else 0
        res = None
        if len(alive) == 1:
            res = (alive, "last_standing")
        elif not alive:
            last = max(c["died"] for c in self.civs.values())
            tied = [n for n, c in self.civs.items() if c["died"] == last]
            best = max(self.civs[n]["last_score"] for n in tied)
            res = ([n for n in tied if self.civs[n]["last_score"] == best], "mutual_annihilation")
        elif self.victory == "accord" and self.accord_run >= ACCORD_TURNS and self.turn > ACCORD_FROM:
            res = (alive, "accord")
        elif self.turn > self.max_turns:
            best = max(map(self.score, alive))
            res = ([n for n in alive if self.score(n) == best], "score")
        if res:
            self.result = {"winners": res[0], "reason": res[1], "last_turn": self.turn - 1, "scores": {n: self.score(n) for n in self.civs},
                           "ranking": sorted(self.civs, key=lambda n: (n in res[0], self.civs[n]["alive"], self.civs[n]["died"] or 0, self.score(n) or self.civs[n]["last_score"]), reverse=True)}
            log(f"Game over: {', '.join(res[0])} ({res[1]})", kind="game_over")

    # ---------- views ----------
    def view(self, name):
        """Everything this civilization is entitled to know, and nothing else."""
        c, own, stars = self.civs[name], self.owned(name), []
        fog = 0.75 ** c["tech"]["sensors"] * (THIN_NOISE if self.turn > THIN_FROM * self.max_turns else 1)
        for s in self.stars.values():
            row = {k: s[k] for k in ("id", "x", "y", "type", "richness")}
            if s["owner"] == name:
                row.update(status="yours", capital=self.is_capital(s), defense=self.defense(s), fort=s["fort"], income=round(self.star_income(s), 1),
                           crippled_until=s["crippled_until"] if self.crippled(s) else None, decoy_until=s["decoy_until"] if s["decoy_until"] >= self.turn else None)
            else:
                dead = s["id"] in c["dead_stars"]
                row.update(status="destroyed" if dead else "unknown", dossier=c["dossier"].get(s["id"]))
                # Light that left a star before it died still arrives.
                if own and not (dead and self.turn - light_turns(dist(self.nearest(name, s), s)) > s["died"]):
                    near = self.nearest(name, s)
                    d = dist(near, s)
                    k, sd = light_turns(d), 4 * (0.5 + d / 50) * fog * (0.5 if s["id"] in c["listen"] else 1)
                    seen = self.emission.get(self.turn - k, {}).get(s["id"], 0) + s["natural"] + self.rng(f"obs:{name}:{s['id']}").gauss(0, sd)
                    row.update(nearest_own=near["id"], distance=round(d, 1), light_turns=k, ship_turns=max(1, math.ceil(d / (SHIP * (1 + 0.2 * c["tech"]["drive"])) - 1e-9)),
                               signal=round(seen, 1), signal_sd=round(sd, 2), signal_from_turn=self.turn - k)
            stars.append(row)
        return {"turn": self.turn, "max_turns": self.max_turns, "victory": self.victory, "sweep_start": self.sweep_start, "galaxy_size": self.side, "you": name, "alive": c["alive"],
                "rivals": [{"name": n, "extinct": not o["alive"], **({"offers_accord": name in o["accords"], "you_offer_accord": n in c["accords"]} if self.victory == "accord" else {})}
                           for n, o in self.civs.items() if n != name],
                "energy": c["energy"], "income": c["income"], "posture": c["posture"], "score": self.score(name), "capital": c["capital"],
                "tech": dict(c["tech"]), "research_progress": dict(c["progress"]),
                "next_level_cost": {f: LEVEL_COST[f] * (l + 1) if l < MAX_LEVEL[f] else None for f, l in c["tech"].items()}, "next_colony_cost": self.colony_cost(name),
                "deadman": list(c["deadman"]), "kills": c["kills"],
                "in_flight": [{k: f[k] for k in ("id", "kind", "origin", "star", "launched", "arrives")} for f in self.flights if f["owner"] == name],
                "events": list(c["inbox"]), "stars": stars}

    def snapshot(self, events, subs):
        """Complete record of a turn, for replays and permitted spectators."""
        self.history.append({
            "turn": self.turn - 1, "events": events,
            "stars": {k: {"owner": s["owner"], "alive": s["alive"], "fort": s["fort"], "capital": self.is_capital(s), "crippled": s["crippled_until"] >= self.turn - 1 >= 1,
                          "decoy": s["decoy_until"] >= self.turn - 1, "marked": any(m["star"] == k for m in self.marks),
                          "emission": round(self.emission.get(self.turn - 1, {}).get(k, 0), 2)} for k, s in self.stars.items()},
            "civs": {n: {"alive": c["alive"], "energy": c["energy"], "income": c["income"], "tech": dict(c["tech"]), "posture": c["posture"], "stars": len(self.owned(n)),
                         "score": self.score(n), "kills": c["kills"], "deadman": list(c["deadman"]), "accords": list(c["accords"]),
                         "intent": (subs.get(n) or {}).get("intent", ""), "orders": (subs.get(n) or {}).get("orders", [])} for n, c in self.civs.items()},
            "flights": [{k: f[k] for k in ("id", "kind", "start", "owner", "origin", "star", "launched", "arrives")} for f in self.flights]})
