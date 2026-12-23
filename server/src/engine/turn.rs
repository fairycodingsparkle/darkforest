//! Resolving one turn.
use super::orders::Plan;
use super::*;

const TRACK_RANGE: f64 = 1.5;
const PROBE_TURNS: u32 = 10;
const RELAY_TURNS: u32 = 40;

impl Game {
    /// Resolve the current turn. Submissions must have passed `check`; a missing one means no orders.
    pub fn resolve(&mut self, subs: &BTreeMap<Civ, Submission>) -> TurnRecord {
        assert!(!self.over(), "the match is over");
        let (t, n) = (self.turn, self.stars.len());
        if self.post_reports.is_none() {
            self.post_reports = Some(self.legacy_posts());
        }
        let (mut glow, mut log) = (vec![0.0; n], vec![]);
        for c in &mut self.civs {
            // A sleeper's news piles up until it wakes.
            if c.sleep.is_none() || c.events.len() > 300 {
                c.events.clear();
            }
            c.pointed.clear();
        }
        // 1. Orders, then standing orders whose news has arrived. Civilizations cannot affect each other here.
        for civ in 0..self.civs.len() {
            if !self.civs[civ].alive {
                continue;
            }
            if let Some(sub) = subs.get(&civ) {
                if !sub.intent.trim().is_empty() {
                    self.civs[civ].plan_turn = t;
                }
                for (i, o) in sub.orders.iter().enumerate() {
                    if let Ok(q) = self.quote(civ, o, &mut Plan::default())
                        && q.energy <= self.civs[civ].energy + 1e-9 {
                            self.perform(civ, o, &q, &format!("{civ}:{i}"), &mut glow, &mut log);
                        }
                }
                self.civs[civ].sleep = sub.sleep.clone();
            }
            self.fire_standing(civ, &mut glow, &mut log);
        }
        // 2. Weapons, then settlers, then everything else that arrives.
        let (landed, flying): (Vec<_>, Vec<_>) = std::mem::take(&mut self.craft).into_iter().partition(|c| c.arrives == t);
        self.craft = flying;
        self.strike(landed.iter().filter(|c| c.cargo == Cargo::Weapon), &mut glow, &mut log);
        self.settle(&landed, &mut log);
        self.arrive(&landed, &mut glow, &mut log);
        // 3. Every world pays, and the paid development earns energy and legacy.
        self.supply(&mut glow, &mut log);
        self.heat.push(glow.iter().map(|v| *v as f32).collect());
        self.watch_posts();
        self.track();
        self.survival(&mut log);
        // 4. Time passes, and light arrives.
        let record_heat = glow;
        self.turn += 1;
        self.post_reports.as_mut().unwrap().retain(|r| r.post.until >= self.turn && r.lost.is_none_or(|t| t > self.turn));
        self.deliver();
        self.survey();
        self.settle_outcome(t, &mut log);
        self.wake();
        self.record(t, subs, log, &record_heat)
    }

    fn fire_standing(&mut self, civ: Civ, glow: &mut [f64], log: &mut Vec<Log>) {
        let t = self.turn;
        for s in self.civs[civ].standing.clone() {
            if matches!(s.when, Condition::Turn { turn } if turn == t) {
                self.civs[civ].armed.push((t, s.name.clone()));
            }
        }
        let (now, later): (Vec<_>, Vec<_>) = std::mem::take(&mut self.civs[civ].armed).into_iter().partition(|(at, _)| *at <= t);
        self.civs[civ].armed = later;
        let mut speech = Plan::default();
        for (k, (_, name)) in now.into_iter().enumerate() {
            let Some(rule) = self.civs[civ].standing.iter().find(|s| s.name == name).cloned() else { continue };
            // Prior actions already changed the world and craft counts. Only speech limits span quotes.
            let mut plan = speech.clone();
            let result = if self.owner(rule.at) == Some(civ) { self.quote(civ, &Self::anchored(&rule), &mut plan) } else { Err(format!("{} is no longer yours.", rule.at)) };
            let text = match result {
                Ok(q) if q.energy <= self.civs[civ].energy + 1e-9 => {
                    if matches!(rule.then, Order::Speak(_)) {
                        speech = plan;
                    }
                    log.push(Log { kind: LogKind::Standing, text: format!("standing order \"{name}\" acts at {}", rule.at), civ: Some(civ), star: Some(rule.at), target: None, message: None, arrives: None });
                    self.perform(civ, &Self::anchored(&rule), &q, &format!("{civ}:s{k}"), glow, log);
                    if !rule.repeat {
                        self.civs[civ].standing.retain(|s| s.name != name);
                    }
                    format!("Your standing order \"{name}\" acted at {}.", rule.at)
                }
                Ok(_) => format!("Your standing order \"{name}\" could not act: not enough energy."),
                Err(e) => format!("Your standing order \"{name}\" could not act: {e}"),
            };
            self.civs[civ].events.push(Event::new(Kind::Standing, text).at(rule.at));
        }
    }

    /// Something happened at `place`; let the standing orders that wait for it hear about it at light speed.
    fn alert(&mut self, civ: Civ, place: Star, hit: impl Fn(&Condition) -> bool) {
        for s in self.civs[civ].standing.clone() {
            if hit(&s.when) && !self.civs[civ].armed.iter().any(|(_, n)| n == &s.name) {
                let wait = if s.at == place { 1 } else { self.delay(place, s.at) };
                self.civs[civ].armed.push((self.turn + wait, s.name));
            }
        }
    }

    fn strike<'a>(&mut self, weapons: impl Iterator<Item = &'a Craft>, glow: &mut [f64], log: &mut Vec<Log>) {
        for w in weapons {
            let mut r = self.rng(&format!("hit:{}:{}", w.owner, w.no));
            glow[w.to.i()] += 20.0;
            let from = w.via.unwrap_or(w.from);
            let seen = self.seen_from(w.to, from) + 5.0 * gauss(&mut r);
            let rules = &self.rules;
            let mut result = "Your weapon found nobody at its target.";
            if let Some(world) = self.stars[w.to.i()].world.clone() {
                let chance = (rules.hit + rules.hit_per_level * (w.weapons as f64 - self.civs[world.owner].tech[Field::Shielding.i()] as f64) - rules.hit_per_fort * world.forts as f64).clamp(0.05, 0.95);
                let lost = r.random::<f64>() < chance;
                let (v, to) = (world.owner, w.to);
                if lost {
                    self.lose_settlement(to, true);
                    let f = self.fact(to);
                    self.learn(v, f);
                    result = "Your weapon destroyed the world at its target.";
                } else {
                    let x = self.stars[to.i()].world.as_mut().unwrap();
                    x.development = (x.development / 2).max(1);
                    x.active = x.active.min(x.development);
                    x.forts = (x.forts - 1).max(0);
                    result = "Your weapon struck, and the world at its target survived, damaged.";
                }
                let (kind, text) = if lost { (Kind::WorldLost, format!("{to} was destroyed by a weapon.")) } else { (Kind::Struck, format!("{to} was struck by a weapon and survived with half its development.")) };
                self.civs[v].events.push(Event::new(kind, text).at(to).from_bearing(seen, 5));
                self.alert(v, to, |c| match c {
                    Condition::Struck { world } => world.is_none_or(|x| x == to),
                    Condition::WorldLost { world } => lost && world.is_none_or(|x| x == to),
                    _ => false,
                });
                log.push(Log { kind: if lost { LogKind::Destroyed } else { LogKind::Strike }, text: if lost { format!("destroys {to}") } else { format!("strikes {to}, which survives") }, civ: Some(w.owner), star: Some(to), target: Some(v), message: None, arrives: None });
            }
            if let Some(near) = self.nearest(w.owner, w.to) {
                self.mail.push(Mail { at: self.turn + self.delay(near, w.to), to: w.owner, heard: Some(near), origin: None, event: Some(Event::new(Kind::Impact, format!("{} ({})", result, w.to)).at(w.to)), fact: None });
            }
        }
    }

    fn lose_settlement(&mut self, star: Star, destroyed: bool) {
        let world = self.stars[star.i()].world.take().unwrap();
        if self.rules.archaeology {
            self.ruins.insert(star, Ruins { turn: self.turn, destroyed, forts: world.forts });
        }
    }

    fn settle(&mut self, landed: &[Craft], log: &mut Vec<Log>) {
        let mut by_star: BTreeMap<Star, Vec<&Craft>> = BTreeMap::new();
        for c in landed.iter().filter(|c| c.cargo == Cargo::Settlers) {
            by_star.entry(c.to).or_default().push(c);
        }
        for (s, ships) in by_star {
            let mut owners: Vec<Civ> = ships.iter().map(|c| c.owner).collect();
            owners.sort_unstable();
            owners.dedup();
            let holder = self.owner(s);
            if holder.is_none() && owners.len() > 1 {
                for &c in &owners {
                    self.report(c, s, Event::new(Kind::SettlersLost, format!("Your settlers met others arriving at {s}. Nobody survived.")).at(s), None);
                }
                log.push(Log { kind: LogKind::Contact, text: format!("rival settlers destroy each other at {s}"), civ: Some(owners[0]), star: Some(s), target: Some(owners[1]), message: None, arrives: None });
                continue;
            }
            for ship in ships {
                let c = ship.owner;
                match self.owner(s) {
                    Some(o) if o == c && !self.can_supply(c, s) => {
                        self.civs[c].events.push(Event::new(Kind::SettlersLost, format!("Your settlers found {s} exhausted and could not stay.")).at(s));
                    }
                    Some(o) if o == c => {
                        let w = self.stars[s.i()].world.as_mut().unwrap();
                        w.development = (w.development + 1).min(MAX_DEVELOPMENT);
                        self.civs[c].events.push(Event::new(Kind::Settled, format!("More settlers join {s}.")).at(s));
                    }
                    Some(o) => {
                        let f = self.fact(s);
                        self.report(c, s, Event::new(Kind::SettlersLost, format!("Your settlers reached {s}. Somebody lives there, and the ship was destroyed.")).at(s), Some(f));
                        let b = self.seen_from(s, ship.via.unwrap_or(ship.from)) + 5.0 * gauss(&mut self.rng(&format!("contact:{c}:{}", ship.no)));
                        self.civs[o].events.push(Event::new(Kind::Contact, format!("A foreign settler ship reached {s} and was destroyed. Its people know you are here.")).at(s).from_bearing(b, 5));
                        log.push(Log { kind: LogKind::Contact, text: format!("loses settlers at {s}"), civ: Some(c), star: Some(s), target: Some(o), message: None, arrives: None });
                    }
                    None if self.stars[s.i()].matter < self.rules.life_support + 1 => {
                        self.report(c, s, Event::new(Kind::SettlersLost, format!("Your settlers found {s} exhausted and could not stay.")).at(s), None);
                    }
                    None => {
                        // Send the find to the nearest pre-existing world before adding the colony.
                        if self.rules.archaeology && let Some(r) = self.ruins.remove(&s) && r.turn < self.turn {
                            let cause = if r.destroyed { "destroyed by a weapon" } else { "abandoned after a supply failure" };
                            let text = format!("Settlers at {s} recovered a record dated turn {}. The settlement was {cause}. It had {} fortifications.", r.turn, r.forts);
                            self.report(c, s, Event::new(Kind::Report, text).at(s), None);
                        }
                        self.stars[s.i()].world = Some(World { owner: c, development: 1, limit: None, forts: 0, active: 0, supplied: true });
                        let civ = &mut self.civs[c];
                        civ.facts.remove(&s);
                        if civ.homeless.take().is_some() || civ.capital.is_none() {
                            civ.capital = Some(s);
                        }
                        civ.events.push(Event::new(Kind::Settled, format!("Settlers founded a world at {s}.")).at(s));
                        log.push(Log { kind: LogKind::Settle, text: format!("settles {s}"), civ: Some(c), star: Some(s), target: None, message: None, arrives: None });
                    }
                }
            }
        }
    }

    /// News for a civilization from a distant star, once the light gets home.
    fn report(&mut self, civ: Civ, from: Star, event: Event, fact: Option<Fact>) -> u32 {
        let near = self.nearest(civ, from);
        let at = self.turn + near.map_or(1, |n| self.delay(n, from));
        self.mail.push(Mail { at, to: civ, heard: near, origin: None, event: Some(event), fact });
        at
    }

    fn report_post(&mut self, p: &Post, cargo: Cargo, ready: u32) {
        let post = PostView { star: p.star, until: p.until };
        self.post_reports.as_mut().unwrap().push(PostReport { owner: p.owner, cargo, post, ready, lost: None });
    }

    fn arrive(&mut self, landed: &[Craft], glow: &mut [f64], log: &mut Vec<Log>) {
        let t = self.turn;
        for c in landed {
            let post = Post { owner: c.owner, star: c.to, until: t, last: None, from: c.via.unwrap_or(c.from) };
            match c.cargo {
                Cargo::Probe => self.probes.push(Post { until: t + PROBE_TURNS - 1, ..post }),
                Cargo::Relay if self.owner(c.to).is_none_or(|o| o == c.owner) => {
                    self.relays.retain(|r| !(r.owner == c.owner && r.star == c.to));
                    let post = Post { until: t + RELAY_TURNS, ..post };
                    let ready = self.report(c.owner, c.to, Event::new(Kind::RelayReady, format!("Your relay at {} works until turn {}.", c.to, t + RELAY_TURNS)).at(c.to), None);
                    self.report_post(&post, Cargo::Relay, ready);
                    self.relays.push(post);
                }
                Cargo::Relay => {
                    let o = self.owner(c.to).unwrap();
                    self.civs[o].events.push(Event::new(Kind::Contact, format!("A foreign relay arrived at {} and was dismantled.", c.to)).at(c.to));
                }
                _ => continue,
            }
            log.push(Log { kind: LogKind::Post, text: format!("a {} reaches {}", c.cargo, c.to), civ: Some(c.owner), star: Some(c.to), target: None, message: None, arrives: None });
        }
        self.relays.retain(|r| r.until >= t);
        let (now, later): (Vec<_>, Vec<_>) = std::mem::take(&mut self.signals).into_iter().partition(|s| s.at == t);
        self.signals = later;
        for s in now {
            let there = self.owner(s.to);
            match s.what {
                SignalKind::Burn(h) => glow[s.to.i()] += h,
                SignalKind::Ping => {
                    let f = self.fact(s.to);
                    let what = if f.inhabited { format!("inhabited, development {}", f.development) } else { "nobody lives there".into() };
                    let mut e = Event::new(Kind::Report, format!("Ping of {}, as of turn {t}: {what}, {} matter left.", s.to, f.matter)).at(s.to);
                    e.fact = Some(f.clone());
                    self.mail.push(Mail { at: t + self.delay(s.origin, s.to), to: s.from, heard: Some(s.origin), origin: None, event: Some(e), fact: Some(f) });
                    if let Some(o) = there.filter(|o| *o != s.from) {
                        let b = self.seen_from(s.to, s.origin) + 8.0 * gauss(&mut self.rng(&format!("ping:{}:{}", s.from, s.no)));
                        self.civs[o].events.push(Event::new(Kind::Pinged, format!("{} was scanned by somebody.", s.to)).at(s.to).from_bearing(b, 8));
                        self.alert(o, s.to, |c| matches!(c, Condition::Pinged { world } if world.is_none_or(|w| w == s.to)));
                    }
                }
                SignalKind::Beam(m) => {
                    let Some(o) = there else {
                        // Nobody lives there, but a relay passes on what it hears.
                        let owners: Vec<Civ> = self.relays.iter().filter(|r| r.star == s.to && r.owner != s.from).map(|r| r.owner).collect();
                        for o in owners {
                            let Some(near) = self.nearest(o, s.to) else { continue };
                            let mut e = Event::new(Kind::Message, format!("A beam received by your relay at {}.", s.to)).at(s.to).from_bearing(self.seen_from(s.to, s.origin) + 4.0 * gauss(&mut self.rng(&format!("beam:{}:{}:{o}", s.from, s.no))), 4);
                            e.message = Some(m.clone());
                            self.mail.push(Mail { at: t + self.delay(s.to, near), to: o, heard: Some(near), origin: Some(s.origin), event: Some(e), fact: None });
                        }
                        continue;
                    };
                    if o == s.from {
                        continue;
                    }
                    let b = self.seen_from(s.to, s.origin) + 4.0 * gauss(&mut self.rng(&format!("beam:{}:{}", s.from, s.no)));
                    let mut e = Event::new(Kind::Message, format!("A beam received at {}.", s.to)).at(s.to).from_bearing(b, 4);
                    e.message = Some(m);
                    self.hear(o, s.to, Some(s.origin), e);
                }
            }
        }
    }

    /// A message reaches a civilization at one of its worlds.
    fn hear(&mut self, civ: Civ, at: Star, origin: Option<Star>, e: Event) {
        if let Some(m) = &e.message {
            if let Some(from) = origin {
                self.civs[civ].contacts.insert(m.identity.clone(), from);
            }
            for r in &m.readings {
                if let Some(f) = &r.fact {
                    self.learn(civ, f.clone());
                }
            }
            for b in &m.blueprints {
                let c = &mut self.civs[civ];
                if b.level > c.tech[b.field.i()] && !c.blueprints.contains(b) {
                    c.blueprints.retain(|x| x.field != b.field || x.level > b.level);
                    c.blueprints.push(b.clone());
                }
            }
            let (who, gift) = (m.identity.clone(), !m.blueprints.is_empty());
            self.alert(civ, at, |c| matches!(c, Condition::MessageFrom { identity, with_blueprint } if *identity == who && (gift || !with_blueprint)));
        }
        self.civs[civ].events.push(e);
    }

    fn learn(&mut self, civ: Civ, f: Fact) {
        let known = &mut self.civs[civ].facts;
        if known.get(&f.star).is_none_or(|k| k.turn <= f.turn) {
            known.insert(f.star, f);
        }
    }

    fn supply(&mut self, glow: &mut [f64], log: &mut Vec<Log>) {
        let t = self.turn;
        for civ in 0..self.civs.len() {
            if !self.civs[civ].alive {
                continue;
            }
            let mine = self.worlds(civ);
            // Even a destroyed capital anchors distances until this turn’s upkeep is paid.
            let (mut total, mut income) = (0, 0.0);
            let yields = self.rules.energy_per_development * (1.0 + 0.12 * self.civs[civ].tech[Field::Industry.i()] as f64);
            let cool = self.coolness(civ);
            let ups: Vec<i32> = mine.iter().map(|s| self.upkeep(civ, *s)).collect();
            let mut failed = vec![];
            for (&s, &up) in mine.iter().zip(&ups) {
                let place = &mut self.stars[s.i()];
                let w = place.world.as_mut().unwrap();
                w.supplied = place.matter > up;
                if w.supplied {
                    w.active = w.development.min(w.limit.unwrap_or(MAX_DEVELOPMENT)).min(place.matter - up);
                    place.matter -= up + w.active;
                    total += w.active;
                    let made = w.active as f64 * yields;
                    income += made;
                    glow[s.i()] += self.rules.life_support as f64 + made * cool;
                } else {
                    w.active = 0;
                    w.development -= 1;
                    glow[s.i()] += self.rules.life_support as f64;
                    failed.push(s);
                }
            }
            for s in &failed {
                let gone = self.stars[s.i()].world.as_ref().unwrap().development <= 0;
                if gone {
                    self.lose_settlement(*s, false);
                    let f = self.fact(*s);
                    self.learn(civ, f);
                    log.push(Log { kind: LogKind::Starved, text: format!("abandons {s}, which has run dry"), civ: Some(civ), star: Some(*s), target: None, message: None, arrives: None });
                }
                let text = if gone { format!("{s} ran out of matter and stands empty.") } else { format!("{s} cannot pay its upkeep and is shrinking.") };
                self.civs[civ].events.push(Event::new(Kind::Supply, text).at(*s));
            }
            let c = &mut self.civs[civ];
            c.energy += income;
            c.income = income;
            c.legacy_last = (total as f64).sqrt();
            c.legacy += c.legacy_last;
            if total > 0 {
                c.last_supplied = t;
            }
            if c.capital.is_none_or(|cap| !mine.contains(&cap) || failed.contains(&cap)) {
                let left = self.worlds(civ);
                self.pick_capital(civ, &left, log);
            }
        }
    }

    /// The most developed supplied world leads, then the one with most matter, then the lowest number. A failing capital keeps its title only if nobody can take over.
    fn pick_capital(&mut self, civ: Civ, among: &[Star], log: &mut Vec<Log>) {
        let best = |need: bool| {
            among.iter().copied().filter(|s| self.stars[s.i()].world.as_ref().is_some_and(|w| w.supplied || !need)).max_by_key(|s| {
                let p = &self.stars[s.i()];
                (p.world.as_ref().unwrap().development, p.matter, std::cmp::Reverse(s.0))
            })
        };
        let Some(new) = best(true).or_else(|| best(false)) else { return };
        if self.civs[civ].capital != Some(new) {
            self.civs[civ].capital = Some(new);
            self.civs[civ].events.push(Event::new(Kind::Capital, format!("{new} is now your capital.")).at(new));
            log.push(Log { kind: LogKind::Capital, text: format!("moves its capital to {new}"), civ: Some(civ), star: Some(new), target: None, message: None, arrives: None });
        }
    }

    fn watch_posts(&mut self) {
        let t = self.turn;
        for mut p in std::mem::take(&mut self.probes) {
            if p.until < t || !self.civs[p.owner].alive {
                continue;
            }
            let f = self.fact(p.star);
            let news = p.last.as_ref().is_none_or(|l| (l.inhabited, l.development, l.forts) != (f.inhabited, f.development, f.forts));
            let mut e = Event::new(Kind::Report, format!("Probe at {}, as of turn {t}: {}, {} matter left.", p.star, if f.inhabited { format!("inhabited, development {} with {} active", f.development, f.active) } else { "nobody lives here".into() }, f.matter)).at(p.star);
            e.fact = Some(f.clone());
            if let Some(near) = self.nearest(p.owner, p.star) {
                let at = t + self.delay(near, p.star);
                if p.last.is_none() {
                    self.report_post(&p, Cargo::Probe, at);
                }
                self.mail.push(Mail { at, to: p.owner, heard: Some(near), origin: None, event: news.then_some(e), fact: Some(f.clone()) });
            }
            p.last = Some(f);
            if let Some(o) = self.owner(p.star).filter(|o| *o != p.owner) {
                let mut r = self.rng(&format!("probe:{}:{}:{}", p.owner, p.star, p.until));
                if r.random::<f64>() < 0.12 + 0.05 * self.civs[o].tech[Field::Sensing.i()] as f64 {
                    let b = self.seen_from(p.star, p.from) + 10.0 * gauss(&mut r);
                    self.civs[o].events.push(Event::new(Kind::Contact, format!("You found and destroyed a foreign probe at {}.", p.star)).at(p.star).from_bearing(b, 10));
                    let lost = self.report(p.owner, p.star, Event::new(Kind::ProbeLost, format!("Your probe at {} has gone silent.", p.star)).at(p.star), None);
                    if let Some(r) = self.post_reports.as_mut().unwrap().iter_mut().find(|r| r.owner == p.owner && r.cargo == Cargo::Probe && r.post.star == p.star && r.post.until == p.until && r.lost.is_none()) {
                        r.lost = Some(lost);
                    }
                    continue;
                }
            }
            self.probes.push(p);
        }
    }

    /// Where a craft is after some turns of flight, and which way it is going.
    pub fn position(&self, c: &Craft, turns: u32) -> (f64, f64, f64) {
        let mut left = turns as f64 * c.speed.light();
        let stops: Vec<Star> = [Some(c.from), c.via, Some(c.to)].into_iter().flatten().collect();
        for leg in stops.windows(2) {
            let (a, b, d) = (&self.stars[leg[0].i()], &self.stars[leg[1].i()], self.distance(leg[0], leg[1]));
            if left <= d {
                let q = left / d.max(1e-9);
                return (a.x + (b.x - a.x) * q, a.y + (b.y - a.y) * q, bearing(a.x, a.y, b.x, b.y));
            }
            left -= d;
        }
        let b = &self.stars[c.to.i()];
        (b.x, b.y, 0.0)
    }

    fn track(&mut self) {
        let homes: Vec<(Civ, Star)> = (0..self.stars.len() as u16).map(Star).filter_map(|s| self.owner(s).map(|o| (o, s))).collect();
        for c in self.craft.clone() {
            if c.launched == self.turn {
                continue;
            }
            let (x, y, h) = self.position(&c, self.turn - c.launched);
            let mut near: BTreeMap<Civ, (f64, Star)> = BTreeMap::new();
            for &(o, s) in &homes {
                let d = (self.stars[s.i()].x - x).hypot(self.stars[s.i()].y - y);
                if o != c.owner && d <= TRACK_RANGE && near.get(&o).is_none_or(|n| d < n.0) {
                    near.insert(o, (d, s));
                }
            }
            for (o, (d, s)) in near {
                let mut r = self.rng(&format!("track:{}:{}:{o}", c.owner, c.no));
                if r.random::<f64>() >= 0.3 + 0.1 * self.civs[o].tech[Field::Sensing.i()] as f64 {
                    continue;
                }
                let size = if c.cargo == Cargo::Settlers { "large" } else { "small" };
                let mut e = Event::new(Kind::CraftSpotted, format!("A {size} foreign craft was spotted near {s} on turn {}, moving at {} of light speed.", self.turn, c.speed.light())).at(s);
                (e.x, e.y) = (Some(round(x + 0.1 * gauss(&mut r), 2)), Some(round(y + 0.1 * gauss(&mut r), 2)));
                (e.heading, e.speed) = (Some(((h + 4.0 * gauss(&mut r)).round() as i32).rem_euclid(360)), Some(c.speed.light()));
                self.mail.push(Mail { at: self.turn + light(d), to: o, heard: Some(s), origin: None, event: Some(e), fact: None });
            }
        }
    }

    fn survival(&mut self, log: &mut Vec<Log>) {
        let t = self.turn;
        for civ in 0..self.civs.len() {
            if !self.civs[civ].alive || !self.worlds(civ).is_empty() {
                continue;
            }
            let since = *self.civs[civ].homeless.get_or_insert(t);
            self.civs[civ].capital = None;
            let hope = self.craft.iter().any(|c| c.owner == civ && c.cargo == Cargo::Settlers && c.arrives <= since + RESCUE_TURNS);
            if hope {
                if since == t {
                    self.civs[civ].events.push(Event::new(Kind::Homeless, format!("Your last world is gone. Settlers in flight can still save you until turn {}.", since + RESCUE_TURNS)));
                    log.push(Log { kind: LogKind::Homeless, text: "has lost its last world".into(), civ: Some(civ), star: None, target: None, message: None, arrives: None });
                }
                continue;
            }
            let c = &mut self.civs[civ];
            (c.alive, c.died, c.sleep) = (false, Some(t), None);
            // Settlers who come too late found nothing. Weapons already in flight fly on.
            self.craft.retain(|k| k.owner != civ || k.cargo == Cargo::Weapon);
            let c = &mut self.civs[civ];
            c.events.push(Event::new(Kind::Extinct, "Your civilization is extinct."));
            log.push(Log { kind: LogKind::Extinct, text: "is extinct".into(), civ: Some(civ), star: None, target: None, message: None, arrives: None });
        }
    }

    fn deliver(&mut self) {
        let (now, later): (Vec<_>, Vec<_>) = std::mem::take(&mut self.mail).into_iter().partition(|m| m.at <= self.turn);
        self.mail = later;
        for m in now {
            if !self.civs[m.to].alive {
                continue;
            }
            if let Some(f) = m.fact {
                self.learn(m.to, f);
            }
            if let Some(e) = m.event {
                // Standing orders count from the turn that just ended, when the news arrived.
                self.turn -= 1;
                if let (Kind::CraftSpotted, Some(s)) = (e.kind, m.heard) {
                    self.alert(m.to, s, |c| matches!(c, Condition::CraftSpotted));
                }
                self.hear(m.to, m.heard.unwrap_or(Star(0)), m.origin, e);
                self.turn += 1;
            }
        }
    }

    /// Everyone looks at every star and folds the new light into a running average.
    fn survey(&mut self) {
        for civ in 0..self.civs.len() {
            let mine = self.worlds(civ);
            if !self.civs[civ].alive || mine.is_empty() {
                continue;
            }
            let noise = self.rules.noise * 0.85f64.powi(self.civs[civ].tech[Field::Sensing.i()] as i32);
            let mut r = self.rng(&format!("survey:{civ}"));
            let mut fresh = vec![];
            for i in 0..self.stars.len() {
                let s = Star(i as u16);
                let z = gauss(&mut r);
                let d = mine.iter().map(|m| self.distance(*m, s)).fold(f64::MAX, f64::min);
                let from = self.turn as i64 - light(d) as i64;
                if from < 1 || self.owner(s) == Some(civ) {
                    continue;
                }
                let sd = noise * d.max(0.5) * if self.civs[civ].pointed.contains(&s) { 0.5 } else { 1.0 };
                let seen = self.heat[from as usize][i] as f64 + sd * z;
                let (keep, detect) = (self.rules.memory, self.rules.detect);
                let c = &mut self.civs[civ];
                let e = &mut c.evidence[i];
                *e = Evidence { weight: e.weight * keep + sd.powi(-2), sum: e.sum * keep + seen * sd.powi(-2) };
                let hot = is_hot(e, detect);
                if hot && !c.found[i] {
                    fresh.push(s);
                }
                // Forget only once the signal has clearly gone, so that it does not flicker.
                c.found[i] = hot || (c.found[i] && e.sum / e.weight * e.weight.sqrt() > detect * 0.6);
            }
            for s in fresh {
                self.civs[civ].events.push(Event::new(Kind::Discovery, format!("{s} now looks inhabited.")).at(s));
            }
            let c = &self.civs[civ];
            let hot: Vec<(Star, f64)> = c.standing.iter().filter_map(|r| match r.when { Condition::HeatAbove { star, heat } if c.evidence[star.i()].weight > 0.0 => Some((star, heat)), _ => None }).collect();
            for (star, _) in hot {
                let e = self.civs[civ].evidence[star.i()];
                let near = self.nearest(civ, star).unwrap();
                self.turn -= 1;
                self.alert(civ, near, |c| matches!(c, Condition::HeatAbove { star: s, heat } if *s == star && e.sum / e.weight > *heat));
                self.turn += 1;
            }
        }
    }

    fn settle_outcome(&mut self, t: u32, log: &mut Vec<Log>) {
        let alive: Vec<Civ> = (0..self.civs.len()).filter(|c| self.civs[*c].alive).collect();
        let last = t == self.rules.turns;
        if !last && alive.len() > 1 {
            return;
        }
        let qualified: Vec<bool> = self.civs.iter().map(|c| c.alive && c.homeless.is_none() && c.last_supplied == t).collect();
        let any = qualified.contains(&true) || (!last && alive.len() == 1);
        let mut luck: Vec<u64> = vec![];
        let mut r = self.rng("tie");
        for _ in &self.civs {
            luck.push(r.random());
        }
        let development: Vec<i32> = (0..self.civs.len()).map(|c| self.worlds(c).iter().map(|s| self.stars[s.i()].world.as_ref().unwrap().active).sum()).collect();
        let mut ranking: Vec<Civ> = (0..self.civs.len()).collect();
        ranking.sort_by(|&a, &b| {
            let (x, y) = (&self.civs[a], &self.civs[b]);
            let standing = |c: Civ| qualified[c] || (!last && self.civs[c].alive);
            let order = standing(b).cmp(&standing(a));
            let rest = if standing(a) && standing(b) { y.legacy.total_cmp(&x.legacy).then(development[b].cmp(&development[a])) } else { y.last_supplied.cmp(&x.last_supplied).then(y.legacy.total_cmp(&x.legacy)) };
            order.then(rest).then(luck[b].cmp(&luck[a]))
        });
        let ending = if !any { Ending::NoSurvivor } else if last { Ending::FinalTurn } else { Ending::LastAlive };
        log.push(Log { kind: LogKind::End, text: "wins".into(), civ: Some(ranking[0]), star: None, target: None, message: None, arrives: None });
        self.outcome = Some(Outcome { winner: ranking[0], ending, last_turn: t, ranking, legacy: self.civs.iter().map(|c| round(c.legacy, 2)).collect(), qualified });
    }

    fn wake(&mut self) {
        let (now, detect) = (self.turn, 5);
        for civ in 0..self.civs.len() {
            let soon = self.worlds(civ).iter().any(|s| self.turns_left(civ, *s) < detect);
            let c = &mut self.civs[civ];
            let Some(s) = &c.sleep else { continue };
            let on = |w: Wake| s.wake_on.contains(&w);
            let woken = now >= s.until || (soon && on(Wake::Supply)) || c.events.iter().any(|e| match e.kind {
                Kind::Struck | Kind::WorldLost | Kind::Homeless => on(Wake::Struck),
                Kind::Pinged | Kind::Contact => on(Wake::Pinged),
                Kind::CraftSpotted => on(Wake::Craft),
                Kind::Supply => on(Wake::Supply),
                Kind::Discovery => on(Wake::Discovery),
                Kind::Message => on(Wake::Message) || e.message.as_ref().is_some_and(|m| s.wake_from.contains(&m.identity)),
                _ => false,
            });
            if woken {
                c.sleep = None;
            }
        }
    }
}

fn is_hot(e: &Evidence, detect: f64) -> bool {
    e.weight > 0.0 && e.sum / e.weight.sqrt() > detect && e.sum / e.weight > 1.5
}
