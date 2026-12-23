use serde_json::Value;
use std::process::Command;

fn sample() -> Vec<Value> {
    let output = Command::new(env!("CARGO_BIN_EXE_balance"))
        .args([
            "2",
            "--stars",
            "72",
            "--civs",
            "6",
            "--json-lines",
            "--seed",
            "19",
            "--vary",
            r#"{"turns":5,"weapon_cost":10000}"#,
        ])
        .output()
        .unwrap();
    assert!(output.status.success());
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

#[test]
fn samples_are_matched_stable_and_distinguish_no_shots() {
    let rows = sample();
    assert_eq!(rows, sample());
    assert_eq!(rows.len(), 4);
    for i in 0..2 {
        let (base, variant) = (&rows[i], &rows[i + 2]);
        assert_eq!(base["seed"], format!("b{}", 19 + i));
        assert_eq!(base["seed"], variant["seed"]);
        assert_eq!(base["result"]["styles"], variant["result"]["styles"]);
        assert_eq!(base["rules"]["turns"], 100);
        assert_eq!(variant["rules"]["turns"], 5);
        assert_eq!(variant["result"]["shots"], 0);
        assert!(variant["result"].get("first_shot").unwrap().is_null());
    }
}

#[test]
fn seed_overflow_is_refused() {
    let result = Command::new(env!("CARGO_BIN_EXE_balance"))
        .args(["2", "--seed", "4294967295"])
        .output()
        .unwrap();
    assert_eq!(result.status.code(), Some(2));
}
