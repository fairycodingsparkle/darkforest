//! Each treatment receives a clone of its control's starting galaxy.
//! See README.md for the assumptions behind each scripted decision.
use darkforest::engine::{Game, World, bearing, rules::Rules, types::*};
use rand::RngExt;
use std::collections::BTreeMap;

type Metrics = BTreeMap<&'static str, f64>;
type Actions = Vec<(usize, Order)>;

#[derive(Clone, Copy, PartialEq, clap::ValueEnum)]
pub enum Scenario {
    Interception,
    Attribution,
    Specialization,
    Freight,
    Autonomy,
    Archaeology,
}

impl Scenario {
    pub fn pair(self, seed: &str) -> [Metrics; 2] {
        let mut game = Game::new(seed, 96, 4, Rules::default()).unwrap();
        for (i, (x, y)) in [(1., 1.), (5., 1.), (5., 5.), (9., 9.)]
            .into_iter()
            .enumerate()
        {
            let s = home(&game, i);
            place(&mut game, s, x, y);
            game.civs[i].energy = 150.;
        }
        let run = match self {
            Self::Interception => interception,
            Self::Attribution => attribution,
            Self::Specialization => specialization,
            Self::Freight => freight,
            Self::Autonomy => autonomy,
            Self::Archaeology => archaeology,
        };
        [run(game.clone(), false), run(game, true)]
    }
}

fn home(g: &Game, c: usize) -> Star {
    g.civs[c].capital.unwrap()
}

fn place(g: &mut Game, s: Star, x: f64, y: f64) {
    (g.stars[s.i()].x, g.stars[s.i()].y) = (x, y);
}

fn site(g: &mut Game, x: f64, y: f64) -> Star {
    let s = Star(g.stars.iter().position(|p| p.world.is_none()).unwrap() as u16);
    place(g, s, x, y);
    s
}

fn colony(g: &mut Game, owner: usize, s: Star, development: i32) {
    g.stars[s.i()].world = Some(World {
        owner,
        development,
        limit: None,
        forts: 0,
        active: 0,
        supplied: true,
    });
}

fn advance(g: &mut Game, actions: Actions) -> TurnRecord {
    let mut subs = BTreeMap::new();
    for (c, action) in actions {
        let sub = subs.entry(c).or_insert_with(|| Submission {
            turn: g.turn,
            ..Default::default()
        });
        sub.orders.push(action);
    }
    for (&c, sub) in &subs {
        g.check(c, sub).expect("script issued an illegal order");
    }
    g.resolve(&subs)
}

fn until(g: &mut Game, turn: u32) {
    while g.turn < turn {
        advance(g, vec![]);
    }
}

fn launch(cargo: Cargo, to: Star) -> Order {
    Order::Launch {
        cargo,
        to,
        speed: Speed::Fast,
        from: None,
        via: None,
    }
}

fn offer(to: Star, field: Field) -> Order {
    Order::Speak(Speech {
        to: Some(to),
        alias: Some("Courier".into()),
        blueprints: vec![field],
        text: "Send a blueprint here and I will return one.".into(),
        ..Default::default()
    })
}

fn flag(yes: bool) -> f64 {
    f64::from(u8::from(yes))
}

// The listening star is between two known endpoints. Interception exposes
// only the invitation, never the attached blueprint or a reply capability.
fn interception(mut g: Game, enabled: bool) -> Metrics {
    let [a, b, c] = [0, 1, 2].map(|i| home(&g, i));
    let offset = g.rng("offset").random_range(0.1..1.1);
    place(&mut g, c, 3., 1. + offset);
    let fields = [Field::Industry, Field::Weapons, Field::Sensing];
    for (i, f) in fields.into_iter().enumerate() {
        g.civs[i].tech[f.i()] = 1;
    }
    let overhear = 1 + g.delay(a, c);
    let sent = advance(&mut g, vec![(0, offer(b, fields[0]))]);
    let invitation = sent.log.iter().find_map(|e| e.message.as_ref()).unwrap();
    let mut first = None;
    while g.turn <= 16 {
        let mut orders = vec![];
        if enabled
            && offset <= 0.6
            && g.turn == overhear
            && invitation.text.contains("Send a blueprint")
        {
            first = Some(g.turn);
            orders.push((2, offer(a, fields[2])));
        }
        if g.briefing(1).events.iter().any(|e| e.message.is_some()) {
            orders.push((1, offer(a, fields[1])));
        }
        for e in g.briefing(0).events {
            if let Some(m) = e.message {
                orders.push((
                    0,
                    Order::Speak(Speech {
                        reply_to: Some(m.identity),
                        alias: Some("Courier".into()),
                        text: "Here is the promised blueprint.".into(),
                        blueprints: vec![fields[0]],
                        ..Default::default()
                    }),
                ));
            }
        }
        advance(&mut g, orders);
    }
    let trades = (1..=2)
        .filter(|&i| {
            g.briefing(i).tech[&fields[0]].blueprint && g.briefing(0).tech[&fields[i]].blueprint
        })
        .count();
    [
        (
            "observer_contact",
            flag(g.briefing(0).contacts.contains(&g.identity(2, "Courier"))),
        ),
        ("reciprocal_partners", trades as f64),
        ("observer_responded", flag(first.is_some())),
    ]
    .into()
}

// Both branches deploy a relay. Only the treatment routes the threat through it.
fn attribution(mut g: Game, enabled: bool) -> Metrics {
    let [a, b, c] = [0, 1, 2].map(|i| home(&g, i));
    let relay = site(&mut g, 5., 3.);
    advance(&mut g, vec![(0, launch(Cargo::Relay, relay))]);
    until(&mut g, 14);
    assert_eq!(g.briefing(0).relays[0].star, relay);
    let threat = Order::Speak(Speech {
        to: Some(b),
        relay: enabled.then_some(relay),
        alias: Some("Courier".into()),
        text: "Leave or face attack.".into(),
        ..Default::default()
    });
    advance(&mut g, vec![(0, threat)]);
    while g.turn < 30 {
        if let Some(e) = g.briefing(1).events.iter().find(|e| e.message.is_some()) {
            assert_eq!(
                e.message.as_ref().unwrap().identity,
                g.identity(0, "Courier")
            );
            let angle = f64::from(e.bearing.unwrap());
            let error = |s: Star| {
                let (p, q) = (&g.stars[b.i()], &g.stars[s.i()]);
                let expected = bearing(p.x, p.y, q.x, q.y);
                ((expected - angle + 180.).rem_euclid(360.) - 180.).abs()
            };
            let target = if error(a) <= error(c) { a } else { c };
            let decision = g.turn;
            advance(&mut g, vec![(1, launch(Cargo::Weapon, target))]);
            let shot = g.craft.iter().find(|k| k.owner == 1).unwrap();
            return [
                ("misdirected_attack", flag(shot.to == c)),
                ("decision_turn", decision.into()),
            ]
            .into();
        }
        advance(&mut g, vec![]);
    }
    panic!("threat missing")
}

fn specialization(mut g: Game, enabled: bool) -> Metrics {
    let [a, b] = [0, 1].map(|i| home(&g, i));
    // Matched starting credit. The control grants both sides the same field.
    let fields = [
        Field::Industry,
        if enabled {
            Field::Shielding
        } else {
            Field::Industry
        },
    ];
    let mut orders = vec![];
    for (i, f) in fields.into_iter().enumerate() {
        g.civs[i].progress[f.i()] = 10.;
        let briefing = g.briefing(i);
        let pick = Field::ALL
            .into_iter()
            .min_by_key(|f| {
                let tech = &briefing.tech[f];
                (tech.next_cost.unwrap() - tech.progress) as i32
            })
            .unwrap();
        let budget = g.rng(&format!("budget-{i}")).random_range(25..=40);
        orders.push((
            i,
            Order::Research {
                field: pick,
                energy: budget.min(30),
            },
        ));
    }
    advance(&mut g, orders);
    let mut gifts = vec![];
    for (i, target) in [(0, b), (1, a)] {
        if g.briefing(i).tech[&fields[i]].level > 0 {
            gifts.push((i, offer(target, fields[i])));
        }
    }
    advance(&mut g, gifts);
    until(&mut g, 8);
    let useful = [0, 1].map(|i| g.briefing(i).tech[&fields[1 - i]].blueprint);
    [
        ("mutual_trade", flag(useful == [true, true])),
        ("useful_receipts", useful.into_iter().map(flag).sum()),
    ]
    .into()
}

// Freight uses a real route quote for timing and a burn for launch cost.
// The payload moves from the origin into escrow, then to a surviving colony.
fn freight(mut g: Game, enabled: bool) -> Metrics {
    let a = home(&g, 0);
    let refuge = site(&mut g, 4., 1.);
    colony(&mut g, 0, refuge, 1);
    g.stars[refuge.i()].matter = g.rng("reserves").random_range(25..=55);
    let (_, q) = g
        .route(0, Cargo::Relay, Speed::Half, Some(a), None, refuge)
        .unwrap();
    let arrival = q.arrives.unwrap();
    let mut payload = 0;
    let mut delivered = 0;
    let mut supported = 0;
    let mut fee = 0;
    let mut spill = 0;
    while g.turn <= 12 {
        let mut orders = vec![];
        if enabled && g.turn == 1 {
            payload = 48;
            fee = q.energy as u32 + payload as u32 / 4;
            assert!(g.stars[a.i()].matter > payload + g.upkeep(0, a));
            g.stars[a.i()].matter -= payload;
            orders.push((0, Order::Burn { at: a, energy: fee }));
        }
        if g.turn == arrival {
            if g.owner(refuge) == Some(0) {
                g.stars[refuge.i()].matter += payload;
                delivered = payload;
            } else {
                spill = payload;
            }
            payload = 0;
        }
        advance(&mut g, orders);
        supported += usize::from(
            g.stars[refuge.i()]
                .world
                .as_ref()
                .is_some_and(|w| w.supplied),
        );
    }
    assert_eq!(payload, 0);
    assert_eq!(delivered + spill, if enabled { 48 } else { 0 });
    [
        ("supplied_turns", supported as f64),
        ("refuge_survived", flag(g.owner(refuge) == Some(0))),
        ("matter_delivered", delivered.into()),
        ("matter_lost", spill.into()),
        ("launch_energy", fee.into()),
        ("origin_matter_left", g.stars[a.i()].matter.into()),
    ]
    .into()
}

// A warning reaches the capital on turn 1. The treatment releases the
// instruction locally after the light delay and restricts spending to local income.
fn autonomy(mut g: Game, enabled: bool) -> Metrics {
    let a = home(&g, 0);
    let s = site(&mut g, 4., 1.);
    colony(&mut g, 0, s, 1);
    let attacker = home(&g, 1);
    let distance = g.rng("attack-range").random_range(1.0..=6.0);
    place(&mut g, attacker, 4., 1. + distance);
    let arrival = g
        .route(1, Cargo::Weapon, Speed::Fast, None, None, s)
        .unwrap()
        .1
        .arrives
        .unwrap();
    let received = if enabled { 1 + g.delay(a, s) } else { 1 };
    let mut local = 0.;
    let mut built = None;
    while g.turn <= arrival {
        let mut orders = vec![];
        if g.turn == 1 {
            orders.push((1, launch(Cargo::Weapon, s)));
        }
        let budget = if enabled { local } else { g.briefing(0).energy };
        if g.turn >= received && built.is_none() && budget >= g.rules.fortify_cost {
            built = Some(g.turn);
            orders.push((0, Order::Fortify { world: s }));
            if enabled {
                local -= g.rules.fortify_cost;
            }
        }
        advance(&mut g, orders);
        if let Some(w) = &g.stars[s.i()].world {
            local += g.rules.energy_per_development * f64::from(w.active);
        }
    }
    [
        ("fort_before_impact", flag(built.is_some())),
        ("colony_survived", flag(g.owner(s) == Some(0))),
        ("command_delay", f64::from(received - 1)),
        ("arrival_turn", arrival.into()),
    ]
    .into()
}

// A lost outpost lies three light-turns from a new settler. The policy only
// fortifies in response to a dated record of a weapon strike.
fn archaeology(mut g: Game, enabled: bool) -> Metrics {
    g.rules.archaeology = enabled;
    let s = site(&mut g, 4., 1.);
    colony(&mut g, 1, s, 2);
    let a = home(&g, 0);
    let attacker = home(&g, 2);
    place(&mut g, attacker, 4., 1.5);
    let landing = g
        .route(0, Cargo::Settlers, Speed::Fast, Some(a), None, s)
        .unwrap()
        .1
        .arrives
        .unwrap();
    let first_report = landing + g.delay(a, s);
    advance(
        &mut g,
        vec![
            (2, launch(Cargo::Weapon, s)),
            (0, launch(Cargo::Settlers, s)),
        ],
    );
    let mut fort = None;
    while g.turn <= first_report + 1 {
        let mut actions = vec![];
        let view = g.briefing(0);
        if view.events.iter().any(|e| {
            e.kind == Kind::Report && e.star == Some(s) && e.text.contains("destroyed by a weapon")
        }) {
            assert!(g.turn >= first_report);
            fort = Some(g.turn);
            actions.push((0, Order::Fortify { world: s }));
        }
        advance(&mut g, actions);
    }
    [
        ("resettled", flag(g.owner(s) == Some(0))),
        ("fort_order", flag(fort.is_some())),
    ]
    .into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::ValueEnum;

    #[test]
    fn deterministic_pairs() {
        for scenario in Scenario::value_variants() {
            assert_eq!(scenario.pair("repeat"), scenario.pair("repeat"));
        }
    }

    #[test]
    fn communication_and_trade() {
        let mut intercepted = 0.;
        let mut trades = 0.;
        for n in 0..20 {
            let seed = &format!("trial-{n}");
            let [private, open] = Scenario::Interception.pair(seed);
            assert_eq!(private["observer_contact"], 0.);
            assert_eq!(private["reciprocal_partners"], 1.);
            assert_eq!(open["reciprocal_partners"], 1. + open["observer_contact"]);
            intercepted += open["observer_contact"];
            let [direct, relay] = Scenario::Attribution.pair(seed);
            assert_eq!(direct["misdirected_attack"], 0.);
            assert_eq!(relay["misdirected_attack"], 1.);
            assert!(relay["decision_turn"] > direct["decision_turn"]);
            let [same, distinct] = Scenario::Specialization.pair(seed);
            assert_eq!(same["mutual_trade"], 0.);
            assert_eq!(
                distinct["mutual_trade"],
                flag(distinct["useful_receipts"] == 2.)
            );
            trades += distinct["mutual_trade"];
        }
        assert!(intercepted > 0. && intercepted < 20.);
        assert!(trades > 0. && trades < 20.);
    }

    #[test]
    fn matched_logistics_and_local_orders() {
        let mut saved = 0.;
        let mut changes = 0.;
        for n in 0..20 {
            let seed = &format!("trial-{n}");
            let [base, shipped] = Scenario::Freight.pair(seed);
            assert_eq!(
                base["origin_matter_left"] - shipped["origin_matter_left"],
                48.
            );
            assert_eq!(base["refuge_survived"], 0.);
            assert_eq!(shipped["launch_energy"], 20.);
            assert_eq!(shipped["matter_delivered"] + shipped["matter_lost"], 48.);
            saved += shipped["refuge_survived"];
            let [shared, local] = Scenario::Autonomy.pair(seed);
            assert_eq!(shared["arrival_turn"], local["arrival_turn"]);
            assert_eq!(shared["fort_before_impact"], 1.);
            assert_eq!(
                local["fort_before_impact"],
                flag(local["arrival_turn"] >= 7.)
            );
            assert!(shared["colony_survived"] >= local["colony_survived"]);
            let [silent, trace] = Scenario::Archaeology.pair(seed);
            assert_eq!(silent["resettled"], trace["resettled"]);
            assert_eq!(silent["fort_order"], 0.);
            assert_eq!(trace["fort_order"], trace["resettled"]);
            changes += trace["fort_order"];
        }
        assert!(saved > 0. && saved < 20.);
        assert!(changes > 0.);
    }
}
