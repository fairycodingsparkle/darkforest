//! Plays many galaxies of scripted civilizations and reports which strategies win, how civilizations die, and whether the game stays open.
use clap::Parser;
use darkforest::{bots::{self, Style}, engine::{Game, rules::Rules, types::*}};
use rand::RngExt;
use rayon::prelude::*;
use std::{collections::BTreeMap, time::Instant};

#[derive(Parser)]
struct Args {
    /// Galaxies per setting
    #[arg(default_value_t = 100)]
    galaxies: u32,
    #[arg(long, default_value_t = 288)]
    stars: usize,
    /// Fixed number of civilizations; by default 1 per 18 to 1 per 9 stars
    #[arg(long)]
    civs: Option<usize>,
    #[arg(long, default_value_t = 0)]
    seed: u32,
    /// Rule changes to compare, as JSON objects, e.g. '{"matter":150}'
    #[arg(long)]
    vary: Vec<String>,
    /// Emit one replayable seed, setting and result per line in stable order.
    #[arg(long)]
    json_lines: bool,
}

#[derive(serde::Serialize)]
struct Match {
    styles: Vec<Style>,
    out: Outcome,
    alive: Vec<bool>,
    heat: Vec<f64>,
    starved: u32,
    killed: u32,
    shots: u32,
    first_shot: Option<u32>,
    first_found: Option<u32>,
    messages: u32,
    lead: [bool; 2],
    end_worlds: usize,
    end_development: i32,
}

fn run(seed: String, stars: usize, civs: Option<usize>, rules: &Rules) -> Match {
    let probe = Game::new(&seed, 60, 2, Rules::default()).unwrap();
    let mut r = probe.rng("setup");
    let n = civs.unwrap_or_else(|| r.random_range(stars / 18..=stars / 9));
    let mut g = Game::new(&seed, stars, n, rules.clone()).expect("map");
    let off = r.random_range(0..6);
    let styles: Vec<Style> = (0..n).map(|k| Style::ALL[(k + off) % 6]).collect();
    let mut m = Match { styles, out: Outcome { winner: 0, ending: Ending::FinalTurn, last_turn: 0, ranking: vec![], legacy: vec![], qualified: vec![] }, alive: vec![], heat: vec![0.0; n], starved: 0, killed: 0, shots: 0, first_shot: None, first_found: None, messages: 0, lead: [false; 2], end_worlds: 0, end_development: 0 };
    let mut leads = [usize::MAX; 2];
    // Keep the loss that left each civilization homeless, even if a rescue ship delays extinction.
    let mut lost_to_weapon = vec![false; n];
    while !g.over() {
        let t = g.turn;
        let mut subs = BTreeMap::new();
        for k in (0..n).filter(|k| g.civs[*k].alive) {
            let b = g.briefing(k);
            if b.events.iter().any(|e| e.kind == Kind::Discovery) { m.first_found.get_or_insert(t); }
            let s = bots::play(m.styles[k], &b, &g.survey_of(k), rules, &mut g.rng(&format!("bot:{k}")));
            if let Err(e) = g.check(k, &s) { panic!("{seed} turn {t} {:?}: {e:?}\n{:?}", m.styles[k], s.orders) }
            subs.insert(k, s);
        }
        let rec = g.resolve(&subs);
        for (s, h) in &rec.heat { if let Some(w) = rec.worlds.get(s) { m.heat[w.owner] += h } }
        for l in &rec.log {
            match l.kind {
                LogKind::Launch if l.text.contains("weapon") => { m.shots += 1; m.first_shot.get_or_insert(t); }
                LogKind::Destroyed => lost_to_weapon[l.target.unwrap()] = true,
                LogKind::Starved => lost_to_weapon[l.civ.unwrap()] = false,
                LogKind::Speak => m.messages += 1,
                LogKind::Extinct => { let c = l.civ.unwrap(); if lost_to_weapon[c] { m.killed += 1 } else { m.starved += 1 } }
                _ => {}
            }
        }
        for (i, at) in [rules.turns / 3, rules.turns * 4 / 5].into_iter().enumerate() {
            if t == at { leads[i] = (0..n).filter(|&c| g.civs[c].alive).max_by(|a, b| g.civs[*a].legacy.total_cmp(&g.civs[*b].legacy)).unwrap_or(usize::MAX) }
        }
        if let Some(o) = &g.outcome {
            m.end_worlds = rec.civs[o.winner].worlds;
            m.end_development = rec.civs[o.winner].development;
        }
    }
    m.out = g.outcome.clone().unwrap();
    m.lead = leads.map(|l| l == m.out.winner);
    m.alive = g.civs.iter().map(|c| c.alive).collect();
    m.heat.iter_mut().zip(&g.civs).for_each(|(h, c)| *h /= c.died.unwrap_or(rules.turns) as f64);
    m
}

fn main() {
    let a = Args::parse();
    if a.galaxies == 0 || a.stars < 36 && a.civs.is_none() || a.stars > 9000 && a.civs.is_none()
        || a.stars > 20_000 || a.civs.is_some_and(|n| !(2..=1000).contains(&n) || a.stars < 6*n) {
        eprintln!("Use at least one galaxy and 36–9000 stars, or set --civs with 6+ stars per civilization.");
        std::process::exit(2);
    }
    if a.seed.checked_add(a.galaxies - 1).is_none() {
        eprintln!("The requested range of seeds exceeds u32.");
        std::process::exit(2);
    }
    let base = serde_json::to_value(Rules::default()).unwrap();
    let mut sets = vec![("default".to_string(), Rules::default())];
    for v in &a.vary {
        let mut x = base.clone();
        x.as_object_mut().unwrap().extend(serde_json::from_str::<serde_json::Map<_, _>>(v).expect("--vary takes a JSON object"));
        sets.push((v.clone(), serde_json::from_value(x).expect("unknown rule")));
    }
    if !a.json_lines { println!("{:34} wins % by strategy: Hermit Builder Sprawler Raider Trader Refuge | same, top quarter | same, survived | same, qualified", ""); }
    for (name, rules) in sets {
        let start = Instant::now();
        let ms: Vec<Match> = (0..a.galaxies).into_par_iter().map(|i| run(format!("b{}", a.seed + i), a.stars, a.civs, &rules)).collect();
        if a.json_lines {
            for (i, game) in ms.iter().enumerate() {
                let row = serde_json::json!({
                    "seed":format!("b{}", a.seed + i as u32), "stars":a.stars,
                    "setting":name, "rules":rules, "result":game,
                });
                println!("{row}");
            }
            continue;
        }
        let n = ms.len() as f64;
        let share = |f: &dyn Fn(Style) -> f64| Style::ALL.iter().map(|s| format!("{:3.0}", f(*s))).collect::<Vec<_>>().join(" ");
        let wins = share(&|s| 100.0 * ms.iter().filter(|m| m.styles[m.out.winner] == s).count() as f64 / n);
        let tops: Vec<Style> = ms.iter().flat_map(|m| m.out.ranking[..m.styles.len().div_ceil(4)].iter().map(|c| m.styles[*c])).collect();
        let top = share(&|s| 100.0 * tops.iter().filter(|x| **x == s).count() as f64 / tops.len() as f64);
        let rate = |field: fn(&Match) -> &[bool]| share(&|style| {
            let mut total = 0;
            let mut hits = 0;
            for (s, yes) in ms.iter().flat_map(|m| m.styles.iter().zip(field(m))) {
                if *s == style { total += 1; hits += usize::from(*yes); }
            }
            100.0 * hits as f64 / total as f64
        });
        let lived = rate(|m| &m.alive);
        let qualified = rate(|m| &m.out.qualified);
        let avg = |f: &dyn Fn(&Match) -> f64| ms.iter().map(f).sum::<f64>() / n;
        // A missing event sorts after every recorded turn, including turn 1000.
        let mid = |f: &dyn Fn(&Match) -> Option<u32>| {
            let mut v: Vec<u32> = ms.iter().filter_map(f).collect();
            v.sort_unstable();
            v.get(ms.len() / 2).map_or_else(|| "none".to_string(), u32::to_string)
        };
        let corr: Vec<f64> = ms.iter().filter_map(|m| pearson(&m.heat, &m.alive)).collect();
        println!("{name:34} {wins} | {top} | {lived} | {qualified}");
        println!("{:34} civs {:.0}, extinct {:.1} by weapons and {:.1} by hunger, shots {:.0}, messages {:.0}, first found/shot turn {}/{}", "", avg(&|m| m.styles.len() as f64), avg(&|m| m.killed as f64), avg(&|m| m.starved as f64), avg(&|m| m.shots as f64), avg(&|m| m.messages as f64), mid(&|m| m.first_found), mid(&|m| m.first_shot));
        println!("{:34} leader at 1/3 wins {:.0}%, at 4/5 {:.0}%; tiny winners {:.0}%; winner's worlds {}; loud/survive {:+.2}; early endings {:.0}%; {:.1}s", "", 100.0 * avg(&|m| m.lead[0] as u8 as f64), 100.0 * avg(&|m| m.lead[1] as u8 as f64),
            100.0 * avg(&|m| (m.end_development <= 3) as u8 as f64), mid(&|m| Some(m.end_worlds as u32)), corr.iter().sum::<f64>() / corr.len().max(1) as f64, 100.0 * avg(&|m| (m.out.ending != Ending::FinalTurn) as u8 as f64), start.elapsed().as_secs_f64());
    }
}

fn pearson(x: &[f64], alive: &[bool]) -> Option<f64> {
    let y: Vec<f64> = alive.iter().map(|a| *a as u8 as f64).collect();
    let n = x.len() as f64;
    let (mx, my) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let (mut sxy, mut sx, mut sy) = (0.0, 0.0, 0.0);
    for (a, b) in x.iter().zip(&y) { sxy += (a - mx) * (b - my); sx += (a - mx).powi(2); sy += (b - my).powi(2) }
    (sx > 0.0 && sy > 0.0).then(|| sxy / (sx * sy).sqrt())
}
