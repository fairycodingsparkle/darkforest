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

    return json.loads(path.read_text(), object_hook=check)


def export(public, dest):
    index = read(public / "index.json")
    if not index["matches"]:
        raise ValueError("no completed matches")
    dest.mkdir()

    def write(name, data):
        (dest / name).write_text(json.dumps(data, separators=(",", ":"), allow_nan=False))

    for match in index["matches"]:
        key = match["id"]
        if not re.fullmatch("[0-9a-f]{12}", key):
            raise ValueError("unexpected match ID")
        replay = read(public / f"{key}.json")
        game = replay["game"]
        if (game["id"] != key or game["status"] != "finished" or
                len(replay["turns"]) != game["outcome"]["last_turn"] + 1):
            raise ValueError("only complete finished replays are eligible")
        write(f"{key}.json", replay)
        for i, player in enumerate(replay["civilizations"]):
            if not player["scripted"]:
                name = f"{key}.{i}.json"
                views = read(public / name)
                if not views["views"]:
                    raise ValueError(f"empty views in {name}")
                write(name, views)
    write("index.json", index)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public", type=Path, help="public/ subdirectory of a completed season")
    parser.add_argument("output", type=Path, help="new directory, outside the repository")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists() or output.is_relative_to(ROOT):
        parser.error("use a new directory outside the repository")
    subprocess.run(["npm", "run", "build", "--", "--base", "./", "--outDir", str(output)],
                   cwd=ROOT / "web", env={**os.environ, "VITE_EXHIBITION": "1", "VITE_API_URL": ""}, check=True)
    export(args.public, output / "season")
    for family in ("sans", "mono", "serif"):
        license_path = ROOT / "web/node_modules/@fontsource" / f"ibm-plex-{family}" / "LICENSE"
        (output / f"LICENSE-ibm-plex-{family}.txt").write_bytes(license_path.read_bytes())
    (output / ".nojekyll").touch()
    print(f"Static exhibition ready at {output}")
