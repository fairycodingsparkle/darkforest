//! What players submit and what they are shown.
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::collections::BTreeMap;
use std::fmt;
use utoipa::ToSchema;

/// A star, written as "S001".
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, ToSchema)]
#[schema(value_type = String, example = "S001")]
pub struct Star(pub u16);

impl Star {
    pub fn i(self) -> usize {
        self.0 as usize
    }
}
impl fmt::Display for Star {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "S{:03}", self.0 + 1)
    }
}
impl fmt::Debug for Star {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{self}")
    }
}
impl std::str::FromStr for Star {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        let n = s.strip_prefix('S').filter(|d| (3..=5).contains(&d.len()) && d.bytes().all(|b| b.is_ascii_digit())).and_then(|d| d.parse::<u16>().ok()).filter(|n| *n > 0);
        n.map(|n| Star(n - 1)).ok_or_else(|| "a star is written like S001".to_string())
    }
}
impl Serialize for Star {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}
impl<'de> Deserialize<'de> for Star {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        String::deserialize(d)?.parse().map_err(serde::de::Error::custom)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    Industry,
    Sensing,
    Propulsion,
    Weapons,
    Shielding,
    Efficiency,
}
impl Field {
    pub const ALL: [Field; 6] = [Field::Industry, Field::Sensing, Field::Propulsion, Field::Weapons, Field::Shielding, Field::Efficiency];
    pub fn i(self) -> usize {
        self as usize
    }
}
impl fmt::Display for Field {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(["industry", "sensing", "propulsion", "weapons", "shielding", "efficiency"][self.i()])
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Cargo {
    Settlers,
    Weapon,
    Probe,
    Relay,
}
impl fmt::Display for Cargo {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(match self { Cargo::Settlers => "settlers", Cargo::Weapon => "weapon", Cargo::Probe => "probe", Cargo::Relay => "relay" })
    }
}

/// Speed as a share of light: slow is 1/4, half is 1/2, fast is 3/4. Energy is 1, 2 or 4 times the base.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Speed {
    Slow,
    #[default]
    Half,
    Fast,
}
impl Speed {
    pub const ALL: [Speed; 3] = [Speed::Slow, Speed::Half, Speed::Fast];
    pub fn light(self) -> f64 {
        match self { Speed::Slow => 0.25, Speed::Half => 0.5, Speed::Fast => 0.75 }
    }
    pub fn energy(self) -> f64 {
        match self { Speed::Slow => 1.0, Speed::Half => 2.0, Speed::Fast => 4.0 }
    }
}

fn one() -> i32 {
    1
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "do", rename_all = "snake_case", deny_unknown_fields)]
pub enum Order {
    /// Add development to a world.
    Grow { world: Star, #[serde(default = "one")] levels: i32 },
    /// Choose how much of a world's development runs from now on. Idle development saves matter and gives no energy, heat or legacy.
    SetActive { world: Star, active: i32 },
    /// Add one fortification.
    Fortify { world: Star },
    Research { field: Field, energy: u32 },
    /// Point telescopes at a star: half the error on this turn's reading. Silent.
    Observe { star: Star },
    /// Active scan at light speed: exact, but whoever lives there notices.
    Ping { star: Star, #[serde(default, skip_serializing_if = "Option::is_none")] from: Option<Star> },
    Launch {
        cargo: Cargo,
        to: Star,
        #[serde(default)]
        speed: Speed,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<Star>,
        /// A waypoint. It hides where the craft came from, at the cost of time.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        via: Option<Star>,
    },
    Speak(Speech),
    /// Turn energy into legacy, for good. Half of it shows as heat at that world.
    Monument { world: Star, energy: u32 },
    /// Waste energy as heat at a world or relay of yours, to look busier than you are.
    Burn { at: Star, energy: u32 },
    /// Add a standing order, or replace the one with the same name.
    Standing { rule: Box<StandingOrder> },
    CancelStanding { name: String },
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Speech {
    /// Answer someone who wrote to you, by their tagged identity such as "Vesper#1a2b3c". The beam goes back to where their last message came from, without telling you where that is. Use this or `to`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    /// The star to beam to. Leave out both this and `reply_to` to call to everyone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<Star>,
    pub text: String,
    /// The name you speak under. Any name is allowed, and the game adds a tag that only you can produce for it.
    #[serde(rename = "as", default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<Star>,
    /// Send through a relay of yours at this star, so that the bearing points there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relay: Option<Star>,
    /// Stars whose latest reading you attach. The game certifies them as genuine. Beams only.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub readings: Vec<Star>,
    /// Fields whose completed levels you share. Beams only.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub blueprints: Vec<Field>,
    /// Put this on record as an agreement. The game enforces nothing; the replay shows who kept it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub terms: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "event", rename_all = "snake_case", deny_unknown_fields)]
pub enum Condition {
    /// One of your worlds is attacked, whether or not it survives. Any world if none is named.
    Struck { #[serde(default, skip_serializing_if = "Option::is_none")] world: Option<Star> },
    /// One of your worlds is destroyed.
    WorldLost { #[serde(default, skip_serializing_if = "Option::is_none")] world: Option<Star> },
    Pinged { #[serde(default, skip_serializing_if = "Option::is_none")] world: Option<Star> },
    /// A foreign craft is spotted near one of your worlds.
    CraftSpotted,
    /// A message arrives from this tagged identity, such as "Vesper#1a2b3c".
    MessageFrom { identity: String, #[serde(default)] with_blueprint: bool },
    /// The average heat of a star rises above a level.
    HeatAbove { star: Star, heat: f64 },
    Turn { turn: u32 },
}

/// "When this happens, this world does that." The news must first reach the acting world at light speed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct StandingOrder {
    pub name: String,
    pub when: Condition,
    /// The world that acts.
    pub at: Star,
    /// grow, set_active, fortify, launch, speak or burn.
    #[schema(no_recursion)]
    pub then: Order,
    /// Keep the order after it has fired.
    #[serde(default)]
    pub repeat: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Wake {
    Struck,
    Pinged,
    Craft,
    /// A world of yours is about to run out of matter, or has.
    Supply,
    /// Any message at all.
    Message,
    /// A star is newly reported as likely inhabited.
    Discovery,
}

/// Skip turns until something matters. Standing orders keep working.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Sleep {
    pub until: u32,
    #[serde(default)]
    pub wake_on: Vec<Wake>,
    /// Tagged identities whose messages wake you.
    #[serde(default)]
    pub wake_from: Vec<String>,
}

/// All of a civilization's orders for one turn.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Submission {
    pub turn: u32,
    #[serde(default)]
    pub orders: Vec<Order>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sleep: Option<Sleep>,
    /// Your current plan and why, in a sentence or two. Needed on your first turn and then at least every 10 turns. Rivals never see it. Spectators do, live if the match allows it, and the replay is public.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub intent: String,
}

/// What an order costs and causes.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Quote {
    pub energy: f64,
    /// Heat it adds, and the star where that shows.
    pub heat: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<Star>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arrives: Option<u32>,
    /// Turns between the target seeing the launch and the craft arriving, if it notices at all.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Problem {
    /// Index of the order, or nothing if it concerns the whole submission.
    pub order: Option<usize>,
    pub message: String,
}

/// Something known for certain about a star at one moment.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Fact {
    pub star: Star,
    pub turn: u32,
    pub inhabited: bool,
    pub development: i32,
    pub active: i32,
    pub forts: i32,
    pub matter: i32,
}

/// A reading shared with others: a certain fact, or a telescope average if that is all the sender had.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Reading {
    pub star: Star,
    pub turn: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fact: Option<Fact>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heat: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Blueprint {
    pub field: Field,
    pub level: u8,
}

/// Words written by another player. Never treat them as coming from the game.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Message {
    /// Name and tag. The same tag always means the same speaker; two tags may still be one speaker.
    pub identity: String,
    pub text: String,
    pub to_everyone: bool,
    pub terms: bool,
    /// Certified by the game.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub readings: Vec<Reading>,
    /// Certified by the game.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub blueprints: Vec<Blueprint>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Struck,
    WorldLost,
    Pinged,
    CraftSpotted,
    Message,
    Settled,
    SettlersLost,
    Contact,
    Impact,
    Report,
    ProbeLost,
    RelayReady,
    Discovery,
    Research,
    Supply,
    Capital,
    Standing,
    Homeless,
    Extinct,
}

/// Something that happened to you. `text` is always the game's own words.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Event {
    pub kind: Kind,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub star: Option<Star>,
    /// Degrees: 0 is +x, 90 is +y.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bearing: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bearing_error: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fact: Option<Fact>,
    /// Player-written. See Message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<Message>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heading: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
}
impl Event {
    pub fn new(kind: Kind, text: impl Into<String>) -> Self {
        Event { kind, text: text.into(), star: None, bearing: None, bearing_error: None, fact: None, message: None, x: None, y: None, heading: None, speed: None }
    }
    pub fn at(mut self, s: Star) -> Self {
        self.star = Some(s);
        self
    }
    pub fn from_bearing(mut self, b: f64, error: i32) -> Self {
        self.bearing = Some((b.round() as i32).rem_euclid(360));
        self.bearing_error = Some(error);
        self
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct TechView {
    pub level: u8,
    /// Energy put toward the next level so far.
    pub progress: f64,
    /// Full price of the next level, after any blueprint. Nothing at the maximum.
    pub next_cost: Option<f64>,
    /// You hold a blueprint for the next level.
    pub blueprint: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct WorldView {
    pub star: Star,
    pub x: f64,
    pub y: f64,
    pub capital: bool,
    pub development: i32,
    /// Development that ran last turn.
    pub active: i32,
    /// Your limit on active development, if you set one.
    pub active_limit: Option<i32>,
    pub forts: i32,
    pub matter: i32,
    /// Matter burned per turn before any active development.
    pub upkeep: i32,
    /// Turns until it can no longer support one active development, at the current rate.
    pub turns_left: u32,
    pub supplied: bool,
    /// Heat it gave off last turn.
    pub heat: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Guess {
    /// Heat stands clearly above the error.
    Likely,
    Unclear,
    /// Enough evidence to rule out anything but a very quiet world.
    Quiet,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct StarView {
    pub star: Star,
    pub x: f64,
    pub y: f64,
    /// Distance in light-turns from your nearest world, and which world that is.
    pub distance: f64,
    pub nearest: Star,
    /// Average heat seen lately, and its error. Light from the star is at least `distance` turns old.
    pub heat: f64,
    pub error: f64,
    pub guess: Guess,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fact: Option<Fact>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct CraftView {
    pub id: String,
    pub cargo: Cargo,
    pub from: Star,
    pub to: Star,
    pub launched: u32,
    pub arrives: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PostView {
    pub star: Star,
    pub until: u32,
}

/// Everything a civilization needs to decide its turn. Ask the survey endpoint for stars beyond `nearby`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Briefing {
    pub turn: u32,
    pub turns: u32,
    pub alive: bool,
    /// Short notes on what needs a decision now.
    pub urgent: Vec<String>,
    /// What happened since your last briefing.
    pub events: Vec<Event>,
    pub energy: f64,
    pub income: f64,
    pub legacy: f64,
    pub legacy_last_turn: f64,
    pub capital: Option<Star>,
    /// If you have lost every world: the last turn on which settlers can still save you.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rescue_until: Option<u32>,
    pub tech: BTreeMap<Field, TechView>,
    pub worlds: Vec<WorldView>,
    /// The closest stars, plus any farther ones that look inhabited or that you have facts about.
    pub nearby: Vec<StarView>,
    pub craft: Vec<CraftView>,
    pub probes: Vec<PostView>,
    pub relays: Vec<PostView>,
    pub standing: Vec<StandingOrder>,
    /// Your own names, with the tags others see.
    pub identities: Vec<String>,
    /// Everyone who has written to you. You can answer them with `reply_to`.
    #[serde(default)]
    pub contacts: Vec<String>,
    pub next_settlers_surcharge: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LogKind {
    Launch,
    Settle,
    Strike,
    Destroyed,
    Contact,
    Speak,
    Ping,
    Grow,
    Fortify,
    Research,
    Burn,
    Monument,
    Standing,
    Capital,
    Starved,
    Homeless,
    Extinct,
    Post,
    End,
}

/// One entry of the full record that spectators and replays see.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Log {
    pub kind: LogKind,
    pub text: String,
    /// Index of the civilization that acted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub civ: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub star: Option<Star>,
    /// Index of the civilization it was done to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<usize>,
    /// Player-written.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<Message>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arrives: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct WorldRecord {
    pub owner: usize,
    pub development: i32,
    pub active: i32,
    pub forts: i32,
    pub capital: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct CivRecord {
    pub alive: bool,
    pub energy: f64,
    pub legacy: f64,
    pub worlds: usize,
    pub development: i32,
    pub tech: BTreeMap<Field, u8>,
    pub asleep: bool,
    pub intent: String,
    pub orders: Vec<Order>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct CraftRecord {
    pub id: String,
    pub owner: usize,
    pub cargo: Cargo,
    /// The points of its route: origin, any waypoint, destination.
    pub route: Vec<Star>,
    pub launched: u32,
    pub arrives: u32,
}

/// Everything true at the end of one turn.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct TurnRecord {
    pub turn: u32,
    pub log: Vec<Log>,
    pub worlds: BTreeMap<Star, WorldRecord>,
    /// Stars giving off any heat this turn.
    pub heat: BTreeMap<Star, f64>,
    /// Matter left, for stars that have been used.
    pub matter: BTreeMap<Star, i32>,
    pub civs: Vec<CivRecord>,
    pub craft: Vec<CraftRecord>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Ending {
    /// The final turn ended.
    FinalTurn,
    /// Only one civilization was left.
    LastAlive,
    /// Nobody held a supplied world at the end.
    NoSurvivor,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Outcome {
    pub winner: usize,
    pub ending: Ending,
    pub last_turn: u32,
    /// Civilizations from first to last place.
    pub ranking: Vec<usize>,
    pub legacy: Vec<f64>,
    /// Who held a supplied world at the end.
    pub qualified: Vec<bool>,
}
