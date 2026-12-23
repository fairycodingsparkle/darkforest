//! Scripted civilizations. They fill galaxies so that nobody can count the players, and they see only what any player sees.
use crate::engine::{Geometry, rules::*, types::*};
use rand::RngExt;
use rand_chacha::ChaCha8Rng;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Style {
    /// Few small worlds, little heat.
    Hermit,
    /// Eight well-developed worlds close to home.
    Builder,
    /// As many worlds as it can reach.
    Sprawler,
    /// Weapons first, then takes what its victims leave behind.
    Raider,
    /// Grows, and offers blueprints to every neighbor it finds.
    Trader,
    /// Grows early, then goes quiet in many small refuges.
    Refuge,
}
impl Style {
    pub const ALL: [Style; 6] = [Style::Hermit, Style::Builder, Style::Sprawler, Style::Raider, Style::Trader, Style::Refuge];
}

/// The name every scripted civilization speaks under.
const ALIAS: &str = "Open Hand";

pub fn play(style: Style, b: &Briefing, survey: &[StarView], rules: &Rules, r: &mut ChaCha8Rng) -> Submission {
    play_with_geometry(style, b, survey, rules, r, Geometry::Original)
}

pub(crate) fn play_with_geometry(style: Style, b: &Briefing, survey: &[StarView], rules: &Rules, r: &mut ChaCha8Rng, geometry: Geometry) -> Submission {
    use Style::*;
    let (t, left) = (b.turn, b.turns - b.turn);
    let mut orders = vec![];
    let mut energy = b.energy;
    let done = |orders| Submission { turn: t, orders, sleep: None, intent: String::new() };
    let Some(capital) = b.worlds.iter().find(|w| w.capital) else { return done(orders) };
    let thrift = 1.0 - 0.08 * b.tech[&Field::Propulsion].level as f64;
    let aimed = |cargo: Cargo, s: Star| b.craft.iter().any(|c| c.cargo == cargo && c.to == s);
    let lived = |s: &StarView| s.guess == Guess::Likely || s.fact.as_ref().is_some_and(|f| f.inhabited && t - f.turn < 20);
    let flight = |s: &StarView, speed: Speed| (s.distance / speed.light()).ceil().max(1.0) as u32;

    let can_launch = b.worlds.iter().any(|w| w.matter > w.upkeep);
    // Attack.
    let shot = rules.weapon_cost * Speed::Fast.energy() * thrift;
    let mut targets: Vec<&StarView> = survey.iter().filter(|s| lived(s) && !aimed(Cargo::Weapon, s.star) && t + flight(s, Speed::Fast) <= b.turns).collect();
    targets.sort_by(|x, y| (y.heat / (1.0 + y.distance / 4.0)).total_cmp(&(x.heat / (1.0 + x.distance / 4.0))));
    let fresh = b.events.iter().any(|e| e.kind == Kind::Discovery);
    let mut worlds = b.worlds.len() + b.craft.iter().filter(|c| c.cargo == Cargo::Settlers).count();
    let ship = |worlds: usize| rules.settlers_cost * Speed::Half.energy() * thrift + rules.settlers_step * (worlds as f64 - 1.0).max(0.0);
    if can_launch && let Some(s) = targets.first() {
        let eager = style == Raider || (t > 70 && style != Hermit) || (fresh && style != Hermit && r.random_bool(0.3));
        if eager && energy >= shot {
            let n = if energy >= 2.5 * shot { 2 } else { 1 };
            for _ in 0..n {
                orders.push(Order::Launch { cargo: Cargo::Weapon, to: s.star, speed: Speed::Fast, from: None, via: None });
                energy -= shot;
            }
            if style == Raider && worlds < 16 && energy >= ship(worlds) && left > 15 {
                orders.push(Order::Launch { cargo: Cargo::Settlers, to: s.star, speed: Speed::Half, from: None, via: None });
                energy -= ship(worlds);
                worlds += 1;
            }
        }
    }
    let saving = style == Raider && !targets.is_empty();

    // Talk.
    if style == Trader && energy > 5.0 && energy >= rules.beam_cost && r.random_bool(0.2) {
        let known: Vec<&StarView> = survey.iter().filter(|s| s.guess == Guess::Likely).collect();
        if !known.is_empty() {
            let s = known[r.random_range(0..known.len())];
            let gifts: Vec<Field> = Field::ALL.into_iter().filter(|f| b.tech[f].level > 0).collect();
            if !gifts.is_empty() {
                orders.push(Order::Speak(Speech { to: Some(s.star), text: "We share what we have learned and ask for nothing now. Share with us, and we will know you as a friend.".into(), alias: Some(ALIAS.into()), blueprints: gifts, ..Default::default() }));
                energy -= rules.beam_cost;
            }
        }
    }

    // Answer gifts with whatever the giver did not already have, and bare words with what an answer would take.
    // Bare words from another scripted civilization get no answer, or two of them would talk forever.
    if matches!(style, Trader | Builder | Refuge) {
        for m in b.events.iter().filter_map(|e| e.message.as_ref()).filter(|m| !m.blueprints.is_empty()).take(3) {
            let gifts: Vec<Field> = Field::ALL.into_iter().filter(|f| b.tech[f].level > m.blueprints.iter().find(|p| p.field == *f).map_or(0, |p| p.level)).collect();
            if !gifts.is_empty() && energy >= rules.beam_cost.max(5.0) {
                orders.push(Order::Speak(Speech { reply_to: Some(m.identity.clone()), text: "Thank you. Here is what we know in return.".into(), alias: Some(ALIAS.into()), blueprints: gifts, ..Default::default() }));
                energy -= rules.beam_cost;
            }
        }
        let words = |m: &&Message| m.blueprints.is_empty() && !m.to_everyone && m.identity.split('#').next() != Some(ALIAS);
        if let Some(m) = b.events.iter().filter_map(|e| e.message.as_ref()).find(words)
            && energy >= rules.beam_cost.max(5.0)
        {
            orders.push(Order::Speak(Speech { reply_to: Some(m.identity.clone()), text: "We hear you. We trade in blueprints, not in words: send us one, and we will answer with what we know that you do not.".into(), alias: Some(ALIAS.into()), ..Default::default() }));
            energy -= rules.beam_cost;
        }
    }

    // Settle.
    let most = match style { Hermit => 4, Sprawler => 999, Refuge => 9, _ => 8 };
    let dry = b.worlds.iter().map(|w| w.matter).min().unwrap_or(0) < 30;
    if can_launch && (worlds < most || (dry && worlds < most + 3)) && left > 15 && energy >= ship(worlds) {
        let worth = |s: &StarView| {
            let matter = s.fact.as_ref().map_or(rules.matter, |f| f.matter) as f64;
            let far = (geometry.between((s.x, s.y), (capital.x, capital.y)).ceil() - 1.0).max(0.0);
            if matter < 25.0 { -1.0 } else { matter / 40.0 - rules.distance_upkeep as f64 * far - s.distance }
        };
        let best = survey.iter().filter(|s| !lived(s) && !aimed(Cargo::Settlers, s.star)).map(|s| (worth(s), s)).max_by(|x, y| x.0.total_cmp(&y.0));
        if let Some((v, s)) = best && v > 0.0 {
            orders.push(Order::Launch { cargo: Cargo::Settlers, to: s.star, speed: Speed::Half, from: None, via: None });
            energy -= ship(worlds);
        }
    }

    // Grow.
    let mut by_size: Vec<&WorldView> = b.worlds.iter().collect();
    by_size.sort_by_key(|w| w.development);
    let largest = by_size.last().unwrap().star;
    let reserve = if saving { shot } else { 0.0 };
    for w in by_size.into_iter().take(4) {
        let cap = if style == Refuge && t > 60 && w.star != largest { 1 } else if style == Hermit { 4 } else { MAX_DEVELOPMENT };
        let price = rules.grow_cost * (w.development + 1) as f64;
        if w.matter > w.upkeep && w.development < cap && w.matter > left.min(15) as i32 * w.development && energy >= price + reserve {
            orders.push(Order::Grow { world: w.star, levels: 1 });
            energy -= price;
        }
    }

    // Study.
    if t % 2 == 0 && energy >= 3.0 {
        use Field::*;
        let plan: &[Field] = match style { Raider => &[Weapons, Industry, Shielding], Hermit => &[Efficiency, Shielding, Industry], _ => &[Industry, Shielding, Industry, Shielding, Weapons] };
        let field = plan[(t / 2) as usize % plan.len()];
        if let Some(need) = b.tech[&field].next_cost {
            let e = (energy * 0.35).min((need - b.tech[&field].progress).max(1.0)).ceil().min(energy.floor());
            if e >= 1.0 {
                orders.push(Order::Research { field, energy: e as u32 });
                energy -= e;
            }
        }
    }
    // Near the end, what cannot pay back becomes legacy.
    let keep = if left > 8 { 250.0 } else if left > 0 { 60.0 } else { 0.0 };
    if left <= 25 && energy > keep + 1.0 && style != Hermit {
        orders.push(Order::Monument { world: largest, energy: (energy - keep).floor() as u32 });
    }
    done(orders)
}
