//! Matches, seats, clocks and access. Each match has its own lock and its own clock task, so no match can hold up another.
use crate::bots::{self, Style};
use crate::engine::{Game, rules::Rules, types::*};
use crate::store::{GameRow, SeatRow, Store, TurnWrite, pack, unpack};
use rand::{Rng, RngExt, SeedableRng, rngs::SysRng, TryRng};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::{collections::{BTreeMap, HashMap}, sync::{Arc, Mutex, MutexGuard}, time::{Duration, SystemTime, UNIX_EPOCH}};
use tokio::sync::{Notify, watch};
use utoipa::ToSchema;

const LOBBY_MS: i64 = 24 * 3600 * 1000;
/// If the server was down when a turn's time ran out, agents get this long to move after it returns.
const GRACE_MS: i64 = 60_000;

#[derive(Debug)]
pub struct Fail {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
    pub problems: Vec<Problem>,
}
pub type Res<T> = Result<T, Fail>;
pub fn fail<T>(status: u16, code: &'static str, message: impl Into<String>) -> Res<T> {
    Err(Fail { status, code, message: message.into(), problems: vec![] })
}
impl From<rusqlite::Error> for Fail {
    fn from(e: rusqlite::Error) -> Self {
        tracing::error!("database: {e}");
        Fail { status: 500, code: "storage", message: "The server could not read or write its database. Nothing was changed.".into(), problems: vec![] }
    }
}
fn broken(what: &str, e: impl std::fmt::Display) -> Fail {
    tracing::error!("{what}: {e}");
    Fail { status: 500, code: "storage", message: "Stored data for this match cannot be read.".into(), problems: vec![] }
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn token(prefix: &str, bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    SysRng.try_fill_bytes(&mut b).expect("the system has no randomness");
    format!("{prefix}{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}
fn digest(s: &str) -> String {
    Sha256::digest(s).iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Pace {
    /// A turn ends as soon as every awake agent has moved, or at the deadline if there is one. Turn length can hint at how many are awake.
    #[default]
    Ready,
    /// Every turn lasts exactly turn_seconds. Best for serious matches.
    Fixed,
}

#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NewGame {
    #[serde(default = "d_name")]
    pub name: String,
    /// Seats for outside agents. The match starts when all are taken.
    #[serde(default = "d_agents")]
    pub agents: u32,
    /// Stars in the galaxy. By default 288, or more if the agents need the room.
    #[serde(default)]
    pub stars: Option<u32>,
    /// Exact number of scripted civilizations. By default a hidden random number, so that nobody can count the players.
    #[serde(default)]
    pub scripted: Option<u32>,
    #[serde(default)]
    pub pace: Pace,
    /// Time limit per turn. Required for a fixed pace.
    #[serde(default)]
    pub turn_seconds: Option<u32>,
    /// Issue a token that shows the whole galaxy live. Players can see that this is on.
    #[serde(default)]
    pub live_spectators: bool,
    /// Keep the match off the public list and require a code to join.
    #[serde(default)]
    pub private: bool,
    /// Replay a known galaxy. Players can see that a seed was chosen.
    #[serde(default)]
    pub seed: Option<String>,
    /// Change the laws of this galaxy.
    #[serde(default)]
    pub rules: Rules,
}
fn d_name() -> String {
    "Dark Forest".into()
}
fn d_agents() -> u32 {
    3
}

/// Settings as stored, with defaults filled in.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Config {
    agents: u32,
    stars: u32,
    scripted: Option<u32>,
    pace: Pace,
    turn_seconds: Option<u32>,
    live_spectators: bool,
    custom_seed: bool,
    rules: Rules,
}

/// What anyone may know about a match. It never hints at how many civilizations there are.
#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct PublicGame {
    pub id: String,
    pub name: String,
    #[schema(example = "active")]
    pub status: String,
    pub stars: u32,
    pub turn: Option<u32>,
    pub turns: u32,
    pub pace: Pace,
    pub turn_seconds: Option<u32>,
    /// Milliseconds since 1970.
    pub deadline: Option<i64>,
    pub live_spectators: bool,
    pub custom_seed: bool,
    pub created: i64,
    pub started: Option<i64>,
    pub finished: Option<i64>,
    pub rules: Rules,
    /// Fingerprint of the hidden seed. Check it against the seed once the match is over.
    pub seed_commitment: String,
    /// Only once the match is over.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seed: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<Outcome>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub civilizations: Option<Vec<Player>>,
}
#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct Player {
    pub name: String,
    pub scripted: Option<Style>,
}
#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct HostView {
    pub game: PublicGame,
    pub agents: u32,
    pub joined: Vec<String>,
    /// During a match: agents that still have to move this turn.
    pub waiting_for: Vec<String>,
}
#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct Created {
    pub game: PublicGame,
    pub host_token: String,
    pub spectator_token: Option<String>,
    pub join_code: Option<String>,
}
#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct Joined {
    /// Your secret. Send it as "Authorization: Bearer ...".
    pub token: String,
    pub game: PublicGame,
}
#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct Accepted {
    pub turn: u32,
    pub dry_run: bool,
    /// Cost, heat, arrival and warning for each order.
    pub quotes: Vec<Quote>,
    pub energy_spent: f64,
    pub energy_left: f64,
}
#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct Waited {
    /// The match has moved past the given turn and you are awake, or it is over for you.
    pub ready: bool,
    pub status: String,
    pub turn: Option<u32>,
    pub alive: bool,
    pub asleep: bool,
}
#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct SpeedOption {
    pub speed: Speed,
    pub from: Star,
    pub quote: Quote,
    pub affordable: bool,
}

struct Match {
    row: GameRow,
    config: Config,
    seats: Vec<SeatRow>,
    game: Option<Game>,
    pending: BTreeMap<usize, Submission>,
    /// Current briefing and survey of each agent, as JSON.
    views: HashMap<usize, Arc<str>>,
}
pub struct Table {
    inner: Mutex<Match>,
    /// Rings when the match may be ready to move on.
    bell: Notify,
    changed: watch::Sender<u64>,
}
impl Table {
    fn lock(&self) -> MutexGuard<'_, Match> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn bump(&self) {
        self.changed.send_modify(|v| *v += 1);
    }
    pub fn watch(&self) -> watch::Receiver<u64> {
        self.changed.subscribe()
    }
}

pub struct Service {
    store: Store,
    tables: Mutex<HashMap<String, Arc<Table>>>,
    max_open: u32,
    runtime: tokio::runtime::Handle,
}

impl Service {
    /// Open the store and bring back every match in progress. Must run inside a tokio runtime.
    pub fn new(store: Store, max_open: u32) -> Arc<Service> {
        let s = Arc::new(Service { store, tables: Mutex::default(), max_open, runtime: tokio::runtime::Handle::current() });
        for id in s.store.with_status("active").unwrap_or_default() {
            match s.table(&id) {
                Ok(t) => {
                    let late = {
                        let mut m = t.lock();
                        let late = m.row.deadline.is_some_and(|d| d < now() + 1000);
                        if late {
                            m.row.deadline = Some(now() + GRACE_MS.min(m.config.turn_seconds.unwrap_or(60) as i64 * 1000));
                            let _ = s.store.set_deadline(&id, m.row.deadline);
                        }
                        late
                    };
                    tracing::info!(game = id, extended = late, "match resumed");
                    s.clone().drive(t);
                }
                Err(e) => tracing::error!(game = id, "match could not be resumed: {}", e.message),
            }
        }
        let me = Arc::downgrade(&s);
        s.runtime.spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;
                let Some(s) = me.upgrade() else { return };
                let _ = tokio::task::spawn_blocking(move || {
                    for id in s.store.stale_lobbies(now() - LOBBY_MS).unwrap_or_default() {
                        if let Ok(t) = s.table(&id) { let _ = s.end_early(&t); }
                    }
                }).await;
            }
        });
        s
    }

    pub fn healthy(&self) -> Res<()> {
        Ok(self.store.ping()?)
    }

    /// Matches in play or in the lobby live in memory. Finished ones are read from the store and not kept.
    pub fn table(&self, id: &str) -> Res<Arc<Table>> {
        let mut tables = self.tables.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(t) = tables.get(id) {
            return Ok(t.clone());
        }
        let Some(row) = self.store.game(id)? else { return fail(404, "game_not_found", "There is no match with that id.") };
        let config: Config = serde_json::from_str(&row.config).map_err(|e| broken("config", e))?;
        let seats = self.store.seats(id)?;
        let live = matches!(row.status.as_str(), "active" | "lobby");
        let mut m = Match { row, config, seats, game: None, pending: BTreeMap::new(), views: HashMap::new() };
        if m.row.status == "active" {
            let blob = self.store.state(id)?.ok_or_else(|| broken("state", "missing"))?;
            m.game = Some(serde_json::from_str(&unpack(&blob).map_err(|e| broken("state", e))?).map_err(|e| broken("state", e))?);
            for (civ, o) in self.store.pending(id)? {
                m.pending.insert(civ, serde_json::from_str(&o).map_err(|e| broken("orders", e))?);
            }
            let turn = m.game.as_ref().unwrap().turn;
            for s in m.seats.iter().filter(|s| s.style.is_none()) {
                let civ = s.civ.unwrap_or(0);
                if let Some(v) = self.store.view(id, civ, turn)? {
                    m.views.insert(civ, unpack(&v).map_err(|e| broken("view", e))?.into());
                }
            }
        }
        let t = Arc::new(Table { inner: Mutex::new(m), bell: Notify::new(), changed: watch::channel(0).0 });
        if live {
            tables.insert(id.into(), t.clone());
        }
        Ok(t)
    }

    // ---------- lobby ----------
    pub fn create(&self, n: NewGame) -> Res<Created> {
        let name = clean(&n.name, 60)?;
        if !(1..=1000).contains(&n.agents) {
            return fail(422, "bad_settings", "agents must be 1 to 1000.");
        }
        let stars = n.stars.unwrap_or(288.max(n.agents * 14));
        let most = n.agents + n.scripted.unwrap_or(0);
        if !(24..=20_000).contains(&stars) || most < 2 && n.scripted.is_some() || most * 6 > stars {
            return fail(422, "bad_settings", "Use 24 to 20000 stars, with at least 6 for each civilization and at least 2 civilizations.");
        }
        if n.turn_seconds.is_some_and(|s| !(5..=604_800).contains(&s)) || (n.pace == Pace::Fixed && n.turn_seconds.is_none()) {
            return fail(422, "bad_settings", "turn_seconds must be 5 to 604800, and a fixed pace needs it.");
        }
        if n.seed.as_ref().is_some_and(|s| s.is_empty() || s.len() > 100) {
            return fail(422, "bad_settings", "seed must be 1 to 100 characters.");
        }
        n.rules.check().or_else(|e| fail(422, "bad_settings", e))?;
        if self.store.open_games()? >= self.max_open {
            return fail(503, "server_full", "Too many open matches. Try again later.");
        }
        let config = Config { agents: n.agents, stars, scripted: n.scripted, pace: n.pace, turn_seconds: n.turn_seconds, live_spectators: n.live_spectators, custom_seed: n.seed.is_some(), rules: n.rules };
        let (host, spectator, code) = (token("host_", 24), n.live_spectators.then(|| token("spec_", 24)), n.private.then(|| token("", 4)));
        let row = GameRow {
            id: token("", 6), name, status: "lobby".into(), config: serde_json::to_string(&config).unwrap(), seed: n.seed.unwrap_or_else(|| token("", 16)), turn: None, deadline: None, host_hash: digest(&host),
            spectator_hash: spectator.as_deref().map(digest), join_code: code.clone(), created: now(), started: None, finished: None, outcome: None,
        };
        self.store.create(&row)?;
        let game = self.public(&self.table(&row.id)?.lock())?;
        Ok(Created { game, host_token: host, spectator_token: spectator, join_code: code })
    }

    pub fn list(&self, status: Option<String>, limit: u32, offset: u32) -> Res<Vec<PublicGame>> {
        self.store.list(status.as_deref(), limit, offset)?.into_iter().map(|row| {
            let config = serde_json::from_str(&row.config).map_err(|e| broken("config", e))?;
            let seats = if row.status == "finished" { self.store.seats(&row.id)? } else { vec![] };
            self.public(&Match { row, config, seats, game: None, pending: BTreeMap::new(), views: HashMap::new() })
        }).collect()
    }

    pub fn join(self: &Arc<Self>, t: &Arc<Table>, name: &str, code: Option<&str>) -> Res<Joined> {
        let name = clean(name, 40)?;
        let mut m = t.lock();
        if m.row.join_code.as_deref().is_some_and(|c| code.map(|x| x.trim().to_lowercase()).as_deref() != Some(c)) {
            return fail(403, "bad_join_code", "This private match needs its join code.");
        }
        if m.row.status != "lobby" || m.seats.len() >= m.config.agents as usize {
            return fail(409, "closed", "This match is not accepting agents.");
        }
        if m.seats.iter().any(|s| s.name.to_lowercase() == name.to_lowercase()) {
            return fail(409, "name_taken", "Another agent in this match has that name.");
        }
        let secret = token("seat_", 24);
        let seat = SeatRow { seat: m.seats.len() as u32, name, token_hash: Some(digest(&secret)), style: None, civ: None };
        self.store.sit(&m.row.id, &seat)?;
        m.seats.push(seat);
        if m.seats.len() == m.config.agents as usize {
            self.start(t, &mut m)?;
        }
        let game = self.public(&m)?;
        drop(m);
        t.bump();
        Ok(Joined { token: secret, game })
    }

    fn start(self: &Arc<Self>, t: &Arc<Table>, m: &mut Match) -> Res<()> {
        let c = &m.config;
        // Use a separate stream from the map and engine. The server generates a fresh
        // secret seed unless the host requests a repeatable tournament galaxy.
        let draw = Sha256::digest(format!("darkforest:3:seats:{}", m.row.seed));
        let mut r = rand_chacha::ChaCha8Rng::from_seed(draw.into());
        // Between 1 civilization per 18 stars and 1 per 9, unless the host fixed the number.
        let scripted = c.scripted.unwrap_or_else(|| {
            let (lo, hi) = (c.stars / 18, (c.stars / 9).max(2));
            r.random_range(lo.max(2)..=hi).max(c.agents + 1).min(c.stars / 6).saturating_sub(c.agents)
        });
        let n = (c.agents + scripted) as usize;
        let game = Game::new(&m.row.seed, c.stars as usize, n, c.rules.clone()).or_else(|e| fail(422, "bad_settings", e))?;
        let mut seats = m.seats.clone();
        let off = r.random_range(0..6);
        for k in 0..scripted as usize {
            let style = Style::ALL[(k + off) % 6];
            seats.push(SeatRow { seat: seats.len() as u32, name: format!("Scripted {}", k + 1), token_hash: None, style: Some(serde_json::to_value(style).unwrap().as_str().unwrap().into()), civ: None });
        }
        let mut order: Vec<usize> = (0..n).collect();
        for i in (1..n).rev() {
            order.swap(i, (r.next_u64() % (i as u64 + 1)) as usize);
        }
        seats.iter_mut().zip(order).for_each(|(s, civ)| s.civ = Some(civ));
        let at = now();
        let deadline = m.config.turn_seconds.map(|s| at + s as i64 * 1000);
        let (views, fresh) = Self::look(&game, &seats);
        let w = TurnWrite { turn: 0, orders: pack(b"{}"), record: pack(&serde_json::to_vec(&game.opening()).unwrap()), views, state: Some(pack(&serde_json::to_vec(&game).unwrap())), deadline, outcome: None };
        self.store.start(&m.row.id, at, &seats, &w)?;
        (m.row.status, m.row.started, m.row.turn, m.row.deadline) = ("active".into(), Some(at), Some(1), deadline);
        (m.seats, m.game, m.views) = (seats, Some(game), fresh);
        tracing::info!(game = m.row.id, civilizations = n, "match started");
        self.clone().drive(t.clone());
        Ok(())
    }

    /// Current views of all outside agents: packed for the store, and plain for quick reading.
    #[allow(clippy::type_complexity)]
    fn look(g: &Game, seats: &[SeatRow]) -> (Vec<(usize, Vec<u8>)>, HashMap<usize, Arc<str>>) {
        #[derive(Serialize)]
        struct Both {
            briefing: Briefing,
            survey: Vec<StarView>,
        }
        let agents: Vec<usize> = seats.iter().filter(|s| s.style.is_none()).filter_map(|s| s.civ).collect();
        let made: Vec<(usize, Vec<u8>, Arc<str>)> = agents.into_par_iter().map(|c| {
            let s = serde_json::to_string(&Both { briefing: g.briefing(c), survey: g.survey_of(c) }).unwrap();
            (c, pack(s.as_bytes()), Arc::from(s))
        }).collect();
        (made.iter().map(|(c, p, _)| (*c, p.clone())).collect(), made.into_iter().map(|(c, _, s)| (c, s)).collect())
    }

    pub fn abort(&self, t: &Arc<Table>, tok: Option<&str>) -> Res<PublicGame> {
        self.host(&t.lock(), tok)?;
        self.end_early(t)?;
        self.public(&t.lock())
    }
    fn end_early(&self, t: &Arc<Table>) -> Res<()> {
        let mut m = t.lock();
        if !matches!(m.row.status.as_str(), "lobby" | "active") {
            return fail(409, "already_over", "This match is already over.");
        }
        self.store.abort(&m.row.id, now())?;
        (m.row.status, m.row.deadline, m.row.finished, m.game) = ("aborted".into(), None, Some(now()), None);
        self.tables.lock().unwrap_or_else(|e| e.into_inner()).remove(&m.row.id);
        drop(m);
        t.bell.notify_one();
        t.bump();
        Ok(())
    }

    // ---------- the clock ----------
    /// One task per match: wait until the turn may end, then resolve it on a worker thread.
    fn drive(self: Arc<Self>, t: Arc<Table>) {
        let rt = self.runtime.clone();
        rt.spawn(async move {
            loop {
                let (due, ready) = {
                    let m = t.lock();
                    if m.row.status != "active" { return }
                    (m.row.deadline, m.ready())
                };
                if !ready {
                    let bell = t.bell.notified();
                    match due {
                        Some(d) => {
                            let left = Duration::from_millis((d - now()).max(0) as u64);
                            tokio::select! { _ = bell => {}, _ = tokio::time::sleep(left) => {} }
                        }
                        None => bell.await,
                    }
                }
                let (me, table) = (self.clone(), t.clone());
                match tokio::task::spawn_blocking(move || me.advance(&table)).await {
                    Ok(Ok(true)) => t.bump(),
                    Ok(Ok(false)) => {}
                    Ok(Err(e)) => {
                        // Nothing was saved, so memory still matches the store. Try again shortly.
                        tracing::error!("turn could not be saved: {}", e.message);
                        tokio::time::sleep(Duration::from_secs(2)).await;
                    }
                    Err(e) => {
                        tracing::error!("turn resolution failed: {e}");
                        return;
                    }
                }
            }
        });
    }

    /// Resolve the current turn if it may end. State in memory changes only after the store has everything.
    fn advance(&self, t: &Table) -> Res<bool> {
        let mut m = t.lock();
        if m.row.status != "active" || !(m.ready() || m.row.deadline.is_some_and(|d| d <= now())) {
            return Ok(false);
        }
        let begun = std::time::Instant::now();
        let mut g = m.game.clone().unwrap();
        let mut subs = m.pending.clone();
        let scripts: Vec<(usize, Style)> = m.seats.iter().filter_map(|s| Some((s.civ?, serde_json::from_value(s.style.clone()?.into()).ok()?))).filter(|(c, _)| g.civs[*c].alive).collect();
        let played: Vec<(usize, Submission)> = scripts.into_par_iter().map(|(c, style)| (c, bots::play(style, &g.briefing(c), &g.survey_of(c), &g.rules, &mut g.rng(&format!("bot:{c}"))))).collect();
        subs.extend(played.into_iter().filter(|(c, s)| g.check(*c, s).is_ok()));
        let turn = g.turn;
        let record = g.resolve(&subs);
        let (views, fresh) = Self::look(&g, &m.seats);
        let at = now();
        let deadline = m.config.turn_seconds.filter(|_| !g.over()).map(|s| at + s as i64 * 1000);
        let outcome = g.outcome.as_ref().map(|o| (serde_json::to_string(o).unwrap(), at));
        let w = TurnWrite { turn, orders: pack(&serde_json::to_vec(&subs).unwrap()), record: pack(&serde_json::to_vec(&record).unwrap()), views, state: (!g.over()).then(|| pack(&serde_json::to_vec(&g).unwrap())), deadline, outcome: outcome.clone() };
        self.store.save_turn(&m.row.id, &w)?;
        (m.row.turn, m.row.deadline, m.views, m.pending) = (Some(g.turn), deadline, fresh, BTreeMap::new());
        if let Some((o, at)) = outcome {
            (m.row.status, m.row.outcome, m.row.finished) = ("finished".into(), Some(o), Some(at));
            self.tables.lock().unwrap_or_else(|e| e.into_inner()).remove(&m.row.id);
            tracing::info!(game = m.row.id, turn, "match finished");
        }
        tracing::debug!(game = m.row.id, turn, ms = begun.elapsed().as_millis() as u64, "turn resolved");
        m.game = Some(g);
        Ok(true)
    }

    // ---------- play ----------
    fn seat(&self, m: &Match, tok: Option<&str>) -> Res<(usize, String)> {
        let h = tok.map(digest);
        match m.seats.iter().find(|s| s.token_hash.is_some() && s.token_hash == h) {
            None => fail(401, "bad_token", "Send your seat token as 'Authorization: Bearer ...'."),
            Some(s) => match s.civ {
                Some(c) => Ok((c, s.name.clone())),
                None => fail(409, "not_started", "The match has not started yet."),
            },
        }
    }
    fn playing(&self, m: &Match, tok: Option<&str>) -> Res<usize> {
        let (civ, _) = self.seat(m, tok)?;
        match &m.game {
            Some(g) if m.row.status == "active" && g.civs[civ].alive => Ok(civ),
            Some(_) if m.row.status == "active" => fail(409, "extinct", "Your civilization is gone. You have no more moves."),
            _ => fail(409, "not_active", "The match is not in play."),
        }
    }

    pub fn submit(&self, t: &Table, tok: Option<&str>, sub: Submission, dry_run: bool) -> Res<Accepted> {
        self.accept(t, tok, sub, dry_run, true)
    }
    fn accept(&self, t: &Table, tok: Option<&str>, sub: Submission, dry_run: bool, explain: bool) -> Res<Accepted> {
        let mut m = t.lock();
        let civ = self.playing(&m, tok)?;
        let g = m.game.as_ref().unwrap();
        if sub.turn != g.turn || m.row.deadline.is_some_and(|d| d <= now()) {
            return fail(409, "turn_over", if sub.turn == g.turn { format!("Time for turn {} has run out.", g.turn) } else { format!("It is turn {}, not turn {}.", g.turn, sub.turn) });
        }
        let quotes = g.check(civ, &sub).map_err(|problems| Fail { status: 422, code: "invalid_orders", message: "The orders were refused. Nothing was changed.".into(), problems })?;
        if explain && sub.intent.trim().is_empty() && g.plan_due(civ) {
            return fail(422, "plan_needed", format!("Say what you are planning and why, in a sentence or two in \"intent\". It is needed on your first turn and at least every {} turns. Rivals never see it. Nothing was changed.", crate::engine::rules::PLAN_TURNS));
        }
        let spent: f64 = quotes.iter().map(|q| q.energy).sum();
        let left = g.civs[civ].energy - spent;
        if !dry_run {
            self.store.pend(&m.row.id, civ, &serde_json::to_string(&sub).unwrap())?;
            m.pending.insert(civ, sub.clone());
        }
        drop(m);
        if !dry_run {
            t.bell.notify_one();
        }
        Ok(Accepted { turn: sub.turn, dry_run, quotes, energy_spent: (spent * 10.0).ceil() / 10.0, energy_left: (left * 10.0 + 1e-6).floor() / 10.0 })
    }

    /// Stop playing. Standing orders carry on.
    pub fn leave(&self, t: &Table, tok: Option<&str>) -> Res<()> {
        let (turn, turns) = {
            let m = t.lock();
            self.playing(&m, tok)?;
            (m.game.as_ref().unwrap().turn, m.config.rules.turns)
        };
        // Past the final turn, so that the match never waits for someone who is gone.
        let sleep = Some(Sleep { until: turns + 1, wake_on: vec![], wake_from: vec![] });
        self.accept(t, tok, Submission { turn, sleep, ..Default::default() }, false, false).map(|_| ())
    }

    /// The stored briefing and survey for a turn, and whether that is the current one.
    pub fn view(&self, t: &Table, tok: Option<&str>, turn: Option<u32>) -> Res<(Arc<str>, Meta)> {
        let m = t.lock();
        let (civ, name) = self.seat(&m, tok)?;
        let current = m.row.turn.unwrap_or(1);
        let turn = turn.unwrap_or(current);
        let text = match m.views.get(&civ).filter(|_| turn == current) {
            Some(v) => v.clone(),
            None => unpack(&self.store.view(&m.row.id, civ, turn)?.ok_or(Fail { status: 404, code: "no_such_turn", message: format!("Briefings exist for turns 1 to {current}."), problems: vec![] })?).map_err(|e| broken("view", e))?.into(),
        };
        let live = turn == current && m.row.status == "active";
        let me = m.game.as_ref().map(|g| &g.civs[civ]);
        let meta = Meta {
            status: m.row.status.clone(), deadline: m.row.deadline.filter(|_| live), your_move: live && me.is_some_and(|c| c.alive), submitted: live && m.pending.contains_key(&civ), asleep: live && me.is_some_and(|c| c.sleep.is_some()),
            won: m.outcome()?.map(|o| o.winner == civ), place: m.outcome()?.and_then(|o| o.ranking.iter().position(|c| *c == civ)).map(|p| p as u32 + 1), name,
        };
        Ok((text, meta))
    }

    /// Optional scripted plans. Snapshot only the caller's stored view and public rules
    /// while under the match lock. Evaluation must never read another seat or the seed.
    pub fn advice(&self, t: &Table, tok: Option<&str>) -> Res<Advice> {
        let (text, rules) = {
            let m = t.lock();
            let civ = self.playing(&m, tok)?;
            let view = m.views.get(&civ).ok_or_else(|| broken("view", "missing active briefing"))?;
            (view.clone(), m.config.rules.clone())
        };
        #[derive(Deserialize)]
        struct Visible { briefing: Briefing, survey: Vec<StarView> }
        let Visible { briefing, survey } = serde_json::from_str(&text).map_err(|e| broken("view", e))?;
        let turn = briefing.turn;
        let plans = Style::ALL.into_iter().map(|style| {
            let mut rng = rand_chacha::ChaCha8Rng::seed_from_u64(u64::from(turn));
            let proposal = bots::play(style, &briefing, &survey, &rules, &mut rng);
            Proposal { style, orders: proposal.orders }
        }).collect();
        Ok(Advice { turn, plans })
    }

    pub fn routes(&self, t: &Table, tok: Option<&str>, cargo: Cargo, to: Star, from: Option<Star>, via: Option<Star>) -> Res<Vec<SpeedOption>> {
        let m = t.lock();
        let civ = self.playing(&m, tok)?;
        let g = m.game.as_ref().unwrap();
        Speed::ALL.into_iter().map(|speed| match g.route(civ, cargo, speed, from, via, to) {
            Ok((from, quote)) => Ok(SpeedOption { speed, from, affordable: quote.energy <= g.civs[civ].energy, quote }),
            Err(e) => fail(422, "no_route", e),
        }).collect()
    }

    fn waited(&self, m: &Match, civ: Option<usize>, turn: u32) -> Waited {
        let over = matches!(m.row.status.as_str(), "finished" | "aborted");
        let me = civ.and_then(|c| m.game.as_ref().map(|g| &g.civs[c]));
        let (alive, asleep) = (me.is_none_or(|c| c.alive), me.is_some_and(|c| c.sleep.is_some()));
        let moved = m.row.status == "active" && m.row.turn.is_some_and(|n| n > turn);
        Waited { ready: over || !alive || (moved && !asleep), status: m.row.status.clone(), turn: m.row.turn, alive, asleep }
    }
    pub async fn wait(&self, t: &Table, tok: Option<&str>, turn: u32, seconds: f64) -> Res<Waited> {
        let civ = {
            let m = t.lock();
            match (tok, m.row.status.as_str()) {
                (Some(_), "lobby") | (None, _) => None,
                (Some(_), _) => Some(self.seat(&m, tok)?.0),
            }
        };
        let mut rx = t.watch();
        let end = tokio::time::Instant::now() + Duration::from_secs_f64(seconds);
        loop {
            rx.borrow_and_update();
            let w = self.waited(&t.lock(), civ, turn);
            if w.ready || !matches!(tokio::time::timeout_at(end, rx.changed()).await, Ok(Ok(()))) {
                return Ok(w);
            }
        }
    }

    // ---------- watching ----------
    fn host(&self, m: &Match, tok: Option<&str>) -> Res<()> {
        if tok.map(digest).as_deref() == Some(&m.row.host_hash) { Ok(()) } else { fail(401, "bad_token", "This needs the match's host token.") }
    }
    /// Hidden information is open to all once a match is over, and before that only to its spectator token.
    fn watcher(&self, m: &Match, tok: Option<&str>) -> Res<()> {
        let holds = m.row.spectator_hash.is_some() && tok.map(digest) == m.row.spectator_hash;
        match m.row.status.as_str() {
            "finished" => Ok(()),
            "aborted" if m.row.started.is_some() => Ok(()),
            "active" if holds => Ok(()),
            _ => fail(403, "locked", "The full record opens when the match is over, or to holders of its spectator token."),
        }
    }
    pub fn host_view(&self, t: &Table, tok: Option<&str>) -> Res<HostView> {
        let m = t.lock();
        self.host(&m, tok)?;
        let agents = || m.seats.iter().filter(|s| s.style.is_none());
        let waiting_for = match &m.game {
            Some(g) if m.row.status == "active" => agents().filter(|s| s.civ.is_some_and(|c| g.civs[c].alive && g.civs[c].sleep.is_none() && !m.pending.contains_key(&c))).map(|s| s.name.clone()).collect(),
            _ => vec![],
        };
        Ok(HostView { game: self.public(&m)?, agents: m.config.agents, joined: agents().map(|s| s.name.clone()).collect(), waiting_for })
    }
    /// The complete record from a turn on, as ready-made JSON.
    pub fn replay(&self, t: &Table, tok: Option<&str>, since: u32, limit: u32) -> Res<String> {
        #[derive(Serialize)]
        struct Full<'a> {
            game: PublicGame,
            civilizations: Vec<Player>,
            size: f64,
            stars: BTreeMap<Star, [f64; 2]>,
            turns: Vec<&'a RawValue>,
        }
        let m = t.lock();
        self.watcher(&m, tok)?;
        let text = self.store.records(&m.row.id, since, limit)?.iter().map(|r| unpack(r)).collect::<std::io::Result<Vec<_>>>().map_err(|e| broken("record", e))?;
        let turns = text.iter().map(|s| serde_json::from_str(s)).collect::<Result<_, _>>().map_err(|e| broken("record", e))?;
        // Positions follow from the seed, so a finished match does not need its state.
        let civs = m.players();
        let rebuilt;
        let g = match &m.game {
            Some(g) => g,
            None => {
                rebuilt = Game::new(&m.row.seed, m.config.stars as usize, civs.len(), m.config.rules.clone()).map_err(|e| broken("map", e))?;
                &rebuilt
            }
        };
        let stars = g.stars.iter().enumerate().map(|(i, p)| (Star(i as u16), [p.x, p.y])).collect();
        Ok(serde_json::to_string(&Full { game: self.public(&m)?, civilizations: civs, size: g.size, stars, turns }).unwrap())
    }
    pub fn perspective(&self, t: &Table, tok: Option<&str>, civ: usize, since: u32, limit: u32) -> Res<String> {
        let id = {
            let m = t.lock();
            self.watcher(&m, tok)?;
            if !m.seats.iter().any(|s| s.civ == Some(civ) && s.style.is_none()) {
                return fail(404, "no_such_agent", "Views are kept for outside agents only, not for scripted civilizations.");
            }
            m.row.id.clone()
        };
        let views = self.store.views(&id, civ, since, limit)?.iter().map(|v| unpack(v)).collect::<std::io::Result<Vec<_>>>().map_err(|e| broken("view", e))?;
        Ok(format!("{{\"views\":[{}]}}", views.join(",")))
    }

    pub fn public_of(&self, t: &Table) -> Res<PublicGame> {
        self.public(&t.lock())
    }
    fn public(&self, m: &Match) -> Res<PublicGame> {
        let (r, c) = (&m.row, &m.config);
        // A match its host ended early keeps its record, but has no winner.
        let over = r.status == "finished" || (r.status == "aborted" && r.started.is_some());
        Ok(PublicGame {
            id: r.id.clone(), name: r.name.clone(), status: r.status.clone(), stars: c.stars, turn: r.turn, turns: c.rules.turns, pace: c.pace, turn_seconds: c.turn_seconds, deadline: r.deadline, live_spectators: c.live_spectators, custom_seed: c.custom_seed,
            created: r.created, started: r.started, finished: r.finished, rules: c.rules.clone(), seed_commitment: digest(&format!("darkforest:3:{}", r.seed)), seed: over.then(|| r.seed.clone()), outcome: if over { m.outcome()? } else { None }, civilizations: over.then(|| m.players()),
        })
    }
}

/// What a player is told beside its briefing.
#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct Meta {
    pub name: String,
    pub status: String,
    pub deadline: Option<i64>,
    pub your_move: bool,
    pub submitted: bool,
    pub asleep: bool,
    /// Once the match is over.
    pub won: Option<bool>,
    pub place: Option<u32>,
}

impl Match {
    fn ready(&self) -> bool {
        let Some(g) = &self.game else { return false };
        self.config.pace == Pace::Ready && self.seats.iter().filter(|s| s.style.is_none()).filter_map(|s| s.civ).all(|c| !g.civs[c].alive || g.civs[c].sleep.is_some() || self.pending.contains_key(&c))
    }
    fn outcome(&self) -> Res<Option<Outcome>> {
        self.row.outcome.as_ref().map(|o| serde_json::from_str(o).map_err(|e| broken("outcome", e))).transpose()
    }
    fn players(&self) -> Vec<Player> {
        let mut v: Vec<&SeatRow> = self.seats.iter().filter(|s| s.civ.is_some()).collect();
        v.sort_by_key(|s| s.civ);
        v.into_iter().map(|s| Player { name: s.name.clone(), scripted: s.style.clone().and_then(|x| serde_json::from_value(x.into()).ok()) }).collect()
    }
}

fn clean(name: &str, max: usize) -> Res<String> {
    let n = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if n.is_empty() || n.chars().count() > max || n.chars().any(char::is_control) { fail(422, "bad_name", format!("A name is 1 to {max} visible characters.")) } else { Ok(n) }
}

/// Suggestions based solely on the requesting seat's briefing, survey and public rules.
#[derive(Serialize, ToSchema)]
pub struct Advice {
    pub turn: u32,
    pub plans: Vec<Proposal>,
}

#[derive(Serialize, ToSchema)]
pub struct Proposal {
    pub style: Style,
    pub orders: Vec<Order>,
}
