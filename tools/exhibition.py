"""Build a self-contained spectator site using only finished matches and their public views."""
import argparse
import json
from pathlib import Path
import os
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    if path.is_symlink():
        raise ValueError(f"refusing symlink {path.name}")

    def check(obj):
        forbidden = {"token", "host", "host_token", "spectator_token", "join_code", "key_env",
                     "memory", "authorization", "api_key", "private_notes", "seat_token"}
        if isinstance(obj.get("memory"), (float, int)) and "noise" in obj and "detect" in obj:
            forbidden.remove("memory")  # telescope history coefficient in Rules
        if forbidden.intersection(k.lower() for k in obj):
            raise ValueError(f"private field in {path.name}")
        return obj

    data = json.loads(path.read_text(), object_hook=check)
    # Match known game credentials even inside quoted or escaped chat text.
    if re.search(r"(?:host|seat|spec)_[0-9a-f]{48}", json.dumps(data)):
        raise ValueError(f"game credential in {path.name}")
    return data


def export(public, dest, additional=()):
    """A single shared replay directory keeps old bookmarks valid across series."""
    if dest.exists():
        raise ValueError("use a new export directory")
    import tempfile
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage = Path(tmp) / "season"
        stage.mkdir()
        seen = set()
        indexes = [series(path, stage, seen) for path in [public, *additional]]
        index = indexes[0]
        if len(indexes) > 1:
            index["additional"] = indexes[1:]
        (stage / "index.json").write_text(json.dumps(index, separators=(",", ":"), allow_nan=False))
        stage.rename(dest)


def series(public, dest, seen):
    index = read(public / "index.json")
    if not index["matches"]:
        raise ValueError("no completed matches")
    if "additional" in index:
        raise ValueError("use runner exports, not a previously assembled archive")

    def write(name, data):
        (dest / name).write_text(json.dumps(data, separators=(",", ":"), allow_nan=False))

    for match in index["matches"]:
        key = match["id"]
        if not re.fullmatch("[0-9a-f]{12}", key):
            raise ValueError("unexpected match ID")
        if key in seen:
            raise ValueError(f"duplicate match {key}")
        seen.add(key)
        replay = read(public / f"{key}.json")
        game = replay["game"]
        if (game["id"] != key or game["status"] != "finished" or
                len(replay["turns"]) != game["outcome"]["last_turn"] + 1 or
                any(t.get("turn") != n for n, t in enumerate(replay["turns"]))):
            raise ValueError("only complete finished replays are eligible")
        write(f"{key}.json", replay)
        for i, player in enumerate(replay["civilizations"]):
            if not player["scripted"]:
                name = f"{key}.{i}.json"
                views = read(public / name)
                # The server records the opening briefing, then one after each
                # resolution, including the final one. A gap shifts the player's
                # perspective relative to the spectator timeline.
                rows = views["views"]
                if (len(rows) != len(replay["turns"]) or
                        any(row.get("briefing", {}).get("turn") != n
                            for n, row in enumerate(rows, start=1))):
                    raise ValueError(f"incomplete or out-of-order briefings in {name}")
                write(name, views)
    return index


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public", type=Path, help="public/ subdirectory of a completed season")
    parser.add_argument("output", type=Path, help="new directory, outside the repository")
    parser.add_argument("--also", type=Path, action="append", default=[],
                        help="another finished season with separate standings (repeatable)")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists() or output.is_relative_to(ROOT):
        parser.error("use a new directory outside the repository")
    subprocess.run(["npm", "run", "build", "--", "--base", "./", "--outDir", str(output)],
                   cwd=ROOT / "web", env={**os.environ, "VITE_EXHIBITION": "1", "VITE_API_URL": ""}, check=True)
    export(args.public, output / "season", args.also)
    for family in ("sans", "mono", "serif"):
        license_path = ROOT / "web/node_modules/@fontsource" / f"ibm-plex-{family}" / "LICENSE"
        (output / f"LICENSE-ibm-plex-{family}.txt").write_bytes(license_path.read_bytes())
    (output / ".nojekyll").touch()
    print(f"Static exhibition ready at {output}")
