# Offline rules lab

Run six paired scenarios from the repository root. The example links the Rust engine directly. It starts no server, reads no match files and needs no model credentials. The offline commands assume the server's Rust dependencies have been fetched.

```sh
cargo test --offline --manifest-path server/Cargo.toml --example rules_lab
cargo run --offline --quiet --manifest-path server/Cargo.toml --example rules_lab -- --trials 100
cargo run --offline --quiet --manifest-path server/Cargo.toml --example rules_lab -- --scenario freight --trials 100 --seed lab-v1 --details
```

Omit `--scenario` to run all six. The default is 20 pairs per scenario. `--trials` accepts 1 through 10,000. Each pair starts with clones of one four-civilization, 96-star galaxy. The harness moves the home stars to fixed coordinates and starts each treasury with 150 energy. It then sets up the specific geometry and starting resources described below. A trial uses the seed prefix, a hyphen and the zero-based trial index. The same labels draw the same luck in both arms.

The output is JSON. Each metric reports the control mean, treatment mean and mean paired difference (treatment minus control). Binary means are fractions of all trials. Use `--details` for the raw measurements and seed of each pair. For example, to examine pair 12, run 13 trials with the same prefix and read the last pair.

Every submitted order passes `Game::check` before `Game::resolve`. The scenarios use real travel, upkeep, pricing, combat and beam delivery. They end after the decision or outcome under study. Scripts know the endpoints assigned by the fixture. They use player briefings for incoming news, except for the explicit simulated interception below.

## What changes in each pair

- **interception** — One sender offers an industry blueprint to a receiver four light-turns east. A third party lies halfway along the path, offset by 0.1 to 1.1 light-turns. In the treatment the harness copies the invitation text from the outgoing log if the offset is at most 0.6. It lets the observer respond only after light from the sender arrives. The observer already knows the sender's star. The copy carries no blueprint or reply capability. Both listeners respond to invitations with different research. The sender answers gifts. Contact counts when the sender learns the observer's tagged identity. Cooperation counts partners who each received a useful blueprint in both directions. The engine still treats beams as private.
- **attribution** — Both sides of the comparison deploy the same relay. The sender issues the same threat directly or through the relay. The target checks the genuine tagged identity and chooses between two known candidate sites by smallest angular error against the reported bearing. A launch at the innocent site counts as misdirected. The fixture deliberately puts the relay on the innocent site's bearing, 90 degrees from the sender's. This measures a weakness of that particular targeting policy. The engine handles identity, relay confirmation, routing and weapon launch. No identity is forged.
- **specialization** — Both researchers get 10 units of starting progress. The control gives both industry. The treatment gives one industry and one shielding. Each picks the cheapest remaining first level and spends up to 30 energy from a seeded allocation of 25 through 40. Each shares a completed level once. A useful receipt grants the recipient a blueprint discount. A mutual trade requires both recipients to benefit. Starting credit models a one-time advantage. There is no permanent class bonus.
- **freight** — A refuge three light-turns away has one development and 25 through 55 matter. In the treatment the harness withdraws 48 matter from the capital on turn 1. A half-speed relay route supplies the travel time and base price. A burn pays that price plus one energy per four matter, 20 energy in total. On turn 7 the harness transfers the cargo before upkeep if the colony still exists. Otherwise the shipment is lost. Survival is measured after turn 12. Freight is held in the script while in transit. There is no visible freight craft or interception, and a burn determines launch heat.
- **autonomy** — A capital receives an assumed warning on turn 1 as a weapon launches at its colony from a seeded distance of one to six light-turns. The control fortifies immediately from the shared treasury. In the treatment the instruction arrives three turns later. The colony can fortify only after accumulating enough of its own income. The script maintains that spending limit over the existing treasury. A fort built during the impact turn counts because orders precede impacts. The outcome measures survival of the first attack. Delay and budget change together, so this pair cannot separate their effects.
- **archaeology** — The existing `rules.archaeology` switch is enabled only in the treatment. A weapon arrives before settlers. A successful replacement colony sends a dated report to the prior capital three light-turns away. The script fortifies only after receiving evidence of a weapon strike. Both settlement and investigation use production engine logic. This checks that an order can depend on recovered information.

## Reproduction run

The following observations use `--seed lab-v1 --trials 100`. Counts are out of 100 paired fixtures. The scripts are deliberately sensitive to the mechanism under test. These numbers describe those scripts and geometries only.

| Scenario | Measure | Control | Treatment |
| --- | --- | ---: | ---: |
| Interception | Sender made contact with observer | 0 | 55 |
| Interception | Mean reciprocal partners | 1.00 | 1.55 |
| Attribution | Attack aimed at innocent site | 0 | 100 |
| Specialization | Both partners received useful blueprints | 0 | 49 |
| Freight | Refuge held after turn 12 | 0 | 70 |
| Freight | Mean supplied turns out of 12 | 6.16 | 9.78 |
| Autonomy | Fort ready before impact resolution | 100 | 43 |
| Autonomy | Colony survived the attack | 43 | 37 |
| Archaeology | Successful resettlements | 74 | 74 |
| Archaeology | Subsequent fortification orders | 0 | 74 |

All 74 successful archaeology investigations caused the scripted order defined above. All 30 missed freight deliveries lost their payload. The tests also check deterministic reruns, matching arrival turns, conservation of shipped matter and selected information timing. These runs give no estimate of human or model behavior, long-run balance or secrecy across arbitrary games. No experimental overlay changes standard game rules.

## Map density and expansion cost

The density experiment uses full 100-turn games with 24 scripted seats. Four civilizations follow each of the six strategies. It preserves seat assignments for a given seed across 216, 288, 360, 432 and 576 stars. At each size the controls and five rule changes use the same initial galaxies. Changing size creates different maps even with the same seed.

```sh
cargo build --locked --manifest-path server/Cargo.toml --release --bin balance
RAYON_NUM_THREADS=4 python3 experiments/density.py /tmp/forest-density --run 10
python3 experiments/density.py /tmp/forest-density
```

Use a new output directory for generation. Ten seeds run 300 games. Use `--run 1000 --seed 12000` to generate 30,000 games. The second command only reads complete batches. It requires identical seed coverage across all five map sizes and writes a summary to `report.json`. A completed study should contain 30 rows. Each row includes counts by winning style, averages and paired changes from the default on the same map size. The standard error describes differences between matched seeds, without correcting for multiple comparisons.

The default additional settler charge is 2 energy per extra world or settler in flight. Alternatives are 4, 8 and 12. The default distance upkeep is 2 matter per extra light-turn. Alternatives are 3 and 4. No treatment changes both parameters. Compare qualification and extinction alongside wins. Suppressing a strategy by making the entire galaxy starve would be a poor trade.

For other settings use `server/target/release/balance 10 --json-lines --seed 12000 --civs 24 --stars 288 --vary '{"settlers_step":4}'`. Each line includes the seed, full rules, strategy assignment and result. Missing first contact with likely life and missing first shots have null event turns.

### Validate across populations

Use the holdout design to compare distance upkeep 4 to defaults with separate seeds. Test 12, 36 and 48 civilizations at both 12 and 24 stars per civilization. The two arms share each map and seat assignment. Using the same seed at another population does not preserve that layout.

```sh
RAYON_NUM_THREADS=4 python3 experiments/density.py /tmp/forest-holdout --holdout --run 500 --seed 42000
python3 experiments/density.py /tmp/forest-holdout --holdout
```

This produces 6,000 games in 12 report rows. Both designs reject duplicate runs, unbalanced strategy counts, mismatched seat assignments and missing groups. The report ignores unfinished temporary files, so check the sample count against the planned number per row.
