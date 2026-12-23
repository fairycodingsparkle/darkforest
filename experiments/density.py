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


def design(holdout):
    if holdout:
        return [(n, n * density) for n in (12, 36, 48) for density in (12, 24)], [{"distance_upkeep": 4}]
    return [(24, size) for size in SIZES], SETTINGS


def run(folder, seed, samples, holdout=False):
    folder.mkdir(parents=True, exist_ok=False)
    groups, changes = design(holdout)
    for seats, size in groups:
        for offset in range(0, samples, 200):
            count = min(200, samples - offset)
            path = folder / f"{seats}-{size}-{seed+offset}.jsonl"
            cmd = [BINARY, str(count), "--json-lines", "--seed", str(seed + offset),
                   "--stars", str(size), "--civs", str(seats)]
            for change in changes:
                cmd.extend(["--vary", label(change)])
            with path.with_suffix(".tmp").open("x") as f:
                subprocess.run(cmd, check=True, stdout=f)
            path.with_suffix(".tmp").rename(path)
            print(path, flush=True)


def extract(row):
    result = row["result"]
    styles = result["styles"]
    if Counter(styles) != Counter({s: len(styles) // len(STYLES) for s in STYLES}):
        raise ValueError("expected equal seats for each strategy")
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


def summarize(folder, holdout=False):
    by_size = defaultdict(lambda: defaultdict(dict))
    layouts = {}
    rules = {}
    groups, changes = design(holdout)
    expected = {"default": {}, **{label(x): x for x in changes}}
    for path in sorted(folder.glob("*.jsonl")):
        with path.open() as source:
            for line in source:
                row = json.loads(line)
                size, name, seed = row["stars"], row["setting"], row["seed"]
                styles = row["result"]["styles"]
                group = (len(styles), size)
                if group not in groups or name not in expected:
                    raise ValueError(f"unexpected setting in {path}")
                if seed in by_size[group][name]:
                    raise ValueError(f"duplicate run {size} {name} {seed}")
                if rules.setdefault(name, row["rules"]) != row["rules"]:
                    raise ValueError("rules changed within one setting")
                if layouts.setdefault((group[0], seed), styles) != styles:
                    raise ValueError("strategy assignment changed")
                by_size[group][name][seed] = extract(row)
    if not by_size:
        raise ValueError("no complete batches")
    if "default" not in rules or any(rules.get(k) != rules["default"] | v for k,v in expected.items()):
        raise ValueError("settings must be single, named changes to the baseline")
    reference = {seed for _, seed in layouts}
    report = []
    for seats, size in groups:
        treatments = by_size[seats, size]
        for name in expected:
            values = treatments[name]
            if set(values) != reference:
                raise ValueError(f"incomplete seed coverage for {seats} seats at {size} {name}")
            counts = Counter(v["winner"] for v in values.values())
            averages = {k: mean(v[k] for v in values.values()) for k in next(iter(values.values())) if k != "winner"}
            differences = {k: paired(values, treatments["default"], k) for k in ("sprawl","starved","qualified")}
            report.append(dict(seats=seats, stars=size, setting=name, samples=len(values), wins={k:counts[k] for k in STYLES},
                               means=averages, paired=differences))
    return dict(control=rules["default"], rows=report)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--run", type=int, metavar="N", help="generate N seeds per setting into a new directory")
    p.add_argument("--seed", type=int)
    p.add_argument("--holdout", action="store_true", help="compare upkeep 4 to defaults for 12, 36 and 48 seats")
    args = p.parse_args()
    if args.seed is None:
        args.seed = 42000 if args.holdout else 12000
    if args.run is not None:
        if args.run <= 0 or args.seed < 0 or args.seed + args.run > 2**32:
            p.error("choose a positive sample count within the u32 seed range")
        run(args.folder, args.seed, args.run, args.holdout)
    report = summarize(args.folder, args.holdout)
    (args.folder / "report.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    print("seats stars   setting                 games    leading style     win %   hunger   qualify   shots")
    for r in report["rows"]:
        leader = max(r["wins"], key=r["wins"].get)
        m = r["means"]
        print(f'{r["seats"]:>5} {r["stars"]:>5}   {r["setting"]:<23} {r["samples"]:>5}    {leader:<12}'
              f' {100*r["wins"][leader]/r["samples"]:>7.1f} {m["starved"]:>8.2f} {m["qualified"]:>8.2f} {m["shots"]:>7.0f}')


if __name__ == "__main__":
    main()
