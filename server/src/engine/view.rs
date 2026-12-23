//! What each side is allowed to see.
use super::*;

const NEARBY: usize = 24;

impl Game {
    /// Turns a world can keep one development running at its current rate.
    pub fn turns_left(&self, civ: Civ, s: Star) -> u32 {
        let up = self.upkeep(civ, s);
        let p = &self.stars[s.i()];
        let w = p.world.as_ref().unwrap();
        let rate = up + w.development.min(w.limit.unwrap_or(MAX_DEVELOPMENT));
        if p.matter <= up { 0 } else { (p.matter / rate.max(1)).max(1) as u32 }
    }

    /// Every star a civilization does not hold, as its telescopes and facts show it.
    pub fn survey_of(&self, civ: Civ) -> Vec<StarView> {
        let mine = self.worlds(civ);
        if mine.is_empty() {
            return vec![];
        }
        let c = &self.civs[civ];
        (0..self.stars.len()).map(|i| Star(i as u16)).filter(|s| self.owner(*s) != Some(civ)).map(|s| {
            let (nearest, d) = mine.iter().map(|m| (*m, self.distance(*m, s))).min_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
            let e = c.evidence[s.i()];
            let (heat, error) = if e.weight > 0.0 { (e.sum / e.weight, e.weight.powf(-0.5)) } else { (0.0, 99.0) };
            let guess = if c.found[s.i()] { Guess::Likely } else if error < 1.0 && heat < 1.5 { Guess::Quiet } else { Guess::Unclear };
            let p = &self.stars[s.i()];
            StarView { star: s, x: p.x, y: p.y, distance: round(d, 2), nearest, heat: round(heat, 2), error: round(error, 2), guess, fact: c.facts.get(&s).cloned() }
        }).collect()
    }

    pub(super) fn known_posts(&self, civ: Civ, cargo: Cargo) -> Vec<PostView> {
        let legacy;
        let reports = match &self.post_reports {
            Some(reports) => reports,
            None => {
                legacy = self.legacy_posts();
                &legacy
            }
        };
        let mut posts: Vec<PostView> = vec![];
        for r in reports {
            if r.owner != civ || r.cargo != cargo || r.ready > self.turn || r.post.until < self.turn || r.lost.is_some_and(|t| t <= self.turn) {
                continue;
            }
            // A replacement only extends the known lifetime once its own report arrives.
            if cargo == Cargo::Relay {
                posts.retain(|p| p.star != r.post.star);
            }
            posts.push(r.post.clone());
        }
        posts
    }

    /// The briefing for the turn now being decided. This and `survey_of` are the only ways information reaches a player.
    pub fn briefing(&self, civ: Civ) -> Briefing {
        let c = &self.civs[civ];
        let cool = self.heat.last().unwrap();
        let worlds: Vec<WorldView> = self.worlds(civ).into_iter().map(|s| {
            let p = &self.stars[s.i()];
            let w = p.world.as_ref().unwrap();
            WorldView { star: s, x: p.x, y: p.y, capital: c.capital == Some(s), development: w.development, active: w.active, active_limit: w.limit, forts: w.forts, matter: p.matter, upkeep: self.upkeep(civ, s), turns_left: self.turns_left(civ, s), supplied: w.supplied, heat: round(cool[s.i()] as f64, 1) }
        }).collect();
        let mut nearby = self.survey_of(civ);
        nearby.sort_by(|a, b| a.distance.total_cmp(&b.distance));
        let mut rank = 0;
        nearby.retain(|s| {
            rank += 1;
            rank <= NEARBY || (rank <= 200 && s.guess == Guess::Likely) || s.fact.as_ref().is_some_and(|f| f.inhabited)
        });
        nearby.truncate(60);
        let tech = Field::ALL.into_iter().map(|f| {
            let level = c.tech[f.i()];
            (f, TechView { level, progress: round(c.progress[f.i()], 1), next_cost: self.next_cost(civ, f), blueprint: c.blueprints.iter().any(|b| b.field == f && b.level > level) })
        }).collect();
        Briefing {
            turn: self.turn, turns: self.rules.turns, alive: c.alive, urgent: self.urgent(civ, &worlds), events: c.events.clone(), energy: spendable(c.energy), income: round(c.income, 1), legacy: round(c.legacy, 2), legacy_last_turn: round(c.legacy_last, 2),
            capital: c.capital, rescue_until: c.homeless.filter(|_| c.alive).map(|h| h + RESCUE_TURNS), tech, worlds, nearby,
            craft: self.craft.iter().filter(|k| k.owner == civ).map(|k| CraftView { id: format!("C{}", k.no), cargo: k.cargo, from: k.from, to: k.to, launched: k.launched, arrives: k.arrives }).collect(),
            probes: self.known_posts(civ, Cargo::Probe), relays: self.known_posts(civ, Cargo::Relay), standing: c.standing.clone(), identities: c.aliases.iter().map(|a| self.identity(civ, a)).collect(), contacts: c.contacts.keys().cloned().collect(), next_settlers_surcharge: self.surcharge(civ, 0),
        }
    }

    fn urgent(&self, civ: Civ, worlds: &[WorldView]) -> Vec<String> {
        let c = &self.civs[civ];
        let mut out = vec![];
        if let (Some(h), true) = (c.homeless, c.alive) {
            out.push(format!("You have no world. Settlers must land by turn {}.", h + RESCUE_TURNS));
        }
        for e in &c.events {
            if matches!(e.kind, Kind::Struck | Kind::WorldLost | Kind::Pinged | Kind::CraftSpotted | Kind::Contact) {
                out.push(e.text.clone());
            }
        }
        for w in worlds {
            if !w.supplied || w.turns_left < 12 && self.turn + w.turns_left < self.rules.turns {
                out.push(format!("{} runs out of matter in about {} turns.", w.star, if w.supplied { w.turns_left } else { 0 }));
            }
        }
        out.truncate(12);
        if self.plan_due(civ) {
            out.push("Explain your plan in `intent` this turn.".into());
        }
        out
    }

    /// Agents say what they are planning at least every PLAN_TURNS turns, so that a match can be followed.
    pub fn plan_due(&self, civ: Civ) -> bool {
        let c = &self.civs[civ];
        c.alive && (c.plan_turn == 0 || self.turn >= c.plan_turn + PLAN_TURNS)
    }

    pub(super) fn record(&self, turn: u32, subs: &BTreeMap<Civ, Submission>, log: Vec<Log>, glow: &[f64]) -> TurnRecord {
        let stars = || self.stars.iter().enumerate().map(|(i, p)| (Star(i as u16), p));
        TurnRecord {
            turn,
            log,
            worlds: stars().filter_map(|(s, p)| p.world.as_ref().map(|w| (s, WorldRecord { owner: w.owner, development: w.development, active: w.active, forts: w.forts, capital: self.civs[w.owner].capital == Some(s) }))).collect(),
            heat: glow.iter().enumerate().filter(|(_, h)| **h > 0.0).map(|(i, h)| (Star(i as u16), round(*h, 1))).collect(),
            matter: stars().filter(|(_, p)| p.matter < self.rules.matter).map(|(s, p)| (s, p.matter)).collect(),
            civs: self.civs.iter().enumerate().map(|(k, c)| {
                let mine = self.worlds(k);
                CivRecord {
                    alive: c.alive, energy: round(c.energy, 1), legacy: round(c.legacy, 2), worlds: mine.len(), development: mine.iter().map(|s| self.stars[s.i()].world.as_ref().unwrap().active).sum(),
                    tech: Field::ALL.into_iter().map(|f| (f, c.tech[f.i()])).collect(), asleep: c.sleep.is_some(), intent: subs.get(&k).map_or(String::new(), |s| s.intent.clone()), orders: subs.get(&k).map_or(vec![], |s| s.orders.clone()),
                }
            }).collect(),
            craft: self.craft.iter().map(|c| CraftRecord { id: format!("{}-{}", c.owner, c.no), owner: c.owner, cargo: c.cargo, route: [Some(c.from), c.via, Some(c.to)].into_iter().flatten().collect(), launched: c.launched, arrives: c.arrives }).collect(),
        }
    }

    /// The galaxy before the first turn.
    pub fn opening(&self) -> TurnRecord {
        self.record(0, &BTreeMap::new(), vec![], &vec![0.0; self.stars.len()])
    }
}
