"""Exercise the matching checks without building or simulating a game."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from experiments import density


class MatchedTrials(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.rows = []
        groups, changes = density.design(True)
        for seats, stars in groups:
            for change in [{}, *changes]:
                result = dict(
                    styles=density.STYLES * (seats // 6), alive=[True] * seats,
                    starved=0, killed=0, shots=1, messages=0, end_worlds=3, lead=[False, True],
                    out=dict(qualified=[True] * seats, winner=2 if not change else 1, last_turn=100),
                )
                self.rows.append(dict(
                    result=result, stars=stars, seed="b42000",
                    setting=density.label(change) if change else "default",
                    rules={"turns": 100, "distance_upkeep": 2} | change,
                ))

    def report(self):
        (self.folder / "data.jsonl").write_text("".join(json.dumps(row) + "\n" for row in self.rows))
        return density.summarize(self.folder, holdout=True)["rows"]

    def test_one_seed_per_group(self):
        rows = self.report()
        self.assertEqual(len(rows), 12)
        self.assertEqual(rows[1]["paired"]["sprawl"], {"mean": -1, "se": None})

    def test_duplicate(self):
        self.rows.append(self.rows[0])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.report()

    def test_missing_population(self):
        del self.rows[-4:]
        with self.assertRaisesRegex(ValueError, "coverage"):
            self.report()

    def test_changed_seat_assignment(self):
        styles = self.rows[1]["result"]["styles"]
        styles[0], styles[1] = styles[1], styles[0]
        with self.assertRaisesRegex(ValueError, "assignment"):
            self.report()

    def test_second_rule_change(self):
        for row in self.rows[1::2]:
            row["rules"]["turns"] = 90
        with self.assertRaisesRegex(ValueError, "single"):
            self.report()
