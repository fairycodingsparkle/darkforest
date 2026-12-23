//! The rules of the game. Pure and deterministic: the same seed and submissions always give the same galaxy.
mod orders;
pub mod rules;
mod turn;
pub mod types;
mod view;

use rand::{RngExt, SeedableRng};
use rand_chacha::ChaCha8Rng;
use rules::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use types::*;

pub type Civ = usize;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct World {
    pub owner: Civ,
    pub development: i32,
    pub limit: Option<i32>,
    pub forts: i32,
    /// Development that was paid for and ran last turn.
    pub active: i32,
    pub supplied: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub matter: i32,
    pub world: Option<World>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Craft {
    /// Numbered per civilization, so that ids reveal nothing about anyone else.
    pub no: u32,
    pub owner: Civ,
    pub cargo: Cargo,
    pub from: Star,
    pub via: Option<Star>,
    pub to: Star,
    pub speed: Speed,
    pub launched: u32,
    pub arrives: u32,
    pub weapons: u8,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Post {
    pub owner: Civ,
    pub star: Star,
    pub until: u32,
    pub last: Option<Fact>,
    pub from: Star,
}

/// Local evidence only. Neither the former owner nor an attacker is identified.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Ruins {
    turn: u32,
    destroyed: bool,
    forts: i32,
}

/// What the owner can know about a post. A probe can still appear operational
/// while the news of its loss is travelling home.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct PostReport {
    owner: Civ,
    cargo: Cargo,
    post: PostView,
    ready: u32,
    lost: Option<u32>,
}

/// Light on its way to someone.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Mail {
    at: u32,
    to: Civ,
    /// Where the news arrives, which is where standing orders hear it first.
    heard: Option<Star>,
    /// Where a message was sent from, so that it can be answered. The player is never told.
    #[serde(default)]
    origin: Option<Star>,
    event: Option<Event>,
    fact: Option<Fact>,
}

/// A ping, message or relay order travelling at light speed toward a star.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Signal {
    at: u32,
    /// Numbered per sender, so that luck never depends on how busy others are.
    no: u32,
    from: Civ,
    origin: Star,
    to: Star,
    what: SignalKind,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
enum SignalKind {
    Ping,
    Beam(Message),
    Burn(f64),
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
struct Evidence {
    weight: f64,
    sum: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Civilization {
    pub alive: bool,
    pub died: Option<u32>,
    /// The turn on which the last world was lost, while rescue is still possible.
    pub homeless: Option<u32>,
    pub last_supplied: u32,
    pub energy: f64,
    pub income: f64,
    pub legacy: f64,
    pub legacy_last: f64,
    pub capital: Option<Star>,
    pub tech: [u8; 6],
    pub progress: [f64; 6],
    pub blueprints: Vec<Blueprint>,
    pub aliases: Vec<String>,
    /// Where each known identity last spoke from. The player sees only the names.
    #[serde(default)]
    contacts: BTreeMap<String, Star>,
    /// The last turn on which it explained its plan.
    #[serde(default)]
    pub plan_turn: u32,
    pub facts: BTreeMap<Star, Fact>,
    pub standing: Vec<StandingOrder>,
    /// Standing orders whose news is still travelling: when they act, and which.
    armed: Vec<(u32, String)>,
    pub sleep: Option<Sleep>,
    pub events: Vec<Event>,
    evidence: Vec<Evidence>,
    found: Vec<bool>,
    pointed: Vec<Star>,
    craft_no: u32,
    signal_no: u32,
}

/// Star coordinates have two decimal places. The native and WebAssembly
/// implementations of hypot can round opposite ways on an exact boundary.
/// Keep the original geometry for the hosted protocol and existing saves.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub(crate) enum Geometry {
    #[default]
    Original,
    Grid,
}

impl Geometry {
    fn original(&self) -> bool { *self == Self::Original }

    pub(crate) fn between(self, a: (f64, f64), b: (f64, f64)) -> f64 {
        match self {
            Self::Original => (a.0 - b.0).hypot(a.1 - b.1),
            Self::Grid => {
                // Bounded map coordinates keep both integer squares exact.
                let dx = ((a.0 - b.0) * 100.0).round();
                let dy = ((a.1 - b.1) * 100.0).round();
                (dx * dx + dy * dy).sqrt() / 100.0
            }
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Game {
    #[serde(default, skip_serializing_if = "Geometry::original")]
    pub(crate) geometry: Geometry,
    pub seed: String,
    pub rules: Rules,
    /// The turn now being decided, starting at 1.
    pub turn: u32,
    /// Side of the square map, in light-turns.
    pub size: f64,
    pub stars: Vec<Place>,
    pub civs: Vec<Civilization>,
    pub craft: Vec<Craft>,
    pub probes: Vec<Post>,
    pub relays: Vec<Post>,
    // Saves predating delayed reports showed all active posts to their owners.
    #[serde(default)]
    post_reports: Option<Vec<PostReport>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    ruins: BTreeMap<Star, Ruins>,
    mail: Vec<Mail>,
    signals: Vec<Signal>,
    /// Heat of every star on every past turn. Light carries it outward.
    heat: Vec<Vec<f32>>,
    pub outcome: Option<Outcome>,
}

pub fn light(d: f64) -> u32 {
    (d - 1e-9).ceil().max(1.0) as u32
}
pub fn bearing(ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    (by - ay).atan2(bx - ax).to_degrees()
}
pub(crate) fn round(v: f64, digits: i32) -> f64 {
    let k = 10f64.powi(digits);
    (v * k).round() / k
}
/// Energy as shown to players: never more than they can really spend.
pub(crate) fn spendable(v: f64) -> f64 {
    (v * 10.0 + 1e-6).floor() / 10.0
}
/// Standard normal noise.
pub(crate) fn gauss(r: &mut ChaCha8Rng) -> f64 {
    let (u, v): (f64, f64) = (r.random::<f64>().max(1e-300), r.random());
    (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
}

fn seeded(parts: &[&str]) -> ChaCha8Rng {
    let mut h = Sha256::new();
    for p in parts {
        h.update((p.len() as u64).to_le_bytes());
        h.update(p.as_bytes());
    }
    ChaCha8Rng::from_seed(h.finalize().into())
}

impl Game {
    /// A galaxy of `stars` stars with `civs` civilizations on comparable homeworlds.
    pub fn new(seed: &str, stars: usize, civs: usize, rules: Rules) -> Result<Game, String> {
        Self::with_geometry(seed, stars, civs, rules, Geometry::Original)
    }

    pub(crate) fn with_geometry(seed: &str, stars: usize, civs: usize, rules: Rules, geometry: Geometry) -> Result<Game, String> {
        if !(2..=1000).contains(&civs) || stars > 20_000 || stars < civs * 6 {
            return Err("A galaxy needs 2 to 1000 civilizations and at least 6 stars for each.".into());
        }
        rules.check()?;
        let size = round((stars as f64).sqrt(), 1);
        for attempt in 0..200 {
            let mut r = seeded(&[seed, "map", &attempt.to_string()]);
            let Some(points) = scatter(&mut r, stars, size, geometry) else { continue };
            let Some(homes) = choose_homes(&mut r, &points, civs, geometry) else { continue };
            let mut places: Vec<Place> = points.into_iter().map(|(x, y)| Place { x, y, matter: rules.matter, world: None }).collect();
            let mut list = Vec::new();
            for (k, h) in homes.into_iter().enumerate() {
                places[h].world = Some(World { owner: k, development: rules.start_development, limit: None, forts: 0, active: 0, supplied: true });
                list.push(Civilization {
                    alive: true, died: None, homeless: None, last_supplied: 0, energy: rules.start_energy, income: 0.0, legacy: 0.0, legacy_last: 0.0, capital: Some(Star(h as u16)), tech: [0; 6], progress: [0.0; 6],
                    blueprints: vec![], aliases: vec![], contacts: BTreeMap::new(), plan_turn: 0, facts: BTreeMap::new(), standing: vec![], armed: vec![], sleep: None, events: vec![], evidence: vec![Evidence::default(); stars], found: vec![false; stars],
                    pointed: vec![], craft_no: 0, signal_no: 0,
                });
            }
            let cold = vec![0.0; stars];
            return Ok(Game { geometry, seed: seed.into(), rules, turn: 1, size, stars: places, civs: list, craft: vec![], probes: vec![], relays: vec![], post_reports: Some(vec![]), ruins: BTreeMap::new(), mail: vec![], signals: vec![], heat: vec![cold], outcome: None });
        }
        Err("No fair map was found for these numbers. Use more stars per civilization.".into())
    }

    /// A published fingerprint of the seed, so that players can check after the match that it was not changed.
    pub fn commitment(&self) -> String {
        Sha256::digest(format!("darkforest:3:{}", self.seed)).iter().map(|b| format!("{b:02x}")).collect()
    }

    /// Randomness tied to a turn and a purpose, so that no event can disturb another's luck.
    pub fn rng(&self, label: &str) -> ChaCha8Rng {
        seeded(&[&self.seed, &self.turn.to_string(), label])
    }

    /// The tag proving that messages under a name share one speaker.
    pub fn identity(&self, civ: Civ, alias: &str) -> String {
        let h = Sha256::digest(format!("{}:{civ}:{alias}", self.seed));
        format!("{alias}#{:02x}{:02x}{:02x}", h[0], h[1], h[2])
    }

    pub fn distance(&self, a: Star, b: Star) -> f64 {
        let (a, b) = (&self.stars[a.i()], &self.stars[b.i()]);
        self.geometry.between((a.x, a.y), (b.x, b.y))
    }
    pub fn delay(&self, a: Star, b: Star) -> u32 {
        light(self.distance(a, b))
    }
    pub fn owner(&self, s: Star) -> Option<Civ> {
        self.stars[s.i()].world.as_ref().map(|w| w.owner)
    }
    pub fn worlds(&self, civ: Civ) -> Vec<Star> {
        (0..self.stars.len() as u16).map(Star).filter(|s| self.owner(*s) == Some(civ)).collect()
    }
    pub fn nearest(&self, civ: Civ, to: Star) -> Option<Star> {
        self.worlds(civ).into_iter().min_by(|a, b| self.distance(*a, to).total_cmp(&self.distance(*b, to)))
    }
    pub fn upkeep(&self, civ: Civ, world: Star) -> i32 {
        let far = match self.civs[civ].capital {
            Some(c) if c != world => self.delay(c, world) as i32 - 1,
            _ => 0,
        };
        self.rules.life_support + self.rules.distance_upkeep * far
    }
    pub fn fact(&self, s: Star) -> Fact {
        let p = &self.stars[s.i()];
        let w = p.world.as_ref();
        Fact { star: s, turn: self.turn, inhabited: w.is_some(), development: w.map_or(0, |w| w.development), active: w.map_or(0, |w| w.active), forts: w.map_or(0, |w| w.forts), matter: p.matter }
    }
    fn send(&mut self, at: u32, from: Civ, origin: Star, to: Star, what: SignalKind) {
        self.civs[from].signal_no += 1;
        self.signals.push(Signal { at, no: self.civs[from].signal_no, from, origin, to, what });
    }
    fn legacy_posts(&self) -> Vec<PostReport> {
        let reports = |p: &Post, cargo| PostReport { owner: p.owner, cargo, post: PostView { star: p.star, until: p.until }, ready: 0, lost: None };
        self.probes.iter().map(|p| reports(p, Cargo::Probe)).chain(self.relays.iter().map(|p| reports(p, Cargo::Relay))).collect()
    }

    pub fn over(&self) -> bool {
        self.outcome.is_some()
    }
}

/// Random points at least half a light-turn apart.
fn scatter(r: &mut ChaCha8Rng, n: usize, size: f64, geometry: Geometry) -> Option<Vec<(f64, f64)>> {
    let cells = (size / 0.5).ceil() as usize + 1;
    let mut grid: Vec<Vec<usize>> = vec![vec![]; cells * cells];
    let mut out: Vec<(f64, f64)> = Vec::with_capacity(n);
    for _ in 0..n * 200 {
        let p = (round(r.random::<f64>() * size, 2), round(r.random::<f64>() * size, 2));
        let (cx, cy) = ((p.0 / 0.5) as usize, (p.1 / 0.5) as usize);
        let free = (cx.saturating_sub(1)..=(cx + 1).min(cells - 1)).all(|i| (cy.saturating_sub(1)..=(cy + 1).min(cells - 1)).all(|j| grid[i * cells + j].iter().all(|&k| geometry.between(out[k], p) >= 0.5)));
        if free {
            grid[cx * cells + cy].push(out.len());
            out.push(p);
            if out.len() == n {
                return Some(out);
            }
        }
    }
    None
}

/// Homes keep their distance and have similar room nearby. How they are chosen is not published.
fn choose_homes(r: &mut ChaCha8Rng, pts: &[(f64, f64)], n: usize, geometry: Geometry) -> Option<Vec<usize>> {
    let d = |a: usize, b: usize| geometry.between(pts[a], pts[b]);
    let room: Vec<usize> = (0..pts.len()).map(|i| (0..pts.len()).filter(|&j| j != i && d(i, j) <= 2.0).count()).collect();
    let mut sorted = room.clone();
    sorted.sort_unstable();
    let (lo, hi) = (sorted[pts.len() / 5], sorted[pts.len() * 9 / 10]);
    // Ask for as much distance as the density allows, but never less than 1.6 light-turns.
    let ideal = 0.75 * (pts.len() as f64 / n as f64).sqrt();
    for step in 0..12 {
        let apart = (ideal * (1.0 - 0.05 * step as f64)).clamp(1.6, 2.6);
        let mut order: Vec<usize> = (0..pts.len()).filter(|&i| (lo..=hi).contains(&room[i])).collect();
        for i in (1..order.len()).rev() {
            order.swap(i, r.random_range(0..=i));
        }
        let mut homes: Vec<usize> = vec![];
        for i in order {
            if homes.iter().all(|&h| d(h, i) >= apart) {
                homes.push(i);
                if homes.len() == n {
                    return Some(homes);
                }
            }
        }
    }
    None
}
