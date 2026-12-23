//! The laws of a galaxy. Every number a match may vary lives here.
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

pub const MAX_LEVEL: u8 = 5;
pub const MAX_DEVELOPMENT: i32 = 8;
pub const MAX_FORTS: i32 = 3;
pub const MAX_STANDING: usize = 5;
pub const MAX_ORDERS: usize = 40;
pub const MAX_TEXT: usize = 1000;
pub const RESCUE_TURNS: u32 = 5;
pub const PLAN_TURNS: u32 = 10;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Rules {
    pub turns: u32,
    /// Matter each star starts with. It is never refilled.
    pub matter: i32,
    pub start_energy: f64,
    pub start_development: i32,
    /// Matter a world burns each turn before any development is active.
    pub life_support: i32,
    /// Extra matter each turn for every light-turn beyond the first from the capital.
    pub distance_upkeep: i32,
    pub energy_per_development: f64,
    /// Growing to development n costs this times n.
    pub grow_cost: f64,
    pub fortify_cost: f64,
    pub research_cost: f64,
    pub breakthrough: f64,
    pub blueprint_discount: f64,
    pub settlers_cost: f64,
    pub settlers_step: f64,
    pub weapon_cost: f64,
    pub probe_cost: f64,
    pub relay_cost: f64,
    pub observe_cost: f64,
    pub ping_cost: f64,
    pub beam_cost: f64,
    pub hail_cost: f64,
    /// Legacy for each energy put into a monument.
    pub monument: f64,
    /// Chance that a weapon destroys an equally matched, unfortified world.
    pub hit: f64,
    pub hit_per_level: f64,
    pub hit_per_fort: f64,
    /// Share of spent energy that shows as heat.
    pub waste: f64,
    /// Error of one telescope reading, per light-turn of distance.
    pub noise: f64,
    /// How much of the accumulated evidence about a star survives each turn.
    pub memory: f64,
    /// A star whose average heat exceeds its error this many times is reported as likely inhabited.
    pub detect: f64,
    /// Settlers can recover a dated record of a former settlement's destruction or abandonment.
    pub archaeology: bool,
}

impl Default for Rules {
    fn default() -> Self {
        Rules {
            turns: 100, matter: 300, start_energy: 30.0, start_development: 4, life_support: 1, distance_upkeep: 2, energy_per_development: 2.0, grow_cost: 4.0, fortify_cost: 12.0,
            research_cost: 40.0, breakthrough: 0.04, blueprint_discount: 0.5, settlers_cost: 10.0, settlers_step: 2.0, weapon_cost: 20.0, probe_cost: 3.0, relay_cost: 4.0, observe_cost: 2.0,
            ping_cost: 6.0, beam_cost: 1.0, hail_cost: 4.0, monument: 0.01, hit: 0.8, hit_per_level: 0.06, hit_per_fort: 0.1, waste: 0.5, noise: 4.0, memory: 0.92, detect: 4.0, archaeology: false,
        }
    }
}

impl Rules {
    pub fn check(&self) -> Result<(), String> {
        let ok = (5..=1000).contains(&self.turns) && (10..=100_000).contains(&self.matter) && (1..=MAX_DEVELOPMENT).contains(&self.start_development) && (0..=100).contains(&self.life_support)
            && (0..=100).contains(&self.distance_upkeep) && [self.start_energy, self.energy_per_development, self.grow_cost, self.fortify_cost, self.research_cost, self.settlers_cost, self.settlers_step,
                self.weapon_cost, self.probe_cost, self.relay_cost, self.observe_cost, self.ping_cost, self.beam_cost, self.hail_cost].iter().all(|v| (0.0..=10_000.0).contains(v))
            && [self.breakthrough, self.blueprint_discount, self.hit, self.hit_per_level, self.hit_per_fort, self.waste, self.memory, self.monument].iter().all(|v| (0.0..=1.0).contains(v))
            && (0.01..=100.0).contains(&self.noise) && (0.5..=20.0).contains(&self.detect);
        if ok { Ok(()) } else { Err("A rule is outside its allowed range.".into()) }
    }
}
