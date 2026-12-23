//! Checking orders, pricing them, and carrying them out.
use super::*;

/// What a submission has used up so far.
#[derive(Clone, Default)]
pub(super) struct Plan {
    spent: f64,
    grown: BTreeMap<Star, i32>,
    forts: BTreeMap<Star, i32>,
    settlers: i32,
    observed: Vec<Star>,
    beams: usize,
    hailed: bool,
    funded: Vec<Field>,
    standing: Vec<String>,
}

pub fn valid_name(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.trim() == s && s.chars().count() <= max && !s.contains('#') && !s.chars().any(char::is_control)
}

impl Game {
    /// Check a submission. Returns a quote per order, or every problem found. Reveals nothing the civilization does not know.
    pub fn check(&self, civ: Civ, sub: &Submission) -> Result<Vec<Quote>, Vec<Problem>> {
        let (mut plan, mut quotes, mut bad) = (Plan::default(), vec![], vec![]);
        let mut whole = |m: String| bad.push(Problem { order: None, message: m });
        if sub.turn != self.turn {
            whole(format!("It is turn {}, not turn {}.", self.turn, sub.turn));
        }
        if sub.orders.len() > MAX_ORDERS {
            whole(format!("At most {MAX_ORDERS} orders per turn."));
        }
        if sub.intent.chars().count() > 4000 {
            whole("intent may be at most 4000 characters.".into());
        }
        if let Some(s) = &sub.sleep {
            if s.until <= self.turn || s.until > self.rules.turns + 1 {
                whole(format!("sleep.until must be a later turn, up to {}, or {} to sleep through the end.", self.rules.turns, self.rules.turns + 1));
            }
            if s.wake_from.len() > 20 || s.wake_from.iter().any(|w| w.len() > 100) {
                whole("wake_from may list at most 20 identities.".into());
            }
        }
        for (i, o) in sub.orders.iter().take(MAX_ORDERS).enumerate() {
            match self.quote(civ, o, &mut plan) {
                Ok(q) => quotes.push(q),
                Err(message) => bad.push(Problem { order: Some(i), message }),
            }
        }
        let have = self.civs[civ].energy;
        if plan.spent > have + 1e-9 {
            bad.push(Problem { order: None, message: format!("These orders cost {} energy and you have {}.", round(plan.spent, 2), spendable(have)) });
        }
        if bad.is_empty() { Ok(quotes) } else { Err(bad) }
    }

    fn mine(&self, civ: Civ, s: Star) -> Result<&World, String> {
        self.known(s)?.world.as_ref().filter(|w| w.owner == civ).ok_or_else(|| format!("{s} is not a world of yours."))
    }
    fn known(&self, s: Star) -> Result<&Place, String> {
        self.stars.get(s.i()).ok_or_else(|| format!("There is no star {s}."))
    }
    fn origin(&self, civ: Civ, from: Option<Star>, to: Option<Star>) -> Result<Star, String> {
        if let Some(t) = to {
            self.known(t)?;
        }
        match from {
            Some(f) => self.mine(civ, f).map(|_| f),
            None => to.map_or(self.civs[civ].capital, |t| self.nearest(civ, t)).ok_or_else(|| "You hold no world to act from.".into()),
        }
    }
    pub(super) fn can_supply(&self, civ: Civ, star: Star) -> bool {
        self.stars[star.i()].matter > self.upkeep(civ, star)
    }
    fn has_relay(&self, civ: Civ, s: Star) -> bool {
        self.known_posts(civ, Cargo::Relay).iter().any(|r| r.star == s)
    }
    /// Spending shows as heat, less with better efficiency.
    fn waste(&self, civ: Civ, energy: f64) -> f64 {
        energy * self.rules.waste * self.coolness(civ)
    }
    pub(super) fn coolness(&self, civ: Civ) -> f64 {
        1.0 - 0.08 * self.civs[civ].tech[Field::Efficiency.i()] as f64
    }
    pub fn next_cost(&self, civ: Civ, f: Field) -> Option<f64> {
        let c = &self.civs[civ];
        let level = c.tech[f.i()] + 1;
        let off = if c.blueprints.iter().any(|b| b.field == f && b.level >= level) { self.rules.blueprint_discount } else { 0.0 };
        (level <= MAX_LEVEL).then_some(self.rules.research_cost * level as f64 * (1.0 - off))
    }
    pub(super) fn surcharge(&self, civ: Civ, planned: i32) -> f64 {
        let ships = self.craft.iter().filter(|c| c.owner == civ && c.cargo == Cargo::Settlers).count() as i32;
        self.rules.settlers_step * (self.worlds(civ).len() as i32 - 1 + ships + planned).max(0) as f64
    }

    /// Cost, heat, arrival and warning of a launch, whether or not it is affordable.
    pub fn route(&self, civ: Civ, cargo: Cargo, speed: Speed, from: Option<Star>, via: Option<Star>, to: Star) -> Result<(Star, Quote), String> {
        self.route_after(civ, cargo, speed, from, via, to, 0)
    }
    #[allow(clippy::too_many_arguments)]
    fn route_after(&self, civ: Civ, cargo: Cargo, speed: Speed, from: Option<Star>, via: Option<Star>, to: Star, planned: i32) -> Result<(Star, Quote), String> {
        self.known(to)?;
        let toward = via.unwrap_or(to);
        self.known(toward)?;
        let from = if let Some(s) = from {
            self.mine(civ, s)?;
            if !self.can_supply(civ, s) {
                return Err(format!("{s} cannot pay upkeep and launch."));
            }
            s
        } else {
            self.worlds(civ).into_iter().filter(|s| self.can_supply(civ, *s))
                .min_by(|a, b| self.distance(*a, toward).total_cmp(&self.distance(*b, toward)))
                .ok_or_else(|| "No world can pay upkeep and launch.".to_string())?
        };
        if from == to {
            return Err("A craft must go to another star.".into());
        }
        let mut path = self.distance(from, to);
        if let Some(v) = via {
            if v == from || v == to {
                return Err("via must be a third star.".into());
            }
            path = self.distance(from, v) + self.distance(v, to);
        }
        let r = &self.rules;
        let base = match cargo { Cargo::Settlers => r.settlers_cost, Cargo::Weapon => r.weapon_cost, Cargo::Probe => r.probe_cost, Cargo::Relay => r.relay_cost };
        let mut energy = base * speed.energy() * (1.0 - 0.08 * self.civs[civ].tech[Field::Propulsion.i()] as f64);
        if cargo == Cargo::Settlers {
            energy += self.surcharge(civ, planned);
        }
        let turns = ((path / speed.light()) - 1e-9).ceil().max(1.0) as u32;
        let q = Quote { energy, heat: self.waste(civ, energy), at: Some(from), arrives: Some(self.turn + turns), warning: Some(turns.saturating_sub(self.delay(from, to))) };
        Ok((from, q))
    }

    /// Price one order and record what it uses in the plan.
    pub(super) fn quote(&self, civ: Civ, o: &Order, plan: &mut Plan) -> Result<Quote, String> {
        let r = &self.rules;
        let shown = |energy: f64, at: Option<Star>| Quote { energy, heat: self.waste(civ, energy), at, ..Default::default() };
        let q = match o {
            Order::Grow { world, levels } => {
                let had = self.mine(civ, *world)?.development + plan.grown.get(world).copied().unwrap_or(0);
                if !self.can_supply(civ, *world) {
                    return Err(format!("{world} cannot pay upkeep and grow."));
                }
                if *levels < 1 || *levels > MAX_DEVELOPMENT - had {
                    return Err(format!("{world} can grow from {had} to at most {MAX_DEVELOPMENT}."));
                }
                *plan.grown.entry(*world).or_default() += levels;
                shown((had + 1..=had + levels).map(|n| r.grow_cost * n as f64).sum(), Some(*world))
            }
            Order::SetActive { world, active } => {
                self.mine(civ, *world)?;
                if !(1..=MAX_DEVELOPMENT).contains(active) {
                    return Err(format!("active must be 1 to {MAX_DEVELOPMENT}."));
                }
                Quote::default()
            }
            Order::Fortify { world } => {
                let had = self.mine(civ, *world)?.forts + plan.forts.get(world).copied().unwrap_or(0);
                if had >= MAX_FORTS {
                    return Err(format!("{world} already has {MAX_FORTS} fortifications."));
                }
                *plan.forts.entry(*world).or_default() += 1;
                shown(r.fortify_cost * (had + 1) as f64, Some(*world))
            }
            Order::Research { field, energy } => {
                let at = self.origin(civ, None, None)?;
                if self.next_cost(civ, *field).is_none() {
                    return Err(format!("{field} is already at its highest level."));
                }
                if *energy == 0 || *energy > 1_000_000 || plan.funded.contains(field) {
                    return Err(format!("Fund {field} once per turn, with at least 1 energy."));
                }
                plan.funded.push(*field);
                shown(*energy as f64, Some(at))
            }
            Order::Observe { star } => {
                self.known(*star)?;
                let at = self.origin(civ, None, Some(*star))?;
                if self.owner(*star) == Some(civ) || plan.observed.contains(star) || plan.observed.len() >= 3 {
                    return Err("Observe up to three different stars a turn, none of them your own.".into());
                }
                plan.observed.push(*star);
                Quote { energy: r.observe_cost, heat: 0.0, at: Some(at), ..Default::default() }
            }
            Order::Ping { star, from } => {
                self.known(*star)?;
                let at = self.origin(civ, *from, Some(*star))?;
                if self.owner(*star) == Some(civ) {
                    return Err("You already know your own worlds.".into());
                }
                Quote { arrives: Some(self.turn + 2 * self.delay(at, *star)), ..shown(r.ping_cost, Some(at)) }
            }
            Order::Launch { cargo, to, speed, from, via } => {
                let (_, q) = self.route_after(civ, *cargo, *speed, *from, *via, *to, plan.settlers)?;
                if *cargo == Cargo::Weapon && self.owner(*to) == Some(civ) {
                    return Err(format!("{to} is your own world."));
                }
                if *cargo == Cargo::Settlers {
                    plan.settlers += 1;
                }
                q
            }
            Order::Speak(s) => self.quote_speech(civ, s, plan)?,
            Order::Monument { world, energy } => {
                self.mine(civ, *world)?;
                if *energy == 0 || *energy > 1_000_000 {
                    return Err("Put at least 1 energy into a monument.".into());
                }
                shown(*energy as f64, Some(*world))
            }
            Order::Burn { at, energy } => {
                self.known(*at)?;
                if self.mine(civ, *at).is_err() && !self.has_relay(civ, *at) {
                    return Err(format!("You have no world or relay at {at}."));
                }
                if *energy == 0 || *energy > 1_000_000 {
                    return Err("Burn at least 1 energy.".into());
                }
                Quote { energy: *energy as f64, heat: *energy as f64, at: Some(*at), ..Default::default() }
            }
            Order::Standing { rule } => {
                self.check_standing(civ, rule)?;
                let mut names: Vec<&String> = self.civs[civ].standing.iter().map(|s| &s.name).chain(&plan.standing).chain([&rule.name]).collect();
                names.sort();
                names.dedup();
                if names.len() > MAX_STANDING {
                    return Err(format!("At most {MAX_STANDING} standing orders. Cancel one on an earlier turn, or reuse its name."));
                }
                plan.standing.push(rule.name.clone());
                Quote::default()
            }
            Order::CancelStanding { name } => {
                if !self.civs[civ].standing.iter().any(|s| &s.name == name) {
                    return Err("You have no standing order with that name.".into());
                }
                Quote::default()
            }
        };
        plan.spent += q.energy;
        Ok(q)
    }

    fn quote_speech(&self, civ: Civ, s: &Speech, plan: &mut Plan) -> Result<Quote, String> {
        if s.text.trim().is_empty() || s.text.chars().count() > MAX_TEXT {
            return Err(format!("text must be 1 to {MAX_TEXT} characters."));
        }
        if let Some(a) = &s.alias {
            if !valid_name(a, 30) {
                return Err("A name is 1 to 30 visible characters without '#'.".into());
            }
            if !self.civs[civ].aliases.contains(a) && self.civs[civ].aliases.len() >= 50 {
                return Err("You have used 50 names. Reuse one of them.".into());
            }
        }
        if s.reply_to.is_some() && s.to.is_some() {
            return Err("Use either to or reply_to, not both.".into());
        }
        if s.reply_to.as_ref().is_some_and(|who| !self.civs[civ].contacts.contains_key(who)) {
            return Err("Nobody has written to you under that identity. Copy it with its tag.".into());
        }
        // A reply leaves from the capital unless told otherwise: picking the nearest world would hint at where it goes.
        let at = self.origin(civ, s.from, s.relay.or(s.to))?;
        if let Some(r) = s.relay
            && (!self.has_relay(civ, r) || s.from == Some(r)) {
                return Err(format!("You have no relay at {r}."));
            }
        if s.readings.len() > 5 || s.blueprints.len() > 6 {
            return Err("Attach at most 5 readings.".into());
        }
        let beam = s.to.is_some() || s.reply_to.is_some();
        match beam {
            true => {
                if let Some(to) = s.to {
                    self.known(to)?;
                    if self.owner(to) == Some(civ) {
                        return Err("You need not beam to yourself.".into());
                    }
                    if s.relay == Some(to) {
                        return Err("The relay must be at another star than the target.".into());
                    }
                }
                plan.beams += 1;
                if plan.beams > 5 {
                    return Err("At most 5 beams a turn.".into());
                }
                for x in &s.readings {
                    self.reading(civ, *x).ok_or_else(|| format!("You have no reading of {x} to share."))?;
                }
                if let Some(f) = s.blueprints.iter().find(|f| self.civs[civ].tech[f.i()] == 0) {
                    return Err(format!("You have not completed any {f} level."));
                }
            }
            false => {
                if !s.readings.is_empty() || !s.blueprints.is_empty() {
                    return Err("Only a beam to one star can carry readings or blueprints.".into());
                }
                if std::mem::replace(&mut plan.hailed, true) {
                    return Err("Call to everyone at most once a turn.".into());
                }
            }
        }
        let energy = if beam { self.rules.beam_cost } else { self.rules.hail_cost };
        // Calling to everyone is bright: all of its energy shows, twice over.
        let heat = if beam { self.waste(civ, energy) } else { 2.0 * energy };
        Ok(Quote { energy, heat, at: Some(s.relay.unwrap_or(at)), ..Default::default() })
    }

    /// A reading the civilization can vouch for: a fact if it has one, else its telescope average.
    pub(super) fn reading(&self, civ: Civ, s: Star) -> Option<Reading> {
        self.known(s).ok()?;
        if self.owner(s) == Some(civ) {
            return Some(Reading { star: s, turn: self.turn, fact: Some(self.fact(s)), heat: None, error: None });
        }
        if let Some(f) = self.civs[civ].facts.get(&s) {
            return Some(Reading { star: s, turn: f.turn, fact: Some(f.clone()), heat: None, error: None });
        }
        let e = self.civs[civ].evidence[s.i()];
        (e.weight > 0.0).then(|| Reading { star: s, turn: self.turn, fact: None, heat: Some(round(e.sum / e.weight, 2)), error: Some(round(e.weight.powf(-0.5), 2)) })
    }

    fn check_standing(&self, civ: Civ, rule: &StandingOrder) -> Result<(), String> {
        if !valid_name(&rule.name, 40) {
            return Err("A standing order needs a name of 1 to 40 visible characters without '#'.".into());
        }
        self.mine(civ, rule.at)?;
        match &rule.when {
            Condition::Struck { world: Some(w) } | Condition::WorldLost { world: Some(w) } | Condition::Pinged { world: Some(w) } => {
                self.mine(civ, *w)?;
            }
            Condition::HeatAbove { star, heat } => {
                self.known(*star)?;
                if !heat.is_finite() || *heat <= 0.0 {
                    return Err("heat must be above zero.".into());
                }
            }
            Condition::Turn { turn } if *turn <= self.turn || *turn > self.rules.turns => return Err("turn must be later than this one and within the match.".into()),
            Condition::MessageFrom { identity, .. } if identity.len() > 100 => return Err("That identity is too long.".into()),
            _ => {}
        }
        // The action is checked in full when it fires. Here it only has to make sense.
        let own = |w: &Star| if *w == rule.at { Ok(()) } else { Err(format!("The action must happen at {}, the acting world.", rule.at)) };
        match &rule.then {
            Order::Grow { world, .. } | Order::SetActive { world, .. } | Order::Fortify { world } => own(world),
            Order::Burn { at, .. } => own(at),
            Order::Launch { to, via, .. } => {
                self.known(*to)?;
                via.map_or(Ok(()), |v| self.known(v).map(|_| ()))
            }
            Order::Speak(s) => {
                s.to.map_or(Ok(()), |t| self.known(t).map(|_| ()))?;
                s.readings.iter().try_for_each(|x| self.known(*x).map(|_| ()))?;
                if s.text.trim().is_empty() || s.text.chars().count() > MAX_TEXT || s.alias.as_ref().is_some_and(|a| !valid_name(a, 30)) {
                    return Err("The message or name is not valid.".into());
                }
                Ok(())
            }
            _ => Err("A standing order can grow, set_active, fortify, launch, speak or burn.".into()),
        }
    }

    /// Make a standing order's action start at its own world.
    pub(super) fn anchored(rule: &StandingOrder) -> Order {
        let mut o = rule.then.clone();
        match &mut o {
            Order::Launch { from, .. } => *from = Some(rule.at),
            Order::Speak(s) => s.from = Some(rule.at),
            _ => {}
        }
        o
    }

    /// Carry out one order that has already been quoted.
    pub(super) fn perform(&mut self, civ: Civ, o: &Order, q: &Quote, label: &str, glow: &mut [f64], log: &mut Vec<Log>) {
        self.civs[civ].energy -= q.energy;
        let t = self.turn;
        let mut note = |kind, star, text: String| log.push(Log { kind, text, civ: Some(civ), star, target: None, message: None, arrives: q.arrives });
        let remote = matches!(o, Order::Speak(s) if s.relay.is_some()) || matches!(o, Order::Burn { at, .. } if self.owner(*at) != Some(civ));
        if let (Some(at), false) = (q.at, remote) {
            glow[at.i()] += q.heat;
        }
        match o {
            Order::Grow { world, levels } => {
                let w = self.stars[world.i()].world.as_mut().unwrap();
                w.development += levels;
                note(LogKind::Grow, Some(*world), format!("grows {world} to {}", w.development));
            }
            Order::SetActive { world, active } => self.stars[world.i()].world.as_mut().unwrap().limit = (*active < MAX_DEVELOPMENT).then_some(*active),
            Order::Fortify { world } => {
                let w = self.stars[world.i()].world.as_mut().unwrap();
                w.forts += 1;
                note(LogKind::Fortify, Some(*world), format!("fortifies {world} to {}", w.forts));
            }
            Order::Research { field, energy } => {
                let price = self.next_cost(civ, *field).unwrap();
                let lucky = *energy >= 5 && self.rng(&format!("leap:{civ}:{field}")).random::<f64>() < self.rules.breakthrough;
                let c = &mut self.civs[civ];
                c.progress[field.i()] += *energy as f64;
                if lucky {
                    c.progress[field.i()] = c.progress[field.i()].max(price);
                }
                while let Some(price) = self.next_cost(civ, *field) {
                    let c = &mut self.civs[civ];
                    if c.progress[field.i()] + 1e-9 < price {
                        break;
                    }
                    c.progress[field.i()] -= price;
                    c.tech[field.i()] += 1;
                    let level = c.tech[field.i()];
                    let how = if lucky { " in a sudden leap" } else { "" };
                    c.events.push(Event::new(Kind::Research, format!("Research completes {field} level {level}{how}.")));
                    note(LogKind::Research, None, format!("reaches {field} {level}{how}"));
                }
                if self.next_cost(civ, *field).is_none() {
                    // Nothing left to buy: return what was not needed.
                    let c = &mut self.civs[civ];
                    c.energy += std::mem::take(&mut c.progress[field.i()]);
                }
            }
            Order::Observe { star } => self.civs[civ].pointed.push(*star),
            Order::Ping { star, .. } => {
                let origin = q.at.unwrap();
                self.send(t + self.delay(origin, *star), civ, origin, *star, SignalKind::Ping);
                note(LogKind::Ping, Some(*star), format!("pings {star} from {origin}"));
            }
            Order::Launch { cargo, to, speed, via, .. } => {
                let from = q.at.unwrap();
                let c = &mut self.civs[civ];
                c.craft_no += 1;
                self.craft.push(Craft { no: c.craft_no, owner: civ, cargo: *cargo, from, via: *via, to: *to, speed: *speed, launched: t, arrives: q.arrives.unwrap(), weapons: c.tech[Field::Weapons.i()] });
                note(LogKind::Launch, Some(*to), format!("launches {}{cargo} from {from} to {to}", if *cargo == Cargo::Settlers { "" } else { "a " }));
            }
            Order::Speak(s) => self.speak(civ, s, q, label, log),
            Order::Monument { world, energy } => {
                self.civs[civ].legacy += *energy as f64 * self.rules.monument;
                note(LogKind::Monument, Some(*world), format!("raises a monument at {world} with {energy} energy"));
            }
            Order::Burn { at, energy } => {
                note(LogKind::Burn, Some(*at), format!("burns {energy} energy at {at}"));
                if remote {
                    let origin = self.nearest(civ, *at).unwrap_or(*at);
                    self.send(t + self.delay(origin, *at), civ, origin, *at, SignalKind::Burn(q.heat));
                }
            }
            Order::Standing { rule } => {
                let c = &mut self.civs[civ];
                c.standing.retain(|s| s.name != rule.name);
                c.armed.retain(|(_, n)| n != &rule.name);
                c.standing.push((**rule).clone());
            }
            Order::CancelStanding { name } => {
                let c = &mut self.civs[civ];
                c.standing.retain(|s| &s.name != name);
                c.armed.retain(|(_, n)| n != name);
            }
        }
    }

    fn speak(&mut self, civ: Civ, s: &Speech, q: &Quote, label: &str, log: &mut Vec<Log>) {
        let t = self.turn;
        let alias = s.alias.clone().unwrap_or_else(|| "Unknown".into());
        if !self.civs[civ].aliases.contains(&alias) {
            self.civs[civ].aliases.push(alias.clone());
        }
        let blueprints = s.blueprints.iter().map(|f| Blueprint { field: *f, level: self.civs[civ].tech[f.i()] }).filter(|b| b.level > 0).collect();
        let message = Message { identity: self.identity(civ, &alias), text: s.text.clone(), to_everyone: s.to.is_none() && s.reply_to.is_none(), terms: s.terms, readings: s.readings.iter().filter_map(|x| self.reading(civ, *x)).collect(), blueprints };
        // Through a relay, the words first travel to it, and everyone hears them from there.
        let source = q.at.unwrap();
        let target = s.to.or_else(|| self.civs[civ].contacts.get(s.reply_to.as_ref()?).copied());
        let lead = match s.relay {
            Some(r) => {
                let near = s.from.or_else(|| self.nearest(civ, r)).unwrap_or(r);
                let lead = self.delay(near, r);
                self.send(t + lead, civ, near, r, SignalKind::Burn(q.heat));
                lead
            }
            None => 0,
        };
        log.push(Log { kind: LogKind::Speak, text: target.map_or_else(|| format!("calls to everyone from {source}"), |to| format!("beams {to} from {source}")), civ: Some(civ), star: target, target: None, message: Some(message.clone()), arrives: target.map(|to| t + lead + self.delay(source, to)) });
        match target {
            Some(to) => self.send(t + lead + self.delay(source, to), civ, source, to, SignalKind::Beam(message)),
            None => {
                for other in 0..self.civs.len() {
                    if other == civ || !self.civs[other].alive {
                        continue;
                    }
                    let Some(near) = self.nearest(other, source) else { continue };
                    let b = self.seen_from(near, source) + 12.0 * gauss(&mut self.rng(&format!("hail:{label}:{other}")));
                    let mut e = Event::new(Kind::Message, format!("A call to everyone, heard at {near}.")).at(near).from_bearing(b, 12);
                    e.message = Some(message.clone());
                    self.mail.push(Mail { at: t + lead + self.delay(source, near), to: other, heard: Some(near), origin: Some(source), event: Some(e), fact: None });
                }
            }
        }
    }

    pub(super) fn seen_from(&self, a: Star, b: Star) -> f64 {
        let (a, b) = (&self.stars[a.i()], &self.stars[b.i()]);
        bearing(a.x, a.y, b.x, b.y)
    }
}
