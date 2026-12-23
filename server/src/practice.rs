//! A private, single-player table for the browser. Only the player's view crosses the
//! boundary during play. Save files are seeds and decisions, never serialized game state.
use crate::{
    bots::{self, Style},
    engine::{Game, Geometry, rules::Rules, types::*},
};
use rand::RngExt;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Command {
    Past,
    Start {
        seed: String,
        turns: u32,
        history: Vec<Vec<Order>>,
        #[serde(default)]
        grid: bool,
    },
    Quote {
        turn: u32,
        orders: Vec<Order>,
    },
    Play {
        turn: u32,
        orders: Vec<Order>,
    },
}

struct Table {
    game: Game,
    opponents: Vec<Style>,
    records: Vec<TurnRecord>,
    views: Vec<Value>,
}

impl Table {
    fn new(seed: &str, turns: u32, grid: bool) -> Result<Self, String> {
        if seed.is_empty() || seed.len() > 64 || seed.chars().any(char::is_control) {
            return Err("Choose a seed of 1–64 bytes.".into());
        }
        let (stars, count) = match turns {
            24 => (48, 4),
            60 => (96, 8),
            100 => (144, 12),
            _ => return Err("Unknown game length.".into()),
        };
        let rules = Rules {
            turns,
            ..Rules::default()
        };
        let geometry = if grid {
            Geometry::Grid
        } else {
            Geometry::Original
        };
        let game = Game::with_geometry(seed, stars, count, rules, geometry)?;
        let mut rng = game.rng("practice:styles");
        let mut opponents = Vec::new();
        while opponents.len() < count - 1 {
            let mut deck = Style::ALL;
            for i in (1..deck.len()).rev() {
                deck.swap(i, rng.random_range(0..=i));
            }
            opponents.extend(deck.into_iter().take(count - 1 - opponents.len()));
        }
        let records = vec![game.opening()];
        Ok(Self {
            game,
            opponents,
            records,
            views: vec![],
        })
    }

    fn view(&self) -> Value {
        let mut briefing = self.game.briefing(0);
        // The API asks agents to narrate their plan. Practice has no such requirement.
        if self.game.plan_due(0) {
            briefing.urgent.pop();
        }
        json!({"briefing": briefing, "survey": self.game.survey_of(0)})
    }

    fn suggestion(&self, style: Style, seat: usize) -> Submission {
        let g = &self.game;
        bots::play_with_geometry(
            style,
            &g.briefing(seat),
            &g.survey_of(seat),
            &g.rules,
            &mut g.rng(&format!("bot:{seat}")),
            g.geometry,
        )
    }

    fn check(&self, turn: u32, orders: Vec<Order>) -> Result<(Submission, Vec<Quote>), String> {
        if self.game.over() || !self.game.civs[0].alive {
            return Err("This game has ended.".into());
        }
        let submission = Submission {
            turn,
            orders,
            sleep: None,
            intent: String::new(),
        };
        let quotes = self.game.check(0, &submission).map_err(|errors| {
            errors
                .into_iter()
                .map(|p| match p.order {
                    Some(n) => format!("Order {} · {}", n + 1, p.message),
                    None => p.message,
                })
                .collect::<Vec<_>>()
                .join(" ")
        })?;
        Ok((submission, quotes))
    }

    fn play(&mut self, turn: u32, orders: Vec<Order>) -> Result<(), String> {
        let (submission, _) = self.check(turn, orders)?;
        let mut moves = BTreeMap::from([(0, submission)]);
        loop {
            self.views.push(self.view());
            for (i, &style) in self.opponents.iter().enumerate() {
                if self.game.civs[i + 1].alive {
                    let sub = self.suggestion(style, i + 1);
                    debug_assert!(self.game.check(i + 1, &sub).is_ok());
                    moves.insert(i + 1, sub);
                }
            }
            self.records.push(self.game.resolve(&moves));
            if self.game.over() || self.game.civs[0].alive {
                return Ok(());
            }
            // Once eliminated, resolve the remaining bots so the replay has a real outcome.
            moves.clear();
        }
    }

    fn snapshot(&self) -> Value {
        let g = &self.game;
        let Some(outcome) = &g.outcome else {
            let mut suggestions = json!({});
            for style in Style::ALL {
                let key = serde_json::to_value(style).unwrap();
                suggestions[key.as_str().unwrap()] = json!(self.suggestion(style, 0).orders);
            }
            // The player already knows the route it ordered. Draw at the end of the last
            // resolved turn, so a just-launched ship is still at its origin.
            let flights: Vec<_> = g
                .craft
                .iter()
                .filter(|c| c.owner == 0)
                .map(|c| {
                    let (x, y, heading) = g.position(c, g.turn - 1 - c.launched);
                    json!({"id":format!("C{}",c.no),"via":c.via,"x":x,"y":y,"heading":heading})
                })
                .collect();
            return json!({"flights": flights, "view": self.view(), "size": g.size, "rules": g.rules,
                          "suggestions": suggestions});
        };
        let mut players = vec![json!({"name":"You","scripted":null})];
        for (i, style) in self.opponents.iter().enumerate() {
            players.push(json!({"name": format!("{} · {style:?}", i + 1), "scripted":style}));
        }
        let stars: BTreeMap<_, _> = g
            .stars
            .iter()
            .enumerate()
            .map(|(i, s)| (Star(i as u16), [s.x, s.y]))
            .collect();
        json!({"views": self.views, "replay": {
            "game": {"id":"practice", "name":"Practice", "status":"finished",
                "stars":stars.len(),"turn":null,"turns":g.rules.turns,"rules":g.rules,
                "pace":"ready","turn_seconds":null,"deadline":null,"live_spectators":false,
                "custom_seed":true,"created":0,"started":null,"finished":null,
                "seed":g.seed,"seed_commitment":g.commitment(),"outcome":outcome,
                "civilizations":players},
            "civilizations":players,"size":g.size,"stars":stars,"turns":self.records
        }})
    }
}

fn dispatch(table: &mut Option<Table>, cmd: Command) -> Result<Value, String> {
    if let Command::Start {
        seed,
        turns,
        history,
        grid,
    } = cmd
    {
        if history.len() > turns as usize {
            return Err("Too many turns in this save.".into());
        }
        let mut next = Table::new(&seed, turns, grid)?;
        for orders in history {
            next.play(next.game.turn, orders)?;
        }
        *table = Some(next);
    } else {
        let current = table.as_mut().ok_or("Start a game first.")?;
        match cmd {
            Command::Past => return Ok(json!({"views":current.views})),
            Command::Quote { turn, orders } => {
                return Ok(json!({"quotes":current.check(turn, orders)?.1}));
            }
            Command::Play { turn, orders } => current.play(turn, orders)?,
            Command::Start { .. } => unreachable!(),
        }
    }
    Ok(table.as_ref().unwrap().snapshot())
}

// The module has no imports. The caller copies UTF-8 into a bounded request buffer,
// calls practice_run synchronously and copies the response before the next call.
#[cfg(target_arch = "wasm32")]
mod bridge {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        static TABLE: RefCell<Option<Table>> = const { RefCell::new(None) };
        static INPUT: RefCell<Vec<u8>> = RefCell::new(vec![0; 1024 * 1024]);
        static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    // SAFETY: these uniquely named exports form the entire ABI of this standalone module.
    #[unsafe(no_mangle)]
    pub extern "C" fn practice_input() -> *mut u8 {
        INPUT.with_borrow_mut(|buf| buf.as_mut_ptr())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn practice_run(len: usize) -> usize {
        let result = INPUT.with_borrow(|buf| {
            let request = buf.get(..len).ok_or("Save too large.")?;
            let cmd = serde_json::from_slice(request).map_err(|_| "Invalid practice request.")?;
            TABLE.with_borrow_mut(|table| dispatch(table, cmd))
        });
        OUTPUT.with_borrow_mut(|buf| {
            buf.clear();
            let response = result.unwrap_or_else(|message| json!({"error":message}));
            serde_json::to_writer(&mut *buf, &response).unwrap();
            buf.len()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn practice_output() -> *const u8 {
        OUTPUT.with_borrow(|buf| buf.as_ptr())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start(history: Vec<Vec<Order>>) -> Command {
        Command::Start {
            seed: "lantern".into(),
            turns: 24,
            grid: true,
            history,
        }
    }

    #[test]
    fn grid_starts_and_boundary_settlements_match_the_browser() {
        // Exact half-turn and two-turn distances used to disagree across targets.
        for (seed, capital) in [("course-134", "S041"), ("course-1697", "S067")] {
            let table = Table::new(seed, 100, true).unwrap();
            assert_eq!(table.view()["briefing"]["capital"], capital);
        }
        let mut table = Table::new("course-1708", 100, true).unwrap();
        for turn in 1..=15 {
            let orders = table.suggestion(Style::Sprawler, 0).orders;
            table.play(turn, orders).unwrap();
        }
        assert_eq!(json!(table.records[15].civs[3].orders[0])["to"], "S099");

        let old = serde_json::from_value(json!({
            "action":"start", "seed":"course-134", "turns":100, "history":[]
        }))
        .unwrap();
        let mut restored = None;
        dispatch(&mut restored, old).unwrap();
        assert_eq!(restored.unwrap().game.geometry, Geometry::Original);
    }

    #[test]
    fn quote_does_not_move_the_clock_or_expose_the_opponents() {
        let mut table = None;
        let opening = dispatch(&mut table, start(vec![])).unwrap();
        let view = &opening["view"];
        assert_eq!(view["briefing"]["turn"], 1);
        assert!(
            view["survey"]
                .as_array()
                .unwrap()
                .iter()
                .all(|s| s.get("owner").is_none())
        );
        assert_eq!(opening.as_object().unwrap().len(), 5);
        assert!(opening.get("replay").is_none());
        let world: Star = serde_json::from_value(view["briefing"]["capital"].clone()).unwrap();
        let grow = Order::Grow { world, levels: 1 };
        let quote = dispatch(
            &mut table,
            Command::Quote {
                turn: 1,
                orders: vec![grow.clone()],
            },
        )
        .unwrap();
        assert!(quote["quotes"][0]["energy"].as_f64().unwrap() > 0.0);
        assert!(
            dispatch(
                &mut table,
                Command::Play {
                    turn: 2,
                    orders: vec![]
                }
            )
            .is_err()
        );
        assert!(
            dispatch(
                &mut table,
                Command::Play {
                    turn: 1,
                    orders: vec![grow; 30]
                }
            )
            .is_err()
        );
        assert_eq!(opening, table.unwrap().snapshot());
    }

    #[test]
    fn restoring_decisions_reproduces_the_finished_game_and_observations() {
        let mut live = None;
        let mut history = vec![];
        let mut state = dispatch(&mut live, start(vec![])).unwrap();
        while state.get("replay").is_none() {
            let turn = state["view"]["briefing"]["turn"].as_u64().unwrap() as u32;
            let orders: Vec<Order> =
                serde_json::from_value(state["suggestions"]["builder"].clone()).unwrap();
            history.push(orders.clone());
            state = dispatch(&mut live, Command::Play { turn, orders }).unwrap();
        }
        let n = state["replay"]["game"]["outcome"]["last_turn"]
            .as_u64()
            .unwrap() as usize;
        assert_eq!(state["views"].as_array().unwrap().len(), n);
        assert_eq!(state["replay"]["turns"].as_array().unwrap().len(), n + 1);
        assert_eq!(state, dispatch(&mut None, start(history)).unwrap());
        assert!(
            dispatch(
                &mut live,
                start(vec![vec![Order::Observe { star: Star(555) }]])
            )
            .is_err()
        );
        assert_eq!(state, live.unwrap().snapshot());
    }

    #[test]
    fn all_lengths_validate_suggestions_and_finish_after_elimination() {
        for turns in [24, 60, 100] {
            let mut table = Table::new("darkness", turns, true).unwrap();
            while !table.game.over() {
                let g = &table.game;
                assert!(g.check(0, &table.suggestion(Style::Builder, 0)).is_ok());
                table.play(g.turn, vec![]).unwrap();
            }
            assert!(table.records.len() <= turns as usize + 1);
            assert_eq!(table.views.len() + 1, table.records.len());
        }
    }
    #[test]
    fn flight_display_keeps_waypoints_private_to_the_owner() {
        let mut table = Table::new("crossing", 24, true).unwrap();
        let survey = table.game.survey_of(0);
        let via = survey[0].star;
        let to = survey[1].star;
        let home = table.game.worlds(0)[0];
        let origin = &table.game.stars[home.i()];
        let (x, y) = (origin.x, origin.y);
        table
            .play(
                1,
                vec![Order::Launch {
                    cargo: Cargo::Probe,
                    from: None,
                    via: Some(via),
                    to,
                    speed: Speed::Slow,
                }],
            )
            .unwrap();
        let state = table.snapshot();
        assert_eq!(state["flights"].as_array().unwrap().len(), 1);
        assert_eq!(state["flights"][0]["via"], json!(via));
        assert_eq!(state["flights"][0]["x"], x);
        assert_eq!(state["flights"][0]["y"], y);
        for _ in 0..8 {
            if table.game.over() {
                break;
            }
            table.play(table.game.turn, vec![]).unwrap();
            if table.game.over() {
                break;
            }
            let state = table.snapshot();
            let tracks = state["flights"].as_array().unwrap();
            let own = state["view"]["briefing"]["craft"].as_array().unwrap();
            assert_eq!(tracks.len(), own.len());
            for (track, craft) in tracks.iter().zip(own) {
                assert_eq!(track["id"], craft["id"]);
            }
        }
    }

    /// All advisers face the same starts, bot assignments, and random streams.
    #[test]
    #[ignore = "offline balance study"]
    fn adviser_trials() {
        use rayon::prelude::*;
        let samples = 500;
        for turns in [24, 60, 100] {
            for style in Style::ALL {
                let stats: Vec<_> = (0..samples)
                    .into_par_iter()
                    .map(|i| {
                        let mut table = Table::new(&format!("adviser-{i}"), turns, true).unwrap();
                        while !table.game.over() {
                            let orders = table.suggestion(style, 0).orders;
                            table.play(table.game.turn, orders).unwrap();
                        }
                        let result = table.game.outcome.unwrap();
                        (result.winner == 0, result.qualified[0], result.legacy[0])
                    })
                    .collect();
                let wins = stats.iter().filter(|r| r.0).count();
                let qualified = stats.iter().filter(|r| r.1).count();
                let mean = stats.iter().map(|r| r.2).sum::<f64>() / samples as f64;
                println!(
                    "{turns:3} {style:?} {wins}/{samples} wins, {qualified} qualified, mean legacy {mean:.2}"
                );
            }
        }
    }
}

#[cfg(test)]
mod strategy_study {
    use super::*;
    use Style::*;
    use rayon::prelude::*;

    /// Evaluate one candidate picked before these maps were generated. Both runs
    /// use the same seat, layout, opponent styles and keyed streams.
    #[test]
    #[ignore = "offline matched strategy study"]
    fn switch_trials() {
        let trials: Vec<_> = (0..2000)
            .into_par_iter()
            .map(|i| {
                [false, true].map(|switch| {
                    let mut table = Table::new(&format!("course-{i}"), 100, true).unwrap();
                    while !table.game.over() {
                        let t = table.game.turn;
                        let style = match (switch, t) {
                            (false, _) => Refuge,
                            (true, 1..=60) => Sprawler,
                            (true, _) => Raider,
                        };
                        let orders = table.suggestion(style, 0).orders;
                        table.play(t, orders).unwrap();
                    }
                    let result = table.game.outcome.unwrap();
                    (result.winner == 0, result.qualified[0], result.legacy[0])
                })
            })
            .collect();
        for (k, label) in ["Refuge", "Sprawler then Raider"].iter().enumerate() {
            let wins = trials.iter().filter(|pair| pair[k].0).count();
            let alone = trials
                .iter()
                .filter(|pair| pair[k].0 && !pair[1 - k].0)
                .count();
            let qualified = trials.iter().filter(|pair| pair[k].1).count();
            let mean = trials.iter().map(|pair| pair[k].2).sum::<f64>() / trials.len() as f64;
            println!(
                "{label}: {wins}/{} wins ({alone} unique), {qualified} qualified, mean legacy {mean:.2}",
                trials.len()
            );
        }
    }
}
