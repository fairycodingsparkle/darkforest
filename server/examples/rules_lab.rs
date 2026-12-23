//! Offline matched fixtures. No server state or credentials are involved.
#[path = "../../experiments/scenarios.rs"]
mod scenarios;

use clap::Parser;
use scenarios::Scenario;
use serde_json::json;
use std::collections::BTreeMap;

#[derive(Parser)]
struct Args {
    /// Run just one scenario. Defaults to all six.
    #[arg(long, value_enum)]
    scenario: Option<Scenario>,
    /// Matched pairs per scenario.
    #[arg(long, default_value_t = 20, value_parser = clap::value_parser!(u32).range(1..=10000))]
    trials: u32,
    /// Prefix for deterministic galaxy seeds.
    #[arg(long, default_value = "lab-v1")]
    seed: String,
    /// Include individual pairs alongside means.
    #[arg(long)]
    details: bool,
}

fn main() {
    let args = Args::parse();
    let mut results = BTreeMap::new();
    for &scenario in <Scenario as clap::ValueEnum>::value_variants() {
        if args.scenario.is_some_and(|s| s != scenario) {
            continue;
        }
        let mut metrics = BTreeMap::new();
        let mut pairs = vec![];
        for index in 0..args.trials {
            let seed = format!("{}-{index}", args.seed);
            let [control, experiment] = scenario.pair(&seed);
            assert!(control.keys().eq(experiment.keys()));
            for (&name, &baseline) in &control {
                let treatment = experiment[name];
                let entry = metrics.entry(name).or_insert([0.0; 3]);
                entry[0] += baseline;
                entry[1] += treatment;
                entry[2] += treatment - baseline;
            }
            if args.details {
                pairs.push(json!({"seed":seed, "control":control, "experiment":experiment}));
            }
        }
        let means: BTreeMap<_, _> = metrics
            .into_iter()
            .map(|(name, totals)| {
                let [control, experiment, delta] = totals.map(|v| v / f64::from(args.trials));
                (
                    name,
                    json!({"control":control, "experiment":experiment, "delta":delta}),
                )
            })
            .collect();
        let mut result = json!({"means":means});
        if args.details {
            result["pairs"] = json!(pairs);
        }
        results.insert(
            clap::ValueEnum::to_possible_value(&scenario)
                .unwrap()
                .get_name()
                .to_string(),
            result,
        );
    }
    println!(
        "{}",
        serde_json::to_string_pretty(&json!({
            "design":"scripted paired fixtures v1",
            "seed_prefix":args.seed, "pairs_per_scenario":args.trials, "scenarios":results,
        }))
        .unwrap()
    );
}
