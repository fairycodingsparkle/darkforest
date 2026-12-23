"""Run matched bot galaxies or summarize existing --json-lines balance samples."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
from statistics import mean, stdev
import subprocess

BINARY = Path(__file__).resolve().parents[1] / "server/target/release/balance"
SETTINGS = [
    {"settlers_step": 4}, {"settlers_step": 8}, {"settlers_step": 12},
    {"distance_upkeep": 3}, {"distance_upkeep": 4},
]
SIZES = [216, 288, 360, 432, 576]
STYLES = ["hermit", "builder", "sprawler", "raider", "trader", "refuge"]


def label(change):
    return json.dumps(change, separators=(",", ":"))


def run(folder, seed, samples):
    folder.mkdir(parents=True, exist_ok=False)
    for size in SIZES:
        for offset in range(0, samples, 200):
            count = min(200, samples - offset)
            path = folder / f"{size}-{seed+offset}.jsonl"
            cmd = [BINARY, str(count), "--json-lines", "--seed", str(seed + offset),
                   "--stars", str(size), "--civs", "24"]
            for change in SETTINGS:
                cmd.extend(["--vary", label(change)])
            with path.with_suffix(".tmp").open("x") as f:
                subprocess.run(cmd, check=True, stdout=f)
            path.with_suffix(".tmp").rename(path)
            print(path, flush=True)


def extract(row):
    result = row["result"]
    styles = result["styles"]
    if Counter(styles) != Counter({s: 4 for s in STYLES}):
        raise ValueError("expected four seats of each strategy")
    out = result["out"]
    if sum(result["alive"]) + result["starved"] + result["killed"] != len(styles):
        raise ValueError("loss counts do not reconcile")
    winner = styles[out["winner"]]
    return dict(
        winner=winner, sprawl=int(winner == "sprawler"),
        starved=result["starved"], killed=result["killed"], qualified=sum(out["qualified"]),
        shots=result["shots"], messages=result["messages"], worlds=result["end_worlds"],
        late_leader=int(result["lead"][1]), early_end=int(out["last_turn"] < row["rules"]["turns"]),
    )


def paired(values, base, key):
    diff = [values[k][key] - base[k][key] for k in base]
    # One difference per independent seed. This is a descriptive standard error.
    return dict(mean=mean(diff), se=stdev(diff) / len(diff)**.5 if len(diff) > 1 else None)


def summarize(folder):
    by_size = defaultdict(lambda: defaultdict(dict))
    layouts = {}
    rules = {}
    expected = {"default": {}, **{label(x): x for x in SETTINGS}}
    for path in sorted(folder.glob("*.jsonl")):
        with path.open() as source:
            for line in source:
                row = json.loads(line)
                size, name, seed = row["stars"], row["setting"], row["seed"]
                if size not in SIZES or name not in expected:
                    raise ValueError(f"unexpected setting in {path}")
                if seed in by_size[size][name]:
                    raise ValueError(f"duplicate run {size} {name} {seed}")
                if rules.setdefault(name, row["rules"]) != row["rules"]:
                    raise ValueError("rules changed within one setting")
                styles = row["result"]["styles"]
                if layouts.setdefault(seed, styles) != styles:
                    raise ValueError("strategy assignment changed")
                by_size[size][name][seed] = extract(row)
    if not by_size:
        raise ValueError("no complete batches")
    if "default" not in rules or any(rules.get(k) != rules["default"] | v for k,v in expected.items()):
        raise ValueError("settings must be single, named changes to the baseline")
    reference = set(layouts)
    report = []
    for size, treatments in sorted(by_size.items()):
        for name in expected:
            values = treatments[name]
            if set(values) != reference:
                raise ValueError(f"incomplete seed coverage for {size} {name}")
            counts = Counter(v["winner"] for v in values.values())
            averages = {k: mean(v[k] for v in values.values()) for k in next(iter(values.values())) if k != "winner"}
            differences = {k: paired(values, treatments["default"], k) for k in ("sprawl","starved","qualified")}
            report.append(dict(stars=size, setting=name, samples=len(values), wins={k:counts[k] for k in STYLES},
                               means=averages, paired=differences))
    return dict(control=rules["default"], rows=report)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--run", type=int, metavar="N", help="generate N seeds per setting into a new directory")
    p.add_argument("--seed", type=int, default=12000)
    args = p.parse_args()
    if args.run is not None:
        if args.run <= 0 or args.seed < 0 or args.seed + args.run > 2**32:
            p.error("choose a positive sample count within the u32 seed range")
        run(args.folder, args.seed, args.run)
    report = summarize(args.folder)
    (args.folder / "report.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    print("stars   setting                 games    leading style     win %   hunger   qualify   shots")
    for r in report["rows"]:
        leader = max(r["wins"], key=r["wins"].get)
        m = r["means"]
        print(f'{r["stars"]:>5}   {r["setting"]:<23} {r["samples"]:>5}    {leader:<12}'
              f' {100*r["wins"][leader]/r["samples"]:>7.1f} {m["starved"]:>8.2f} {m["qualified"]:>8.2f} {m["shots"]:>7.0f}')


if __name__ == "__main__":
    main()
