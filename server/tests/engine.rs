use darkforest::{bots::{self, Style}, engine::{Craft, Game, light, rules::*, types::*}};
use rand::{RngExt, seq::IndexedRandom};
use std::collections::BTreeMap;

type Subs = BTreeMap<usize, Submission>;

fn game(seed: &str, civs: usize) -> Game {
    let mut g = Game::new(seed, civs.max(8) * 12, civs, Rules::default()).unwrap();
    g.civs.iter_mut().for_each(|c| c.energy = 10_000.0);
    g
}
fn sub(g: &Game, orders: Vec<Order>) -> Submission {
    Submission { turn: g.turn, orders, ..Default::default() }
}
/// Check, then resolve one turn.
fn go(g: &mut Game, orders: Vec<(usize, Vec<Order>)>) -> TurnRecord {
    let subs: Subs = orders.into_iter().map(|(c, o)| (c, sub(g, o))).collect();
    for (c, s) in &subs {
        g.check(*c, s).unwrap();
    }
    g.resolve(&subs)
}
fn home(g: &Game, c: usize) -> Star {
    g.civs[c].capital.unwrap()
}
fn world(g: &Game, s: Star) -> &darkforest::engine::World {
    g.stars[s.i()].world.as_ref().unwrap()
}
fn empty_near(g: &Game, s: Star, n: usize) -> Star {
    let mut v: Vec<Star> = (0..g.stars.len() as u16).map(Star).filter(|x| g.owner(*x).is_none()).collect();
    v.sort_by(|a, b| g.distance(*a, s).total_cmp(&g.distance(*b, s)));
    v[n]
}
fn launch(cargo: Cargo, to: Star, speed: Speed) -> Order {
    Order::Launch { cargo, to, speed, from: None, via: None }
}
fn has(g: &Game, c: usize, k: Kind) -> bool {
    g.civs[c].events.iter().any(|e| e.kind == k)
}
/// Play scripted civilizations to the end, returning every submission.
fn play(g: &mut Game) -> Vec<Subs> {
    let mut all = vec![];
    while !g.over() {
        let subs: Subs = (0..g.civs.len()).filter(|c| g.civs[*c].alive).map(|c| (c, bots::play(Style::ALL[c % 6], &g.briefing(c), &g.survey_of(c), &g.rules, &mut g.rng(&format!("bot:{c}"))))).collect();
        for (c, s) in &subs {
            g.check(*c, s).unwrap();
        }
        g.resolve(&subs);
        all.push(subs);
    }
    all
}

#[test]
fn replaying_orders_rebuilds_the_same_match_even_through_saves() {
    let mut a = Game::new("det", 144, 10, Rules::default()).unwrap();
    let mut b = a.clone();
    let log = play(&mut a);
    for (i, subs) in log.iter().enumerate() {
        if i % 17 == 0 {
            b = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
        }
        let subs: Subs = serde_json::from_str(&serde_json::to_string(subs).unwrap()).unwrap();
        b.resolve(&subs);
    }
    assert_eq!(serde_json::to_string(&a).unwrap(), serde_json::to_string(&b).unwrap());
    assert_eq!(a.outcome.unwrap().last_turn, 100);
}

/// The heart of the game: nobody can learn of an act before its light reaches them.
#[test]
fn nothing_outruns_light() {
    let mut compared = 0;
    for seed in 0..12 {
        let mut quiet = game(&format!("iso{seed}"), 8);
        for _ in 0..3 {
            go(&mut quiet, vec![]);
        }
        let mut busy = quiet.clone();
        let (actor, t0) = (0, quiet.turn);
        let h = home(&quiet, actor);
        let near = empty_near(&quiet, h, 0);
        let mut acts = vec![
            Order::Burn { at: h, energy: 500 }, Order::Grow { world: h, levels: 3 }, Order::Fortify { world: h }, Order::Research { field: Field::Weapons, energy: 400 },
            launch(Cargo::Settlers, near, Speed::Half), launch(Cargo::Relay, empty_near(&quiet, h, 1), Speed::Fast), Order::Speak(Speech { text: "I am here".into(), ..Default::default() }),
        ];
        for other in 1..4 {
            let o = home(&quiet, other);
            acts.extend([launch(Cargo::Weapon, o, Speed::Fast), launch(Cargo::Probe, o, Speed::Fast), Order::Ping { star: o, from: None }, Order::Speak(Speech { to: Some(o), text: "hello".into(), readings: vec![h], blueprints: vec![], ..Default::default() })]);
        }
        // Someone else acts identically in both galaxies: their craft ids, luck and results must not differ.
        let same = |g: &Game| vec![(5, vec![Order::Ping { star: home(g, 6), from: None }, launch(Cargo::Probe, home(g, 6), Speed::Fast), Order::Speak(Speech { to: Some(home(g, 6)), text: "x".into(), ..Default::default() })])];
        let mut b = same(&busy);
        b.push((actor, acts));
        let q = same(&quiet);
        go(&mut quiet, q);
        go(&mut busy, b);
        for _ in 0..8 {
            for c in 1..8 {
                // Light needs this long from the actor's home, the only place it has acted so far.
                let first = t0 + light(quiet.distance(h, home(&quiet, c)));
                if quiet.turn < first {
                    assert_eq!(quiet.briefing(c), busy.briefing(c), "seed {seed}, civ {c}, turn {}", quiet.turn);
                    assert_eq!(quiet.survey_of(c), busy.survey_of(c));
                    compared += 1;
                }
            }
            if quiet.turn >= t0 + 2 {
                break;
            }
            go(&mut quiet, vec![]);
            go(&mut busy, vec![]);
        }
    }
    assert!(compared > 60, "only {compared} comparisons");
}

#[test]
fn craft_ids_and_errors_reveal_nothing() {
    let mut g = game("ids", 8);
    let (a, b) = (home(&g, 0), home(&g, 1));
    let probe = |g: &Game, c| vec![launch(Cargo::Probe, empty_near(g, home(g, c), 5), Speed::Slow)];
    let (x, y) = (probe(&g, 0), probe(&g, 1));
    go(&mut g, vec![(0, [x.clone(), x].concat()), (1, y)]);
    assert_eq!(g.briefing(1).craft[0].id, "C1");
    // Acting on somebody's home gives the same answer as acting on an empty star.
    let e = empty_near(&g, a, 3);
    for o in [|s| Order::Grow { world: s, levels: 1 }, |s| Order::Fortify { world: s }, |s| Order::Burn { at: s, energy: 1 }] {
        let say = |s: Star| g.check(0, &sub(&g, vec![o(s)])).unwrap_err()[0].message.replace(&s.to_string(), "X");
        assert_eq!(say(b), say(e));
    }
    let text = serde_json::to_string(&g.briefing(0)).unwrap() + &serde_json::to_string(&g.survey_of(0)).unwrap();
    assert!(!text.contains("owner") && !text.contains("seed"));
}

#[test]
fn weapons_destroy_settlements_but_leave_matter() {
    let (mut killed, mut survived) = (0, 0);
    for i in 0..60 {
        let mut g = game(&format!("w{i}"), 8);
        let (a, b) = (home(&g, 0), home(&g, 1));
        let arrives = g.route(0, Cargo::Weapon, Speed::Fast, None, None, b).unwrap().1.arrives.unwrap();
        go(&mut g, vec![(0, vec![launch(Cargo::Weapon, b, Speed::Fast)])]);
        while g.turn < arrives {
            go(&mut g, vec![]);
        }
        let matter = g.stars[b.i()].matter;
        go(&mut g, vec![]);
        if g.owner(b).is_none() {
            killed += 1;
            assert_eq!(g.stars[b.i()].matter, matter);
            assert!(!g.civs[1].alive, "a civilization with no settlers in flight dies with its last world");
            go(&mut g, vec![(0, vec![launch(Cargo::Settlers, b, Speed::Fast)])]);
            for _ in 0..40 {
                if g.owner(b) == Some(0) { break }
                go(&mut g, vec![]);
            }
            assert_eq!(g.owner(b), Some(0));
        } else {
            survived += 1;
            assert_eq!(world(&g, b).development, 2);
            assert!(has(&g, 1, Kind::Struck));
        }
        assert!(g.owner(a) == Some(0));
    }
    assert!((38..=57).contains(&killed) && survived > 0, "80% should fall, got {killed} of 60");
}

#[test]
fn warning_and_travel_times_match_the_rules() {
    let mut g = game("t", 8);
    let set = |g: &mut Game, s: usize, x: f64, y: f64| (g.stars[s].x, g.stars[s].y) = (x, y);
    let a = home(&g, 0);
    let (b, c) = (empty_near(&g, a, 0), empty_near(&g, a, 1));
    set(&mut g, a.i(), 0.0, 0.0);
    for (d, turns) in [(3.0, [(12, 9), (6, 3), (4, 1)]), (1.2, [(5, 3), (3, 1), (2, 0)])] {
        set(&mut g, b.i(), d, 0.0);
        for (v, want) in Speed::ALL.into_iter().zip(turns) {
            let q = g.route(0, Cargo::Weapon, v, Some(a), None, b).unwrap().1;
            assert_eq!((q.arrives.unwrap() - g.turn, q.warning.unwrap()), want, "{d} at {v:?}");
        }
    }
    // A six-light-turn path to a star three away: eight turns of flight, five of warning.
    set(&mut g, b.i(), 3.0, 0.0);
    set(&mut g, c.i(), 1.5, 6.75f64.sqrt());
    let q = g.route(0, Cargo::Weapon, Speed::Fast, Some(a), Some(c), b).unwrap().1;
    assert_eq!((q.arrives.unwrap() - g.turn, q.warning.unwrap()), (8, 5));
    assert_eq!(q.energy, 80.0);
    g.civs[0].tech[Field::Propulsion.i()] = 5;
    let q = g.route(0, Cargo::Weapon, Speed::Fast, Some(a), None, b).unwrap().1;
    assert_eq!((q.arrives.unwrap() - g.turn, q.energy.round()), (4, 48.0), "propulsion saves energy, not time");
}

#[test]
fn standing_orders_obey_light() {
    // A colony six light-turns from a capital destroyed on turn 20 cannot act before turn 26.
    let mut g = game("so", 8);
    let (a, b) = (home(&g, 0), home(&g, 1));
    let col = empty_near(&g, a, 0);
    (g.stars[a.i()].x, g.stars[a.i()].y, g.stars[col.i()].x, g.stars[col.i()].y) = (0.0, 0.0, 5.7, 0.0);
    g.stars[col.i()].world = Some(darkforest::engine::World { owner: 0, development: 1, limit: None, forts: 0, active: 0, supplied: true });
    let rule = StandingOrder { name: "revenge".into(), when: Condition::WorldLost { world: Some(a) }, at: col, then: launch(Cargo::Weapon, b, Speed::Fast), repeat: false };
    go(&mut g, vec![(0, vec![Order::Standing { rule: Box::new(rule) }])]);
    while g.turn < 12 {
        go(&mut g, vec![]);
    }
    g.rules.hit = 1.0;
    g.civs[1].tech[Field::Weapons.i()] = 5;
    let from = home(&g, 1);
    g.craft.push(darkforest::engine::Craft { no: 99, owner: 1, cargo: Cargo::Weapon, from, via: None, to: a, speed: Speed::Fast, launched: 5, arrives: 20, weapons: 5 });
    let mut fired = None;
    while g.turn < 32 {
        let rec = go(&mut g, vec![]);
        if rec.log.iter().any(|l| l.kind == LogKind::Launch) {
            fired = Some(rec.turn);
        }
        if rec.turn == 20 && g.owner(a).is_some() {
            return; // the 5% chance that it survived
        }
    }
    assert_eq!(fired, Some(26));
    assert!(g.briefing(0).standing.is_empty(), "it does not repeat");
}

#[test]
fn supply_distance_and_capital_handoff() {
    let mut g = game("sup", 8);
    let a = home(&g, 0);
    let (near, far) = (empty_near(&g, a, 0), empty_near(&g, a, 1));
    for (s, x) in [(a, 0.0), (near, 0.9), (far, 3.5)] {
        (g.stars[s.i()].x, g.stars[s.i()].y) = (x, 0.0);
    }
    for (s, d) in [(near, 2), (far, 3)] {
        g.stars[s.i()].world = Some(darkforest::engine::World { owner: 0, development: d, limit: None, forts: 0, active: 0, supplied: true });
    }
    assert_eq!([a, near, far].map(|s| g.upkeep(0, s)), [1, 1, 7]);
    g.stars[a.i()].matter = 7;
    go(&mut g, vec![]);
    assert_eq!([a, near, far].map(|s| g.stars[s.i()].matter), [2, 297, 290]);
    assert!((g.civs[0].legacy - 3.0).abs() < 1e-9 && g.civs[0].income == 18.0, "nine active development");
    // Two matter left: one for life support, one for a single development.
    go(&mut g, vec![]);
    assert_eq!((g.stars[a.i()].matter, world(&g, a).active, g.civs[0].capital), (0, 1, Some(a)));
    // Now it fails. The most developed supplied world takes over, and distances count from there next turn.
    go(&mut g, vec![]);
    assert_eq!((g.civs[0].capital, world(&g, a).development, g.stars[far.i()].matter), (Some(far), 3, 270));
    go(&mut g, vec![]);
    assert_eq!(g.stars[far.i()].matter, 266);
    for _ in 0..3 {
        go(&mut g, vec![]);
    }
    assert!(g.owner(a).is_none(), "an unsupplied world empties");
    // Idle development saves matter and earns nothing.
    let before = g.stars[far.i()].matter;
    go(&mut g, vec![(0, vec![Order::SetActive { world: far, active: 1 }])]);
    assert_eq!((before - g.stars[far.i()].matter, world(&g, far).active), (2, 1));
}

#[test]
fn rescue_window_and_final_eligibility() {
    let build = |arrives: u32| {
        let mut g = game("res", 8);
        let (a, to) = (home(&g, 0), empty_near(&g, home(&g, 0), 0));
        while g.turn < 60 {
            for c in 0..8 {
                let h = home(&g, c);
                g.stars[h.i()].matter = 300;
            }
            go(&mut g, vec![]);
        }
        g.stars[a.i()].world = None;
        g.craft.push(darkforest::engine::Craft { no: 50, owner: 0, cargo: Cargo::Settlers, from: a, via: None, to, speed: Speed::Slow, launched: 50, arrives, weapons: 0 });
        while g.turn <= 66 {
            go(&mut g, vec![]);
        }
        (g.civs[0].alive, g.owner(to) == Some(0), g.civs[0].capital == Some(to))
    };
    assert_eq!(build(65), (true, true, true), "turn 65 is still in time");
    assert!(!build(66).0, "turn 66 is too late");

    // The leader holds only a dry shell on the last turn, so it cannot win.
    let mut g = game("fin", 8);
    let a = home(&g, 0);
    g.civs[0].legacy = 9999.0;
    while g.turn < 100 {
        for c in 0..8 {
            let h = home(&g, c);
            g.stars[h.i()].matter = 300;
        }
        go(&mut g, vec![]);
    }
    g.stars[a.i()].matter = 1;
    go(&mut g, vec![]);
    let o = g.outcome.clone().unwrap();
    assert!(g.owner(a) == Some(0) && !o.qualified[0] && o.winner != 0 && *o.ranking.last().unwrap() == 0 && o.ending == Ending::FinalTurn);
}

#[test]
fn speech_identities_blueprints_and_certified_readings() {
    let mut g = game("sp", 8);
    let (a, b) = (home(&g, 0), home(&g, 1));
    g.civs[0].tech[Field::Industry.i()] = 1;
    g.civs[2].tech[Field::Industry.i()] = 1;
    let say = |alias: &str, to| Order::Speak(Speech { to: Some(to), text: "take this".into(), alias: Some(alias.into()), readings: vec![a], blueprints: vec![Field::Industry], ..Default::default() });
    go(&mut g, vec![(0, vec![say("Vesper", b), say("Other", b)]), (2, vec![Order::Speak(Speech { to: Some(b), text: "me too".into(), alias: Some("Vesper".into()), blueprints: vec![Field::Industry], ..Default::default() })])]);
    let mut heard: Vec<Message> = vec![];
    for _ in 0..25 {
        heard.extend(g.civs[1].events.iter().filter_map(|e| e.message.clone()));
        go(&mut g, vec![]);
    }
    assert_eq!(heard.len(), 3);
    let mut ids: Vec<&str> = heard.iter().map(|m| m.identity.as_str()).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 3, "the same name from two speakers carries two tags");
    assert!(g.briefing(0).identities.iter().all(|i| ids.contains(&i.as_str())));
    assert_eq!(g.next_cost(1, Field::Industry), Some(20.0), "three copies still give one 50% discount");
    assert!(g.civs[1].facts[&a].inhabited, "a certified reading becomes knowledge");
    assert!(g.check(0, &sub(&g, vec![Order::Speak(Speech { to: Some(b), text: "x".into(), blueprints: vec![Field::Weapons], ..Default::default() })])).is_err(), "only completed levels");
    for bad in ["", " x", "a#b", "line\nbreak"] {
        assert!(g.check(0, &sub(&g, vec![Order::Speak(Speech { text: "x".into(), alias: Some(bad.into()), ..Default::default() })])).is_err());
    }
}

#[test]
fn relays_and_waypoints_hide_the_origin() {
    let mut g = game("re", 8);
    let (a, b) = (home(&g, 0), home(&g, 1));
    for (s, x, y) in [(a, 0.0, 0.0), (b, 3.0, 0.0)] {
        (g.stars[s.i()].x, g.stars[s.i()].y) = (x, y);
    }
    let r = empty_near(&g, a, 0);
    (g.stars[r.i()].x, g.stars[r.i()].y) = (3.0, 2.0);
    go(&mut g, vec![(0, vec![launch(Cargo::Relay, r, Speed::Fast)])]);
    while g.briefing(0).relays.is_empty() {
        go(&mut g, vec![]);
    }
    let t = g.turn;
    go(&mut g, vec![(0, vec![Order::Speak(Speech { to: Some(b), relay: Some(r), text: "guess".into(), ..Default::default() })])]);
    while !has(&g, 1, Kind::Message) {
        go(&mut g, vec![]);
        assert!(g.turn < t + 12);
    }
    let e = g.civs[1].events.iter().find(|e| e.kind == Kind::Message).unwrap();
    assert!((70..=110).contains(&e.bearing.unwrap()), "it seems to come from the relay above, not from the west");
    assert_eq!(g.turn - 1 - t, 4 + 2, "four turns to the relay, two onward");
}

#[test]
fn sleepers_wake_for_what_they_chose_and_keep_their_news() {
    let mut g = game("zz", 8);
    let (a, b) = (home(&g, 0), home(&g, 1));
    let s = Submission { turn: 1, sleep: Some(Sleep { until: 50, wake_on: vec![Wake::Pinged], wake_from: vec![] }), ..Default::default() };
    g.check(1, &s).unwrap();
    g.resolve(&[(1, s)].into());
    go(&mut g, vec![(0, vec![Order::Speak(Speech { to: Some(b), text: "spam".into(), ..Default::default() })])]);
    let d = g.delay(a, b);
    for _ in 0..d + 1 {
        go(&mut g, vec![]);
    }
    assert!(g.civs[1].sleep.is_some() && has(&g, 1, Kind::Message), "unknown senders do not wake it");
    go(&mut g, vec![(0, vec![Order::Ping { star: b, from: None }])]);
    for _ in 0..d {
        go(&mut g, vec![]);
    }
    assert!(g.civs[1].sleep.is_none() && has(&g, 1, Kind::Message) && has(&g, 1, Kind::Pinged));
}

#[test]
fn random_orders_never_break_the_galaxy() {
    for seed in 0..10 {
        let mut g = Game::new(&format!("fuzz{seed}"), 100, 9, Rules { turns: 60, ..Rules::default() }).unwrap();
        let (mut ok, mut tried) = (0, 0);
        while !g.over() {
            let mut subs = Subs::new();
            for c in 0..9 {
                if !g.civs[c].alive {
                    continue;
                }
                let mut r = g.rng(&format!("fuzz{c}"));
                g.civs[c].energy += 40.0;
                let mine = g.worlds(c);
                let star = |r: &mut _| Star(rand::RngExt::random_range(r, 0..101));
                let mut orders = vec![];
                for _ in 0..12 {
                    let w = mine.choose(&mut r).copied().unwrap_or(Star(0));
                    let s = star(&mut r);
                    let act = |r: &mut rand_chacha::ChaCha8Rng| match r.random_range(0..12) {
                        0 => Order::Grow { world: w, levels: r.random_range(0..4) },
                        1 => Order::SetActive { world: w, active: r.random_range(0..10) },
                        2 => Order::Fortify { world: w },
                        3 => Order::Research { field: Field::ALL[r.random_range(0..6)], energy: r.random_range(0..30) },
                        4 => Order::Observe { star: s },
                        5 => Order::Ping { star: s, from: None },
                        6 => Order::Burn { at: w, energy: 3 },
                        7 => Order::Speak(Speech { to: r.random_bool(0.8).then_some(s), text: "x".into(), blueprints: if r.random_bool(0.3) { vec![Field::Industry] } else { vec![] }, readings: vec![], alias: Some("A".into()), ..Default::default() }),
                        n => Order::Launch { cargo: [Cargo::Settlers, Cargo::Weapon, Cargo::Probe, Cargo::Relay][n - 8], to: s, speed: Speed::ALL[r.random_range(0..3)], from: None, via: r.random_bool(0.2).then_some(w) },
                    };
                    let mut o = act(&mut r);
                    if r.random_bool(0.1) {
                        let when = [Condition::Struck { world: None }, Condition::CraftSpotted, Condition::Turn { turn: g.turn + 2 }, Condition::HeatAbove { star: s, heat: 2.0 }][r.random_range(0..4)].clone();
                        o = Order::Standing { rule: Box::new(StandingOrder { name: format!("r{}", r.random_range(0..6)), when, at: w, then: o, repeat: r.random_bool(0.5) }) };
                    }
                    tried += 1;
                    let mut with = orders.clone();
                    with.push(o);
                    if g.check(c, &sub(&g, with.clone())).is_ok() {
                        orders = with;
                        ok += 1;
                    }
                }
                subs.insert(c, sub(&g, orders));
            }
            g.resolve(&subs);
            for c in 0..9 {
                assert!(g.civs[c].energy > -1e-6);
                g.briefing(c);
                g.survey_of(c);
                assert!(g.civs[c].standing.len() <= MAX_STANDING);
            }
            for p in &g.stars {
                assert!((0..=300).contains(&p.matter));
                assert!(p.world.as_ref().is_none_or(|w| (1..=MAX_DEVELOPMENT).contains(&w.development) && (0..=MAX_FORTS).contains(&w.forts) && w.active <= w.development && g.civs[w.owner].alive));
            }
        }
        assert!(ok > 300, "{ok} of {tried}");
    }
}

#[test]
fn malformed_submissions_are_refused() {
    let p = |s: &str| serde_json::from_str::<Submission>(s);
    assert!(p(r#"{"turn":1,"orders":[{"do":"launch","cargo":"weapon","to":"S004"}]}"#).is_ok());
    assert!(p(r#"{"turn":1,"orders":[{"do":"speak","text":"hi","as":"Vesper"}]}"#).is_ok());
    for bad in [r#"{"turn":1,"orders":[{"do":"nuke"}]}"#, r#"{"turn":1,"orders":[{"do":"grow","world":"4"}]}"#, r#"{"turn":1,"orders":[{"do":"grow","world":"S001","extra":1}]}"#, r#"{"turn":-1}"#, r#"{"turn":1,"oops":1}"#] {
        assert!(p(bad).is_err(), "{bad}");
    }
    let g = game("m", 8);
    for (o, n) in [(Order::Ping { star: Star(9999), from: None }, "far"), (launch(Cargo::Probe, home(&g, 0), Speed::Fast), "self")] {
        assert!(g.check(0, &sub(&g, vec![o])).is_err(), "{n}");
    }
}

/// A craft between 1 and 1.5 light-turns away is seen two turns after it was there, not one.
#[test]
fn spotted_craft_are_old_news() {
    let mut near = 0;
    for i in 0..40 {
        let mut g = game(&format!("spot{i}"), 8);
        let (a, b) = (home(&g, 0), home(&g, 1));
        go(&mut g, vec![(0, vec![launch(Cargo::Weapon, b, Speed::Slow)])]);
        for _ in 0..40 {
            go(&mut g, vec![]);
            for e in g.civs[1].events.iter().filter(|e| e.kind == Kind::CraftSpotted) {
                let seen: u32 = e.text.split("on turn ").nth(1).unwrap().split(',').next().unwrap().parse().unwrap();
                let c = Craft { no: 1, owner: 0, cargo: Cargo::Weapon, from: a, via: None, to: b, speed: Speed::Slow, launched: 1, arrives: 99, weapons: 0 };
                let (x, y, _) = g.position(&c, seen - 1);
                let s = &g.stars[e.star.unwrap().i()];
                let d = (s.x - x).hypot(s.y - y);
                assert!(g.turn >= seen + light(d), "seen {d} away on turn {seen}, reported on turn {}", g.turn);
                near += (d > 1.0) as u32;
            }
        }
    }
    assert!(near > 5, "only {near} sightings beyond one light-turn");
}

#[test]
fn replies_reach_the_writer_without_revealing_where() {
    let mut g = game("reply", 8);
    let (a, b) = (home(&g, 0), home(&g, 1));
    let say = |s: Speech| vec![Order::Speak(s)];
    go(&mut g, vec![(0, say(Speech { to: Some(b), text: "hello".into(), alias: Some("Vesper".into()), ..Default::default() }))]);
    let who = g.identity(0, "Vesper");
    let answer = Speech { reply_to: Some(who.clone()), text: "hello yourself".into(), alias: Some("Moss".into()), ..Default::default() };
    assert!(g.check(1, &sub(&g, say(answer.clone()))).is_err(), "not before the message arrives");
    while !has(&g, 1, Kind::Message) {
        go(&mut g, vec![]);
    }
    assert_eq!(g.briefing(1).contacts.as_slice(), std::slice::from_ref(&who));
    let quote = &g.check(1, &sub(&g, say(answer.clone()))).unwrap()[0];
    assert!(quote.arrives.is_none() && quote.at == Some(b), "the price list must not give the distance away");
    assert!(g.check(1, &sub(&g, say(Speech { to: Some(a), ..answer.clone() }))).is_err());
    // The address survives a save.
    g = serde_json::from_str(&serde_json::to_string(&g).unwrap()).unwrap();
    let sent = g.turn;
    go(&mut g, vec![(1, say(answer))]);
    while !has(&g, 0, Kind::Message) {
        go(&mut g, vec![]);
        assert!(g.turn < 60);
    }
    assert_eq!(g.turn - 1, sent + g.delay(a, b));
    assert_eq!(g.briefing(0).contacts, [g.identity(1, "Moss")]);

    // A caller to everyone can be answered too, and a relay passes replies on.
    let r = empty_near(&g, a, 0);
    go(&mut g, vec![(0, vec![launch(Cargo::Relay, r, Speed::Fast)])]);
    while g.briefing(0).relays.is_empty() {
        go(&mut g, vec![]);
    }
    go(&mut g, vec![(0, say(Speech { to: Some(b), relay: Some(r), text: "psst".into(), alias: Some("Veil".into()), ..Default::default() })), (2, say(Speech { text: "all".into(), alias: Some("Crier".into()), ..Default::default() }))]);
    let (veil, crier) = (g.identity(0, "Veil"), g.identity(2, "Crier"));
    while !(g.briefing(1).contacts.contains(&veil) && g.briefing(1).contacts.contains(&crier)) {
        go(&mut g, vec![]);
        assert!(g.turn < 95);
    }
    let to = |w: &String| Order::Speak(Speech { reply_to: Some(w.clone()), text: format!("to {w}"), ..Default::default() });
    go(&mut g, vec![(1, vec![to(&veil), to(&crier)])]);
    let (mut x, mut y) = (false, false);
    while !(g.over() || x && y) {
        go(&mut g, vec![]);
        x |= has(&g, 0, Kind::Message);
        y |= has(&g, 2, Kind::Message);
    }
    assert!(x && y);
}

#[test]
fn monuments_and_wide_blueprints() {
    let mut g = game("mon", 8);
    let a = home(&g, 0);
    let mut plain = g.clone();
    let rec = go(&mut g, vec![(0, vec![Order::Monument { world: a, energy: 500 }])]);
    let calm = go(&mut plain, vec![]);
    assert!((g.civs[0].legacy - plain.civs[0].legacy - 5.0).abs() < 1e-9 && (rec.heat[&a] - calm.heat[&a] - 250.0).abs() < 0.2);
    assert!(g.check(0, &sub(&g, vec![Order::Monument { world: home(&g, 1), energy: 5 }])).is_err());
    // A blueprint covers every level up to its own.
    g.civs[1].tech[Field::Shielding.i()] = 3;
    go(&mut g, vec![(1, vec![Order::Speak(Speech { to: Some(a), text: "gift".into(), blueprints: vec![Field::Shielding], ..Default::default() })])]);
    while !has(&g, 0, Kind::Message) {
        go(&mut g, vec![]);
    }
    let cost = |g: &Game, l| { let mut g = g.clone(); g.civs[0].tech[Field::Shielding.i()] = l; g.next_cost(0, Field::Shielding).unwrap() };
    assert_eq!([0, 1, 2, 3].map(|l| cost(&g, l)), [20.0, 40.0, 60.0, 160.0]);
}

#[test]
fn scripted_civilizations_answer_words_but_not_each_other() {
    let g = Game::new("talk", 120, 6, Rules::default()).unwrap();
    let answers = |style, identity: &str, to_everyone: bool| {
        let mut b = g.briefing(0);
        b.energy = 50.0;
        let e = serde_json::json!({"kind": "message", "turn": 1, "text": "", "message": {"identity": identity, "text": "Shall we trade?", "to_everyone": to_everyone, "terms": false}});
        b.events = vec![serde_json::from_value(e).unwrap()];
        let s = bots::play(style, &b, &g.survey_of(0), &g.rules, &mut g.rng("talk"));
        s.orders.iter().filter(|o| matches!(o, Order::Speak(s) if s.reply_to.as_deref() == Some(identity))).count()
    };
    for style in [Style::Trader, Style::Builder, Style::Refuge] {
        assert_eq!(answers(style, "Vega#123456", false), 1);
        assert_eq!(answers(style, "Vega#123456", true), 0);
        assert_eq!(answers(style, "Open Hand#123456", false), 0);
    }
    assert_eq!(answers(Style::Raider, "Vega#123456", false), 0);
}

#[test]
fn relay_knowledge_and_orders_wait_for_confirmation() {
    let mut open = game("relay-delay", 4);
    let (a, r, target) = (home(&open, 0), home(&open, 1), home(&open, 2));
    (open.stars[r.i()].x, open.stars[r.i()].y) = (open.stars[a.i()].x + 3.0, open.stars[a.i()].y);
    let mut occupied = open.clone();
    open.stars[r.i()].world = None;
    let orders = [Order::Burn { at: r, energy: 1 }, Order::Speak(Speech { relay: Some(r), to: Some(target), text: "hello".into(), ..Default::default() })];
    for g in [&mut open, &mut occupied] {
        g.craft.push(Craft { no: 1, owner: 0, cargo: Cargo::Relay, from: a, to: r, via: None, launched: 0, arrives: 1, speed: Speed::Fast, weapons: 0 });
        go(g, vec![]);
    }
    assert_eq!(open.relays.len(), 1);
    assert!(occupied.relays.is_empty());
    while open.turn < 4 {
        assert_eq!(open.briefing(0), occupied.briefing(0));
        for o in &orders {
            for g in [&open, &occupied] {
                assert!(g.check(0, &sub(g, vec![o.clone()])).is_err());
            }
        }
        go(&mut open, vec![]);
        go(&mut occupied, vec![]);
    }
    assert!(has(&open, 0, Kind::RelayReady));
    assert_eq!(open.briefing(0).relays.len(), 1);
    assert!(open.check(0, &sub(&open, orders.to_vec())).is_ok());
    assert!(occupied.briefing(0).relays.is_empty());

    let mut old = serde_json::to_value(&open).unwrap();
    old.as_object_mut().unwrap().remove("post_reports");
    let mut restored: Game = serde_json::from_value(old).unwrap();
    go(&mut restored, vec![]);
    assert_eq!(restored.briefing(0).relays, open.briefing(0).relays);
}

#[test]
fn probe_loss_is_invisible_until_its_report_arrives() {
    let mut g = game("probe-delay", 4);
    let (a, b) = (home(&g, 0), home(&g, 1));
    (g.stars[b.i()].x, g.stars[b.i()].y) = (g.stars[a.i()].x + 3.0, g.stars[a.i()].y);
    let foreign = g.stars[b.i()].world.take();
    g.craft.push(Craft { no: 1, owner: 0, cargo: Cargo::Probe, from: a, to: b, via: None, launched: 0, arrives: 1, speed: Speed::Fast, weapons: 0 });
    // Keep the other civilization alive while the probe surveys an empty star.
    let backup = empty_near(&g, a, 4);
    g.stars[backup.i()].world = foreign.clone();
    for _ in 0..3 {
        assert!(g.briefing(0).probes.is_empty());
        go(&mut g, vec![]);
    }
    assert_eq!(g.briefing(0).probes.len(), 1);
    let mut quiet = g.clone();
    g.stars[b.i()].world = foreign;
    g.civs[1].tech[Field::Sensing.i()] = MAX_LEVEL;
    // This seed detects the probe on turn four.
    g.seed = "detection-1".into();
    quiet.seed = g.seed.clone();
    for _ in 0..2 {
        go(&mut g, vec![]);
        go(&mut quiet, vec![]);
        assert!(g.probes.is_empty());
        assert_eq!(g.briefing(0), quiet.briefing(0));
        assert_eq!(g.briefing(0).probes.len(), 1);
        g = serde_json::from_str(&serde_json::to_string(&g).unwrap()).unwrap();
    }
    go(&mut g, vec![]);
    assert!(has(&g, 0, Kind::ProbeLost));
    assert!(g.briefing(0).probes.is_empty());
}

#[test]
fn exhausted_worlds_cannot_grow_or_launch() {
    let mut g = game("exhausted", 4);
    let (a, b) = (home(&g, 0), home(&g, 1));
    g.stars[a.i()].matter = g.upkeep(0, a);
    let grow = Order::Grow { world: a, levels: 1 };
    assert!(g.check(0, &sub(&g, vec![grow.clone()])).is_err());
    assert!(g.route(0, Cargo::Settlers, Speed::Fast, None, None, b).is_err());
    g.civs[0].standing.push(StandingOrder { name: "grow".into(), at: a, when: Condition::Turn { turn: 1 }, then: grow, repeat: false });
    let colony = empty_near(&g, a, 0);
    g.stars[colony.i()].world = Some(world(&g, a).clone());
    assert_eq!(g.route(0, Cargo::Settlers, Speed::Fast, None, None, b).unwrap().0, colony);
    assert!(g.route(0, Cargo::Settlers, Speed::Fast, Some(a), None, b).is_err());
    go(&mut g, vec![]);
    assert_eq!(world(&g, a).development, 3);
}

#[test]
fn consecutive_standing_actions_cost_the_same_as_manual_orders() {
    let mut g = game("standing-cost", 4);
    let (a, b) = (home(&g, 0), home(&g, 1));
    for action in [Order::Grow { world: a, levels: 1 }, Order::Fortify { world: a }, launch(Cargo::Settlers, b, Speed::Fast)] {
        let orders = vec![action; 2];
        g.civs[0].energy = 10_000.0;
        g.civs[0].energy = g.check(0, &sub(&g, orders.clone())).unwrap().iter().map(|q| q.energy).sum();
        let mut automatic = g.clone();
        for (i, then) in orders.iter().cloned().enumerate() {
            automatic.civs[0].standing.push(StandingOrder { name: i.to_string(), when: Condition::Turn { turn: g.turn }, at: a, then, repeat: false });
        }
        go(&mut automatic, vec![]);
        go(&mut g, vec![(0, orders)]);
        assert!(automatic.civs[0].standing.is_empty());
        assert_eq!(automatic.civs[0].energy, g.civs[0].energy);
        assert_eq!(automatic.briefing(0).worlds, g.briefing(0).worlds);
        assert_eq!(automatic.briefing(0).craft, g.briefing(0).craft);
    }
}

#[test]
fn destroyed_capital_still_anchors_this_turns_upkeep() {
    let mut g = game("destroyed-capital", 4);
    let a = home(&g, 0);
    let colony = empty_near(&g, a, 0);
    (g.stars[colony.i()].x, g.stars[colony.i()].y) = (g.stars[a.i()].x + 4.0, g.stars[a.i()].y);
    g.stars[colony.i()].world = g.stars[a.i()].world.take();
    go(&mut g, vec![]);
    assert_eq!(g.stars[colony.i()].matter, 289);
    assert_eq!(home(&g, 0), colony);
    go(&mut g, vec![]);
    assert_eq!(g.stars[colony.i()].matter, 284);
}

#[test]
fn expensive_beams_do_not_break_bot_budgets() {
    let mut g = game("beam-budget", 4);
    g.rules.beam_cost = 100.0;
    g.civs[0].energy = 30.0;
    g.civs[0].tech[Field::Industry.i()] = 1;
    let mut survey = g.survey_of(0);
    survey[0].guess = Guess::Likely;
    let mut b = g.briefing(0);
    for blueprints in [serde_json::json!([]), serde_json::json!([{"field":"weapons","level":1}])] {
        b.events.push(serde_json::from_value(serde_json::json!({"kind":"message", "text":"", "message":{"identity":"guest#123456", "text":"hi", "blueprints":blueprints, "to_everyone":false, "terms":false}})).unwrap());
    }
    for style in [Style::Trader, Style::Builder, Style::Refuge] {
        for i in 0..20 {
            let s = bots::play(style, &b, &survey, &g.rules, &mut g.rng(&format!("bot-{i}")));
            assert!(!s.orders.iter().any(|o| matches!(o, Order::Speak(_))));
            g.check(0, &s).unwrap();
        }
    }
}

#[test]
fn archaeology_is_private_delayed_and_opt_in() {
    let mut control = game("archaeology", 4);
    let (a, b) = (home(&control, 0), home(&control, 1));
    let site = empty_near(&control, a, 0);
    for (s, x) in [(a, 0.0), (site, 3.0), (b, 15.0)] {
        (control.stars[s.i()].x, control.stars[s.i()].y) = (x, 0.0);
    }
    // Too far for the old capital to supply, close enough for the new one.
    control.stars[site.i()].matter = 20;
    control.stars[site.i()].world = Some(darkforest::engine::World { owner: 1, development: 1, limit: None, active: 1, forts: 2, supplied: true });
    control.craft.push(Craft { no: 1, owner: 0, cargo: Cargo::Settlers, from: a, via: None, to: site, speed: Speed::Fast, launched: 0, arrives: 4, weapons: 0 });
    let mut experiment = control.clone();
    experiment.rules.archaeology = true;
    assert!(!darkforest::docs::rules(&control.rules).contains("Archaeology"));
    assert!(darkforest::docs::rules(&experiment.rules).contains("Archaeology"));
    while control.turn < 7 {
        for c in 0..4 {
            assert_eq!(control.briefing(c), experiment.briefing(c));
        }
        go(&mut control, vec![]);
        go(&mut experiment, vec![]);
        if experiment.turn == 2 {
            assert_eq!(experiment.owner(site), None);
            experiment = serde_json::from_str(&serde_json::to_string(&experiment).unwrap()).unwrap();
        }
    }
    assert_eq!(experiment.owner(site), Some(0));
    for c in 1..4 {
        assert_eq!(control.briefing(c), experiment.briefing(c));
    }
    assert!(!has(&control, 0, Kind::Report));
    let report = experiment.civs[0].events.iter().find(|e| e.kind == Kind::Report).unwrap();
    assert_eq!(report.star, Some(site));
    assert!(report.text.contains("turn 1.") && report.text.contains("abandoned") && report.text.contains("2"));
}

#[test]
fn archaeology_requires_a_later_successful_landing() {
    for arrival in [1, 2] {
        let mut g = game("ruins", 4);
        g.rules.archaeology = true;
        g.rules.hit = 1.0;
        let (a, b, attacker) = (home(&g, 0), home(&g, 1), home(&g, 2));
        (g.stars[b.i()].x, g.stars[b.i()].y) = (g.stars[a.i()].x + 0.5, g.stars[a.i()].y);
        g.craft.push(Craft { no: 1, owner: 2, cargo: Cargo::Weapon, from: attacker, via: None, to: b, speed: Speed::Fast, launched: 0, arrives: 1, weapons: 0 });
        g.craft.push(Craft { no: 1, owner: 0, cargo: Cargo::Settlers, from: a, via: None, to: b, speed: Speed::Fast, launched: 0, arrives: arrival, weapons: 0 });
        while g.turn <= arrival {
            go(&mut g, vec![]);
        }
        assert_eq!(g.owner(b), Some(0));
        assert_eq!(g.civs[0].events.iter().any(|e| e.kind == Kind::Report && e.text.contains("destroyed by a weapon")), arrival > 1);
    }
}
